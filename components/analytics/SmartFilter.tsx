import React, { useMemo, useRef, useState } from 'react';
import { ArrowDown, ArrowUp, ExternalLink, Play, Square } from 'lucide-react';
import NumberInput from '../NumberInput';
import { toolMarketRouter as marketRouter } from '../../services/marketRouter';
import { fetchDailyCloses } from '../../services/history';
import { ivHistory } from '../../services/ivHistory';
import { daysToExpiration } from '../../domain/dates';
import { pickStrategyExpirations } from '../../domain/strategyCatalog';
import { atmStraddle, expectedMove, historicalVol, ivRank, skewMetrics, smileRows } from '../../domain/volAnalytics';
import { liquidityRows, liquiditySummary } from '../../domain/liquidity';
import { scanSignal, strategyIdeas, type ScanSignal, type StrategyIdea } from '../../domain/scanner';
import { usePersistentState } from '../usePersistentState';
import ToolShell from './ToolShell';
import { Chip, Field, INPUT, LABEL, Panel, fmt, signed } from './toolUi';
import { SCANNER_HELP } from './volHelp';
import { openInWorkspace } from './workspaceLink';
import { L } from '../../i18n';

interface ScanRow {
  symbol: string;
  price: number | null;
  iv30: number | null;
  expiration: string | null;
  dte: number | null;
  atmIv: number | null;
  hv20: number | null;
  ivHv: number | null;
  rank: number | null;
  historyDays: number;
  movePct: number | null;
  straddlePct: number | null;
  rr25: number | null;
  spreadPct: number | null;
  oi: number;
  signal: ScanSignal;
  ideas: StrategyIdea[];
  error?: string;
}

type SortKey = 'symbol' | 'price' | 'atmIv' | 'ivHv' | 'rank' | 'movePct' | 'rr25' | 'spreadPct' | 'oi';

const PRESETS: Record<string, string> = {
  'Index ETFs': 'SPY, QQQ, IWM, DIA, XLF, XLE, XLK, TLT, GLD, SLV',
  'Mega caps': 'AAPL, MSFT, NVDA, AMZN, GOOGL, META, TSLA, AVGO, AMD, NFLX',
  'High IV': 'TSLA, COIN, MSTR, PLTR, SMCI, RIVN, MARA, SNOW, SHOP, UBER',
};

async function scanTicker(symbol: string): Promise<ScanRow> {
  const empty: ScanRow = { symbol, price: null, iv30: null, expiration: null, dte: null, atmIv: null, hv20: null, ivHv: null, rank: null, historyDays: 0, movePct: null, straddlePct: null, rr25: null, spreadPct: null, oi: 0, signal: 'neutral', ideas: [] };
  const quote = await marketRouter.getUnderlying(symbol).catch(() => null);
  if (!quote?.spot) return { ...empty, error: L('no quote', 'нет котировки') };
  const spot = quote.spot;
  const [closes, exps] = await Promise.all([fetchDailyCloses(symbol), marketRouter.getExpirations(symbol).catch(() => null)]);
  const hv20 = historicalVol(closes, 20);
  const history = ivHistory(symbol);
  const iv30 = quote.iv ?? null;
  const rank = iv30 ? ivRank(history.map(h => h.iv), iv30)?.rank ?? null : null;
  const expiration = exps ? pickStrategyExpirations(exps.formatted, 'single').near : null;
  let atmIv: number | null = null; let rr25: number | null = null; let movePct: number | null = null;
  let straddlePct: number | null = null; let spreadPct: number | null = null; let oi = 0; let dte: number | null = null;
  if (expiration) {
    const chain = await marketRouter.getOptionChain(symbol, expiration, spot).catch(() => null);
    if (chain) {
      dte = daysToExpiration(expiration);
      const smile = smileRows(chain, spot, dte, 0.045);
      const m = skewMetrics(smile, spot);
      atmIv = m.atm; rr25 = m.rr25;
      movePct = atmIv ? (expectedMove(spot, atmIv, dte) / spot) * 100 : null;
      const st = atmStraddle(smile, spot);
      straddlePct = st ? (st.price / spot) * 100 : null;
      const liq = liquiditySummary(liquidityRows(chain), spot);
      spreadPct = liq.atmSpreadPct; oi = liq.callOi + liq.putOi;
    }
  }
  const iv = atmIv ?? iv30;
  const ivHv = iv && hv20 ? iv / hv20 : null;
  const signal = scanSignal({ ivHv, rank });
  return { symbol, price: spot, iv30, expiration, dte, atmIv, hv20, ivHv, rank, historyDays: history.length, movePct, straddlePct, rr25, spreadPct, oi, signal, ideas: strategyIdeas(signal, rr25) };
}

