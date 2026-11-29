import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { BookMarked, CheckCircle2, FileSpreadsheet, FileText, Pencil, Plus, RefreshCcw, RotateCcw, Save, Trash2, X } from 'lucide-react';
import Select from '../ui/Select';
import NumberInput from '../NumberInput';
import { OptionType } from '../../types';
import { toolMarketRouter as marketRouter } from '../../services/marketRouter';
import { daysToExpiration, expirationToDate } from '../../domain/dates';
import { closingPrice, describeLegs, formatJournalDate, journalStats, journalTables, legsPnl, openCost, parseJournalDate, realizedPnl, type JournalLeg, type JournalTrade } from '../../domain/journal';
import { buildCsv, buildXlsx } from '../../domain/xlsx';
import { PORTFOLIO_COLORS, portfolioOf } from '../../domain/portfolioGroups';
import { JOURNAL_EVENT, JOURNAL_KEY, loadTrades, saveTrades } from './journalStore';
import { loadJournal } from './storage';
import ToolShell from './ToolShell';
import { Chip, INPUT, LABEL, Panel, Stat, fmt, signed } from './toolUi';
import { usePersistentState } from '../usePersistentState';
import { L } from '../../i18n';

type Quote = { bid?: number; ask?: number; last?: number };
/** Marks by trade id: one closing price per leg (null where none is known). */
type Marks = Record<string, Array<number | null>>;

