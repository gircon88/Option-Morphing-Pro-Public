import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Regression coverage for the expiration board race.
 *
 * The race: a sync awaits `getExpirations`. While it is away the user picks an
 * expiration by hand, which takes the chain token — the board belongs to that
 * newer request now. The sync still owns its own request token, so a
 * continuation that re-checks only *that* one writes its stale answer over the
 * pick the user just made (and, when the expirations come back empty, wipes the
 * board the newer request is filling), then takes the chain counter away from
 * it, so the answer the user is waiting on is dropped when it lands.
 *
 * The rule the code has to keep: a continuation may write the board only while
 * it owns BOTH its sync token and the board token it held before the await; and
 * a sync that lost the board still finalises, because it is still the sync the
 * workspace is waiting on.
 *
 * That rule lives in the middle of component code, and this project's vitest
 * setup runs in a plain node environment with no DOM tooling, so the race is
 * pinned at the level the guards live in: the continuation of `getExpirations`,
 * its rejection path, the finalisation after them, and the manual expiration
 * handler. Remove, loosen or move one of those guards outside its ownership
 * check and the assertions below fail.
 */
const APP_PATH = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'App.tsx');

/**
 * App.tsx without its explanatory line comments: the prose states the rules,
 * the assertions read the code they describe.
 */
