import React, { useState, useMemo, useEffect } from 'react';
import { OptionType, PricingModel, OptionChainData, RealOptionContract } from '../types';
import { RefreshCcw, Search, Clock, Activity, ChevronDown, ChevronRight } from 'lucide-react';
import { daysToExpiration, expirationKind, parseBoardExpiration } from '../domain/expirationKinds';
import NumberInput from './NumberInput';
import { MENU_PANEL, MENU_TITLE, menuItem } from './ui/menu';
import { L } from '../i18n';

interface OptionChainProps {
  /** Current market price used to centre the strike window and mark ATM, or
   *  null when no current price is known. Null never borrows a previous price. */
  spot: number | null;
  iv: number;
  rate: number;
  dividend: number;
  onAddLeg: (type: OptionType, strike: number, side: 'BUY' | 'SELL', expiration: string, price: number) => void;
  availableExpirations: string[];
  selectedExpiration: string;
  onExpirationChange: (exp: string) => void;
  pricingModel: PricingModel;
  realChainData: OptionChainData | null;
  isLoading: boolean;
  /**
   * True only while `realChainData` is the chain the current selection (ticker,
   * source, expiration) asked for. When it is false the board on screen belongs
   * to a selection the user has left behind or is still loading, so every add-
   * leg control is disabled and the board says so rather than trading off a
   * mismatched chain.
   */
  chainIsCurrent: boolean;
  visibleStrikes?: number;
  onVisibleStrikesChange?: (value: number) => void;
  /**
   * Ticker and source the board is on. Boards kept for other expiration groups
   * are dropped the moment it changes, so a group never shows another ticker's
   * or another source's prices.
   */
  boardKey?: string;
  /**
   * Open groups, controlled by the workspace. When given, opening a group does
   * NOT move the selected expiration: the workspace loads that group's board
   * (`extraBoards`) and every open group trades and refreshes on its own.
   * Without it (standalone board) the board keeps the groups itself and opening
   * one selects it.
   */
  expandedExpirations?: string[];
  onExpandedChange?: (expanded: string[]) => void;
  /** Boards of the open groups other than the selected one, current for this ticker and source. */
  extraBoards?: Record<string, { chain: OptionChainData; at: number }>;
  /** Reload one non-selected group's board. */
  onReloadGroup?: (exp: string) => void;
  /**
   * Per-group load time and reload button in the group headers. Off in the
   * main window, where all open groups are refreshed together by the central
   * update and share its time; on for the standalone board.
   */
  groupControls?: boolean;
}

/** Short board source for the header line ("CBOE · …" → "CBOE"); the full text stays in the tooltip. */
const shortSource = (source: string) => source.split(' · ')[0];

/** Hover hint on a Bid / Ask cell: what a click adds to the strategy. */
const legTitle = (verb: 'Sell' | 'Buy', kind: 'Call' | 'Put', strike: number, price: number | undefined, field: 'bid' | 'ask') => {
  const strikeText = strike % 1 === 0 ? String(strike) : strike.toFixed(1);
  if (!price) return L(`${verb} ${kind} ${strikeText} — no ${field}`, `${verb === 'Sell' ? 'Продать' : 'Купить'} ${kind} ${strikeText} — нет ${field}`);
  return `${verb.toUpperCase()} ${kind} ${strikeText} @ ${price.toFixed(2)} (${field})`;
};

/**
 * The strikes a group shows: `count` strikes centred on the current price (the
 * Strikes filter in the header applies to every group alike), or all of them.
 * Without a current price the window starts at the lowest strike.
 */
function visibleStrikesOf(chain: OptionChainData, spot: number | null, count: number): number[] {
  const sorted = [...new Set([...chain.calls, ...chain.puts].map(c => c.strike))].sort((a, b) => a - b);
  if (count === -1 || sorted.length <= count) return sorted;
  let closest = 0;
  if (spot !== null) {
    let best = Infinity;
    sorted.forEach((strike, i) => {
      const diff = Math.abs(strike - spot);
      if (diff < best) { best = diff; closest = i; }
    });
  }
  let start = Math.max(0, closest - Math.floor(count / 2));
  if (start + count > sorted.length) start = sorted.length - count;
  return sorted.slice(start, start + count);
}

const contractAt = (list: RealOptionContract[], strike: number) => list.find(c => Math.abs(c.strike - strike) < 0.001) || null;

