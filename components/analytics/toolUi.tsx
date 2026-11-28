import React from 'react';

/** Small building blocks shared by the analytics tabs, in the workspace's look. */

export const LABEL = 'text-[8px] font-black uppercase tracking-widest text-slate-500';

export const Panel: React.FC<{ title?: React.ReactNode; right?: React.ReactNode; className?: string; children: React.ReactNode }> = ({ title, right, className = '', children }) => (
  <section className={`rounded-xl border border-slate-800 bg-slate-900/40 ${className}`}>
    {(title || right) && (
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 px-3 py-1.5">
        <div className="text-[9px] font-black uppercase tracking-widest text-slate-400">{title}</div>
        {right}
      </div>
    )}
    <div className="p-3">{children}</div>
  </section>
);

type Tone = 'default' | 'green' | 'red' | 'amber' | 'blue' | 'muted';
const TONES: Record<Tone, string> = {
  default: 'text-slate-100', green: 'text-emerald-400', red: 'text-rose-400', amber: 'text-amber-400', blue: 'text-sky-400', muted: 'text-slate-500',
};

/** A compact figure: label above, value, optional note under it. */
export const Stat: React.FC<{ label: string; value: React.ReactNode; note?: React.ReactNode; tone?: Tone; title?: string }> = ({ label, value, note, tone = 'default', title }) => (
  <div className={`min-w-[96px] rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 ${title ? 'cursor-help hover:border-slate-600' : ''}`} title={title}>
    <div className={LABEL}>{label}</div>
    <div className={`mt-0.5 font-mono text-[12px] font-black tabular-nums ${TONES[tone]}`}>{value}</div>
    {note && <div className="mt-0.5 text-[8px] font-bold text-slate-500">{note}</div>}
  </div>
);

export const Chip: React.FC<{ on: boolean; onClick: () => void; children: React.ReactNode; title?: string; color?: string }> = ({ on, onClick, children, title, color }) => (
  <button
    type="button"
    onClick={onClick}
    title={title}
    className={`rounded-md border px-2 py-0.5 text-[9px] font-black uppercase tracking-wider transition-colors ${on ? 'border-amber-500 bg-amber-500/15 text-amber-400' : 'border-slate-800 bg-slate-950 text-slate-500 hover:text-slate-200'}`}
    style={on && color ? { borderColor: color, color, background: `${color}22` } : undefined}
  >
    {children}
  </button>
);

export const Field: React.FC<{ label: string; children: React.ReactNode; className?: string; title?: string }> = ({ label, children, className = '', title }) => (
  <label className={`flex flex-col gap-1 ${className}`} title={title}>
    <span className={LABEL}>{label}</span>
    {children}
  </label>
);

export const fmt = (value: number | null | undefined, digits = 2, suffix = '') =>
  value === null || value === undefined || !Number.isFinite(value) ? '—' : `${value.toFixed(digits)}${suffix}`;

export const signed = (value: number | null | undefined, digits = 2, suffix = '') =>
  value === null || value === undefined || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : ''}${value.toFixed(digits)}${suffix}`;

export const INPUT = 'w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 font-mono text-[10px] font-bold text-slate-200 outline-none focus:border-amber-500';

/**
 * Remembers the expiration a tool was on, per ticker, and puts it back once the
 * ticker's expirations have loaded (switching tabs remounts the tool).
 */
export function useRememberedExpiration(
  tool: string,
  workspace: { symbol: string; expirations: string[]; expiration: string; changeExpiration: (exp: string) => unknown },
) {
  const key = `om_ui_${tool}_expiration`;
  const read = (): Record<string, string> => { try { return JSON.parse(localStorage.getItem(key) || '{}'); } catch { return {}; } };
  const restored = React.useRef<string | null>(null);
  React.useEffect(() => {
    const wanted = read()[workspace.symbol.toUpperCase()];
    if (restored.current === workspace.symbol || !workspace.expirations.length) return;
    restored.current = workspace.symbol;
    if (wanted && wanted !== workspace.expiration && workspace.expirations.includes(wanted)) void workspace.changeExpiration(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.symbol, workspace.expirations.join('|')]);
  React.useEffect(() => {
    if (!workspace.expiration || restored.current !== workspace.symbol) return;
    try { localStorage.setItem(key, JSON.stringify({ ...read(), [workspace.symbol.toUpperCase()]: workspace.expiration })); } catch { /* ignore */ }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workspace.expiration]);
}
