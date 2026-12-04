/**
 * OCC roots of a CBOE board.
 *
 * One CBOE file holds every series of a ticker: the standard one (TSLA, QQQ), PM-
 * settled weeklies of an index (SPXW next to SPX) and adjusted series left by a
 * corporate action (B1SLA next to TSLA — a different deliverable, so a different
 * price at the same strike). The board must show one series per expiration:
 * mixed together, two contracts share a strike and the first one wins.
 *
 * Adjusted series carry a digit in their root; they are never the standard one.
 * Of the rest, the root equal to the ticker is preferred, then the most listed one.
 */
export const occRootOf = (occ: string): string => (occ && occ.length > 15 ? occ.slice(0, occ.length - 15).trim() : '');

/** PM-settled weekly root of each index. */
const INDEX_WEEKLY: Record<string, string> = { SPX: 'SPXW', NDX: 'NDXP', RUT: 'RUTW', VIX: 'VIXW', XSP: 'XSP', DJX: 'DJX' };

export const isAdjustedRoot = (root: string) => /\d/.test(root);

/** The root to show for one expiration, or null when it has only adjusted series. */
export function standardRoot(roots: readonly string[], symbol: string): string | null {
  const counts = new Map<string, number>();
  for (const root of roots) if (root && !isAdjustedRoot(root)) counts.set(root, (counts.get(root) ?? 0) + 1);
  if (!counts.size) return null;
  const ticker = symbol.toUpperCase().replace(/^[_^]/, '');
  if (counts.has(ticker)) return ticker;
  // An index trades its PM-settled weeklies under their own root; other roots of the
  // same index on that date (SPXO …) are special settlements, not the board.
  const weekly = INDEX_WEEKLY[ticker];
  if (weekly && counts.has(weekly)) return weekly;
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
}

/** The contracts of one expiration that belong to its standard series. */
export function standardSeries<T extends { option: string }>(contracts: readonly T[], symbol: string): T[] {
  const root = standardRoot(contracts.map(c => occRootOf(c.option)), symbol);
  return root === null ? [] : contracts.filter(c => occRootOf(c.option) === root);
}

/** CBOE quotes `iv` as a fraction (0.4795 = 47.95 %); the app works in percent. */
export const cboeIvPercent = (iv: number | null | undefined): number => (typeof iv === 'number' && Number.isFinite(iv) && iv > 0 ? iv * 100 : 0);

/** Today's date in New York (YYYY-MM-DD): US options expire on New York dates. */
export function newYorkDate(now = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
}
