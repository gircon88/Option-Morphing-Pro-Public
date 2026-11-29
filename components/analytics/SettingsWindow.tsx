import React, { useEffect, useState } from 'react';
import Select from '../ui/Select';
import NumberInput from '../NumberInput';
import ToolShell from './ToolShell';
import { InspectorPanel } from './MarketDataInspector';
import { L } from '../../i18n';

const input = 'mt-1 w-full rounded-lg border border-slate-800 bg-slate-950 px-3 py-2 font-mono text-xs text-slate-300 outline-none focus:border-amber-500';

const SettingsWindow: React.FC = () => {
  const [settings, setSettings] = useState<DesktopSettings | null>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    void window.desktopAPI?.getSettings().then(setSettings);
  }, []);
  if (!window.desktopAPI) return <ToolShell title={L('Settings', 'Настройки')} subtitle={L('Desktop integrations', 'Интеграции приложения')}><div className="rounded-xl border border-slate-800 p-10 text-center text-slate-500">{L('Desktop settings are available in the portable application.', 'Настройки доступны в настольном приложении.')}</div><div className="mt-5"><InspectorPanel collapsible /></div></ToolShell>;
  if (!settings) return <ToolShell title={L('Settings', 'Настройки')} subtitle={L('Loading portable configuration', 'Загрузка конфигурации')}><div /></ToolShell>;
  const save = async () => { setSettings(await window.desktopAPI!.updateSettings(settings)); setMessage(L(`Saved ${new Date().toLocaleTimeString([], { hour12: false })}`, `Сохранено ${new Date().toLocaleTimeString([], { hour12: false })}`)); };
  const updateIbkr = (patch: Partial<DesktopSettings['ibkr']>) => setSettings({...settings,ibkr:{...settings.ibkr,...patch}});
  const act = async (operation: () => Promise<unknown>) => { try { setMessage(L('Working…', 'Выполняется…')); await window.desktopAPI!.updateSettings(settings); await operation(); setMessage(L('Completed', 'Готово')); } catch (error) { setMessage(error instanceof Error ? error.message : String(error)); } };

  return (
    <ToolShell
      title={L('Settings', 'Настройки')}
      subtitle={L('Portable integrations and isolated optional components', 'Интеграции и необязательные компоненты')}
      actions={<div className="flex items-center gap-3"><span className="text-[9px] font-bold text-emerald-500/80">{message}</span><button onClick={save} className="rounded-lg bg-amber-500 px-4 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-950 hover:bg-amber-400 active:scale-95">{L('Save settings', 'Сохранить настройки')}</button></div>}
    >
      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-2xl border border-slate-800 bg-slate-900/50 p-5"><h2 className="text-xs font-black uppercase tracking-widest text-amber-500">IBKR Client Portal Gateway</h2><Toggle label={L('Enable IBKR', 'Включить IBKR')} checked={settings.ibkr.enabled} set={value => updateIbkr({enabled:value})}/><label className="mt-4 block text-[9px] font-black uppercase text-slate-500">{L('Extracted Gateway directory', 'Папка распакованного шлюза')}<div className="flex gap-2"><input value={settings.ibkr.gatewayPath} onChange={event => updateIbkr({gatewayPath:event.target.value})} className={input}/><button onClick={() => act(async () => updateIbkr({gatewayPath:await window.desktopAPI!.pickDirectory()}))} className="mt-1 rounded-lg border border-slate-700 px-3 text-xs">{L('Browse', 'Обзор')}</button></div></label><label className="mt-3 block text-[9px] font-black uppercase text-slate-500">{L('Gateway port', 'Порт шлюза')}<NumberInput integer min={1} max={65535} value={settings.ibkr.port} onValueChange={port => updateIbkr({port})} className={input}/></label><label className="mt-3 block text-[9px] font-black uppercase text-slate-500">{L('Mode', 'Режим')}<div className="mt-1"><Select value={settings.ibkr.mode} onChange={mode => updateIbkr({mode})} options={[{ value: 'paper', label: L('Paper', 'Учебный') }, { value: 'live', label: L('Live', 'Реальный') }]} /></div></label><p className="mt-5 text-xs leading-6 text-slate-500">{L('Credentials are entered only in the official Gateway browser page. The application never stores the IBKR password.', 'Учётные данные вводятся только на официальной странице шлюза в браузере. Приложение никогда не хранит пароль IBKR.')}</p></section>
      </div>
      <div className="mt-5"><InspectorPanel collapsible /></div>
    </ToolShell>
  );
};

const Toggle: React.FC<{label:string;checked:boolean;set:(value:boolean)=>void}> = ({label,checked,set}) => <label className="mt-4 flex items-center justify-between text-[9px] font-black uppercase text-slate-400"><span>{label}</span><input type="checkbox" checked={checked} onChange={event => set(event.target.checked)} className="h-4 w-4 accent-amber-500"/></label>;
export default SettingsWindow;
