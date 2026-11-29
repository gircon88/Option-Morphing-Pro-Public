import React, { useMemo, useRef } from 'react';
import { Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import Select from '../ui/Select';
import NumberInput from '../NumberInput';
import ToolShell from './ToolShell';
import { useMarketWorkspace } from './useMarketWorkspace';
import { useFitToViewport } from '../useFitToViewport';
import { usePersistentState } from '../usePersistentState';
import { daysToExpiration } from '../../domain/dates';
import { liquidityRows, liquiditySummary, tradeable, type LiquidityRow } from '../../domain/liquidity';
import { Chip, Field, INPUT, LABEL, Panel, Stat, fmt, useRememberedExpiration } from './toolUi';
import { LIQUIDITY_HELP } from './volHelp';
import { L } from '../../i18n';

const num = (v?: number, digits = 2) => (v !== undefined && Number.isFinite(v) && v > 0 ? v.toFixed(digits) : '—');
/** Legend swatch: a filled box for a bar series, a dashed stroke for a reference line. */
const Swatch: React.FC<{ color: string; dashed?: string }> = ({ color, dashed }) => (
  <svg width={dashed ? 18 : 10} height={10} className="shrink-0">
    {dashed
      ? <line x1={0} y1={5} x2={18} y2={5} stroke={color} strokeWidth={2} strokeDasharray={dashed} />
      : <rect width={10} height={10} rx={2} fill={color} />}
  </svg>
);
const LegendItem: React.FC<{ color: string; dashed?: string; children: React.ReactNode }> = ({ color, dashed, children }) => (
  <span className="flex items-center gap-1.5" style={{ color }}><Swatch color={color} dashed={dashed} />{children}</span>
);
const big = (v: number) => (v >= 10000 ? `${(v / 1000).toFixed(0)}k` : v >= 1000 ? `${(v / 1000).toFixed(1)}k` : String(v));

const OrderLadder: React.FC = () => {
  const market = useMarketWorkspace();
  useRememberedExpiration('ladder', market);
  const [prefs, setPrefs] = usePersistentState('ladder', { range: 10, maxSpread: 10, minOi: 100, onlyTradeable: false });
  const set = (patch: Partial<typeof prefs>) => setPrefs(p => ({ ...p, ...patch }));
  const spot = market.quote?.spot ?? null;
  const tableRef = useRef<HTMLDivElement>(null);
  const tableHeight = useFitToViewport(tableRef, 20);

  const all = useMemo(() => (market.chain ? liquidityRows(market.chain) : []), [market.chain]);
  const summary = useMemo(() => (spot !== null && all.length ? liquiditySummary(all, spot) : null), [all, spot]);
  const rows = useMemo(() => all.filter(r => spot === null || Math.abs(r.strike / spot - 1) <= prefs.range / 100), [all, spot, prefs.range]);
  const ok = (r: LiquidityRow, side: 'call' | 'put') =>
    tradeable(side === 'call' ? r.callSpreadPct : r.putSpreadPct, side === 'call' ? r.callOi : r.putOi, prefs.maxSpread, prefs.minOi);
  const shown = prefs.onlyTradeable ? rows.filter(r => ok(r, 'call') || ok(r, 'put')) : rows;
  const maxOi = Math.max(1, ...rows.map(r => Math.max(r.callOi, r.putOi)));
  const maxVol = Math.max(1, ...rows.map(r => Math.max(r.callVolume, r.putVolume)));
  const atm = spot !== null && rows.length ? rows.reduce((b, r) => (Math.abs(r.strike - spot) < Math.abs(b.strike - spot) ? r : b)).strike : null;
  const chartData = rows.map(r => ({ strike: r.strike, calls: r.callOi, puts: -r.putOi }));

  const heat = (value: number, max: number, color: string) => ({ background: `${color}${Math.round(Math.min(1, value / max) * 0.45 * 255).toString(16).padStart(2, '0')}` });
  const spreadCls = (v: number | null) => (v === null ? 'text-slate-600' : v <= prefs.maxSpread ? 'text-emerald-400' : v <= prefs.maxSpread * 2 ? 'text-amber-400' : 'text-rose-400');

  return (
    <ToolShell title={L('Liquidity & Open Interest', 'Ликвидность и открытый интерес')} subtitle={L('Spreads, OI profile, max pain and walls · read-only', 'Спреды, профиль OI, max pain и стены · только просмотр')} symbol={market.symbol} onSymbolCommit={market.setSymbol} onRefresh={market.refresh} loading={market.loading}>
      {market.error && <div className="mb-3 rounded-lg border border-rose-500/30 bg-rose-500/10 p-2 text-[10px] text-rose-400">{market.error}</div>}
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <Field label={L('Expiration', 'Экспирация')} className="w-44"><Select value={market.expiration} onChange={v => void market.changeExpiration(v)} options={market.expirations.map(e => ({ value: e, label: e, hint: `${daysToExpiration(e)}d` }))} placeholder="—" hintPlacement="right" /></Field>
        <div className="flex flex-col gap-1"><span className={LABEL}>{L('Strikes ±', 'Страйки ±')}</span><div className="flex gap-1">{[5, 10, 20, 40].map(v => <Chip key={v} on={prefs.range === v} onClick={() => set({ range: v })}>{v}%</Chip>)}</div></div>
        <Field label={L('Max spread %', 'Макс. спред %')} className="w-24" title={L('Tradeable: spread no wider than this', 'Торгуемый: спред не шире этого')}><NumberInput value={prefs.maxSpread} min={1} max={100} decimals={0} onValueChange={v => set({ maxSpread: v })} className={INPUT} /></Field>
        <Field label="Min OI" className="w-24" title={L('Tradeable: at least this many contracts open', 'Торгуемый: открыто не меньше контрактов')}><NumberInput value={prefs.minOi} integer min={0} onValueChange={v => set({ minOi: v })} className={INPUT} /></Field>
        <div className="flex flex-col gap-1"><span className={LABEL}>{L('Rows', 'Строки')}</span><Chip on={prefs.onlyTradeable} onClick={() => set({ onlyTradeable: !prefs.onlyTradeable })}>{L('Tradeable only', 'Только торгуемые')}</Chip></div>
        <span className="ml-auto text-[9px] text-slate-600">{L('Spot', 'Цена')} {spot !== null ? spot.toFixed(2) : '—'} · {market.chain?.source ?? ''}</span>
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        <Stat label="Put / Call OI" value={fmt(summary?.pcOi, 2)} note={summary ? `${big(summary.putOi)} P · ${big(summary.callOi)} C` : undefined} title={LIQUIDITY_HELP.pcOi} />
        <Stat label={L('Put / Call volume', 'Put / Call объём')} value={fmt(summary?.pcVolume, 2)} note={summary ? `${big(summary.putVolume)} P · ${big(summary.callVolume)} C` : undefined} title={LIQUIDITY_HELP.pcVol} />
        <Stat label="Max pain" value={fmt(summary?.maxPain, 2)} tone="amber" note={summary?.maxPain && spot ? L(`${fmt(((summary.maxPain - spot) / spot) * 100, 1)} % from spot`, `${fmt(((summary.maxPain - spot) / spot) * 100, 1)} % от цены`) : undefined} title={LIQUIDITY_HELP.maxPain} />
        <Stat label="Call wall" value={fmt(summary?.callWall, 2)} tone="green" title={LIQUIDITY_HELP.callWall} />
        <Stat label="Put wall" value={fmt(summary?.putWall, 2)} tone="red" title={LIQUIDITY_HELP.putWall} />
        <Stat label={L('ATM spread', 'Спред ATM')} value={fmt(summary?.atmSpreadPct, 1, '%')} tone={summary?.atmSpreadPct === null || summary?.atmSpreadPct === undefined ? 'muted' : summary.atmSpreadPct <= 5 ? 'green' : summary.atmSpreadPct <= 10 ? 'amber' : 'red'} note={L('median ±5 % of spot', 'медиана ±5 % от цены')} title={LIQUIDITY_HELP.spread} />
      </div>

      <div className="grid gap-3 xl:grid-cols-[1fr_1fr]">
        <Panel title={<span className="cursor-help" title={LIQUIDITY_HELP.oi}>{L('Open interest by strike', 'Открытый интерес по страйкам')}</span>}>
          <div className="h-[300px]">
            {chartData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} stackOffset="sign" margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="1 4" />
                  <XAxis dataKey="strike" stroke="#64748b" fontSize={10} />
                  <YAxis stroke="#64748b" fontSize={10} tickFormatter={v => big(Math.abs(v))} width={44} />
                  <Tooltip contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8, fontSize: 12 }} formatter={(v: number, name: string) => [Math.abs(v).toLocaleString(), name]} labelFormatter={v => L(`Strike ${v}`, `Страйк ${v}`)} />
                  <Legend content={() => (
                    <div className="flex flex-col items-center gap-1 pt-1 text-[11px] font-bold">
                      <div className="flex gap-4">
                        <LegendItem color="#10b981">Call OI</LegendItem>
                        <LegendItem color="#fb7185">Put OI</LegendItem>
                      </div>
                      {(atm !== null || !!summary?.maxPain) && (
                        <div className="flex gap-4">
                          {atm !== null && <LegendItem color="#f59e0b" dashed="3 3">{L('spot', 'цена')} {spot !== null ? spot.toFixed(2) : ''}</LegendItem>}
                          {!!summary?.maxPain && <LegendItem color="#a78bfa" dashed="4 3">max pain {summary.maxPain}</LegendItem>}
                        </div>
                      )}
                    </div>
                  )} />
                  <Bar dataKey="calls" name="Call OI" fill="#10b981" stackId="oi" isAnimationActive={false} />
                  <Bar dataKey="puts" name="Put OI" fill="#fb7185" stackId="oi" isAnimationActive={false} />
                  {atm !== null && <ReferenceLine x={atm} stroke="#f59e0b" strokeDasharray="3 3" />}
                  {summary?.maxPain && <ReferenceLine x={summary.maxPain} stroke="#a78bfa" strokeDasharray="4 3" />}
                </BarChart>
              </ResponsiveContainer>
            ) : <div className="flex h-full items-center justify-center text-[10px] text-slate-500">{market.loading ? L('Loading…', 'Загрузка…') : L('No open interest on this board.', 'На этой доске нет открытого интереса.')}</div>}
          </div>
        </Panel>

        <Panel title={L('Strike ladder', 'Лестница страйков')} right={<span className="text-[8px] text-slate-600">{L('● tradeable · cell shade = OI / volume', '● торгуемый · заливка = OI / объём')}</span>}>
          <div ref={tableRef} style={{ maxHeight: tableHeight }} className="overflow-y-auto custom-scrollbar">
            <table className="w-full text-right font-mono text-[11px] tabular-nums">
              <thead className={`sticky top-0 z-10 bg-slate-950 ${LABEL}`}>
                <tr><th className="px-1 py-1">OI</th><th className="px-1">{L('Vol', 'Объём')}</th><th className="px-1">Bid</th><th className="px-1">Ask</th><th className="px-1">Spr%</th><th className="px-2 text-center text-amber-500">{L('Strike', 'Страйк')}</th><th className="px-1 text-left">Spr%</th><th className="px-1 text-left">Bid</th><th className="px-1 text-left">Ask</th><th className="px-1 text-left">{L('Vol', 'Объём')}</th><th className="px-1 text-left">OI</th></tr>
                <tr className="text-[8px]"><th colSpan={5} className="pb-1 text-emerald-500">CALLS</th><th /><th colSpan={5} className="pb-1 text-left text-rose-500">PUTS</th></tr>
              </thead>
              <tbody>
                {shown.map(r => (
                  <tr key={r.strike} className={`border-b border-slate-900 ${r.strike === atm ? 'bg-amber-500/10' : 'hover:bg-slate-900'}`}>
                    <td className="px-1 py-0.5 text-slate-300" style={heat(r.callOi, maxOi, '#10b981')}>{r.callOi ? r.callOi.toLocaleString() : '—'}</td>
                    <td className="px-1 text-slate-400" style={heat(r.callVolume, maxVol, '#10b981')}>{r.callVolume || '—'}</td>
                    <td className="px-1 text-emerald-400">{num(r.call?.bid)}</td>
                    <td className="px-1 text-emerald-300/80">{num(r.call?.ask)}</td>
                    <td className={`px-1 ${spreadCls(r.callSpreadPct)}`}>{ok(r, 'call') && <span className="mr-0.5 text-emerald-400">●</span>}{fmt(r.callSpreadPct, 1)}</td>
                    <td className={`px-2 text-center font-black ${r.strike === summary?.callWall ? 'text-emerald-400' : r.strike === summary?.putWall ? 'text-rose-400' : r.strike === summary?.maxPain ? 'text-violet-400' : 'text-slate-100'}`} title={[r.strike === summary?.callWall && L('call wall', 'стена коллов'), r.strike === summary?.putWall && L('put wall', 'стена путов'), r.strike === summary?.maxPain && 'max pain'].filter(Boolean).join(' · ') || undefined}>{r.strike}</td>
                    <td className={`px-1 text-left ${spreadCls(r.putSpreadPct)}`}>{fmt(r.putSpreadPct, 1)}{ok(r, 'put') && <span className="ml-0.5 text-emerald-400">●</span>}</td>
                    <td className="px-1 text-left text-rose-400">{num(r.put?.bid)}</td>
                    <td className="px-1 text-left text-rose-300/80">{num(r.put?.ask)}</td>
                    <td className="px-1 text-left text-slate-400" style={heat(r.putVolume, maxVol, '#fb7185')}>{r.putVolume || '—'}</td>
                    <td className="px-1 text-left text-slate-300" style={heat(r.putOi, maxOi, '#fb7185')}>{r.putOi ? r.putOi.toLocaleString() : '—'}</td>
                  </tr>
                ))}
                {!market.loading && !shown.length && <tr><td colSpan={11} className="p-6 text-center text-[10px] text-slate-600">{L('No strikes', 'Нет страйков')}{prefs.onlyTradeable ? L(' pass the tradeable filter', ', прошедших фильтр торгуемости') : ''}.</td></tr>}
              </tbody>
            </table>
          </div>
        </Panel>
      </div>
    </ToolShell>
  );
};

export default OrderLadder;
