import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, ArrowRight, ChevronDown, ChevronRight, Image as ImageIcon, Loader2, Plus, Replace, RotateCcw, Search } from 'lucide-react';
import catalogJson from '../../strategies/catalog.json';
import { strategyImageUrl } from '../../strategies/images';
const helpText = '';
import { OptionType, type OptionChainData } from '../../types';
import type { ChainIdentity } from '../../domain/chainIdentity';
import { daysToExpiration } from '../../domain/dates';
import { formatNumber } from '../../domain/numberFormat';
import {
  EMPTY_FILTER,
  buildStrategy,
  creationLines,
  flag,
  greekSign,
  isBuildable,
  matchesFilter,
  modelShape,
  netCost,
  parseVariantLegs,
  pickStrategyExpirations,
  previewCurves,
  strategyPlan,
  volatilityStance,
  type BuiltLeg,
  type CatalogFilter,
  type CatalogGeneralSheet,
  type CatalogLine,
  type CatalogStrategy,
  type PreviewPricer,
  type StrategyCatalogData,
  type StrategyPlan,
} from '../../domain/strategyCatalog';
import NumberInput from '../NumberInput';
import Select from '../ui/Select';
import Checkbox from '../ui/Checkbox';
import { MiniPayoff, PayoffPreview } from './PayoffPreview';
import { usePersistentState } from '../usePersistentState';
import { PORTFOLIO_COLORS, PORTFOLIO_IDS } from '../../domain/portfolioGroups';
import { L, isRu } from '../../i18n';
import { englishHaystack, tx, variantLabel, variantNote, warningText } from './catalogText';

const catalog = catalogJson as unknown as StrategyCatalogData;

/** A board the catalog builds on, with the identity it was fetched for. */
export interface StrategyBoard {
  chain: OptionChainData;
  identity: ChainIdentity;
}

export type StrategyApplyMode = 'replace' | 'add';

export interface StrategyCatalogProps {
  /** The ticker the workspace is on. */
  symbol: string;
  /** Ticker and source: boards are cached and rebuilt per scope. */
  scope: string;
  spot: number | null;
  availableExpirations: string[];
  /** The board of one expiration of the current ticker, or null. */
  loadBoard: (expiration: string) => Promise<StrategyBoard | null>;
  /** Model value per share (the workspace's model, IV, rate and dividend). */
  pricer: PreviewPricer;
  /** Model delta per share. */
  modelDelta: (type: OptionType, strike: number, expiration: string) => number;
  /** Legs in the current position. */
  positionLegs: number;
  /**
   * Puts the legs into portfolio `portfolio` (1–4): 'replace' swaps that
   * portfolio's legs for them, 'add' adds them. False when the boards are no
   * longer the ticker's.
   */
  onApply: (legs: BuiltLeg[], boards: StrategyBoard[], mode: StrategyApplyMode, portfolio: number) => boolean;
}

type View = 'catalog' | 'help' | string;

const PLANS = new Map<number, StrategyPlan>(catalog.strategies.map(s => [s.no, strategyPlan(s, catalog.strategies)]));
const planOf = (no: number) => PLANS.get(no)!;

const SHAPES = new Map<number, number[] | null>();
const shapeOf = (no: number) => {
  if (!SHAPES.has(no)) {
    const plan = planOf(no);
    const variant = plan.variants.find(v => v.legs && v.legs.length);
    SHAPES.set(no, variant ? modelShape(plan, variant) : null);
  }
  return SHAPES.get(no) ?? null;
};

/** Boards fetched for previews, reused for a minute (switching strategies does not refetch). */
const BOARD_CACHE = new Map<string, { board: StrategyBoard; at: number }>();
const BOARD_TTL_MS = 60_000;

async function cachedBoard(load: StrategyCatalogProps['loadBoard'], symbol: string, exp: string, fresh: boolean) {
  const key = `${symbol}|${exp}`;
  const hit = BOARD_CACHE.get(key);
  if (!fresh && hit && Date.now() - hit.at < BOARD_TTL_MS) return hit.board;
  const board = await load(exp).catch(() => null);
  if (board) BOARD_CACHE.set(key, { board, at: Date.now() });
  return board;
}

const cleanName = (s: CatalogStrategy) => tx(s.overview.name || s.title).replace(/\s+/g, ' ').trim();

const LABEL = 'text-[8px] font-black uppercase tracking-widest text-slate-500';
const CHIP = 'rounded-md border px-2 py-0.5 text-[9px] font-bold transition-colors';
const chip = (on: boolean) => `${CHIP} ${on ? 'border-amber-500 bg-amber-500/15 text-amber-400' : 'border-slate-800 bg-slate-950 text-slate-400 hover:border-slate-600 hover:text-slate-200'}`;

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter(v => v !== value) : [...list, value];
}

const GREEKS = [['delta', 'Δ'], ['gamma', 'Γ'], ['theta', 'Θ'], ['vega', 'V']] as const;
const SIGN_CYCLE: Array<'+' | '-' | '0' | undefined> = [undefined, '+', '-', '0'];

// ------------------------------------------------------------------ filters + list

