import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/**
 * Regression coverage for the second consumer of the shared `OptionChain` board.
 *
 * The analytics standalone board drives `OptionChain` through `useMarketWorkspace`
 * and had the same audit-finding-F1 shape as the main workspace: its leg was
 * stamped with `market.symbol`, and its `load`/`changeExpiration` can each commit
 * a chain for a symbol or expiration the user has already moved past (a slow
 * load landing after the symbol changed, say). Fixing F1 made `chainIsCurrent` a
 * required board prop, so this consumer had to be brought into the same identity
 * discipline: commit the chain's identity with the chain, gate the board on it,
 * and stamp a leg with the chain's own, validated ticker.
 *
 * This is React + a hook the project's node-environment vitest cannot mount, so
 * — exactly like the neighbouring `chainIdentityF1` and
 * `expirationBoardRace` suites — the load-bearing parts are pinned by reading
 * the source and asserting the guards are in place and in the right order.
 */
const here = dirname(fileURLToPath(import.meta.url));
const HOOK_PATH = resolve(here, '..', 'components', 'analytics', 'useMarketWorkspace.ts');
const BOARD_PATH = resolve(here, '..', 'components', 'analytics', 'StandaloneOptionBoard.tsx');

/** Drop leading `//` prose lines so assertions read the code, not the comments. */
const strip = (source: string) =>
  source
    .split('\n')
    .map(line => (/^\s*\/\//.test(line) ? '' : line))
    .join('\n');

const hook = strip(readFileSync(HOOK_PATH, 'utf8'));
const board = strip(readFileSync(BOARD_PATH, 'utf8'));

const anchor = (source: string, needle: string): number => {
  const index = source.indexOf(needle);
  if (index === -1) {
    throw new Error(`"${needle}" no longer present. The standalone-board identity code moved; re-read this test against it.`);
  }
  return index;
};

/** The `addLeg` handler, up to the `spot` derivation that follows it. */
const addLeg = () => {
  const from = anchor(board, 'const addLeg = (');
  return board.slice(from, anchor(board.slice(from), 'const spot = ') + from);
};

describe('F1 (standalone board): the hook commits the chain identity with the chain', () => {
  it('tracks the committed chain identity next to the chain in state', () => {
    expect(hook).toContain('const [committedChain, setCommittedChain] = useState<ChainIdentity | null>(null);');
  });

  it('pairs every chain commit with an identity commit on the source this board runs', () => {
    // Two board writes (the load continuation and the expiration pick), each
    // tagged with the ticker this request asked for — the normalised one, not
    // the raw input — the MANUAL source and the requested expiration, in the
    // same block as the chain.
    expect((hook.match(/setChain\(nextChain\);/g) ?? []).length).toBe(2);
    expect((hook.match(/setCommittedChain\(nextChain \? \{ symbol: sym, source: DataSource\.MANUAL,/g) ?? []).length).toBe(2);
    // Every board write has an identity write beside it — including the clears —
    // so the board can never be shown with an identity that is not its own.
    expect((hook.match(/setChain\(/g) ?? []).length).toBe((hook.match(/setCommittedChain\(/g) ?? []).length);
  });

  it('exposes currency and a validated stamp derived from the committed identity', () => {
    expect(hook).toMatch(/chainIsCurrent:\s*isChainCurrent\(committedChain,\s*selection\)/);
    expect(hook).toMatch(/legSymbolFor:\s*\(clickedExpiration: string\)\s*=>\s*legSymbolForChain\(committedChain,\s*selection,\s*clickedExpiration\)/);
  });
});

describe('F1 (standalone board): addLeg validates identity and stamps the chain', () => {
  it('no longer stamps the leg with the leftover market.symbol', () => {
    expect(addLeg()).not.toContain('market.symbol');
  });

  it('asks the workspace for the validated chain ticker before it mutates', () => {
    expect(addLeg()).toContain('market.legSymbolFor(expiration)');
  });

  it('bails out on a non-matching board before it builds or saves a leg', () => {
    const region = addLeg();
    const bail = anchor(region, 'if (!chainSymbol) return;');
    expect(anchor(region, 'const chainSymbol = market.legSymbolFor')).toBeLessThan(bail);
    expect(bail).toBeLessThan(anchor(region, 'const leg: OptionLeg'));
    expect(bail).toBeLessThan(anchor(region, 'savePortfolio('));
  });

  it('stamps the leg (and the portfolio it is filed under) with the validated chain ticker', () => {
    const region = addLeg();
    expect((region.match(/symbol: chainSymbol/g) ?? []).length).toBe(2);
  });

  it('hands the board the currency gate so a mismatched chain cannot be traded off', () => {
    expect(board).toContain('chainIsCurrent={market.chainIsCurrent}');
  });
});
