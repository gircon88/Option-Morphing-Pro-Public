import { OptionType, PricingModel, type OptionLeg } from '../types';
import { calculateOption, optionPrice } from '../services/pricingModels';
import { pnlAtHorizon, type PnlLeg } from './positionPnl';
import { findBreakEvens } from './breakEvens';
import { daysToExpiration } from './dates';

/**
 * The AI ANALYSIS prompt: a Markdown request the user copies into any chat (ChatGPT,
 * Claude, Gemini…). Nothing is sent anywhere by the app. The prompt carries the
 * position of each portfolio (legs, greeks, break-evens, scenarios) and the market
 * context the app can compute (volatility, skew, term structure, open interest),
 * and asks for a critical review of the risk.
 */

export type PromptTemplate = 'risk' | 'compare' | 'adjust' | 'explain';
export type PromptLang = 'ru' | 'en';

export const PROMPT_TEMPLATES: Array<{ id: PromptTemplate; ru: string; en: string }> = [
  { id: 'risk', ru: 'Критический разбор риска', en: 'Critical risk review' },
  { id: 'compare', ru: 'Сравнение портфелей', en: 'Compare portfolios' },
  { id: 'adjust', ru: 'Корректировки и выход', en: 'Adjustments and exit' },
  { id: 'explain', ru: 'Объяснить простым языком', en: 'Explain in plain words' },
];

// ---------------------------------------------------------------- portfolio report

export interface ReportLeg {
  side: 'BUY' | 'SELL';
  quantity: number;
  type: OptionType;
  strike: number;
  expiration: string;
  dte: number;
  entry: number;
  theo: number | null;
}

export interface ScenarioRow {
  /** "−2σ", "+1σ", "Текущая", "Срез"… */
  label: string;
  price: number;
  /** P/L today (no time passed). */
  now: number;
  /** P/L at the nearest expiration of the portfolio. */
  exp: number;
}

export interface PortfolioReport {
  id: number;
  model: PricingModel;
  legs: ReportLeg[];
  /** Cash flow of opening: credit positive, debit negative. */
  netCost: number;
  greeks: { delta: number; gamma: number; theta: number; vega: number } | null;
  /** Current model value minus entry, $. */
  openPnl: number | null;
  /** Nearest option expiration of the portfolio (the horizon of the "exp" figures). */
  horizonLabel: string;
  horizonDte: number;
  /** One-sigma move to that horizon, $. */
  sigma: number | null;
  breakEvens: number[];
  /** Extremes of the expiration P/L within ±3σ (null without a price). */
  maxProfit: number | null;
  maxLoss: number | null;
  /** Expiration P/L far outside the range: the tails. */
  tailDown: number | null;
  tailUp: number | null;
  scenarios: ScenarioRow[];
  /** P/L change today at the current price if IV moves by ±5 points. */
  ivUp: number | null;
  ivDown: number | null;
  /** Several expirations in one portfolio (calendar / diagonal). */
  multiExpiry: boolean;
  /** Short options that are in the money now (assignment risk). */
  shortItm: string[];
}

export interface ReportContext {
  spot: number | null;
  /** IV used to price the position, %. */
  ivPct: number;
  /** %. */
  rate: number;
  /** %. */
  dividend: number;
  model: PricingModel;
  /** Prices the user pinned in Strategy Slices. */
  slices?: number[];
  now?: Date;
}

const mult = (leg: Pick<OptionLeg, 'type'>) => (leg.type === OptionType.STOCK ? 1 : 100);
const sideOf = (leg: Pick<OptionLeg, 'side'>) => (leg.side === 'BUY' ? 1 : -1);