const money = (v: number | null | undefined) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v >= 0 ? '+' : '−'}${Math.abs(v).toFixed(0)}`);
const pnlTone = (v: number | null | undefined) => (v === null || v === undefined ? 'text-slate-500' : v > 0 ? 'text-emerald-400' : v < 0 ? 'text-rose-400' : 'text-slate-300');
const dateOf = (iso?: string) => formatJournalDate(iso) || '—';

/**
 * A date field in DD.MM.YYYY. While it has focus the text is the user's own —
 * never rewritten, so the cursor stays where they type; a complete real date
 * is applied as it is typed, and the field is tidied up when it loses focus.
 */
const DateField: React.FC<{ label: string; value?: string; onChange: (iso: string) => void }> = ({ label, value, onChange }) => {
  const [text, setText] = useState(formatJournalDate(value));
  const focused = React.useRef(false);
  useEffect(() => { if (!focused.current) setText(formatJournalDate(value)); }, [value]);
  const parsed = parseJournalDate(text, value);
  return (
    <label className="flex items-center gap-1 text-[9px] text-slate-500" title={L('Date in DD.MM.YYYY', 'Дата в формате ДД.ММ.ГГГГ')}>
      {label}
      <input
        value={text}
        onFocus={() => { focused.current = true; }}
        onChange={e => { setText(e.target.value); const iso = parseJournalDate(e.target.value, value); if (iso) onChange(iso); }}
        onBlur={() => { focused.current = false; setText(formatJournalDate(value)); }}
        onKeyDown={e => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        placeholder={L('DD.MM.YYYY', 'ДД.ММ.ГГГГ')}
        className={`${INPUT} w-24 text-center ${parsed || !text ? '' : '!border-rose-500'}`}
      />
    </label>
  );
};

const download = (name: string, data: BlobPart, type: string) => {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
};

async function fetchMarks(trades: JournalTrade[]): Promise<Marks> {
  const quotes = new Map<string, Quote | null>();
  const spots = new Map<string, number | null>();
  for (const trade of trades) {
    if (!spots.has(trade.symbol)) {
      const quote = await marketRouter.getUnderlying(trade.symbol).catch(() => null);
      spots.set(trade.symbol, quote?.spot ?? null);
    }
    const spot = spots.get(trade.symbol) ?? undefined;
    for (const exp of new Set(trade.legs.filter(l => l.type !== OptionType.STOCK).map(l => l.expiration))) {
      const key = `${trade.symbol}|${exp}`;
      if ([...quotes.keys()].some(k => k.startsWith(`${key}|`))) continue;
      const chain = daysToExpiration(exp) >= 0 ? await marketRouter.getOptionChain(trade.symbol, exp, spot ?? undefined).catch(() => null) : null;
      for (const c of chain?.calls ?? []) quotes.set(`${key}|CALL|${c.strike}`, c);
      for (const c of chain?.puts ?? []) quotes.set(`${key}|PUT|${c.strike}`, c);
      quotes.set(`${key}|loaded`, null);
    }
  }
  const marks: Marks = {};
  for (const trade of trades) {
    marks[trade.id] = trade.legs.map(leg => {
      const spot = spots.get(trade.symbol) ?? null;
      if (leg.type === OptionType.STOCK) return spot;
      // Past its expiration a leg is worth its intrinsic value.
      const expiry = expirationToDate(leg.expiration);
      if (expiry && expiry.getTime() < Date.now() - 86_400_000 && spot !== null) {
        return Math.max(0, leg.type === OptionType.CALL ? spot - leg.strike : leg.strike - spot);
      }
      return closingPrice(leg.side, quotes.get(`${trade.symbol}|${leg.expiration}|${leg.type}|${leg.strike}`));
    });
  }
  return marks;
}


const SIDE_OPTIONS = [{ value: 'BUY', label: 'BUY' }, { value: 'SELL', label: 'SELL' }] as const;
const TYPE_OPTIONS = [{ value: OptionType.CALL, label: 'CALL' }, { value: OptionType.PUT, label: 'PUT' }, { value: OptionType.STOCK, label: 'STOCK' }];
const CELL_INPUT = 'bg-slate-900 border border-slate-700 rounded px-1 py-0.5 font-bold text-slate-200 outline-none focus:border-amber-500 no-spinners font-mono tabular-nums';

/**
 * One trade, edited like Portfolio Composition: side, quantity, expiration,
 * strike, type and entry per leg, plus mark, P/L and exit for the journal.
 * Open trades close from here; closed ones are corrected here.
 */
const TradeCard: React.FC<{
  trade: JournalTrade;
  marks: Array<number | null>;
  exits?: Array<number | null>;
  expirations: string[];
  onChange: (patch: Partial<JournalTrade>) => void;
  onExits?: (next: Array<number | null>) => void;
  onClose?: (prices: Array<number | null>) => void;
  onDelete?: () => void;
  confirmingDelete?: boolean;
  /** Editing a closed trade: save (and leave edit mode) or cancel. */
  onSave?: () => void;
  onCancel?: () => void;
}> = ({ trade, marks, exits, expirations, onChange, onExits, onClose, onDelete, confirmingDelete, onSave, onCancel }) => {
  const isOpen = trade.status === 'open';
  const draft = isOpen ? (exits ?? trade.legs.map((_, i) => marks[i] ?? null)) : trade.legs.map(l => l.exit ?? null);
  const setLeg = (i: number, patch: Partial<JournalLeg>) => onChange({ legs: trade.legs.map((l, j) => (j === i ? { ...l, ...patch } : l)) });
  const setExit = (i: number, value: number) => {
    if (isOpen) onExits?.(draft.map((d, j) => (j === i ? value : d)));
    else setLeg(i, { exit: value });
  };
  const removeLeg = (i: number) => {
    onChange({ legs: trade.legs.filter((_, j) => j !== i) });
    if (isOpen && exits) onExits?.(exits.filter((_, j) => j !== i));
  };
  const addLeg = () => {
    const last = trade.legs[trade.legs.length - 1];
    const leg: JournalLeg = last ? { ...last, exit: undefined } : { type: OptionType.CALL, side: 'BUY', quantity: 1, strike: trade.spotAtOpen ? Math.round(trade.spotAtOpen) : 100, expiration: expirations[0] ?? '', entry: 0 };
    onChange({ legs: [...trade.legs, leg] });
    if (isOpen && exits) onExits?.([...exits, null]);
  };
  const pnlNow = isOpen ? legsPnl(trade.legs, marks) : realizedPnl(trade);
  const cost = openCost(trade.legs);
  const color = PORTFOLIO_COLORS[portfolioOf({ portfolio: trade.portfolio })];
  const expOptions = (current: string) => (expirations.includes(current) || !current ? expirations : [current, ...expirations]).map(e => ({ value: e, label: e }));

  return (
    <Panel
      title={
        <div className="flex items-center gap-2 normal-case tracking-normal">
          <span className="rounded px-1.5 text-[9px] font-black text-slate-950" style={{ background: color }}>P{trade.portfolio}</span>
          <input value={trade.name} onChange={e => onChange({ name: e.target.value })} title={L('Trade name — trades with the same name are grouped in the statistics', 'Название сделки — сделки с одинаковым названием группируются в статистике')} className="w-56 rounded border border-transparent bg-transparent px-1 text-[11px] font-black text-slate-100 outline-none hover:border-slate-700 focus:border-amber-500" />
          <span className="text-[9px] font-bold text-slate-500">{trade.symbol} · {describeLegs(trade.legs)}{trade.spotAtOpen ? L(` · spot at open ${trade.spotAtOpen.toFixed(2)}`, ` · цена при открытии ${trade.spotAtOpen.toFixed(2)}`) : ''}</span>
        </div>
      }
      right={
        <div className="flex items-center gap-3">
          <span className={`font-mono text-[12px] font-black ${pnlTone(pnlNow)}`} title={isOpen ? L('Unrealized P/L at closing prices (longs at the bid, shorts at the ask), before commission', 'Нереализованный P/L по ценам закрытия (покупки по bid, продажи по ask), без комиссии') : L('Realized P/L after commission', 'Реализованный P/L с учётом комиссии')}>{money(pnlNow)}</span>
          {onSave && <button onClick={onSave} title={L('Save the changes and leave edit mode', 'Сохранить изменения и выйти из редактирования')} className="rounded-md border border-emerald-500/40 bg-emerald-500/10 p-1 text-emerald-400 hover:bg-emerald-500/20 active:scale-95"><Save className="h-3.5 w-3.5" /></button>}
          {onCancel && <button onClick={onCancel} title={L('Discard the changes', 'Отменить изменения')} className="rounded-md border border-slate-700 p-1 text-slate-400 hover:text-rose-400 active:scale-95"><X className="h-3.5 w-3.5" /></button>}
        </div>
      }
    >
      <div className="overflow-x-auto">
        <table className="table-auto text-right font-mono text-[11px] tabular-nums [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
          <thead className={LABEL}>
            <tr><th className="px-1 py-1 text-left">{L('Side', 'Сторона')}</th><th className="px-1">{L('Qty', 'Кол-во')}</th><th className="px-1 text-left">{L('Exp', 'Эксп.')}</th><th className="px-1">{L('Strike', 'Страйк')}</th><th className="px-1 text-left">{L('Type', 'Тип')}</th><th className="px-1">{L('Entry', 'Вход')}</th>{isOpen && <th className="px-1">{L('Mark', 'Оценка')}</th>}<th className="px-1">{L('Exit', 'Выход')}</th><th className="px-1">P/L</th><th /></tr>
          </thead>
          <tbody>
            {trade.legs.map((leg, i) => {
              const legPnl = legsPnl([leg], [draft[i]]);
              return (
                <tr key={i} className="border-b border-slate-800/40">
                  <td className="px-1 py-0.5"><Select size="compact" value={leg.side} onChange={side => setLeg(i, { side })} options={SIDE_OPTIONS} className={`min-w-[60px] ${leg.side === 'BUY' ? '!text-emerald-500' : '!text-rose-500'}`} /></td>
                  <td className="px-1"><NumberInput value={leg.quantity} integer min={1} onValueChange={v => setLeg(i, { quantity: v })} className={`${CELL_INPUT} w-12 text-center`} /></td>
                  <td className="px-1 text-left">{leg.type === OptionType.STOCK ? <span className="text-[9px] italic text-slate-600">—</span> : <Select size="compact" value={leg.expiration} onChange={expiration => setLeg(i, { expiration })} options={expOptions(leg.expiration)} minMenuWidth={110} className="min-w-[96px]" placeholder="—" />}</td>
                  <td className="px-1">{leg.type === OptionType.STOCK ? <span className="text-slate-600">—</span> : <NumberInput value={leg.strike} decimals={3} min={0} onValueChange={v => setLeg(i, { strike: v })} className={`${CELL_INPUT} w-[72px] text-center`} />}</td>
                  <td className="px-1 text-left"><Select size="compact" value={leg.type} onChange={type => setLeg(i, { type })} options={TYPE_OPTIONS} className={`min-w-[66px] ${leg.type === OptionType.CALL ? '!text-emerald-400' : leg.type === OptionType.PUT ? '!text-rose-400' : '!text-blue-400'}`} /></td>
                  <td className="px-1"><NumberInput value={leg.entry} decimals={2} min={0} onValueChange={v => setLeg(i, { entry: v })} className={`${CELL_INPUT} w-[72px] text-right`} /></td>
                  {isOpen && <td className="px-1 text-slate-400">{fmt(marks[i], 2)}</td>}
                  <td className="px-1"><NumberInput value={draft[i]} decimals={2} min={0} onValueChange={v => setExit(i, v)} className={`${CELL_INPUT} w-[72px] text-right`} title={isOpen ? L('Exit price for Close (prefilled with the mark)', 'Цена выхода для закрытия (заполнена текущей оценкой)') : L('Exit price', 'Цена выхода')} /></td>
                  <td className={`px-1 ${pnlTone(legPnl)}`}>{money(legPnl)}</td>
                  <td className="px-1"><button onClick={() => removeLeg(i)} title={L('Remove this leg', 'Удалить ногу')} className="text-slate-700 hover:text-rose-500"><Trash2 className="h-3.5 w-3.5" /></button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <button onClick={addLeg} className="flex items-center gap-1 rounded-md border border-slate-700 px-2 py-0.5 text-[9px] font-black uppercase text-slate-400 hover:text-amber-500"><Plus className="h-3 w-3" /> {L('Leg', 'Нога')}</button>
        <span className="text-[9px] text-slate-500">{cost >= 0 ? L('Debit', 'Дебет') : L('Credit', 'Кредит')} {fmt(Math.abs(cost), 0)}</span>
        <DateField label={L('Opened', 'Открыта')} value={trade.openedAt} onChange={openedAt => onChange({ openedAt })} />
        {!isOpen && <DateField label={L('Closed', 'Закрыта')} value={trade.closedAt} onChange={closedAt => onChange({ closedAt })} />}
        <label className="flex items-center gap-1 text-[9px] text-slate-500">{L('Commission', 'Комиссия')}
          <NumberInput value={trade.commission} decimals={2} min={0} onValueChange={v => onChange({ commission: v })} className={`${INPUT} w-20`} />
        </label>
        <input value={trade.notes} onChange={e => onChange({ notes: e.target.value })} placeholder={L('Notes: why you entered, the plan, what happened', 'Заметки: почему вошли, план, что произошло')} title={L('Free notes for this trade', 'Свободные заметки по сделке')} className={`${INPUT} min-w-[220px] flex-1 font-sans`} />
        {isOpen && onClose && (
          <button onClick={() => onClose(draft)} disabled={draft.some(d => d === null)} title={L('Close the trade at the Exit prices and save it to the closed trades', 'Закрыть сделку по ценам выхода и сохранить в закрытые')} className="flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1 text-[9px] font-black uppercase text-slate-950 disabled:opacity-40">
            <CheckCircle2 className="h-3.5 w-3.5" /> {L('Close & Save', 'Закрыть и сохранить')}
          </button>
        )}
        {onDelete && (
          <button onClick={onDelete} className="flex items-center gap-1 rounded-lg border border-rose-500/30 px-2 py-1 text-[9px] font-black uppercase text-rose-400">
            <Trash2 className="h-3.5 w-3.5" /> {confirmingDelete ? L('Sure?', 'Точно?') : L('Delete', 'Удалить')}
          </button>
        )}
      </div>
    </Panel>
  );
};

const StrategyJournal: React.FC = () => {
  const [trades, setTrades] = useState<JournalTrade[]>(loadTrades);
  const [marks, setMarks] = useState<Marks>({});
  const [marking, setMarking] = useState(false);
  const [exits, setExits] = useState<Record<string, Array<number | null>>>({});
  const [view, setView] = usePersistentState<'open' | 'closed' | 'stats'>('journal_view', 'open');
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [showLegacy, setShowLegacy] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  /** The closed trade being edited: changes stay here until saved. */
  const [draftTrade, setDraftTrade] = useState<JournalTrade | null>(null);
  const startEdit = (trade: JournalTrade) => { setEditing(trade.id); setDraftTrade(structuredClone(trade)); };
  const stopEdit = () => { setEditing(null); setDraftTrade(null); };
  // Expiration lists for the leg editors, per ticker in the journal.
  const [expirationsBySymbol, setExpirationsBySymbol] = useState<Record<string, string[]>>({});
  useEffect(() => {
    for (const symbol of new Set(trades.map(t => t.symbol))) {
      if (expirationsBySymbol[symbol]) continue;
      void marketRouter.getExpirations(symbol).then(list => setExpirationsBySymbol(prev => ({ ...prev, [symbol]: list?.formatted ?? [] }))).catch(() => undefined);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [trades.map(t => t.symbol).join('|')]);
  const legacy = useMemo(loadJournal, []);

  // The main window records trades into the same store: follow it, in this window and others.
  useEffect(() => {
    const reload = () => setTrades(loadTrades());
    const onStorage = (event: StorageEvent) => { if (event.key === JOURNAL_KEY) reload(); };
    window.addEventListener(JOURNAL_EVENT, reload);
    window.addEventListener('storage', onStorage);
    return () => { window.removeEventListener(JOURNAL_EVENT, reload); window.removeEventListener('storage', onStorage); };
  }, []);

  const commit = (next: JournalTrade[]) => { setTrades(next); saveTrades(next); };
  const update = (id: string, patch: Partial<JournalTrade>) => commit(trades.map(t => (t.id === id ? { ...t, ...patch } : t)));

  const open = trades.filter(t => t.status === 'open');
  const closed = trades.filter(t => t.status === 'closed');
  const stats = useMemo(() => journalStats(trades), [trades]);

  const refreshMarks = useCallback(async () => {
    const list = loadTrades().filter(t => t.status === 'open');
    if (!list.length) return;
    setMarking(true);
    try { setMarks(await fetchMarks(list)); } finally { setMarking(false); }
  }, []);
  useEffect(() => { void refreshMarks(); }, [refreshMarks, open.length]);

  const closeTrade = (trade: JournalTrade, prices: Array<number | null>) => {
    if (prices.some(p => p === null || p === undefined || !Number.isFinite(p))) return;
    update(trade.id, { status: 'closed', closedAt: new Date().toISOString(), legs: trade.legs.map((l, i) => ({ ...l, exit: prices[i] as number })) });
  };

  const stamp = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  const exportXlsx = () => {
    const t = journalTables(trades);
    download(`journal-${stamp()}.xlsx`, buildXlsx([
      { name: L('Trades', 'Сделки'), rows: t.trades, widths: [24, 8, 9, 8, 11, 11, 9, 40, 16, 11, 12, 11, 40] },
      { name: L('Legs', 'Ноги'), rows: t.legs, widths: [24, 8, 9, 8, 11, 6, 6, 7, 9, 12, 9, 9, 10] },
      { name: L('Statistics', 'Статистика'), rows: t.stats, widths: [22, 12, 12, 12] },
    ]), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  };
  const exportCsv = () => download(`journal-${stamp()}.csv`, buildCsv(journalTables(trades).trades), 'text/csv;charset=utf-8');

  const unrealizedTotal = open.reduce((s, t) => s + (legsPnl(t.legs, marks[t.id] ?? []) ?? 0), 0);

  return (
    <ToolShell
      title={L('Trade Journal', 'Журнал сделок')}
      subtitle={L('Portfolios recorded as trades, closed with P/L and statistics', 'Портфели, записанные как сделки, закрытия с P/L и статистика')}
      onRefresh={() => void refreshMarks()}
      loading={marking}
      actions={
        <div className="flex items-center gap-1">
          <button onClick={exportXlsx} disabled={!trades.length} title={L('Export the journal to Excel: sheets Trades, Legs and Statistics', 'Экспорт журнала в Excel: листы «Сделки», «Ноги» и «Статистика»')} className="flex items-center gap-1 rounded-lg border border-emerald-500/30 px-2 py-1.5 text-[9px] font-black uppercase text-emerald-400 hover:bg-emerald-500/10 active:scale-95 disabled:opacity-40"><FileSpreadsheet className="h-3.5 w-3.5" /> Excel</button>
          <button onClick={exportCsv} disabled={!trades.length} title={L('Export the trades to CSV (semicolon-separated, UTF-8)', 'Экспорт сделок в CSV (разделитель «;», UTF-8)')} className="flex items-center gap-1 rounded-lg border border-slate-700 px-2 py-1.5 text-[9px] font-black uppercase text-slate-300 hover:bg-slate-800 active:scale-95 disabled:opacity-40"><FileText className="h-3.5 w-3.5" /> CSV</button>
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap gap-2">
        <Stat label={L('Open', 'Открытые')} value={stats.open} note={L(`unrealized ${money(unrealizedTotal)}`, `нереализованный ${money(unrealizedTotal)}`)} tone="amber" />
        <Stat label={L('Closed', 'Закрытые')} value={stats.closed} note={L(`${stats.wins} win · ${stats.losses} loss`, `${stats.wins} в плюс · ${stats.losses} в минус`)} />
        <Stat label={L('Win rate', 'Доля прибыльных')} value={fmt(stats.winRate, 0, '%')} />
        <Stat label={L('Realized P/L', 'Реализованный P/L')} value={money(stats.total)} tone={stats.total > 0 ? 'green' : stats.total < 0 ? 'red' : 'default'} />
        <Stat label={L('Avg win / loss', 'Средн. прибыль / убыток')} value={`${money(stats.avgWin)} / ${money(stats.avgLoss)}`} />
        <Stat label={L('Profit factor', 'Профит-фактор')} value={fmt(stats.profitFactor, 2)} title={L('Gross profit / gross loss', 'Валовая прибыль / валовой убыток')} />
        <Stat label={L('Avg days held', 'Средн. дней в сделке')} value={fmt(stats.avgDays, 1)} />
      </div>

      <div className="mb-3 flex items-center gap-1">
        <Chip on={view === 'open'} onClick={() => setView('open')}>{L('Open', 'Открытые')} ({open.length})</Chip>
        <Chip on={view === 'closed'} onClick={() => setView('closed')}>{L('Closed', 'Закрытые')} ({closed.length})</Chip>
        <Chip on={view === 'stats'} onClick={() => setView('stats')}>{L('By strategy', 'По стратегиям')}</Chip>
        <span className="ml-3 text-[9px] text-slate-600">{L('Record a portfolio with the', 'Запишите портфель кнопкой')} <BookMarked className="inline h-3 w-3" /> {L('button in Portfolio Composition.', 'в «Составе портфеля».')}</span>
      </div>

      {view === 'open' && (
        <div className="flex flex-col gap-3">
          {!open.length && <div className="rounded-xl border border-dashed border-slate-800 p-6 text-center text-[10px] text-slate-500">{L('No open trades.', 'Открытых сделок нет.')}</div>}
          {open.map(trade => (
            <TradeCard
              key={trade.id}
              trade={trade}
              marks={marks[trade.id] ?? []}
              exits={exits[trade.id]}
              expirations={expirationsBySymbol[trade.symbol] ?? []}
              onChange={patch => update(trade.id, patch)}
              onExits={next => setExits(prev => ({ ...prev, [trade.id]: next }))}
              onClose={prices => closeTrade(trade, prices)}
              onDelete={() => (confirmDelete === trade.id ? (commit(trades.filter(t => t.id !== trade.id)), setConfirmDelete(null)) : setConfirmDelete(trade.id))}
              confirmingDelete={confirmDelete === trade.id}
            />
          ))}
          {open.length > 0 && (
            <button onClick={() => void refreshMarks()} className="flex items-center gap-1 self-start rounded-lg border border-slate-800 px-2 py-1 text-[9px] font-black uppercase text-slate-500 hover:text-amber-500 active:scale-95">
              <RefreshCcw className={`h-3 w-3 ${marking ? 'animate-spin text-amber-500' : ''}`} /> {marking ? L('Updating marks…', 'Обновляю оценки…') : L('Update marks', 'Обновить оценки')}
            </button>
          )}
        </div>
      )}

      {view === 'closed' && (
        <Panel title={L('Closed trades', 'Закрытые сделки')}>
          {closed.length ? (
            <table className="w-full text-right font-mono text-[11px] tabular-nums">
              <thead className={LABEL}><tr><th className="px-2 py-1 text-left">{L('Trade', 'Сделка')}</th><th className="px-2 text-left">{L('Symbol', 'Тикер')}</th><th className="px-2">{L('Opened', 'Открыта')}</th><th className="px-2">{L('Closed', 'Закрыта')}</th><th className="px-2">{L('Entry', 'Вход')}</th><th className="px-2">{L('Fees', 'Комиссия')}</th><th className="px-2">P/L</th><th className="px-2 text-left">{L('Notes', 'Заметки')}</th><th /></tr></thead>
              <tbody>
                {closed.map(trade => {
                  const pnl = realizedPnl(trade);
                  return (
                    <React.Fragment key={trade.id}>
                    <tr className="border-b border-slate-800/40">
                      <td className="px-2 py-0.5 text-left font-black text-slate-200"><span className="mr-1" style={{ color: PORTFOLIO_COLORS[portfolioOf({ portfolio: trade.portfolio })] }}>P{trade.portfolio}</span>{trade.name}</td>
                      <td className="px-2 text-left text-slate-400">{trade.symbol}</td>
                      <td className="px-2 text-slate-400">{dateOf(trade.openedAt)}</td>
                      <td className="px-2 text-slate-400">{dateOf(trade.closedAt)}</td>
                      <td className="px-2 text-slate-300">{signed(-openCost(trade.legs), 0)}</td>
                      <td className="px-2 text-slate-500">{fmt(trade.commission, 2)}</td>
                      <td className={`px-2 font-black ${pnlTone(pnl)}`}>{money(pnl)}</td>
                      <td className="max-w-[280px] truncate px-2 text-left font-sans text-slate-500" title={trade.notes}>{trade.notes}</td>
                      <td className="px-2 whitespace-nowrap">
                        <button onClick={() => (editing === trade.id ? stopEdit() : startEdit(trade))} title={L('Edit the trade: legs, prices, dates, commission, notes', 'Редактировать сделку: ноги, цены, даты, комиссию, заметки')} className={`mr-2 ${editing === trade.id ? 'text-amber-500' : 'text-slate-500 hover:text-amber-500'}`}><Pencil className="h-3.5 w-3.5" /></button>
                        <button onClick={() => update(trade.id, { status: 'open', closedAt: undefined, legs: trade.legs.map(l => ({ ...l, exit: undefined })) })} title={L('Reopen', 'Открыть заново')} className="mr-2 text-slate-500 hover:text-amber-500"><RotateCcw className="h-3.5 w-3.5" /></button>
                        <button onClick={() => (confirmDelete === trade.id ? (commit(trades.filter(t => t.id !== trade.id)), setConfirmDelete(null)) : setConfirmDelete(trade.id))} title={L('Delete', 'Удалить')} className={confirmDelete === trade.id ? 'text-rose-400' : 'text-slate-600 hover:text-rose-400'}><Trash2 className="h-3.5 w-3.5" /></button>
                      </td>
                    </tr>
                    {editing === trade.id && draftTrade && (
                      <tr><td colSpan={9} className="bg-slate-950/40 p-2">
                        <TradeCard
                          trade={draftTrade}
                          marks={[]}
                          expirations={expirationsBySymbol[trade.symbol] ?? []}
                          onChange={patch => setDraftTrade(d => (d ? { ...d, ...patch } : d))}
                          onSave={() => { update(trade.id, draftTrade); stopEdit(); }}
                          onCancel={stopEdit}
                        />
                      </td></tr>
                    )}
                    </React.Fragment>
                  );
                })}
              </tbody>
            </table>
          ) : <div className="text-[10px] text-slate-500">{L('No closed trades yet.', 'Закрытых сделок пока нет.')}</div>}
        </Panel>
      )}

      {view === 'stats' && (
        <Panel title={L('By strategy (trade name)', 'По стратегиям (названию сделки)')}>
          {stats.byName.length ? (
            <table className="w-full text-right font-mono text-[11px] tabular-nums">
              <thead className={LABEL}><tr><th className="px-2 py-1 text-left">{L('Strategy', 'Стратегия')}</th><th className="px-2">{L('Trades', 'Сделок')}</th><th className="px-2">{L('Win rate', 'Доля прибыльных')}</th><th className="px-2">{L('Total P/L', 'Итого P/L')}</th><th className="px-2">{L('Avg P/L', 'Средн. P/L')}</th></tr></thead>
              <tbody>
                {stats.byName.map(row => (
                  <tr key={row.name} className="border-b border-slate-800/40">
                    <td className="px-2 py-0.5 text-left font-black text-slate-200">{row.name}</td>
                    <td className="px-2 text-slate-400">{row.trades}</td>
                    <td className="px-2 text-slate-300">{fmt(row.winRate, 0, '%')}</td>
                    <td className={`px-2 font-black ${pnlTone(row.total)}`}>{money(row.total)}</td>
                    <td className={`px-2 ${pnlTone(row.total)}`}>{money(row.total / row.trades)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="text-[10px] text-slate-500">{L('Statistics appear once trades are closed. Name trades by strategy (e.g. “Iron condor”) to compare them here.', 'Статистика появится, когда сделки будут закрыты. Называйте сделки по стратегии (например, «Железный кондор»), чтобы сравнивать их здесь.')}</div>}
        </Panel>
      )}

      {legacy.length > 0 && (
        <div className="mt-3">
          <button onClick={() => setShowLegacy(s => !s)} className="text-[9px] font-black uppercase text-slate-600 hover:text-slate-300">{showLegacy ? '▾' : '▸'} Old journal entries ({legacy.length})</button>
          {showLegacy && (
            <table className="mt-2 w-full text-left font-mono text-[10px] text-slate-500">
              <tbody>{legacy.map(e => <tr key={e.id} className="border-b border-slate-800/40"><td className="px-2 py-0.5">{dateOf(e.timestamp)}</td><td className="px-2">{e.strategy}</td><td className="px-2">{e.symbol}</td><td className="px-2">{e.action}</td><td className="px-2 text-right">{e.quantity} @ {e.price}</td><td className="px-2">{e.notes}</td></tr>)}</tbody>
            </table>
          )}
        </div>
      )}
    </ToolShell>
  );
};

export default StrategyJournal;
