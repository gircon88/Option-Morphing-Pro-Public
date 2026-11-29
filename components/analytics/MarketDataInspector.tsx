import React, { useEffect, useMemo, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import ToolShell, { RefreshButton } from './ToolShell';
import { usePersistentState } from '../usePersistentState';
import { useMarketWorkspace } from './useMarketWorkspace';
import { formatDataTime } from '../../domain/marketTime';
import { ivHistory } from '../../services/ivHistory';
import { L } from '../../i18n';

/**
 * Data diagnostics: what the sources return for a ticker — provider, data
 * time, board size, a sample of contracts, the IBKR gateway state and the
 * locally recorded IV30 history. Shown as a section of Settings.
 */
export const InspectorPanel: React.FC<{ collapsible?: boolean }> = ({ collapsible }) => {
  const workspace = useMarketWorkspace();
  const [open, setOpen] = usePersistentState('diagnostics_open', false);
  const expanded = !collapsible || open;
  const [ibkr, setIbkr] = useState<Record<string, unknown> | null>(null);
  const refreshConnections = async () => {
    try { setIbkr(await fetch('/ibkr/session/status').then(response => response.json())); } catch { setIbkr(null); }
  };
  useEffect(() => { void refreshConnections(); }, []);
  const history = ivHistory(workspace.symbol);
  const summary = useMemo(() => ({
    symbol: workspace.symbol,
    quote: workspace.quote,
    expirations: workspace.expirations,
    selectedExpiration: workspace.expiration,
    chain: workspace.chain ? {
      source: workspace.chain.source,
      dataTime: workspace.chain.dataTime ? new Date(workspace.chain.dataTime).toISOString() : null,
      calls: workspace.chain.calls.length,
      puts: workspace.chain.puts.length,
      sampleCalls: workspace.chain.calls.slice(0, 3),
      samplePuts: workspace.chain.puts.slice(0, 3)
    } : null,
    ivHistory: history.slice(-10),
    ibkr
  }), [workspace.quote, workspace.expirations, workspace.expiration, workspace.chain, ibkr, history.length]);

  return (
    <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5">
      <div className={`flex items-center justify-between ${expanded ? 'mb-3' : ''}`}>
        <button onClick={() => collapsible && setOpen(o => !o)} className="flex items-center gap-2 text-xs font-black uppercase tracking-widest text-amber-500" title={collapsible ? (expanded ? L('Collapse', 'Свернуть') : L('Expand', 'Развернуть')) : undefined}>
          {collapsible && <ChevronDown className={`h-4 w-4 transition-transform ${expanded ? '' : '-rotate-90'}`} />}
          {L('Data diagnostics', 'Диагностика данных')} · {workspace.symbol}
        </button>
        {expanded && <RefreshButton onRefresh={() => { workspace.refresh(); void refreshConnections(); }} loading={workspace.loading} title={L('Reload the data', 'Перезагрузить данные')} />}
      </div>
      {expanded && <>
      <div className="grid gap-3 lg:grid-cols-3">
        <Status title={L('Public market router', 'Публичный источник')} value={workspace.error ? 'ERROR' : workspace.chain?.source || 'WAITING'} detail={workspace.error || L(`${workspace.expirations.length} expirations · data ${formatDataTime(workspace.chain?.dataTime)}`, `экспираций: ${workspace.expirations.length} · данные ${formatDataTime(workspace.chain?.dataTime)}`)} />
        <Status title={L('IBKR Gateway', 'Шлюз IBKR')} value={String(ibkr?.state || 'UNKNOWN')} detail={String(ibkr?.error || '')} />
        <Status title={L('IV30 history', 'История IV30')} value={L(`${history.length} days`, `${history.length} дн.`)} detail={history.length ? `${history[0].date} … ${history[history.length - 1].date}` : L('recorded once a day per ticker', 'записывается раз в день по тикеру')} />
      </div>
      <pre className="mt-4 max-h-[420px] overflow-auto rounded-xl border border-slate-800 bg-black/30 p-4 text-[11px] leading-5 text-slate-400">{JSON.stringify(summary, null, 2)}</pre>
      </>}
    </section>
  );
};

/** Kept for direct ?tool=inspector links. */
const MarketDataInspector: React.FC = () => (
  <ToolShell title={L('Market Data Inspector', 'Инспектор данных')} subtitle={L('Provider health, freshness and normalized samples', 'Состояние источников, свежесть и нормализованные образцы')}><InspectorPanel /></ToolShell>
);

const Status: React.FC<{title:string;value:string;detail:string}> = ({title,value,detail}) => <div className="rounded-xl border border-slate-800 bg-slate-950/50 p-3"><div className="text-[8px] font-black uppercase tracking-widest text-slate-600">{title}</div><div className="mt-1 font-mono text-base font-black text-amber-500">{value}</div><div className="mt-1 text-[10px] text-slate-500">{detail}</div></div>;
export default MarketDataInspector;
