import { OptionChainData, OptionType, PricingModel } from '../types';
import { calculateOption, optionPrice } from '../services/pricingModels';
import { daysToExpiration } from './dates';
import { expirationKind, parseBoardExpiration } from './expirationKinds';
import { pnlAtHorizon, type PnlLeg } from './positionPnl';
import { findBreakEvens } from './breakEvens';

/**
 * Strategy catalog: the strategy descriptions of strategies/catalog.json plus the rules that
 * turn a strategy's «Создание» variants into legs on a real option board.
 *
 * A variant such as «Лонг колл А, шорт 2 колл В, лонг колл С» is parsed into
 * leg templates; the strike letters A–D become strikes counted from the ATM
 * strike in steps of N strikes (N edited in the card), and the expiration is
 * the nearest monthly (calendars: the nearest monthly and the next one).
 */

// ---------------------------------------------------------------- catalog text

export type CatalogLine = string | string[];

export interface CatalogSection {
  title: string;
  level: number;
  lines: CatalogLine[];
}

export interface CatalogImage {
  file: string;
  row: number;
  col: number;
}

/** One row of the «Оглавление» sheet. Flags are '0' (no), '1' (possible), '2' (yes). */
export interface CatalogOverview {
  no: number;
  name: string;
  call?: string;
  put?: string;
  long?: string;
  short?: string;
  sideways?: string;
  shortTerm?: string;
  longTerm?: string;
  rollDown?: string;
  rollUp?: string;
  usedWhen?: string;
  underlying?: string;
  volatility?: string;
  delta?: string;
  gamma?: string;
  theta?: string;
  vega?: string;
  bigMove?: string;
  volEffect?: string;
  timeDecay?: string;
  limitOnRise?: string;
  limitOnFall?: string;
  thumb?: string;
}

export interface CatalogStrategy {
  no: number;
  title: string;
  sections: CatalogSection[];
  /** Rows of the «Эффект» panel: [text] or [label, value]. */
  effect: string[][];
  /** Side blocks of the sheet (worked examples, pseudo-code), one line each. */
  side: string[];
  images: CatalogImage[];
  overview: CatalogOverview;
}

export interface CatalogGeneralSheet {
  key: string;
  title: string;
  rows: { r: number; cells: { c: number; v: string }[] }[];
  images: CatalogImage[];
}

export interface StrategyCatalogData {
  source: string;
  strategies: CatalogStrategy[];
  general: CatalogGeneralSheet[];
}

// ---------------------------------------------------------------- leg templates

export type StrikeSlot = 'A' | 'B' | 'C' | 'D';
export type ExpirationSlot = 'near' | 'far';

export interface LegTemplate {
  type: OptionType;
  side: 'BUY' | 'SELL';
  /** Contracts (options) or blocks of 100 shares (stock) per lot. */
  ratio: number;
  /** Strike letter; options only. */
  slot?: StrikeSlot;
  /** Which expiration the option is on; options only, 'near' by default. */
  exp?: ExpirationSlot;
  /** Stock sized to make the position's delta zero (strategies 36, 37). */
  deltaHedge?: boolean;
}

export interface VariantTemplate {
  /** The variant's text, as in the workbook. */
  label: string;
  /** Legs to build, or null when the variant is text only. */
  legs: LegTemplate[] | null;
  /** Parenthesised remark of the variant, or why it is not built. */
  note?: string;
  /** «Эквивалентная позиция …»: the strategy it points to. */
  ref?: number;
  /** The catalog line the variant was parsed from (looked up for the English text). */
  raw?: string;
}

export type ExpirationPlan = 'single' | 'calendar' | 'nearest';

export interface StrategyPlan {
  /** Slot positions in steps from ATM (a step is N strikes, or N points). */
  slots: Partial<Record<StrikeSlot, number>>;
  expirations: ExpirationPlan;
  /** 'strikes': a step is N strikes of the board; 'points': N points of price. */
  widthUnit: 'strikes' | 'points';
  defaultWidth: number;
  variants: VariantTemplate[];
}

const S = (pos: Partial<Record<StrikeSlot, number>>) => pos;

