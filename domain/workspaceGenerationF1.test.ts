import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural regression coverage for the analytics workspace's request races.
 *
 * The original finding (F1): `load` and `changeExpiration` are two independent
 * async paths over the same state. With no shared request identity, a load whose
 * ticker changed mid-flight — or an expiration pick that a newer load or newer
 * pick overtook — still landed its answer on commit: an old quote, an old
 * expiration selection, an old chain and its old identity over the newer work
 * the user was waiting on, and a `finally` that cleared the loading indicator a
 * newer request had just raised. The fix was one monotonic generation shared by
 * both paths, with a staleness check after every await.
 *
 * The follow-up this suite now guards: that single shared counter gave a manual
 * expiration pick more power than it has any right to. Claiming the board is
 * correct; taking the quote and the expiration list down with it is not — the
 * selection the user was on lost the price and the options it was still waiting
 * for, and the board they had just picked was left with no current price under
 * it. So ownership is split into two lanes (`domain/requestLanes`): the quote
 * and the list belong to a ticker alone and only a full load may take them; the
 * board and its identity belong to a ticker AND an expiration, and a load's
 * board phase and a pick compete for that lane alone.
 *
 * The lane semantics themselves are covered behaviourally, by running them, in
 * `requestLanes.test.ts`. What is pinned here is the part only this file can
 * assert — that the hook routes its commits through the right lane, in the right
 * order, and clears a departed ticker's answers at the instant it leaves. This
 * is a React hook the project's node-environment vitest cannot mount, so —
 * exactly like the neighbouring `chainIdentityF1`, `standaloneBoardIdentity` and
 * `expirationBoardRace` suites — the guards are read out of the source. Move,
 * loosen or drop one and an assertion below fails.
 */
