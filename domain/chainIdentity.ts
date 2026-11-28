import { DataSource } from '../types';

/**
 * Identity of a committed option chain — "which board is this, exactly".
 *
 * The board (`OptionChainData`) cannot answer that on its own: it carries the
 * expiration it was built for and the provider string that served it, but not
 * the ticker it was fetched for, and its `source` names the feed that answered
 * rather than the source the user selected. So the identity is tracked next to
 * the chain and committed atomically with it.
 */
export interface ChainIdentity {
  /** The ticker, normalised exactly as the data layer spells it, the chain was fetched for. */
  symbol: string;
  /**
   * The source the user had selected when the chain was fetched — NOT the
   * provider that actually served it. Tagging the selection (not the feed) is
   * what keeps the IBKR -> public-feed fallback valid for the board an IBKR
   * selection is showing: the chain came from the public feed, but it is still
   * "the IBKR board" as far as the current selection is concerned.
   */
  source: DataSource;
  /** The expiration the chain was fetched for. */
  expiration: string;
}

/** The current selection a board has to match to be considered ours. */
export interface ChainSelection {
  /** The ticker the workspace is looking at, as the data layer spells it. */
  symbol: string;
  /** The source the user has selected right now. */
  source: DataSource;
  /** The expiration the user has selected right now. */
  expiration: string;
}

/**
 * True only while the committed board is the chain the current selection asked
 * for: the same ticker, the same source and the same expiration. Any of the
 * three moving — a symbol change, a source change, an expiration change — makes
 * the board that is still on screen stale, and it stops passing until a fresh
 * chain for the new selection commits.
 */
export function isChainCurrent(chain: ChainIdentity | null, selection: ChainSelection): boolean {
  if (!chain) return false;
  return (
    chain.symbol === selection.symbol &&
    chain.source === selection.source &&
    chain.expiration === selection.expiration
  );
}

/**
 * The single decision that turns "click a price on the board" into a leg.
 *
 * It returns the ticker to stamp the leg with — the CHAIN's own, validated
 * ticker — and only while three things all hold:
 *   1. a board is actually committed;
 *   2. it matches the current selection on ticker, source and expiration
 *      (`isChainCurrent`);
 *   3. the expiration the click came in on is the expiration that board was
 *      built for, so a click can never trade off a board the header has already
 *      moved past.
 *
 * Returning `null` means "do not add anything". Crucially the returned symbol
 * is `chain.symbol`, never the leftover `market.symbol`: a valid chain fetched
 * for MSFT while the workspace still shows AAPL's last quote (before the new
 * quote commits) produces an MSFT leg, never an AAPL one.
 */
export function legSymbolForChain(
  chain: ChainIdentity | null,
  selection: ChainSelection,
  clickedExpiration: string,
): string | null {
  if (!isChainCurrent(chain, selection)) return null;
  if (clickedExpiration !== chain!.expiration) return null;
  return chain!.symbol;
}
