import { describe, expect, it } from 'vitest';
import { DataSource } from '../types';
import {
  enterSelection,
  isCachedForSelection,
  normalizeSymbol,
  quoteIdentityFor,
  spotFor,
  spotForSelection,
  spotForSymbol,
  tagSpot,
} from './selectionIdentity';

/**
 * Behavioral coverage for selection identity — the rule that decides whether a
 * price, a cached quote or a cached board anchor still belongs to what
 * is on screen.
 *
 * The audit finding this covers: a workspace keyed its cache on the ticker (and
 * at best the ticker plus the source). Comparing pairs is enough to notice that
 * AAPL became MSFT, and never enough to notice that the user left
 * AAPL-on-IBKR, browsed around, and came back to AAPL-on-IBKR —
 * the pair matches again, so the quote and the price from before the trip
 * were handed straight back as if they were the answer to what the user had just
 * asked for. The identity therefore carries a generation that only moves
 * forward, and everything cached is tagged with it.
 *
 * Unlike the neighbouring structural suites, this one runs the real decision.
 */

const IB = DataSource.IBKR;
const PUBLIC = DataSource.MANUAL;

describe('selection identity: a normalised ticker is the only ticker the identity knows', () => {
  it('spells a ticker the way the data layer does', () => {
    expect(normalizeSymbol(' msft ')).toBe('MSFT');
    expect(normalizeSymbol('')).toBe('');
    expect(normalizeSymbol('   ')).toBe('');
  });

  it('does not treat retyped spacing or case as a new selection', () => {
    const first = enterSelection(null, 'AAPL', PUBLIC);
    // Same ticker, same source: a refresh of what the user never left, so the
    // generation stands and whatever is cached for it stays current.
    const again = enterSelection(first.selection, ' aapl ', PUBLIC);
    expect(again.changed).toBe(false);
    expect(again.selection.generation).toBe(first.selection.generation);
    expect(again.selection.symbol).toBe('AAPL');
  });
});

describe('selection identity: every real transition takes the next generation', () => {
  it('starts a workspace on its first generation', () => {
    const entry = enterSelection(null, 'AAPL', PUBLIC);
    expect(entry.changed).toBe(true);
    expect(entry.selection).toEqual({ symbol: 'AAPL', source: PUBLIC, generation: 1 });
  });

  it('moves on a ticker change', () => {
    const aapl = enterSelection(null, 'AAPL', PUBLIC);
    const msft = enterSelection(aapl.selection, 'MSFT', PUBLIC);
    expect(msft.changed).toBe(true);
    expect(msft.selection.generation).toBe(2);
  });

  it('moves on a source change over the same ticker', () => {
    const publicFeed = enterSelection(null, 'AAPL', PUBLIC);
    const ibkr = enterSelection(publicFeed.selection, 'AAPL', IB);
    expect(ibkr.changed).toBe(true);
    expect(ibkr.selection.generation).toBe(2);
    expect(ibkr.selection.symbol).toBe('AAPL');
  });

  it('refreshing the selection the user never left does not move it', () => {
    const entry = enterSelection(null, 'AAPL', IB);
    const refresh = enterSelection(entry.selection, 'AAPL', IB);
    // A Refresh must not blank what is on screen while the new answer is in
    // flight, so the quote the user is looking at keeps its status.
    expect(refresh.changed).toBe(false);
    expect(refresh.selection).toBe(entry.selection);
  });
});

describe('selection identity: leaving a pair and returning to it is NOT the same selection', () => {
  it('hands the returning pair a different generation than the one it left', () => {
    const left = enterSelection(null, 'AAPL', IB);
    const detour = enterSelection(left.selection, 'MSFT', IB);
    const backHome = enterSelection(detour.selection, 'AAPL', IB);

    // Pair comparison — the rule this replaces — says AAPL-on-IBKR
    // matches AAPL-on-IBKR. It does not: the user is on a third visit,
    // and everything cached is from the first one.
    expect(backHome.selection.symbol).toBe(left.selection.symbol);
    expect(backHome.selection.source).toBe(left.selection.source);
    expect(backHome.changed).toBe(true);
    expect(backHome.selection.generation).toBe(3);
    expect(backHome.selection.generation).not.toBe(left.selection.generation);
  });

  it('keeps an answer cached for the departed generation dead after the return', () => {
    const left = enterSelection(null, 'AAPL', IB);
    const quoteTag = quoteIdentityFor(left.selection);
    const detour = enterSelection(left.selection, 'MSFT', IB);
    const backHome = enterSelection(detour.selection, 'AAPL', IB);

    expect(isCachedForSelection(quoteTag, left.selection)).toBe(true);
    expect(isCachedForSelection(quoteTag, detour.selection)).toBe(false);
    expect(isCachedForSelection(quoteTag, backHome.selection)).toBe(false);
  });

  it('never revives an abandoned request by coming back to it', () => {
    // Generations only ever move forward, so no later selection can equal the
    // one an answer was tagged with — not even the very pair that answer was
    // fetched for.
    const first = enterSelection(null, 'AAPL', PUBLIC);
    let current = first.selection;
    for (const ticker of ['MSFT', 'SPY', 'AAPL']) current = enterSelection(current, ticker, PUBLIC).selection;
    expect(isCachedForSelection(quoteIdentityFor(first.selection), current)).toBe(false);
  });
});