export function buildPortfolioReport(id: number, legs: OptionLeg[], ctx: ReportContext): PortfolioReport {
  const now = ctx.now ?? new Date();
  const active = legs.filter(l => l.isActive);
  const dteOf = (leg: OptionLeg) => (leg.type === OptionType.STOCK ? 0 : Math.max(0, daysToExpiration(leg.expiration, now)));
  const r = ctx.rate / 100;
  const q = ctx.dividend / 100;
  const spot = ctx.spot !== null && Number.isFinite(ctx.spot) && ctx.spot > 0 ? ctx.spot : null;
  const pricerAt = (ivPct: number) => (type: OptionType, S: number, K: number, days: number) =>
    optionPrice(ctx.model, type, S, K, Math.max(0, days) / 365, r, Math.max(0.01, ivPct) / 100, q);
  const pricer = pricerAt(ctx.ivPct);

  const pnlLegs: PnlLeg[] = active.map(l => ({ type: l.type, side: l.side, quantity: l.quantity, price: l.price, strike: l.strike, dte: dteOf(l) }));
  const optionExps = [...new Map(active.filter(l => l.type !== OptionType.STOCK).map(l => [l.expiration, dteOf(l)])).entries()].sort((a, b) => a[1] - b[1]);
  const [horizonLabel, horizonDte] = optionExps[0] ?? ['', 0];

  const reportLegs: ReportLeg[] = active.map(l => ({
    side: l.side, quantity: l.quantity, type: l.type, strike: l.strike, expiration: l.type === OptionType.STOCK ? '' : l.expiration,
    dte: dteOf(l), entry: l.price,
    theo: spot === null ? null : l.type === OptionType.STOCK ? spot : pricer(l.type, spot, l.strike, dteOf(l)),
  }));
  const netCost = active.reduce((s, l) => s - sideOf(l) * l.price * l.quantity * mult(l), 0);

  const empty: PortfolioReport = {
    id, model: ctx.model, legs: reportLegs, netCost, greeks: null, openPnl: null,
    horizonLabel, horizonDte, sigma: null, breakEvens: [], maxProfit: null, maxLoss: null, tailDown: null, tailUp: null,
    scenarios: [], ivUp: null, ivDown: null, multiExpiry: optionExps.length > 1, shortItm: [],
  };
  if (spot === null || !active.length) return empty;

  const greeks = { delta: 0, gamma: 0, theta: 0, vega: 0 };
  for (const leg of active) {
    const k = leg.quantity * mult(leg) * sideOf(leg);
    if (leg.type === OptionType.STOCK) { greeks.delta += k; continue; }
    const g = calculateOption(ctx.model, leg.type, spot, leg.strike, dteOf(leg) / 365, r, ctx.ivPct / 100, q).greeks;
    greeks.delta += g.delta * k;
    greeks.gamma += g.gamma * k;
    greeks.theta += (g.theta || 0) * k;
    greeks.vega += (g.vega || 0) * k;
  }

  const nowPnl = (price: number, p = pricer) => pnlAtHorizon(pnlLegs, price, 0, p);
  const expPnl = (price: number) => pnlAtHorizon(pnlLegs, price, horizonDte, pricer);
  const sigma = spot * (ctx.ivPct / 100) * Math.sqrt(Math.max(horizonDte, 1) / 365);
  const lo = Math.max(0.01, spot - 3 * sigma);
  const hi = spot + 3 * sigma;
  const strikes = active.filter(l => l.type !== OptionType.STOCK).map(l => l.strike);
  const breakEvens = findBreakEvens(expPnl, lo, hi, { existing: [] }).filter(p => p > 0);
  let maxProfit = -Infinity;
  let maxLoss = Infinity;
  const samples = 240;
  for (let i = 0; i <= samples; i++) {
    const value = expPnl(lo + ((hi - lo) * i) / samples);
    maxProfit = Math.max(maxProfit, value);
    maxLoss = Math.min(maxLoss, value);
  }
  for (const k of strikes) if (k >= lo && k <= hi) { const v = expPnl(k); maxProfit = Math.max(maxProfit, v); maxLoss = Math.min(maxLoss, v); }

  const sigmaRows: ScenarioRow[] = [-2, -1, 0, 1, 2].map(n => {
    const price = Math.max(0.01, spot + n * sigma);
    return { label: n === 0 ? '0' : `${n > 0 ? '+' : '−'}${Math.abs(n)}σ`, price, now: nowPnl(price), exp: expPnl(price) };
  });
  const sliceRows: ScenarioRow[] = (ctx.slices ?? [])
    .filter(p => Number.isFinite(p) && p > 0)
    .filter(p => !sigmaRows.some(row => Math.abs(row.price - p) < 0.005))
    .map(price => ({ label: 'slice', price, now: nowPnl(price), exp: expPnl(price) }));
  const scenarios = [...sigmaRows, ...sliceRows].sort((a, b) => a.price - b.price);

  const base = nowPnl(spot);
  const shortItm = active
    .filter(l => l.side === 'SELL' && l.type !== OptionType.STOCK && (l.type === OptionType.CALL ? spot > l.strike : spot < l.strike))
    .map(l => `${l.type} ${l.strike} ${l.expiration}`);

  return {
    ...empty,
    greeks,
    openPnl: base,
    sigma,
    breakEvens,
    maxProfit: Number.isFinite(maxProfit) ? maxProfit : null,
    maxLoss: Number.isFinite(maxLoss) ? maxLoss : null,
    tailDown: expPnl(Math.max(0.01, spot * 0.5)),
    tailUp: expPnl(spot * 1.5),
    scenarios,
    ivUp: nowPnl(spot, pricerAt(ctx.ivPct + 5)) - base,
    ivDown: nowPnl(spot, pricerAt(ctx.ivPct - 5)) - base,
    shortItm,
  };
}