interface StrikeRowProps {
  strike: number;
  call: RealOptionContract | null;
  put: RealOptionContract | null;
  spot: number | null;
  expiration: string;
  /** Add-leg controls work only while this group's board is the current selection's. */
  chainIsCurrent: boolean;
  onAddLeg: OptionChainProps['onAddLeg'];
}

/** One strike of a group: IV · Bid · Ask | Strike | Bid · Ask · IV, ITM sides shaded. */
const StrikeRow: React.FC<StrikeRowProps> = ({ strike, call, put, spot, expiration, chainIsCurrent, onAddLeg }) => {
  const isATM = spot !== null && Math.abs(strike - spot) < (spot * 0.005);
  const callITM = spot !== null && strike < spot;
  const putITM = spot !== null && strike > spot;
  const callBg = callITM ? 'bg-indigo-500/[0.09]' : '';
  const putBg = putITM ? 'bg-indigo-500/[0.09]' : '';
  return (
    <tr className="border-b border-slate-800/40 hover:bg-slate-800/40 transition-colors">
      <td className={`px-1 py-0.5 text-center text-[12px] text-slate-500 font-mono ${callBg}`}>
        {call?.iv ? call.iv.toFixed(1) : '-'}
      </td>
      <td className={`relative px-1 py-0.5 text-right group/cell ${callBg}`}>
        <button
          onClick={() => call && onAddLeg(OptionType.CALL, strike, 'SELL', expiration, call.bid)}
          disabled={!call || !chainIsCurrent}
          aria-label={legTitle('Sell', 'Call', strike, call?.bid, 'bid')}
          className={`w-full text-right font-mono text-[12px] hover:text-rose-400 disabled:cursor-default ${call?.bid ? 'text-slate-200 font-bold' : 'text-slate-700'}`}
        >
          {call?.bid ? call.bid.toFixed(2) : '—'}
        </button>
        {chainIsCurrent && call?.bid ? <span className="pointer-events-none absolute bottom-full right-1 z-30 hidden group-hover/cell:block rounded bg-slate-950 px-1.5 py-0.5 text-[9px] font-black lowercase leading-none shadow-lg text-rose-500">{L('sell', 'продать')}</span> : null}
      </td>
      <td className={`relative px-1 py-0.5 text-right group/cell ${callBg}`}>
        <button
          onClick={() => call && onAddLeg(OptionType.CALL, strike, 'BUY', expiration, call.ask)}
          disabled={!call || !chainIsCurrent}
          aria-label={legTitle('Buy', 'Call', strike, call?.ask, 'ask')}
          className={`w-full text-right font-mono text-[12px] hover:text-emerald-400 disabled:cursor-default ${call?.ask ? 'text-slate-200 font-bold' : 'text-slate-700'}`}
        >
          {call?.ask ? call.ask.toFixed(2) : '—'}
        </button>
        {chainIsCurrent && call?.ask ? <span className="pointer-events-none absolute bottom-full right-1 z-30 hidden group-hover/cell:block rounded bg-slate-950 px-1.5 py-0.5 text-[9px] font-black lowercase leading-none shadow-lg text-emerald-500">{L('buy', 'купить')}</span> : null}
      </td>
      <td className={`px-1 py-0.5 text-center font-black text-[12px] font-mono border-x border-slate-800/60 ${isATM ? 'text-amber-500 bg-amber-500/10' : 'text-slate-300 bg-slate-900/80'}`}>
        {strike % 1 === 0 ? strike : strike.toFixed(1)}
      </td>
      <td className={`relative px-1 py-0.5 text-right group/cell ${putBg}`}>
        <button
          onClick={() => put && onAddLeg(OptionType.PUT, strike, 'SELL', expiration, put.bid)}
          disabled={!put || !chainIsCurrent}
          aria-label={legTitle('Sell', 'Put', strike, put?.bid, 'bid')}
          className={`w-full text-right font-mono text-[12px] hover:text-rose-400 disabled:cursor-default ${put?.bid ? 'text-slate-200 font-bold' : 'text-slate-700'}`}
        >
          {put?.bid ? put.bid.toFixed(2) : '—'}
        </button>
        {chainIsCurrent && put?.bid ? <span className="pointer-events-none absolute bottom-full right-1 z-30 hidden group-hover/cell:block rounded bg-slate-950 px-1.5 py-0.5 text-[9px] font-black lowercase leading-none shadow-lg text-rose-500">{L('sell', 'продать')}</span> : null}
      </td>
      <td className={`relative px-1 py-0.5 text-right group/cell ${putBg}`}>
        <button
          onClick={() => put && onAddLeg(OptionType.PUT, strike, 'BUY', expiration, put.ask)}
          disabled={!put || !chainIsCurrent}
          aria-label={legTitle('Buy', 'Put', strike, put?.ask, 'ask')}
          className={`w-full text-right font-mono text-[12px] hover:text-emerald-400 disabled:cursor-default ${put?.ask ? 'text-slate-200 font-bold' : 'text-slate-700'}`}
        >
          {put?.ask ? put.ask.toFixed(2) : '—'}
        </button>
        {chainIsCurrent && put?.ask ? <span className="pointer-events-none absolute bottom-full right-1 z-30 hidden group-hover/cell:block rounded bg-slate-950 px-1.5 py-0.5 text-[9px] font-black lowercase leading-none shadow-lg text-emerald-500">{L('buy', 'купить')}</span> : null}
      </td>
      <td className={`px-1 py-0.5 text-center text-[12px] text-slate-500 font-mono ${putBg}`}>
        {put?.iv ? put.iv.toFixed(1) : '-'}
      </td>
    </tr>
  );
};

