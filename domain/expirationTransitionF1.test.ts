import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { DataSource } from '../types';
import { isChainCurrent, legSymbolForChain } from './chainIdentity';

/**
 * Regression coverage for the half of audit finding F1 the identity gate cannot
 * cover on its own: an expiration transition has to invalidate the board the
 * previous selection committed, at the instant of the transition.
 *
 * The identity gate says a board is current when ticker, source and expiration
 * all match the selection. That notices A -> B. It cannot notice B -> A: the
 * board from the FIRST visit to A is still in state, its identity still names
 * A, so the moment the expiration name comes back the old board passes as
 * current again — while the fresh request for A is away, and for good if that
 * request fails or is dropped as superseded. The same hole opens on a forced
 * selection: the expiration dropdown re-fires for the expiration already on
 * screen, which asks for a fresh board under an identity that never stopped
 * matching. Either way a leg could be struck off a board nothing has confirmed
 * since the user asked.
 *
 * The fix is therefore not in the identity decision but at the two places a
 * manual pick is applied — `handleExpirationChange` in the main workspace and
 * `changeExpiration` in the standalone hook: the transition retires the board
 * and its identity before it asks for anything, so the only thing that can make
 * a board tradeable again is its own successful, still-owned answer. A refresh
 * of the selection the user never left is not a transition and keeps its board.
 *
 * Both are component/hook code this project's node-environment vitest cannot
 * mount, so — like the neighbouring `chainIdentityF1`, `expirationBoardRace`
 * and `standaloneBoardIdentity` suites — the guards are pinned by reading the
 * source, together with the domain behaviour they lean on.
 */
