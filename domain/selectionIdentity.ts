import { DataSource } from '../types';

/**
 * Identity of the selection a workspace is looking at: which ticker, on which
 * provider, at which generation of "being looked at".
 *
 * A ticker and a source are not enough to say "the same selection". The user
 * can leave AAPL-on-IBKR, browse three other boards, and come back to
 * AAPL-on-IBKR; comparing the two pairs says they match, while every
 * price, snapshot and board centre that was cached before the trip belongs to
 * a moment the user has already left behind. So a transition is recorded by a
 * generation that only ever moves forward: leaving and returning produces a
 * different generation than the one the cache is tagged with, and the cached
 * answer is dead without anybody having to compare pairs.
 */
export interface SelectionRecord {
  /** The ticker, normalised exactly as the data layer spells it. */
  readonly symbol: string;
  /** The provider the user has selected. */
  readonly source: DataSource;
  /**
   * Monotonic counter, taken from the workspace's own ledger. It moves on every
   * actual transition between one (ticker, source) pair and the next — including
   * the transition that returns to a pair the user was already on earlier.
   */
  readonly generation: number;
}

/** Anything the workspace cached for one exact selection carries its generation. */
export interface CachedForSelection {
  readonly generation: number;
}

/** A quote's identity: which selection it was fetched for. */
export interface CachedQuoteIdentity extends CachedForSelection {
  readonly symbol: string;
  readonly source: DataSource;
}

/** A price the workspace stood behind, tagged with the selection it came from. */
export interface CachedSpot extends CachedQuoteIdentity {
  readonly spot: number;
}

/** The ticker half of a selection, exactly as the data layer spells it. */
export function normalizeSymbol(symbol: string): string {
  return (symbol || '').trim().toUpperCase();
}

/**
 * Records that the workspace is now looking at `symbol` on `source`.
 *
 * The same normalised pair as before is not a transition: it is a refresh of
 * the selection the user never left, so `changed` is false and the generation
 * stands — whatever was cached for it (a quote the user has not replaced yet,
 * the price a board was centred on) stays current until this
 * refresh commits its own answer.
 *
 * Anything else is a transition and takes the next generation. Because the
 * counter only moves forward, no pair comparison can revive an answer left
 * behind — not even the trip away from a pair and back to it.
 */
export function enterSelection(
  previous: SelectionRecord | null,
  symbol: string,
  source: DataSource,
): { selection: SelectionRecord; changed: boolean } {
  const next = normalizeSymbol(symbol);
  if (previous && previous.symbol === next && previous.source === source) {
    return { selection: previous, changed: false };
  }
  return {
    selection: { symbol: next, source, generation: (previous?.generation ?? 0) + 1 },
    changed: true,
  };
}

/**
 * True while `cached` was tagged with the generation the current selection has.
 * A cache tagged with any other generation — the ticker that was replaced, the
 * provider that was switched away from, or this same pair as it stood before
 * the user left it — is not an answer for what is on screen now.
 */
export function isCachedForSelection<T extends CachedForSelection>(
  cached: T | null | undefined,
  selection: SelectionRecord | null,
): cached is T {
  return !!cached && !!selection && cached.generation === selection.generation;
}

/** Tags a committed quote with the selection it was fetched for. */
export function quoteIdentityFor(selection: SelectionRecord): CachedQuoteIdentity {
  return { generation: selection.generation, symbol: selection.symbol, source: selection.source };
}

/** Tags a committed price with the selection it was fetched for. */
export function spotFor(selection: SelectionRecord, spot: number): CachedSpot {
  return { ...quoteIdentityFor(selection), spot };
}

/**
 * The only price `selection` may reuse: a cached spot that was tagged with this
 * exact generation and names this exact ticker and provider. Anything else
 * returns null, so a board is centred on nothing rather than on a price left
 * behind by another ticker, another provider, or the same pair before the user
 * left it.
 */
export function spotForSelection(cached: CachedSpot | null, selection: SelectionRecord | null): number | null {
  if (!cached || !selection) return null;
  // Two things have to hold: the generation is this selection's own moment, and
  // the provider tagged underneath is the one now selected. The ticker and the
  // usability of the price itself are the tag's own rule, below.
  if (cached.generation !== selection.generation) return null;
  if (cached.source !== selection.source) return null;
  return spotForSymbol(cached, selection.symbol);
}

/**
 * A price that says which ticker it was fetched for.
 *
 * A bare number cannot answer that, and a workspace that hands one to a chain
 * request cannot tell whether it is the price of the ticker it is about to ask
 * about. Tagging the price once, at the moment it commits, is what makes the
 * question answerable at the moment it is asked.
 */
export interface TaggedSpot {
  readonly symbol: string;
  readonly spot: number;
}

/**
 * Tags a freshly committed price with the ticker it was fetched for, and
 * retires the tag when there was no usable price to tag: a quote that brought
 * no finite positive spot leaves the workspace standing behind nothing.
 */
export function tagSpot(symbol: string, spot: number | null | undefined): TaggedSpot | null {
  if (spot === null || spot === undefined || !Number.isFinite(spot) || spot <= 0) return null;
  return { symbol: normalizeSymbol(symbol), spot };
}

/**
 * The only price a request for `symbol` may reuse: the tagged one, and only
 * while its tag names that ticker. A workspace between two tickers (the new
 * quote has not arrived yet) gets `undefined`, so the request goes out without
 * a price rather than with another ticker's.
 */
export function spotForSymbol(cached: TaggedSpot | null | undefined, symbol: string | null | undefined): number | null {
  if (!cached || !symbol) return null;
  if (cached.symbol !== normalizeSymbol(symbol)) return null;
  return Number.isFinite(cached.spot) && cached.spot > 0 ? cached.spot : null;
}
