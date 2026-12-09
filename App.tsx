import React, { useState, useMemo, useCallback, useEffect, useRef, useDeferredValue } from 'react';
import {
  Plus, Trash2, Search, Zap, Lock, Unlock, Settings, ChevronDown, ChevronUp, History, TrendingUp,
  Clock, Activity, Wifi, WifiOff, RefreshCw, BarChart3, Timer, AlertCircle, Maximize2,
  Minimize2, ExternalLink, Power, ShieldCheck, Terminal, Bug, Briefcase, Layers, X, Loader2,
  ChevronLeft, ChevronRight, AreaChart as AreaChartIcon, Type, MinusCircle, PlusCircle, Save, Download, Upload, BookOpen, BookMarked, Copy
} from 'lucide-react';
import { OptionType, OptionLeg, MarketData, MarketQuote, AnalysisPoint, Greeks, PricingModel, DataSource, OptionChainData, IBKRPosition, IBKRCredentials, ChartCurve } from './types';
import { calculateOption, optionGreeks, optionPrice, type GreekRequest } from './services/pricingModels';
import { expirationHorizons, pnlAtHorizon, type PnlLeg } from './domain/positionPnl';
import { daysToExpiration } from './domain/dates';
import { findBreakEvens } from './domain/breakEvens';
import { ibkr } from './services/ibkrService';
import { IbkrChecklist, useIbkrCheck } from './components/IbkrSetup';
import marketRouter from './services/marketRouter';
import { ChainIdentity, isChainCurrent, legSymbolForChain } from './domain/chainIdentity';
import {
  CachedForSelection,
  CachedQuoteIdentity,
  CachedSpot,
  SelectionRecord,
  enterSelection,
  isCachedForSelection,
  normalizeSymbol,
  quoteIdentityFor,
  spotFor,
  spotForSelection
} from './domain/selectionIdentity';
import {
  PortfolioIdentity,
  UNOWNED,
  commitTicker,
  ownPortfolio,
  ownsPortfolio,
  portfolioKey,
  saveableLegs
} from './domain/portfolioIdentity';
import RiskChart from './components/RiskChart';
import NumberInput from './components/NumberInput';
import Select from './components/ui/Select';
import Checkbox from './components/ui/Checkbox';
import { MENU_PANEL, MENU_TITLE, menuItem } from './components/ui/menu';
import { formatNumber } from './domain/numberFormat';
import { formatDataTime } from './domain/marketTime';
import { buildPortfolioReport } from './domain/aiPrompt';
import AiPromptModal, { type PromptScope } from './components/AiPromptModal';
import { PORTFOLIO_COLORS, PORTFOLIO_IDS, groupByPortfolio, portfolioOf, type PortfolioId } from './domain/portfolioGroups';
import { CurveSelect, ExpirationSelect, ModelSelect, ProbRangeSelect } from './components/ChartControls';
import OptionChain from './components/OptionChain';
import { TOOLS, openAnalyticsWindow } from './components/analytics/ToolShell';
import { EmbeddedTool } from './components/analytics/AnalyticsRouter';
import DataHubMenu from './components/DataHubMenu';
import type { StrategyApplyMode, StrategyBoard } from './components/strategies/StrategyCatalog';
import type { BuiltLeg } from './domain/strategyCatalog';
import { recordPortfolioTrade } from './components/analytics/journalStore';
import { OPEN_EVENT, OPEN_KEY, type OpenRequest } from './components/analytics/workspaceLink';
import { loadWorkspacePreferences, saveWorkspacePreferences } from './services/workspacePreferences';
import { loadPortfolioView, savePortfolioView, type PortfolioSettings } from './services/portfolioViews';

// The strategy catalog loads with its tab.
const StrategyCatalog = React.lazy(() => import('./components/strategies/StrategyCatalog'));

import { version as APP_VERSION } from './package.json';
import { L, LANG, setLang } from './i18n';

const INITIAL_WORKSPACE = loadWorkspacePreferences();

// Fixed ErrorBoundary: Explicitly declare state type to satisfy TypeScript property access checks
class ErrorBoundary extends React.Component<{children: React.ReactNode}, {hasError: boolean, error: Error | null}> {
  state: { hasError: boolean; error: Error | null } = { hasError: false, error: null };
  constructor(props: any) { super(props); }
  static getDerivedStateFromError(error: Error) { return { hasError: true, error }; }
  componentDidCatch(error: Error, errorInfo: any) { console.error("App Crash:", error, errorInfo); }
  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen bg-slate-950 text-red-500 flex flex-col items-center justify-center p-8 text-center font-mono">
          <Bug className="w-16 h-16 mb-4 opacity-50" /><h1 className="text-2xl font-bold mb-2">{L('Portal Failure', 'Сбой приложения')}</h1>
          <div className="bg-slate-900 border border-red-900/50 p-4 rounded text-left overflow-auto max-w-2xl w-full mb-6">
            <code className="text-xs">{this.state.error?.toString()}</code>
          </div>
          <button onClick={() => window.location.reload()} className="px-4 py-2 bg-red-600 text-white rounded font-bold uppercase text-xs tracking-widest">{L('Reload Application', 'Перезапустить приложение')}</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Calendar days to an expiration ("3 DEC 26"), 0 for stock — see domain/dates. */
const getDTE = (exp: string) => daysToExpiration(exp);

/** Key of a slice price in `sliceOwners`. */
const sliceKey = (price: number) => price.toFixed(4);

// Helper for GCD calculation
const gcd = (a: number, b: number): number => b === 0 ? a : gcd(b, a % b);

const AppContent: React.FC = () => {
  const [dataSource, setDataSource] = useState<DataSource>(INITIAL_WORKSPACE.dataSource);
  const [ibkrConnected, setIbkrConnected] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [syncError, setSyncError] = useState(false);
  const [lastSyncTime, setLastSyncTime] = useState<Date | null>(null);
  /** Market time of the committed quote (epoch ms), as its source reported it. */
  const [quoteTime, setQuoteTime] = useState<number | null>(null);
  const [countdown, setCountdown] = useState(60);
  /** A short spin of the refresh button on every click, so a fast refresh is still visibly a refresh. */
  const [refreshPulse, setRefreshPulse] = useState(false);
  const [pollInterval, setPollInterval] = useState(INITIAL_WORKSPACE.pollInterval);
  const [priceFlash, setPriceFlash] = useState(false);
  const [ivFlash, setIvFlash] = useState(false);
  const [showLogin, setShowLogin] = useState(false);
  const ibkrCheck = useIbkrCheck(showLogin);
  const [ibkrStarting, setIbkrStarting] = useState(false);
  const [ibkrStartError, setIbkrStartError] = useState('');
  const [showHistory, setShowHistory] = useState(false);
  const [showIntervalMenu, setShowIntervalMenu] = useState(false);
  const [creds, setCreds] = useState<IBKRCredentials>({ username: '', password: '', pin: '', mode: 'paper' });

  // UI Scaling
  const [uiScale, setUiScale] = useState(INITIAL_WORKSPACE.uiScale);

  /**
   * The ticker the workspace is ON: committed, normalised, and the only ticker a
   * portfolio record, a preference, a data request or a tool window is ever named
   * for. It moves when the user submits the header, picks from the history or
   * imports a file — never while they type (see `tickerDraft`).
   */
  const [symbol, setSymbol] = useState(INITIAL_WORKSPACE.symbol);
  /**
   * The text in the header's search box, which is a different thing from the
   * ticker above and cannot be the same piece of state: a half-typed string is
   * still a string, and while it shared `symbol` every keystroke was a change of
   * selection — reading `om_portfolio_A` on the way to `AAPL`, saving the position
   * on screen into whichever record the last keystroke named, and pricing a board
   * for a ticker nobody had asked for. Typing now goes nowhere but here; it becomes
   * the workspace's ticker only where a selection is actually submitted, which is
   * also the one place that normalises it (`domain/portfolioIdentity`).
   */
  const [tickerDraft, setTickerDraft] = useState(INITIAL_WORKSPACE.symbol);
  const [symbolHistory, setSymbolHistory] = useState(INITIAL_WORKSPACE.symbolHistory);
  const [market, setMarket] = useState<MarketData>({
    symbol: INITIAL_WORKSPACE.symbol, spot: 445.50, iv: 18.5, hv: 16.2, dividend: 0.6, rate: 5.25
  });

  const [availableExpirations, setAvailableExpirations] = useState<string[]>([]);
  const [selectedExp, setSelectedExp] = useState(INITIAL_WORKSPACE.expirationsBySymbol[INITIAL_WORKSPACE.symbol] || '');
  const [expirationsBySymbol, setExpirationsBySymbol] = useState(INITIAL_WORKSPACE.expirationsBySymbol);
  const [visibleStrikes, setVisibleStrikes] = useState(INITIAL_WORKSPACE.visibleStrikes);
  const [realChainData, setRealChainData] = useState<OptionChainData | null>(null);
  /**
   * Identity of the chain currently in `realChainData` — the ticker, source and
   * expiration that board was actually fetched for. It is written in the same
   * synchronous breath as `realChainData` everywhere that chain changes (React
   * batches the two setters into one render), so a board and its identity can
   * never be seen apart, and the board is only actionable while this identity
   * still matches what the user has selected.
   */
  const [committedChain, setCommittedChain] = useState<ChainIdentity | null>(null);
  const [isChainLoading, setIsChainLoading] = useState(false);
  /** Expiration groups open on the option board (the selected one included). */
  const [expandedExps, setExpandedExps] = useState<string[]>([]);
  /**
   * Boards of the OTHER open groups, each tagged with the ticker, source and
   * expiration it was fetched for — the same identity rule as the selected
   * board, so a leg struck from any open group is checked against its own board.
   * Dropped wholesale when the ticker or the source changes.
   */
  const [extraBoards, setExtraBoards] = useState<Record<string, { chain: OptionChainData; identity: ChainIdentity; at: number }>>({});
  const extraBoardsGenRef = useRef(0);

  const [legs, setLegs] = useState<OptionLeg[]>([]);
  /**
   * Which portfolio's record the legs on screen came from, by key — or `null` for
   * "nobody's yet". See `domain/portfolioIdentity`: a position cannot answer that
   * question itself (`[{MSFT leg}]` and `[{AAPL leg}]` have the same shape), and
   * guessing it from timing is precisely how one ticker's trades used to end up
   * filed under another ticker's name. Written in the same breath as the legs, by
   * `showPosition`, and consulted by the save below.
   */
  const [positionOwner, setPositionOwner] = useState<string | null>(null);
  /**
   * Puts a position on screen together with the portfolio it belongs to. The two
   * are never written apart, so the legs can never sit on screen a commit ahead of
   * the ownership that says which record they may be filed into.
   */
  const showPosition = (position: PortfolioIdentity<OptionLeg[]>) => {
    setLegs(position.value ?? []);
    setPositionOwner(position.owner);
  };
  /** The AI ANALYSIS window: a prompt to copy into a chat with an AI. */
  const [showAiPrompt, setShowAiPrompt] = useState(false);
  const [scenarioIV, setScenarioIV] = useState(market.iv);
  const [scenarioDTE, setScenarioDTE] = useState(30); // Represents Days Remaining
  /** Probability range shaded on the chart: ±1σ/2σ/3σ around the price, or off. */
  const [probRange, setProbRange] = useState<0 | 1 | 2 | 3>(0);
  /** Expiration the risk chart is built for ('' = the position's nearest). */
  const [analysisExp, setAnalysisExp] = useState('');
  /** Tab of the analysis area: the risk profile, or an analytics tool key. */
  const [analysisTab, setAnalysisTab] = useState<string>('risk');
  /** Curves drawn on the risk chart, each on its own axis. */
  const [chartCurves, setChartCurves] = useState<ChartCurve[]>(['pnl']);
  const [pricingModel, setPricingModel] = useState<PricingModel>(PricingModel.BLACK_SCHOLES);
  const [zoomDomain, setZoomDomain] = useState<[number, number] | null>(null);
  const [priceSlices, setPriceSlices] = useState<number[]>([]);
  /** Portfolios each automatic slice came from, by `sliceKey`; a slice not in here was set by hand. */
  const [sliceOwners, setSliceOwners] = useState<Record<string, PortfolioId[]>>({});
  const [isSlicesExpanded, setIsSlicesExpanded] = useState(INITIAL_WORKSPACE.isSlicesExpanded);
  const [isChartExpanded, setIsChartExpanded] = useState(INITIAL_WORKSPACE.isChartExpanded);
  const [isPortfolioExpanded, setIsPortfolioExpanded] = useState(INITIAL_WORKSPACE.isPortfolioExpanded);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // --- Resizing Logic ---
  const [sidebarWidth, setSidebarWidth] = useState(INITIAL_WORKSPACE.sidebarWidth);
  const [isDragging, setIsDragging] = useState(false);
  const [isSidebarOpen, setIsSidebarOpen] = useState(INITIAL_WORKSPACE.isSidebarOpen);

  useEffect(() => {
    const timeout = window.setTimeout(() => saveWorkspacePreferences({
      schemaVersion: 1,
      symbol,
      symbolHistory,
      visibleStrikes,
      expirationsBySymbol,
      dataSource,
      pollInterval,
      uiScale,
      sidebarWidth,
      isSidebarOpen,
      isSlicesExpanded,
      isChartExpanded,
      isPortfolioExpanded
    }), 250);
    return () => window.clearTimeout(timeout);
  }, [symbol, symbolHistory, visibleStrikes, expirationsBySymbol, dataSource, pollInterval, uiScale, sidebarWidth, isSidebarOpen, isSlicesExpanded, isChartExpanded, isPortfolioExpanded]);

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
        if (!isDragging) return;
        const newWidth = Math.max(280, Math.min(800, e.clientX - 24));
        setSidebarWidth(newWidth);
    };

    const handleMouseUp = () => {
        setIsDragging(false);
    };

    if (isDragging) {
        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = 'col-resize';
        document.body.style.userSelect = 'none';
    } else {
        document.body.style.cursor = 'default';
        document.body.style.userSelect = 'auto';
    }

