import React, { useMemo, useState } from 'react';
import NumberInput from '../NumberInput';
import { MarketData, PricingModel } from '../../types';
import { calculatePortfolioSnapshot } from '../../domain/portfolioEngine';
import MetricCard from './MetricCard';
import { loadPortfolio } from './storage';
import ToolShell from './ToolShell';
import { useMarketWorkspace } from './useMarketWorkspace';
import { L } from '../../i18n';

const PortfolioRisk: React.FC = () => {
  const workspace = useMarketWorkspace();
  const portfolio = loadPortfolio(workspace.symbol);
  const [spotShift, setSpotShift] = useState(0);
  const [ivShift, setIvShift] = useState(0);
  const [daysPassed, setDaysPassed] = useState(0);
  const market: MarketData = { symbol: workspace.symbol, spot: workspace.quote?.spot || 100, iv: workspace.quote?.iv || 25, hv: 0, rate: 4, dividend: 0 };
  const model = portfolio?.pricingModel || PricingModel.BLACK_SCHOLES;
  const current = useMemo(() => calculatePortfolioSnapshot(portfolio?.legs || [], market, model), [portfolio?.timestamp, market.spot, market.iv, model]);
  const stressed = useMemo(() => calculatePortfolioSnapshot(portfolio?.legs || [], market, model, {
    spot: market.spot * (1 + spotShift / 100), iv: Math.max(0.1, market.iv + ivShift), daysPassed
  }), [portfolio?.timestamp, market.spot, market.iv, model, spotShift, ivShift, daysPassed]);

  return (
    <ToolShell title={L('Portfolio Risk', 'Риск портфеля')} subtitle={L('Aggregated Greeks and deterministic what-if analysis', 'Сводные греки и анализ «что если»')} symbol={workspace.symbol} onSymbolCommit={workspace.setSymbol} onRefresh={workspace.refresh} loading={workspace.loading}>
      <div className="mb-5 grid gap-3 md:grid-cols-3">
        {[[L('Spot shift %', 'Сдвиг цены %'), spotShift, setSpotShift], [L('IV shift pts', 'Сдвиг IV, п.'), ivShift, setIvShift], [L('Days passed', 'Прошло дней'), daysPassed, setDaysPassed]].map(([label, value, setter]) => (
          <label key={String(label)} className="rounded-xl border border-slate-800 bg-slate-900/50 p-3 text-[9px] font-black uppercase text-slate-500">{String(label)}<NumberInput value={value as number} onValueChange={next => (setter as React.Dispatch<React.SetStateAction<number>>)(next)} className="mt-1 w-full bg-transparent font-mono text-xl text-amber-500 outline-none" /></label>
        ))}
      </div>
      <div className="mb-5 grid grid-cols-2 gap-3 lg:grid-cols-6">
        <MetricCard label={L('Current P&L', 'Текущий P&L')} value={current.pnl.toFixed(0)} tone={current.pnl >= 0 ? 'green' : 'red'} />
        <MetricCard label={L('Scenario P&L', 'P&L сценария')} value={stressed.pnl.toFixed(0)} tone={stressed.pnl >= 0 ? 'green' : 'red'} />
        <MetricCard label="Delta" value={stressed.delta.toFixed(2)} tone="blue" />
        <MetricCard label="Gamma" value={stressed.gamma.toFixed(3)} tone="blue" />
        <MetricCard label="Theta" value={stressed.theta.toFixed(2)} tone={stressed.theta >= 0 ? 'green' : 'red'} />
        <MetricCard label="Vega" value={stressed.vega.toFixed(2)} />
      </div>
      <div className="overflow-hidden rounded-2xl border border-slate-800">
        <table className="w-full text-left text-xs">
          <thead className="bg-slate-900 text-[9px] uppercase tracking-wider text-slate-500"><tr>{['Side','Qty','Expiration','Strike','Type','Entry','IV','Active'].map(value => <th key={value} className="px-4 py-3">{value}</th>)}</tr></thead>
          <tbody className="divide-y divide-slate-900">{(portfolio?.legs || []).map(leg => <tr key={leg.id} className="font-mono text-slate-300"><td className={leg.side === 'BUY' ? 'px-4 py-3 text-emerald-500' : 'px-4 py-3 text-rose-500'}>{leg.side}</td><td className="px-4 py-3">{leg.quantity}</td><td className="px-4 py-3">{leg.expiration}</td><td className="px-4 py-3">{leg.strike || '-'}</td><td className="px-4 py-3">{leg.type}</td><td className="px-4 py-3">{leg.price.toFixed(2)}</td><td className="px-4 py-3">{leg.iv.toFixed(1)}%</td><td className="px-4 py-3">{leg.isActive ? 'YES' : 'NO'}</td></tr>)}</tbody>
        </table>
        {!portfolio?.legs.length && <div className="p-12 text-center text-xs uppercase text-slate-600">{L('No saved portfolio', 'Нет сохранённого портфеля')}</div>}
      </div>
    </ToolShell>
  );
};

export default PortfolioRisk;
