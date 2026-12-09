import React, { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, RefreshCw, X } from 'lucide-react';
import { ibkr, IbkrGatewayCheck } from '../services/ibkrService';
import { L } from '../i18n';

const DOWNLOAD_URL = 'https://www.interactivebrokers.com/docs/web-api/api/web-api/quick-start';

/** The gateway's readiness (folder, Java, port), refreshed on demand. */
export function useIbkrCheck(active = true) {
  const [check, setCheck] = useState<IbkrGatewayCheck | null>(null);
  const [checking, setChecking] = useState(false);
  const refresh = useCallback(async () => {
    setChecking(true);
    try { setCheck(await ibkr.checkGateway()); } finally { setChecking(false); }
  }, []);
  useEffect(() => { if (active) void refresh(); }, [active, refresh]);
  return { check, checking, refresh };
}

const openDownload = () => {
  if (window.desktopAPI?.ibkr.openDownload) void window.desktopAPI.ibkr.openDownload();
  else window.open(DOWNLOAD_URL, '_blank', 'noopener');
};

export const IbkrDownloadLink: React.FC = () => (
  <button type="button" onClick={openDownload} className="inline-flex items-center gap-1 text-amber-500 underline-offset-2 hover:underline">
    {L('Official Client Portal Gateway (interactivebrokers.com)', 'Официальный Client Portal Gateway (interactivebrokers.com)')}
    <ExternalLink className="h-3 w-3" />
  </button>
);

/** How to get and set up the gateway, step by step. */
export const IbkrInstructions: React.FC = () => (
  <div className="text-xs leading-6 text-slate-400">
    <ol className="list-decimal space-y-1 pl-5">
      <li>{L('Check Java: run ', 'Проверьте Java: выполните в командной строке ')}<code className="text-slate-300">java -version</code>{L('. If it is not found, install Java (the installer link is on the same IBKR page) or set its folder in the Java field of the settings.', '. Если команда не найдена, установите Java (ссылка на установщик есть на той же странице IBKR) или укажите её папку в поле Java в настройках.')}</li>
      <li>{L('Download the gateway: on the page linked below, step 3 “Download the Client Portal Gateway” → Download. You get ', 'Скачайте шлюз: на странице по ссылке ниже шаг 3 «Download the Client Portal Gateway» → Download. Скачается ')}<code className="text-slate-300">clientportal.gw.zip</code>.</li>
      <li>{L('Extract it to a permanent folder, e.g. ', 'Распакуйте в постоянную папку, например ')}<code className="text-slate-300">C:\IBKR\clientportal.gw</code>{L(' — it holds bin, build, dist, doc, root.', ' — внутри будут папки bin, build, dist, doc, root.')}</li>
      <li>{L('Select that folder in “Extracted Gateway directory” in the settings (Browse saves it at once). You do not run bin\\run.bat yourself: the app starts the gateway and opens the IBKR sign-in page once it is up (10–30 s).', 'Укажите эту папку в поле «Папка распакованного шлюза» в настройках (кнопка «Обзор» сохраняет сразу). Запускать bin\\run.bat вручную не нужно: приложение само запустит шлюз и откроет страницу входа IBKR, когда он поднимется (10–30 с).')}</li>
      <li>{L('Sign in and confirm 2FA on that page. The Web API works with IBKR Pro accounts only; US option quotes need an OPRA market data subscription.', 'Войдите и подтвердите 2FA на этой странице. Web API работает только со счетами IBKR Pro; для котировок опционов США нужна подписка на данные OPRA.')}</li>
    </ol>
    <div className="mt-2"><IbkrDownloadLink /></div>
  </div>
);

const Row: React.FC<{ ok: boolean; label: string; detail?: string }> = ({ ok, label, detail }) => (
  <div className="flex items-start gap-2 text-xs">
    {ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-500" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-500" />}
    <span className={ok ? 'text-slate-300' : 'text-slate-400'}>{label}{detail ? <span className="ml-1 break-all font-mono text-[10px] text-slate-500">{detail}</span> : null}</span>
  </div>
);

/** Folder and Java found or not, with a re-check button. */
export const IbkrChecklist: React.FC<{ check: IbkrGatewayCheck | null; checking: boolean; onRefresh: () => void }> = ({ check, checking, onRefresh }) => (
  <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3">
    <div className="mb-2 flex items-center justify-between text-[9px] font-black uppercase tracking-widest text-slate-500">
      <span>{L('Gateway readiness', 'Готовность шлюза')}</span>
      <button type="button" onClick={onRefresh} disabled={checking} className="flex items-center gap-1 hover:text-slate-200 disabled:opacity-50"><RefreshCw className={`h-3 w-3 ${checking ? 'animate-spin' : ''}`} />{L('Check', 'Проверить')}</button>
    </div>
    {!check ? <div className="text-xs text-slate-500">{checking ? L('Checking…', 'Проверка…') : L('Gateway status is available in the desktop app.', 'Состояние шлюза доступно в настольном приложении.')}</div> : <div className="space-y-1.5">
      <Row ok={check.folder} label={check.folder ? L('Gateway folder', 'Папка шлюза') : L('Gateway folder not set or not a clientportal.gw folder', 'Папка шлюза не указана или это не папка clientportal.gw')} detail={check.gatewayPath} />
      <Row ok={check.java} label={check.java ? L('Java', 'Java') : L('Java not found', 'Java не найдена')} detail={check.java ? check.javaVersion : check.javaPath} />
      <Row ok label={L('Port', 'Порт')} detail={`${check.port}${check.running ? L(' · gateway running', ' · шлюз запущен') : ''}`} />
    </div>}
  </div>
);