const Filters: React.FC<{ filter: CatalogFilter; onChange: (f: CatalogFilter) => void; shown: number }> = ({ filter, onChange, shown }) => {
  const set = (patch: Partial<CatalogFilter>) => onChange({ ...filter, ...patch });
  const group = (title: string, children: React.ReactNode) => (
    <div className="flex flex-wrap items-center gap-1">
      <span className={`${LABEL} w-[108px] shrink-0`}>{title}</span>
      {children}
    </div>
  );
  const active = JSON.stringify(filter) !== JSON.stringify(EMPTY_FILTER);
  return (
    <div className="flex flex-col gap-1.5 border-b border-slate-800 p-3">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-500" />
        <input
          value={filter.query}
          onChange={e => set({ query: e.target.value })}
          placeholder={L('Search: name, №, condition', 'Поиск: название, №, условие')}
          className="w-full rounded-lg border border-slate-800 bg-slate-950 py-1.5 pl-7 pr-2 text-[10px] text-slate-200 outline-none placeholder:text-slate-600 focus:border-amber-500"
        />
      </div>
      {group(L('Direction', 'Направление'), ([['long', L('Long', 'Лонг')], ['short', L('Short', 'Шорт')], ['sideways', L('Sideways', 'Боковик')]] as const).map(([k, l]) => (
        <button key={k} className={chip(filter.direction.includes(k))} onClick={() => set({ direction: toggle(filter.direction, k) })}>{l}</button>
      )))}
      {group(L('Horizon', 'Горизонт'), ([['shortTerm', L('Short-term', 'Краткоср.')], ['longTerm', L('Long-term', 'Долгоср.')]] as const).map(([k, l]) => (
        <button key={k} className={chip(filter.horizon.includes(k))} onClick={() => set({ horizon: toggle(filter.horizon, k) })}>{l}</button>
      )))}
      {group(L('Options', 'Опционы'), ([['call', 'Call'], ['put', 'Put']] as const).map(([k, l]) => (
        <button key={k} className={chip(filter.options.includes(k))} onClick={() => set({ options: toggle(filter.options, k) })}>{l}</button>
      )))}
      {group(L('Volatility', 'Волатильн.'), (['Покупка', 'Продажа'] as const).map(k => (
        <button key={k} className={chip(filter.volatility.includes(k))} onClick={() => set({ volatility: toggle(filter.volatility, k) })}>{k === 'Покупка' ? L('Buy', 'Покупка') : L('Sell', 'Продажа')}</button>
      )))}
      {group(L('Greeks', 'Греки'), GREEKS.map(([k, l]) => {
        const sign = filter.greeks[k];
        const next = SIGN_CYCLE[(SIGN_CYCLE.indexOf(sign) + 1) % SIGN_CYCLE.length];
        return (
          <button
            key={k}
            title={L('Click: + → − → 0 → any', 'Щелчок: + → − → 0 → любой')}
            className={`${chip(!!sign)} min-w-[34px] font-mono`}
            onClick={() => set({ greeks: { ...filter.greeks, [k]: next } })}
          >
            {l}{sign === '-' ? '−' : sign ?? ''}
          </button>
        );
      }))}
      <div className="mt-0.5 flex items-center justify-between">
        <label className="flex cursor-pointer items-center gap-1.5 text-[9px] font-bold text-slate-400">
          <Checkbox checked={filter.buildableOnly} onChange={v => set({ buildableOnly: v })} className="!mx-0" />
          {L('Buildable only', 'Только собираемые')}
        </label>
        <div className="flex items-center gap-2">
          <span className="text-[9px] text-slate-500">{shown} {L('of', 'из')} {catalog.strategies.length}</span>
          {active && (
            <button onClick={() => onChange(EMPTY_FILTER)} className="flex items-center gap-1 text-[9px] font-bold text-slate-500 hover:text-amber-500" title={L('Reset filters', 'Сбросить фильтры')}>
              <RotateCcw className="h-3 w-3" /> {L('Reset', 'Сброс')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

const ListIcon: React.FC<{ strategy: CatalogStrategy }> = ({ strategy }) => {
  const shape = shapeOf(strategy.no);
  if (shape) return <MiniPayoff values={shape} />;
  const thumb = strategyImageUrl(strategy.overview.thumb);
  return thumb
    ? <img src={thumb} alt="" className="h-[22px] w-[54px] shrink-0 rounded-sm bg-white object-contain" />
    : <div className="h-[22px] w-[54px] shrink-0 rounded-sm border border-dashed border-slate-800" />;
};

// ------------------------------------------------------------------ text

const isUrl = (s: string) => /^https?:\/\/\S+$/.test(s.trim());

const Line: React.FC<{ line: CatalogLine; mono?: boolean }> = ({ line, mono }) => {
  if (Array.isArray(line)) {
    return (
      <div className="grid gap-x-4 gap-y-0.5 text-[10px] text-slate-300" style={{ gridTemplateColumns: `repeat(${line.length}, minmax(0, 1fr))` }}>
        {line.map((cell, i) => <span key={i} className={i === 0 ? 'text-slate-200' : ''}>{tx(cell)}</span>)}
      </div>
    );
  }
  if (isUrl(line)) return <a href={line} target="_blank" rel="noreferrer" className="text-[10px] text-sky-400 underline">{line}</a>;
  return <p className={`whitespace-pre-wrap text-[10px] leading-relaxed text-slate-300 ${mono ? 'font-mono' : ''}`}>{tx(line)}</p>;
};

const EffectPanel: React.FC<{ strategy: CatalogStrategy }> = ({ strategy }) => {
  const blocks: { title: string; lines: string[] }[] = [];
  const greeks: [string, string][] = [];
  let current: { title: string; lines: string[] } | null = null;
  for (const row of strategy.effect) {
    if (row.length > 1) { greeks.push([row[0], row[1]]); continue; }
    const text = row[0];
    if (['Прибыль', 'Убыток', 'Греки'].includes(text)) {
      current = text === 'Греки' ? null : { title: text, lines: [] };
      if (current) blocks.push(current);
      continue;
    }
    if (current) current.lines.push(text);
    else blocks.push((current = { title: '', lines: [text] }));
  }
  if (!blocks.length && !greeks.length) return null;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="flex flex-col gap-2">
        {blocks.map((b, i) => (
          <div key={i}>
            {b.title && <div className={`text-[9px] font-black uppercase tracking-widest ${b.title === 'Прибыль' ? 'text-emerald-500' : b.title === 'Убыток' ? 'text-rose-500' : 'text-slate-400'}`}>{tx(b.title)}</div>}
            {b.lines.map((l, j) => <p key={j} className="text-[10px] leading-relaxed text-slate-300">{tx(l)}</p>)}
          </div>
        ))}
      </div>
      {greeks.length > 0 && (
        <table className="h-fit w-full text-[10px]">
          <tbody>
            {greeks.map(([k, v]) => (
              <tr key={k} className="border-b border-slate-800/60">
                <td className="py-0.5 pr-2 text-slate-400">{tx(k)}</td>
                <td className={`py-0.5 text-right font-bold ${v === '+' || v.startsWith('Положит') ? 'text-emerald-400' : v === '-' || v.startsWith('Отрицат') ? 'text-rose-400' : 'text-slate-200'}`}>{v === '-' ? '−' : tx(v)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
};

const Sections: React.FC<{ strategy: CatalogStrategy; hidden?: Set<string> }> = ({ strategy, hidden }) => (
  <div className="flex flex-col gap-3">
    {strategy.sections.map((section, i) => {
      const effect = section.title.startsWith('Эффект');
      // «Создание»: the variants are listed in the build panel above; the rest of the text stays.
      const lines = section.title.startsWith('Создание') && hidden ? section.lines.filter(l => !(typeof l === 'string' && hidden.has(l))) : section.lines;
      if (section.title.startsWith('Создание') && hidden && !lines.length) return null;
      if (!effect && !section.lines.length && section.level > 1) return null;
      return (
        <section key={i} className={section.level > 1 ? 'pl-3' : ''}>
          {section.title && (
            <h4 className={section.level > 1 ? 'mb-0.5 text-[10px] font-bold text-slate-200' : 'mb-1 border-b border-slate-800 pb-0.5 text-[9px] font-black uppercase tracking-widest text-amber-500'}>
              {tx(section.title)}
            </h4>
          )}
          {effect ? <EffectPanel strategy={strategy} /> : (
            <div className="flex flex-col gap-0.5">
              {lines.map((line, j) => <Line key={j} line={line} />)}
            </div>
          )}
        </section>
      );
    })}
    {strategy.side.length > 0 && (
      <section>
        <h4 className="mb-1 border-b border-slate-800 pb-0.5 text-[9px] font-black uppercase tracking-widest text-amber-500">{L('More', 'Дополнительно')}</h4>
        <pre className="whitespace-pre-wrap rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[9px] leading-relaxed text-slate-300">{strategy.side.map(tx).join('\n')}</pre>
      </section>
    )}
  </div>
);

const FileImages: React.FC<{ files: string[]; open: boolean; onToggle: () => void }> = ({ files, open, onToggle }) => {
  const urls = files.map(f => strategyImageUrl(f)).filter(Boolean) as string[];
  if (!urls.length) return null;
  return (
    <div>
      <button onClick={onToggle} className="flex items-center gap-1.5 text-[9px] font-black uppercase tracking-widest text-slate-400 hover:text-amber-500">
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <ImageIcon className="h-3.5 w-3.5" /> {L('Illustrations', 'Иллюстрации из файла')} ({urls.length})
      </button>
      {open && (
        <div className="mt-2 flex flex-wrap gap-3">
          {urls.map(url => <img key={url} src={url} alt="" className="max-h-[360px] max-w-full rounded-lg border border-slate-800 bg-white" />)}
        </div>
      )}
    </div>
  );
};

// ------------------------------------------------------------------ characteristics

const Characteristics: React.FC<{ strategy: CatalogStrategy }> = ({ strategy }) => {
  const o = strategy.overview;
  const mark = (v: string | undefined) => (flag(v) === 2 ? '●' : flag(v) === 1 ? '◐' : '');
  const flags = (pairs: ReadonlyArray<readonly [keyof typeof o, string]>) =>
    pairs.filter(([k]) => flag(o[k] as string) > 0).map(([k, l]) => `${l} ${mark(o[k] as string)}`).join('  ');
  const items: [string, string][] = [
    [L('Direction', 'Направление'), flags([['long', L('Long', 'Лонг')], ['short', L('Short', 'Шорт')], ['sideways', L('Sideways', 'Боковик')]])],
    [L('Horizon', 'Горизонт'), flags([['shortTerm', L('Short-term', 'Краткоср.')], ['longTerm', L('Long-term', 'Долгоср.')]])],
    [L('Options', 'Опционы'), flags([['call', 'Call'], ['put', 'Put']])],
    [L('Rolling', 'Роллирование'), flags([['rollDown', 'Roll-down'], ['rollUp', 'Roll-up']])],
    [L('Volatility', 'Волатильность'), tx(volatilityStance(strategy))],
    [L('Underlying', 'БА'), tx(o.underlying)],
    [L('Greeks', 'Греки'), GREEKS.map(([k, l]) => { const s = greekSign(strategy, k); return s ? `${l}${s === '-' ? '−' : s}` : ''; }).filter(Boolean).join(' ')],
  ];
  return (
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      {items.filter(([, v]) => v).map(([k, v]) => (
        <div key={k} className="flex items-baseline gap-1.5">
          <span className={LABEL}>{k}</span>
          <span className="text-[10px] font-bold text-slate-200">{v}</span>
        </div>
      ))}
      <span className="self-center text-[8px] text-slate-600" title={L('● — yes, ◐ — possible (from the catalog overview)', '● — да, ◐ — возможно (по оглавлению файла)')}>{L('● yes ◐ possible', '● да ◐ возможно')}</span>
    </div>
  );
};

// ------------------------------------------------------------------ build panel

const sideLabel = (l: BuiltLeg) => (l.side === 'BUY' ? 'BUY' : 'SELL');
const typeLabel = (l: BuiltLeg) => (l.type === OptionType.STOCK ? 'STOCK' : l.type);

const BuildPanel: React.FC<{
  strategy: CatalogStrategy;
  props: StrategyCatalogProps;
  onOpen: (no: number) => void;
}> = ({ strategy, props, onOpen }) => {
  const plan = planOf(strategy.no);
  const firstBuildable = Math.max(0, plan.variants.findIndex(v => v.legs && v.legs.length));
  // The build parameters of each strategy are remembered (tab switches, restarts).
  const [params, setParams] = usePersistentState(`strategy_${strategy.no}`, { variantIdx: firstBuildable, width: plan.defaultWidth, shift: 0, lots: 1, portfolio: 1 });
  const { variantIdx, width, shift, lots, portfolio } = params;
  const setVariantIdx = (v: number) => setParams(p => ({ ...p, variantIdx: v }));
  const setWidth = (v: number) => setParams(p => ({ ...p, width: v }));
  const setShift = (v: number) => setParams(p => ({ ...p, shift: v }));
  const setLots = (v: number) => setParams(p => ({ ...p, lots: v }));
  const setPortfolio = (v: number) => setParams(p => ({ ...p, portfolio: v }));
  const picked = useMemo(() => pickStrategyExpirations(props.availableExpirations, plan.expirations), [props.availableExpirations, plan.expirations]);
  const [nearExp, setNearExp] = useState<string | null>(picked.near);
  const [farExp, setFarExp] = useState<string | null>(picked.far);
  const [boards, setBoards] = useState<{ near: StrategyBoard | null; far: StrategyBoard | null; key: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState<{ ok: boolean; text: string } | null>(null);
  const request = useRef(0);
  const [reload, setReload] = useState(0);
  const reloadUsed = useRef(0);

  // New expirations list (another ticker): back to the default dates.
  useEffect(() => { setNearExp(picked.near); setFarExp(picked.far); }, [picked.near, picked.far]);

  const variant = plan.variants[variantIdx] ?? plan.variants[0];
  const calendar = plan.expirations === 'calendar';
  const boardKey = `${props.scope}|${nearExp}|${calendar ? farExp : ''}|${reload}`;

  useEffect(() => {
    if (!nearExp || (calendar && !farExp)) { setBoards(null); return; }
    const id = ++request.current;
    setLoading(true);
    setStatus(null);
    const fresh = reload > 0 && reloadUsed.current !== reload;
    reloadUsed.current = reload;
    (async () => {
      const near = await cachedBoard(props.loadBoard, props.scope, nearExp, fresh);
      const far = calendar && farExp ? await cachedBoard(props.loadBoard, props.scope, farExp, fresh) : null;
      if (request.current !== id) return;
      setBoards({ near, far, key: boardKey });
      setLoading(false);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [boardKey]);

  const ready = boards && boards.key === boardKey && boards.near && props.spot !== null;
  const build = useMemo(() => {
    if (!ready || !variant.legs) return null;
    const spot = props.spot!;
    const days = (exp: string) => daysToExpiration(exp);
    return buildStrategy(plan, variant, {
      spot, width, shift, lots,
      near: { expiration: nearExp!, chain: boards!.near!.chain },
      far: calendar && boards!.far ? { expiration: farExp!, chain: boards!.far.chain } : null,
      modelPrice: (type, strike, exp) => props.pricer(type, spot, strike, days(exp)),
      modelDelta: props.modelDelta,
    });
  }, [ready, boards, variant, width, shift, lots, nearExp, farExp, calendar, plan, props.spot, props.pricer, props.modelDelta]);

  const curves = useMemo(
    () => (build && build.legs.length && props.spot !== null ? previewCurves(build.legs, props.spot, props.pricer) : null),
    [build, props.spot, props.pricer],
  );

  const expOptions = props.availableExpirations.map(e => ({ value: e, label: e, hint: L(`${daysToExpiration(e)} ${L('d', 'дн.')}`, `${daysToExpiration(e)} дн.`) }));
  const apply = (mode: 'replace' | 'add') => {
    if (!build || !build.legs.length || !boards) return;
    const used = [boards.near, boards.far].filter(Boolean) as StrategyBoard[];
    const ok = props.onApply(build.legs, used, mode, portfolio);
    setStatus(ok
      ? { ok: true, text: mode === 'replace' ? L(`Portfolio ${portfolio} replaced — see Risk Profile`, `Портфель ${portfolio} заменён — см. Risk Profile`) : L(`Legs added to portfolio ${portfolio} — see Risk Profile`, `Ноги добавлены в портфель ${portfolio} — см. Risk Profile`) }
      : { ok: false, text: L('The boards are stale (the ticker or source changed) — build again', 'Доски устарели (сменился тикер или источник) — пересоберите') });
  };

  const cost = build ? netCost(build.legs) : 0;
  const maxIn = curves ? Math.max(...curves.expiry) : 0;
  const minIn = curves ? Math.min(...curves.expiry) : 0;

  return (
    <div className="grid gap-4 rounded-xl border border-slate-800 bg-slate-900/40 p-3 xl:grid-cols-[minmax(260px,340px)_1fr]">
      <div className="flex flex-col gap-3">
        <div>
          <div className={`${LABEL} mb-1`}>{L('Construction variant', 'Вариант построения')}</div>
          <div className="flex max-h-[200px] flex-col gap-0.5 overflow-y-auto custom-scrollbar pr-1">
            {plan.variants.map((v, i) => {
              const buildable = !!(v.legs && v.legs.length);
              if (!buildable && v.ref) {
                const target = catalog.strategies.find(s => s.no === v.ref);
                return (
                  <button key={i} onClick={() => onOpen(v.ref!)} className="flex items-start gap-1.5 rounded px-2 py-1 text-left text-[10px] text-sky-400 hover:bg-slate-800">
                    <ArrowRight className="mt-0.5 h-3 w-3 shrink-0" />
                    <span>{variantLabel(v).replace(/^Эквивалентная позиция:?\s*/i, 'Эквивалент: ').replace(/^Equivalent position:?\s*/i, 'Equivalent: ')}{target ? ` (${target.no})` : ''}</span>
                  </button>
                );
              }
              return (
                <button
                  key={i}
                  disabled={!buildable}
                  onClick={() => setVariantIdx(i)}
                  title={buildable ? undefined : variantNote(v)}
                  className={`rounded px-2 py-1 text-left text-[10px] leading-snug transition-colors ${i === variantIdx && buildable ? 'bg-amber-500 font-bold text-slate-950' : buildable ? 'text-slate-300 hover:bg-slate-800' : 'cursor-not-allowed text-slate-600'}`}
                >
                  <span className="mr-1 font-mono opacity-70">{i + 1}.</span>{variantLabel(v)}
                  {v.note && buildable && <span className="block text-[9px] opacity-70">{variantNote(v)}</span>}
                </button>
              );
            })}
          </div>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <label className="flex flex-col gap-1">
            <span className={LABEL} title={plan.widthUnit === 'points' ? L('Width in price points', 'Ширина в пунктах цены') : L('Step between letters A–D in board strikes', 'Шаг между буквами A–D в страйках доски')}>{plan.widthUnit === 'points' ? L('Width, pts', 'Ширина, пт') : L('Step N, strikes', 'Шаг N, страйков')}</span>
            <NumberInput value={width} integer min={1} max={200} onValueChange={v => setWidth(Math.max(1, Math.round(v)))} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] font-bold text-slate-200 outline-none focus:border-amber-500" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL} title={L('Shift of the centre (ATM) in strikes: + higher, − lower', 'Сдвиг центра (ATM) в страйках: + выше, − ниже')}>{L('ATM shift', 'Сдвиг ATM')}</span>
            <NumberInput value={shift} integer min={-100} max={100} onValueChange={v => setShift(Math.round(v))} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] font-bold text-slate-200 outline-none focus:border-amber-500" />
          </label>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>{L('Lots', 'Лоты')}</span>
            <NumberInput value={lots} integer min={1} max={1000} onValueChange={v => setLots(Math.max(1, Math.round(v)))} className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-[10px] font-bold text-slate-200 outline-none focus:border-amber-500" />
          </label>
        </div>
        <div className={`grid items-end gap-2 ${calendar ? 'grid-cols-[1fr_1fr_auto]' : 'grid-cols-[1fr_auto]'}`}>
          <label className="flex flex-col gap-1">
            <span className={LABEL}>{calendar ? L('Near expiration', 'Ближняя экспирация') : plan.expirations === 'nearest' ? L('Expiration (nearest)', 'Экспирация (ближайшая)') : L('Expiration (nearest monthly)', 'Экспирация (ближ. месячная)')}</span>
            <Select value={nearExp ?? ''} options={expOptions} onChange={v => setNearExp(v)} placeholder="—" hintPlacement="right" disabled={!expOptions.length} />
          </label>
          {calendar && (
            <label className="flex flex-col gap-1">
              <span className={LABEL}>{L('Far expiration', 'Дальняя экспирация')}</span>
              <Select value={farExp ?? ''} options={expOptions} onChange={v => setFarExp(v)} placeholder="—" hintPlacement="right" disabled={!expOptions.length} />
            </label>
          )}
          <button
            onClick={() => setReload(n => n + 1)}
            disabled={loading || !nearExp}
            title={L('Reload the boards and prices', 'Перезагрузить доски и цены')}
            className="rounded-lg border border-slate-800 bg-slate-950 p-1.5 text-slate-400 hover:text-amber-500 disabled:opacity-40"
          >
            <RotateCcw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5" title={L('Portfolio 1–4 in Portfolio Composition: different portfolios are compared on the chart as separate curves', 'Портфель 1–4 в Portfolio Composition: разные портфели сравниваются на графике отдельными кривыми')}>
            <span className={LABEL}>{L('Portfolio', 'Портфель')}</span>
            <Select
              size="compact"
              value={String(portfolio)}
              onChange={v => setPortfolio(Number(v))}
              options={PORTFOLIO_IDS.map(id => ({ value: String(id), label: <span style={{ color: PORTFOLIO_COLORS[id] }}>P{id}</span> }))}
              className="min-w-[52px]"
            />
          </label>
          <button
            onClick={() => apply('replace')}
            disabled={!build || !build.legs.length}
            className="flex items-center gap-1.5 rounded-lg bg-amber-500 px-3 py-1.5 text-[9px] font-black uppercase tracking-widest text-slate-950 hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            title={L('Remove the legs of the selected portfolio and put this strategy in their place', 'Удалить ноги выбранного портфеля и поставить на их место эту стратегию')}
          >
            <Replace className="h-3.5 w-3.5" /> {L('Replace portfolio', 'Заменить портфель')}
          </button>
          <button
            onClick={() => apply('add')}
            disabled={!build || !build.legs.length}
            className="flex items-center gap-1.5 rounded-lg border border-amber-500/60 px-3 py-1.5 text-[9px] font-black uppercase tracking-widest text-amber-500 hover:bg-amber-500/10 disabled:cursor-not-allowed disabled:opacity-40"
            title={L('Add the strategy legs to the selected portfolio', 'Добавить ноги стратегии в выбранный портфель')}
          >
            <Plus className="h-3.5 w-3.5" /> {L('Add to portfolio', 'Добавить в портфель')}
          </button>
        </div>
        <div className="text-[9px] text-slate-500">{L('In the position now', 'В позиции сейчас')}: {props.positionLegs} {L(props.positionLegs === 1 ? 'leg' : 'legs', props.positionLegs === 1 ? 'нога' : props.positionLegs >= 2 && props.positionLegs <= 4 ? 'ноги' : 'ног')}</div>
        {status && <div className={`text-[10px] font-bold ${status.ok ? 'text-emerald-400' : 'text-rose-400'}`}>{status.text}</div>}
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        {props.spot === null ? (
          <div className="py-10 text-center text-[10px] text-slate-500">{L('No price of the underlying — refresh the ticker quote.', 'Нет цены базового актива — обновите котировку тикера.')}</div>
        ) : !nearExp ? (
          <div className="py-10 text-center text-[10px] text-slate-500">{L('No expirations list for', 'Нет списка экспираций для')} {props.symbol}.</div>
        ) : loading || !boards || boards.key !== boardKey ? (
          <div className="flex items-center justify-center gap-2 py-10 text-[10px] text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> {L('Loading board', 'Загрузка доски')} {nearExp}{calendar && farExp ? ` ${L('and', 'и')} ${farExp}` : ''}…</div>
        ) : !boards.near ? (
          <div className="py-10 text-center text-[10px] text-rose-400">{L('Board', 'Доска')} {nearExp} {L('did not load.', 'не загрузилась.')}</div>
        ) : !build ? null : (
          <>
            {curves && (
              <PayoffPreview
                curves={curves}
                spot={props.spot}
                strikes={[...new Set(build.legs.filter(l => l.type !== OptionType.STOCK).map(l => l.strike))]}
                expirationLabel={nearExp}
              />
            )}
            <div className="flex flex-wrap gap-x-5 gap-y-1 text-[10px]">
              <span><span className={LABEL}>{cost >= 0 ? L('Debit', 'Дебет') : L('Credit', 'Кредит')} </span><span className="font-bold text-slate-100">{formatNumber(Math.abs(cost), 2)}</span></span>
              {curves && <span><span className={LABEL}>{L('Max P/L on the chart', 'Макс. P/L на графике')} </span><span className="font-bold text-emerald-400">{formatNumber(maxIn, 0)}</span></span>}
              {curves && <span><span className={LABEL}>{L('Min P/L on the chart', 'Мин. P/L на графике')} </span><span className="font-bold text-rose-400">{formatNumber(minIn, 0)}</span></span>}
              {curves && curves.breakEvens.length > 0 && <span><span className={LABEL}>{L('Break-even', 'Безубыток')} </span><span className="font-bold text-slate-100">{curves.breakEvens.map(b => formatNumber(b, 2)).join(' · ')}</span></span>}
              {curves && <span><span className={LABEL}>{L('To expiration', 'До экспирации')} </span><span className="font-bold text-slate-100">{curves.horizon} {L('d', 'дн.')}</span></span>}
            </div>
            <table className="w-full text-[10px]">
              <thead>
                <tr className={`${LABEL} border-b border-slate-800 text-left`}>
                  <th className="py-1 font-black">{L('Letter', 'Буква')}</th><th className="font-black">Side</th><th className="text-right font-black">{L('Qty', 'Кол-во')}</th><th className="font-black">{L('Type', 'Тип')}</th>
                  <th className="text-right font-black">{L('Strike', 'Страйк')}</th><th className="font-black">{L('Expiration', 'Экспирация')}</th><th className="text-right font-black">{L('Price', 'Цена')}</th><th className="font-black">{L('Source', 'Источник')}</th>
                </tr>
              </thead>
              <tbody className="font-mono tabular-nums">
                {build.legs.map((l, i) => (
                  <tr key={i} className="border-b border-slate-800/50">
                    <td className="py-0.5 text-slate-400">{l.slot ?? '—'}</td>
                    <td className={l.side === 'BUY' ? 'text-emerald-400' : 'text-rose-400'}>{sideLabel(l)}</td>
                    <td className="text-right">{l.quantity}</td>
                    <td>{typeLabel(l)}</td>
                    <td className="text-right">{l.type === OptionType.STOCK ? '—' : formatNumber(l.strike, 2, { group: false })}</td>
                    <td>{l.type === OptionType.STOCK ? '—' : `${l.expiration} (${daysToExpiration(l.expiration)})`}</td>
                    <td className="text-right">{formatNumber(l.price, 2)}</td>
                    <td className={l.priceSource === 'model' ? 'text-amber-400' : 'text-slate-500'}>{l.priceSource}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            {build.warnings.length > 0 && (
              <div className="flex flex-col gap-0.5">
                {build.warnings.map((w, i) => <div key={i} className="flex items-start gap-1.5 text-[9px] text-amber-400"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{warningText(w)}</div>)}
              </div>
            )}
            <div className="text-[9px] text-slate-600">{L('Sell at the bid, buy at the ask; without a quote — the model price. Solid — P/L at the nearest expiration, dashed — now.', 'Продажа по bid, покупка по ask; без котировки — цена по модели. Сплошная — P/L на ближайшую экспирацию, пунктир — сейчас.')}</div>
          </>
        )}
      </div>
    </div>
  );
};

// ------------------------------------------------------------------ card

export const StrategyCard: React.FC<{ strategy: CatalogStrategy; props: StrategyCatalogProps; onOpen: (no: number) => void }> = ({ strategy, props, onOpen }) => {
  const plan = planOf(strategy.no);
  const buildable = isBuildable(plan);
  const [imagesOpen, setImagesOpen] = useState(!buildable);
  useEffect(() => setImagesOpen(!buildable), [strategy.no, buildable]);
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-baseline gap-2">
          <span className="font-mono text-[12px] font-black text-amber-500">№{strategy.no}</span>
          <h3 className="text-[12px] font-black text-slate-100">{cleanName(strategy)}</h3>
        </div>
        {strategy.overview.usedWhen && <p className="text-[10px] text-slate-400">{tx(strategy.overview.usedWhen)}</p>}
        <Characteristics strategy={strategy} />
      </div>
      {buildable
        ? <BuildPanel key={strategy.no} strategy={strategy} props={props} onOpen={onOpen} />
        : <div className="rounded-xl border border-dashed border-slate-800 p-3 text-[10px] text-slate-500">{L('This strategy is described without a definite set of legs — there is no automatic build.', 'Эта стратегия описана без однозначного набора ног — автоматической сборки нет.')} {strategy.images.length ? L('Description and illustrations below.', 'Описание и иллюстрации ниже.') : L('Description below.', 'Описание ниже.')}</div>}
      <Sections strategy={strategy} hidden={buildable ? new Set(creationLines(strategy).filter(l => parseVariantLegs(l) || /Эквивалентная/i.test(l))) : undefined} />
      <FileImages files={strategy.images.map(i => i.file)} open={imagesOpen} onToggle={() => setImagesOpen(o => !o)} />
    </div>
  );
};

// ------------------------------------------------------------------ general sheets

const strategyRef = (sheet: CatalogGeneralSheet, row: number, value: string) => {
  if (sheet.key !== 'Стратегия' || row < 27) return null;
  const m = /^(\d{1,2})(\s|$)/.exec(value.trim());
  const no = m ? Number(m[1]) : NaN;
  return no >= 1 && no <= catalog.strategies.length ? no : null;
};

export const GeneralSheet: React.FC<{ sheet: CatalogGeneralSheet; onOpen: (no: number) => void }> = ({ sheet, onOpen }) => {
  type Block = { kind: 'text'; r: number; text: string } | { kind: 'grid'; rows: CatalogGeneralSheet['rows'] } | { kind: 'image'; file: string };
  const blocks: Block[] = [];
  const images = [...sheet.images];
  for (const row of sheet.rows) {
    while (images.length && images[0].row <= row.r) blocks.push({ kind: 'image', file: images.shift()!.file });
    if (row.cells.length === 1 && row.cells[0].c === 1) {
      blocks.push({ kind: 'text', r: row.r, text: row.cells[0].v });
      continue;
    }
    const last = blocks[blocks.length - 1];
    if (last && last.kind === 'grid' && row.r - last.rows[last.rows.length - 1].r <= 2) last.rows.push(row);
    else blocks.push({ kind: 'grid', rows: [row] });
  }
  images.forEach(im => blocks.push({ kind: 'image', file: im.file }));

  return (
    <div className="flex flex-col gap-2 p-4">
      {blocks.map((block, i) => {
        if (block.kind === 'image') {
          const url = strategyImageUrl(block.file);
          return url ? <img key={i} src={url} alt="" className="my-1 max-h-[420px] max-w-full self-start rounded-lg border border-slate-800 bg-white" /> : null;
        }
        if (block.kind === 'text') {
          const heading = block.text.length < 70 && (block.text.endsWith(':') || (block.text === block.text.toUpperCase() && /[А-ЯA-Z]/.test(block.text)));
          return heading
            ? <h4 key={i} className="mt-2 border-b border-slate-800 pb-0.5 text-[12px] font-black uppercase tracking-widest text-amber-500">{block.text.replace(/:$/, '')}</h4>
            : <p key={i} className="whitespace-pre-wrap text-[15px] leading-relaxed text-slate-300">{block.text}</p>;
        }
        const cols = [...new Set(block.rows.flatMap(r => r.cells.map(c => c.c)))].sort((a, b) => a - b);
        return (
          <div key={i} className="overflow-x-auto custom-scrollbar">
            <table className="text-[15px] leading-snug">
              <tbody>
                {block.rows.map((row, ri) => (
                  <tr key={row.r} className={sheet.key === 'Хедж' && ri === 0 ? 'border-b border-slate-700 font-black text-slate-200' : 'border-b border-slate-800/40'}>
                    {cols.map(c => {
                      const cell = row.cells.find(x => x.c === c);
                      const ref = cell ? strategyRef(sheet, row.r, cell.v) : null;
                      return (
                        <td key={c} className="max-w-[380px] px-2 py-0.5 align-top text-slate-300">
                          {ref ? (
                            <button onClick={() => onOpen(ref)} className="font-mono font-bold text-sky-400 hover:underline" title={cleanName(catalog.strategies[ref - 1])}>{cell!.v}</button>
                          ) : cell?.v}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      })}
    </div>
  );
};

// ------------------------------------------------------------------ help (markdown)

/** Inline markdown: **bold**, `code`. */
const inline = (text: string): React.ReactNode[] =>
  text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean).map((part, i) =>
    part.startsWith('**') ? <strong key={i} className="font-bold text-slate-100">{part.slice(2, -2)}</strong>
      : part.startsWith('`') ? <code key={i} className="rounded bg-slate-800 px-1 font-mono text-amber-300">{part.slice(1, -1)}</code>
        : <React.Fragment key={i}>{part}</React.Fragment>);

/** The few markdown forms the help uses: headings, lists (nested), code blocks, paragraphs. */
export const MarkdownHelp: React.FC<{ text: string }> = ({ text }) => {
  const out: React.ReactNode[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let i = 0;
  let para: string[] = [];
  const flush = () => {
    if (para.length) out.push(<p key={`p${out.length}`} className="text-[15px] leading-relaxed text-slate-300">{inline(para.join(' '))}</p>);
    para = [];
  };
  while (i < lines.length) {
    const line = lines[i];
    if (line.startsWith('```')) {
      flush();
      const code: string[] = [];
      for (i += 1; i < lines.length && !lines[i].startsWith('```'); i += 1) code.push(lines[i]);
      i += 1;
      out.push(<pre key={`c${out.length}`} className="rounded-lg border border-slate-800 bg-slate-950 p-3 font-mono text-[12px] text-amber-300">{code.join('\n')}</pre>);
      continue;
    }
    const h = /^(#{1,3})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = h[1].length;
      out.push(level === 1
        ? <h2 key={`h${out.length}`} className="text-[13px] font-black uppercase tracking-widest text-amber-500">{inline(h[2])}</h2>
        : <h3 key={`h${out.length}`} className="mt-2 border-b border-slate-800 pb-0.5 text-[12px] font-black uppercase tracking-widest text-amber-500">{inline(h[2])}</h3>);
      i += 1;
      continue;
    }
    const item = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(line);
    if (item) {
      flush();
      const items: { depth: number; marker: string; text: string }[] = [];
      while (i < lines.length) {
        const m = /^(\s*)(-|\d+\.)\s+(.*)$/.exec(lines[i]);
        if (m) { items.push({ depth: Math.floor(m[1].length / 2), marker: m[2], text: m[3] }); i += 1; continue; }
        // A wrapped line continues the item above it.
        if (lines[i].trim() && /^\s+/.test(lines[i]) && items.length) { items[items.length - 1].text += ` ${lines[i].trim()}`; i += 1; continue; }
        break;
      }
      out.push(
        <div key={`l${out.length}`} className="flex flex-col gap-1">
          {items.map((it, j) => (
            <div key={j} className="flex gap-2 text-[15px] leading-relaxed text-slate-300" style={{ paddingLeft: it.depth * 22 }}>
              <span className="shrink-0 font-mono text-amber-500">{it.marker === '-' ? '•' : it.marker}</span>
              <span>{inline(it.text)}</span>
            </div>
          ))}
        </div>,
      );
      continue;
    }
    if (!line.trim()) flush();
    else para.push(line.trim());
    i += 1;
  }
  flush();
  return <div className="flex max-w-[980px] flex-col gap-2.5 p-5">{out}</div>;
};

// ------------------------------------------------------------------ root

const StrategyCatalog: React.FC<StrategyCatalogProps> = props => {
  const [view, setView] = usePersistentState<View>('strategies_view', 'catalog');
  const [filter, setFilter] = usePersistentState<CatalogFilter>('strategies_filter', EMPTY_FILTER);
  const [selected, setSelected] = usePersistentState<number>('strategies_selected', 15);
  const mainRef = useRef<HTMLDivElement>(null);

  // In English the search also looks at the translated name and description.
  const shown = useMemo(() => catalog.strategies.filter(s => {
    if (matchesFilter(s, planOf(s.no), filter)) return true;
    const q = filter.query.trim().toLowerCase();
    if (isRu || !q || !matchesFilter(s, planOf(s.no), { ...filter, query: '' })) return false;
    const hay = englishHaystack(s);
    return q.split(/\\s+/).every(word => hay.includes(word));
  }), [filter]);
  const strategy = catalog.strategies.find(s => s.no === selected) ?? catalog.strategies[0];
  // Sub-tabs the data has: the general sheets and the help exist only in the personal edition.
  const tabs = [['catalog', L('Catalog', 'Каталог')], ...catalog.general.map(g => [g.key, tx(g.title)] as const), ...(helpText ? [['help', L('Help', 'Справка')] as const] : [])];
  const current = tabs.some(([key]) => key === view) ? view : 'catalog';
  const open = (no: number) => {
    setView('catalog');
    setSelected(no);
    mainRef.current?.scrollTo({ top: 0 });
  };

  return (
    <div className="flex h-[680px] flex-col text-slate-100">
      <div className="flex items-stretch justify-between border-b border-slate-800 bg-slate-900/60">
        <div className="flex items-stretch">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              onClick={() => setView(key)}
              className={`border-r border-slate-800 px-3 py-1 text-[9px] font-black uppercase tracking-widest ${current === key ? 'bg-slate-950 text-amber-500' : 'text-slate-500 hover:text-slate-200'}`}
            >
              {label}
            </button>
          ))}
        </div>
        {catalog.source && <div className="flex items-center px-3 text-[8px] text-slate-600">{L('Source', 'Источник')}: {catalog.source}</div>}
      </div>

      {current === 'catalog' ? (
        <div className="flex min-h-0 flex-1">
          <aside className="flex w-[340px] shrink-0 flex-col border-r border-slate-800">
            <Filters filter={filter} onChange={setFilter} shown={shown.length} />
            <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
              {shown.map(s => (
                <button
                  key={s.no}
                  onClick={() => open(s.no)}
                  className={`flex w-full items-center gap-2 border-b border-slate-800/50 px-3 py-1.5 text-left transition-colors ${s.no === selected ? 'bg-amber-500/10 shadow-[inset_2px_0_0_#f59e0b]' : 'hover:bg-slate-900'}`}
                >
                  <span className="w-6 shrink-0 text-right font-mono text-[9px] font-bold text-slate-500">{s.no}</span>
                  <ListIcon strategy={s} />
                  <span className={`line-clamp-2 text-[10px] leading-tight ${s.no === selected ? 'font-bold text-amber-400' : 'text-slate-300'}`}>{cleanName(s)}</span>
                </button>
              ))}
              {!shown.length && <div className="p-4 text-center text-[10px] text-slate-500">{L('Nothing found', 'Ничего не найдено')}</div>}
            </div>
          </aside>
          <div ref={mainRef} className="min-w-0 flex-1 overflow-y-auto p-4 custom-scrollbar">
            <StrategyCard strategy={strategy} props={props} onOpen={open} />
          </div>
        </div>
      ) : current === 'help' ? (
        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
          <MarkdownHelp text={helpText} />
        </div>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto custom-scrollbar">
          {catalog.general.filter(g => g.key === current).map(g => <GeneralSheet key={g.key} sheet={g} onOpen={open} />)}
        </div>
      )}
    </div>
  );
};

export default StrategyCatalog;