    return () => {
        document.removeEventListener('mousemove', handleMouseMove);
        document.removeEventListener('mouseup', handleMouseUp);
        document.body.style.cursor = 'default';
        document.body.style.userSelect = 'auto';
    };
  }, [isDragging]);
  // -----------------------

  const currentSymbolRef = useRef(symbol);
  useEffect(() => { currentSymbolRef.current = symbol; }, [symbol]);

  // --- Persistence Logic: Load on Symbol Change ---
  useEffect(() => {
    // The committed ticker, as the storage layer spells it. This effect runs on a
    // change of `symbol`, which is only ever a commit, so there is no half-typed
    // string left to read a record with.
    const next = normalizeSymbol(symbol);
    if (!next) return;

    // A position that already belongs to this ticker is the exception, and the
    // one thing that must survive being re-entered: an import writes the file's
    // legs and the file's ticker in one commit, so this effect runs AFTER them,
    // and reading the record over the top of that is what used to throw the
    // imported legs away. Nothing is cleared in that case either — the position
    // on screen is the one this ticker owns, which is the whole point.
    if (!ownsPortfolio({ value: legs, owner: positionOwner }, next)) {
      // Leaving a ticker: take the position it leaves behind off screen before
      // reading the next one, so nothing that belongs to the ticker being left can
      // be priced, rendered or — the part that used to corrupt a record — SAVED
      // under this ticker's name while its own is being read. There is no timer
      // here: the old `isRestoring` plus `setTimeout` pair was a guess about how
      // long React needs to settle state, and both races it was meant to close
      // stayed open (the save effect of the commit that moved the ticker still read
      // the previous render's `false`). Ownership is a fact about the data, so it
      // holds in the very commit that moved.
      setTickerDraft(next);
      showPosition(UNOWNED);
      setPriceSlices([]);
      try {
        const savedData = localStorage.getItem(portfolioKey(next));
        if (savedData) {
          const parsed = JSON.parse(savedData);
          // Legs and ownership land together: from the moment these legs are on
          // screen they say which record they came from, so the save below may file
          // them there and nowhere else.
          showPosition(ownPortfolio(Array.isArray(parsed.legs) ? parsed.legs : [], next));
          if (parsed.pricingModel) setPricingModel(parsed.pricingModel);
          if (parsed.priceSlices) setPriceSlices(parsed.priceSlices);
        } else {
          // No record yet. The empty board is still THIS ticker's, and the first
          // leg struck on it is the first save of its portfolio.
          showPosition(ownPortfolio([], next));
        }
      } catch (e) {
        // A record that will not parse is not a position. Start clean, owned, and
        // let the next save replace it — exactly what the old code did, minus the
        // window in which it would have saved the ticker being left into it.
        console.error("Failed to load portfolio", e);
        showPosition(ownPortfolio([], next));
      }
    }
  }, [symbol]);

  // The matching SAVE is further down, next to the price and selection identity.


  useEffect(() => {
    if (dataSource !== DataSource.IBKR && ibkrConnected) {
        ibkr.stopSession().then(() => setIbkrConnected(false));
    }
  }, [dataSource, ibkrConnected]);

  /**
   * Symbol the newest data request targets. The search box is free text until it
   * is submitted, so the workspace keys "what is selected" off this, not off the
   * input. Starts empty: nothing is selected until the first request runs.
   */
  const [requestedSymbol, setRequestedSymbol] = useState('');
  /**
   * Ticker (normalised) and source of the last quote that actually committed,
   * tagged with the generation of the selection it was fetched for. null means
   * never. The source is part of the identity: a price committed by one provider
   * is not the current price of another, so switching providers on the same
   * ticker leaves no current price while the new source is pending — and a
   * failed switch keeps it that way. The generation is what closes the third
   * door: moving away from a ticker-and-source pair and back to it must not
   * hand that pair's old price back either.
   */
  const [quotedSpot, setQuotedSpot] = useState<CachedQuoteIdentity | null>(null);

  /**
   * Identity of the selection the workspace is on: normalised ticker, selected
   * source and the generation of "being on that pair". `selectionRef` is the
   * ledger every request reads and writes; `selection` is the same record
   * published to React so a render can tell a live answer from a retired one.
   * The generation only moves forward, so an answer cached for a pair the user
   * left stays retired even after they come back to that exact pair.
   */
  const selectionRef = useRef<SelectionRecord | null>(null);
  const [selection, setSelection] = useState<SelectionRecord | null>(null);

  /** The ticker we are looking at, exactly as the data layer spells it. */
  const selectedSymbol = normalizeSymbol(requestedSymbol || symbol);
  /**
   * The only price this workspace may treat as current: a quote counts only
   * once it committed for the selection it was fetched for:
   * that ticker, that provider, and that pairing as it stands right now. So
   * neither the seeded `market.spot`, a price fetched for the ticker just
   * replaced, a price a previously selected provider left behind on this one,
   * nor the price this same ticker and provider had before the user went away
   * and came back can pass for the current one.
   */
  const liveSpot = isCachedForSelection(quotedSpot, selection) ? market.spot : null;
  const hasLiveSpot = liveSpot !== null && Number.isFinite(liveSpot) && liveSpot > 0;
  /** Same value, narrowed for the props that take `number | null`. */
  const currentSpot: number | null = hasLiveSpot ? liveSpot : null;


  // --- Persistence Logic: Save on Change ---
  useEffect(() => {
    // Whose record this commit may be filed into, and whether what is on screen
    // belongs there (`domain/portfolioIdentity`). Both are needed, and neither is a
    // stand-in for the other: the ticker says where the write would go, the
    // ownership says whether these legs are that ticker's. The commit that switches
    // tickers is exactly the one that used to write the ticker being left into the
    // record of the one being entered, because the save ran with the new name and
    // the old legs and nothing could tell them apart. Here it refuses, and the next
    // commit — the one that holds the loaded legs, owned by this ticker — writes
    // them. An unowned position saves nothing at all: there is no record these legs
    // can be vouched for.
    const owned = saveableLegs({ value: legs, owner: positionOwner }, symbol);
    if (owned === null) return;

    const dataToSave = {
        symbol,
        legs: owned,
        pricingModel,
        priceSlices,
        timestamp: Date.now()
    };

    localStorage.setItem(portfolioKey(symbol), JSON.stringify(dataToSave));
  }, [legs, positionOwner, pricingModel, priceSlices, symbol]);

  /**
   * The board on screen is ours to look at and to trade off only while the chain
   * it holds was fetched for the ticker, the source AND the expiration the user
   * has selected right now. The moment any of those moves, the board still in
   * `realChainData` belongs to the selection being left behind (or to the one
   * still loading), and until a chain for the current selection commits this is
   * false: the add-leg buttons go dead and `handleAddLeg` refuses to mutate.
   * The identity is tagged with the *selected* source, so an IBKR selection
   * served by the public fallback still counts as current.
   */
  const chainIsCurrent = isChainCurrent(committedChain, { symbol: selectedSymbol, source: dataSource, expiration: selectedExp });
  /**
   * The data time in the header: the time the option board's prices are from when the
   * board on screen is current and its source says so, else the quote's own time.
   */
  const boardDataTime = chainIsCurrent && realChainData?.dataTime ? realChainData.dataTime : null;
  const dataTimeMs = boardDataTime ?? (hasLiveSpot ? quoteTime : null);
  const dataTimeSource = boardDataTime ? realChainData!.source : market.symbol ? L('quote', 'котировка') : '—';

  /** Bumped by every data request, so a late answer for a symbol or source the user left behind is dropped. */
  const syncRequestRef = useRef(0);
  /** Bumped by every option-chain request, so a late chain cannot overwrite a newer one. */
  const chainRequestRef = useRef(0);
  /**
   * Last price we committed, tagged with its symbol, its source and the
   * generation of the selection it was fetched for, readable from inside an
   * async path without going through a possibly stale render closure.
   */
  const committedSpotRef = useRef<CachedSpot | null>(null);

  /**
   * Applies the selection identity at an entry point — a submitted search, a
   * history pick, an imported portfolio, a source switch, the Refresh button,
   * the poll timer, the first sync — and returns the record this request runs
   * under.
   *
   * The same normalised ticker on the same source is not a transition: it is a
   * refresh of the selection the user never left, so the generation stands and
   * the answer on screen keeps its status until this request replaces it
   * instead of blanking the header while the new one is in flight.
   *
   * Anything else — another ticker, another provider, or the pair the user was
   * on before they left it — takes a fresh generation and retires everything the
   * selection being left cached: its quote and the price a board may be
   * centred on. The new selection starts without a current price and says so.
   */
  const applySelection = useCallback((nextSymbol: string, source: DataSource): SelectionRecord => {
    const entered = enterSelection(selectionRef.current, nextSymbol, source);
    selectionRef.current = entered.selection;
    setSelection(entered.selection);
    if (entered.changed) {
      setQuoteTime(null);
      setQuotedSpot(null);
      committedSpotRef.current = null;
    }
    return entered.selection;
  }, []);

  /**
   * Whether the selection has a current price right now, readable from
   * callbacks that outlive the render that created them — used to classify a
   * zoom window at the instant the chart generates it.
   */
  const hasLiveSpotRef = useRef(hasLiveSpot);
  useEffect(() => { hasLiveSpotRef.current = hasLiveSpot; }, [hasLiveSpot]);

  /**
   * Whether the zoom window in `zoomDomain` was generated while the active
   * selection had no current price. Such a window is centred on strikes and
   * slices — a stand-in scale, not a price — so the first quote committed for
   * the selection replaces it (see the quote commit in `syncMarketData`). A zoom generated over a live price is the user's work
   * and survives every later refresh of the same selection.
   */
  const zoomWithoutQuoteRef = useRef(false);

  /** Loads market data: the quote, the expirations and the selected board. */
  const syncMarketData = useCallback(async (targetSymbol?: string, sourceOverride?: DataSource) => {
    const sym = targetSymbol || currentSymbolRef.current;
    // The ticker as the data layer spells it, decided once for this request:
    // every identity tag, comparison and commit below uses this, never a raw
    // input and never `market.symbol` (which only moves on a quote commit).
    const symKey = normalizeSymbol(sym);
    const source = sourceOverride ?? dataSource;
    // This request owns a token. As soon as a newer one starts (another symbol,
    // another source, or simply a newer Refresh) every commit below is dropped,
    // including the error paths, so a late answer can never pose as current.
    const token = ++syncRequestRef.current;
    const isStale = () => syncRequestRef.current !== token;
    // From this instant on, the workspace is "about" this symbol: any price
    // committed for another one stops being current while this request is out.
    setRequestedSymbol(symKey);
    // And this is where the selection identity is applied for every entry point:
    // the request carries the record it was made under, and anything still
    // tagged with an older generation is retired the moment a real transition
    // happens — including the trip away from this ticker-and-source pair and
    // back to it, which no pair comparison would ever catch.
    const selectionAtRequest = applySelection(symKey, source);
    // Any board still in flight belongs to the symbol or source being left behind.
    chainRequestRef.current += 1;
    // The chain token this sync last wrote to the counter. While it is still
    // the newest, only this sync may touch the board, its error flag and its
    // loading indicator; if a newer request takes the counter over, the board
    // is no longer ours — the sync itself may still finish below though.
    let ownedChainToken = chainRequestRef.current;
    const ownsChainWork = () => chainRequestRef.current === ownedChainToken;
    setIsSyncing(true);
    setSyncError(false);

    if (targetSymbol) {
        setRealChainData(null);
        setCommittedChain(null);
        setAvailableExpirations([]);
        setSelectedExp('');
        // A zoom window belongs to one ticker: drop it so the chart re-centres
        // on the price this request brings back instead of showing the old one.
        setZoomDomain(null);
        // scenarioDTE will be updated via effects
    }

    try {
        marketRouter.setSource(source);
        let quote: MarketQuote | null = null;
        try {
          quote = await marketRouter.getUnderlying(sym);
        } catch (error) {
          if (isStale()) return;
          console.error('Quote Failure:', error);
          setSyncError(true);
          quote = null;
        }
        if (isStale()) return;
        // Only a quote for the symbol this request asked for may become the
        // workspace price; anything else leaves it without a current price.
        if (quote && quote.symbol.toUpperCase() !== symKey) {
          console.warn(`[Sync] Discarded a quote for ${quote.symbol} while ${sym} was selected.`);
          quote = null;
        }
        if (quote) {
            // The commit is tagged with the identity this request ran under: the
            // ticker it asked for, the source it ran on (not the provider that
            // actually served it, which is what keeps the IBKR → public-feed
            // fallback visible) and the generation of that pairing. Only the
            // selection holding that very generation may render or reuse it, so
            // this price cannot come back as current after the user leaves and
            // returns.
            // The first quote for THIS selection (nothing committed under the
            // generation this request runs under): a zoom window generated while
            // the selection had no price was scaled on strikes and slices as a
            // stand-in, and the real price replaces it. A later quote for the
            // same selection is a refresh and leaves the user's window alone.
            if (!isCachedForSelection(quotedSpot, selectionAtRequest) && zoomWithoutQuoteRef.current) {
              zoomWithoutQuoteRef.current = false;
              setZoomDomain(null);
            }
            setQuotedSpot(quoteIdentityFor(selectionAtRequest));
            committedSpotRef.current = spotFor(selectionAtRequest, quote.spot);
            setMarket(prev => ({
              ...prev,
              symbol: symKey,
              spot: quote!.spot,
              iv: quote!.iv || prev.iv
            }));
            setPriceFlash(true); setIvFlash(true);
            setTimeout(() => { setPriceFlash(false); setIvFlash(false); }, 1000);
            if (quote.iv) setScenarioIV(quote.iv);
            setLastSyncTime(new Date());
            setQuoteTime(quote.timestamp ? quote.timestamp * 1000 : null);
        }

        const exps = await marketRouter.getExpirations(sym);
        if (isStale()) return;
        // Owning this sync is not enough to write the board: the answer is only
        // ours to commit while nobody took the board over while we were away.
        // A manual expiration pick (or any newer board request) that landed
        // during `getExpirations` owns it now, and this request still owns its
        // own sync token — so it may finish below, but it may not replace the
        // selection the user just made, persist it, take the chain counter
        // away from that request, or clear the board it is filling. Not even
        // when this answer says the ticker has no expirations at all.
        if (!ownsChainWork()) {
            console.info('[Sync] A newer request owns the expiration board: left the selection and the board untouched.');
        } else if (exps && exps.formatted.length > 0) {
            setAvailableExpirations(exps.formatted);
            const preferredExpiration = expirationsBySymbol[sym] || (targetSymbol ? '' : selectedExp);
            let expToLoad = preferredExpiration;
            if (!preferredExpiration || !exps.formatted.includes(preferredExpiration)) {
                expToLoad = exps.formatted[0];
            }
            setSelectedExp(expToLoad);
            setExpirationsBySymbol(current => current[sym] === expToLoad ? current : { ...current, [sym]: expToLoad });
            setIsChainLoading(true);
            // The board is centred on a price the current selection actually
            // stands behind: the one this request just fetched, else the price
            // this very selection generation had already committed to it. Never
            // a leftover quote for another ticker, never one a previous provider
            // left behind on this one, and never the price this ticker-and-source
            // pair carried before the user went away and came back.
            const cachedSpot = spotForSelection(committedSpotRef.current, selectionAtRequest);
            const spotForChain = quote?.spot ?? cachedSpot ?? undefined;
            ownedChainToken = ++chainRequestRef.current;
            try {
              const chain = await marketRouter.getOptionChain(sym, expToLoad, spotForChain);
              // Success is only committed while nobody newer (an expiration
              // change, or a newer sync, which bumps the same counter) owns
              // the board: a late answer can never overwrite a fresher one.
              if (ownsChainWork()) {
                setRealChainData(chain);
                // The board and its identity commit together, tagged with the
                // ticker we asked for, the source this request ran on (not the
                // feed that served it, so the IBKR fallback stays current) and
                // the expiration we asked for — never with `market.symbol`,
                // which only moves on a quote and so may still name the ticker
                // the user left behind.
                setCommittedChain({ symbol: symKey, source, expiration: expToLoad });
                setIsChainLoading(false);
              }
            } catch (chainError) {
              console.error("Chain fetch error:", chainError);
              // The same ownership check guards the failure paths: while a
              // newer board request runs, this is neither our sync error to
              // raise nor our loading indicator to clear.
              if (ownsChainWork()) {
                setSyncError(true);
                setIsChainLoading(false);
              }
            }
        } else {
            // Nothing to show: also invalidates any chain still in flight.
            ownedChainToken = ++chainRequestRef.current;
            setRealChainData(null);
            setCommittedChain(null);
            setAvailableExpirations([]);
            setIsChainLoading(false);
        }
    } catch (e) {
        if (isStale()) return;
        console.error("Sync Failure:", e);
        // The same double guard as the continuation above: while a newer board
        // request owns the counter, this failure belongs to a board the user
        // already left behind, so it is neither our error banner to raise nor
        // our loading indicator to clear. The request they are waiting on
        // reports its own state; the console keeps this one.
        if (ownsChainWork()) {
            setSyncError(true);
            setIsChainLoading(false);
        }
    }
    if (isStale()) return;
    // Sync finalisation. It also runs after a stale-chain exit — when the
    // board above was taken over by a newer request but this sync still owns
    // the sync token — so the spinner and countdown end here, while the
    // newer chain work is left untouched.
    setIsSyncing(false);
    setCountdown(pollInterval);
  }, [dataSource, selectedExp, pollInterval, expirationsBySymbol, quotedSpot, applySelection]);

  /**
   * A manual expiration pick. It takes the board from anything still in flight:
   * the chain counter moves to it, so a sync whose expirations are still coming
   * back — and any earlier pick — is dropped when it lands instead of writing
   * over what the user just asked for.
   *
   * It also retires the board it leaves, at the instant of the transition. The
   * identity check alone cannot do that: it names ticker, source and expiration,
   * so a board fetched for an earlier visit to THIS expiration (A → B → A)
   * matches again the moment the expiration name does — and so does one the user
   * just re-picked from the list, which forces a fresh request for an expiration
   * already on screen. Left standing, that board would pass as current while the
   * new request is away, and for good if the request fails, and a leg could be
   * struck off a board nothing has confirmed. Only this pick's own successful
   * answer puts a tradeable board back; a refresh of the selection the user never
   * left is not a transition and keeps its board (see `syncMarketData`).
   */
  const handleExpirationChange = async (exp: string) => {
      // The ticker this board belongs to, as the data layer spells it. Not
      // `market.symbol`: that one only moves when a quote commits, so during a
      // symbol change it is still the ticker the user left behind — and asking
      // for that one's chain at this selection's price would mix two tickers.
      const sym = selectedSymbol;
      // The price this ticker and this provider actually stand behind in the
      // same instant as `sym` — the selection identity decides that, so the two
      // can never come from different selections. A selection with no current
      // price gets none: changing an expiration is not a reason to send a
      // provider a price request the user never made, never a quote another
      // provider left behind on this ticker, and never the price this pair
      // carried before the user went away and came back.
      const spotForChain = liveSpot ?? undefined;
      setSelectedExp(exp);
      setExpirationsBySymbol(current => ({ ...current, [sym]: exp }));
      // A transition retires the board it leaves, identity and all, before
      // anything is asked for: between two expirations this workspace has no
      // board, and it must not keep offering the one it arrived with — nor the
      // one an earlier visit to this very expiration left behind. Only the
      // answer below makes a board tradeable again.
      setRealChainData(null);
      setCommittedChain(null);
      setIsChainLoading(true);
      // Newest request wins: a board that arrives late for a previously selected
      // expiration is dropped, good board or not.
      const chainToken = ++chainRequestRef.current;
      try {
        const chain = await marketRouter.getOptionChain(sym, exp, spotForChain);
        if (chainRequestRef.current !== chainToken) return;
        setRealChainData(chain);
        // Commit this board's identity with the board, for the ticker, source
        // and expiration this pick asked for. `sym` is `selectedSymbol`, so a
        // pick made during a symbol change can never stamp the ticker the last
        // quote left behind.
        setCommittedChain({ symbol: sym, source: dataSource, expiration: exp });
      } catch (e) {
        if (chainRequestRef.current !== chainToken) return;
        console.error("Chain fetch error:", e);
      } finally {
        if (chainRequestRef.current === chainToken) setIsChainLoading(false);
      }
  };

  const handleDataSourceChange = (source: DataSource) => {
      setDataSource(source);
      marketRouter.setSource(source);
      if (source === DataSource.IBKR) { setIbkrStartError(''); setShowLogin(true); }
      void syncMarketData(undefined, source);
  };

  useEffect(() => { syncMarketData(); }, []);
  // A saved IBKR choice holds only while its gateway session does: without one the
  // app starts on the public feed rather than naming IBKR while serving CBOE/Yahoo.
  useEffect(() => {
    if (INITIAL_WORKSPACE.dataSource !== DataSource.IBKR) return;
    void ibkr.getSessionStatus().then(status => {
      if (status.state === 'connected') { setIbkrConnected(true); return; }
      setDataSource(DataSource.MANUAL);
      marketRouter.setSource(DataSource.MANUAL);
      void syncMarketData(undefined, DataSource.MANUAL);
    });
  }, []);


  useEffect(() => {
    const timer = setInterval(() => {
      setCountdown(prev => {
        if (prev <= 1) { syncMarketData(); return pollInterval; }
        return prev - 1;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, [syncMarketData, pollInterval, dataSource]);

  useEffect(() => {
    if (dataSource !== DataSource.IBKR) return;
    const interval = setInterval(async () => {
        const status = await ibkr.getSessionStatus();
        setIbkrConnected(status.state === 'connected');
    }, 5000);
    return () => clearInterval(interval);
  }, [dataSource]);

  // Fixed typing for activeLegs to ensure child hooks and logic infer the correct type
  const activeLegs = useMemo<OptionLeg[]>(() => legs.filter(l => l.isActive), [legs]);

  const allActive = useMemo(() => legs.length > 0 && legs.every(l => l.isActive), [legs]);
  const toggleAll = () => {
      const newState = !allActive;
      setLegs(prev => prev.map(l => ({ ...l, isActive: newState })));
  };

  // LOGIC FIX: Base DTE determines the "Today" point.
  // Fixed typing for baseDTE to ensure numeric arithmetic operations are valid
  /**
   * Active portfolio: the one the chart header's controls (Days to Expiration,
   * Scenario IV, Prob range, Curves, Expiration, Model) act on. The states
   * behind those controls always hold the ACTIVE portfolio's settings; the
   * others' settings wait in `pfSettings` and are swapped in on a switch. A
   * portfolio never opened yet follows the active one, with its own nearest
   * expiration.
   */
  const [activePortfolio, setActivePortfolio] = useState<PortfolioId>(1);
  const [pfSettings, setPfSettings] = useState<Partial<Record<PortfolioId, PortfolioSettings>>>({});
  const pendingDaysPassedRef = useRef<number | null>(null);
  const portfolioIds = useMemo(() => groupByPortfolio(legs).map(group => group.id), [legs]);
  const activePf: PortfolioId = portfolioIds.includes(activePortfolio) ? activePortfolio : (portfolioIds[0] ?? 1);
  const comparePortfolios = useMemo(() => groupByPortfolio(activeLegs).length > 1, [activeLegs]);
  /** Legs the header controls describe: the active portfolio's while portfolios are compared, else all. */
  const scopeLegs = useMemo(
    () => (comparePortfolios ? activeLegs.filter(l => portfolioOf(l) === activePf) : activeLegs),
    [comparePortfolios, activeLegs, activePf],
  );

  /**
   * The position's own expirations, nearest first, for the Expiration picker of
   * the risk chart. The chart is built for the picked one (default: nearest):
   * its "Exp P&L" curve, the Days-to-Expiration slider and the probabilities all
   * count to that date; the position's other expirations stay as dashed curves.
   */
  const analysisExpirations = useMemo(() => {
    const byLabel = new Map<string, number>();
    scopeLegs.filter(l => l.type !== OptionType.STOCK).forEach(leg => byLabel.set(leg.expiration, getDTE(leg.expiration)));
    return [...byLabel.entries()].map(([label, dte]) => ({ label, dte })).sort((a, b) => a.dte - b.dte);
  }, [scopeLegs]);
  const analysisExpiration = analysisExpirations.find(o => o.label === analysisExp) ?? analysisExpirations[0] ?? null;

  const baseDTE = useMemo<number>(() => {
    if (analysisExpiration) return analysisExpiration.dte;
    return getDTE(selectedExp);
  }, [analysisExpiration, selectedExp]);

  // Auto-Sync: When baseDTE changes (new leg added, changed exp), snap slider to Today (Full DTE).
  // A portfolio switch instead restores that portfolio's own days-passed.
  useEffect(() => {
    const pending = pendingDaysPassedRef.current;
    pendingDaysPassedRef.current = null;
    setScenarioDTE(pending !== null ? Math.max(0, baseDTE - pending) : baseDTE);
  }, [baseDTE, activePf]);

  // daysPassed Calculation:
  // Fixed typing for baseDTE ensures this calculation resolves correctly
  const calcDaysPassed = useCallback((targetRemaining: number): number => {
      return baseDTE - targetRemaining;
  }, [baseDTE]);

  const currentPfSettings: PortfolioSettings = {
    daysPassed: calcDaysPassed(scenarioDTE), iv: scenarioIV, probRange, curves: chartCurves, model: pricingModel, exp: analysisExp,
  };
  /** Settings of one portfolio: the live header for the active one, the stored ones (or the active's) otherwise. */
  const settingsFor = (id: PortfolioId): PortfolioSettings =>
    id === activePf ? currentPfSettings : (pfSettings[id] ?? { ...currentPfSettings, exp: '' });
  /** Pricing model of a leg: its portfolio's. */
  const modelForLeg = (leg: OptionLeg): PricingModel =>
    portfolioOf(leg) === activePf ? pricingModel : (pfSettings[portfolioOf(leg)]?.model ?? pricingModel);

  const switchPortfolio = (next: PortfolioId) => {
    if (next === activePf) return;
    const leaving = currentPfSettings;
    const target = pfSettings[next] ?? { ...leaving, exp: '' };
    setPfSettings(prev => ({ ...prev, [activePf]: leaving }));
    setScenarioIV(target.iv);
    setProbRange(target.probRange);
    setChartCurves(target.curves);
    setPricingModel(target.model);
    setAnalysisExp(target.exp);
    pendingDaysPassedRef.current = target.daysPassed;
    setActivePortfolio(next);
  };

  // Portfolio settings are kept per ticker: opening a ticker (and starting the
  // program) restores its active portfolio and every portfolio's header settings.
  useEffect(() => {
    const view = loadPortfolioView(normalizeSymbol(symbol));
    if (!view) { setPfSettings({}); setActivePortfolio(1); return; }
    const { [view.active]: own, ...others } = view.settings;
    setPfSettings(others);
    setActivePortfolio(view.active);
    if (own) {
      setProbRange(own.probRange);
      setChartCurves(own.curves);
      setPricingModel(own.model);
      setAnalysisExp(own.exp);
      setScenarioIV(own.iv);
      pendingDaysPassedRef.current = own.daysPassed;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol]);

  // …and saved on every change (shortly after it, and once more when the window closes).
  const portfolioViewRef = useRef<{ symbol: string; view: { active: PortfolioId; settings: Partial<Record<PortfolioId, PortfolioSettings>> } } | null>(null);
  useEffect(() => {
    const entry = { symbol: normalizeSymbol(symbol), view: { active: activePf, settings: { ...pfSettings, [activePf]: currentPfSettings } } };
    portfolioViewRef.current = entry;
    const timer = window.setTimeout(() => savePortfolioView(entry.symbol, entry.view), 400);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [symbol, activePf, pfSettings, scenarioDTE, baseDTE, scenarioIV, probRange, chartCurves, pricingModel, analysisExp]);
  useEffect(() => {
    const flush = () => { const entry = portfolioViewRef.current; if (entry) savePortfolioView(entry.symbol, entry.view); };
    window.addEventListener('beforeunload', flush);
    return () => window.removeEventListener('beforeunload', flush);
  }, []);

  // AUTO SLICES LOGIC
  useEffect(() => {
    if (activeLegs.length === 0) { setPriceSlices([]); setSliceOwners({}); return; }
    // Per portfolio: its strikes and the break-evens of its own P/L at its nearest
    // expiration — the same rule as the chart's "Exp P&L" curve: legs expiring later
    // keep their time value, so a calendar's or a diagonal's break-evens are where
    // its tent crosses zero. Each slice remembers the portfolio(s) it came from.
    const owners: Record<string, PortfolioId[]> = {};
    const all: number[] = [];
    const add = (price: number, id: PortfolioId) => {
      if (!(price > 0.01)) return;
      const key = sliceKey(price);
      if (!owners[key]) { owners[key] = []; all.push(price); }
      if (!owners[key].includes(id)) owners[key].push(id);
    };
    for (const group of groupByPortfolio(activeLegs)) {
      const strikes = Array.from(new Set(group.legs.map(l => l.strike))).sort((a, b) => a - b);
      const legsForPnl: PnlLeg[] = group.legs.map(leg => ({
        type: leg.type, side: leg.side, quantity: leg.quantity, price: leg.price, strike: leg.strike,
        dte: leg.type === OptionType.STOCK ? 0 : getDTE(leg.expiration)
      }));
      const nearest = expirationHorizons(legsForPnl)[0] ?? 0;
      const model = modelForLeg(group.legs[0]);
      const pricer = (type: OptionType, spot: number, strike: number, days: number) =>
        optionPrice(model, type, spot, strike, days / 365, market.rate / 100, market.iv / 100, market.dividend / 100);
      const getExpPnl = (p: number) => pnlAtHorizon(legsForPnl, p, nearest, pricer);
      const low = strikes.length ? Math.max(0.01, strikes[0] * 0.5) : 0.01;
      const high = strikes.length ? strikes[strikes.length - 1] * 1.5 : 100;
      const breakEvens = findBreakEvens(getExpPnl, low, high, { existing: strikes });
      [...strikes.filter(k => k > 0), ...breakEvens].forEach(price => add(price, group.id));
    }
    setSliceOwners(owners);
    setPriceSlices(all.sort((a, b) => a - b));
  }, [activeLegs]);

  // --- Price Locking Logic & Auto-Update for Unlocked Legs ---
  useEffect(() => {
    // Without a current price there is nothing to re-price against: unlocked legs
    // keep their last price instead of being marked with a leftover one.
    if (!hasLiveSpot || liveSpot === null) return;
    const spot = liveSpot;
    setLegs(currentLegs => {
      let changed = false;
      const newLegs = currentLegs.map(leg => {
        if (leg.isLocked) return leg; // Skip locked legs

        let newPrice = leg.price;
        if (leg.type === OptionType.STOCK) {
           newPrice = spot;
        } else {
           // Try to find price in current loaded chain if available (Bid/Ask logic)
           let foundRealPrice = false;
           const legBoard = realChainData && realChainData.expiration === leg.expiration ? realChainData : extraBoards[leg.expiration]?.chain ?? null;
           if (legBoard) {
               const contractList = leg.type === OptionType.CALL ? legBoard.calls : legBoard.puts;
               // Simple match on strike
               const contract = contractList.find(c => Math.abs(c.strike - leg.strike) < 0.001);
               // If Sell -> Bid, If Buy -> Ask; a missing (zero) quote falls to the model.
               const quote = contract ? (leg.side === 'BUY' ? contract.ask : contract.bid) : 0;
               if (Number.isFinite(quote) && quote > 0) {
                   newPrice = quote;
                   foundRealPrice = true;
               }
           }

           if (!foundRealPrice) {
               const dte = getDTE(leg.expiration);
               const price = optionPrice(pricingModel, leg.type, spot, leg.strike, dte/365, market.rate/100, market.iv/100, market.dividend/100);
               newPrice = price;
           }
        }

        // Only update if difference is significant to avoid infinite render loops
        if (Math.abs(newPrice - leg.price) > 0.005) {
            changed = true;
            return { ...leg, price: newPrice };
        }
        return leg;
      });
      return changed ? newLegs : currentLegs;
    });
  }, [market, pricingModel, realChainData, extraBoards, hasLiveSpot, liveSpot]);

  // CORRECTED: daysPassed is directly subtracted from legDTE.
  const getGreeksForPrice = (spot: number, daysPassed: number, iv: number, legsToPrice: OptionLeg[] = activeLegs, model: PricingModel = pricingModel, want?: GreekRequest): Greeks => {
      let delta = 0, gamma = 0, theta = 0, vega = 0, rho = 0;
      legsToPrice.forEach(leg => {
        const sideMult = (leg.side === 'BUY' ? 1 : -1);
        if (leg.type === OptionType.STOCK) { delta += sideMult * leg.quantity; return; }
        const legDTE = getDTE(leg.expiration);
        // Correct logic: Original DTE - Days Passed = Remaining DTE
        const actualRemainingDTE = Math.max(0, legDTE - daysPassed);
        const mult = sideMult * leg.quantity * 100;
        if (actualRemainingDTE <= 0) {
          // Expired by the scenario date: worth its intrinsic value, so its delta is
          // the intrinsic step (1 / −1 in the money, 0 out of it) and it has no
          // gamma, theta or vega left. Finite differences across the strike would
          // otherwise report a meaningless gamma spike there.
          const itm = leg.type === OptionType.CALL ? spot > leg.strike : spot < leg.strike;
          delta += (itm ? (leg.type === OptionType.CALL ? 1 : -1) : 0) * mult;
          return;
        }
        const { greeks } = want
          ? optionGreeks(model, leg.type, spot, leg.strike, actualRemainingDTE / 365, market.rate / 100, iv / 100, market.dividend / 100, want)
          : calculateOption(model, leg.type, spot, leg.strike, actualRemainingDTE / 365, market.rate / 100, iv / 100, market.dividend / 100);
        delta += greeks.delta * mult; gamma += greeks.gamma * mult;
        theta += greeks.theta * mult; vega += greeks.vega * mult; rho += greeks.rho * mult;
      });
      return { delta, gamma, theta, vega, rho };
  };

  // CORRECTED: PnL calculation now aligns with Greek logic
  const getPnLForPrice = (spotAtPrice: number, daysPassed: number, iv: number, legsToPrice: OptionLeg[] = activeLegs, model: PricingModel = pricingModel) => {
    let totalExp = 0, totalNow = 0;
    legsToPrice.forEach(leg => {
        const sideMult = (leg.side === 'BUY' ? 1 : -1);
        if (leg.type === OptionType.STOCK) {
          const profit = (spotAtPrice - leg.price) * leg.quantity * sideMult;
          totalExp += profit; totalNow += profit; return;
        }
        const legDTE = getDTE(leg.expiration);
        // Correct logic: Original DTE - Days Passed = Remaining DTE
        const actualRemainingDTE = Math.max(0, legDTE - daysPassed);
        const modelPrice = optionPrice(model, leg.type, spotAtPrice, leg.strike, actualRemainingDTE / 365, market.rate / 100, iv / 100, market.dividend / 100);
        const intrinsic = leg.type === OptionType.CALL ? Math.max(0, spotAtPrice - leg.strike) : Math.max(0, leg.strike - spotAtPrice);
        totalExp += (intrinsic - leg.price) * 100 * leg.quantity * sideMult;
        totalNow += (modelPrice - leg.price) * 100 * leg.quantity * sideMult;
    });
    return { totalExp, totalNow };
  };

  // Read-only "current price" row for the Strategy Slices table. Derived from the
  // current price only, and only when there is one: it is never added to
  // priceSlices and never persisted, so slice indices, editing and localStorage
  // stay untouched.
  const spotSliceRow = useMemo(() => {
    if (!hasLiveSpot || liveSpot === null) return null;
    const effectiveDaysPassed = calcDaysPassed(scenarioDTE);
    return {
      price: liveSpot,
      greeks: getGreeksForPrice(liveSpot, effectiveDaysPassed, scenarioIV),
      pnl: getPnLForPrice(liveSpot, effectiveDaysPassed, scenarioIV)
    };
  }, [liveSpot, hasLiveSpot, market.rate, market.dividend, activeLegs, scenarioDTE, scenarioIV, pricingModel, calcDaysPassed]);

  /**
   * The price window the chart and its sample points cover. Normally centred on
   * the current price; with no current price it centres on the strikes and slices
   * the user is actually looking at, never on a price left over from another
   * symbol.
   *
   * `scenarioDomain` is that window as the SCENARIO dictates — what the chart
   * would paint with no zoom applied — and `chartDomain` is the window actually on
   * screen, which is the user's zoom while they have one. One is derived from the
   * other instead of the two being written out twice: the chart measures its zoom
   * bounds against the unzoomed width when it has no price to measure against, so
   * a second definition would silently retune those bounds whenever it drifted.
   */
  const scenarioDomain = useMemo<[number, number]>(() => {
    if (hasLiveSpot && liveSpot !== null) return [liveSpot * 0.7, liveSpot * 1.3];
    const anchors = [
      ...priceSlices,
      ...activeLegs.filter(l => l.type !== OptionType.STOCK).map(l => l.strike)
    ].filter(p => Number.isFinite(p) && p > 0);
    if (anchors.length > 0) {
      const min = Math.min(...anchors);
      const max = Math.max(...anchors);
      const pad = Math.max((max - min) * 0.35, max * 0.1, 1);
      return [Math.max(0.01, min - pad), max + pad];
    }
    return [0, 100];
  }, [liveSpot, hasLiveSpot, priceSlices, activeLegs]);

  const chartDomain: [number, number] = zoomDomain ?? scenarioDomain;

  /**
   * The chart's zoom and pan hand their new window through here, and this is
   * where the window gets its provenance: generated over a live price, it is
   * the user's and every later refresh of the same selection respects it;
   * generated while the selection had no current price, it is a stand-in, and
   * the first quote committed for that selection drops it (see the quote
   * commit in `syncMarketData`). Reading `hasLiveSpotRef` keeps the
   * classification true to the instant of generation without changing the
   * handler's identity on every render.
   */
  const handleZoomDomainChange = useCallback((domain: [number, number]) => {
    zoomWithoutQuoteRef.current = !hasLiveSpotRef.current;
    setZoomDomain(domain);
  }, []);

  /**
   * The position's own expiration dates, nearest first. "Exp P&L" is drawn at
   * the nearest one and every later one gets its own dashed curve; at each date
   * legs that have expired count at intrinsic and the others keep their model
   * value (see domain/positionPnl) — so calendars and diagonals are drawn right.
   */
  const pnlLegs = useMemo<PnlLeg[]>(() => activeLegs.map(leg => ({
    type: leg.type, side: leg.side, quantity: leg.quantity, price: leg.price, strike: leg.strike,
    dte: leg.type === OptionType.STOCK ? 0 : getDTE(leg.expiration)
  })), [activeLegs]);
  /** Picked expiration first (solid "Exp P&L"), then the position's other expirations (dashed). */
  const horizons = useMemo(() => {
    const all = expirationHorizons(pnlLegs);
    if (!analysisExpiration) return all;
    const picked = Math.max(0, analysisExpiration.dte);
    return [picked, ...all.filter(h => h !== picked)];
  }, [pnlLegs, analysisExpiration]);
  const horizonLabels = useMemo(() => horizons.map(h => {
    const leg = activeLegs.find(l => l.type !== OptionType.STOCK && Math.max(0, getDTE(l.expiration)) === h);
    return leg ? leg.expiration : `${h}d`;
  }), [horizons, activeLegs]);

  /** Model value of a leg with `days` left, at the scenario IV — the pricer of every P/L-at-expiration figure. */
  const scenarioPricer = useCallback((type: OptionType, spot: number, strike: number, days: number) =>
    optionPrice(pricingModel, type, spot, strike, days / 365, market.rate / 100, scenarioIV / 100, market.dividend / 100),
  [pricingModel, market.rate, market.dividend, scenarioIV]);
  /**
   * P/L at the chart's expiration (the picked one): the figure of the "Exp P&L"
   * curve, used by the Strategy Slices table too, so the table and the chart
   * never disagree on a calendar or a diagonal.
   */
  const expPnlAt = (price: number) => horizons.length
    ? pnlAtHorizon(pnlLegs, price, horizons[0], scenarioPricer)
    : getPnLForPrice(price, calcDaysPassed(scenarioDTE), scenarioIV).totalExp;

  /**
   * Active legs by portfolio. With more than one portfolio the chart compares
   * them: one Exp / Now P/L pair (and greek curves) per portfolio instead of the
   * curves of their sum.
   */
  const activeGroups = useMemo(() => groupByPortfolio(activeLegs).map(group => ({
    ...group,
    pnlLegs: group.legs.map(leg => ({
      type: leg.type, side: leg.side, quantity: leg.quantity, price: leg.price, strike: leg.strike,
      dte: leg.type === OptionType.STOCK ? 0 : getDTE(leg.expiration)
    }) as PnlLeg),
  })), [activeLegs]);
  /** Each compared portfolio with its own settings and the horizon its Exp curve is drawn at. */
  const groupViews = activeGroups.map(group => {
    const settings = settingsFor(group.id);
    const exps = [...new Set(group.legs.filter(l => l.type !== OptionType.STOCK).map(l => l.expiration))]
      .map(label => ({ label, dte: Math.max(0, getDTE(label)) })).sort((a, b) => a.dte - b.dte);
    const picked = exps.find(e => e.label === settings.exp) ?? exps[0] ?? null;
    return { ...group, settings, horizon: picked?.dte ?? null, expLabel: picked?.label ?? '' };
  });
  // The active portfolio's days and IV reach the chart through the deferred
  // slider values, so they are left out of the key that triggers a redraw.
  const groupViewsKey = JSON.stringify(groupViews.map(v => [v.id, v.id === activePf ? { ...v.settings, daysPassed: 0, iv: 0 } : v.settings, v.horizon]));
  const portfolioCurves = comparePortfolios
    ? groupViews.map(view => ({ id: view.id, color: PORTFOLIO_COLORS[view.id], curves: view.settings.curves, expLabel: view.expLabel, active: view.id === activePf }))
    : undefined;
  /** Curves the chart needs axes for: every compared portfolio's choice. */
  const chartCurvesShown = useMemo<ChartCurve[]>(() => {
    if (!comparePortfolios) return chartCurves;
    const wanted = new Set(groupViews.flatMap(view => view.settings.curves));
    return (['pnl', 'delta', 'gamma', 'theta', 'vega'] as ChartCurve[]).filter(curve => wanted.has(curve));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [comparePortfolios, chartCurves, groupViewsKey]);

  /**
   * The chart follows the Days / IV sliders a beat behind: with the slow model
   * (Binomial) a redraw takes a while, and a deferred value lets the slider
   * move freely while the chart catches up with the last position.
   */
  const chartDTE = useDeferredValue(scenarioDTE);
  const chartIV = useDeferredValue(scenarioIV);
  /** Only the greeks a curve shows are computed — each one costs extra pricings. */
  const greekRequest = (curves: ChartCurve[]): GreekRequest => ({
    delta: curves.includes('delta'), gamma: curves.includes('gamma'), theta: curves.includes('theta'), vega: curves.includes('vega'),
  });

  const chartPoints = useMemo(() => {
    const points: AnalysisPoint[] = [];
    const domain = chartDomain;
    const steps = 150; const stepSize = (domain[1] - domain[0]) / steps;
    const scenarioIV = chartIV;
    const effectiveDaysPassed = calcDaysPassed(chartDTE);
    const pricer = (type: OptionType, spot: number, strike: number, days: number) =>
      optionPrice(pricingModel, type, spot, strike, days / 365, market.rate / 100, chartIV / 100, market.dividend / 100);
    const wantGreeks = chartCurves.some(curve => curve !== 'pnl');
    const want = greekRequest(chartCurves);

    for (let i = 0; i <= steps; i++) {
      const price = domain[0] + i * stepSize;
      const { totalNow } = getPnLForPrice(price, effectiveDaysPassed, scenarioIV);
      const totalExp = horizons.length ? pnlAtHorizon(pnlLegs, price, horizons[0], pricer) : getPnLForPrice(price, effectiveDaysPassed, scenarioIV).totalExp;
      const point: AnalysisPoint = { price: Math.round(price * 100) / 100, profitAtExp: totalExp, profitNow: totalNow };
      if (horizons.length > 1) point.extraExpProfits = horizons.slice(1).map(h => pnlAtHorizon(pnlLegs, price, h, pricer));
      if (wantGreeks) {
        const greeks = getGreeksForPrice(price, effectiveDaysPassed, scenarioIV, activeLegs, pricingModel, want);
        point.delta = greeks.delta; point.gamma = greeks.gamma; point.theta = greeks.theta; point.vega = greeks.vega;
      }
      if (comparePortfolios) {
        // Each portfolio with its own settings: its expiration, days passed, IV and model.
        point.portfolios = groupViews.map(view => {
          const active = view.id === activePf;
          const { model, curves } = view.settings;
          const daysPassed = active ? effectiveDaysPassed : view.settings.daysPassed;
          const iv = active ? chartIV : view.settings.iv;
          const viewPricer = (type: OptionType, spot: number, strike: number, days: number) =>
            optionPrice(model, type, spot, strike, days / 365, market.rate / 100, iv / 100, market.dividend / 100);
          const pnl = getPnLForPrice(price, daysPassed, iv, view.legs, model);
          const exp = view.horizon !== null ? pnlAtHorizon(view.pnlLegs, price, view.horizon, viewPricer) : pnl.totalExp;
          if (!curves.some(curve => curve !== 'pnl')) return { exp, now: pnl.totalNow };
          const g = getGreeksForPrice(price, daysPassed, iv, view.legs, model, greekRequest(curves));
          return { exp, now: pnl.totalNow, delta: g.delta, gamma: g.gamma, theta: g.theta, vega: g.vega };
        });
      }
      points.push(point);
    }
    return points;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeLegs, chartDomain, market, chartDTE, chartIV, pricingModel, calcDaysPassed, horizons, pnlLegs, chartCurves, comparePortfolios, activeGroups, groupViewsKey, activePf]);

  // Current Greeks for Footer (always based on Today/Now, so daysPassed = 0).
  // They describe the position *at the current price*, so no current price means
  // no greeks to show.
  const currentGreeks = useMemo(
    () => (hasLiveSpot && liveSpot !== null ? getGreeksForPrice(liveSpot, 0, scenarioIV) : null),
    [activeLegs, liveSpot, hasLiveSpot, market, scenarioIV, pricingModel]
  );

  // Another ticker or source: the other groups' boards belong to the old one.
  useEffect(() => {
    extraBoardsGenRef.current += 1;
    setExtraBoards({});
  }, [selectedSymbol, dataSource]);

  /**
   * Loads the boards of open groups other than the selected one.
   */
  const loadExtraBoards = useCallback(async (exps: string[]) => {
    const sym = selectedSymbol;
    const src = dataSource;
    const generation = extraBoardsGenRef.current;
    const spot = liveSpot ?? undefined;
    for (const exp of exps) {
      if (!exp || exp === selectedExp) continue;
      let chain: OptionChainData | null = null;
      try { chain = await marketRouter.getOptionChain(sym, exp, spot); } catch { chain = null; }
      if (extraBoardsGenRef.current !== generation) return;
      if (!chain) continue;
      const loaded = chain;
      setExtraBoards(current => ({ ...current, [exp]: { chain: loaded, identity: { symbol: sym, source: src, expiration: exp }, at: Date.now() } }));
    }
  }, [selectedSymbol, dataSource, selectedExp, liveSpot]);

  /**
   * Expirations the position's option legs on this ticker use. Their boards are
   * loaded on every refresh even while their groups are collapsed, so the legs are
   * always marked at market prices, not at the model's.
   */
  const legExpirations = useMemo(() => [...new Set(legs
    .filter(l => l.type !== OptionType.STOCK && normalizeSymbol(l.symbol || selectedSymbol) === normalizeSymbol(selectedSymbol))
    .map(l => l.expiration))].sort(), [legs, selectedSymbol]);
  const legExpirationsKey = legExpirations.join('|');

  // Every time the selected board is refreshed, the other open groups — and the
  // expirations the legs are in — follow.
  useEffect(() => {
    if (!realChainData || !chainIsCurrent) return;
    const others = [...new Set([...expandedExps, ...legExpirations])].filter(exp => exp !== selectedExp);
    if (!others.length) return;
    void loadExtraBoards(others);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [realChainData]);

  // A leg in an expiration with no board yet (just added, or a portfolio loaded) gets one now.
  useEffect(() => {
    if (!realChainData || !chainIsCurrent) return;
    const missing = legExpirations.filter(exp => exp !== selectedExp && !extraBoards[exp]);
    if (missing.length) void loadExtraBoards(missing);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [legExpirationsKey, chainIsCurrent]);

  const handleExpandedChange = (next: string[]) => {
    const opened = next.filter(exp => !expandedExps.includes(exp) && exp !== selectedExp);
    setExpandedExps(next);
    // Opening a group is a user action: load it now.
    if (opened.length) void loadExtraBoards(opened);
  };

  const reloadGroup = (exp: string) => {
    void loadExtraBoards([exp]);
  };

  const handleAddLeg = (type: OptionType, strike: number, side: 'BUY' | 'SELL', expiration: string, price: number) => {
    // Re-validate the board's identity at the instant of the click, before any
    // mutation: a leg may only be struck from the board that is the chain the
    // current selection actually asked for — same ticker, same source, same
    // expiration — and the click must be on that expiration. The ticker the leg
    // is stamped with is the CHAIN's own, validated ticker, never `market.symbol`
    // (which only moves when a quote commits). So a valid MSFT chain on screen
    // while the workspace still holds AAPL's stale quote — mid-request, before the
    // new quote commits — produces an MSFT leg, never an AAPL one. A board left
    // behind by a symbol/source/expiry change, or one still loading for the new
    // selection, returns null and adds nothing.
    // The selected group's board answers for the selected expiration; any other
    // open group's board answers for its own, under the very same rule.
    const chainSymbol = expiration === selectedExp
      ? legSymbolForChain(committedChain, { symbol: selectedSymbol, source: dataSource, expiration: selectedExp }, expiration)
      : legSymbolForChain(extraBoards[expiration]?.identity ?? null, { symbol: selectedSymbol, source: dataSource, expiration }, expiration);
    if (!chainSymbol) return;
    const newLeg: OptionLeg = { id: Math.random().toString(36).substr(2, 9), symbol: chainSymbol, type, strike, expiration, side, quantity: 1, price, iv: market.iv, isLocked: false, isActive: true, portfolio: 1 };
    setLegs([...legs, newLeg]);
  };

  const handleAddStock = () => {
    // A stock leg is entered at the current price: with none known there is nothing to enter.
    if (!hasLiveSpot || liveSpot === null) return;
    // Stamped with the ticker the workspace has committed to, not `market.symbol`:
    // that one only moves when a quote commits, so during the gap a switch leaves —
    // any source mid-request — it is still the ticker
    // being left, and a leg is a line in a portfolio, filed under a name.
    const newLeg: OptionLeg = { id: Math.random().toString(36).substr(2, 9), symbol: normalizeSymbol(symbol), type: OptionType.STOCK, strike: 0, expiration: 'PERPETUAL', side: 'BUY', quantity: 100, price: liveSpot, iv: 0, isLocked: false, isActive: true, portfolio: 1 };
    setLegs([...legs, newLeg]);
  };

  /**
   * What an unlocked leg is priced at now: bid for a sale, ask for a purchase
   * from its expiration's board when that board is loaded (the selected one or
   * an open group), otherwise the model. Null without a current spot.
   */
  const marketPriceForLeg = (leg: OptionLeg): number | null => {
    if (liveSpot === null) return null;
    if (leg.type === OptionType.STOCK) return liveSpot;
    const board = realChainData && realChainData.expiration === leg.expiration ? realChainData : extraBoards[leg.expiration]?.chain ?? null;
    if (board) {
      const contract = (leg.type === OptionType.CALL ? board.calls : board.puts).find(c => Math.abs(c.strike - leg.strike) < 0.001);
      const quote = contract ? (leg.side === 'BUY' ? contract.ask : contract.bid) : undefined;
      if (quote !== undefined && Number.isFinite(quote) && quote > 0) return quote;
    }
    return optionPrice(pricingModel, leg.type, liveSpot, leg.strike, getDTE(leg.expiration) / 365, market.rate / 100, market.iv / 100, market.dividend / 100);
  };

  const updateLeg = (id: string, updates: Partial<OptionLeg>) => {
    setLegs(prev => prev.map(l => {
      if (l.id !== id) return l;
      const next = { ...l, ...updates };
      // A different contract (strike, date, type, side) on an unlocked leg takes
      // that contract's price at once, as the lock toggle would.
      const contractChanged = (['type', 'strike', 'expiration', 'side'] as const).some(key => key in updates && updates[key] !== l[key]);
      if (contractChanged && !next.isLocked && !('price' in updates)) {
        const price = marketPriceForLeg(next);
        if (price !== null) next.price = price;
      }
      return next;
    }));
  };

  /**
   * Boards for the strategy catalog: the selected board when it is current, an
   * open group's board, or a fresh fetch. Each comes with the identity it was fetched
   * for, and the legs built on it are accepted only while that identity is
   * still the workspace's ticker and source.
   */
  const loadStrategyBoard = useCallback(async (exp: string): Promise<StrategyBoard | null> => {
    const sym = selectedSymbol;
    const src = dataSource;
    if (exp === selectedExp && realChainData && chainIsCurrent && committedChain) return { chain: realChainData, identity: committedChain };
    const open = extraBoards[exp];
    if (open && open.identity.symbol === sym && open.identity.source === src) return { chain: open.chain, identity: open.identity };
    const fetched = await marketRouter.getOptionChain(sym, exp, liveSpot ?? undefined);
    return fetched ? { chain: fetched, identity: { symbol: sym, source: src, expiration: exp } } : null;
  }, [selectedSymbol, dataSource, selectedExp, realChainData, chainIsCurrent, committedChain, extraBoards, liveSpot]);

  const strategyPricer = useCallback((type: OptionType, spot: number, strike: number, days: number) =>
    optionPrice(pricingModel, type, spot, strike, Math.max(0, days) / 365, market.rate / 100, market.iv / 100, market.dividend / 100),
  [pricingModel, market.rate, market.iv, market.dividend]);

  const strategyDelta = useCallback((type: OptionType, strike: number, exp: string) =>
    liveSpot === null ? 0 : calculateOption(pricingModel, type, liveSpot, strike, Math.max(0, getDTE(exp)) / 365, market.rate / 100, market.iv / 100, market.dividend / 100).greeks.delta,
  [pricingModel, liveSpot, market.rate, market.iv, market.dividend]);

  /** Puts a strategy from the catalog into the position (replacing it or added to it). */
  const applyStrategy = (built: BuiltLeg[], boards: StrategyBoard[], mode: StrategyApplyMode, portfolio = 1): boolean => {
    // The same rule as a click on the board: legs only from boards of the ticker
    // and source the workspace is on now, stamped with the boards' own ticker.
    if (!boards.length || boards.some(b => b.identity.symbol !== selectedSymbol || b.identity.source !== dataSource)) return false;
    const chainTicker = boards[0].identity.symbol;
    const made: OptionLeg[] = built.map(b => ({
      id: Math.random().toString(36).substr(2, 9),
      symbol: chainTicker,
      type: b.type,
      strike: b.strike,
      expiration: b.expiration,
      side: b.side,
      quantity: b.quantity,
      price: b.price,
      iv: b.type === OptionType.STOCK ? 0 : market.iv,
      isLocked: false,
      isActive: true,
      portfolio,
    }));
    // 'replace' swaps the legs of that portfolio only; the other portfolios stay for comparison.
    setLegs(prev => (mode === 'replace' ? [...prev.filter(l => portfolioOf(l) !== portfolio), ...made] : [...prev, ...made]));
    setAnalysisTab('risk');
    return true;
  };

  const toggleLock = (id: string) => {
      setLegs(prev => prev.map(l => {
          if (l.id !== id) return l;
          const newLocked = !l.isLocked;
          let newPrice = l.price;
          // If Unlocking, immediately reset to market price. With no current
          // price the leg simply unlocks at the price it already had.
          if (!newLocked) {
              const price = marketPriceForLeg(l);
              if (price !== null) newPrice = price;
          }
          return { ...l, isLocked: newLocked, price: newPrice };
      }));
  };

  // --- Portfolio Totals Calculation ---
  // Cost basis always comes from the leg prices the user entered. Theo value and
  // risk are priced off the current price, so they are reported as unavailable
  // (null) rather than computed from a price that is no longer current.
  const totalsFor = useCallback((legsToTotal: OptionLeg[]) => {
    let tDelta = 0, tTheta = 0, tVega = 0, tCost = 0;
    let tNetPrice = 0;
    let tNetTheo = 0;

    const activeLegs = legsToTotal.filter(l => l.isActive);
    const canPrice = hasLiveSpot && liveSpot !== null;

    activeLegs.forEach(leg => {
        const mult = leg.type === OptionType.STOCK ? 1 : 100;
        const sideMult = leg.side === 'BUY' ? 1 : -1;
        const dte = getDTE(leg.expiration);

        // Cash flow of opening the position: a purchase pays (debit, negative),
        // a sale collects (credit, positive).
        tCost += -sideMult * leg.price * leg.quantity * mult;
        tNetPrice += leg.price * leg.quantity * sideMult;

        if (!canPrice || liveSpot === null) return;

        let greeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
        let modelPrice = leg.price;

        if (leg.type === OptionType.STOCK) {
             greeks.delta = 1;
             modelPrice = liveSpot;
        } else {
             const res = calculateOption(modelForLeg(leg), leg.type, liveSpot, leg.strike, dte/365, market.rate/100, market.iv/100, market.dividend/100);
             greeks = res.greeks;
             modelPrice = res.price;
        }

        // Risk Metrics: Scaled by Multiplier (100) and Quantity
        tDelta += greeks.delta * leg.quantity * mult * sideMult;
        tTheta += (greeks.theta || 0) * leg.quantity * mult * sideMult;
        tVega += (greeks.vega || 0) * leg.quantity * mult * sideMult;

        // Weighted Prices (Exactly as requested by User formula: Qty * Price * Side)
        tNetTheo += modelPrice * leg.quantity * sideMult;
    });

    return {
        tCost,
        tUnitPrice: tNetPrice,
        /** Null when there is no current price to price the position against. */
        risk: canPrice
          ? { tDelta, tTheta, tVega, tUnitTheo: tNetTheo }
          : null
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [liveSpot, hasLiveSpot, market, pricingModel, pfSettings, activePf]);
  const portfolioTotals = useMemo(() => totalsFor(legs), [totalsFor, legs]);
  /** The table's portfolio groups (all legs, on or off), each with its subtotals; one group means no group rows. */
  const legGroups = useMemo(() => groupByPortfolio(legs).map(group => ({ ...group, totals: totalsFor(group.legs) })), [legs, totalsFor]);
  const groupedTable = legGroups.length > 1;
  /** Records the active legs of one portfolio as an open trade in the Journal. */
  const [journalFlash, setJournalFlash] = useState<string | null>(null);
  const recordToJournal = (ids: PortfolioId[]) => {
    const recorded = ids.filter(id => {
      const list = legs.filter(l => portfolioOf(l) === id && l.isActive);
      if (list.length) recordPortfolioTrade(normalizeSymbol(symbol), id, list, currentSpot);
      return list.length > 0;
    });
    if (!recorded.length) return;
    setJournalFlash(L(`${recorded.map(id => `P${id}`).join(', ')} recorded in Journal`, `${recorded.map(id => `P${id}`).join(', ')} записан(ы) в журнал`));
    window.setTimeout(() => setJournalFlash(null), 2500);
  };
  /** The first portfolio with no legs: where a copy goes. */
  const freePortfolio = PORTFOLIO_IDS.find(id => !legs.some(l => portfolioOf(l) === id)) ?? null;
  /**
   * Duplicates a portfolio into the first free one: the same legs (entry prices,
   * locks, on/off) and the same header settings — days, IV, prob range, curves,
   * model and expiration.
   */
  const duplicatePortfolio = (source: PortfolioId) => {
    const target = freePortfolio;
    if (target === null) return;
    const settings = { ...settingsFor(source) };
    const copies = legs
      .filter(l => portfolioOf(l) === source)
      .map(l => ({ ...l, id: Math.random().toString(36).substr(2, 9), portfolio: target }));
    if (!copies.length) return;
    setLegs(prev => [...prev, ...copies]);
    if (target === activePf) {
      // The active portfolio's settings live in the header itself.
      setScenarioIV(settings.iv);
      setProbRange(settings.probRange);
      setChartCurves(settings.curves);
      setPricingModel(settings.model);
      setAnalysisExp(settings.exp);
      setScenarioDTE(Math.max(0, baseDTE - settings.daysPassed));
    } else {
      setPfSettings(prev => ({ ...prev, [target]: settings }));
    }
    setJournalFlash(L(`P${source} copied to P${target}`, `P${source} скопирован в P${target}`));
    window.setTimeout(() => setJournalFlash(null), 2500);
  };
  const copyTitle = (source: PortfolioId) => freePortfolio === null
    ? L('All four portfolios are in use — free one to copy into', 'Заняты все четыре портфеля — освободите один, чтобы скопировать')
    : L(`Copy portfolio ${source} to portfolio ${freePortfolio} with all its settings`, `Скопировать портфель ${source} в портфель ${freePortfolio} со всеми настройками`);
  const toggleGroup = (id: PortfolioId) => {
    const on = !legs.filter(l => portfolioOf(l) === id).every(l => l.isActive);
    setLegs(prev => prev.map(l => (portfolioOf(l) === id ? { ...l, isActive: on } : l)));
  };

  /** One leg row of Portfolio Composition. */
  const renderLegRow = (leg: OptionLeg) => {
                                    const mult = leg.type === OptionType.STOCK ? 1 : 100;
                                    const sideMult = leg.side === 'BUY' ? 1 : -1;
                                    const dte = getDTE(leg.expiration);
                                    let greeks = { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 };
                                    // Theo and risk need a current price: null means "not available",
                                    // never a value carried over from a stale quote.
                                    let theo: number | null = null;

                                    if (leg.type === OptionType.STOCK) {
                                        greeks = { delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0 };
                                        theo = currentSpot;
                                    } else if (currentSpot !== null) {
                                        const res = calculateOption(modelForLeg(leg), leg.type, currentSpot, leg.strike, dte/365, market.rate/100, market.iv/100, market.dividend/100);
                                        greeks = res.greeks;
                                        theo = res.price;
                                    }

                                    // Debit (BUY) negative, credit (SELL) positive — same sign as the total.
                                    const posCost = -sideMult * leg.price * leg.quantity * mult;
                                    // Position greeks of the leg — side and quantity included, the same
                                    // figures the TOTAL row adds up (a short call shows negative delta).
                                    const posGreek = (value: number) => (value || 0) * leg.quantity * mult * sideMult;

                                    return (
                                        <tr key={leg.id} className={`${leg.side === 'BUY' ? 'bg-emerald-500/[0.02]' : 'bg-rose-500/[0.02]'} hover:bg-slate-800/30 transition-all ${!leg.isActive ? 'opacity-25 grayscale' : ''} group tabular-nums [&>td]:whitespace-nowrap`}>
                                            <td className="px-2 py-1 text-center align-middle"><Checkbox checked={leg.isActive} onChange={(isActive) => updateLeg(leg.id, { isActive })} /></td>

                                            {/* Portfolio (1–4): legs of other portfolios form their own groups and curves */}
                                            <td className="px-1 py-1">
                                                <Select
                                                    size="compact"
                                                    value={String(portfolioOf(leg))}
                                                    onChange={(value) => updateLeg(leg.id, { portfolio: Number(value) })}
                                                    options={PORTFOLIO_IDS.map(id => ({ value: String(id), label: <span style={{ color: PORTFOLIO_COLORS[id] }}>P{id}</span> }))}
                                                    title={L('Portfolio of this leg — compare strategies by putting them into different portfolios', 'Портфель ноги — разнесите стратегии по разным портфелям, чтобы сравнить их')}
                                                    className="min-w-[46px]"
                                                />
                                            </td>

                                            {/* Side Dropdown */}
                                            <td className="px-2 py-1">
                                                <Select
                                                    size="compact"
                                                    value={leg.side}
                                                    onChange={(side) => updateLeg(leg.id, { side })}
                                                    options={[{ value: 'BUY', label: 'BUY' }, { value: 'SELL', label: 'SELL' }]}
                                                    className={`min-w-[64px] ${leg.side === 'BUY' ? '!text-emerald-500 !bg-emerald-500/10' : '!text-rose-500 !bg-rose-500/10'}`}
                                                />
                                            </td>

                                            {/* Quantity Input */}
                                            <td className="px-2 py-1">
                                                <NumberInput
                                                    value={leg.quantity}
                                                    integer
                                                    min={1}
                                                    onValueChange={(v) => updateLeg(leg.id, { quantity: v })}
                                                    className="w-12 bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-center text-slate-200 outline-none focus:border-amber-500 no-spinners font-mono tabular-nums"
                                                />
                                            </td>

                                            {/* Expiration Dropdown */}
                                            <td className="px-2 py-1">
                                                {leg.type === OptionType.STOCK ? (
                                                    <span className="text-slate-600 italic text-[9px]">{L('PERPETUAL', 'БЕССРОЧНО')}</span>
                                                ) : (
                                                    <Select
                                                        size="compact"
                                                        value={leg.expiration}
                                                        onChange={(expiration) => updateLeg(leg.id, { expiration })}
                                                        options={(availableExpirations.includes(leg.expiration) ? availableExpirations : [leg.expiration, ...availableExpirations]).map(e => ({ value: e, label: e }))}
                                                        minMenuWidth={110}
                                                        className="min-w-[96px]"
                                                    />
                                                )}
                                            </td>

                                            {/* Strike Input */}
                                            <td className="px-2 py-1 text-center">
                                                {leg.type === OptionType.STOCK ? (
                                                    <span className="text-slate-600">-</span>
                                                ) : (
                                                    <NumberInput
                                                        value={leg.strike}
                                                        decimals={3}
                                                        min={0}
                                                        onValueChange={(v) => updateLeg(leg.id, { strike: v })}
                                                        className={`w-[72px] bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-center font-bold outline-none focus:border-amber-500 no-spinners font-mono tabular-nums ${currentSpot !== null && leg.strike === currentSpot ? 'text-amber-500' : 'text-slate-300'}`}
                                                    />
                                                )}
                                            </td>

                                            {/* Type Dropdown */}
                                            <td className="px-2 py-1">
                                                <Select
                                                    size="compact"
                                                    value={leg.type}
                                                    onChange={(type) => updateLeg(leg.id, { type })}
                                                    options={[{ value: OptionType.CALL, label: 'CALL' }, { value: OptionType.PUT, label: 'PUT' }, { value: OptionType.STOCK, label: 'STOCK' }]}
                                                    className={`min-w-[70px] ${leg.type === 'CALL' ? '!text-emerald-400' : leg.type === 'PUT' ? '!text-rose-400' : '!text-blue-400'}`}
                                                />
                                            </td>

                                            {/* IV (Read Only) */}
                                            <td className="px-2 py-1 text-center text-slate-500 font-mono tabular-nums">
                                                {leg.type === OptionType.STOCK ? '-' : `${(market.iv).toFixed(1)}%`}
                                            </td>

                                            {/* Theo (Read Only) */}
                                            <td className="px-2 py-1 text-right font-bold text-amber-700/80 font-mono tabular-nums" title={theo === null ? L('No current price: theoretical value is not available', 'Нет текущей цены: теоретическая стоимость недоступна') : undefined}>
                                                {theo === null ? '—' : theo.toFixed(2)}
                                            </td>

                                            {/* Price Input */}
                                            <td className="px-2 py-1">
                                                <NumberInput
                                                    value={leg.price}
                                                    decimals={2}
                                                    min={0}
                                                    onValueChange={(v) => updateLeg(leg.id, { price: v, isLocked: true })}
                                                    className="w-[72px] bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-right font-bold text-slate-200 outline-none focus:border-amber-500 no-spinners font-mono tabular-nums"
                                                />
                                            </td>

                                            {/* Lock Icon */}
                                            <td className="px-2 py-1 text-center">
                                                <button onClick={() => toggleLock(leg.id)} className={`transition-colors ${leg.isLocked ? 'text-amber-500 hover:text-amber-400' : 'text-slate-600 hover:text-amber-500'}`}>
                                                    {leg.isLocked ? <Lock className="w-2.5 h-2.5" /> : <Unlock className="w-2.5 h-2.5 opacity-50" />}
                                                </button>
                                            </td>

                                            {/* Pos Cost (Read Only) */}
                                            <td className="px-2 py-1 text-right font-mono font-bold text-blue-500/80 tabular-nums">
                                                {formatNumber(posCost, 0)}
                                            </td>

                                            {/* Greeks (Read Only) — option greeks need a current price; stock delta does not */}
                                            <td className="px-2 py-1 text-right font-bold font-mono tabular-nums">{ (leg.type === OptionType.STOCK || currentSpot !== null) ? posGreek(greeks.delta).toFixed(1) : '—' }</td>
                                            <td className="px-2 py-1 text-right font-bold text-slate-400 font-mono tabular-nums">{ (leg.type === OptionType.STOCK || currentSpot !== null) ? posGreek(greeks.theta).toFixed(1) : '—' }</td>
                                            <td className="px-2 py-1 text-right font-bold text-slate-400 font-mono tabular-nums">{ (leg.type === OptionType.STOCK || currentSpot !== null) ? posGreek(greeks.vega).toFixed(1) : '—' }</td>

                                            {/* Delete */}
                                            <td className="px-2 py-1 text-center">
                                                <button onClick={() => removeLeg(leg.id)} className="text-slate-700 hover:text-rose-500 transition-colors">
                                                    <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                            </td>
                                            <td />
                                        </tr>
                                    );
  };


  const handleCopyPortfolio = () => {
      if (legs.length === 0) return;
      // Theo and risk need a current price; without one the cells say so instead
      // of exporting numbers built from a stale quote.
      const canPrice = hasLiveSpot && liveSpot !== null;
      const headers = ['Pf', 'Side', 'Qty', 'Expiry', 'Strike', 'Type', 'Price', 'IV', 'Theo', 'Cost', 'Delta', 'Theta', 'Vega'];
      const rows = legs.map(l => {
          const mult = l.type === OptionType.STOCK ? 1 : 100;
          const side = l.side === 'BUY' ? 1 : -1;
          const dte = getDTE(l.expiration);
          let greeks = { delta: 1, theta: 0, vega: 0 };
          let theo = l.price;
          let priced = canPrice;

          if (l.type === OptionType.STOCK) {
             priced = canPrice;
             if (canPrice && liveSpot !== null) theo = liveSpot;
          } else if (canPrice && liveSpot !== null) {
             const res = calculateOption(pricingModel, l.type, liveSpot, l.strike, dte/365, market.rate/100, market.iv/100, market.dividend/100);
             greeks = { delta: res.greeks.delta, theta: res.greeks.theta, vega: res.greeks.vega };
             theo = res.price;
          } else {
             priced = false;
          }

          return [
              `P${portfolioOf(l)}`,
              l.side,
              l.quantity,
              l.expiration,
              l.type === OptionType.STOCK ? '-' : l.strike,
              l.type,
              l.price.toFixed(2),
              l.type === OptionType.STOCK ? '-' : (market.iv).toFixed(1) + '%',
              priced ? theo.toFixed(2) : 'n/a',
              (-side * l.price * l.quantity * mult).toFixed(0),
              priced ? (greeks.delta * l.quantity * mult * side).toFixed(1) : 'n/a',
              priced ? (greeks.theta * l.quantity * mult * side).toFixed(1) : 'n/a',
              priced ? (greeks.vega * l.quantity * mult * side).toFixed(1) : 'n/a'
          ].join('\t');
      });

      // Add Summary Row (TOTAL) to the copied data
      const risk = portfolioTotals.risk;
      const summaryRow = [
          `TOTAL ${market.symbol} PORTFOLIO`,
          '',
          '',
          '',
          '',
          '',
          portfolioTotals.tUnitPrice.toFixed(2),
          '',
          risk ? risk.tUnitTheo.toFixed(2) : 'n/a',
          portfolioTotals.tCost.toFixed(0),
          risk ? risk.tDelta.toFixed(1) : 'n/a',
          risk ? risk.tTheta.toFixed(1) : 'n/a',
          risk ? risk.tVega.toFixed(1) : 'n/a'
      ].join('\t');

      const csvContent = [headers.join('\t'), ...rows, summaryRow].join('\n');
      navigator.clipboard.writeText(csvContent);
  };

  // --- Export / Import Handlers ---
  const handleExportPortfolio = () => {
      // The ticker the file names is the committed one: a file is a position, a
      // position belongs to a ticker, and the text in the search box is neither.
      // Same gate as the save below: a file is a position filed under a ticker, so
      // it is written only while the position on screen is that ticker's own. In the
      // breath between a switch and its record landing, these legs belong to the
      // ticker being left and there is nothing true to put in a file.
      const owned = saveableLegs({ value: legs, owner: positionOwner }, symbol);
      if (owned === null) return;

      const data = {
          version: APP_VERSION,
          symbol,
          timestamp: new Date().toISOString(),
          pricingModel,
          legs: owned,
          scenarios: {
              iv: scenarioIV,
              dte: scenarioDTE
          },
          priceSlices
      };

      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `OM_${symbol}_${new Date().toISOString().slice(0,10)}.json`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
  };

  const handleImportPortfolio = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      const reader = new FileReader();
      reader.onload = (event) => {
          try {
              const json = JSON.parse(event.target?.result as string);
              // An imported portfolio names a selection like any other, so its
              // ticker goes through the one door a ticker enters the workspace by:
              // the box, the request and every identity tag the request commits
              // then all name the same ticker, spelled the way a portfolio record
              // is spelled.
              const importedSymbol = commitTicker(json.symbol);
              if (importedSymbol) {
                  // The file's position and the ticker it belongs to are ONE commit,
                  // and the ticker is committed here rather than typed into the box:
                  // an import is a selection, the same as submitting the header. The
                  // load effect this triggers then finds the position already owned
                  // by `importedSymbol` and leaves it alone — which is the fix for the
                  // import that read its own file's legs straight back off the disk
                  // and threw them away. No lock, no 500ms of held breath.
                  setSymbol(importedSymbol);
                  setTickerDraft(importedSymbol);
                  if (Array.isArray(json.legs)) showPosition(ownPortfolio(json.legs, importedSymbol));
                  if (json.pricingModel) setPricingModel(json.pricingModel);
                  // F2: The file's slices are committed WITH the position it owns. The
                  // commit above is what owns the new ticker, and that is exactly why the
                  // load effect's `setPriceSlices([])` never runs for an import — skipping
                  // that reset is the point of it (F1). So this line is the only place the
                  // ticker being left can lose its slice targets. Reading them only when
                  // the file carried a valid array let them survive every file that did
                  // not — legacy exports, or files with something else where the slices
                  // should be — and the next save, owning the imported ticker, would file
                  // them under it: another ticker's slice targets leak into the imported
                  // portfolio's own record. A file without slices is a position with no
                  // slices; a legacy import still imports, it just imports empty.
                  setPriceSlices(Array.isArray(json.priceSlices) ? json.priceSlices : []);
                  if (json.scenarios) {
                      setScenarioIV(json.scenarios.iv);
                      setScenarioDTE(json.scenarios.dte);
                  }

                  // Reset file input
                  if (fileInputRef.current) fileInputRef.current.value = '';

                  // Trigger Sync to ensure we have market data for this symbol
                  syncMarketData(importedSymbol);
              }
          } catch (err) {
              console.error("Import failed", err);
              alert(L('Failed to import portfolio file. Invalid JSON.', 'Не удалось импортировать файл портфеля: неверный JSON.'));
          }
      };
      reader.readAsText(file);
  };

  const handleSearch = (e: React.FormEvent) => {
    e.preventDefault();
    // Submitting the box is the one moment its text becomes the ticker the workspace
    // is on. Typing is not a selection: while it was, every keystroke read and wrote
    // a portfolio record and priced a board for whatever had been typed so far.
    // A submitted search IS a selection, so it is normalised here once: the ticker in
    // state, in the history, in the box and in the request are one identity, and
    // `syncMarketData` applies it (retiring whatever the previous selection cached,
    // including this same pair's price from before the user left it). A box that
    // names no ticker commits nothing and keeps what it had.
    const upSymbol = commitTicker(tickerDraft);
    if (!upSymbol) return;
    setTickerDraft(upSymbol);
    setSymbol(upSymbol);
    if (!symbolHistory.includes(upSymbol)) setSymbolHistory([upSymbol, ...symbolHistory]);
    syncMarketData(upSymbol);
    setShowHistory(false);
  };

  const selectFromHistory = (s: string) => {
    // A pick out of the history is a submitted selection like any other: the same
    // door, the same normalisation, and the box written back with the committed
    // spelling.
    const upSymbol = commitTicker(s);
    if (!upSymbol) return;
    setTickerDraft(upSymbol);
    setSymbol(upSymbol);
    syncMarketData(upSymbol);
    setShowHistory(false);
  };

  // Tools (the scanner) ask the workspace to open a ticker, a tab or a catalog strategy.
  const openRequestRef = useRef<(request: OpenRequest) => void>(() => undefined);
  openRequestRef.current = (request: OpenRequest) => {
    if (request.symbol && normalizeSymbol(request.symbol) !== normalizeSymbol(symbol)) selectFromHistory(request.symbol);
    if (request.tab) { setAnalysisTab(request.tab); setIsChartExpanded(true); }
  };
  useEffect(() => {
    const onEvent = (event: Event) => openRequestRef.current((event as CustomEvent<OpenRequest>).detail ?? {});
    const onStorage = (event: StorageEvent) => {
      if (event.key !== OPEN_KEY || !event.newValue) return;
      try { openRequestRef.current(JSON.parse(event.newValue)); } catch { /* ignore */ }
    };
    window.addEventListener(OPEN_EVENT, onEvent);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(OPEN_EVENT, onEvent); window.removeEventListener('storage', onStorage); };
  }, []);

  const removeLeg = (id: string) => setLegs(prev => prev.filter(l => l.id !== id));

  /** Reports of the portfolios the AI prompt describes, each with its own pricing model. */
  const buildAiReports = (scope: PromptScope) => groupByPortfolio(legs)
    .filter(group => (scope === 'all' || group.id === activePf) && group.legs.some(l => l.isActive))
    .map(group => buildPortfolioReport(group.id, group.legs, {
      spot: currentSpot,
      ivPct: market.iv,
      rate: market.rate,
      dividend: market.dividend,
      model: group.id === activePf ? pricingModel : (pfSettings[group.id]?.model ?? pricingModel),
      slices: priceSlices,
    }));

  const handleSliceUpdate = (idx: number, newVal: number) => {
    const newSlices = [...priceSlices];
    newSlices[idx] = newVal;
    setPriceSlices(newSlices);
  };

  const handleSliceOffsetUpdate = (idx: number, offsetPercent: number) => {
     // A percentage target is a percentage *of the current price*. Without one,
     // the field is disabled, so this should not fire: keep it that way.
     if (!hasLiveSpot || liveSpot === null) return;
     const newPrice = liveSpot * (1 + offsetPercent / 100);
     const newSlices = [...priceSlices];
     newSlices[idx] = newPrice;
     setPriceSlices(newSlices);
  };

  return (
    <div className="bg-slate-950 text-slate-100 flex flex-col font-sans overflow-hidden select-none" style={{ zoom: uiScale, height: `calc(100vh / ${uiScale})` }}>
      {showAiPrompt && (
        <AiPromptModal
          onClose={() => setShowAiPrompt(false)}
          buildReports={buildAiReports}
          activePortfolio={activePf}
          portfolioCount={groupByPortfolio(legs.filter(l => l.isActive)).length}
          context={{
            symbol: normalizeSymbol(symbol),
            spot: currentSpot,
            dataTime: dataTimeMs ? formatDataTime(dataTimeMs) : null,
            source: dataTimeSource,
            rate: market.rate,
            dividend: market.dividend,
            pricingIv: market.iv,
            iv30: market.iv > 0 ? market.iv : null,
            expirations: availableExpirations,
            positionExpirations: [...new Set(legs.filter(l => l.isActive && l.type !== OptionType.STOCK).map(l => l.expiration))],
            loadChain: exp => loadStrategyBoard(exp).then(board => board?.chain ?? null),
          }}
        />
      )}
      {showLogin && (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/80 backdrop-blur-sm p-4 animate-in fade-in duration-200">
            <div className="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-md shadow-2xl p-6 relative">
                <button onClick={() => {
                    setShowLogin(false);
                    // Closed without starting the gateway: IBKR is not in use, say so.
                    if (!ibkrConnected && !ibkrStarting) { setDataSource(DataSource.MANUAL); marketRouter.setSource(DataSource.MANUAL); void syncMarketData(undefined, DataSource.MANUAL); }
                }} className="absolute top-4 right-4 text-slate-500 hover:text-slate-300"><X className="w-5 h-5"/></button>
                <div className="flex flex-col items-center mb-6">
                    <div className="w-12 h-12 bg-amber-500 rounded-lg flex items-center justify-center text-slate-900 font-black text-xl mb-3 shadow-lg shadow-amber-500/20">OM</div>
                    <h2 className="text-xl font-bold text-white uppercase tracking-widest">{L('Gateway Access', 'Доступ к шлюзу')}</h2>
                    <p className="text-slate-400 text-[10px] mt-1 uppercase font-bold opacity-60">{L('Real-time Trading Interface Gateway', 'Шлюз торгового интерфейса реального времени')}</p>
                </div>
                {window.desktopAPI ? <div className="flex flex-col gap-4">
                    <p className="text-center text-xs leading-5 text-slate-400">{L('The official IBKR Client Portal Gateway will open in your browser. Enter credentials and complete 2FA only on that page.', 'Официальный IBKR Client Portal Gateway откроется в браузере. Вводите учётные данные и код 2FA только на этой странице.')}</p>
                    <IbkrChecklist check={ibkrCheck.check} checking={ibkrCheck.checking} onRefresh={() => void ibkrCheck.refresh()} />
                    {ibkrStartError && <p className="rounded-lg border border-rose-900/60 bg-rose-950/30 p-3 text-xs leading-5 text-rose-300">{ibkrStartError}</p>}
                    <button
                        disabled={!ibkrCheck.check?.ready || ibkrStarting}
                        title={!ibkrCheck.check?.ready ? L('Set up the gateway first', 'Сначала настройте шлюз') : undefined}
                        onClick={async () => {
                            setIbkrStarting(true); setIbkrStartError('');
                            const result = await ibkr.startSession();
                            setIbkrStarting(false);
                            if (result.ok) setShowLogin(false);
                            else { setIbkrStartError(result.error || L('The gateway did not start', 'Шлюз не запустился')); void ibkrCheck.refresh(); }
                        }}
                        className="mt-2 bg-amber-500 hover:bg-amber-400 disabled:bg-slate-800 disabled:text-slate-500 disabled:cursor-not-allowed text-slate-950 font-black uppercase tracking-widest py-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-3">
                        {ibkrStarting ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Power className="w-4 h-4" />}
                        {ibkrStarting ? L('Starting the gateway…', 'Запуск шлюза…') : L('Launch Official Gateway', 'Запустить официальный шлюз')}
                    </button>
                    <button onClick={() => {
                        setShowLogin(false); setAnalysisTab('settings'); setIsChartExpanded(true);
                        // Until the gateway is set up and started the public feed serves the data.
                        if (!ibkrConnected) { setDataSource(DataSource.MANUAL); marketRouter.setSource(DataSource.MANUAL); void syncMarketData(undefined, DataSource.MANUAL); }
                    }} className={`text-[9px] font-black uppercase tracking-widest hover:text-white ${ibkrCheck.check && !ibkrCheck.check.ready ? 'text-amber-500' : 'text-slate-500'}`}>{L('Configure Gateway', 'Настроить шлюз')}</button>
                </div> : <form onSubmit={async (e) => { e.preventDefault(); await ibkr.startSession(creds); setShowLogin(false); }} className="flex flex-col gap-4">
                    <input type="text" value={creds.username} onChange={e => setCreds({...creds, username: e.target.value})} className="w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm text-white focus:border-amber-500 outline-none font-mono" placeholder={L('GATEWAY USERNAME', 'ЛОГИН ШЛЮЗА')} required />
                    <input type="password" value={creds.password} onChange={e => setCreds({...creds, password: e.target.value})} className="w-full bg-slate-950 border border-slate-800 rounded p-3 text-sm text-white focus:border-amber-500 outline-none font-mono" placeholder={L('SECURE PASSWORD', 'ПАРОЛЬ')} required />
                    <button type="submit" className="mt-2 bg-amber-500 hover:bg-amber-400 text-slate-950 font-black uppercase tracking-widest py-4 rounded-xl shadow-lg transition-all flex items-center justify-center gap-3">
                        <Power className="w-4 h-4" /> {L('Initialize Link', 'Подключить')}
                    </button>
                </form>}
            </div>
        </div>
      )}

      {/* Main Header with User Requests implemented */}
      <header className="border-b border-slate-900 bg-slate-900/40 backdrop-blur px-6 flex items-center justify-between h-14 shrink-0 z-50">
        <div className="flex items-center gap-10">
          <div className="flex items-center gap-3">
            <div className="w-8 h-8 bg-slate-950 border border-slate-800 rounded-lg flex items-center justify-center text-amber-500 font-black text-xs shadow-lg">OM</div>
            <h1 className="text-[10px] font-black uppercase tracking-[0.3em] text-slate-200">Option Morphing <span className="text-amber-500">PRO</span></h1>
          </div>

          <div className="flex items-center gap-4 bg-slate-950/80 px-4 h-10 rounded-full border border-slate-800 shadow-inner">
            <div className="relative flex items-center">
                <form onSubmit={handleSearch} className="flex items-center group">
                  <input
                    type="text"
                    value={tickerDraft}
                    onChange={(e) => setTickerDraft(e.target.value.toUpperCase())}
                    onFocus={() => setShowHistory(true)}
                    className="bg-transparent border-none text-[13px] uppercase font-black w-16 outline-none text-amber-500 text-center placeholder:text-slate-800 transition-all focus:w-20"
                    placeholder={L('TICKER', 'ТИКЕР')}
                    title={L('Type a ticker and press Enter - the workspace, its portfolio and its prices move on Enter, not on every keystroke', 'Введите тикер и нажмите Enter — рабочая область, портфель и цены переключаются по Enter, а не на каждое нажатие клавиши')}
                  />
                  <button
                    type="button"
                    onClick={() => setShowHistory(!showHistory)}
                    className="ml-1 text-slate-600 hover:text-amber-500 transition-colors"
                  >
                    <ChevronDown className={`w-3.5 h-3.5 transition-transform duration-200 ${showHistory ? 'rotate-180' : ''}`} />
                  </button>
                </form>

                {showHistory && (
                  <>
                    <div className="fixed inset-0 z-[-1]" onClick={() => setShowHistory(false)} />
                    <div className={`${MENU_PANEL} absolute top-full left-0 w-44 mt-3 z-50`}>
                        <div className={`${MENU_TITLE} flex items-center gap-2`}>
                            <History className="w-3 h-3" /> {L('Recent Symbols', 'Недавние тикеры')}
                        </div>
                        <div className="max-h-52 overflow-y-auto custom-scrollbar">
                            {symbolHistory.map(s => (
                              <button
                                key={s}
                                onClick={() => selectFromHistory(s)}
                                className={`${menuItem(s === symbol)} group/item`}
                              >
                                <span>{s}</span>
                                <Search className="w-2.5 h-2.5 opacity-0 group-hover/item:opacity-40" />
                              </button>
                            ))}
                        </div>
                    </div>
                  </>
                )}
            </div>

            <div className="w-px h-4 bg-slate-800" />

            <div className="flex gap-8 text-[12px] items-center">
              <div className="flex flex-col">
                <span className={`font-black leading-none transition-all font-mono tabular-nums text-[12px] ${currentSpot === null ? 'text-slate-600' : 'text-emerald-500'} ${priceFlash ? 'scale-110 text-white brightness-150' : ''}`}>
                  {currentSpot === null ? '—' : currentSpot.toFixed(2)}
                </span>
                <span className="mt-0 text-[7px] font-black uppercase leading-none tracking-tighter text-slate-600">
                  {currentSpot === null ? L('NO CURRENT PRICE', 'НЕТ ТЕКУЩЕЙ ЦЕНЫ') : L('SPOT PRICE', 'ЦЕНА')}
                </span>
              </div>

              <div className="flex flex-col">
                <span className={`text-amber-500 font-black leading-none transition-all ${ivFlash ? 'scale-110 text-white brightness-150' : ''} font-mono tabular-nums text-[12px]`}>{(market.iv || 0).toFixed(1)}%</span>
                <span className="mt-0 text-[7px] font-black uppercase leading-none tracking-tighter text-slate-600">{L('Market IV', 'IV рынка')}</span>
              </div>

              <div className="w-px h-4 bg-slate-800 -mx-3" />

              <div className="flex items-center gap-2 h-7 group transition-all relative">
                <button
                    onClick={() => syncMarketData()}
                    onMouseDown={() => { setRefreshPulse(true); window.setTimeout(() => setRefreshPulse(false), 800); }}
                    title={L('Force Refresh Data', 'Обновить данные')}
                    className={`transition-all duration-700 ${isSyncing || refreshPulse ? 'animate-spin' : 'hover:scale-110 active:scale-95'}`}
                >
                    <Timer className={`w-3.5 h-3.5 ${isSyncing || refreshPulse ? 'text-amber-500' : countdown < 10 ? 'text-amber-500 animate-pulse' : 'text-slate-400 group-hover:text-amber-500'}`} />
                </button>
                <div
                    className="flex items-baseline gap-1.5 cursor-pointer whitespace-nowrap"
                    onClick={() => setShowIntervalMenu(!showIntervalMenu)}
                >
                    <span className="text-[10px] font-black text-slate-100 leading-none font-mono tabular-nums">{countdown}s</span>
                    <div className="flex items-center gap-0.5 leading-none group/label">
                        <span className="text-[7px] leading-none font-black text-slate-400 uppercase tracking-tighter group-hover/label:text-amber-500 transition-colors">
                            {pollInterval >= 60 ? `${pollInterval/60}m` : `${pollInterval}s`}
                        </span>
                        <ChevronDown className={`w-2 h-2 text-slate-500 transition-transform ${showIntervalMenu ? 'rotate-180' : ''}`} />
                    </div>
                </div>

                {showIntervalMenu && (
                  <>
                    <div className="fixed inset-0 z-[-1]" onClick={() => setShowIntervalMenu(false)} />
                    <div className={`${MENU_PANEL} absolute top-full left-1/2 -translate-x-1/2 w-32 mt-3 z-50`}>
                        <div className={MENU_TITLE}>{L('Interval', 'Интервал')}</div>
                        {[15, 30, 60, 120, 300].map(val => (
                          <button
                            key={val}
                            onClick={() => { setPollInterval(val); setCountdown(val); setShowIntervalMenu(false); }}
                            className={menuItem(pollInterval === val, 'sm')}
                          >
                            {val >= 60 ? L(`${val/60} Minute${val > 60 ? 's' : ''}`, `${val/60} мин`) : L(`${val} Seconds`, `${val} сек`)}
                          </button>
                        ))}
                    </div>
                  </>
                )}
              </div>

              {/* The time the data itself is from (CBOE quotes are delayed ~15 min), not when it was fetched. */}
              <div className="w-px h-4 bg-slate-800 -mx-3" />
              <div
                className="flex items-baseline whitespace-nowrap leading-none"
                title={dataTimeMs
                  ? L(`Data as of ${formatDataTime(dataTimeMs)} (local time): the time the source (${dataTimeSource}) says its data is from. Public CBOE quotes are delayed by about 15 minutes.`, `Данные актуальны на ${formatDataTime(dataTimeMs)} (местное время): время, на которое источник (${dataTimeSource}) отдал данные. Публичные котировки CBOE идут с задержкой около 15 минут.`)
                  : L('The source did not report the time of its data.', 'Источник не сообщил время своих данных.')}
              >
                <span className={`text-[10px] font-black font-mono tabular-nums ${dataTimeMs ? 'text-slate-100' : 'text-slate-600'}`}>{formatDataTime(dataTimeMs)}</span>
              </div>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-4">
            <DataHubMenu value={dataSource} onChange={handleDataSourceChange} />

            {ibkrConnected && dataSource === DataSource.IBKR && realChainData?.source && !realChainData.source.startsWith('IBKR') ? (
                // Signed in, but the board on screen is the public feed's: say so, and why.
                <div title={realChainData.source} className="flex items-center gap-2 text-amber-500 text-[9px] font-black uppercase tracking-tighter bg-amber-500/10 px-4 py-1.5 rounded-full border border-amber-500/30">
                    <AlertCircle className="w-3.5 h-3.5" /> {L('Gateway on · board not from IBKR', 'Шлюз подключён · доска не из IBKR')}
                </div>
            ) : ibkrConnected ? (
                <div className="flex items-center gap-2 text-emerald-500 text-[9px] font-black uppercase tracking-tighter bg-emerald-500/10 px-4 py-1.5 rounded-full border border-emerald-500/20">
                    <ShieldCheck className="w-3.5 h-3.5" /> {L('Live Gateway', 'Шлюз подключён')}
                </div>
            ) : dataSource === DataSource.IBKR ? (
                <div title={L('Sign in on the gateway page in the browser; until then the public feed serves the data', 'Войдите на странице шлюза в браузере; до этого данные идут из публичных источников')} className="flex items-center gap-2 text-amber-500 text-[9px] font-black uppercase tracking-tighter bg-amber-500/10 px-4 py-1.5 rounded-full border border-amber-500/30">
                    <RefreshCw className="w-3.5 h-3.5" /> {L('Waiting for IBKR sign-in', 'Ожидание входа в IBKR')}
                </div>
            ) : (
                <div className="flex items-center gap-2 text-slate-600 text-[9px] font-black uppercase tracking-tighter bg-slate-900 px-4 py-1.5 rounded-full border border-slate-800">
                    <WifiOff className="w-3.5 h-3.5" /> {L('Standard Feed', 'Без шлюза')}
                </div>
            )}

            {/* Interface language: the choice reloads every window of the app */}
            <div className="flex items-center rounded-full border border-slate-800 bg-slate-950 p-0.5 text-[9px] font-black" title={L('Interface language', 'Язык интерфейса')}>
                {(['ru', 'en'] as const).map(code => (
                    <button key={code} onClick={() => setLang(code)} className={`rounded-full px-2 py-0.5 uppercase tracking-wider transition-colors ${LANG === code ? 'bg-amber-500 text-slate-950' : 'text-slate-500 hover:text-slate-200'}`}>{code}</button>
                ))}
            </div>

            {/* Font Size Controls - Moved to far right */}
            <div className="flex items-center gap-1 bg-slate-950 border border-slate-800 rounded-full px-2 py-1 ml-2">
                <button onClick={() => setUiScale(s => Math.max(0.7, s - 0.05))} className="text-slate-500 hover:text-white transition-colors"><MinusCircle className="w-3.5 h-3.5" /></button>
                <button onClick={() => setUiScale(1)} className="text-slate-600 hover:text-white transition-colors" title={L('Reset Scale', 'Сбросить масштаб')}>
                    <Type className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => setUiScale(s => Math.min(1.5, s + 0.05))} className="text-slate-500 hover:text-white transition-colors"><PlusCircle className="w-3.5 h-3.5" /></button>
            </div>
        </div>
      </header>

      <main className="flex-1 min-h-0 flex p-6 overflow-hidden">
        <div
            style={{ width: isSidebarOpen ? sidebarWidth : 0 }}
            className="shrink-0 h-full overflow-hidden transition-[width] duration-300 ease-in-out"
        >
             <div style={{ width: sidebarWidth }} className="h-full min-h-0 flex flex-col gap-4">
                <OptionChain spot={currentSpot} iv={market.iv} rate={market.rate} dividend={market.dividend} onAddLeg={handleAddLeg} availableExpirations={availableExpirations} selectedExpiration={selectedExp} onExpirationChange={handleExpirationChange} pricingModel={pricingModel} realChainData={realChainData} isLoading={isChainLoading} chainIsCurrent={chainIsCurrent} visibleStrikes={visibleStrikes} onVisibleStrikesChange={setVisibleStrikes} boardKey={`${selectedSymbol}|${dataSource}`} expandedExpirations={expandedExps} onExpandedChange={handleExpandedChange} extraBoards={extraBoards} onReloadGroup={reloadGroup} groupControls={false} />
             </div>
        </div>

        {/* Resizer Handle */}
        <div className="relative flex items-center justify-center w-3 shrink-0 z-50">
            <div
                onMouseDown={() => { if(isSidebarOpen) setIsDragging(true) }}
                className={`absolute inset-y-0 w-1.5 left-0.5 cursor-col-resize hover:bg-amber-500/20 transition-colors flex items-center justify-center group ${isDragging ? 'bg-amber-500' : 'bg-transparent'}`}
            >
                <div className="w-[1px] h-full bg-slate-800 group-hover:bg-amber-500/50 transition-colors" />
            </div>

            <button
                onClick={() => setIsSidebarOpen(!isSidebarOpen)}
                className="relative w-4 h-8 bg-slate-900 border border-slate-700 rounded-md flex items-center justify-center text-slate-500 hover:text-amber-500 hover:border-amber-500/50 shadow-lg z-50 transition-all hover:scale-110"
            >
                {isSidebarOpen ? <ChevronLeft size={12} /> : <ChevronRight size={12} />}
            </button>
        </div>

        <div className="flex-1 flex flex-col gap-4 overflow-y-auto pr-2 custom-scrollbar">

            {/* Risk Profile Analysis Section (Collapsible) */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shrink-0 shadow-lg flex flex-col">
                {/* Tabs: the risk profile and the analytics tools (formerly the TOOLS menu) */}
                <div className="bg-slate-900 border-b border-slate-800 flex items-stretch justify-between">
                     <div className="flex items-stretch overflow-x-auto custom-scrollbar">
                        {([['risk', L('Risk Profile', 'Профиль риска')], ['strategies', L('Strategies', 'Стратегии')], ...TOOLS, ['settings', L('Settings', 'Настройки')]] as ReadonlyArray<readonly [string, string]>).map(([key, label]) => {
                          const active = analysisTab === key;
                          return (
                            <button
                              key={key}
                              onClick={() => { setAnalysisTab(key); setIsChartExpanded(true); }}
                              className={`flex items-center gap-1.5 whitespace-nowrap border-r border-slate-800 px-3.5 py-1.5 text-[9px] font-black uppercase tracking-widest transition-colors ${active ? 'bg-slate-950 text-amber-500 shadow-[inset_0_-2px_0_#f59e0b]' : 'text-slate-400 hover:bg-slate-800 hover:text-slate-200'}`}
                            >
                              {key === 'risk' && <AreaChartIcon className="w-3.5 h-3.5" />}
                              {key === 'strategies' && <BookOpen className="w-3.5 h-3.5" />}
                              {key === 'settings' && <Settings className="w-3.5 h-3.5" />}
                              {label}
                            </button>
                          );
                        })}
                     </div>
                     <div className="flex items-center gap-1 px-2">
                        {analysisTab !== 'risk' && analysisTab !== 'strategies' && (
                          <button
                            onClick={() => void openAnalyticsWindow(analysisTab, symbol ? { symbol } : {})}
                            className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-amber-500"
                            title={L('Open this tool in its own window', 'Открыть инструмент в отдельном окне')}
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                          </button>
                        )}
                        <button
                          onClick={() => setIsChartExpanded(!isChartExpanded)}
                          className="rounded p-1 text-slate-500 hover:bg-slate-800 hover:text-slate-200"
                          title={isChartExpanded ? L('Collapse', 'Свернуть') : L('Expand', 'Развернуть')}
                        >
                          <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isChartExpanded ? 'rotate-180' : ''}`} />
                        </button>
                     </div>
                </div>

                {isChartExpanded && analysisTab === 'strategies' && (
                    <React.Suspense fallback={<div className="flex items-center gap-2 p-6 text-[10px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> {L('Strategy catalog…', 'Каталог стратегий…')}</div>}>
                        <StrategyCatalog
                            symbol={selectedSymbol}
                            scope={`${selectedSymbol}|${dataSource}`}
                            spot={currentSpot}
                            availableExpirations={availableExpirations}
                            loadBoard={loadStrategyBoard}
                            pricer={strategyPricer}
                            modelDelta={strategyDelta}
                            positionLegs={legs.length}
                            onApply={applyStrategy}
                        />
                    </React.Suspense>
                )}

                {isChartExpanded && analysisTab !== 'risk' && analysisTab !== 'strategies' && (
                    <EmbeddedTool key={`${analysisTab}:${symbol}`} tool={analysisTab} symbol={symbol} />
                )}

                {isChartExpanded && analysisTab === 'risk' && (
                    <div className="p-4 flex flex-col gap-4 animate-in slide-in-from-top-2 duration-300">
                        {/* Chart Controls */}
                        <div className="bg-slate-900/40 border border-slate-800/50 rounded-lg p-3 flex flex-wrap items-center gap-x-8 gap-y-3">
                            {/* Active portfolio: every control in this header acts on it */}
                            <div className="grid grid-cols-2 gap-1" title={L('Portfolio the controls of this header act on. Each portfolio keeps its own days, IV, prob range, curves, expiration and model.', 'Портфель, к которому относятся настройки этой панели. У каждого портфеля свои дни, IV, диапазон вероятности, кривые, экспирация и модель.')}>
                                {PORTFOLIO_IDS.map(id => {
                                    const present = portfolioIds.includes(id) || (id === 1 && portfolioIds.length === 0);
                                    return (
                                        <button
                                            key={id}
                                            onClick={() => switchPortfolio(id)}
                                            disabled={!present}
                                            title={present ? L(`Portfolio ${id}`, `Портфель ${id}`) : L(`Portfolio ${id} has no legs`, `В портфеле ${id} нет ног`)}
                                            className={`min-w-[30px] rounded border px-1.5 py-0.5 text-[9px] font-black leading-none transition-colors disabled:cursor-default disabled:opacity-25 ${id === activePf ? 'text-slate-950' : 'bg-slate-950 text-slate-400 hover:text-slate-100'}`}
                                            style={id === activePf ? { background: PORTFOLIO_COLORS[id], borderColor: PORTFOLIO_COLORS[id] } : { borderColor: `${PORTFOLIO_COLORS[id]}66` }}
                                        >
                                            P{id}
                                        </button>
                                    );
                                })}
                            </div>
                            <div className="flex flex-col gap-2 min-w-[140px] flex-1 max-w-xs">
                                <div className="flex justify-between items-center"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">{L('Days to Expiration (T+)', 'Дней до экспирации (T+)')}</label><span className="text-[12px] font-bold text-amber-500 font-mono tabular-nums">{scenarioDTE} {L('Days', 'дн.')}</span></div>
                                <div className="flex items-center gap-2">
                                    <button
                                        onClick={() => setScenarioDTE(baseDTE)}
                                        className="text-slate-500 hover:text-amber-500 transition-colors p-1 hover:bg-slate-800 rounded"
                                        title={L(`Reset to Current DTE (${baseDTE} days)`, `Вернуть текущий DTE (${baseDTE} дн.)`)}
                                    >
                                        <Clock className="w-3.5 h-3.5" />
                                    </button>
                                    <input type="range" min="0" max={baseDTE + 60} value={scenarioDTE} onChange={(e) => setScenarioDTE(parseInt(e.target.value))} className="w-full h-1 accent-amber-500 cursor-pointer" />
                                </div>
                            </div>
                            <div className="flex flex-col gap-2 min-w-[140px] flex-1 max-w-xs">
                                <div className="flex justify-between items-center"><label className="text-[9px] font-black text-slate-500 uppercase tracking-widest">{L('Scenario IV Shift', 'Сценарий IV')}</label><span className="text-[12px] font-bold text-amber-500 font-mono tabular-nums">{scenarioIV.toFixed(1)}%</span></div>
                                <div className="flex items-center gap-2">
                                    <button
                                        onClick={() => setScenarioIV(market.iv)}
                                        className="text-slate-500 hover:text-amber-500 transition-colors p-1 hover:bg-slate-800 rounded"
                                        title={L(`Reset to Market IV (${market.iv.toFixed(1)}%)`, `Вернуть IV рынка (${market.iv.toFixed(1)}%)`)}
                                    >
                                        <Activity className="w-3.5 h-3.5" />
                                    </button>
                                    <input type="range" min="1" max="100" step="0.5" value={scenarioIV} onChange={(e) => setScenarioIV(parseFloat(e.target.value))} className="w-full h-1 accent-amber-500 cursor-pointer" />
                                </div>
                            </div>
                            <ProbRangeSelect value={probRange} onChange={setProbRange} />
                            <CurveSelect value={chartCurves} onChange={setChartCurves} />
                            <ExpirationSelect options={analysisExpirations} value={analysisExpiration?.label ?? ''} onChange={setAnalysisExp} />
                            <ModelSelect value={pricingModel} onChange={setPricingModel} />
                        </div>

                        {/* The Chart */}
                        <div className="bg-slate-900/30 border border-slate-900 rounded-xl overflow-hidden shadow-inner relative">
                            <RiskChart
                            data={chartPoints}
                            currentSpot={currentSpot}
                            priceSlices={priceSlices}
                            onSliceChange={(i, v) => setPriceSlices(prev => { const n = [...prev]; n[i] = v; return n; })}
                            iv={scenarioIV}
                            dte={scenarioDTE}
                            rate={market.rate}
                            zoomDomain={chartDomain}
                            unzoomedDomain={scenarioDomain}
                            onZoomDomainChange={handleZoomDomainChange}
                            onResetZoom={() => setZoomDomain(null)}
                            probRange={probRange}
                            curves={chartCurvesShown}
                            expLabels={horizonLabels}
                            portfolioCurves={portfolioCurves}
                            />
                        </div>
                    </div>
                )}
            </div>

            {/* Portfolio Composition */}
            <div className="bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shrink-0 flex flex-col shadow-2xl">
                <div
                    className="bg-slate-950 px-4 py-1.5 border-b border-slate-800 flex justify-between items-center shrink-0 cursor-pointer hover:bg-slate-800/80 transition-colors"
                    onClick={() => setIsPortfolioExpanded(!isPortfolioExpanded)}
                >
                     <div className="flex items-center gap-5">
                         <Briefcase className="w-4 h-4 text-slate-400" />
                         <span className="text-[10px] font-black uppercase text-slate-400 tracking-[0.25em]">{L('Portfolio Composition', 'Состав портфеля')}</span>
                         <input
                             type="file"
                             ref={fileInputRef}
                             className="hidden"
                             accept=".json"
                             onChange={handleImportPortfolio}
                             onClick={(e) => e.stopPropagation()}
                         />
                         <div className="flex gap-2">
                             <button onClick={(e) => { e.stopPropagation(); fileInputRef.current?.click(); }} className="ml-2 text-slate-500 hover:text-amber-500 transition-colors" title={L('Import Portfolio from File', 'Импорт портфеля из файла')}>
                                 <Download className="w-3.5 h-3.5" />
                             </button>
                             <button onClick={(e) => { e.stopPropagation(); handleExportPortfolio(); }} className="text-slate-500 hover:text-amber-500 transition-colors" title={L('Export Portfolio to File', 'Экспорт портфеля в файл')}>
                                 <Upload className="w-3.5 h-3.5" />
                             </button>
                             <button onClick={(e) => { e.stopPropagation(); handleCopyPortfolio(); }} className="text-slate-500 hover:text-amber-500 transition-colors" title={L('Copy Portfolio to Clipboard', 'Копировать портфель в буфер обмена')}>
                                 <Save className="w-3.5 h-3.5" />
                             </button>
                         </div>
                     </div>
                     <div className="flex gap-3 items-center">
                        {journalFlash && <span className="text-[9px] font-black uppercase text-emerald-400">{journalFlash}</span>}
                        <button
                            onClick={(e) => { e.stopPropagation(); recordToJournal(legGroups.map(g => g.id)); }}
                            disabled={!legs.some(l => l.isActive)}
                            title={groupedTable ? L('Record every portfolio in the Journal — one open trade per portfolio (the book icon in a portfolio row records just that one)', 'Записать все портфели в журнал — по одной открытой сделке на портфель (иконка книги в строке портфеля записывает только его)') : L('Record this position in the Journal as an open trade', 'Записать позицию в журнал как открытую сделку')}
                            className="text-[9px] font-black text-sky-400 border border-sky-500/10 px-3 py-1.5 rounded-lg hover:bg-sky-500/5 transition-colors uppercase flex items-center gap-1 disabled:opacity-40"
                        >
                            <BookMarked className="w-3 h-3" /> {L('JOURNAL', 'ЖУРНАЛ')}
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); handleAddStock(); }} disabled={currentSpot === null} title={currentSpot === null ? L('A stock leg is entered at the current price — press Refresh to fetch one', 'Акции добавляются по текущей цене — нажмите обновление, чтобы её получить') : L('Add 100 shares at the current price', 'Добавить 100 акций по текущей цене')} className="text-[9px] font-black text-amber-500 border border-amber-500/10 px-4 py-1.5 rounded-lg hover:bg-amber-500/5 transition-colors uppercase flex items-center gap-1 disabled:opacity-40 disabled:cursor-not-allowed">
                            <Plus className="w-3 h-3" /> {L('STOCK', 'АКЦИИ')}
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); setShowAiPrompt(true); }} disabled={!legs.some(l => l.isActive)} title={L('A ready prompt about the position and the market for an AI: copy it into ChatGPT, Claude or Gemini', 'Готовый запрос к ИИ по позиции и рынку: скопируйте его в ChatGPT, Claude или Gemini') + (currentSpot === null ? L(' (no current price — greeks and scenarios are left out; press Refresh)', ' (нет текущей цены — греки и сценарии не войдут; нажмите обновление)') : '')} className="text-[9px] font-black text-emerald-400 hover:text-emerald-300 border border-emerald-500/10 px-4 py-1.5 rounded-lg flex items-center gap-2 bg-emerald-500/5 disabled:opacity-40">
                            <Zap className="w-3.5 h-3.5" />
                            {L('AI ANALYSIS', 'ИИ-АНАЛИЗ')}
                        </button>
                        <button onClick={(e) => { e.stopPropagation(); setLegs([]); }} className="text-[9px] font-black text-rose-500 border border-rose-500/10 px-4 py-1.5 rounded-lg hover:bg-rose-500/5 transition-colors uppercase">{L('DELETE ALL', 'УДАЛИТЬ ВСЁ')}</button>
                        <ChevronDown className={`w-3.5 h-3.5 text-slate-500 transition-transform ${isPortfolioExpanded ? 'rotate-180' : ''}`} />
                     </div>
                </div>

                {isPortfolioExpanded && (
                    <div className="flex-1 overflow-y-auto custom-scrollbar bg-slate-950/20">
                        <table className="w-full table-auto text-[12px] border-collapse [&_th]:whitespace-nowrap">
                            <thead className="sticky top-0 z-20 bg-slate-950 text-slate-500 uppercase font-black border-b border-slate-800 shadow-md">
                                <tr>
                                    <th className="px-2 py-1 w-px text-center align-middle">
                                        <Checkbox checked={allActive} onChange={toggleAll} title={allActive ? L('Turn all legs off', 'Выключить все ноги') : L('Turn all legs on', 'Включить все ноги')} />
                                    </th>
                                    <th className="px-1 py-1 w-px text-left" title={L('Portfolio 1–4', 'Портфель 1–4')}>Pf</th>
                                    <th className="px-2 py-1 w-px text-left">{L('Side', 'Сторона')}</th>
                                    <th className="px-2 py-1 w-px text-center">{L('Qty', 'Кол-во')}</th>
                                    <th className="px-2 py-1 w-px text-left">{L('Exp', 'Эксп.')}</th>
                                    <th className="px-2 py-1 w-px text-center">{L('Strike', 'Страйк')}</th>
                                    <th className="px-2 py-1 w-px text-left">{L('Type', 'Тип')}</th>
                                    <th className="px-2 py-1 w-px text-center">IV</th>
                                    <th className="px-2 py-1 w-px text-right text-amber-600">Theo</th>
                                    <th className="px-2 py-1 w-px text-right">{L('Price', 'Цена')}</th>
                                    <th className="px-1 py-1 w-px"></th>
                                    <th className="px-2 py-1 w-px text-right text-blue-400">{L('Pos Cost', 'Стоимость')}</th>
                                    <th className="px-2 py-1 w-px text-right text-slate-400">Delta</th>
                                    <th className="px-2 py-1 w-px text-right text-slate-400">Theta</th>
                                    <th className="px-2 py-1 w-px text-right text-slate-400">Vega</th>
                                    <th className="px-2 py-1 w-px"></th>
                                    {/* Takes the free width, so the columns before it fit their content */}
                                    <th className="w-full"></th>
                                </tr>
                                {/* Summary Row */}
                                {legs.length > 0 && (
                                    <tr className="bg-slate-900 border-b border-slate-800 font-bold text-slate-300 [&>td]:whitespace-nowrap">
                                        <td className="px-2 py-1 text-center align-middle text-amber-500"><Activity className="w-3.5 h-3.5 block mx-auto" /></td>
                                        <td colSpan={7} className="px-2 py-1 uppercase tracking-wider text-[11px] font-black">{L('TOTAL', 'ИТОГО')} {market.symbol} {groupedTable ? L('ALL PORTFOLIOS', 'ВСЕ ПОРТФЕЛИ') : L('PORTFOLIO', 'ПОРТФЕЛЬ')}{!groupedTable && legGroups[0] && <button onClick={() => duplicatePortfolio(legGroups[0].id)} disabled={freePortfolio === null} title={copyTitle(legGroups[0].id)} className="ml-2 align-middle text-slate-500 hover:text-amber-500 disabled:opacity-30"><Copy className="inline h-3.5 w-3.5" /></button>}</td>
                                        <td className="px-2 py-1 text-right text-amber-600 font-mono tabular-nums" title={portfolioTotals.risk ? undefined : L('No current price: theoretical value is not available', 'Нет текущей цены: теоретическая стоимость недоступна')}>{portfolioTotals.risk ? formatNumber(portfolioTotals.risk.tUnitTheo, 2) : '—'}</td>
                                        <td className="px-2 py-1 text-right text-slate-200 font-mono tabular-nums">{formatNumber(portfolioTotals.tUnitPrice, 2)}</td>
                                        <td className="px-2 py-1"></td>
                                        <td className="px-2 py-1 text-right text-blue-400 font-mono tabular-nums">{formatNumber(portfolioTotals.tCost, 0)}</td>
                                        <td className="px-2 py-1 text-right text-slate-400 font-mono tabular-nums">{portfolioTotals.risk ? portfolioTotals.risk.tDelta.toFixed(1) : '—'}</td>
                                        <td className="px-2 py-1 text-right text-slate-400 font-mono tabular-nums">{portfolioTotals.risk ? portfolioTotals.risk.tTheta.toFixed(1) : '—'}</td>
                                        <td className="px-2 py-1 text-right text-slate-400 font-mono tabular-nums">{portfolioTotals.risk ? portfolioTotals.risk.tVega.toFixed(1) : '—'}</td>
                                        <td className="px-2 py-1"></td>
                                        <td />
                                    </tr>
                                )}
                            </thead>
                            {groupedTable ? legGroups.map(group => {
                                const groupOn = group.legs.every(l => l.isActive);
                                const color = PORTFOLIO_COLORS[group.id];
                                return (
                                    <tbody key={`pf-${group.id}`} className="divide-y divide-slate-800/20 font-mono text-[12px]">
                                        <tr className="bg-slate-900/70 font-bold text-slate-300 [&>td]:whitespace-nowrap" style={{ borderTop: `2px solid ${color}` }}>
                                            <td className="px-2 py-1 text-center align-middle">
                                                <Checkbox checked={groupOn} onChange={() => toggleGroup(group.id)} title={groupOn ? L(`Turn portfolio ${group.id} off`, `Выключить портфель ${group.id}`) : L(`Turn portfolio ${group.id} on`, `Включить портфель ${group.id}`)} />
                                            </td>
                                            <td colSpan={7} className="px-2 py-1 font-sans uppercase tracking-wider text-[11px] font-black" style={{ color }}>
                                                {L('Portfolio', 'Портфель')} {group.id} <span className="text-slate-500 normal-case font-bold">· {group.legs.length} {L(group.legs.length === 1 ? 'leg' : 'legs', group.legs.length === 1 ? 'нога' : group.legs.length < 5 ? 'ноги' : 'ног')}</span>
                                                <button onClick={() => recordToJournal([group.id])} title={L(`Record portfolio ${group.id} in the Journal as an open trade`, `Записать портфель ${group.id} в журнал как открытую сделку`)} className="ml-2 align-middle text-slate-500 hover:text-amber-500"><BookMarked className="inline h-3.5 w-3.5" /></button>
                                                <button onClick={() => duplicatePortfolio(group.id)} disabled={freePortfolio === null} title={copyTitle(group.id)} className="ml-1.5 align-middle text-slate-500 hover:text-amber-500 disabled:opacity-30 disabled:hover:text-slate-500"><Copy className="inline h-3.5 w-3.5" /></button>
                                            </td>
                                            <td className="px-2 py-1 text-right text-amber-600 font-mono tabular-nums" title={group.totals.risk ? undefined : L('No current price: theoretical value is not available', 'Нет текущей цены: теоретическая стоимость недоступна')}>{group.totals.risk ? formatNumber(group.totals.risk.tUnitTheo, 2) : '—'}</td>
                                        <td className="px-2 py-1 text-right text-slate-200 font-mono tabular-nums">{formatNumber(group.totals.tUnitPrice, 2)}</td>
                                        <td className="px-2 py-1"></td>
                                        <td className="px-2 py-1 text-right text-blue-400 font-mono tabular-nums">{formatNumber(group.totals.tCost, 0)}</td>
                                        <td className="px-2 py-1 text-right text-slate-400 font-mono tabular-nums">{group.totals.risk ? group.totals.risk.tDelta.toFixed(1) : '—'}</td>
                                        <td className="px-2 py-1 text-right text-slate-400 font-mono tabular-nums">{group.totals.risk ? group.totals.risk.tTheta.toFixed(1) : '—'}</td>
                                        <td className="px-2 py-1 text-right text-slate-400 font-mono tabular-nums">{group.totals.risk ? group.totals.risk.tVega.toFixed(1) : '—'}</td>
                                        <td className="px-2 py-1"></td>
                                        <td />
                                        </tr>
                                        {group.legs.map(renderLegRow)}
                                    </tbody>
                                );
                            }) : (
                                <tbody className="divide-y divide-slate-800/20 font-mono text-[12px]">
                                    {legs.map(renderLegRow)}
                                </tbody>
                            )}
                        </table>
                    </div>
                )}
            </div>

            {/* Strategy Slices Table */}
            <div className="bg-slate-950 border border-slate-800 rounded-xl overflow-hidden shrink-0 shadow-lg flex flex-col">
                <div className="bg-slate-900 px-4 py-1.5 border-b border-slate-800 flex justify-between items-center cursor-pointer hover:bg-slate-800/80 transition-colors" onClick={() => setIsSlicesExpanded(!isSlicesExpanded)}>
                     <div className="flex items-center gap-2"><Layers className="w-4 h-4 text-slate-500" /><span className="text-[10px] font-black uppercase text-slate-400 tracking-[0.2em]">{L('Strategy Slices', 'Срезы стратегии')}</span></div>
                     <button
                      onClick={(e) => {
                        e.stopPropagation();
                        // At the current price when there is one; otherwise in the middle of
                        // the window on the chart, so a slice can be set up before any quote.
                        const target = currentSpot ?? Math.round((chartDomain[0] + chartDomain[1]) / 2);
                        setPriceSlices([...priceSlices, target]);
                      }}
                      title={currentSpot === null ? L('Add a slice in the middle of the chart (no current price yet)', 'Добавить срез в середине графика (текущей цены ещё нет)') : L('Add a slice at the current price', 'Добавить срез по текущей цене')}
                      className="text-[9px] text-amber-500 hover:text-amber-400 font-black uppercase tracking-widest px-3 py-1 bg-amber-500/5 border border-amber-500/20 rounded-lg"
                    >{L('+ NEW SLICE', '+ НОВЫЙ СРЕЗ')}</button>
                </div>
                {isSlicesExpanded && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-[12px] border-collapse">
                        <thead className="bg-slate-950 text-slate-500 text-[8px] uppercase font-black">
                            <tr>
                                <th className="px-2 py-1 text-left w-12" title={L('Portfolio an automatic slice belongs to (its strike or break-even); — for a slice set by hand', 'Портфель автоматического среза (его страйк или точка безубыточности); — для среза, заданного вручную')}>Pf</th>
                                <th className="px-2 py-1 text-left w-20">{L('Target', 'Цена')}</th>
                                <th className="px-2 py-1 text-left text-amber-600 w-20">{L('% Off', '% от цены')}</th>
                                <th className="px-2 py-1 text-right">{L('P/L Now', 'P/L сейчас')}</th>
                                <th className="px-2 py-1 text-right">{L('P/L Exp', 'P/L на эксп.')}</th>
                                <th className="px-2 py-1 text-right text-slate-400">Delta</th>
                                <th className="px-2 py-1 text-right text-slate-400">Gamma</th>
                                <th className="px-2 py-1 text-right text-slate-400">Theta</th>
                                <th className="px-2 py-1 text-right text-slate-400">Vega</th>
                                <th className="px-2 py-1 w-8"></th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-800/30">
                            {/* Read-only current-price row (not a slice: not editable, not saved) */}
                            {spotSliceRow && (
                                <tr className="bg-amber-500/[0.06] border-l-2 border-l-amber-500 font-mono tabular-nums text-[12px]" title={L('Current market price — read only', 'Текущая рыночная цена — только чтение')}>
                                    <td className="px-2 py-1" />
                                    <td className="px-2 py-1 text-right text-amber-400 font-bold whitespace-nowrap">
                                        <span className="mr-1.5 text-[8px] font-black uppercase tracking-widest text-amber-600">{L('Spot', 'Цена')}</span>
                                        {spotSliceRow.price.toFixed(2)}
                                    </td>
                                    <td className="px-2 py-1 text-right text-amber-600/70 font-bold">0.00<span className="text-[10px] text-slate-500 font-bold">%</span></td>
                                    <td className={`px-2 py-1 text-right font-black ${spotSliceRow.pnl.totalNow >= 0 ? 'text-emerald-400' : 'text-rose-500'}`}>{spotSliceRow.pnl.totalNow.toFixed(0)}</td>
                                    <td className={`px-2 py-1 text-right font-black ${expPnlAt(spotSliceRow.price) >= 0 ? 'text-emerald-400' : 'text-red-500'}`}>{expPnlAt(spotSliceRow.price).toFixed(0)}</td>
                                    <td className="px-2 py-1 text-right text-slate-400">{spotSliceRow.greeks.delta.toFixed(2)}</td>
                                    <td className="px-2 py-1 text-right text-slate-400">{spotSliceRow.greeks.gamma.toFixed(3)}</td>
                                    <td className="px-2 py-1 text-right text-slate-400">{spotSliceRow.greeks.theta.toFixed(1)}</td>
                                    <td className="px-2 py-1 text-right text-slate-400">{spotSliceRow.greeks.vega.toFixed(1)}</td>
                                    <td className="px-2 py-1 text-center text-[8px] font-black uppercase tracking-widest text-amber-700/70 select-none">{L('Now', 'Сейчас')}</td>
                                </tr>
                            )}
                            {!spotSliceRow && (
                                <tr
                                  className="bg-slate-900/60 border-l-2 border-l-slate-700"
                                  title={L('No current price for this symbol and source yet: nothing is shown at a previous price.', 'Для этого тикера и источника ещё нет текущей цены: по прежней цене ничего не показывается.')}
                                >
                                    <td className="px-2 py-1" />
                                    <td className="px-2 py-1 text-right text-[9px] font-black uppercase tracking-widest text-slate-500 whitespace-nowrap">{L('No data', 'Нет данных')}</td>
                                    {Array.from({ length: 7 }, (_, i) => (
                                      <td key={i} className="px-2 py-1 text-right text-slate-600 font-mono tabular-nums">—</td>
                                    ))}
                                    <td className="px-2 py-1" />
                                </tr>
                            )}
                            {priceSlices.map((slice, idx) => {
                                const effectiveDaysPassed = calcDaysPassed(scenarioDTE);
                                const greeks = getGreeksForPrice(slice, effectiveDaysPassed, scenarioIV);
                                const pnl = getPnLForPrice(slice, effectiveDaysPassed, scenarioIV);
                                const offset = currentSpot === null ? null : ((slice - currentSpot) / currentSpot) * 100;

                                return (
                                    <tr key={idx} className="hover:bg-slate-900/50 transition-colors font-mono tabular-nums group text-[12px]">
                                        <td className="px-2 py-1 whitespace-nowrap text-[11px] font-black" title={sliceOwners[sliceKey(slice)] ? L('Automatic slice: strike or break-even of this portfolio', 'Автоматический срез: страйк или точка безубыточности портфеля') : L('Slice set by hand', 'Срез задан вручную')}>
                                            {sliceOwners[sliceKey(slice)]
                                              ? sliceOwners[sliceKey(slice)].map((id, i) => <span key={id} style={{ color: PORTFOLIO_COLORS[id] }}>{i ? ', ' : ''}P{id}</span>)
                                              : <span className="text-slate-600">—</span>}
                                        </td>
                                        <td className="px-2 py-1">
                                            <NumberInput
                                                value={slice}
                                                decimals={2}
                                                onValueChange={(v) => handleSliceUpdate(idx, v)}
                                                className="bg-transparent border-b border-slate-700/50 w-full outline-none text-slate-200 font-bold focus:border-amber-500 transition-colors text-[12px] text-right no-spinners font-mono tabular-nums"
                                            />
                                        </td>
                                        <td className="px-2 py-1">
                                            <div className="flex items-center justify-end gap-1">
                                                {offset === null ? (
                                                    <span
                                                      className="text-[10px] font-bold text-slate-600"
                                                      title={L('Percentage targets need a current price — press Refresh', 'Для процентов нужна текущая цена — нажмите обновление')}
                                                    >—</span>
                                                ) : (
                                                    <NumberInput
                                                        value={offset}
                                                        decimals={2}
                                                        onValueChange={(v) => handleSliceOffsetUpdate(idx, v)}
                                                        className={`bg-transparent border-b border-slate-700/50 w-12 outline-none font-bold focus:border-amber-500 transition-colors text-[12px] text-right no-spinners font-mono tabular-nums ${offset > 0 ? 'text-emerald-500' : offset < 0 ? 'text-rose-500' : 'text-slate-500'}`}
                                                    />
                                                )}
                                                <span className="text-[10px] text-slate-500 font-bold">%</span>
                                            </div>
                                        </td>
                                        <td className={`px-2 py-1 text-right font-black ${pnl.totalNow >= 0 ? 'text-emerald-400' : 'text-rose-500'}`}>{pnl.totalNow.toFixed(0)}</td>
                                        <td className={`px-2 py-1 text-right font-black ${expPnlAt(slice) >= 0 ? 'text-emerald-500' : 'text-red-500'}`}>{expPnlAt(slice).toFixed(0)}</td>
                                        <td className="px-2 py-1 text-right text-slate-400">{greeks.delta.toFixed(2)}</td>
                                        <td className="px-2 py-1 text-right text-slate-400">{greeks.gamma.toFixed(3)}</td>
                                        <td className="px-2 py-1 text-right text-slate-400">{greeks.theta.toFixed(1)}</td>
                                        <td className="px-2 py-1 text-right text-slate-400">{greeks.vega.toFixed(1)}</td>
                                        <td className="px-2 py-1 text-center"><button onClick={() => setPriceSlices(priceSlices.filter((_, i) => i !== idx))} className="text-slate-800 hover:text-rose-500 opacity-0 group-hover:opacity-100 transition-opacity"><Trash2 className="w-3.5 h-3.5" /></button></td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                  </div>
                )}
            </div>
        </div>
      </main>

      <footer className="border-t border-slate-900 bg-slate-950 px-6 py-2 flex justify-between text-[10px] text-slate-600 font-black uppercase tracking-widest shrink-0">
        <div className="flex gap-10 items-center">
            <span className="text-slate-700 opacity-50">REL: {APP_VERSION}</span>
            <span className="flex items-center gap-2 font-black text-[9px]"><div className={`w-1.5 h-1.5 rounded-full ${syncError ? 'bg-red-500 shadow-lg shadow-red-500/50' : 'bg-emerald-500 shadow-lg shadow-emerald-500/50'}`} /> {syncError ? L('SYNC DISRUPTION', 'СБОЙ СИНХРОНИЗАЦИИ') : L('REALTIME LINK STABLE', 'СОЕДИНЕНИЕ В НОРМЕ')}</span>
            <span className="text-amber-600/40 text-[9px] tracking-tighter">{L('Source', 'Источник')}: {realChainData?.source || L('Public Hub', 'Публичный')}</span>
        </div>
        <div className="flex gap-12 font-mono text-[12px] tabular-nums">
            <span className="flex items-center gap-2" title={currentGreeks ? undefined : L('No current price: position Greeks are not available', 'Нет текущей цены: греки позиции недоступны')}><span className="text-slate-700 text-[8px] uppercase font-black tracking-tighter font-sans">Delta</span> <span className={currentGreeks ? (currentGreeks.delta >= 0 ? 'text-emerald-500' : 'text-rose-500') : 'text-slate-600'}>{currentGreeks ? currentGreeks.delta.toFixed(2) : '—'}</span></span>
            <span className="flex items-center gap-2" title={currentGreeks ? undefined : L('No current price: position Greeks are not available', 'Нет текущей цены: греки позиции недоступны')}><span className="text-slate-700 text-[8px] uppercase font-black tracking-tighter font-sans">Theta</span> <span className={currentGreeks ? (currentGreeks.theta >= 0 ? 'text-emerald-500' : 'text-rose-500') : 'text-slate-600'}>{currentGreeks ? currentGreeks.theta.toFixed(2) : '—'}</span></span>
        </div>
      </footer>
    </div>
  );
};

const App: React.FC = () => { return <ErrorBoundary><AppContent /></ErrorBoundary>; };
export default App;