const code = readFileSync(APP_PATH, 'utf8')
  .split('\n')
  .map(line => (/^\s*\/\//.test(line) ? '' : line))
  .join('\n');

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`App.tsx no longer contains "${needle}". The expiration board code moved; this test has to be re-read against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

/** Anything that writes board, selection, loading or error state. */
const BOARD_WRITES = /set(?:AvailableExpirations|SelectedExp|ExpirationsBySymbol|RealChainData|ChainLoading|SyncError)\s*\(/;
const SYNC_OWNERSHIP = 'if (isStale()) return;';
const BOARD_GUARD = 'if (!ownsChainWork()) {';

/** The whole data request, from its token to the end of its dependency list. */
const sync = () => sliceBetween(code, 'const syncMarketData = useCallback(', 'const handleExpirationChange = async');
/** What it does with the answer from `getExpirations`, up to its rejection path. */
const continuation = () => sliceBetween(sync(), 'const exps = await marketRouter.getExpirations(sym);', '} catch (e) {');
/** A missing guard is reported by the assertions, not as a broken test file. */
const boardGuard = () => continuation().indexOf(BOARD_GUARD);
/** The user picking an expiration in the chain header. */
const handler = () => sliceBetween(code, 'const handleExpirationChange = async (exp: string) => {', 'const handleDataSourceChange');
/** Fails loudly if the continuation stopped checking board ownership at all. */
const expectBoardGuard = (): number => {
  const guard = boardGuard();
  expect(guard, 'the getExpirations continuation no longer re-checks board ownership before it writes').toBeGreaterThanOrEqual(0);
  return guard;
};

describe('expiration board: a sync continuation writes only while it owns the board', () => {
  it('re-checks board ownership before it touches anything the user can see', () => {
    const beforeGuard = continuation().slice(0, expectBoardGuard());
    // Sync ownership alone is not enough, so nothing may be committed before
    // the board check runs: not the expiration list, not the selection, not
    // the persisted pick, not the loading indicator — and above all not a new
    // chain token, which is what silences the request the user is waiting on.
    expect(beforeGuard).toMatch(/if \(isStale\(\)\) return;/);
    expect(beforeGuard).not.toMatch(BOARD_WRITES);
    expect(beforeGuard).not.toContain('chainRequestRef');
  });

  it('leaves a newer manual selection completely alone once the board was taken over', () => {
    // The branch that runs when somebody newer owns the board.
    expectBoardGuard();
    const handedOver = sliceBetween(continuation(), BOARD_GUARD, '} else if (exps && exps.formatted.length > 0)');
    expect(handedOver).not.toMatch(BOARD_WRITES);
    expect(handedOver).not.toContain('chainRequestRef');
    expect(handedOver).not.toMatch(/marketRouter\.getOptionChain\s*\(/);
    // And it reports instead of returning: this sync still has to finalise.
    expect(handedOver).not.toMatch(/\breturn\b/);
  });

  it('commits the selection, the persisted pick and the chain token only past the board check', () => {
    const region = continuation();
    const guard = expectBoardGuard();
    for (const commit of [
      'setAvailableExpirations(',
      'setSelectedExp(',
      'setExpirationsBySymbol(',
      'setIsChainLoading(',
      '++chainRequestRef.current',
      'marketRouter.getOptionChain('
    ]) {
      const at = region.indexOf(commit);
      expect(at, `${commit} runs before board ownership is re-checked`).toBeGreaterThan(guard);
    }
  });

  it('clears the board for an empty expiration list only while it owns the board', () => {
    const region = continuation();
    const emptyAnswer = region.slice(anchor(region, '} else {'));
    // While this sync is the newest board request, an empty answer still does
    // its job: it invalidates any chain still in flight and shows nothing.
    expect(emptyAnswer).toContain('setRealChainData(null)');
    expect(emptyAnswer).toContain('ownedChainToken = ++chainRequestRef.current');
    // And it sits on the owned side of the guard, so the empty answer of a
    // superseded sync cannot blank the board a newer request is filling.
    expect(region.indexOf('} else {')).toBeGreaterThan(expectBoardGuard());
  });

  it('raises the sync error and clears the loading flag only while it owns the board', () => {
    const rejection = sync().slice(anchor(sync(), '} catch (e) {'), sync().lastIndexOf(SYNC_OWNERSHIP));
    const ownership = anchor(rejection, 'if (ownsChainWork())');
    expect(anchor(rejection, SYNC_OWNERSHIP)).toBeLessThan(ownership);
    expect(anchor(rejection, 'setSyncError(true)')).toBeGreaterThan(ownership);
    expect(anchor(rejection, 'setIsChainLoading(false)')).toBeGreaterThan(ownership);
  });

  it('still finalises a sync that lost the board, without disturbing the newer chain work', () => {
    const tail = sync().slice(sync().lastIndexOf(SYNC_OWNERSHIP));
    expect(tail).toContain('setIsSyncing(false)');
    expect(tail).toContain('setCountdown(pollInterval)');
    // Ending the spinner and restarting the countdown is this sync's own
    // business: it is gated on the sync token alone — never on the board, so a
    // sync that handed the board over still closes properly — and it writes no
    // board, loading or error state on the way out.
    expect(tail.slice(0, anchor(tail, 'setIsSyncing(false)')).trim()).toMatch(/^if \(isStale\(\)\) return;\s*}?$/);
    expect(tail).not.toMatch(BOARD_WRITES);
    expect(tail).not.toContain('chainRequestRef');
  });
});

describe('manual expiration pick: acts on the selection it belongs to', () => {
  it('asks for the selected ticker, not the one the last quote committed for', () => {
    const pick = handler();
    expect(pick).toMatch(/const sym = selectedSymbol;/);
    // `market.symbol` only moves when a quote commits: during a symbol change
    // it is still the ticker the user left behind, so a chain asked for it — or
    // a pick persisted under it — would belong to the wrong board.
    expect(pick).not.toContain('market.symbol');
    expect(pick).toMatch(/setExpirationsBySymbol\(current => \(\{ \.\.\.current, \[sym\]: exp \}\)\)/);
    expect(pick).toMatch(/marketRouter\.getOptionChain\(sym, exp, spotForChain\)/);
  });

  it('centres the board on the price the current ticker and provider stand behind', () => {
    // `liveSpot` is the one price this selection stands behind — ticker AND
    // source. A selection without a current price is sent without one, so
    // changing an expiration never becomes a price request the user did not
    // make, and never poses as a quote another provider left behind.
    const pick = handler();
    expect(pick).toMatch(/const spotForChain = liveSpot \?\? undefined;/);
    expect(pick).not.toMatch(/market\.spot/);
    expect(pick).not.toMatch(/getUnderlying|getExpirations|setSource/);
  });

  it('takes the board before it asks, and drops its answer once somebody is newer', () => {
    const pick = handler();
    const request = anchor(pick, 'await marketRouter.getOptionChain');
    expect(anchor(pick, 'const chainToken = ++chainRequestRef.current')).toBeLessThan(request);
    // A newer sync or a newer pick (they share one counter) voids this answer,
    // good board or failure, including the loading indicator it would clear,
    // so a superseded pick can never overwrite or clear newer work.
    expect(anchor(pick, 'chainRequestRef.current !== chainToken')).toBeLessThan(anchor(pick, 'setRealChainData(chain)'));
    expect(anchor(pick, 'chainRequestRef.current === chainToken) setIsChainLoading(false)')).toBeGreaterThan(request);
  });
});
