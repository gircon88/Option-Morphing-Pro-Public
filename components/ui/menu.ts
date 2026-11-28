/**
 * One look for every dropdown panel and its items — the source and Tools menus,
 * the chart controls, the ticker history, the refresh interval, the strike
 * filter and every Select. Change it here, it changes everywhere.
 */
export const MENU_PANEL = 'rounded-lg border border-slate-800 bg-slate-900 p-1 shadow-2xl ring-1 ring-black/20';
export const MENU_TITLE = 'px-2 pb-1 pt-1.5 text-[8px] font-black uppercase tracking-widest text-slate-500';
const MENU_ITEM_BASE = 'flex w-full gap-2 rounded px-2 py-1.5 text-left font-black uppercase transition-colors';
export const MENU_ITEM_IDLE = 'text-slate-300 hover:bg-slate-800 hover:text-slate-100';
export const MENU_ITEM_ACTIVE = 'bg-amber-500 text-slate-950';

/**
 * A menu item. `size` matches the font of the field the menu opens from:
 * 'md' for 10px fields (chart controls, standard selects), 'sm' for 9px ones
 * (table cells, header pills, the strike filter). `stack` puts a hint line
 * under the label; items are always left-aligned.
 */
export const menuItem = (active: boolean, size: 'md' | 'sm' = 'md', layout: 'row' | 'stack' = 'row') =>
  `${MENU_ITEM_BASE} ${size === 'sm' ? 'text-[9px]' : 'text-[10px]'} ${layout === 'row' ? 'items-center justify-between' : 'flex-col items-start justify-start'} ${active ? MENU_ITEM_ACTIVE : MENU_ITEM_IDLE}`;

/** Trigger buttons: standard field size and compact (table cells). */
export const TRIGGER = 'flex w-full items-center justify-between gap-2 rounded-lg border border-slate-800 bg-slate-950 px-3 py-1.5 text-[10px] font-black uppercase text-slate-200 transition-colors hover:border-amber-500/50 focus:border-amber-500 outline-none';
export const TRIGGER_COMPACT = 'flex w-full items-center justify-between gap-1 rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[9px] font-black uppercase text-slate-300 transition-colors hover:border-amber-500/50 focus:border-amber-500 outline-none';
