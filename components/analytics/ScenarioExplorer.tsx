import React, { useMemo, useState } from 'react';
import NumberInput from '../NumberInput';
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import RiskChart from '../RiskChart';
import { MarketData, PricingModel } from '../../types';
import { buildScenarioCurve, calculatePortfolioSnapshot } from '../../domain/portfolioEngine';
import { loadPortfolio } from './storage';
import ToolShell from './ToolShell';
import MetricCard from './MetricCard';
import { useMarketWorkspace } from './useMarketWorkspace';
import { L } from '../../i18n';

const ScenarioExplorer: React.FC = () => {
  const workspace = useMarketWorkspace();
  const [iv, setIv] = useState(25);
  const [daysPassed, setDaysPassed] = useState(0);
  const [metric, setMetric] = useState<'pnl' | 'delta' | 'gamma' | 'theta' | 'vega'>('pnl');
  const [zoom, setZoom] = useState<[number, number] | null>(null);
  const stored = loadPortfolio(workspace.symbol);
  const market: MarketData = {
    symbol: workspace.symbol, spot: workspace.quote?.spot || 100,
    iv: workspace.quote?.iv || iv, hv: 0, rate: 4, dividend: 0
  };
  const model = stored?.pricingModel || PricingModel.BLACK_SCHOLES;
  const legs = stored?.legs || [];
  /**
   * The window this tool's scenario covers with NO zoom applied. The chart
   * measures its zoom bounds against it, which is what keeps a run of clicks
   * bounded: the window the user has already zoomed into is the thing being
   * resized and can never be the ruler it is resized by. Held in a memo keyed on
   * the spot so it does not move while the user zooms, and so the zoomed `domain`
   * below is one derivation of it rather than a second definition of the same
   * window.
   */
  const unzoomedDomain = useMemo<[number, number]>(() => [market.spot * 0.7, market.spot * 1.3], [market.spot]);
  const domain: [number, number] = zoom || unzoomedDomain;
  const curve = useMemo(() => buildScenarioCurve(legs, market, model, { iv, daysPassed, min: domain[0], max: domain[1], steps: 150 }), [legs, market.spot, market.rate, market.dividend, model, iv, daysPassed, domain[0], domain[1]]);
  const snapshot = useMemo(() => calculatePortfolioSnapshot(legs, market, model, { iv, daysPassed }), [legs, market.spot, model, iv, daysPassed]);
  const greekCurve = useMemo(() => metric === 'pnl' ? [] : curve.map(point => ({
    price: point.price,
    value: calculatePortfolioSnapshot(legs, market, model, { spot: point.price, iv, daysPassed })[metric]
  })), [curve, metric, legs, market.spot, model, iv, daysPassed]);

  return (
    <ToolShell title={L('Scenario & Greeks Explorer', 'Сценарии и греки')} subtitle={L('P&L curves across price, volatility and time', 'Кривые P&L по цене, волатильности и времени')} symbol={workspace.symbol} onSymbolCommit={workspace.setSymbol} onRefresh={workspace.refresh} loading={workspace.loading}>
      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <label className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-[9px] font-black uppercase text-slate-500">{L('Scenario IV', 'IV сценария')}<NumberInput value={iv} decimals={2} min={0} onValueChange={setIv} className="mt-1 w-full bg-transparent font-mono text-lg text-amber-500 outline-none" /></label>
        <label className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-[9px] font-black uppercase text-slate-500">{L('Days passed', 'Прошло дней')}<NumberInput integer min={0} value={daysPassed} onValueChange={setDaysPassed} className="mt-1 w-full bg-transparent font-mono text-lg text-amber-500 outline-none" /></label>
        <MetricCard label="P&L" value={snapshot.pnl.toFixed(0)} tone={snapshot.pnl >= 0 ? 'green' : 'red'} />
        <MetricCard label="Delta" value={snapshot.delta.toFixed(2)} tone="blue" />
        <MetricCard label="Theta" value={snapshot.theta.toFixed(2)} tone={snapshot.theta >= 0 ? 'green' : 'red'} />
        <MetricCard label="Vega" value={snapshot.vega.toFixed(2)} />
      </div>
      <div className="mb-3 flex gap-2">{(['pnl','delta','gamma','theta','vega'] as const).map(value => <button key={value} onClick={() => setMetric(value)} className={`rounded-lg px-4 py-2 text-[9px] font-black uppercase ${metric === value ? 'bg-amber-500 text-slate-950' : 'border border-slate-800 bg-slate-900 text-slate-500'}`}>{value}</button>)}</div>
      {!legs.length ? <Empty /> : (
        <div className="h-[680px] rounded-2xl border border-slate-800 bg-slate-900/30 p-4">
          {metric === 'pnl' ? <RiskChart data={curve} currentSpot={market.spot} priceSlices={stored?.priceSlices || []} onSliceChange={() => {}} iv={iv} dte={Math.max(0, 30 - daysPassed)} rate={market.rate} zoomDomain={domain} unzoomedDomain={unzoomedDomain} onZoomDomainChange={setZoom} onResetZoom={() => setZoom(null)} /> : <ResponsiveContainer width="100%" height="100%"><LineChart data={greekCurve}><CartesianGrid stroke="#1e293b"/><XAxis dataKey="price" stroke="#64748b" domain={domain}/><YAxis stroke="#64748b"/><Tooltip contentStyle={{background:'#0f172a',border:'1px solid #334155'}}/><ReferenceLine x={market.spot} stroke="#f59e0b" strokeDasharray="4 4"/><ReferenceLine y={0} stroke="#475569"/><Line dataKey="value" name={metric.toUpperCase()} stroke="#38bdf8" dot={false} strokeWidth={2}/></LineChart></ResponsiveContainer>}
        </div>
      )}
    </ToolShell>
  );
};

const Empty = () => <div className="rounded-2xl border border-dashed border-slate-800 p-16 text-center text-xs font-black uppercase tracking-widest text-slate-600">{L('No saved legs for this symbol. Add contracts in Option Board.', 'Для этого тикера нет сохранённых ног. Добавьте контракты на доске опционов.')}</div>;
export default ScenarioExplorer;