const here = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(here, '..', 'App.tsx');
const HOOK_PATH = resolve(here, '..', 'components', 'analytics', 'useMarketWorkspace.ts');
const BOARD_PATH = resolve(here, '..', 'components', 'OptionChain.tsx');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const strip = (source: string) =>
  source
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const app = strip(readFileSync(APP_PATH, 'utf8'));
const hook = strip(readFileSync(HOOK_PATH, 'utf8'));
const board = readFileSync(BOARD_PATH, 'utf8');

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`"${needle}" no longer present. The expiration-transition code moved; re-read this test against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

/** The main workspace's manual expiration pick. */
const appPick = () => sliceBetween(app, 'const handleExpirationChange = async (exp: string) => {', 'const handleDataSourceChange');

/** The standalone workspace's manual expiration pick. */
const hookPick = () => sliceBetween(hook, 'const changeExpiration = useCallback', 'useEffect(() => { void load(); }, [symbol]);');

/** The main workspace's data sync, which also loads a board on refresh. */
const sync = () => sliceBetween(app, 'const syncMarketData = useCallback', 'const handleExpirationChange = async');

const selection = { symbol: 'AAPL', source: DataSource.MANUAL, expiration: '2026-12-18' };
const boardFromFirstVisit = { symbol: 'AAPL', source: DataSource.MANUAL, expiration: '2026-12-18' };

describe('F1 premise: the identity check alone cannot retire a board the user left', () => {
  it('reads a board from an earlier visit to the same expiration as current again', () => {
    // A -> B -> A, or a re-pick of the expiration already on screen: the name
    // matches, so the board left behind by the earlier visit is "current" —
    // which is exactly why the transition has to drop it, not out-argue it.
    expect(isChainCurrent(boardFromFirstVisit, selection)).toBe(true);
    expect(legSymbolForChain(boardFromFirstVisit, selection, '2026-12-18')).toBe('AAPL');
  });

  it('retires the board once the transition has dropped it, so nothing is added off it', () => {
    // Nothing but a fresh, still-owned answer brings a board (and with it the
    // right to strike a leg) back.
    expect(isChainCurrent(null, selection)).toBe(false);
    expect(legSymbolForChain(null, selection, '2026-12-18')).toBeNull();
  });

  it('lets every expiration group force a fresh request, the selected one included', () => {
    // The board's expiration groups each carry a reload button that fires
    // `onExpirationChange` unconditionally — for the group already selected too:
    // a forced selection is a transition like any other, so it must meet the same
    // retire-before-ask discipline below.
    expect(board).toContain('onClick={(event) => { event.stopPropagation(); onExpirationChange(exp); }}');
  });
});

describe('F1 (main workspace): a manual expiration pick retires the board it leaves', () => {
  it('drops the board together with its identity', () => {
    expect(appPick()).toMatch(/setRealChainData\(null\);\s*setCommittedChain\(null\);/);
  });

  it('retires them before it asks for anything, and only its own answer brings a board back', () => {
    const region = appPick();
    const ask = anchor(region, 'marketRouter.getOptionChain(sym, exp, spotForChain)');
    expect(anchor(region, 'setRealChainData(null);')).toBeLessThan(ask);
    expect(ask).toBeLessThan(anchor(region, 'setRealChainData(chain);'));
  });

  it('treats every pick as a transition, including one for the expiration already on screen', () => {
    // Nothing ahead of the request may decide a pick is not a transition: no
    // early return, no branch on the expiration being the one already selected.
    // A -> B -> A and a re-pick both arrive here as a user-requested re-fetch.
    const beforeAsk = appPick().slice(0, anchor(appPick(), 'marketRouter.getOptionChain(sym, exp, spotForChain)'));
    expect(beforeAsk).not.toMatch(/\bif\s*\(/);
    expect(beforeAsk).not.toMatch(/\breturn\b/);
    expect(appPick()).not.toContain('exp === selectedExp');
  });

  it('leaves the board retired when its own request fails, and ends the spinner only while it is current', () => {
    const region = appPick();
    const failure = sliceBetween(region, '} catch (e) {', '} finally {');
    // A failed pick revives nothing: no board, and no identity to make a leftover
    // board pass as current.
    expect(failure).not.toContain('setRealChainData(');
    expect(failure).not.toContain('setCommittedChain(');
    expect(region).toMatch(/finally \{\s*if \(chainRequestRef\.current === chainToken\) setIsChainLoading\(false\);/);
  });

  it('keeps a refresh of the selection the user never left its board', () => {
    // The sync loads a board for the expiration already on screen. That is not a
    // transition, so it must not blank the board on the way out — the answer
    // replaces it, and a failed refresh leaves a usable board rather than nothing.
    const region = sync();
    const ask = anchor(region, 'marketRouter.getOptionChain(sym, expToLoad');
    expect(region.slice(anchor(region, 'setIsChainLoading(true);'), ask)).not.toContain('setRealChainData(null)');
  });
});

describe('F1 (standalone workspace): the hook pick retires the board it leaves', () => {
  it('drops the board together with its identity, before it asks', () => {
    const region = hookPick();
    expect(region).toMatch(/setChain\(null\);\s*setCommittedChain\(null\);/);
    expect(anchor(region, 'setChain(null);')).toBeLessThan(anchor(region, 'marketRouter.getOptionChain(sym, value, spot)'));
  });

  it('applies the pick unconditionally, so a forced selection is a transition too', () => {
    const region = hookPick();
    const beforeAsk = region.slice(0, anchor(region, 'marketRouter.getOptionChain(sym, value, spot)'));
    expect(beforeAsk).not.toMatch(/\bif\s*\(/);
    expect(beforeAsk).not.toMatch(/\breturn\b/);
    // No "same expiration as now, nothing to do" short-circuit: that is the hole.
    expect(region).not.toContain('expirationRef.current === value');
  });

  it('commits only while it still owns the board, and never on the failure path', () => {
    const region = hookPick();
    expect(region).toMatch(/if \(!ownsChain\(\)\) return;\s*setChain\(nextChain\);/);
    const failure = sliceBetween(region, '} catch (reason) {', '} finally {');
    expect(failure).not.toContain('setChain(');
    expect(failure).not.toContain('setCommittedChain(');
  });
});
