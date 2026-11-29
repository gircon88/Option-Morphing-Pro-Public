import React, { useEffect, useState } from 'react';
import { MENU_PANEL, menuItem } from '../ui/menu';
import { ExternalLink, RefreshCcw, Settings } from 'lucide-react';
import { commitTicker } from '../../domain/portfolioIdentity';
import { useDropdown } from '../useDropdown';
import { ToolEmbedContext } from './toolEmbed';
import { L } from '../../i18n';

/**
 * Analytics tools offered in the menu and as tabs of the main window. Option
 * Board, Scenarios and Portfolio Risk are hidden: the workspace itself has the
 * board, the scenario controls and the portfolio table. Their windows still open
 * from a direct ?tool= link.
 */
export const TOOLS = [
  ['journal', L('Journal', 'Журнал')],
  ['volatility', L('Volatility Lab', 'Волатильность')],
  ['calendar', L('Calendar IV', 'Календарь IV')],
  ['orderLadder', L('Liquidity Ladder', 'Ликвидность')],
  ['smartFilter', L('Smart Filter', 'Сканер')],
  ['calculator', L('Calculator', 'Калькулятор')]
] as const;

export function openAnalyticsWindow(tool: string, params: Record<string, string> = {}) {
  if (window.desktopAPI) return window.desktopAPI.openWindow(tool, params);
  const query = new URLSearchParams({ tool, ...params });
  window.open(`${window.location.pathname}?${query}`, `om-${tool}`, 'width=1300,height=850');
  return Promise.resolve(true);
}

export const ToolLauncher: React.FC<{ symbol?: string }> = ({ symbol }) => {
  const menu = useDropdown();
  const [issue, setIssue] = useState<string | null>(null);
  const open = async (tool: string, params: Record<string, string> = {}) => {
    menu.setOpen(false);
    setIssue(null);
    try { await openAnalyticsWindow(tool, params); }
    catch (error) { setIssue(String((error as Error)?.message || error)); }
  };
  return (
    <div className="relative" ref={menu.ref}>
      <button
        onClick={menu.toggle}
        aria-expanded={menu.open}
        title={issue || undefined}
        className={`flex items-center gap-2 rounded-full border bg-slate-950 px-3 py-1.5 text-[9px] font-black uppercase tracking-widest hover:border-amber-500/50 hover:text-amber-500 ${issue ? 'border-red-500/50 text-red-400' : menu.open ? 'border-amber-500/50 text-amber-500' : 'border-slate-800 text-slate-400'}`}
      >
        <ExternalLink className="h-3.5 w-3.5" /> Tools
      </button>
      {menu.open && (
        <div className={`${MENU_PANEL} absolute right-0 top-full z-[80] mt-2 w-52`}>
          {TOOLS.map(([key, label]) => (
            <button key={key} onClick={() => open(key, symbol ? { symbol } : {})} className={menuItem(false, 'sm')}>
              {label}
            </button>
          ))}
          <button onClick={() => open('settings')} className={`${menuItem(false, 'sm')} mt-1 !justify-start border-t border-slate-800 text-slate-400`}>
            <Settings className="h-3 w-3" /> Settings
          </button>
        </div>
      )}
    </div>
  );
};

interface ToolShellProps {
  title: string;
  subtitle: string;
  symbol?: string;
  /**
   * Commits a ticker as the tool's selection. NOT called while the user types: the
   * box keeps its own text until Enter, because every consumer of `symbol` treats it
   * as a committed ticker — the quote, the board and `loadPortfolio`/`savePortfolio`
   * are all keyed on it, and a tool window whose header held the live keystrokes used
   * to read and write another ticker's portfolio on the way to the one being typed.
   */
  onSymbolCommit?: (symbol: string) => void;
  onRefresh?: () => void;
  /** Extra controls at the right of the header (e.g. Settings' Save). */
  actions?: React.ReactNode;
  loading?: boolean;
  children: React.ReactNode;
}

/**
 * The header's ticker box, holding the text being typed separately from the ticker
 * the window is on. `commitTicker` is what turns one into the other (and what refuses
 * a box that names nothing), so a tool and the main workspace spell a portfolio the
 * same way.
 */
