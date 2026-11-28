import { describe, expect, it } from 'vitest';

import { DataSource } from '../types';
import { isChainCurrent, legSymbolForChain, type ChainIdentity, type ChainSelection } from './chainIdentity';

/**
 * Regression coverage for audit finding F1: an option leg used to be stamped
 * with `market.symbol`, which only moves when a *quote* commits — so a valid
 * chain could be on screen while the ticker in state was still the one the user
 * left behind, and a click on that chain wrote a leg for the wrong ticker.
 *
 * The fix tracks the committed chain's own identity and, at the moment of the
 * click, only strikes a leg from a board that matches the current selection on
 * ticker, source and expiration — stamping the leg with the CHAIN's ticker.
 * These pure functions are that decision, isolated from React so the exact
 * AAPL -> MSFT case is pinned without a DOM.
 */

const AAPL_EXP = '19 DEC 25';
const MSFT_EXP = '16 JAN 26';

const aaplChain = (): ChainIdentity => ({ symbol: 'AAPL', source: DataSource.MANUAL, expiration: AAPL_EXP });
const msftChain = (): ChainIdentity => ({ symbol: 'MSFT', source: DataSource.MANUAL, expiration: MSFT_EXP });

const selection = (over: Partial<ChainSelection> = {}): ChainSelection => ({
  symbol: 'AAPL',
  source: DataSource.MANUAL,
  expiration: AAPL_EXP,
  ...over,
});

describe('legSymbolForChain: a leg is struck from the chain, stamped with the chain', () => {
  it('adds a valid option on its own chain and stamps the chain ticker', () => {
    const stamp = legSymbolForChain(aaplChain(), selection(), AAPL_EXP);
    expect(stamp).toBe('AAPL');
  });

  it('AAPL -> MSFT before a Refresh yields an MSFT leg, never an AAPL one', () => {
    // The exact F1 case: after searching MSFT `market.symbol` is still AAPL
    // until the new quote commits, while the board has committed a valid MSFT
    // chain. The selection now looks at MSFT.
    const board = msftChain();
    const lookingAtMsft = selection({ symbol: 'MSFT', expiration: MSFT_EXP });
    const stamp = legSymbolForChain(board, lookingAtMsft, MSFT_EXP);
    // The decision only ever knows the chain, so it cannot echo a stale
    // `market.symbol`: it returns the board's own ticker.
    expect(stamp).toBe('MSFT');
    expect(stamp).not.toBe('AAPL');
  });

  it('refuses to strike a leg from a board left behind by a ticker change', () => {
    // Selection has moved to MSFT but only the AAPL board is committed.
    const lookingAtMsft = selection({ symbol: 'MSFT', expiration: MSFT_EXP });
    expect(legSymbolForChain(aaplChain(), lookingAtMsft, MSFT_EXP)).toBeNull();
  });

  it('refuses when the board is for a source the user no longer selected', () => {
    // An IBKR selection with a stale public-feed board still showing.
    const onIbkr = selection({ source: DataSource.IBKR });
    expect(legSymbolForChain(aaplChain(), onIbkr, AAPL_EXP)).toBeNull();
  });

  it('refuses while the expiration moved but the new board has not landed', () => {
    const expiredPick = selection({ expiration: MSFT_EXP });
    // Committed board is still the previous expiration.
    expect(legSymbolForChain(aaplChain(), expiredPick, MSFT_EXP)).toBeNull();
  });

  it('refuses a click that is not on the board it was built for', () => {
    // Everything about the selection matches the board, but the click carried a
    // different expiration than the chain was built for.
    expect(legSymbolForChain(aaplChain(), selection(), '20 JUN 26')).toBeNull();
  });

  it('adds nothing at all when no board is committed', () => {
    expect(legSymbolForChain(null, selection(), AAPL_EXP)).toBeNull();
  });
});

describe('legSymbolForChain: the fallback provider and normal flow stay intact', () => {
  it('keeps an IBKR selection current when the public feed served the chain', () => {
    // Identity is tagged with the *selected* source, not the feed that answered,
    // so an IBKR selection served by the public fallback is still "the IBKR
    // board" and a leg adds normally.
    const ibkrBoardServedByPublic = { symbol: 'AAPL', source: DataSource.IBKR, expiration: AAPL_EXP };
    const stamp = legSymbolForChain(ibkrBoardServedByPublic, selection({ source: DataSource.IBKR }), AAPL_EXP);
    expect(stamp).toBe('AAPL');
  });

  it('is case-consistent because the ticker is stored normalised', () => {
    // The data layer hands us a normalised ticker; matching is exact so a lower
    // case selection never matches an upper-case board.
    const board = { symbol: 'AAPL', source: DataSource.IBKR, expiration: AAPL_EXP };
    expect(legSymbolForChain(board, selection({ symbol: 'aapl', source: DataSource.IBKR }), AAPL_EXP)).toBeNull();
  });
});

describe('isChainCurrent: the board is current on all three axes at once', () => {
  it('is true only for a fully matching board', () => {
    expect(isChainCurrent(aaplChain(), selection())).toBe(true);
  });

  it('is false for no board at all', () => {
    expect(isChainCurrent(null, selection())).toBe(false);
  });

  it('turns false when ticker, source or expiration changes', () => {
    expect(isChainCurrent(aaplChain(), selection({ symbol: 'MSFT' }))).toBe(false);
    expect(isChainCurrent(aaplChain(), selection({ source: DataSource.IBKR }))).toBe(false);
    expect(isChainCurrent(aaplChain(), selection({ expiration: MSFT_EXP }))).toBe(false);
  });
});