/** Default strike layout per strategy: A–D in steps from ATM. */
const SLOT_LAYOUT: Record<number, Partial<Record<StrikeSlot, number>>> = {
  1: S({ A: 1 }), 2: S({ A: 0 }), 3: S({ A: 0 }), 4: S({ A: 0 }), 5: S({ A: 0 }), 6: S({ A: 0 }),
  7: S({ A: 0 }), 8: S({ A: 0 }),
  9: S({ A: 0, B: 1 }), 10: S({ A: -1, B: 0 }), 11: S({ A: 0, B: 1 }), 12: S({ A: -1, B: 0 }),
  13: S({ A: 0 }), 14: S({ A: 0 }),
  15: S({ A: -1, B: 0, C: 1 }), 16: S({ A: -1, B: 0, C: 1 }),
  17: S({ A: 0, B: 1 }), 18: S({ A: -1, B: 0 }),
  19: S({ A: 1 }), 20: S({ A: -1 }),
  21: S({ A: 0, B: 1 }), 22: S({ A: -1, B: 0 }),
  23: S({ A: -1, B: 1 }), 24: S({ A: -1, B: 1 }),
  25: S({ A: 0 }), 26: S({ A: 0 }),
  27: S({ A: -1, B: 1 }), 28: S({ A: -1, B: 1 }),
  29: S({ A: -2, B: -1, C: 1, D: 2 }), 30: S({ A: -2, B: -1, C: 1, D: 2 }),
  31: S({ A: 0 }), 32: S({ A: -1, B: 1 }),
  33: S({ A: 0 }), 34: S({ A: 0 }),
  35: S({ A: 0, B: 1, C: 2 }),
  36: S({ A: 0 }), 37: S({ A: 0 }),
  38: S({ A: -1, B: 1 }),
  40: S({ A: 0 }),
  42: S({ A: 0 }),
  46: S({ A: 0, B: 1 }),
  47: S({ A: 0, B: 1 }),
};

const CALENDARS = new Set([13, 14, 19, 20, 31, 32, 40]);

const leg = (side: 'BUY' | 'SELL', ratio: number, type: OptionType, slot?: StrikeSlot, exp?: ExpirationSlot): LegTemplate =>
  ({ side, ratio, type, ...(slot ? { slot } : {}), ...(exp ? { exp } : {}) });
const C = OptionType.CALL;
const P = OptionType.PUT;
const STK = OptionType.STOCK;

/**
 * Strategies whose «Создание» is prose, not a leg list: their variants are
 * written out here. Each label says what is built.
 */