interface KeptBoard { chain: OptionChainData; at: string }

const OptionChain: React.FC<OptionChainProps> = ({
  spot,
  iv,
  onAddLeg,
  availableExpirations,
  selectedExpiration,
  onExpirationChange,
  realChainData,
  isLoading,
  chainIsCurrent,
  visibleStrikes: controlledVisibleStrikes,
  onVisibleStrikesChange,
  boardKey = '',
  expandedExpirations,
  onExpandedChange,
  extraBoards,
  onReloadGroup,
  groupControls = true
}) => {
  const controlled = Boolean(onExpandedChange);
  const [internalVisibleStrikes, setInternalVisibleStrikes] = useState<number>(12);
  const visibleStrikes = controlledVisibleStrikes ?? internalVisibleStrikes;
  const setVisibleStrikes = onVisibleStrikesChange ?? setInternalVisibleStrikes;
  const [showSettings, setShowSettings] = useState(false);
  const [lastUpdateTime, setLastUpdateTime] = useState('');
  /** Expiration groups the user has opened. The selected one is always open. */
  const [internalExpanded, setInternalExpanded] = useState<Set<string>>(() => new Set(selectedExpiration ? [selectedExpiration] : []));
  const expanded = useMemo(() => (controlled ? new Set(expandedExpirations ?? []) : internalExpanded), [controlled, expandedExpirations, internalExpanded]);
  const setExpanded = (update: (current: Set<string>) => Set<string>) => {
    const next = update(expanded);
    if (next === expanded) return;
    if (controlled) onExpandedChange!([...next]);
    else setInternalExpanded(next);
  };
  /**
   * Last board seen for each other expiration group of THIS ticker and source,
   * shown read-only after the user moved the selection to another group. Legs
   * are struck only from the selected group's current board.
   */
  const [kept, setKept] = useState<Record<string, KeptBoard>>({});

  useEffect(() => {
    if (realChainData) {
      setLastUpdateTime(new Date().toLocaleTimeString('en-GB', { hour12: false }));
    }
  }, [realChainData]);

  // Another ticker or source: nothing kept from the previous one may stay on screen.
  useEffect(() => { setKept({}); }, [boardKey]);

  // The selected expiration opens with the board (the first one on a new ticker).
  useEffect(() => {
    if (!selectedExpiration || expanded.has(selectedExpiration)) return;
    setExpanded(current => new Set(current).add(selectedExpiration));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedExpiration]);

  useEffect(() => {
    if (!realChainData || !chainIsCurrent || !selectedExpiration) return;
    const at = new Date().toLocaleTimeString('en-GB', { hour12: false });
    setKept(current => ({ ...current, [selectedExpiration]: { chain: realChainData, at } }));
  }, [realChainData, chainIsCurrent, selectedExpiration]);

  // Groups that are no longer listed (new ticker, expired) are closed.
  useEffect(() => {
    if (!availableExpirations.length) return;
    setExpanded(current => {
      const next = new Set([...current].filter(exp => availableExpirations.includes(exp) || exp === selectedExpiration));
      return next.size === current.size ? current : next;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [availableExpirations, selectedExpiration]);

  const toggleGroup = (exp: string) => {
    if (expanded.has(exp)) {
      setExpanded(current => { const next = new Set(current); next.delete(exp); return next; });
      return;
    }
    setExpanded(current => new Set(current).add(exp));
    // Standalone board: opening a group selects it (that loads its board).
    // In the workspace the group loads its own board and the selection stays.
    if (!controlled && exp !== selectedExpiration) onExpirationChange(exp);
  };

  const groups = useMemo(() => availableExpirations.map(exp => {
    const date = parseBoardExpiration(exp);
    return { exp, dte: date ? daysToExpiration(date) : null, kind: date ? expirationKind(date) : null };
  }), [availableExpirations]);

  const selectedDte = groups.find(g => g.exp === selectedExpiration)?.dte ?? 0;

  return (
    <div className="bg-slate-900 border border-slate-800 rounded-lg overflow-hidden flex flex-col flex-1 min-h-0 shadow-2xl">
      <div className="bg-slate-800/60 px-3 py-1.5 border-b border-slate-800 space-y-3 shrink-0 z-20">
        <div className="flex justify-between items-center">
          <div className="flex items-center gap-2 relative">
             <span className="text-[10px] font-black text-slate-400 uppercase tracking-widest">{L('Option Board', 'Доска опционов')}</span>

             {/* Strikes per group: applies to every expiration group */}
             <div className="relative">
                <button
                    onClick={() => setShowSettings(!showSettings)}
                    className="flex items-center gap-1.5 px-2 py-0.5 bg-slate-950 border border-slate-700 rounded text-[9px] font-bold text-slate-300 hover:border-amber-500 transition-colors"
                >
                    {visibleStrikes === -1 ? L('ALL STRIKES', 'ВСЕ СТРАЙКИ') : L(`${visibleStrikes} STRIKES`, `${visibleStrikes} СТРАЙК.`)}
                    <ChevronDown className={`w-2 h-2 opacity-50 transition-transform ${showSettings ? 'rotate-180' : ''}`} />
                </button>

                {showSettings && (
                    <>
                    <div className="fixed inset-0 z-30" onClick={() => setShowSettings(false)} />
                    <div className={`${MENU_PANEL} absolute top-full left-0 mt-1 w-36 z-40`}>
                        <div className={MENU_TITLE}>{L('Strikes per group', 'Страйков в группе')}</div>

                        {[12, 24, 48].map(num => (
                            <button
                                key={num}
                                onClick={() => { setVisibleStrikes(num); setShowSettings(false); }}
                                className={menuItem(visibleStrikes === num, 'sm')}
                            >
                                {num} {L('Strikes', 'страйков')}
                            </button>
                        ))}

                        <button
                            onClick={() => { setVisibleStrikes(-1); setShowSettings(false); }}
                            className={menuItem(visibleStrikes === -1, 'sm')}
                        >
                            {L('All Strikes', 'Все страйки')}
                        </button>

                        <div className="mt-1 border-t border-slate-800 px-2 pb-1 pt-2" onClick={(e) => e.stopPropagation()}>
                            <div className={`${MENU_TITLE} px-0 pt-0`}>{L('Manual Qty', 'Своё число')}</div>
                            <NumberInput
                                integer
                                min={1}
                                className="w-full bg-slate-900 border border-slate-700 rounded px-2 py-1 text-[10px] text-white focus:border-amber-500 outline-none transition-colors [color-scheme:dark]"
                                placeholder="#"
                                value={visibleStrikes === -1 ? null : visibleStrikes}
                                onValueChange={setVisibleStrikes}
                                onClear={() => setVisibleStrikes(0)}
                                onKeyDown={(e) => {
                                    if(e.key === 'Enter') setShowSettings(false);
                                }}
                            />
                        </div>
                    </div>
                    </>
                )}
             </div>
          </div>
        </div>
        {(realChainData || spot === null) && (
          <div className="-mt-2 flex items-center justify-between gap-2 whitespace-nowrap leading-none">
            {realChainData ? (
              <div
                className="flex min-w-0 items-center gap-1.5 text-[8px] font-black uppercase tracking-wider text-slate-500"
                title={`${realChainData.source} · ${lastUpdateTime}`}
              >
                <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${/failed/i.test(realChainData.source) ? 'bg-rose-500' : 'bg-emerald-500 animate-pulse'}`} />
                <span className="truncate">{shortSource(realChainData.source)}</span>
                <span className="text-slate-600 font-mono tabular-nums">{lastUpdateTime}</span>
              </div>
            ) : <span />}
            {spot === null && (
              <span
                className="text-[8px] font-black uppercase tracking-widest text-amber-500/80"
                title={L('No current price for this symbol yet: ATM is not marked and nothing here is priced off a previous price. Press Refresh.', 'Для этого тикера ещё нет текущей цены: ATM не отмечен, и ничего не оценивается по прежней цене. Нажмите обновление.')}
              >
                {L('No data', 'Нет данных')}
              </span>
            )}
          </div>
        )}
      </div>

      {/* The board scrolls on its own, with its own scrollbar, inside the window */}
      <div className="option-board-scroll overflow-y-auto overflow-x-hidden flex-1 min-h-0 relative bg-slate-950/40">
        {availableExpirations.length === 0 && !isLoading ? (
            <div className="flex flex-col items-center justify-center h-full p-8 text-center text-slate-600 opacity-40">
                <Search className="w-12 h-12 mb-3" />
                <p className="text-[10px] font-black uppercase tracking-[0.2em]">{L('Enter Ticker to Initialize Data Stream', 'Введите тикер, чтобы загрузить данные')}</p>
            </div>
        ) : (
          <table className="w-full text-[12px] border-collapse table-fixed">
            <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 shadow-md">
              <tr className="text-[9px] text-slate-500 uppercase bg-slate-900/80 border-b border-slate-800/50">
                  <th colSpan={3} className="py-0.5 text-center font-black text-slate-400 tracking-[0.2em]">Calls</th>
                  <th className="py-0.5 bg-slate-950/30 border-x border-slate-800/50"></th>
                  <th colSpan={3} className="py-0.5 text-center font-black text-slate-400 tracking-[0.2em]">Puts</th>
              </tr>
              <tr className="text-[12px] text-slate-500 uppercase">
                <th className="px-1 py-0.5 text-center w-8">IV</th>
                <th className="px-2 py-0.5 text-right">Bid</th>
                <th className="px-2 py-0.5 text-right">Ask</th>
                <th className="px-2 py-0.5 text-center w-14 bg-slate-950/50 border-x border-slate-800/50">{L('Strike', 'Страйк')}</th>
                <th className="px-2 py-0.5 text-right">Bid</th>
                <th className="px-2 py-0.5 text-right">Ask</th>
                <th className="px-1 py-0.5 text-center w-8">IV</th>
              </tr>
            </thead>
            {groups.map(({ exp, dte, kind }) => {
              const open = expanded.has(exp);
              const isSelected = exp === selectedExpiration;
              const keptBoard = controlled ? extraBoards?.[exp] ?? null : kept[exp];
              // Selected group: the live board. Other open groups: in the
              // workspace their own current boards (tradeable); on the standalone
              // board the board last loaded for them (read-only).
              const board = isSelected ? realChainData : keptBoard?.chain ?? null;
              const groupIsCurrent = isSelected ? chainIsCurrent : controlled && Boolean(keptBoard);
              const keptAt = keptBoard ? (typeof keptBoard.at === 'number' ? new Date(keptBoard.at).toLocaleTimeString('en-GB', { hour12: false }) : keptBoard.at) : '';
              const strikes = board ? visibleStrikesOf(board, spot, visibleStrikes) : [];
              return (
                <tbody key={exp}>
                  <tr
                    className={`cursor-pointer select-none border-b border-slate-800 ${isSelected ? 'bg-slate-800/70' : 'bg-slate-800/30 hover:bg-slate-800/50'}`}
                    onClick={() => toggleGroup(exp)}
                  >
                    <td colSpan={7} className="px-2 py-1">
                      <div className="flex items-center justify-between gap-2 whitespace-nowrap">
                        <div className="flex items-center text-[10px] font-black">
                          {open ? <ChevronDown className="mr-1.5 h-3 w-3 shrink-0 text-slate-400" /> : <ChevronRight className="mr-1.5 h-3 w-3 shrink-0 text-slate-500" />}
                          {/* Fixed-width columns so (DTE), 100 and the kind line up across groups */}
                          <span className="inline-block w-[74px] text-amber-500">{exp}</span>
                          <span className="inline-block w-[44px] text-slate-400 font-mono">{dte !== null ? `(${dte})` : ''}</span>
                          <span className="inline-block w-[30px] text-slate-500 font-mono">100</span>
                          {kind && <span className={kind === 'Weeklys' ? 'text-amber-500/90' : kind === 'Quarterlys' ? 'text-amber-400' : 'text-slate-300'}>({kind === 'Weeklys' ? L('Weeklys', 'недельные') : kind === 'Quarterlys' ? L('Quarterlys', 'квартальные') : kind === 'Monthly' ? L('Monthly', 'месячные') : kind})</span>}
                        </div>
                        {open && groupControls && (
                          <div className="flex items-center gap-2 text-[8px] font-black uppercase tracking-wider text-slate-500">
                            {!isSelected && keptBoard && (
                              <span title={controlled ? L(`${keptBoard.chain.source} · loaded ${keptAt}`, `${keptBoard.chain.source} · загружено ${keptAt}`) : L('Prices from the last load of this group. Click ↻ to load it and trade from it.', 'Цены последней загрузки группы. Нажмите ↻, чтобы загрузить её и торговать с неё.')}>
                                {controlled ? keptAt : L(`view only · ${keptAt}`, `только просмотр · ${keptAt}`)}
                              </span>
                            )}
                            {isSelected && isLoading && <span className="text-amber-500">{L('loading…', 'загрузка…')}</span>}
                            {/* Reload. The selected group's button fires a fresh pick for the
                                expiration already selected — a forced reload is a transition
                                like any other pick. Another open group reloads its own board. */}
                            {isSelected || !controlled ? (
                              <button
                                onClick={(event) => { event.stopPropagation(); onExpirationChange(exp); }}
                                className="rounded p-0.5 text-slate-500 hover:bg-slate-700 hover:text-amber-500"
                                title={isSelected ? L('Reload this expiration', 'Перезагрузить экспирацию') : L('Load this expiration and trade from it', 'Загрузить экспирацию и торговать с неё')}
                              >
                                <RefreshCcw className={`h-3 w-3 ${isSelected && isLoading ? 'animate-spin' : ''}`} />
                              </button>
                            ) : (
                              <button
                                onClick={(event) => { event.stopPropagation(); onReloadGroup?.(exp); }}
                                className="rounded p-0.5 text-slate-500 hover:bg-slate-700 hover:text-amber-500"
                                title={L('Reload this expiration', 'Перезагрузить экспирацию')}
                              >
                                <RefreshCcw className="h-3 w-3" />
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </td>
                  </tr>
                  {open && isSelected && !isLoading && realChainData && !chainIsCurrent && (
                    <tr>
                      <td
                        colSpan={7}
                        className="px-2 py-1 text-center text-[9px] font-black uppercase tracking-widest text-amber-500/90"
                        title={L('This board belongs to a different ticker, source or expiration than the one now selected — press Refresh.', 'Эта доска относится к другому тикеру, источнику или экспирации — нажмите обновление.')}
                      >
                        {L('Board is for another selection · press Refresh', 'Доска от другого выбора · нажмите обновление')}
                      </td>
                    </tr>
                  )}
                  {open && !board && (
                    <tr>
                      <td colSpan={7} className="px-2 py-1.5 text-center text-[9px] font-black uppercase tracking-widest text-slate-600">
                        {(isSelected && isLoading) || (controlled && !isSelected) ? L('Syncing contract chain…', 'Загрузка цепочки…') : L('Not loaded', 'Не загружено')}
                      </td>
                    </tr>
                  )}
                  {open && board && strikes.map(strike => (
                    <StrikeRow
                      key={strike}
                      strike={strike}
                      call={contractAt(board.calls, strike)}
                      put={contractAt(board.puts, strike)}
                      spot={spot}
                      expiration={exp}
                      chainIsCurrent={groupIsCurrent}
                      onAddLeg={onAddLeg}
                    />
                  ))}
                </tbody>
              );
            })}
          </table>
        )}
      </div>

      <div className="bg-slate-900 px-2 py-1.5 border-t border-slate-800 flex justify-between items-center gap-3 text-[8px] font-black text-slate-500 uppercase tracking-wider whitespace-nowrap shrink-0">
          <div className="flex gap-3">
              <span className="flex items-center gap-1"><Clock className="w-2.5 h-2.5" /> DTE: {selectedDte}</span>
              <span className="flex items-center gap-1"><Activity className="w-2.5 h-2.5" /> {L('IV Index', 'Индекс IV')}: {iv.toFixed(1)}%</span>
          </div>
          <span className="text-amber-600/60">{L('Delayed: 15min', 'Задержка: 15 мин')}</span>
      </div>
    </div>
  );
};

export default OptionChain;
