import React from 'react';
import { Check } from 'lucide-react';

/** The app's checkbox: amber square with a check, the same as in the chart's Curves list. */
const Checkbox: React.FC<{ checked: boolean; onChange: (checked: boolean) => void; title?: string; className?: string }> = ({ checked, onChange, title, className = '' }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    title={title}
    onClick={event => { event.stopPropagation(); onChange(!checked); }}
    className={`mx-auto flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-sm border transition-colors ${checked ? 'border-amber-500 bg-amber-500' : 'border-slate-600 bg-slate-950 hover:border-amber-500/60'} ${className}`}
  >
    {checked && <Check className="h-3 w-3 text-slate-950" strokeWidth={3} />}
  </button>
);

export default Checkbox;