const MANUAL_VARIANTS: Record<number, VariantTemplate[]> = {
  2: [
    { label: 'Лонг базовый актив, лонг пут А (около денег)', legs: [leg('BUY', 1, STK), leg('BUY', 1, P, 'A')] },
    { label: 'Эквивалентная позиция: покупка опциона колл', legs: null, ref: 3 },
  ],
  13: [{ label: 'Шорт колл А (ближняя), лонг колл А (дальняя)', legs: [leg('SELL', 1, C, 'A', 'near'), leg('BUY', 1, C, 'A', 'far')] }],
  14: [{ label: 'Шорт пут А (ближняя), лонг пут А (дальняя)', legs: [leg('SELL', 1, P, 'A', 'near'), leg('BUY', 1, P, 'A', 'far')] }],
  19: [
    { label: 'Шорт 2 колл А (ближняя), лонг колл А (дальняя)', legs: [leg('SELL', 2, C, 'A', 'near'), leg('BUY', 1, C, 'A', 'far')] },
    { label: 'Шорт 3 колл А (ближняя), лонг 2 колл А (дальняя)', legs: [leg('SELL', 3, C, 'A', 'near'), leg('BUY', 2, C, 'A', 'far')] },
  ],
  20: [
    { label: 'Шорт 2 пут А (ближняя), лонг пут А (дальняя)', legs: [leg('SELL', 2, P, 'A', 'near'), leg('BUY', 1, P, 'A', 'far')] },
    { label: 'Шорт 3 пут А (ближняя), лонг 2 пут А (дальняя)', legs: [leg('SELL', 3, P, 'A', 'near'), leg('BUY', 2, P, 'A', 'far')] },
  ],
  31: [{
    label: 'Шорт колл А + шорт пут А (ближняя), лонг колл А + лонг пут А (дальняя)',
    legs: [leg('SELL', 1, C, 'A', 'near'), leg('SELL', 1, P, 'A', 'near'), leg('BUY', 1, C, 'A', 'far'), leg('BUY', 1, P, 'A', 'far')],
  }],
  32: [{
    label: 'Шорт 2 пут А + шорт 2 колл В (ближняя), лонг пут А + лонг колл В (дальняя)',
    legs: [leg('SELL', 2, P, 'A', 'near'), leg('SELL', 2, C, 'B', 'near'), leg('BUY', 1, P, 'A', 'far'), leg('BUY', 1, C, 'B', 'far')],
  }],
  35: [{ label: 'Лонг колл А, шорт 2 колл В, лонг 3 колл С', legs: [leg('BUY', 1, C, 'A'), leg('SELL', 2, C, 'B'), leg('BUY', 3, C, 'C')] }],
  36: [
    { label: 'Лонг колл А, шорт акции на дельту (итоговая дельта 0)', legs: [leg('BUY', 1, C, 'A'), { type: STK, side: 'SELL', ratio: 1, deltaHedge: true }] },
    { label: 'Лонг пут А, лонг акции на дельту (итоговая дельта 0)', legs: [leg('BUY', 1, P, 'A'), { type: STK, side: 'BUY', ratio: 1, deltaHedge: true }] },
  ],
  37: [
    { label: 'Шорт колл А, лонг акции на дельту (итоговая дельта 0)', legs: [leg('SELL', 1, C, 'A'), { type: STK, side: 'BUY', ratio: 1, deltaHedge: true }] },
    { label: 'Шорт пут А, шорт акции на дельту (итоговая дельта 0)', legs: [leg('SELL', 1, P, 'A'), { type: STK, side: 'SELL', ratio: 1, deltaHedge: true }] },
  ],
  38: [{
    label: 'Лонг колл А, шорт колл В, лонг пут В, шорт пут А (бычий колл спред + медвежий пут спред)',
    legs: [leg('BUY', 1, C, 'A'), leg('SELL', 1, C, 'B'), leg('BUY', 1, P, 'B'), leg('SELL', 1, P, 'A')],
  }],
  40: [
    { label: 'Шорт колл А (дальняя), лонг колл А (ближняя)', legs: [leg('SELL', 1, C, 'A', 'far'), leg('BUY', 1, C, 'A', 'near')] },
    { label: 'Шорт пут А (дальняя), лонг пут А (ближняя)', legs: [leg('SELL', 1, P, 'A', 'far'), leg('BUY', 1, P, 'A', 'near')] },
  ],
  42: [{ label: 'Синтетический стрэддл: лонг 2 колл А, шорт базовый актив', legs: [leg('BUY', 2, C, 'A'), leg('SELL', 1, STK)] }],
  46: [
    { label: 'Этап 1: шорт пут А (обеспеченный деньгами)', legs: [leg('SELL', 1, P, 'A')] },
    { label: 'Этап 3: лонг базовый актив, шорт колл В (покрытый колл)', legs: [leg('BUY', 1, STK), leg('SELL', 1, C, 'B')] },
  ],
  47: [{ label: 'Шорт колл А (ATM), лонг колл В = А + ширина (кредитный спред, 0DTE)', legs: [leg('SELL', 1, C, 'A'), leg('BUY', 1, C, 'B')] }],
};

const LETTERS: Record<string, StrikeSlot> = { A: 'A', B: 'B', C: 'C', D: 'D', 'А': 'A', 'В': 'B', 'С': 'C', 'Д': 'D' };

const TOKEN = /^(лонг|шорт)\s+(?:(\d+)\s*х?\s+)?(колл|копл|кол|пут|базов\S*\s+(?:актив|инструмент))(?:\s+([ABCDАВСД]))?$/i;

/**
 * «2. Лонг пут А, шорт колл В. лонг базовый актив.» → leg templates, or null
 * when any part of it is not a leg («ПРОВЕРИТЬ: …», prose).
 */