describe('selection identity: the only price a selection may reuse', () => {
  const onAapl = enterSelection(null, 'AAPL', PUBLIC).selection;

  it('reuses the price this exact selection committed', () => {
    const cached = spotFor(onAapl, 191.5);
    expect(spotForSelection(cached, onAapl)).toBe(191.5);
  });

  it('refuses the price of another ticker', () => {
    const onMsft = enterSelection(onAapl, 'MSFT', PUBLIC).selection;
    const msftSpot = spotFor(onMsft, 402);
    expect(spotForSelection(msftSpot, onAapl)).toBeNull();
    expect(spotForSelection(spotFor(onAapl, 191.5), onMsft)).toBeNull();
  });

  it('refuses the price another provider left behind on this ticker', () => {
    const onIbkr = enterSelection(onAapl, 'AAPL', IB).selection;
    expect(spotForSelection(spotFor(onAapl, 191.5), onIbkr)).toBeNull();
  });

  it('refuses the price this same ticker and provider had before the user left', () => {
    const stale = spotFor(onAapl, 191.5);
    const detour = enterSelection(onAapl, 'TSLA', PUBLIC).selection;
    const backHome = enterSelection(detour, 'AAPL', PUBLIC).selection;
    // Same ticker, same provider, same cached number — and no longer an answer.
    expect(spotForSelection(stale, backHome)).toBeNull();
  });

  it('refuses a price that is not a price, and a cache with nothing selected', () => {
    expect(spotForSelection(spotFor(onAapl, Number.NaN), onAapl)).toBeNull();
    expect(spotForSelection(spotFor(onAapl, 0), onAapl)).toBeNull();
    expect(spotForSelection(null, onAapl)).toBeNull();
    expect(spotForSelection(spotFor(onAapl, 191.5), null)).toBeNull();
  });

  it('retires the price along with the generation, so a tag cannot outlive its selection', () => {
    // `spotFor` is what a request commits; nothing it produces survives a
    // transition, which is what "invalidate all cached spot reuse" means.
    const committed = spotFor(onAapl, 191.5);
    const next = enterSelection(onAapl, 'AAPL', IB).selection;
    expect(committed.generation).toBe(onAapl.generation);
    expect(spotForSelection(committed, next)).toBeNull();
  });
});

describe('selection identity: a price asked for by a board request', () => {
  it('centres a board on the price of the ticker being asked about', () => {
    const cached = tagSpot('AAPL', 191.5);
    expect(spotForSymbol(cached, 'AAPL')).toBe(191.5);
    expect(spotForSymbol(cached, ' aapl ')).toBe(191.5);
  });

  it('hands a board request for another ticker no price at all', () => {
    // The standalone board picking an expiration while a ticker change is still
    // in flight: the quote it has is the previous ticker's, and another
    // ticker's price is not a moneyness anchor for this one.
    const previousTicker = tagSpot('AAPL', 191.5);
    expect(spotForSymbol(previousTicker, 'MSFT')).toBeNull();
    expect(spotForSymbol(null, 'MSFT')).toBeNull();
    expect(spotForSymbol(previousTicker, '')).toBeNull();
  });

  it('tags no price when the quote did not bring a usable one', () => {
    expect(tagSpot('AAPL', undefined)).toBeNull();
    expect(tagSpot('AAPL', null)).toBeNull();
    expect(tagSpot('AAPL', Number.NaN)).toBeNull();
    expect(tagSpot('AAPL', -1)).toBeNull();
    expect(tagSpot('AAPL', 0)).toBeNull();
    expect(tagSpot('AAPL', 191.5)).toEqual({ symbol: 'AAPL', spot: 191.5 });
  });
});
