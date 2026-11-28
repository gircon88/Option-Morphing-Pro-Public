import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { MENU_PANEL, TRIGGER, TRIGGER_COMPACT, menuItem } from './menu';

export interface SelectOption<T extends string> {
  value: T;
  label: React.ReactNode;
  /** Second line under the label in the list. */
  hint?: React.ReactNode;
}

interface SelectProps<T extends string> {
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (value: T) => void;
  /** `compact` for table cells. */
  size?: 'standard' | 'compact';
  /** Extra classes for the trigger (e.g. a text colour). */
  className?: string;
  title?: string;
  disabled?: boolean;
  placeholder?: React.ReactNode;
  /** Panel at least this wide (px); defaults to the trigger's width. */
  minMenuWidth?: number;
  /** Where an option's hint goes: on a second line (default) or right-aligned on the same line. */
  hintPlacement?: 'below' | 'right';
}

/**
 * The app's select: a styled trigger and list instead of the operating
 * system's native dropdown. The list is rendered on top of the page (portal),
 * so a scrolling table or a clipped card cannot cut it, and it opens upward
 * when there is no room below. It follows the interface scale (CSS zoom).
 */
function Select<T extends string>({ value, options, onChange, size = 'standard', className = '', title, disabled, placeholder, minMenuWidth, hintPlacement = 'below' }: SelectProps<T>) {
  const [open, setOpen] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [place, setPlace] = useState<{ left: number; top: number; width: number; zoom: number; up: boolean } | null>(null);

  useLayoutEffect(() => {
    if (!open || !trigger.current) return;
    const rect = trigger.current.getBoundingClientRect();
    // Visual size over layout size = the zoom applied by ancestors (interface scale).
    const zoom = trigger.current.offsetWidth ? rect.width / trigger.current.offsetWidth : 1;
    const estimated = Math.min(320, options.length * 30 + 10) * zoom;
    const up = rect.bottom + estimated > window.innerHeight - 8 && rect.top > window.innerHeight - rect.bottom;
    setPlace({
      left: rect.left / zoom,
      top: (up ? rect.top : rect.bottom) / zoom,
      width: Math.max(rect.width / zoom, minMenuWidth ?? 0),
      zoom,
      up
    });
  }, [open, options.length, minMenuWidth]);

  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      const target = event.target as Node;
      if (trigger.current?.contains(target) || panel.current?.contains(target)) return;
      setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    const onScroll = (event: Event) => { if (!panel.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', () => setOpen(false), { once: true });
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [open]);

  const current = options.find(option => option.value === value);
  return (
    <>
      <button
        ref={trigger}
        type="button"
        disabled={disabled}
        title={title}
        onClick={event => { event.stopPropagation(); setOpen(o => !o); }}
        className={`${size === 'compact' ? TRIGGER_COMPACT : TRIGGER} disabled:cursor-default disabled:opacity-50 ${open ? 'border-amber-500/60' : ''} ${className}`}
      >
        <span className="truncate">{current ? current.label : placeholder ?? '—'}</span>
        <ChevronDown className={`h-3 w-3 shrink-0 text-slate-500 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && place && createPortal(
        <div
          ref={panel}
          // font-sans: the list is rendered outside the app's root, so it takes the
          // app font explicitly (otherwise the page default makes it look larger).
          className={`${MENU_PANEL} fixed z-[200] max-h-80 overflow-y-auto custom-scrollbar font-sans select-none`}
          style={{
            zoom: place.zoom,
            left: place.left,
            width: place.width,
            ...(place.up ? { bottom: window.innerHeight / place.zoom - place.top + 4 } : { top: place.top + 4 })
          }}
          onMouseDown={event => event.stopPropagation()}
        >
          {options.map(option => (
            <button
              key={option.value}
              type="button"
              onClick={() => { onChange(option.value); setOpen(false); }}
              className={`${menuItem(option.value === value, size === 'compact' ? 'sm' : 'md', option.hint && hintPlacement === 'below' ? 'stack' : 'row')} ${option.hint && hintPlacement === 'below' ? 'gap-0.5' : ''}`}
            >
              <span>{option.label}</span>
              {option.hint && (
                <span className={`${size === 'compact' ? 'text-[8px]' : 'text-[9px]'} ${hintPlacement === 'right' ? 'font-mono opacity-70' : 'font-bold'} normal-case ${option.value === value ? 'text-slate-900/80' : 'text-slate-500'}`}>{option.hint}</span>
              )}
            </button>
          ))}
        </div>,
        document.body
      )}
    </>
  );
}

export default Select;
