import React, { lazy, Suspense } from 'react';
import { ToolEmbedContext } from './toolEmbed';
import { L } from '../../i18n';

const routes: Record<string, React.ComponentType> = {
  smartFilter: lazy(() => import('./SmartFilter')),
  optionBoard: lazy(() => import('./StandaloneOptionBoard')),
  orderLadder: lazy(() => import('./OrderLadder')),
  calculator: lazy(() => import('./AdvancedCalculator')),
  scenario: lazy(() => import('./ScenarioExplorer')),
  portfolio: lazy(() => import('./PortfolioRisk')),
  volatility: lazy(() => import('./VolatilityLab')),
  calendar: lazy(() => import('./CalendarVolatility')),
  journal: lazy(() => import('./StrategyJournal')),
  inspector: lazy(() => import('./MarketDataInspector')),
  settings: lazy(() => import('./SettingsWindow'))
};

const AnalyticsRouter: React.FC<{ tool: string }> = ({ tool }) => {
  const Component = routes[tool];
  return Component ? <Suspense fallback={<div className="min-h-screen bg-slate-950 p-10 text-slate-500">{L('Loading analytics module…', 'Загрузка модуля…')}</div>}><Component /></Suspense> : <div className="min-h-screen bg-slate-950 p-10 text-slate-400">Unknown analytics tool: {tool}</div>;
};

/** A tool rendered as a tab of the main window, on the workspace's ticker. */
export const EmbeddedTool: React.FC<{ tool: string; symbol: string }> = ({ tool, symbol }) => {
  const Component = routes[tool];
  if (!Component) return <div className="p-6 text-slate-400">Unknown analytics tool: {tool}</div>;
  return (
    <ToolEmbedContext.Provider value={{ symbol }}>
      <Suspense fallback={<div className="p-6 text-[10px] font-black uppercase tracking-widest text-slate-500">{L('Loading…', 'Загрузка…')}</div>}>
        <Component />
      </Suspense>
    </ToolEmbedContext.Provider>
  );
};

export default AnalyticsRouter;
