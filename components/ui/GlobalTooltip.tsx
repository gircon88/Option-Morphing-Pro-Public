import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

/**
 * The app's hover hints. Every `title` attribute in the app is shown here, in
 * the app's style, instead of the operating system's yellow tooltip: on hover
 * the title moves to `data-tip` (so the native one never appears) and this
 * panel shows it after a short delay. A multi-line hint shows its first line as
 * a heading. Hidden on scroll, click, leaving the element or the window.
 */
const DELAY_MS = 350;

interface Tip { text: string; rect: DOMRect; zoom: number }

const GlobalTooltip: React.FC = () => {
  const [tip, setTip] = useState<Tip | null>(null);
  const [place, setPlace] = useState<{ left: number; top: number } | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  useEffect(() => {
    let timer = 0;
    let current: HTMLElement | null = null;
    const hide = () => { window.clearTimeout(timer); current = null; setTip(null); };
    const over = (event: MouseEvent) => {
      const target = event.target as Element | null;
      const el = (target && 'closest' in target ? target.closest('[title],[data-tip]') : null) as HTMLElement | null;
      if (el === current) return;
      hide();
      if (!el) return;
      const title = el.getAttribute('title');
      if (title) { el.setAttribute('data-tip', title); el.removeAttribute('title'); }
      const text = el.getAttribute('data-tip');
      if (!text || !text.trim()) return;
      current = el;
      timer = window.setTimeout(() => {
        if (current !== el || !el.isConnected) return;
        const rect = el.getBoundingClientRect();
        const zoom = el.offsetWidth ? rect.width / el.offsetWidth : 1;
        setTip({ text, rect, zoom: Number.isFinite(zoom) && zoom > 0 ? zoom : 1 });
      }, DELAY_MS);
    };
    document.addEventListener('mouseover', over);
    document.addEventListener('mousedown', hide, true);
    window.addEventListener('scroll', hide, true);
    window.addEventListener('blur', hide);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('mouseover', over);
      document.removeEventListener('mousedown', hide, true);
      window.removeEventListener('scroll', hide, true);
      window.removeEventListener('blur', hide);
    };
  }, []);

  // Below the element, or above it when there is no room; kept inside the window.
  useLayoutEffect(() => {
    if (!tip || !panel.current) { setPlace(null); return; }
    const box = panel.current.getBoundingClientRect();
    const gap = 6;
    let top = tip.rect.bottom + gap;
    if (top + box.height > window.innerHeight - 4) top = Math.max(4, tip.rect.top - gap - box.height);
    const left = Math.min(Math.max(4, tip.rect.left), window.innerWidth - box.width - 4);
    setPlace({ left, top });
  }, [tip]);

  if (!tip) return null;
  const [head, ...rest] = tip.text.split('\n');
  const multi = rest.length > 0;
  return createPortal(
    <div
      ref={panel}
      style={{ position: 'fixed', left: place ? place.left / tip.zoom : -9999, top: place ? place.top / tip.zoom : -9999, zoom: tip.zoom, zIndex: 1000 }}
      className="pointer-events-none max-w-[340px] rounded-lg border border-slate-700 bg-slate-900/95 px-3 py-2 font-sans text-[12px] leading-snug text-slate-300 shadow-2xl ring-1 ring-black/30 backdrop-blur"
    >
      {multi ? <div className="mb-1 text-[11px] font-black uppercase tracking-wider text-amber-500">{head}</div> : <div>{head}</div>}
      {rest.map((line, i) => (line.trim() ? <p key={i} className={`whitespace-pre-line ${/^(Strategy|Стратегия|Как использовать)\b/i.test(line) ? 'mt-1.5 text-emerald-300' : 'mt-0.5'}`}>{line}</p> : null))}
    </div>,
    document.body,
  );
};

export default GlobalTooltip;