export function parseVariantLegs(text: string): LegTemplate[] | null {
  const body = text
    .replace(/^\s*\d+\.\s*/, '')
    .replace(/\([^)]*\)/g, '')
    .trim();
  if (!body) return null;
  const parts = body.split(/[,.;]/).map(part => part.trim().replace(/\s+/g, ' ')).filter(Boolean);
  if (!parts.length) return null;
  const legs: LegTemplate[] = [];
  for (const part of parts) {
    const m = TOKEN.exec(part);
    if (!m) return null;
    const side = m[1].toLowerCase() === 'лонг' ? 'BUY' : 'SELL';
    const ratio = m[2] ? Number(m[2]) : 1;
    const what = m[3].toLowerCase();
    if (what.startsWith('базов')) {
      if (m[4]) return null;
      legs.push({ type: OptionType.STOCK, side, ratio });
      continue;
    }
    // «Шорт колл, лонг базовый актив»: a single strike without a letter is A.
    const slot = m[4] ? LETTERS[m[4].toUpperCase()] : 'A';
    if (!slot) return null;
    legs.push({ type: what === 'пут' ? OptionType.PUT : OptionType.CALL, side, ratio, slot });
  }
  return legs;
}

const variantNote = (text: string) => {
  const m = /\(([^)]*)\)/.exec(text);
  return m ? m[1].trim() : undefined;
};

/** Lines of the strategy's «Создание» section that are numbered variants. */
export function creationLines(strategy: CatalogStrategy): string[] {
  const section = strategy.sections.find(s => s.title.startsWith('Создание'));
  if (!section) return [];
  return section.lines.map(line => (Array.isArray(line) ? line[0] : line)).filter(line => /^\s*\d+\.\s*\S/.test(line) || TOKEN.test(line.split(',')[0]?.trim() ?? ''));
}

const normName = (name: string) => name.toLowerCase().replace(/[^a-zа-яё ]/gi, ' ').replace(/\s+/g, ' ').trim();

/** The plan for one strategy: its strike layout, expirations and variants. */
export function strategyPlan(strategy: CatalogStrategy, all: CatalogStrategy[]): StrategyPlan {
  const no = strategy.no;
  const expirations: ExpirationPlan = no === 47 ? 'nearest' : CALENDARS.has(no) ? 'calendar' : 'single';
  const widthUnit = no === 47 ? 'points' : 'strikes';
  const defaultWidth = no === 47 ? 5 : 2;
  let variants: VariantTemplate[];
  if (MANUAL_VARIANTS[no]) {
    variants = MANUAL_VARIANTS[no];
  } else {
    variants = creationLines(strategy).map(text => {
      const label = text.replace(/^\s*\d+\.\s*/, '').replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+([.,])/g, '$1').trim();
      const eq = /^Эквивалентная позиция\s+(.+)$/i.exec(label);
      if (eq) {
        const wanted = normName(eq[1]);
        const target = all.find(s => s.no !== no && normName(s.overview.name || s.title).startsWith(wanted.slice(0, 24)));
        return { label, legs: null, ref: target?.no, note: target ? undefined : 'Эквивалентная позиция', raw: text };
      }
      const legs = parseVariantLegs(text);
      return { label, legs, note: legs ? variantNote(text) : 'Описание без однозначного набора ног', raw: text };
    });
  }
  return { slots: SLOT_LAYOUT[no] ?? {}, expirations, widthUnit, defaultWidth, variants };
}

export const isBuildable = (plan: StrategyPlan) => plan.variants.some(v => v.legs && v.legs.length);

// ---------------------------------------------------------------- expirations

/**
 * Expirations a strategy is built on. 'single': the nearest monthly with at
 * least one day left; 'calendar': that one and the next monthly; 'nearest': the
 * nearest expiration of any kind (0DTE). Without a monthly in the list the
 * nearest expiration ≥ 7 days stands in (and the one after it for the far leg).
 */
