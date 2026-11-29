import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Copy, ExternalLink, Loader2, RotateCcw, X, Zap } from 'lucide-react';
import { buildAiPrompt, PROMPT_TEMPLATES, type MarketContext, type PortfolioReport, type PromptLang, type PromptTemplate } from '../domain/aiPrompt';
import { collectMarketContext, type ContextRequest } from '../services/aiContext';
import { usePersistentState } from './usePersistentState';
import { L, LANG, LOCALE } from '../i18n';

export type PromptScope = 'all' | 'active';

/** Chats the prompt can be pasted into; the desktop app opens only these addresses. */
export const AI_CHATS = [
  { id: 'chatgpt', label: 'ChatGPT', url: 'https://chatgpt.com/' },
  { id: 'claude', label: 'Claude', url: 'https://claude.ai/new' },
  { id: 'gemini', label: 'Gemini', url: 'https://gemini.google.com/app' },
] as const;

interface Props {
  onClose: () => void;
  /** Everything the market context needs; read once when the window opens. */
  context: ContextRequest;
  /** Reports of the portfolios in scope, computed by the workspace. */
  buildReports: (scope: PromptScope) => PortfolioReport[];
  activePortfolio: number;
  portfolioCount: number;
}

const BTN = 'flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[9px] font-black uppercase tracking-widest transition-colors disabled:opacity-40';

async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    const area = document.createElement('textarea');
    area.value = text;
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  }
}

const openChat = (id: string, url: string) => {
  if (window.desktopAPI?.openChat) void window.desktopAPI.openChat(id);
  else window.open(url, '_blank', 'noopener,noreferrer');
};

