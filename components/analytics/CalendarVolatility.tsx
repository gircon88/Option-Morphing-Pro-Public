import React, { useEffect, useMemo, useRef, useState } from 'react';
import { CartesianGrid, ComposedChart, Legend, Line, ReferenceLine, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts';
import { toolMarketRouter as marketRouter } from '../../services/marketRouter';
import { fetchDailyCloses } from '../../services/history';
import { daysToExpiration } from '../../domain/dates';
import { expirationKind, parseBoardExpiration } from '../../domain/expirationKinds';
import { atmStraddle, expectedMove, historicalVol, skewMetrics, smileRows, termStructure, yearsFor } from '../../domain/volAnalytics';
import ToolShell from './ToolShell';
import { useMarketWorkspace } from './useMarketWorkspace';
import { Chip, LABEL, Panel, Stat, fmt, signed } from './toolUi';
import { TERM_HELP } from './volHelp';
import { usePersistentState } from '../usePersistentState';

interface Row {
  expiration: string;
  dte: number;
  kind: string;
  atmIv: number;
  rr25: number | null;
  straddle: number | null;
}

const kindOf = (exp: string) => { const d = parseBoardExpiration(exp); return d ? expirationKind(d) : 'Weeklys'; };
const RATE = 0.045;

const CalendarVolatility: React.FC = () => {
  const workspace = useMarketWorkspace();
  const spot = workspace.quote?.spot ?? null;
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [prefs, setPrefs] = usePersistentState('calendar', { onlyMonthly: false, limit: 16 });
  const { onlyMonthly, limit } = prefs;
  const setOnlyMonthly = (v: boolean) => setPrefs(p => ({ ...p, onlyMonthly: v }));
  const setLimit = (v: number) => setPrefs(p => ({ ...p, limit: v }));
  const [closes, setCloses] = useState<number[]>([]);
  const request = useRef(0);

  useEffect(() => { let live = true; void fetchDailyCloses(workspace.symbol).then(c => { if (live) setCloses(c); }); return () => { live = false; }; }, [workspace.symbol]);

  const load = async () => {
    if (spot === null || !workspace.expirations.length) return;
    const id = ++request.current;
    setLoading(true);
    const collected: Row[] = [];
    for (const expiration of workspace.expirations.slice(0, limit)) {
      const chain = await marketRouter.getOptionChain(workspace.symbol, expiration, spot).catch(() => null);
      if (request.current !== id) return;
      if (!chain) continue;
      const dte = daysToExpiration(expiration);
      const smile = smileRows(chain, spot, dte, RATE);
      const metrics = skewMetrics(smile, spot);
      if (!metrics.atm) continue;
      collected.push({ expiration, dte, kind: kindOf(expiration), atmIv: metrics.atm, rr25: metrics.rr25, straddle: atmStraddle(smile, spot)?.price ?? null });
      setRows([...collected]);
    }
    if (request.current === id) setLoading(false);
  };

  useEffect(() => { setRows([]); if (spot !== null && workspace.expirations.length) void load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [workspace.symbol, spot !== null, workspace.expirations.join('|'), limit]);

  const shown = onlyMonthly ? rows.filter(r => r.kind !== 'Weeklys') : rows;
  const term = useMemo(() => termStructure(shown.map(r => ({ expiration: r.expiration, dte: r.dte, atmIv: r.atmIv }))), [shown]);
  const byExp = new Map(shown.map(r => [r.expiration, r]));
  const hv20 = historicalVol(closes, 20);
  const hv60 = historicalVol(closes, 60);

  // Forward variance above the typical forward vol, spent between two dates: an
  // event (earnings) priced as a one-off move of about √(excess variance).
  const fwds = term.points.map(p => p.forward).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const baseFwd = fwds.length ? fwds[Math.floor(fwds.length / 2)] : null;
  const eventMove = (index: number) => {
    const p = term.points[index];
    const prev = term.points[index - 1];
    if (!p?.event || !prev || p.forward === null || baseFwd === null) return null;
    const excess = ((p.forward / 100) ** 2 - (baseFwd / 100) ** 2) * (yearsFor(p.dte) - yearsFor(prev.dte));
    return excess > 0 ? Math.sqrt(excess) * 100 : null;
  };

  // Calendar candidates: a nearer expiration richer than a later one (sell near, buy far).
  const pairs = useMemo(() => {
    const list: Array<{ near: string; far: string; nearIv: number; farIv: number; diff: number }> = [];
    const pts = term.points;
    for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length && j <= i + 4; j++) {
      const diff = pts[i].atmIv - pts[j].atmIv;
      if (pts[j].dte - pts[i].dte >= 14) list.push({ near: pts[i].expiration, far: pts[j].expiration, nearIv: pts[i].atmIv, farIv: pts[j].atmIv, diff });
    }
    return list.sort((a, b) => b.diff - a.diff).slice(0, 4);
  }, [term]);

  const chartData = term.points.map(p => ({ dte: p.dte, atm: p.atmIv, forward: p.forward, event: p.event ? p.forward : null, label: p.expiration }));
  const front = term.points[0];
  const shapeText = term.shape === 'contango' ? 'Contango: far IV above near — normal, calm market' : term.shape === 'backwardation' ? 'Backwardation: near IV above far — stress or an event close by' : 'Flat term structure';

  return (
    <ToolShell title="Calendar IV" subtitle="Term structure, forward volatility and events" symbol={workspace.symbol} onSymbolCommit={workspace.setSymbol} onRefresh={() => void load()} loading={loading || workspace.loading}>
      <div className="mb-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1"><span className={LABEL}>Expirations</span><div className="flex gap-1">
          {[8, 16, 30].map(n => <Chip key={n} on={limit === n} onClick={() => setLimit(n)}>{n}</Chip>)}
        </div></div>
        <div className="flex flex-col gap-1"><span className={LABEL}>Show</span><div className="flex gap-1">
          <Chip on={!onlyMonthly} onClick={() => setOnlyMonthly(false)}>All</Chip>
          <Chip on={onlyMonthly} onClick={() => setOnlyMonthly(true)}>Monthly + Quarterly</Chip>
        </div></div>
        {loading && <span className="text-[9px] text-slate-500">loading {rows.length}/{Math.min(limit, workspace.expirations.length)}…</span>}
      </div>

      <div className="mb-3 flex flex-wrap gap-2">
        <Stat label="Shape" value={term.shape} tone={term.shape === 'backwardation' ? 'red' : term.shape === 'contango' ? 'green' : 'default'} note={shapeText} title={TERM_HELP.shape} />
        <Stat label="Front ATM IV" value={fmt(front?.atmIv, 1, '%')} note={front ? `${front.expiration} · ${front.dte} DTE` : undefined} tone="amber" title={TERM_HELP.front} />
        <Stat label="HV 20 / 60" value={`${fmt(hv20, 1)} / ${fmt(hv60, 1)}`} note={front && hv20 ? `front IV − HV20: ${signed(front.atmIv - hv20, 1)}` : undefined} title={TERM_HELP.hv} />
        <Stat label="Events" value={term.points.filter(p => p.event).length} note={term.points.filter(p => p.event).map(p => p.expiration).join(', ') || 'none detected'} tone={term.points.some(p => p.event) ? 'amber' : 'muted'} title={TERM_HELP.events} />
      </div>

      <div className="grid gap-3 xl:grid-cols-[1fr_360px]">
        <Panel title={<span className="cursor-help" title={TERM_HELP.forward}>ATM IV and forward volatility by DTE</span>}>
          <div className="h-[320px]">
            {chartData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart data={chartData} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
                  <CartesianGrid stroke="#1e293b" strokeDasharray="1 4" />
                  <XAxis dataKey="dte" type="number" domain={['dataMin', 'dataMax']} stroke="#64748b" fontSize={11} unit="d" />
                  <YAxis stroke="#64748b" fontSize={11} unit="%" domain={['auto', 'auto']} width={48} />
                  <Tooltip
                    contentStyle={{ background: '#0f172a', border: '1px solid #1e293b', borderRadius: 8, fontSize: 12 }}
                    labelFormatter={(v, payload) => `${payload?.[0]?.payload?.label ?? ''} · ${v} DTE`}
                    formatter={(value: number, name: string) => [value === null ? '—' : `${Number(value).toFixed(2)}%`, name]}
                  />
                  <Legend wrapperStyle={{ fontSize: 11 }} />
                  <Line dataKey="atm" name="ATM IV" stroke="#f59e0b" strokeWidth={2.2} dot={{ r: 2.5 }} isAnimationActive={false} />
                  <Line dataKey="forward" name="Forward vol" stroke="#60a5fa" strokeWidth={1.4} strokeDasharray="5 3" type="stepBefore" dot={false} connectNulls isAnimationActive={false} />
                  <Scatter dataKey="event" name="Event" fill="#fb7185" isAnimationActive={false} />
                  {hv20 !== null && <ReferenceLine y={hv20} stroke="#94a3b8" strokeDasharray="4 4" label={{ value: `HV20 ${hv20.toFixed(1)}%`, fill: '#94a3b8', fontSize: 10, position: 'insideTopLeft' }} />}
                </ComposedChart>
              </ResponsiveContainer>
            ) : <div className="flex h-full items-center justify-center text-[10px] text-slate-500">{loading || workspace.loading ? 'Loading…' : spot === null ? 'No current price yet.' : 'No IV data.'}</div>}
          </div>
        </Panel>

        <Panel title={<span className="cursor-help" title={TERM_HELP.ideas}>Calendar ideas</span>}>
          {pairs.length ? (
            <div className="flex flex-col gap-2">
              {pairs.map(p => (
                <div key={`${p.near}-${p.far}`} className="rounded-lg border border-slate-800 bg-slate-950/60 p-2 text-[10px]">
                  <div className="flex justify-between font-black"><span className="text-slate-200">Sell {p.near} · Buy {p.far}</span><span className={p.diff > 0 ? 'text-emerald-400' : 'text-slate-500'}>{signed(p.diff, 1)} vol</span></div>
                  <div className="mt-0.5 text-slate-500">near {fmt(p.nearIv, 1)}% vs far {fmt(p.farIv, 1)}% — {p.diff > 1 ? 'front is rich: a long calendar collects the difference' : p.diff > 0 ? 'small edge' : 'front is cheaper: no calendar edge (consider a reverse calendar)'}</div>
                </div>
              ))}
              <div className="text-[9px] text-slate-600">Build it in Strategies → №13 / №14 (calendars) on these dates.</div>
            </div>
          ) : <div className="text-[10px] text-slate-500">Not enough expirations yet.</div>}
        </Panel>
      </div>

      <Panel title="Term structure" className="mt-3">
        <div className="max-h-[300px] overflow-y-auto custom-scrollbar">
          <table className="w-full text-right font-mono text-[11px] tabular-nums">
            <thead className={`sticky top-0 bg-slate-950 ${LABEL}`}>
              <tr><th className="px-2 py-1 text-left">Expiration</th><th className="px-2 text-left">Kind</th><th className="px-2">DTE</th><th className="px-2">ATM IV</th><th className="px-2">Fwd vol</th><th className="px-2">25Δ RR</th><th className="px-2">Exp. move</th><th className="px-2">Straddle</th><th className="px-2 text-left">Note</th></tr>
            </thead>
            <tbody>
              {term.points.map((p, i) => {
                const row = byExp.get(p.expiration);
                const move = spot !== null ? expectedMove(spot, p.atmIv, p.dte) : null;
                const ev = eventMove(i);
                return (
                  <tr key={p.expiration} className={`border-b border-slate-800/40 ${p.event ? 'bg-rose-500/[0.07]' : ''}`}>
                    <td className="px-2 py-0.5 text-left font-black text-amber-400">{p.expiration}</td>
                    <td className="px-2 text-left text-slate-500">{row?.kind}</td>
                    <td className="px-2 text-slate-400">{p.dte}</td>
                    <td className="px-2 font-black text-slate-100">{fmt(p.atmIv, 1)}</td>
                    <td className={`px-2 ${p.event ? 'font-black text-rose-400' : 'text-sky-400'}`}>{fmt(p.forward, 1)}</td>
                    <td className={`px-2 ${row?.rr25 !== null && row?.rr25 !== undefined && row.rr25 < 0 ? 'text-rose-400' : 'text-emerald-400'}`}>{signed(row?.rr25, 1)}</td>
                    <td className="px-2 text-slate-300">{move !== null ? `±${fmt(move, 2)}` : '—'}<span className="text-slate-600">{move !== null && spot ? ` ${fmt((move / spot) * 100, 1)}%` : ''}</span></td>
                    <td className="px-2 text-slate-300">{fmt(row?.straddle ?? null, 2)}</td>
                    <td className="px-2 text-left text-[9px] text-rose-300">{p.event ? `event priced${ev !== null ? ` · ~±${fmt(ev, 1)}% move` : ''}` : ''}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </Panel>
    </ToolShell>
  );
};

export default CalendarVolatility;
