/**
 * Ownership of the two kinds of work an options workspace runs at once.
 *
 * A workspace asks two different questions of its data providers, and the two
 * answers do not expire together:
 *
 * - "What is this ticker worth, and which expirations does it have?" — the
 *   answer belongs to a TICKER alone. Only a full load may take it, so a ticker
 *   change retires the previous ticker's quote and list and nothing else can.
 * - "What does this expiration's board look like?" — the answer belongs to a
 *   ticker AND an expiration. Both a load's board phase and a manual expiration
 *   pick take it, so whichever of them is newest is the only one that may put a
 *   board on screen.
 *
 * One shared lane for both was the bug this splits: a pick that legitimately
 * claimed the board also claimed the quote and the expiration list, so the
 * selection the user was on lost the price and the options it was still waiting
 * for — and a board could be centred on nothing but a price that had been voided
 * on purpose. Two lanes keep the pick's win exactly as large as it should be.
 *
 * Both lanes are monotonic counters, never a key built from the current
 * selection: an abandoned request has to stay dead even if the user moves away
 * and comes back to the same ticker and expiration.
 */

/** Whoever holds the board lane. Nothing less, nothing more. */
export interface BoardOwner {
  /** True while no newer board request (a load's board phase or a newer pick) has taken over. */
  ownsChain: () => boolean;
}

/** A full data load: holds the quote/list lane, and holds the board lane it claimed with it. */
export interface DataOwner extends BoardOwner {
  /** True while no newer load has taken the quote and the expiration list from this one. */
  ownsData: () => boolean;
}

export class RequestLanes {
  private dataToken = 0;
  private chainToken = 0;

  /**
   * Starts a full load: it takes the quote/list lane, and claims the board lane
   * in the same instant so a pick that lands while the quote is still away
   * takes the board off this load (rather than this load overwriting it later).
   */
  startLoad(): DataOwner {
    const data = ++this.dataToken;
    const chain = ++this.chainToken;
    return {
      ownsData: () => this.dataToken === data,
      ownsChain: () => this.chainToken === chain,
    };
  }

  /**
   * Starts a board-only request — the user picking an expiration.
   *
   * It takes the board lane and nothing else: the returned owner cannot even be
   * asked whether it owns the quote, because it does not. The current
   * selection's quote and expiration list belong to the load that fetched them
   * and commit when they arrive.
   */
  startBoardRequest(): BoardOwner {
    const chain = ++this.chainToken;
    return { ownsChain: () => this.chainToken === chain };
  }
}
