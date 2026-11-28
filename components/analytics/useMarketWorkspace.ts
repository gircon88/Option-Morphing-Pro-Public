import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { ToolEmbedContext } from './toolEmbed';
import { DataSource, MarketQuote, OptionChainData } from '../../types';
import { toolMarketRouter as marketRouter } from '../../services/marketRouter';
import { ChainIdentity, ChainSelection, isChainCurrent, legSymbolForChain } from '../../domain/chainIdentity';
import { RequestLanes } from '../../domain/requestLanes';
import { normalizeSymbol, spotForSymbol, tagSpot, TaggedSpot } from '../../domain/selectionIdentity';

export function querySymbol(fallback = 'QQQ') {
  return new URLSearchParams(window.location.search).get('symbol')?.toUpperCase() || fallback;
}

export function useMarketWorkspace(initialSymbol?: string) {
  // A tool embedded as a tab starts on the workspace's ticker; a tool window on its ?symbol=.
  const embed = useContext(ToolEmbedContext);
  const [symbol, setSymbol] = useState(initialSymbol ?? embed?.symbol ?? querySymbol());
  const [quote, setQuote] = useState<MarketQuote | null>(null);
  const [expirations, setExpirations] = useState<string[]>([]);
  const [expiration, setExpiration] = useState('');
  const [chain, setChain] = useState<OptionChainData | null>(null);
  /**
   * Identity of the chain in `chain` — the ticker, source and expiration it was
   * actually fetched for. Written in the same block as `chain`, so the two are
   * never seen apart. Needed because a `load` whose symbol/expiration moved on
   * can still land a chain that no longer matches the current selection, and a
   * leg must be stamped with the chain's own ticker, never a leftover one.
   */
  const [committedChain, setCommittedChain] = useState<ChainIdentity | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  /**
   * Two lanes, because this workspace does two kinds of work that do not expire
   * together: the quote and the expiration list belong to a ticker alone, the
   * board and its identity belong to a ticker AND an expiration. A full load
   * takes both; a manual expiration pick takes only the board — which is what
   * lets a pick retire an older board without stranding the selection the user
   * is on without the price or the options it is still waiting for. See
   * `domain/requestLanes`.
   */
  const lanesRef = useRef(new RequestLanes());

  /**
   * Ticker the expiration list, the selected expiration and the board on screen
   * belong to. It is what makes a ticker change visible at the instant it
   * happens: options and a board struck for the ticker being left are not
   * choices for the one arriving, so they are cleared rather than offered — and
   * the board's own identity check would refuse it anyway.
   */
  const boardSymbolRef = useRef<string | null>(null);

  /**
   * The last spot this workspace committed, tagged with the ticker it was
   * fetched for. A board has to be centred on a price, and a bare number cannot
   * say whose price it is: between two tickers, the previous one's spot is
   * another ticker's price and never a valid moneyness anchor.
   */
  const spotRef = useRef<TaggedSpot | null>(null);

  /**
   * The selected expiration, readable from inside an async path. Reading the
   * state instead would let a load that started before a manual pick write the
   * pre-pick expiration back and move the selection out from under the user.
   */
  const expirationRef = useRef('');

  /**
   * Loads the ticker's data: quote, expiration list, then the board for the
   * expiration that list settles on.
   */
  const load = useCallback(async (requestedExpiration?: string) => {
    // The ticker as the data layer spells it, decided once for this request:
    // every tag, comparison and commit below uses this, never the raw input.
    const sym = normalizeSymbol(symbol);
    // A ticker change, at the instant it happens: retire what the previous
    // ticker left on screen rather than offer it as this one's — its price, its
    // list of options, the option picked off that list, its board and the price
    // that board was centred on. Between two tickers this workspace has no
    // current price, and it says so. A refresh of the ticker we are already on
    // (no previous owner, or the same one) keeps the answer on screen until this
    // request replaces it.
    const leftSymbol = boardSymbolRef.current;
    if (leftSymbol !== sym) {
      boardSymbolRef.current = sym;
      if (leftSymbol !== null) {
        setQuote(null);
        setExpirations([]);
        setExpiration('');
        expirationRef.current = '';
        setChain(null);
        setCommittedChain(null);
        spotRef.current = null;
      }
    }
    // Ownership of this request: the quote and the list (a newer load is the
    // only thing that can take them) and the board it will build, claimed in the
    // same instant — from here a manual pick can take the board from us, and if
    // it does, this load keeps its hands off the expiration, the board and its
    // identity.
    const { ownsData, ownsChain } = lanesRef.current.startLoad();
    // Which half of the selection this request is working on. The quote and the
    // expiration list belong to the ticker alone (the data lane); the board
    // belongs to the ticker AND an expiration (the board lane). A failure is
    // reported for the half it hit, and only while this request still owns it.
    let onBoardLane = false;
    setLoading(true);
    setError('');
    try {
      marketRouter.setSource(DataSource.MANUAL);
      const nextQuote = await marketRouter.getUnderlying(sym);
      // The ticker moved while the quote was away: even this quote is no longer
      // this workspace's answer, so the whole continuation is gone.
      if (!ownsData()) return;
      const nextExpirations = await marketRouter.getExpirations(sym);
      if (!ownsData()) return;
      const list = nextExpirations?.formatted || [];
      // The expiration to build on: what this load was asked for, else what the
      // user is on right now (a pick that landed while we were away included —
      // read from the ref, never from a render that predates it), else the
      // ticker's own first expiry.
      const currentExpiration = expirationRef.current;
      const selected = requestedExpiration && list.includes(requestedExpiration)
        ? requestedExpiration
        : currentExpiration && list.includes(currentExpiration) ? currentExpiration : list[0] || '';
      // The price this ticker actually stands behind, tagged with the ticker it
      // was fetched for, so a board can never be centred on another one's.
      spotRef.current = tagSpot(sym, nextQuote?.spot);
      // The quote and the expiration list commit while this load owns them, and
      // a pick never takes that away: they are answers about this ticker, and
      // the user is still on this ticker. That is the whole point of the split —
      // picking an expiry must not strand the selection without its quote or
      // its list of options.
      setQuote(nextQuote);
      setExpirations(list);
      if (!ownsChain()) {
        // A pick (or a newer load) holds the board now: it applies the
        // expiration, fetches that board and ends the spinner for it. We leave
        // the selection, the board and its identity exactly as that request
        // made them, having committed the data above, which is still ours.
        return;
      }
      // From here the request works on the board, and its failure — if it has
      // one — is a board failure, owned by the board lane alone.
      onBoardLane = true;
      const nextChain = selected
        ? await marketRouter.getOptionChain(sym, selected, spotForSymbol(spotRef.current, sym) ?? undefined)
        : null;
      // Board and identity commit together, and only while nobody newer holds
      // the board. Tagged with the ticker this load asked for, the source this
      // workspace always runs on (MANUAL) and the expiration it settled on: if
      // the ticker or the expiration moved while this was in flight, the
      // identity will not match the new selection and the board correctly reads
      // as stale, so it stamps no legs.
      if (!ownsChain()) return;
      expirationRef.current = selected;
      setExpiration(selected);
      setChain(nextChain);
      setCommittedChain(nextChain ? { symbol: sym, source: DataSource.MANUAL, expiration: selected } : null);
    } catch (reason) {
      // The failure of a request the ticker has already left behind is neither
      // an error this workspace should show nor state it should own; the newer
      // request reports its own.
      if (!ownsData()) return;
      // And a board that failed after the board lane moved on is not this
      // selection's error either: the user picked another expiration, or a newer
      // load took the board back, while this one was away. What broke is a board
      // for an expiration nobody is waiting on any more, and the request that
      // holds the board reports its own state. The quote and the list above stay
      // on the data lane, where a pick can never reach them.
      if (onBoardLane && !ownsChain()) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      // Only the request that still owns both halves of this selection may end
      // the spinner: a superseded load, or one whose board a newer pick has
      // taken over, must never clear the indicator that work has raised.
      if (ownsData() && ownsChain()) setLoading(false);
    }
  }, [symbol]);

  const changeExpiration = useCallback(async (value: string) => {
    const sym = normalizeSymbol(symbol);
    // The board belongs to the pick, and ONLY the board: taking the board lane
    // means a board an older load or an older pick still has in flight can no
    // longer commit, so this one is the only board that can land. The quote and
    // the expiration list are deliberately left with the load that is fetching
    // them — a pick is a choice within the current selection, not a new
    // selection, and voiding that data used to leave the board the user picked
    // with no price under it and no options to choose from.
    const { ownsChain } = lanesRef.current.startBoardRequest();
    // The pick is the selection right now: apply it before asking. (A load this
    // superseded could move the selection back, which is what the ownership
    // check below stops.)
    expirationRef.current = value;
    setExpiration(value);
    // And the pick retires the board it leaves, identity and all, before it asks.
    // The identity check alone cannot do that: it names ticker, source and
    // expiration, so a board fetched for an earlier visit to THIS expiration
    // (A → B → A) matches again the moment the expiration name does — and so does
    // one the user just re-picked from the list, which forces a fresh request for
    // an expiration already on screen. Left standing, that board would read as
    // current while this request is away, and for good if the request fails, and
    // a leg could be struck off a board nothing has confirmed. Only a successful
    // answer below brings a tradeable board back; a refresh of the selection the
    // user never left is not a transition and keeps its board (see `load`).
    setChain(null);
    setCommittedChain(null);
    setLoading(true);
    setError('');
    try {
      // The price this ticker stands behind, or none at all: a board is never
      // centred on the spot another ticker's quote left behind, which is what a
      // pick made while a ticker change is in flight would otherwise reuse.
      const spot = spotForSymbol(spotRef.current, sym) ?? undefined;
      const nextChain = await marketRouter.getOptionChain(sym, value, spot);
      // A newer load or pick owns the board now: this answer belongs to an
      // expiration (or a ticker) the user has already moved past.
      if (!ownsChain()) return;
      setChain(nextChain);
      // Commit the board's identity with the board, for the ticker and the
      // freshly-picked expiration this call asked for.
      setCommittedChain(nextChain ? { symbol: sym, source: DataSource.MANUAL, expiration: value } : null);
    } catch (reason) {
      // A board failure is the newest board request's to report, and only for the
      // expiration that is still the selection: a rejection of a board the user
      // has moved past describes a board nobody is looking at, and the request
      // that holds the lane reports its own state. The current pick's own failure
      // does surface, so a board that cannot load is never silently missing.
      if (!ownsChain() || expirationRef.current !== value) return;
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (ownsChain()) setLoading(false);
    }
  }, [symbol]);

  useEffect(() => { void load(); }, [symbol]);

  // The current selection this board must match to be tradable: the ticker and
  // expiration the user is looking at now, on the source this workspace always
  // runs (MANUAL). The ticker as the data layer spells it, because that is how
  // every identity above is tagged.
  const selection: ChainSelection = { symbol: normalizeSymbol(symbol), source: DataSource.MANUAL, expiration };

  return {
    symbol,
    setSymbol,
    quote,
    expirations,
    expiration,
    changeExpiration,
    chain,
    loading,
    error,
    /**
     * Re-asks for this ticker, keeping the expiration the user is on right now
     * (read from the ref, so a pick that has not re-rendered yet is respected).
     * A refresh is not a transition: nothing is cleared on the way out, so the
     * board stays on screen until this request replaces it.
     */
    refresh: () => load(expirationRef.current),
    /** True only while `chain` is the board the current selection asked for. */
    chainIsCurrent: isChainCurrent(committedChain, selection),
    /**
     * The ticker to stamp a leg with for a click on `clickedExpiration`: the
     * committed chain's own, validated ticker, or null when the board does not
     * match the current selection (so nothing is added). Never a leftover value.
     */
    legSymbolFor: (clickedExpiration: string) => legSymbolForChain(committedChain, selection, clickedExpiration),
  };
}