// ---------------------------------------------------------------- market context

export interface ExpiryContext {
  expiration: string;
  dte: number;
  atmIv: number | null;
  rr25: number | null;
  bf25: number | null;
  /** One-sigma move to this expiration, $. */
  expectedMove: number | null;
  straddle: number | null;
  pcOi: number | null;
  maxPain: number | null;
  callWall: number | null;
  putWall: number | null;
  atmSpreadPct: number | null;
}

export interface TermContext {
  shape: 'contango' | 'backwardation' | 'flat';
  points: Array<{ expiration: string; dte: number; atmIv: number; forward: number | null; event: boolean }>;
}

export interface MarketContext {
  symbol: string;
  spot: number | null;
  /** "28.11.2026 15:42:10" or null. */
  dataTime: string | null;
  source: string;
  today: string;
  rate: number;
  dividend: number;
  /** IV the position is priced at, %. */
  pricingIv: number;
  iv30: number | null;
  hv20: number | null;
  hv60: number | null;
  ivRank: number | null;
  ivPercentile: number | null;
  ivHistoryDays: number;
  /** Expirations of the position (and the selected one), with smile and OI figures. */
  expiries: ExpiryContext[];
  term: TermContext | null;
}

// ---------------------------------------------------------------- formatting

const num = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
const money = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v < 0 ? '−' : v > 0 ? '+' : ''}$${Math.abs(v).toLocaleString('en-US', { maximumFractionDigits: 0 })}`;
const pct = (v: number | null | undefined, digits = 1) => (v === null || v === undefined || !Number.isFinite(v) ? '—' : `${num(v, digits)}%`);
const signedNum = (v: number | null | undefined, digits = 2) =>
  v === null || v === undefined || !Number.isFinite(v) ? '—' : `${v > 0 ? '+' : v < 0 ? '−' : ''}${num(Math.abs(v), digits)}`;
const table = (head: string[], rows: string[][]) =>
  [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map(r => `| ${r.join(' | ')} |`)].join('\n');

const T = {
  ru: {
    title: (s: string) => `# Анализ опционной позиции: ${s}`,
    role: 'Ты — опытный опционный трейдер и риск-менеджер. Ниже — позиция, собранная в моём анализаторе опционов, и рыночный контекст на момент выгрузки. Ответь на русском языке.',
    context: '## Контекст',
    ticker: 'Тикер', spot: 'Цена базового актива', dataTime: 'Время данных', delayed: 'данные публичного источника, задержка до ~15 минут',
    today: 'Дата выгрузки', model: 'Модель оценки', rate: 'Безрисковая ставка', dividend: 'Дивидендная доходность', pricingIv: 'IV для оценки позиции',
    portfolio: (id: number) => `## Портфель P${id}`,
    legsHead: ['Сторона', 'Кол-во', 'Тип', 'Страйк', 'Экспирация', 'DTE', 'Вход', 'Theo'],
    buy: 'Покупка', sell: 'Продажа', stock: 'Акции',
    net: 'Открытие', credit: 'кредит', debit: 'дебет',
    greeks: 'Греки портфеля', greeksNote: 'Δ в акциях, Γ на $1, Θ в $/день, Vega в $ на 1 п.п. IV',
    openPnl: 'Текущий P/L по модели', horizon: 'Горизонт «на экспирацию»', sigma: '1σ до горизонта',
    be: 'Точки безубыточности на экспирацию', none: 'нет в диапазоне ±3σ',
    extremes: 'Макс. прибыль / макс. убыток на экспирацию в диапазоне ±3σ',
    tails: 'Хвосты на экспирацию (цена ×0.5 / ×1.5)',
    ivShock: 'Чувствительность к IV сегодня (IV +5 / −5 п.п.)',
    multiExpiry: 'В портфеле несколько экспираций (календарь/диагональ): P/L «на экспирацию» посчитан на ближайшую, дальние ноги оценены моделью при текущей IV.',
    shortItm: 'Проданные опционы в деньгах (риск досрочного исполнения)',
    scenarios: 'Сценарии P/L',
    scenHead: ['Сценарий', 'Цена', 'Сегодня', 'На экспирацию'],
    slice: 'срез', current: 'текущая',
    noPrice: 'Нет текущей цены — греки и сценарии не рассчитаны.',
    market: '## Рынок',
    iv30: 'IV30', hv: 'HV20 / HV60 (историческая волатильность)', ivhv: 'IV30 / HV20', ivRank: 'IV Rank / IV Percentile',
    ivRankNote: (n: number) => `по локальной истории за ${n} дн.`, ivRankNone: 'нет истории (копится локально)',
    expHead: ['Экспирация', 'DTE', 'ATM IV', '25Δ RR', '25Δ BF', 'Ожид. ход ±1σ', 'ATM стрэддл', 'P/C OI', 'Max pain', 'Call wall', 'Put wall', 'Спред ATM'],
    term: 'Временная структура IV', shapes: { contango: 'контанго', backwardation: 'бэквордация', flat: 'плоская' },
    termHead: ['Экспирация', 'DTE', 'ATM IV', 'Форвардная IV', 'Событие?'],
    eventYes: 'вероятно', eventNo: '',
    rrNote: '25Δ RR = IV колла 25Δ − IV пута 25Δ (отрицательный — путы дороже). Call/Put wall — страйки с максимальным открытым интересом выше/ниже цены.',
    task: '## Задание',
    tasks: {
      risk: [
        'Определи, что это за стратегия (по каждому портфелю), и какой рыночный сценарий она предполагает.',
        'Проведи **критический** разбор риска: что должно произойти, чтобы позиция потеряла больше всего; хвостовые риски; зависимость от Γ, Vega и Θ; риск досрочного исполнения и назначения; риск ликвидности и проскальзывания при выходе.',
        'Проверь (с помощью поиска, если он доступен) даты отчётности, дивидендов и важных событий до экспирации и оцени их влияние на позицию.',
        'Оцени, насколько реалистичен ожидаемый позицией сценарий при текущих IV, HV и ожидаемом ходе. Дорогая или дешёвая сейчас волатильность для этой позиции?',
        'Предложи 2–3 конкретные корректировки с условиями срабатывания (цена, дата, P/L) и план выхода: тейк-профит, стоп, выход по времени.',
        'Если портфелей несколько — сравни их по соотношению риска и прибыли и по устойчивости к ошибке прогноза.',
      ],
      compare: [
        'Определи стратегию каждого портфеля и рыночный сценарий, на который она рассчитана.',
        'Сравни портфели: максимальный убыток, вероятность прибыли (оценочно), соотношение риск/прибыль, Θ на единицу риска, чувствительность к IV и к резкому движению.',
        'Какой портфель устойчивее к ошибке прогноза направления и к изменению волатильности? Какой лучше при текущих IV/HV и временной структуре?',
        'Укажи слабые места каждого и чем их можно закрыть.',
        'Итог: какой портфель ты бы выбрал при текущем рынке и почему; при каких условиях выбор меняется.',
      ],
      adjust: [
        'Кратко оцени текущее состояние позиции (P/L, греки, запас до точек безубыточности).',
        'Предложи план управления: при каких ценах, датах и уровнях P/L что делать — роллирование, добавление/закрытие ног, хедж дельты, перевод в другую конструкцию.',
        'Для каждой корректировки — что она меняет в профиле риска и чего стоит.',
        'Чёткий план выхода: тейк-профит, стоп-лосс, выход по времени (DTE), действия перед отчётностью и экспирацией.',
        'Учти ликвидность (спреды) при выходе.',
      ],
      explain: [
        'Объясни простым языком, что это за позиция и на что она рассчитана.',
        'Когда она зарабатывает и когда теряет — на примерах цены из таблицы сценариев.',
        'Что означают её греки на практике (сколько я зарабатываю/теряю за день, при движении цены на $1 и при изменении IV).',
        'Главные риски, о которых новичок обычно не думает.',
      ],
    } as Record<PromptTemplate, string[]>,
    format: 'Формат ответа: структурировано, с заголовками и таблицами, конкретные цифры и уровни, без общих слов. Если данных не хватает — скажи, каких, и сделай допущение явно.',
    disclaimer: 'Данные с задержкой и рассчитаны моделью; это запрос на анализ, а не торговая рекомендация.',
  },
  en: {
    title: (s: string) => `# Options position review: ${s}`,
    role: 'You are an experienced options trader and risk manager. Below is a position built in my options analyzer and the market context at the moment of export. Answer in English.',
    context: '## Context',
    ticker: 'Ticker', spot: 'Underlying price', dataTime: 'Data time', delayed: 'public feed, delayed up to ~15 minutes',
    today: 'Export date', model: 'Pricing model', rate: 'Risk-free rate', dividend: 'Dividend yield', pricingIv: 'IV used to price the position',
    portfolio: (id: number) => `## Portfolio P${id}`,
    legsHead: ['Side', 'Qty', 'Type', 'Strike', 'Expiration', 'DTE', 'Entry', 'Theo'],
    buy: 'Buy', sell: 'Sell', stock: 'Stock',
    net: 'Opening', credit: 'credit', debit: 'debit',
    greeks: 'Portfolio greeks', greeksNote: 'Δ in shares, Γ per $1, Θ in $/day, Vega in $ per 1 IV point',
    openPnl: 'Current model P/L', horizon: '"At expiration" horizon', sigma: '1σ to the horizon',
    be: 'Break-evens at expiration', none: 'none within ±3σ',
    extremes: 'Max profit / max loss at expiration within ±3σ',
    tails: 'Tails at expiration (price ×0.5 / ×1.5)',
    ivShock: 'IV sensitivity today (IV +5 / −5 pts)',
    multiExpiry: 'The portfolio has several expirations (calendar/diagonal): the "at expiration" P/L is at the nearest one, later legs are model-priced at the current IV.',
    shortItm: 'Short options in the money (early assignment risk)',
    scenarios: 'P/L scenarios',
    scenHead: ['Scenario', 'Price', 'Today', 'At expiration'],
    slice: 'slice', current: 'current',
    noPrice: 'No current price — greeks and scenarios were not computed.',
    market: '## Market',
    iv30: 'IV30', hv: 'HV20 / HV60 (historical volatility)', ivhv: 'IV30 / HV20', ivRank: 'IV Rank / IV Percentile',
    ivRankNote: (n: number) => `from a local history of ${n} days`, ivRankNone: 'no history yet (accumulated locally)',
    expHead: ['Expiration', 'DTE', 'ATM IV', '25Δ RR', '25Δ BF', 'Exp. move ±1σ', 'ATM straddle', 'P/C OI', 'Max pain', 'Call wall', 'Put wall', 'ATM spread'],
    term: 'IV term structure', shapes: { contango: 'contango', backwardation: 'backwardation', flat: 'flat' },
    termHead: ['Expiration', 'DTE', 'ATM IV', 'Forward IV', 'Event?'],
    eventYes: 'likely', eventNo: '',
    rrNote: '25Δ RR = 25Δ call IV − 25Δ put IV (negative: puts are richer). Call/Put wall — strikes with the largest open interest above/below the price.',
    task: '## Task',
    tasks: {
      risk: [
        'Identify the strategy of each portfolio and the market scenario it is betting on.',
        'Give a **critical** risk review: what has to happen for the position to lose the most; tail risks; exposure to Γ, Vega and Θ; early exercise and assignment risk; liquidity and slippage on exit.',
        'Check (with search, if available) earnings, dividend and major event dates before expiration and how they affect the position.',
        'Judge how realistic the scenario the position needs is, given the current IV, HV and expected move. Is volatility rich or cheap for this position?',
        'Suggest 2–3 concrete adjustments with triggers (price, date, P/L) and an exit plan: profit target, stop, time exit.',
        'If there are several portfolios — compare their risk/reward and robustness to a wrong forecast.',
      ],
      compare: [
        'Identify the strategy of each portfolio and the scenario it is built for.',
        'Compare the portfolios: max loss, estimated probability of profit, risk/reward, Θ per unit of risk, sensitivity to IV and to a sharp move.',
        'Which portfolio is more robust to a wrong directional forecast and to a volatility change? Which fits the current IV/HV and term structure better?',
        'Point out the weak spots of each and how to fix them.',
        'Bottom line: which portfolio you would choose in the current market and why; under which conditions the choice changes.',
      ],
      adjust: [
        'Briefly assess the current state of the position (P/L, greeks, distance to break-evens).',
        'Propose a management plan: at which prices, dates and P/L levels to do what — roll, add/close legs, delta hedge, convert into another structure.',
        'For each adjustment — what it changes in the risk profile and what it costs.',
        'A clear exit plan: profit target, stop loss, time exit (DTE), what to do before earnings and expiration.',
        'Account for liquidity (spreads) on exit.',
      ],
      explain: [
        'Explain in plain words what this position is and what it is betting on.',
        'When it makes and loses money — using prices from the scenario table.',
        'What its greeks mean in practice (how much I make/lose per day, per $1 move and per IV change).',
        'The main risks beginners usually overlook.',
      ],
    } as Record<PromptTemplate, string[]>,
    format: 'Answer format: structured, with headings and tables, concrete numbers and levels, no generic statements. If data is missing — say what, and state your assumptions explicitly.',
    disclaimer: 'The data is delayed and model-based; this is a request for analysis, not a trading recommendation.',
  },
};