export function pickStrategyExpirations(
  available: string[],
  plan: ExpirationPlan,
  now = new Date(),
): { near: string | null; far: string | null } {
  const dated = available
    .map(exp => ({ exp, date: parseBoardExpiration(exp), dte: daysToExpiration(exp, now) }))
    .filter(x => x.date)
    .sort((a, b) => a.date!.getTime() - b.date!.getTime());
  if (!dated.length) return { near: null, far: null };
  if (plan === 'nearest') return { near: dated[0].exp, far: null };
  const live = dated.filter(x => x.dte >= 1);
  const monthlies = live.filter(x => expirationKind(x.date!) === 'Monthly');
  const near = monthlies[0] ?? live.find(x => x.dte >= 7) ?? live[0] ?? null;
  if (!near) return { near: null, far: null };
  if (plan !== 'calendar') return { near: near.exp, far: null };
  const later = live.filter(x => x.date!.getTime() > near.date!.getTime());
  const far = later.find(x => expirationKind(x.date!) === 'Monthly') ?? later[0] ?? null;
  return { near: near.exp, far: far?.exp ?? null };
}

// ---------------------------------------------------------------- building

export interface StrategyBuildParams {
  spot: number;
  /** N: strikes (or points) per step. */
  width: number;
  /** Moves the centre (ATM) by this many strikes. */
  shift: number;
  /** Lots: every ratio is multiplied by it. */
  lots: number;
  near: { expiration: string; chain: OptionChainData };
  far?: { expiration: string; chain: OptionChainData } | null;
  /** Model price per share, for a contract with no usable bid/ask. */
  modelPrice: (type: OptionType, strike: number, expiration: string) => number;
  /** Model delta per share (call 0…1, put −1…0). */
  modelDelta: (type: OptionType, strike: number, expiration: string) => number;
}

export interface BuiltLeg {
  type: OptionType;
  side: 'BUY' | 'SELL';
  /** Contracts, or shares for stock. */
  quantity: number;
  strike: number;
  expiration: string;
  /** Per share: bid for a sale, ask for a purchase, model price otherwise. */
  price: number;
  priceSource: 'bid' | 'ask' | 'model' | 'spot';
  slot?: StrikeSlot;
}

export interface StrategyBuild {
  legs: BuiltLeg[];
  strikes: Partial<Record<StrikeSlot, number>>;
  warnings: string[];
}

const strikesOf = (chain: OptionChainData, type?: OptionType) => {
  const set = new Set<number>();
  if (type !== OptionType.PUT) chain.calls.forEach(c => Number.isFinite(c.strike) && set.add(c.strike));
  if (type !== OptionType.CALL) chain.puts.forEach(p => Number.isFinite(p.strike) && set.add(p.strike));
  return [...set].sort((a, b) => a - b);
};

const nearestIndex = (values: number[], target: number) => {
  let best = 0;
  values.forEach((v, i) => { if (Math.abs(v - target) < Math.abs(values[best] - target)) best = i; });
  return best;
};

/** Strikes for the plan's slots on the near board. */
export function slotStrikes(plan: StrategyPlan, chain: OptionChainData, params: Pick<StrategyBuildParams, 'spot' | 'width' | 'shift'>) {
  const strikes = strikesOf(chain);
  const warnings: string[] = [];
  const out: Partial<Record<StrikeSlot, number>> = {};
  if (!strikes.length) return { strikes: out, warnings: ['На доске нет страйков'] };
  const atm = nearestIndex(strikes, params.spot) + Math.round(params.shift || 0);
  const width = Math.max(1, Math.round(params.width || 1));
  for (const [slot, pos] of Object.entries(plan.slots) as [StrikeSlot, number][]) {
    if (plan.widthUnit === 'points') {
      const centre = strikes[Math.min(strikes.length - 1, Math.max(0, atm))];
      const target = centre + pos * width;
      out[slot] = strikes[nearestIndex(strikes, target)];
      if (Math.abs(out[slot]! - target) > 1e-9) warnings.push(`Страйк ${slot}: нет ${target}, взят ближайший ${out[slot]}`);
      continue;
    }
    const raw = atm + pos * width;
    const idx = Math.min(strikes.length - 1, Math.max(0, raw));
    if (idx !== raw) warnings.push(`Страйк ${slot} вышел за край доски — взят крайний ${strikes[idx]}`);
    out[slot] = strikes[idx];
  }
  return { strikes: out, warnings };
}

