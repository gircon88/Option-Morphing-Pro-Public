import React, { useEffect, useMemo, useState } from 'react';
import { Plus, X } from 'lucide-react';
import { CartesianGrid, Legend, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Select from '../ui/Select';
import NumberInput from '../NumberInput';
import { OptionChainData } from '../../types';
import { toolMarketRouter as marketRouter } from '../../services/marketRouter';
import { fetchDailyCloses } from '../../services/history';
import { ivHistory } from '../../services/ivHistory';
import { daysToExpiration } from '../../domain/dates';
import { expirationKind, parseBoardExpiration } from '../../domain/expirationKinds';
import { atmStraddle, expectedMove, historicalVol, ivRank, skewMetrics, smileRows, type SmileRow } from '../../domain/volAnalytics';
import { usePersistentState } from '../usePersistentState';
import ToolShell from './ToolShell';
import { useMarketWorkspace } from './useMarketWorkspace';
import { Chip, Field, INPUT, LABEL, Panel, Stat, fmt, signed, useRememberedExpiration } from './toolUi';
import { VOL_HELP } from './volHelp';
import { L } from '../../i18n';

type Axis = 'strike' | 'delta';
const COMPARE_COLORS = ['#60a5fa', '#a78bfa', '#2dd4bf', '#f472b6', '#facc15', '#94a3b8'];
const MAX_COMPARE = 6;

const kindOf = (exp: string) => { const d = parseBoardExpiration(exp); return d ? expirationKind(d) : 'Weeklys'; };
const expOptions = (list: string[]) => list.map(e => ({ value: e, label: e, hint: `${daysToExpiration(e)}d · ${kindOf(e)}` }));

/** Call-equivalent delta for the x axis: OTM calls 0…0.5, OTM puts 0.5…1 (1 + put Δ). */
const xDelta = (row: SmileRow, spot: number) =>
  row.strike >= spot ? row.callDelta : row.putDelta !== null ? 1 + row.putDelta : null;
const deltaTick = (x: number) => (x > 0.5 ? `${Math.round((1 - x) * 100)}ΔP` : `${Math.round(x * 100)}ΔC`);

const VolatilityLab: React.FC = () => {
  const workspace = useMarketWorkspace();
  useRememberedExpiration('volatility', workspace);
  const spot = workspace.quote?.spot ?? null;
  const [settings, setSettings] = usePersistentState('volatility', {
    rate: 4.5,
    axis: 'strike' as Axis,
    show: { otm: true, calls: false, puts: false, hv: true },
    /** Expirations compared with the main one, per ticker. */
    compare: {} as Record<string, string[]>,
  });
  const { rate, axis, show } = settings;
  const set = (patch: Partial<typeof settings>) => setSettings(s => ({ ...s, ...patch }));
  const symbolKey = workspace.symbol.toUpperCase();
  const compareList = (settings.compare[symbolKey] ?? []).filter(e => workspace.expirations.length === 0 || workspace.expirations.includes(e));
  const setCompare = (list: string[]) => setSettings(s => ({ ...s, compare: { ...s.compare, [symbolKey]: list } }));
  const [toAdd, setToAdd] = useState('');
  const [chains, setChains] = useState<Record<string, OptionChainData | null>>({});
  const [closes, setCloses] = useState<number[]>([]);

  useEffect(() => { let live = true; void fetchDailyCloses(workspace.symbol).then(c => { if (live) setCloses(c); }); return () => { live = false; }; }, [workspace.symbol]);
  useEffect(() => { setChains({}); }, [workspace.symbol]);
  useEffect(() => {
    if (spot === null) return;
    let live = true;
    for (const exp of compareList) {
      if (exp in chains) continue;
      void marketRouter.getOptionChain(workspace.symbol, exp, spot).then(c => { if (live) setChains(prev => ({ ...prev, [exp]: c })); }).catch(() => undefined);
    }
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compareList.join('|'), workspace.symbol, spot]);

  const r = rate / 100;
  const dte = workspace.expiration ? daysToExpiration(workspace.expiration) : 0;
  const rows = useMemo(() => (workspace.chain && spot !== null ? smileRows(workspace.chain, spot, dte, r) : []), [workspace.chain, spot, dte, r]);
  const series = useMemo(() => compareList.map((exp, i) => {
    const chain = chains[exp];
    const smile = chain && spot !== null ? smileRows(chain, spot, daysToExpiration(exp), r) : [];
    return { exp, color: COMPARE_COLORS[i % COMPARE_COLORS.length], rows: smile, metrics: spot !== null && smile.length ? skewMetrics(smile, spot) : null, loading: !(exp in chains) };
  }), [compareList.join('|'), chains, spot, r]); // eslint-disable-line react-hooks/exhaustive-deps

  const metrics = useMemo(() => (spot !== null ? skewMetrics(rows, spot) : null), [rows, spot]);
  const straddle = spot !== null ? atmStraddle(rows, spot) : null;
  const move = spot !== null && metrics?.atm ? expectedMove(spot, metrics.atm, dte) : null;
  const hv20 = historicalVol(closes, 20);
  const hv60 = historicalVol(closes, 60);
  const hv252 = historicalVol(closes, 250);
  const iv30 = workspace.quote?.iv ?? null;
  const history = ivHistory(workspace.symbol);
  const rank = iv30 ? ivRank(history.map(h => h.iv), iv30) : null;

  // Strikes within ±25 % of the spot keep the chart on the part of the smile that trades.
  const inRange = (row: SmileRow) => spot === null || Math.abs(row.strike / spot - 1) <= 0.25;
  const toPoints = (list: SmileRow[], pick: (row: SmileRow) => number | null) => (spot === null ? [] : list.filter(inRange)
    .map(row => ({ x: axis === 'strike' ? row.strike : xDelta(row, spot), y: pick(row) }))
    .filter(p => p.x !== null && Number.isFinite(p.x) && p.y !== null)
    .sort((a, b) => (a.x as number) - (b.x as number)));

  const tone = (v: number | null | undefined) => (v === null || v === undefined ? 'muted' : v < 0 ? 'red' : 'green');
  const ivVsHv = metrics?.atm && hv20 ? metrics.atm / hv20 : null;
  const addable = workspace.expirations.filter(e => e !== workspace.expiration && !compareList.includes(e));

  return (
    <ToolShell title={L('Volatility Lab', 'Лаборатория волатильности')} subtitle={L('Smile, skew and IV versus realised volatility', 'Улыбка, перекос и IV против реализованной волатильности')} symbol={workspace.symbol} onSymbolCommit={workspace.setSymbol} onRefresh={() => { setChains({}); workspace.refresh(); }} loading={workspace.loading}>
      {workspace.error && <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[10px] text-rose-400">{workspace.error}</div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label={L('Expiration', 'Экспирация')} className="w-44"><Select value={workspace.expiration} onChange={v => void workspace.changeExpiration(v)} options={expOptions(workspace.expirations)} placeholder="—" hintPlacement="right" /></Field>
        <Field label={L('Rate %', 'Ставка %')} className="w-20"><NumberInput value={rate} min={0} max={20} decimals={2} onValueChange={v => set({ rate: v })} className={INPUT} /></Field>
        <div className="flex flex-col gap-1">
          <span className={LABEL}>{L('X axis', 'Ось X')}</span>
          <div className="flex gap-1">
            <Chip on={axis === 'strike'} onClick={() => set({ axis: 'strike' })}>{L('Strike', 'Страйк')}</Chip>
            <Chip on={axis === 'delta'} onClick={() => set({ axis: 'delta' })}>Delta</Chip>
          </div>
        </div>
        <div className="flex flex-col gap-1">
          <span className={LABEL}>{L('Curves', 'Кривые')}</span>
          <div className="flex gap-1">
            <Chip on={show.otm} onClick={() => set({ show: { ...show, otm: !show.otm } })} color="#f59e0b">{L('OTM smile', 'Улыбка OTM')}</Chip>
            <Chip on={show.calls} onClick={() => set({ show: { ...show, calls: !show.calls } })} color="#10b981">Calls</Chip>
            <Chip on={show.puts} onClick={() => set({ show: { ...show, puts: !show.puts } })} color="#fb7185">Puts</Chip>
            <Chip on={show.hv} onClick={() => set({ show: { ...show, hv: !show.hv } })} color="#94a3b8">HV20</Chip>
          </div>
        </div>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        <Stat label="ATM IV" value={fmt(metrics?.atm, 1, '%')} note={`${dte} DTE · ${workspace.expiration || '—'}`} tone="amber" title={VOL_HELP.atm} />
        <Stat label={L('Expected move', 'Ожидаемый ход')} value={move !== null ? `±${fmt(move, 2)}` : '—'} note={move !== null && spot ? L(`±${fmt((move / spot) * 100, 1, '%')} · 1σ to exp`, `±${fmt((move / spot) * 100, 1, '%')} · 1σ до эксп.`) : undefined} title={VOL_HELP.move} />
        <Stat label={L('ATM straddle', 'ATM стрэддл')} value={fmt(straddle?.price, 2)} note={straddle && spot ? L(`strike ${straddle.strike} · ${fmt((straddle.price / spot) * 100, 1, '%')}`, `страйк ${straddle.strike} · ${fmt((straddle.price / spot) * 100, 1, '%')}`) : undefined} title={VOL_HELP.straddle} />
        <Stat label="25Δ risk reversal" value={signed(metrics?.rr25, 2)} tone={tone(metrics?.rr25)} note={metrics?.put25 ? `P ${fmt(metrics.put25, 1)} · C ${fmt(metrics.call25, 1)}` : undefined} title={VOL_HELP.rr25} />
        <Stat label="25Δ butterfly" value={signed(metrics?.bf25, 2)} note={L('wings vs ATM', 'крылья к ATM')} title={VOL_HELP.bf25} />
        <Stat label="10Δ risk reversal" value={signed(metrics?.rr10, 2)} tone={tone(metrics?.rr10)} title={VOL_HELP.rr10} />
        <Stat label={L('HV 20 / 60 / 1y', 'HV 20 / 60 / 1г')} value={`${fmt(hv20, 1)} / ${fmt(hv60, 1)} / ${fmt(hv252, 1)}`} note={L('close-to-close, %', 'по закрытиям, %')} title={VOL_HELP.hv} />
        <Stat label="IV / HV20" value={fmt(ivVsHv, 2)} tone={ivVsHv === null ? 'muted' : ivVsHv > 1.2 ? 'red' : ivVsHv < 0.9 ? 'green' : 'default'} note={ivVsHv === null ? undefined : ivVsHv > 1.2 ? L('options rich: sell premium', 'опционы дорогие: продавать премию') : ivVsHv < 0.9 ? L('options cheap: buy premium', 'опционы дешёвые: покупать премию') : L('fair', 'норма')} title={VOL_HELP.ivhv} />
        <Stat label="IV30" value={fmt(iv30, 1, '%')} note={rank ? L(`rank ${fmt(rank.rank, 0)} · pctl ${fmt(rank.percentile, 0)} · ${history.length} d`, `ранг ${fmt(rank.rank, 0)} · перц. ${fmt(rank.percentile, 0)} · ${history.length} дн.`) : L(`history: ${history.length} d`, `история: ${history.length} дн.`)} title={VOL_HELP.iv30} />
      </div>

      <div className="grid gap-3 xl:grid-cols-[1fr_300px]">
        <Panel title={`${L('Smile', 'Улыбка')} · ${workspace.expiration || '—'}`} right={<span className="text-[8px] text-slate-600">{workspace.chain?.source ?? ''}</span>}>
          <div className="h-[380px]">
            {rows.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="1 4" />
                  <XAxis dataKey="x" type="number" domain={['dataMin', 'dataMax']} stroke="#64748b" fontSize={11} reversed={axis === 'delta'} tickFormatter={v => (axis === 'delta' ? deltaTick(v) : String(Math.round(v)))} allowDuplicatedCategory={false} />
                  <YAxis stroke="#64748b" fontSize={11} unit="%" domain={['auto', 'auto']} width={48} />
                  <Tooltip
                    contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8, fontSize: 12 }}
                    labelFormatter={v => (axis === 'delta' ? deltaTick(Number(v)) : L(`Strike ${v}`, `Страйк ${v}`))}
                    formatter={(value: number, name: string) => [`${Number(value).toFixed(2)}%`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  {show.otm && <Line data={toPoints(rows, r => r.otmIv)} dataKey="y" name={`OTM ${workspace.expiration}`} stroke="#f59e0b" strokeWidth={2.2} dot={false} isAnimationActive={false} />}
                  {show.calls && <Line data={toPoints(rows, r => r.callIv)} dataKey="y" name="Calls" stroke="#10b981" strokeWidth={1.4} dot={false} isAnimationActive={false} />}
                  {show.puts && <Line data={toPoints(rows, r => r.putIv)} dataKey="y" name="Puts" stroke="#fb7185" strokeWidth={1.4} dot={false} isAnimationActive={false} />}
                  {series.map(s => <Line key={s.exp} data={toPoints(s.rows, r => r.otmIv)} dataKey="y" name={`OTM ${s.exp}`} stroke={s.color} strokeWidth={1.6} strokeDasharray="6 3" dot={false} isAnimationActive={false} />)}
                  {show.hv && hv20 !== null && <ReferenceLine y={hv20} stroke="#94a3b8" strokeDasharray="4 4" label={{ value: `HV20 ${hv20.toFixed(1)}%`, fill: '#94a3b8', fontSize: 10, position: 'insideTopLeft' }} />}
                  {axis === 'strike' && spot !== null && <ReferenceLine x={spot} stroke="#f59e0b" strokeDasharray="3 3" label={{ value: spot.toFixed(2), fill: '#f59e0b', fontSize: 10, position: 'top' }} />}
                  {axis === 'delta' && <ReferenceLine x={0.5} stroke="#f59e0b" strokeDasharray="3 3" />}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="flex h-full items-center justify-center text-[10px] text-slate-500">{workspace.loading ? L('Loading…', 'Загрузка…') : spot === null ? L('No current price yet.', 'Текущей цены ещё нет.') : L('No IV on this board.', 'На этой доске нет IV.')}</div>
            )}
          </div>
        </Panel>

        <Panel title={<span className="cursor-help" title={VOL_HELP.compare}>{L('Compare expirations', 'Сравнение экспираций')}</span>}>
          <div className="mb-2 flex gap-1">
            <div className="flex-1"><Select value={toAdd} onChange={setToAdd} options={[{ value: '', label: L('Add expiration…', 'Добавить экспирацию…') }, ...expOptions(addable)]} size="compact" hintPlacement="right" disabled={compareList.length >= MAX_COMPARE} /></div>
            <button
              onClick={() => { if (toAdd) { setCompare([...compareList, toAdd]); setToAdd(''); } }}
              disabled={!toAdd || compareList.length >= MAX_COMPARE}
              title={compareList.length >= MAX_COMPARE ? L(`At most ${MAX_COMPARE}`, `Не больше ${MAX_COMPARE}`) : L('Add to the chart', 'Добавить на график')}
              className="rounded-md border border-amber-500/50 px-2 text-amber-500 hover:bg-amber-500/10 disabled:opacity-30"
            >
              <Plus className="h-3.5 w-3.5" />
            </button>
          </div>
          <table className="w-full text-right font-mono text-[11px] tabular-nums">
            <thead className={LABEL}><tr><th className="py-1 text-left">{L('Expiration', 'Экспирация')}</th><th>ATM</th><th>RR25</th><th>BF25</th><th /></tr></thead>
            <tbody>
              <tr className="border-b border-slate-800/40">
                <td className="py-0.5 text-left font-black text-amber-400"><span className="mr-1.5 inline-block h-2 w-2 rounded-full bg-amber-500" />{workspace.expiration || '—'}</td>
                <td className="text-slate-200">{fmt(metrics?.atm, 1)}</td>
                <td className={metrics?.rr25 !== null && metrics?.rr25 !== undefined && metrics.rr25 < 0 ? 'text-rose-400' : 'text-emerald-400'}>{signed(metrics?.rr25, 1)}</td>
                <td className="text-slate-400">{signed(metrics?.bf25, 1)}</td>
                <td />
              </tr>
              {series.map(s => (
                <tr key={s.exp} className="border-b border-slate-800/40">
                  <td className="py-0.5 text-left font-black" style={{ color: s.color }}><span className="mr-1.5 inline-block h-2 w-2 rounded-full" style={{ background: s.color }} />{s.exp} <span className="font-normal text-slate-600">{daysToExpiration(s.exp)}d</span></td>
                  <td className="text-slate-200">{s.loading ? '…' : fmt(s.metrics?.atm, 1)}</td>
                  <td className={s.metrics?.rr25 !== null && s.metrics?.rr25 !== undefined && s.metrics.rr25 < 0 ? 'text-rose-400' : 'text-emerald-400'}>{signed(s.metrics?.rr25, 1)}</td>
                  <td className="text-slate-400">{signed(s.metrics?.bf25, 1)}</td>
                  <td><button onClick={() => setCompare(compareList.filter(e => e !== s.exp))} title={L('Remove', 'Удалить')} className="text-slate-600 hover:text-rose-400"><X className="h-3.5 w-3.5" /></button></td>
                </tr>
              ))}
            </tbody>
          </table>
          {!series.length && <div className="mt-2 text-[9px] text-slate-600">{L('Add expirations to draw their smiles on the chart.', 'Добавьте экспирации, чтобы нарисовать их улыбки на графике.')}</div>}
        </Panel>
      </div>
    </ToolShell>
  );
};

export default VolatilityLab;