const SymbolBox: React.FC<{ committed: string; onCommit: (symbol: string) => void }> = ({ committed, onCommit }) => {
  const [draft, setDraft] = useState(committed);
  // The box follows the workspace's ticker whenever that moves — and it only ever
  // moves on a commit: Enter here, the ticker the window was opened with. A draft
  // nobody has submitted is therefore never overwritten, while a ticker committed
  // elsewhere lands in the box spelled the way the workspace spells it.
  useEffect(() => { setDraft(committed); }, [committed]);
  return (
    <form
      onSubmit={event => {
        event.preventDefault();
        const next = commitTicker(draft);
        if (next === null) return;
        setDraft(next);
        onCommit(next);
      }}
      title={L('Type a ticker and press Enter - this window reads and saves that ticker on Enter, not on every keystroke', 'Введите тикер и нажмите Enter — окно загружает и сохраняет тикер по Enter, а не на каждое нажатие клавиши')}
    >
      <input value={draft} onChange={event => setDraft(event.target.value.toUpperCase())} className="w-24 rounded-lg border border-slate-800 bg-slate-900 px-3 py-2 text-center font-mono text-sm font-black text-amber-500 outline-none focus:border-amber-500" />
    </form>
  );
};

const ToolShell: React.FC<ToolShellProps> = props => {
  const embedded = React.useContext(ToolEmbedContext);
  return embedded ? <EmbeddedShell {...props} /> : <WindowShell {...props} />;
};

/**
 * Refresh with visible feedback: it spins for at least a moment on every click
 * (cached data comes back instantly, which looked like nothing happened) and
 * while the tool reports it is loading, then shows when it last refreshed.
 */
export const RefreshButton: React.FC<{ onRefresh: () => void | Promise<unknown>; loading?: boolean; title?: string }> = ({ onRefresh, loading, title = L('Refresh', 'Обновить') }) => {
  const [spinning, setSpinning] = useState(false);
  const [doneAt, setDoneAt] = useState<Date | null>(null);
  const busy = spinning || Boolean(loading);
  useEffect(() => {
    if (!spinning) return;
    const timer = window.setTimeout(() => setSpinning(false), 800);
    return () => window.clearTimeout(timer);
  }, [spinning]);
  const wasBusy = React.useRef(false);
  useEffect(() => {
    if (wasBusy.current && !busy) setDoneAt(new Date());
    wasBusy.current = busy;
  }, [busy]);
  return (
    <div className="flex items-center gap-1.5">
      {doneAt && !busy && (
        <span key={doneAt.getTime()} className="animate-pulse text-[8px] font-black uppercase tracking-wider text-emerald-500/80">
          ✓ {doneAt.toLocaleTimeString([], { hour12: false })}
        </span>
      )}
      <button
        onClick={() => { setSpinning(true); void onRefresh(); }}
        title={title}
        className={`rounded-lg border p-2 transition-colors active:scale-95 ${busy ? 'border-amber-500/50 bg-amber-500/10 text-amber-500' : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-amber-500'}`}
      >
        <RefreshCcw className={`h-4 w-4 ${busy ? 'animate-spin' : ''}`} />
      </button>
    </div>
  );
};

/** Inside a tab of the main window: a slim header, no window chrome, no Tools menu. */
const EmbeddedShell: React.FC<ToolShellProps> = ({ title, subtitle, symbol, onSymbolCommit, onRefresh, loading, actions, children }) => (
  <div className="text-slate-100">
    <div className="flex items-center justify-between border-b border-slate-800 px-4 py-2">
      <div className="flex items-baseline gap-3">
        <h2 className="text-[10px] font-black uppercase tracking-[0.22em] text-amber-500">{title}</h2>
        <p className="text-[8px] font-bold uppercase tracking-widest text-slate-600">{subtitle}</p>
      </div>
      <div className="flex items-center gap-2">
        {symbol !== undefined && onSymbolCommit && (
          <SymbolBox committed={symbol} onCommit={onSymbolCommit} />
        )}
        {actions}
        {onRefresh && <RefreshButton onRefresh={onRefresh} loading={loading} />}
      </div>
    </div>
    <div className="p-4">{children}</div>
  </div>
);

const WindowShell: React.FC<ToolShellProps> = ({ title, subtitle, symbol, onSymbolCommit, onRefresh, loading, actions, children }) => (
  <div className="min-h-screen bg-slate-950 text-slate-100">
    <header className="sticky top-0 z-40 flex h-16 items-center justify-between border-b border-slate-800 bg-slate-950/95 px-6 backdrop-blur">
      <div>
        <h1 className="text-sm font-black uppercase tracking-[0.22em] text-amber-500">{title}</h1>
        <p className="mt-1 text-[9px] font-bold uppercase tracking-widest text-slate-600">{subtitle}</p>
      </div>
      <div className="flex items-center gap-3">
        {symbol !== undefined && onSymbolCommit && (
          <SymbolBox committed={symbol} onCommit={onSymbolCommit} />
        )}
        {actions}
        {onRefresh && <RefreshButton onRefresh={onRefresh} loading={loading} />}
        <ToolLauncher symbol={symbol} />
      </div>
    </header>
    <main className="p-5">{children}</main>
  </div>
);

export default ToolShell;
