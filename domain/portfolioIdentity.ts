import { normalizeSymbol } from './selectionIdentity';

/**
 * Identity of a portfolio — "whose legs are these, and which record do they belong
 * in".
 *
 * A workspace has two tickers, not one. There is the one it is actually ON —
 * committed, resolved, the ticker a quote, a chain, a preference and a saved
 * portfolio all speak the same language about — and there is the text sitting in the
 * header's search box while the user is still typing it. Both are a ticker as far as
 * a piece of code is concerned, and one state variable cannot hold both, so every
 * operation on the position has to be asked which of the two it means. Reading a
 * portfolio, writing one, pricing a board or exporting a file all mean the COMMITTED
 * one: they describe a position, and a position belongs to the ticker it was built
 * for.
 *
 * Getting that wrong is not cosmetic — it corrupts a saved portfolio. While `NVDA`
 * was on screen, typing `A` and then `AP` in the header used to run the load against
 * `A`, then `AP`, and the save against whichever ticker the render happened to hold:
 * legs belonging to one ticker were filed under another's name, and an import's legs
 * were read straight back off the disk and thrown away.
 *
 * So ownership is tracked rather than inferred from timing. The previous
 * implementation used an `isRestoring` flag plus two `setTimeout`s to guess when a
 * load had "settled", which is a guess about how long React takes rather than a fact
 * about the data, and it lost both races above. A position instead carries the key of
 * the record it was taken from, written in the SAME commit as those legs: a save is
 * allowed exactly when the position still belongs to the record being written to, and
 * a load may only overwrite a position that does not yet belong to the ticker it is
 * loading. No timers, no assumptions about the order effects settle in.
 */
export interface PortfolioIdentity<T> {
  /**
   * The position, or null for "empty". Empty is deliberately not the same thing as
   * "unowned": an empty portfolio that belongs to AAPL is AAPL's (and its first leg
   * is that record's first save), while a position nobody owns yet is nobody's and
   * must not be written into the first record that comes along.
   */
  readonly value: T | null;
  /** The portfolio key the position was taken from, or null when it is unowned. */
  readonly owner: string | null;
}

/**
 * The storage key a portfolio is filed under. It takes the COMMITTED ticker only: a
 * half-typed header string must never name a record, which is what made the old
 * per-keystroke load read, and the per-render save write, the wrong file.
 *
 * Normalised the way `domain/selectionIdentity` and `components/analytics/storage`
 * spell a ticker, so the two portfolio implementations — the workspace's own record
 * and the analytics tools' — name one portfolio for one company rather than two
 * records differing by letter case.
 */
export function portfolioKey(symbol: string): string {
  return `om_portfolio_${normalizeSymbol(symbol)}`;
}

/**
 * The header's text as a committed ticker, or null when it names none. This is the
 * only door from the draft to the workspace, and what comes through it is spelled the
 * way a portfolio key, a preference and a data request spell a ticker — so the record
 * the workspace reads, the one it writes and the one it asks quotes for cannot be
 * three names for one company.
 */
export function commitTicker(draft: string): string | null {
  return normalizeSymbol(draft) || null;
}

/**
 * Tag a position with the portfolio it belongs to. Called by the operations that may
 * legitimately take ownership of a position — reading a record, importing a file —
 * and never by an edit: an edit can only touch the position already on screen, which
 * carries the ownership it arrived with.
 */
export function ownPortfolio<T>(value: T | null, symbol: string): PortfolioIdentity<T> {
  return { value, owner: portfolioKey(symbol) };
}

/**
 * An unowned position: nothing has been loaded or imported into it yet.
 *
 * `PortfolioIdentity<never>` rather than `<null>`: it holds no legs at all, so it fits
 * any position's type — the workspace's `OptionLeg[]` included — and a state update
 * that clears ownership is always well-typed.
 */
export const UNOWNED: PortfolioIdentity<never> = Object.freeze({ value: null, owner: null });

/**
 * Does this position belong to the given ticker's record?
 *
 * Two answers matter and they are different questions. Yes is what an import looks
 * like from the load effect's side: the file's legs and the file's ticker land in one
 * commit, and the load that runs after them finds the position already owned by the
 * ticker it was about to read — so it leaves the imported legs alone instead of
 * overwriting them with the record that was there before the file arrived. No is what
 * switching tickers looks like, and it is the moment a save must be refused: the
 * position on screen is the ticker being left, and the ticker being entered has a
 * record these legs must not be written into.
 */
export function ownsPortfolio(position: PortfolioIdentity<unknown>, symbol: string): boolean {
  return position.owner !== null && position.owner === portfolioKey(symbol);
}

/**
 * The legs a write may file under `committedSymbol`, or null for "touch nothing".
 *
 * A ticker that names nothing (empty, whitespace) writes no record, and a position
 * that is unowned — a load that has not run yet, a workspace that has never read
 * anything — belongs to no record at all, so there is nothing true to say about where
 * these legs go. Refusing costs one commit: the next one holds the loaded legs, owned
 * by the ticker they were read for, and writes them there.
 */
export function saveableLegs<T>(
  position: PortfolioIdentity<T>,
  committedSymbol: string
): T | null {
  const committed = commitTicker(committedSymbol);
  if (committed === null) return null;
  return ownsPortfolio(position, committed) ? position.value : null;
}