export interface PromptInput {
  market: MarketContext;
  portfolios: PortfolioReport[];
}

export function buildAiPrompt(input: PromptInput, template: PromptTemplate, lang: PromptLang): string {
  const t = T[lang];
  const { market } = input;
  const out: string[] = [];
  out.push(t.title(market.symbol || '—'), '', t.role, '');

  out.push(t.context);
  out.push(`- ${t.ticker}: **${market.symbol || '—'}**`);
  out.push(`- ${t.spot}: **${market.spot === null ? '—' : `$${num(market.spot)}`}**`);
  out.push(`- ${t.dataTime}: ${market.dataTime ?? '—'} (${market.source ? `${market.source}, ` : ''}${t.delayed})`);
  out.push(`- ${t.today}: ${market.today}`);
  const models = [...new Set(input.portfolios.map(p => p.model))];
  out.push(`- ${t.model}: ${models.length ? models.join(', ') : '—'}`);
  out.push(`- ${t.rate}: ${pct(market.rate, 2)}; ${t.dividend}: ${pct(market.dividend, 2)}`);
  out.push(`- ${t.pricingIv}: ${pct(market.pricingIv)}`);
  out.push('');

  for (const p of input.portfolios) {
    out.push(t.portfolio(p.id));
    out.push('');
    out.push(table(t.legsHead, p.legs.map(l => [
      l.side === 'BUY' ? t.buy : t.sell,
      String(l.quantity),
      l.type === OptionType.STOCK ? t.stock : l.type,
      l.type === OptionType.STOCK ? '—' : num(l.strike),
      l.type === OptionType.STOCK ? '—' : l.expiration,
      l.type === OptionType.STOCK ? '—' : String(Math.round(l.dte)),
      num(l.entry),
      num(l.theo),
    ])));
    out.push('');
    out.push(`- ${t.net}: ${money(p.netCost)} (${p.netCost >= 0 ? t.credit : t.debit})`);
    if (!p.greeks) {
      out.push(`- ${t.noPrice}`, '');
      continue;
    }
    out.push(`- ${t.openPnl}: ${money(p.openPnl)}`);
    out.push(`- ${t.greeks}: Δ ${signedNum(p.greeks.delta, 1)}, Γ ${signedNum(p.greeks.gamma, 3)}, Θ ${money(p.greeks.theta)}, Vega ${money(p.greeks.vega)} (${t.greeksNote})`);
    if (p.horizonLabel) out.push(`- ${t.horizon}: ${p.horizonLabel} (${Math.round(p.horizonDte)} DTE); ${t.sigma}: ±$${num(p.sigma)}`);
    out.push(`- ${t.be}: ${p.breakEvens.length ? p.breakEvens.map(b => `$${num(b)}`).join(', ') : t.none}`);
    out.push(`- ${t.extremes}: ${money(p.maxProfit)} / ${money(p.maxLoss)}`);
    out.push(`- ${t.tails}: ${money(p.tailDown)} / ${money(p.tailUp)}`);
    out.push(`- ${t.ivShock}: ${money(p.ivUp)} / ${money(p.ivDown)}`);
    if (p.shortItm.length) out.push(`- ${t.shortItm}: ${p.shortItm.join('; ')}`);
    if (p.multiExpiry) out.push(`- ${t.multiExpiry}`);
    out.push('', `**${t.scenarios}**`, '');
    out.push(table(t.scenHead, p.scenarios.map(s => [
      s.label === 'slice' ? t.slice : s.label === '0' ? t.current : s.label,
      `$${num(s.price)}`, money(s.now), money(s.exp),
    ])));
    out.push('');
  }

  out.push(t.market);
  out.push(`- ${t.iv30}: ${pct(market.iv30)}`);
  out.push(`- ${t.hv}: ${pct(market.hv20)} / ${pct(market.hv60)}`);
  if (market.iv30 && market.hv20) out.push(`- ${t.ivhv}: ${num(market.iv30 / market.hv20)}`);
  out.push(`- ${t.ivRank}: ${market.ivRank === null ? t.ivRankNone : `${num(market.ivRank, 0)} / ${num(market.ivPercentile, 0)} (${t.ivRankNote(market.ivHistoryDays)})`}`);
  if (market.expiries.length) {
    out.push('');
    out.push(table(t.expHead, market.expiries.map(e => [
      e.expiration, String(Math.round(e.dte)), pct(e.atmIv), signedNum(e.rr25, 1), signedNum(e.bf25, 1),
      e.expectedMove === null ? '—' : `±$${num(e.expectedMove)}`, e.straddle === null ? '—' : `$${num(e.straddle)}`,
      num(e.pcOi), e.maxPain === null ? '—' : `$${num(e.maxPain)}`, e.callWall === null ? '—' : `$${num(e.callWall)}`,
      e.putWall === null ? '—' : `$${num(e.putWall)}`, pct(e.atmSpreadPct),
    ])));
    out.push('', t.rrNote);
  }
  if (market.term && market.term.points.length >= 2) {
    out.push('', `**${t.term}: ${t.shapes[market.term.shape]}**`, '');
    out.push(table(t.termHead, market.term.points.map(p => [
      p.expiration, String(Math.round(p.dte)), pct(p.atmIv), pct(p.forward), p.event ? t.eventYes : t.eventNo,
    ])));
  }
  out.push('');

  out.push(t.task);
  t.tasks[template].forEach((line, i) => out.push(`${i + 1}. ${line}`));
  out.push('', t.format, '', `_${t.disclaimer}_`);
  return out.join('\n');
}