const here = dirname(fileURLToPath(import.meta.url));
const HOOK_PATH = resolve(here, '..', 'components', 'analytics', 'useMarketWorkspace.ts');
const LANES_PATH = resolve(here, 'requestLanes.ts');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const strip = (source: string) =>
  source
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const code = strip(readFileSync(HOOK_PATH, 'utf8'));
/** Hook source with prose removed as well: the lane rule, with nothing said about it. */
const lanesCode = readFileSync(LANES_PATH, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .split('\n')
  .filter(line => !/^\s*\/\//.test(line))
  .join('\n');

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`"${needle}" no longer present. The workspace race code moved; re-read this test against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

/** The full data request, up to the expiration pick that follows it. */
const load = () => sliceBetween(code, 'const load = useCallback(', 'const changeExpiration = useCallback(');
/** The manual expiration pick, up to the symbol effect that follows it. */
const pick = () => sliceBetween(code, 'const changeExpiration = useCallback(', 'useEffect(() => { void load(); }');

const DATA_GUARD = 'if (!ownsData()) return;';
const BOARD_GUARD = 'if (!ownsChain()) return;';
const LOAD_CLAIM = 'const { ownsData, ownsChain } = lanesRef.current.startLoad();';
const PICK_CLAIM = 'const { ownsChain } = lanesRef.current.startBoardRequest();';

/** Anything the user can see: board, selection, options, price, spinner, error. */
const VISIBLE_WRITES = /set(?:Quote|Expirations|Expiration|Chain|CommittedChain|Loading|Error)\s*\(/;

describe('workspace lanes: the quote/list lane is separate from the board lane', () => {
  it('holds the lanes in one owner for the whole workspace', () => {
    expect(code).toContain('const lanesRef = useRef(new RequestLanes());');
    expect(code).toContain("import { RequestLanes } from '../../domain/requestLanes';");
    // No hand-rolled counters left beside them: two owners of the same rule
    // would be two rules.
    expect(code).not.toMatch(/useRef\(0\)/);
    expect(code).not.toMatch(/isStale/);
  });

  it('gives the load both lanes and the pick the board lane only', () => {
    expect(load()).toContain(LOAD_CLAIM);
    expect(pick()).toContain(PICK_CLAIM);
    // The pick is handed a board-only owner and destructures nothing else: a
    // pick cannot void a quote because it is never given a quote claim.
    expect(pick()).not.toContain('ownsData');
    expect(pick()).not.toContain('startLoad');
  });

  it('claims the lanes before the first request, not after an await', () => {
    // Late claiming is how an older request ends up committing over a newer one:
    // the newer request has to be able to take the lane while this one is away.
    expect(anchor(load(), LOAD_CLAIM)).toBeLessThan(anchor(load(), 'await marketRouter.getUnderlying'));
    expect(anchor(pick(), PICK_CLAIM)).toBeLessThan(anchor(pick(), 'await marketRouter.getOptionChain'));
  });

  it('decides ownership off monotonic counters, never off a key built from the selection', () => {
    expect(lanesCode).toContain('const data = ++this.dataToken;');
    expect(lanesCode).toContain('const chain = ++this.chainToken;');
    expect(lanesCode).toContain('ownsData: () => this.dataToken === data');
    expect(lanesCode).toContain('ownsChain: () => this.chainToken === chain');
    // Nothing in the rule is a ticker, an expiration or a comparison of either,
    // so an abandoned request stays dead even when the user moves away and
    // comes back to exactly what it asked for.
    expect(lanesCode).not.toMatch(/symbol|expiration|ticker/i);
  });
});

describe('workspace lanes: every await boundary is closed before anything commits', () => {
  it('re-checks the data lane after each data await, before it writes a thing', () => {
    expect(sliceBetween(load(), 'await marketRouter.getUnderlying(sym);', 'const nextExpirations = await')).toContain(DATA_GUARD);
    expect(sliceBetween(load(), 'await marketRouter.getExpirations(sym);', 'const list =')).toContain(DATA_GUARD);
    // Both asks name the normalised ticker, decided once for this request: the
    // quote, the list, the board, and every identity tag are for one spelling.
    expect(load()).toContain('const sym = normalizeSymbol(symbol);');
    expect(load()).toContain('marketRouter.getUnderlying(sym)');
    expect(load()).toContain('marketRouter.getExpirations(sym)');
    expect(load()).not.toMatch(/\.toUpperCase\(\)/);
    expect(pick()).not.toMatch(/\.toUpperCase\(\)/);
    // And the first thing that becomes visible anywhere is behind a guard: no
    // write of ours reaches the screen on a request the ticker has left.
    const beforeAnyCommit = sliceBetween(load(), 'await marketRouter.getUnderlying(sym);', 'spotRef.current =');
    expect(beforeAnyCommit.indexOf(DATA_GUARD)).toBeGreaterThan(-1);
    expect(beforeAnyCommit.slice(0, beforeAnyCommit.indexOf(DATA_GUARD))).not.toMatch(VISIBLE_WRITES);
    expect(beforeAnyCommit.split(DATA_GUARD)[0]).not.toMatch(VISIBLE_WRITES);
  });

  it('commits the quote and the option list on the data lane alone', () => {
    // The audit finding, in one assertion: an expiration pick takes the board,
    // and must not be able to strand this selection without its price or its
    // options. So the data commits BEFORE any board-ownership check runs.
    const region = load();
    const firstBoardCheck = anchor(region, 'if (!ownsChain())');
    expect(anchor(region, 'setQuote(nextQuote);')).toBeLessThan(firstBoardCheck);
    expect(anchor(region, 'setExpirations(list);')).toBeLessThan(firstBoardCheck);
    // And the list the user picks from is this ticker's, asked for by this load.
    expect(region).toContain('marketRouter.getUnderlying(sym)');
    expect(region).toContain('marketRouter.getExpirations(sym)');
    expect(region).not.toContain('market.symbol');
  });

  it('asks for a board only while it still owns the board lane', () => {
    const region = load();
    const handedOver = anchor(region, 'if (!ownsChain()) {');
    expect(handedOver).toBeLessThan(anchor(region, 'await marketRouter.getOptionChain'));
    // The branch that lost the board reports and leaves: it writes no board, no
    // expiration, no identity and no loading flag, and it never asks for a chain
    // that would overwrite the request that took the lane.
    const handedOverBranch = sliceBetween(region.slice(handedOver), 'if (!ownsChain()) {', 'const nextChain = selected');
    expect(handedOverBranch).toContain('return;');
    expect(handedOverBranch).not.toMatch(VISIBLE_WRITES);
    expect(handedOverBranch).not.toMatch(/marketRouter\.getOptionChain\s*\(/);
  });

  it('commits a board and its identity only past a final board-lane check', () => {
    const finalRegion = load().slice(anchor(load(), 'await marketRouter.getOptionChain'));
    const finalGuard = anchor(finalRegion, BOARD_GUARD);
    for (const commit of ['setExpiration(selected);', 'setChain(nextChain);', 'setCommittedChain(nextChain ?']) {
      expect(finalRegion.indexOf(commit), `${commit} runs before the final board-lane check`).toBeGreaterThan(finalGuard);
    }
    // And the expiration the load settles on is applied with the board, never
    // ahead of the check that keeps a newer pick's selection in place.
    expect(anchor(finalRegion, 'expirationRef.current = selected;')).toBeGreaterThan(finalGuard);
  });

  it('drops the failure of a load the ticker has already left behind', () => {
    const rejection = sliceBetween(load(), '} catch (reason) {', '} finally {');
    expect(anchor(rejection, DATA_GUARD)).toBeLessThan(anchor(rejection, 'setError(reason instanceof Error'));
  });

  it('lets only the work that still owns its lanes end the spinner', () => {
    // A superseded load, a load whose board a pick took over, and a superseded
    // pick each leave the indicator to the request that raised it.
    expect((code.match(/if \(ownsData\(\) && ownsChain\(\)\) setLoading\(false\);/g) ?? []).length).toBe(1);
    expect((code.match(/if \(ownsChain\(\)\) setLoading\(false\);/g) ?? []).length).toBe(1);
    expect((code.match(/setLoading\(false\)/g) ?? []).length).toBe(2);
  });

  it('drops a stale pick — board, identity and all', () => {
    const region = pick();
    const guard = anchor(region, BOARD_GUARD);
    expect(anchor(region, 'await marketRouter.getOptionChain(sym, value, spot);')).toBeLessThan(guard);
    expect(guard).toBeLessThan(anchor(region, 'setChain(nextChain);'));
    expect(guard).toBeLessThan(anchor(region, 'setCommittedChain(nextChain ?'));
    expect(guard).toBeLessThan(anchor(region, 'if (ownsChain()) setLoading(false);'));
  });
});

describe('workspace lanes: a ticker change retires the ticker it leaves', () => {
  const clearBlock = () => sliceBetween(code, 'const leftSymbol = boardSymbolRef.current;', LOAD_CLAIM);

  it('clears the price, the options, the picked option, the board and the price anchor', () => {
    const region = clearBlock();
    for (const clear of [
      'setQuote(null);',
      'setExpirations([]);',
      "setExpiration('');",
      'setChain(null);',
      'setCommittedChain(null);',
      'spotRef.current = null;',
    ]) {
      expect(region, `${clear} is no longer cleared on a ticker change`).toContain(clear);
    }
    // Options the previous ticker offered, and a board struck off them, are not
    // choices for the ticker arriving: they are cleared, not offered.
    expect(anchor(region, 'setExpirations([]);')).toBeLessThan(anchor(code, LOAD_CLAIM));
  });

  it('clears the board together with its identity, and the anchor with them', () => {
    // The board is never taken off screen without its identity beside it: the
    // ticker change retires them together, and so does every manual expiration
    // pick, which is what stops an earlier visit to the same expiration
    // (A -> B -> A) handing its old identity back to the new one.
    const pairedClears = code.match(/setChain\(null\);\s*setCommittedChain\(null\);/g) ?? [];
    expect(pairedClears.length).toBe((code.match(/setChain\(null\)/g) ?? []).length);
    expect(pairedClears.length).toBeGreaterThanOrEqual(2);
    expect(anchor(clearBlock(), 'setCommittedChain(null);')).toBeLessThan(anchor(clearBlock(), 'spotRef.current = null;'));
  });

  it('keeps the answer on screen across a refresh of the ticker it is already on', () => {
    // Only an actual change of ticker clears anything: a refresh of the ticker
    // the user never left keeps its board until this request replaces it.
    const region = clearBlock();
    expect(anchor(region, 'if (leftSymbol !== sym) {')).toBeLessThan(anchor(region, 'if (leftSymbol !== null) {'));
    const guarded = region.slice(anchor(region, 'if (leftSymbol !== null) {'));
    expect(guarded).toContain('setChain(null);');
    expect(region.slice(0, anchor(region, 'if (leftSymbol !== null) {'))).not.toMatch(VISIBLE_WRITES);
  });

  it('centres a board on the price this ticker stands behind, never another one', () => {
    // The spot handed to a chain request comes off the tagged anchor and is
    // checked against the ticker being asked about — not off the quote in state,
    // which during a ticker change is still the ticker the user left.
    expect(pick()).toContain('spotForSymbol(spotRef.current, sym)');
    expect(pick()).not.toContain('quote?.spot');
    expect(pick()).not.toMatch(/market\.spot/);
    expect(load()).toContain('spotRef.current = tagSpot(sym, nextQuote?.spot)');
    expect(load()).toContain('spotForSymbol(spotRef.current, sym)');
  });
});

describe('workspace lanes: the newest request keeps the latest chain and valid add-legs', () => {
  it('applies the picked expiration immediately, before it asks', () => {
    // The pick IS the selection now — only its chain waits on the lane check.
    const region = pick();
    expect(anchor(region, PICK_CLAIM)).toBeLessThan(anchor(region, 'expirationRef.current = value;'));
    expect(anchor(region, 'setExpiration(value);')).toBeLessThan(anchor(region, 'await marketRouter.getOptionChain'));
  });

  it('settles a load on the expiration the user is on right now, not on a stale render', () => {
    // A load that started before a pick must not read the pre-pick expiration
    // off its own closure and move the selection back.
    expect(load()).toContain('const currentExpiration = expirationRef.current;');
    expect(load()).not.toMatch(/list\.includes\(expiration\)/);
    expect(load()).not.toContain('], [symbol, expiration]');
  });

  it('still commits the chain with its identity, so a valid board stamps its legs', () => {
    // The guarded commits are byte-for-byte the identity discipline the board
    // depends on: chain and identity together, tagged with the requested
    // ticker, the MANUAL source and the requested expiration.
    expect(load()).toContain('setChain(nextChain);');
    expect(load()).toContain('setCommittedChain(nextChain ? { symbol: sym, source: DataSource.MANUAL, expiration: selected } : null);');
    expect(pick()).toContain('setChain(nextChain);');
    expect(pick()).toContain('setCommittedChain(nextChain ? { symbol: sym, source: DataSource.MANUAL, expiration: value } : null);');
    // And the exposure that turns a committed identity into a leg stamp is
    // untouched.
    expect(code).toContain('chainIsCurrent: isChainCurrent(committedChain, selection),');
    expect(code).toContain('legSymbolFor: (clickedExpiration: string) => legSymbolForChain(committedChain, selection, clickedExpiration),');
  });
});
