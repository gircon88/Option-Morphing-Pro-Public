import React from 'react';
import { MENU_PANEL, menuItem } from './ui/menu';
import { Activity, ChevronDown, Globe, Zap } from 'lucide-react';
import { DataSource } from '../types';
import { useDropdown } from './useDropdown';
import { L } from '../i18n';

const SOURCES = [
  [DataSource.MANUAL, L('Public Feed', 'Публичные данные'), Activity],
  [DataSource.IBKR, L('IBKR Direct', 'IBKR напрямую'), Zap]
] as const;

const NOTES: Partial<Record<DataSource, string>> = {
  [DataSource.MANUAL]: L('CBOE / Yahoo public feeds, refreshed on the timer', 'Публичные данные CBOE / Yahoo, обновляются по таймеру'),
  [DataSource.IBKR]: L('Your IBKR Client Portal Gateway session', 'Ваша сессия IBKR Client Portal Gateway')
};

const DataHubMenu: React.FC<{ value: DataSource; onChange: (source: DataSource) => void }> = ({ value, onChange }) => {
  const label = SOURCES.find(([source]) => source === value)?.[1] || L('Data Hub', 'Источник данных');
  const menu = useDropdown();
  return (
    <div className="relative" ref={menu.ref}>
      <button
        onClick={menu.toggle}
        aria-expanded={menu.open}
        className={`flex items-center gap-2 rounded-full border bg-slate-950 px-3 py-1.5 text-[9px] font-black uppercase tracking-widest hover:border-amber-500/50 hover:text-amber-500 ${menu.open ? 'border-amber-500/50 text-amber-500' : 'border-slate-800 text-slate-400'}`}
      >
        <Globe className="h-3.5 w-3.5" /> {label} <ChevronDown className={`h-3 w-3 opacity-60 transition-transform ${menu.open ? 'rotate-180' : ''}`} />
      </button>
      {menu.open && (
        <div className={`${MENU_PANEL} absolute right-0 top-full z-[80] mt-2 w-52`}>
          {SOURCES.map(([source, sourceLabel, Icon]) => (
            <button key={source} title={NOTES[source]} onClick={() => { menu.setOpen(false); onChange(source); }} className={menuItem(value === source, 'sm')}>
              {sourceLabel}<Icon className="h-3.5 w-3.5 opacity-60" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

export default DataHubMenu;