const SIGNAL_STYLE: Record<ScanSignal, string> = {
  sell: 'border-rose-500/40 bg-rose-500/10 text-rose-300',
  buy: 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300',
  neutral: 'border-slate-700 bg-slate-900 text-slate-400',
};
const SIGNAL_LABEL: Record<ScanSignal, string> = { sell: L('Sell premium', 'Продавать премию'), buy: L('Buy premium', 'Покупать премию'), neutral: L('Neutral', 'Нейтрально') };
const PRESET_LABEL: Record<string, string> = { 'Index ETFs': L('Index ETFs', 'Индексные ETF'), 'Mega caps': L('Mega caps', 'Мегакапы'), 'High IV': L('High IV', 'Высокая IV') };
/** Strategy names of the ideas, by catalog number (the saved scan keeps the English ones). */
const IDEA_RU: Record<number, string> = { 8: 'Покупка стрэддла', 9: 'Бычий колл-спред', 10: 'Бычий пут-спред', 11: 'Медвежий колл-спред', 13: 'Колл-календарь', 15: 'Бабочка', 23: 'Покупка стрэнгла', 24: 'Продажа стрэнгла', 29: 'Кондор' };

const SmartFilter: React.FC = () => {
  const [symbolsText, setSymbolsText] = usePersistentState('smartfilter_symbols', PRESETS['Index ETFs']);
  const [filters, setFilters] = usePersistentState('scanner_filters', { minPrice: 10, maxSpread: 15, minOi: 1000, signals: [] as ScanSignal[] });
  const [sort, setSort] = usePersistentState<{ key: SortKey; desc: boolean }>('scanner_sort', { key: 'ivHv', desc: true });
  const [saved, setSaved] = usePersistentState<{ at: number; rows: ScanRow[] }>('scanner_results', { at: 0, rows: [] });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState('');
  const stop = useRef(false);

  const symbols = useMemo(() => [...new Set(symbolsText.split(/[\s,;]+/).map(s => s.trim().toUpperCase()).filter(Boolean))].slice(0, 60), [symbolsText]);

  const run = async () => {
    if (running || !symbols.length) return;
    setRunning(true);
    stop.current = false;
    const rows: ScanRow[] = [];
    let cursor = 0;
    const worker = async () => {
      while (cursor < symbols.length && !stop.current) {
        const symbol = symbols[cursor++];
        setProgress(`${rows.length + 1}/${symbols.length} · ${symbol}`);
        rows.push(await scanTicker(symbol).catch(() => ({ symbol, error: 'failed' } as ScanRow)));
        setSaved({ at: Date.now(), rows: [...rows] });
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    setProgress('');
    setRunning(false);
  };

  const rows = useMemo(() => {
    const list = saved.rows.filter(r => !r.error || true).filter(r =>
      (r.price === null || r.price >= filters.minPrice) &&
      (r.spreadPct === null || r.spreadPct <= filters.maxSpread) &&
      (r.oi >= filters.minOi || r.error) &&
      (!filters.signals.length || filters.signals.includes(r.signal)));
    const value = (r: ScanRow) => (sort.key === 'symbol' ? r.symbol : (r[sort.key] as number | null) ?? (sort.desc ? -Infinity : Infinity));
    return [...list].sort((a, b) => {
      const va = value(a); const vb = value(b);
      const cmp = typeof va === 'string' ? va.localeCompare(vb as string) : (va as number) - (vb as number);
      return sort.desc ? -cmp : cmp;
    });
  }, [saved.rows, filters, sort]);

  const header = (key: SortKey, label: string, help?: string) => (
    <th className="cursor-pointer select-none px-2 py-1 hover:text-slate-200" onClick={() => setSort(s => ({ key, desc: s.key === key ? !s.desc : true }))} title={help}>
      <span className="inline-flex items-center gap-0.5">{label}{sort.key === key && (sort.desc ? <ArrowDown className="h-3 w-3" /> : <ArrowUp className="h-3 w-3" />)}</span>
    </th>
  );
  const toggleSignal = (s: ScanSignal) => setFilters(f => ({ ...f, signals: f.signals.includes(s) ? f.signals.filter(x => x !== s) : [...f.signals, s] }));

  return (
    <ToolShell title={L('Options Scanner', 'Сканер опционов')} subtitle={L('IV vs HV, IV rank, expected move, skew and liquidity across tickers', 'IV против HV, IV Rank, ожидаемый ход, перекос и ликвидность по тикерам')} onRefresh={() => void run()} loading={running}>
      <div className="mb-3 grid gap-3 xl:grid-cols-[1fr_auto]">
        <Panel title={L('Tickers', 'Тикеры')} right={<div className="flex gap-1">{Object.entries(PRESETS).map(([name, list]) => <Chip key={name} on={symbolsText === list} onClick={() => setSymbolsText(list)}>{PRESET_LABEL[name] ?? name}</Chip>)}</div>}>
          <textarea value={symbolsText} onChange={e => setSymbolsText(e.target.value.toUpperCase())} rows={2} className={`${INPUT} resize-y font-mono`} placeholder="SPY, QQQ, AAPL …" />
          <div className="mt-2 flex items-center gap-3">
            {!running ? (
              <button onClick={() => void run()} disabled={!symbols.length} className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-4 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-950 hover:bg-amber-400 active:scale-95 disabled:opacity-40"><Play className="h-3.5 w-3.5" /> {L('Scan', 'Сканировать')} {symbols.length}</button>
            ) : (
              <button onClick={() => { stop.current = true; }} className="flex items-center gap-1.5 rounded-lg border border-rose-500/50 px-4 py-1.5 text-[9px] font-black uppercase tracking-widest text-rose-400"><Square className="h-3.5 w-3.5" /> {L('Stop', 'Стоп')}</button>
            )}
            <span className="text-[9px] text-slate-500">{running ? L(`Scanning ${progress}…`, `Сканирование ${progress}…`) : saved.at ? L(`Last scan ${new Date(saved.at).toLocaleString([], { hour12: false })} · ${saved.rows.length} tickers`, `Последний скан ${new Date(saved.at).toLocaleString([], { hour12: false })} · тикеров: ${saved.rows.length}`) : L('Nearest monthly expiration of each ticker; up to 60 tickers, 3 at a time.', 'Ближайшая месячная экспирация каждого тикера; до 60 тикеров, по 3 одновременно.')}</span>
          </div>
        </Panel>
        <Panel title={L('Filters', 'Фильтры')}>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={L('Min price', 'Мин. цена')} className="w-20"><NumberInput value={filters.minPrice} min={0} decimals={0} onValueChange={v => setFilters(f => ({ ...f, minPrice: v }))} className={INPUT} /></Field>
            <Field label={L('Max spread %', 'Макс. спред %')} className="w-24"><NumberInput value={filters.maxSpread} min={1} decimals={0} onValueChange={v => setFilters(f => ({ ...f, maxSpread: v }))} className={INPUT} /></Field>
            <Field label="Min OI" className="w-24"><NumberInput value={filters.minOi} integer min={0} onValueChange={v => setFilters(f => ({ ...f, minOi: v }))} className={INPUT} /></Field>
            <div className="flex flex-col gap-1"><span className={LABEL}>{L('Signal', 'Сигнал')}</span><div className="flex gap-1">
              {(['sell', 'buy', 'neutral'] as ScanSignal[]).map(s => <Chip key={s} on={filters.signals.includes(s)} onClick={() => toggleSignal(s)}>{SIGNAL_LABEL[s]}</Chip>)}
            </div></div>
          </div>
        </Panel>
      </div>

      <Panel title={L(`Results · ${rows.length}`, `Результаты · ${rows.length}`)}>
        <div className="overflow-x-auto">
          <table className="w-full text-right font-mono text-[11px] tabular-nums [&_td]:whitespace-nowrap [&_th]:whitespace-nowrap">
            <thead className={LABEL}>
              <tr>
                <th className="cursor-pointer px-2 py-1 text-left hover:text-slate-200" onClick={() => setSort(s => ({ key: 'symbol', desc: s.key === 'symbol' ? !s.desc : false }))}>{L('Ticker', 'Тикер')}</th>
                {header('price', L('Price', 'Цена'))}
                <th className="px-2">{L('Exp', 'Эксп.')}</th>
                {header('atmIv', 'ATM IV')}
                <th className="px-2">HV20</th>
                {header('ivHv', 'IV/HV', SCANNER_HELP.ivhv)}
                {header('rank', 'IV Rank', SCANNER_HELP.rank)}
                {header('movePct', L('Move ±%', 'Ход ±%'), SCANNER_HELP.move)}
                {header('rr25', '25Δ RR', SCANNER_HELP.rr)}
                {header('spreadPct', L('Spread %', 'Спред %'), SCANNER_HELP.spread)}
                {header('oi', 'OI')}
                <th className="px-2 text-left" title={SCANNER_HELP.signal}>{L('Signal', 'Сигнал')}</th>
                <th className="px-2 text-left">{L('Ideas', 'Идеи')}</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.symbol} className="border-b border-slate-800/40 hover:bg-slate-900/60">
                  <td className="px-2 py-1 text-left font-black text-amber-400">{r.symbol}</td>
                  {r.error ? <td colSpan={12} className="px-2 text-left text-[10px] text-rose-400">{r.error}</td> : <>
                    <td className="px-2 text-slate-200">{fmt(r.price, 2)}</td>
                    <td className="px-2 text-slate-500">{r.expiration ? `${r.expiration} (${r.dte})` : '—'}</td>
                    <td className="px-2 font-black text-slate-100">{fmt(r.atmIv, 1)}</td>
                    <td className="px-2 text-slate-400">{fmt(r.hv20, 1)}</td>
                    <td className={`px-2 font-black ${r.ivHv === null ? 'text-slate-600' : r.ivHv > 1.2 ? 'text-rose-400' : r.ivHv < 0.9 ? 'text-emerald-400' : 'text-slate-300'}`}>{fmt(r.ivHv, 2)}</td>
                    <td className="px-2 text-slate-300" title={L(`${r.historyDays} days of IV30 history`, `${r.historyDays} дн. истории IV30`)}>{r.rank !== null ? fmt(r.rank, 0) : <span className="text-slate-600">{r.historyDays}d</span>}</td>
                    <td className="px-2 text-slate-300">{fmt(r.movePct, 1)}</td>
                    <td className={`px-2 ${r.rr25 !== null && r.rr25 < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{signed(r.rr25, 1)}</td>
                    <td className={`px-2 ${r.spreadPct === null ? 'text-slate-600' : r.spreadPct <= 5 ? 'text-emerald-400' : r.spreadPct <= 10 ? 'text-amber-400' : 'text-rose-400'}`}>{fmt(r.spreadPct, 1)}</td>
                    <td className="px-2 text-slate-400">{r.oi ? r.oi.toLocaleString() : '—'}</td>
                    <td className="px-2 text-left"><span className={`rounded border px-1.5 py-0.5 text-[9px] font-black uppercase ${SIGNAL_STYLE[r.signal]}`}>{SIGNAL_LABEL[r.signal]}</span></td>
                    <td className="px-2 text-left">
                      <div className="flex gap-1">
                        {r.ideas.map(i => (
                          <button key={i.no} onClick={() => openInWorkspace({ symbol: r.symbol, tab: 'strategies', strategy: i.no })} title={L(`Open ${r.symbol} and strategy №${i.no} in the catalog`, `Открыть ${r.symbol} и стратегию №${i.no} в каталоге`)} className="rounded border border-slate-700 px-1.5 py-0.5 font-sans text-[9px] font-bold text-slate-300 hover:border-amber-500 hover:text-amber-400">
                            №{i.no} {L(i.name, IDEA_RU[i.no] ?? i.name)}
                          </button>
                        ))}
                      </div>
                    </td>
                    <td className="px-2"><button onClick={() => openInWorkspace({ symbol: r.symbol, tab: 'risk' })} title={L(`Open ${r.symbol} in the workspace`, `Открыть ${r.symbol} в рабочей области`)} className="text-slate-500 hover:text-amber-500"><ExternalLink className="h-3.5 w-3.5" /></button></td>
                  </>}
                </tr>
              ))}
              {!rows.length && <tr><td colSpan={14} className="p-6 text-center text-[10px] text-slate-500">{saved.rows.length ? L('No ticker passes the filters.', 'Ни один тикер не прошёл фильтры.') : L('Press Scan.', 'Нажмите «Сканировать».')}</td></tr>}
            </tbody>
          </table>
        </div>
        <div className="mt-2 text-[9px] text-slate-600">{L('IV Rank needs the IV30 history the app records once a day; until then the column shows how many days are recorded. Signals are a starting point, not advice — check earnings dates and liquidity.', 'Для IV Rank нужна история IV30, которую приложение записывает раз в день; пока её мало, в колонке показано число записанных дней. Сигналы — отправная точка, а не рекомендация: проверяйте даты отчётов и ликвидность.')}</div>
      </Panel>
    </ToolShell>
  );
};

export default SmartFilter;