const quoteOf = (chain: OptionChainData, type: OptionType, strike: number) =>
  (type === OptionType.CALL ? chain.calls : chain.puts).find(c => Math.abs(c.strike - strike) < 1e-9);

/** Builds a variant on the given boards. */
export function buildStrategy(plan: StrategyPlan, variant: VariantTemplate, params: StrategyBuildParams): StrategyBuild {
  const warnings: string[] = [];
  if (!variant.legs || !variant.legs.length) return { legs: [], strikes: {}, warnings: ['Этот вариант не собирается автоматически'] };
  const { strikes, warnings: slotWarnings } = slotStrikes(plan, params.near.chain, params);
  warnings.push(...slotWarnings);
  const lots = Math.max(1, Math.round(params.lots || 1));
  const legs: BuiltLeg[] = [];
  const hedges: LegTemplate[] = [];
  for (const tpl of variant.legs) {
    if (tpl.type === OptionType.STOCK) {
      if (tpl.deltaHedge) { hedges.push(tpl); continue; }
      legs.push({ type: OptionType.STOCK, side: tpl.side, quantity: tpl.ratio * 100 * lots, strike: 0, expiration: 'PERPETUAL', price: params.spot, priceSource: 'spot' });
      continue;
    }
    const board = tpl.exp === 'far' ? params.far : params.near;
    if (!board) {
      warnings.push('Нет дальней экспирации для календарной ноги');
      return { legs: [], strikes, warnings };
    }
    const wanted = strikes[tpl.slot ?? 'A'];
    if (wanted === undefined) {
      warnings.push(`Для страйка ${tpl.slot} нет положения в шаблоне`);
      return { legs: [], strikes, warnings };
    }
    const own = strikesOf(board.chain, tpl.type);
    if (!own.length) {
      warnings.push(`На доске ${board.expiration} нет ${tpl.type === OptionType.CALL ? 'коллов' : 'путов'}`);
      return { legs: [], strikes, warnings };
    }
    const strike = own[nearestIndex(own, wanted)];
    if (Math.abs(strike - wanted) > 1e-9) warnings.push(`${board.expiration}: страйка ${wanted} нет, взят ${strike}`);
    const quote = quoteOf(board.chain, tpl.type, strike);
    const market = tpl.side === 'SELL' ? quote?.bid : quote?.ask;
    const usable = market !== undefined && Number.isFinite(market) && market > 0;
    const price = usable ? market! : Math.max(0, params.modelPrice(tpl.type, strike, board.expiration));
    if (!usable) warnings.push(`${tpl.type} ${strike} ${board.expiration}: нет ${tpl.side === 'SELL' ? 'bid' : 'ask'}, цена по модели`);
    legs.push({
      type: tpl.type, side: tpl.side, quantity: tpl.ratio * lots, strike, expiration: board.expiration,
      price, priceSource: usable ? (tpl.side === 'SELL' ? 'bid' : 'ask') : 'model', slot: tpl.slot,
    });
  }
  if (hedges.length) {
    const optionDelta = legs.reduce((sum, l) => {
      if (l.type === OptionType.STOCK) return sum + (l.side === 'BUY' ? 1 : -1) * l.quantity;
      return sum + (l.side === 'BUY' ? 1 : -1) * l.quantity * 100 * params.modelDelta(l.type, l.strike, l.expiration);
    }, 0);
    const shares = Math.round(Math.abs(optionDelta));
    if (shares > 0) {
      const side: 'BUY' | 'SELL' = optionDelta > 0 ? 'SELL' : 'BUY';
      if (side !== hedges[0].side) warnings.push('Знак дельты не совпал с описанием — хедж взят по фактической дельте');
      legs.push({ type: OptionType.STOCK, side, quantity: shares, strike: 0, expiration: 'PERPETUAL', price: params.spot, priceSource: 'spot' });
    }
  }
  return { legs, strikes, warnings };
}

