import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { RequestLanes } from './requestLanes';

/**
 * Regression coverage for audit finding F2 in the standalone workspace hook.
 *
 * `useMarketWorkspace` runs two lanes (see `domain/requestLanes`): the quote and
 * the expiration list belong to the TICKER, the board belongs to the ticker AND
 * an expiration. The work was split that way; reporting was not. Both failure
 * paths decided on the data lane alone, so
 *
 *   - a board request the user had already moved past — its rejection landing
 *     after a newer pick had taken the board — still raised its error over the
 *     selection the user is now on, describing a board nobody is looking at, and
 *     its `finally` cleared the spinner the NEWER request had raised: the user
 *     was left with an error message about an expiration they had left and no
 *     sign that the one they picked was still loading; and
 *   - the reverse: the pick had no failure path at all, so the error the CURRENT
 *     selection deserved never appeared (the rejection was simply dropped,
 *     unhandled), and a board that could not load looked like a board with
 *     nothing in it.
 *
 * The fix reports a failure for the half of the selection it hit and only while
 * the request still owns that half. The lane semantics are pinned behaviourally
 * below, against the real `RequestLanes`; the guards that read them are pinned
 * from the source, since this is hook code the node-environment vitest cannot
 * mount (the convention of the neighbouring `standaloneBoardIdentity` and
 * `workspaceGenerationF1` suites).
 */
const here = dirname(fileURLToPath(import.meta.url));
const HOOK_PATH = resolve(here, '..', 'components', 'analytics', 'useMarketWorkspace.ts');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const strip = (source: string) =>
  source
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const hook = strip(readFileSync(HOOK_PATH, 'utf8'));

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`"${needle}" no longer present. The workspace failure code moved; re-read this test against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

/** The full data load: quote, expiration list, then the board. */
const load = () => sliceBetween(hook, 'const load = useCallback(async (requestedExpiration?: string) => {', 'const changeExpiration = useCallback');
/** The load's failure path. */
const loadCatch = () => sliceBetween(load(), '} catch (reason) {', '} finally {');

/** A manual expiration pick: board lane only. */
const pick = () => sliceBetween(hook, 'const changeExpiration = useCallback', 'useEffect(() => { void load(); }, [symbol]);');
/** The pick's failure path. */
const pickCatch = () => sliceBetween(pick(), '} catch (reason) {', '} finally {');

const REPORT = 'setError(reason instanceof Error ? reason.message : String(reason));';

describe('F2: the load reports a failure for the lane it hit', () => {
  it('keeps the data lane and the board lane as separate failure questions', () => {
    const region = loadCatch();
    // First: is this request still the load for its ticker at all? A ticker the
    // user has left behind says nothing about the current selection.
    expect(anchor(region, 'if (!ownsData()) return;')).toBeLessThan(anchor(region, 'if (onBoardLane && !ownsChain()) return;'));
    // Then: if the failure came off the board, does this request still own the
    // board? A pick (or a newer load) that took it reports its own state.
    expect(anchor(region, 'if (onBoardLane && !ownsChain()) return;')).toBeLessThan(anchor(region, REPORT));
  });

  it('marks the board phase only where the board is fetched, never across the quote and the list', () => {
    const region = load();
    expect(anchor(region, 'let onBoardLane = false;')).toBeLessThan(anchor(region, 'marketRouter.getUnderlying(sym)'));
    expect(anchor(region, 'marketRouter.getExpirations(sym)')).toBeLessThan(anchor(region, 'onBoardLane = true;'));
    expect(anchor(region, 'onBoardLane = true;')).toBeLessThan(anchor(region, 'marketRouter.getOptionChain(sym, selected'));
  });

  it('still reports a quote or expiration-list failure of the current ticker', () => {
    // The board guard is conditioned on the board phase, so a failure above it —
    // the quote, the list — reaches the report untouched. Losing the price or
    // the options IS an error for the selection the user is on.
    expect(loadCatch()).toMatch(/if \(!ownsData\(\)\) return;/);
    expect(loadCatch().match(/setError\(/g) ?? []).toHaveLength(1);
    expect(loadCatch()).toContain(REPORT);
  });

  it('leaves the spinner to the request that still owns both halves', () => {
    // A load whose board a newer pick took over must not end the indicator that
    // pick raised, and one the ticker has left must not end the newer load's.
    expect(load()).toMatch(/if \(ownsData\(\) && ownsChain\(\)\) setLoading\(false\);/);
  });
});

describe('F2: the expiration pick reports the current board selection', () => {
  it('has a failure path at all, so the current pick can be seen to fail', () => {
    // Without it the pick's rejection was dropped unhandled and a board that
    // could not load was indistinguishable from an empty one.
    expect(pick()).toContain('} catch (reason) {');
    expect(pickCatch()).toContain(REPORT);
  });

  it('reports only while it owns the board and the pick is still the selection', () => {
    expect(pickCatch()).toMatch(/if \(!ownsChain\(\) \|\| expirationRef\.current !== value\) return;\s*setError\(/);
  });

  it('never decides its failure on the data lane', () => {
    // The pick does not own the quote or the expiration list, and may not be
    // judged by them: a load still fetching this ticker's price neither silences
    // this board's failure nor borrows it.
    expect(pick()).not.toContain('ownsData');
  });

  it('leaves the spinner to the newest board request', () => {
    expect(pick()).toMatch(/finally \{\s*if \(ownsChain\(\)\) setLoading\(false\);/);
  });

  it('clears the error it is replacing when a pick starts', () => {
    // A pending request must not be read next to the failure of the one before
    // it; the message that appears is the newest request's own.
    const region = pick();
    expect(anchor(region, "setError('');")).toBeLessThan(anchor(region, 'marketRouter.getOptionChain(sym, value, spot)'));
  });

  it('leaves error reporting to the two request paths and nowhere else', () => {
    // Two reports (the load, the pick) and two clears (each request opens by
    // dropping the message it supersedes): no third site can put an error up.
    expect((hook.match(/setError\(/g) ?? []).length).toBe(4);
    expect(hook.split(REPORT).length - 1).toBe(2);
  });
});

describe('F2 (lane semantics): who is allowed to report in the interleaving that mattered', () => {
  it('a pick takes the board from a load whose chain is still away — and only the board', () => {
    const lanes = new RequestLanes();
    const load = lanes.startLoad();
    const pick = lanes.startBoardRequest();
    // So the load's late chain rejection is silenced by the board guard while
    // its own quote and list stay its own to report.
    expect(load.ownsData()).toBe(true);
    expect(load.ownsChain()).toBe(false);
    expect(pick.ownsChain()).toBe(true);
  });

  it('a newer pick leaves the older one no error and no spinner to clear', () => {
    const lanes = new RequestLanes();
    const oldPick = lanes.startBoardRequest();
    const newPick = lanes.startBoardRequest();
    expect(oldPick.ownsChain()).toBe(false);
    expect(newPick.ownsChain()).toBe(true);
  });

  it('a ticker change retires the whole load it leaves, both halves of its state', () => {
    const lanes = new RequestLanes();
    const oldLoad = lanes.startLoad();
    const newLoad = lanes.startLoad();
    expect(oldLoad.ownsData()).toBe(false);
    expect(oldLoad.ownsChain()).toBe(false);
    expect(newLoad.ownsData()).toBe(true);
    expect(newLoad.ownsChain()).toBe(true);
  });
});
