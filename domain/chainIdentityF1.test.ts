import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Structural regression coverage for audit finding F1.
 *
 * F1: an option leg was stamped with `market.symbol`, which only moves when a
 * *quote* commits. A valid option chain could therefore be on screen while the
 * ticker in state still named the symbol the user had left behind — most
 * sharply when searching AAPL -> MSFT commits a valid MSFT chain but leaves
 * `market.symbol` on AAPL until the new quote commits.
 * Clicking an MSFT strike then wrote an AAPL leg off the MSFT chain.
 *
 * The fix has three load-bearing parts, all of which live in component code
 * this project's node-environment vitest cannot mount, so they are pinned the
 * way the neighboring expiration-board race is: by reading the source and
 * asserting the guards the fix put in place. Remove or reorder any one of them
 * and an assertion below fails.
 *   1. the committed chain's identity (requested ticker, selected source,
 *      expiration) is written atomically with the chain data;
 *   2. the displayed board and its add-leg controls are gated on that identity
 *      matching the current selection;
 *   3. `handleAddLeg` re-validates the identity before it mutates and stamps the
 *      leg with the CHAIN's ticker, never `market.symbol`.
 */
const here = dirname(fileURLToPath(import.meta.url));
const APP_PATH = resolve(here, '..', 'App.tsx');
const BOARD_PATH = resolve(here, '..', 'components', 'OptionChain.tsx');

/**
 * The source with its leading `//` lines removed: the prose states the rules in
 * the words the assertions must not trip over (the fix comments mention
 * `market.symbol` precisely to say it is never used), so the assertions read the
 * code underneath them.
 */
const strip = (source: string) =>
  source
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const app = strip(readFileSync(APP_PATH, 'utf8'));
const board = readFileSync(BOARD_PATH, 'utf8');

const anchor = (source: string, needle: string, from = 0): number => {
  const index = source.indexOf(needle, from);
  if (index === -1) {
    throw new Error(`"${needle}" no longer present. The chain-identity code moved; re-read this test against it.`);
  }
  return index;
};

const sliceBetween = (source: string, start: string, end: string): string => {
  const from = anchor(source, start);
  return source.slice(from, anchor(source, end, from + start.length));
};

/** The click handler, up to the stock handler that follows it. */
const addLeg = () => sliceBetween(app, 'const handleAddLeg = (', 'const handleAddStock');

describe('F1: committed chain identity is written atomically with the chain', () => {
  const everyClear = () => app.match(/setRealChainData\(null\);\s*setCommittedChain\(null\);/g) ?? [];
  const everyCommit = () => app.match(/setRealChainData\(chain\);\s*setCommittedChain\(\{/g) ?? [];

  it('tracks the identity next to the chain in state', () => {
    expect(app).toContain('const [committedChain, setCommittedChain] = useState<ChainIdentity | null>(null);');
  });

  it('clears the identity everywhere the board is cleared', () => {
    // Every place that drops the board (a symbol change, an empty expiration
    // answer, and the transition an expiration pick applies) must drop the
    // identity in the same synchronous block, or a stale board would keep
    // passing as current — most sharply on A -> B -> A, where the identity of
    // the board left behind matches the new selection by name alone.
    expect(everyClear()).toHaveLength(3);
  });

  it('commits the identity everywhere a board is committed', () => {
    // Both commit sites (the sync continuation and the manual expiration pick)
    // tag the board with the ticker it was asked for, the selected source and
    // the requested expiration, in the same block as the data.
    expect(everyCommit()).toHaveLength(2);
  });

  it('leaves no board write without a matching identity write', () => {
    // 5 board writes total (3 clears + 2 commits); every one is paired above, so
    // nothing can commit or clear `realChainData` on its own.
    expect((app.match(/setRealChainData\(/g) ?? []).length).toBe(5);
    expect((app.match(/setCommittedChain\(/g) ?? []).length).toBe(5);
  });
});

describe('F1: the board and its controls are gated on a matching identity', () => {
  it('derives currency from ticker, source and expiration together', () => {
    expect(app).toMatch(
      /const chainIsCurrent = isChainCurrent\(committedChain, \{ symbol: selectedSymbol, source: dataSource, expiration: selectedExp \}\)/,
    );
  });

  it('hands the currency gate to the board', () => {
    expect(app).toContain('chainIsCurrent={chainIsCurrent}');
  });

  it('disables every add-leg control when the board is not current', () => {
    expect((board.match(/disabled=\{!call \|\| !chainIsCurrent\}/g) ?? []).length).toBe(2);
    expect((board.match(/disabled=\{!put \|\| !chainIsCurrent\}/g) ?? []).length).toBe(2);
  });

  it('covers a mismatched board so it cannot be traded off', () => {
    expect(board).toMatch(/!isLoading\s*&&\s*realChainData\s*&&\s*!chainIsCurrent/);
  });
});

describe('F1: handleAddLeg validates identity before it mutates, and stamps the chain', () => {
  it('no longer stamps the leg with the leftover market.symbol', () => {
    expect(addLeg()).not.toContain('market.symbol');
  });

  it('asks the identity decision for a validated ticker before mutating', () => {
    expect(addLeg()).toMatch(
      /legSymbolForChain\(\s*committedChain,\s*\{\s*symbol: selectedSymbol,\s*source: dataSource,\s*expiration: selectedExp\s*\},\s*expiration\s*\)/,
    );
  });

  it('bails out on a non-matching board before it builds or stores a leg', () => {
    const region = addLeg();
    const guard = anchor(region, 'if (!chainSymbol) return;');
    expect(guard).toBeLessThan(anchor(region, 'const newLeg'));
    expect(guard).toBeLessThan(anchor(region, 'setLegs('));
  });

  it('stamps the leg with the validated chain ticker', () => {
    const region = addLeg();
    expect(region).toMatch(/symbol: chainSymbol/);
    // And the stamp is used, not the raw selection, so a valid MSFT chain before
    // a Refresh cannot become an AAPL leg.
    expect(anchor(region, 'const chainSymbol')).toBeLessThan(anchor(region, 'symbol: chainSymbol'));
  });
});