/** Net premium of built legs, in money (positive: paid, negative: received). */
export function netCost(legs: BuiltLeg[]): number {
  return legs.reduce((sum, l) => {
    const mult = l.type === OptionType.STOCK ? 1 : 100;
    return sum + (l.side === 'BUY' ? 1 : -1) * l.price * l.quantity * mult;
  }, 0);
}

// ---------------------------------------------------------------- characteristics

export type Flag = 0 | 1 | 2;
export const flag = (value: string | undefined): Flag => (value === '2' ? 2 : value === '1' ? 1 : 0);

/** A greek's sign for the strategy: from «Оглавление», else from its «Эффект» panel. */
export function greekSign(strategy: CatalogStrategy, greek: 'delta' | 'gamma' | 'theta' | 'vega'): string | undefined {
  const fromOverview = strategy.overview[greek];
  if (fromOverview !== undefined && fromOverview !== '') return fromOverview;
  const label = { delta: 'Дельта', gamma: 'Гамма', theta: 'Тета', vega: 'Вега' }[greek];
  const row = strategy.effect.find(r => r.length > 1 && r[0] === label);
  return row?.[1];
}

/** Volatility stance: «Покупка» / «Продажа», else from the vega sign. */
export function volatilityStance(strategy: CatalogStrategy): 'Покупка' | 'Продажа' | undefined {
  const v = strategy.overview.volatility;
  if (v === 'Покупка' || v === 'Продажа') return v;
  const vega = greekSign(strategy, 'vega');
  if (vega === '+') return 'Покупка';
  if (vega === '-') return 'Продажа';
  return undefined;
}

export interface CatalogFilter {
  query: string;
  direction: Array<'long' | 'short' | 'sideways'>;
  horizon: Array<'shortTerm' | 'longTerm'>;
  options: Array<'call' | 'put'>;
  volatility: Array<'Покупка' | 'Продажа'>;
  greeks: Partial<Record<'delta' | 'gamma' | 'theta' | 'vega', '+' | '-' | '0'>>;
  buildableOnly: boolean;
}

export const EMPTY_FILTER: CatalogFilter = { query: '', direction: [], horizon: [], options: [], volatility: [], greeks: {}, buildableOnly: false };

/** True when the strategy passes the filter. A flag filter passes on '1' or '2'. */
export function matchesFilter(strategy: CatalogStrategy, plan: StrategyPlan, filter: CatalogFilter): boolean {
  const q = filter.query.trim().toLowerCase();
  if (q) {
    const hay = `${strategy.no} ${strategy.overview.name} ${strategy.title} ${strategy.overview.usedWhen ?? ''}`.toLowerCase();
    if (!q.split(/\s+/).every(word => hay.includes(word))) return false;
  }
  const o = strategy.overview;
  if (filter.direction.length && !filter.direction.some(k => flag(o[k]) > 0)) return false;
  if (filter.horizon.length && !filter.horizon.some(k => flag(o[k]) > 0)) return false;
  if (filter.options.length && !filter.options.every(k => flag(o[k]) > 0)) return false;
  if (filter.volatility.length) {
    const stance = volatilityStance(strategy);
    if (!stance || !filter.volatility.includes(stance)) return false;
  }
  for (const [greek, sign] of Object.entries(filter.greeks) as ['delta' | 'gamma' | 'theta' | 'vega', string][]) {
    if (!sign) continue;
    if (greekSign(strategy, greek) !== sign) return false;
  }
  if (filter.buildableOnly && !isBuildable(plan)) return false;
  return true;
}

// ---------------------------------------------------------------- payoff preview

/** Model value per share of an option with `days` left at `spot`. */
export type PreviewPricer = (type: OptionType, spot: number, strike: number, days: number) => number;

export interface PreviewCurves {
  prices: number[];
  /** P/L at the nearest expiration (later legs at model value). */
  expiry: number[];
  /** P/L today at model values. */
  today: number[];
  /** Days to the nearest expiration. */
  horizon: number;
  breakEvens: number[];
}