const AiPromptModal: React.FC<Props> = ({ onClose, context, buildReports, activePortfolio, portfolioCount }) => {
  const [prefs, setPrefs] = usePersistentState('ai_prompt', { template: 'risk' as PromptTemplate, lang: LANG as PromptLang, scope: 'all' as PromptScope });
  const [market, setMarket] = useState<MarketContext | null>(null);
  const [progress, setProgress] = useState<[number, number]>([0, 0]);
  const [edited, setEdited] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const contextRef = useRef(context);

  useEffect(() => {
    let live = true;
    void collectMarketContext(contextRef.current, (done, total) => { if (live) setProgress([done, total]); })
      .then(result => { if (live) setMarket(result); });
    return () => { live = false; };
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const scope: PromptScope = portfolioCount > 1 ? prefs.scope : 'all';
  // Reports are computed once per scope while the window is open: the prompt
  // describes the position as it was when the window was opened.
  const reports = useMemo(() => buildReports(scope), [scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const generated = useMemo(() => (market ? buildAiPrompt({ market, portfolios: reports }, prefs.template, prefs.lang) : ''), [market, reports, prefs.template, prefs.lang]);
  const text = edited ?? generated;

  const set = (patch: Partial<typeof prefs>) => { setPrefs(p => ({ ...p, ...patch })); setEdited(null); };
  const copy = async () => {
    if (!text) return false;
    const ok = await copyText(text);
    if (ok) { setCopied(true); window.setTimeout(() => setCopied(false), 1600); }
    return ok;
  };

  const chip = (on: boolean) => `rounded-md border px-2.5 py-1 text-[9px] font-black uppercase tracking-wider transition-colors ${on ? 'border-emerald-500/50 bg-emerald-500/10 text-emerald-300' : 'border-slate-800 text-slate-500 hover:text-slate-300'}`;

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-950/80 p-6 backdrop-blur-sm animate-in fade-in duration-200" onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="flex h-full max-h-[860px] w-full max-w-5xl flex-col rounded-2xl border border-slate-800 bg-slate-900 shadow-2xl">
        <div className="flex items-center gap-3 border-b border-slate-800 px-5 py-3">
          <Zap className="h-4 w-4 text-emerald-400" />
          <div className="flex-1">
            <div className="text-[12px] font-black uppercase tracking-widest text-emerald-400">{L('AI Analysis', 'ИИ-анализ')}</div>
            <div className="text-[9px] text-slate-500">{L('A ready prompt for a chat with an AI: copy it and paste into ChatGPT, Claude, Gemini or another chat. The app sends nothing anywhere.', 'Готовый запрос для чата с ИИ: скопируйте и вставьте в ChatGPT, Claude, Gemini или другой чат. Программа ничего никуда не отправляет.')}</div>
          </div>
          <button onClick={onClose} className="text-slate-500 hover:text-slate-200" title={L('Close (Esc)', 'Закрыть (Esc)')}><X className="h-5 w-5" /></button>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-b border-slate-800 px-5 py-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="mr-1 text-[8px] font-black uppercase tracking-widest text-slate-500">{L('Prompt', 'Запрос')}</span>
            {PROMPT_TEMPLATES.map(t => (
              <button key={t.id} onClick={() => set({ template: t.id })} className={chip(prefs.template === t.id)}>{L(t.en, t.ru)}</button>
            ))}
          </div>
          {portfolioCount > 1 && (
            <div className="flex items-center gap-1.5">
              <span className="mr-1 text-[8px] font-black uppercase tracking-widest text-slate-500">{L('Portfolios', 'Портфели')}</span>
              <button onClick={() => set({ scope: 'all' })} className={chip(scope === 'all')}>{L('All', 'Все')}</button>
              <button onClick={() => set({ scope: 'active' })} className={chip(scope === 'active')}>{L('Active', 'Активный')} P{activePortfolio}</button>
            </div>
          )}
          <div className="flex items-center gap-1.5">
            <span className="mr-1 text-[8px] font-black uppercase tracking-widest text-slate-500">{L('Language', 'Язык')}</span>
            <button onClick={() => set({ lang: 'ru' })} className={chip(prefs.lang === 'ru')}>RU</button>
            <button onClick={() => set({ lang: 'en' })} className={chip(prefs.lang === 'en')}>EN</button>
          </div>
        </div>

        <div className="relative min-h-0 flex-1 px-5 py-3">
          {!market ? (
            <div className="flex h-full items-center justify-center gap-2 text-[10px] text-slate-500">
              <Loader2 className="h-4 w-4 animate-spin" />
              {L('Collecting market data', 'Собираю рыночные данные')}{progress[1] ? ` · ${L('chains', 'цепочки')} ${progress[0]}/${progress[1]}` : ''}…
            </div>
          ) : (
            <textarea
              value={text}
              onChange={e => setEdited(e.target.value)}
              spellCheck={false}
              className="h-full w-full resize-none select-text rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[10px] leading-relaxed text-slate-300 outline-none focus:border-emerald-500/50"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 px-5 py-3">
          <button onClick={() => void copy()} disabled={!text} className={`${BTN} border-emerald-500/40 bg-emerald-500/10 text-emerald-300 hover:bg-emerald-500/20`}>
            {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? L('Copied', 'Скопировано') : L('Copy', 'Копировать')}
          </button>
          {AI_CHATS.map(chat => (
            <button key={chat.id} disabled={!text} onClick={async () => { await copy(); openChat(chat.id, chat.url); }}
              title={L(`Copy the prompt and open ${chat.label} in the browser — paste it into the chat (Ctrl+V)`, `Скопировать запрос и открыть ${chat.label} в браузере — вставьте запрос в чат (Ctrl+V)`)}
              className={`${BTN} border-slate-700 text-slate-400 hover:border-slate-500 hover:text-slate-200`}>
              <ExternalLink className="h-3 w-3" />{chat.label}
            </button>
          ))}
          {edited !== null && (
            <button onClick={() => setEdited(null)} title={L('Restore the generated prompt text', 'Вернуть сформированный текст запроса')} className={`${BTN} border-slate-700 text-amber-400 hover:text-amber-300`}>
              <RotateCcw className="h-3 w-3" />{L('Reset edits', 'Сбросить правки')}
            </button>
          )}
          <div className="ml-auto text-right text-[9px] leading-snug text-slate-500">
            {text ? `${text.length.toLocaleString(LOCALE)} ${L('characters', 'символов')} · ` : ''}{L('Data delayed up to ~15 min, model estimates.', 'Данные с задержкой до ~15 мин, оценки по модели.')}<br />{L('The AI answer is not trading advice.', 'Ответ ИИ — не торговая рекомендация.')}
          </div>
        </div>
      </div>
    </div>
  );
};

export default AiPromptModal;