/** Price range the preview spans: the strikes and the spot, with margin on both sides. */
export function previewRange(legs: BuiltLeg[], spot: number): [number, number] {
  const marks = [spot, ...legs.filter(l => l.type !== OptionType.STOCK).map(l => l.strike)];
  const lo = Math.min(...marks);
  const hi = Math.max(...marks);
  const pad = Math.max((hi - lo) * 0.6, spot * 0.05);
  return [Math.max(0.01, lo - pad), hi + pad];
}

export function previewCurves(legs: BuiltLeg[], spot: number, pricer: PreviewPricer, now = new Date(), samples = 121): PreviewCurves {
  const pnlLegs: PnlLeg[] = legs.map(l => ({
    type: l.type, side: l.side, quantity: l.quantity, price: l.price, strike: l.strike,
    dte: l.type === OptionType.STOCK ? 0 : daysToExpiration(l.expiration, now),
  }));
  const optionDays = pnlLegs.filter(l => l.type !== OptionType.STOCK).map(l => l.dte);
  const horizon = optionDays.length ? Math.min(...optionDays) : 0;
  const [lo, hi] = previewRange(legs, spot);
  const prices: number[] = [];
  const expiry: number[] = [];
  const today: number[] = [];
  for (let i = 0; i < samples; i += 1) {
    const s = lo + ((hi - lo) * i) / (samples - 1);
    prices.push(s);
    expiry.push(pnlAtHorizon(pnlLegs, s, horizon, pricer));
    today.push(pnlAtHorizon(pnlLegs, s, 0, pricer));
  }
  const breakEvens = findBreakEvens(price => pnlAtHorizon(pnlLegs, price, horizon, pricer), lo, hi, { samples: 200 });
  return { prices, expiry, today, horizon, breakEvens };
}

/**
 * A model board for previews without market data: strikes every 1 around
 * spot 100, priced by Black-Scholes at 25% IV.
 */
export function syntheticChain(expiration: string, days: number, spot = 100, iv = 0.25): OptionChainData {
  const strikes: number[] = [];
  for (let k = Math.round(spot * 0.6); k <= Math.round(spot * 1.4); k += 1) strikes.push(k);
  const quote = (type: OptionType, k: number) => {
    const price = optionPrice(PricingModel.BLACK_SCHOLES, type, spot, k, Math.max(days, 0) / 365, 0.04, iv, 0);
    return { strike: k, bid: price, ask: price, last: price, vol: 0, iv };
  };
  return {
    expiration,
    timestamp: 0,
    source: 'model',
    calls: strikes.map(k => quote(OptionType.CALL, k)),
    puts: strikes.map(k => quote(OptionType.PUT, k)),
  };
}

const addDays = (now: Date, days: number) => {
  const d = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate() + days));
  return `${d.getUTCDate()} ${['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'][d.getUTCMonth()]} ${String(d.getUTCFullYear()).slice(2)}`;
};

/** Expiration P/L of a variant on the model board: the shape for the list's icons. */
export function modelShape(plan: StrategyPlan, variant: VariantTemplate, now = new Date()): number[] | null {
  if (!variant.legs || !variant.legs.length) return null;
  const nearDays = plan.expirations === 'nearest' ? 1 : 30;
  const nearExp = addDays(now, nearDays);
  const farExp = addDays(now, 65);
  const pricer: PreviewPricer = (type, s, k, days) =>
    optionPrice(PricingModel.BLACK_SCHOLES, type, s, k, days / 365, 0.04, 0.25, 0);
  const built = buildStrategy(plan, variant, {
    spot: 100,
    width: plan.widthUnit === 'points' ? 5 : 4,
    shift: 0,
    lots: 1,
    near: { expiration: nearExp, chain: syntheticChain(nearExp, nearDays) },
    far: plan.expirations === 'calendar' ? { expiration: farExp, chain: syntheticChain(farExp, 65) } : null,
    modelPrice: (type, k) => pricer(type, 100, k, nearDays),
    modelDelta: (type, k, exp) =>
      calculateOption(PricingModel.BLACK_SCHOLES, type, 100, k, (exp === farExp ? 65 : nearDays) / 365, 0.04, 0.25, 0).greeks.delta,
  });
  if (!built.legs.length) return null;
  return previewCurves(built.legs, 100, pricer, now, 41).expiry;
}
