import { PricingModel, type ChartCurve } from '../types';
import { PORTFOLIO_IDS, type PortfolioId } from '../domain/portfolioGroups';

/**
 * The chart header's settings per portfolio (1–4) and the active portfolio,
 * per ticker, kept in localStorage so the next start opens where the user left.
 */
export const PORTFOLIO_VIEWS_KEY = 'om_portfolio_views_v1';

export interface PortfolioSettings {
  /** Days passed from today on the Days-to-Expiration slider. */
  daysPassed: number;
  iv: number;
  probRange: 0 | 1 | 2 | 3;
  curves: ChartCurve[];
  model: PricingModel;
  /** Picked expiration label ('' = the portfolio's nearest). */
  exp: string;
}

export interface PortfolioView {
  active: PortfolioId;
  settings: Partial<Record<PortfolioId, PortfolioSettings>>;
}

const CURVES: ChartCurve[] = ['pnl', 'delta', 'gamma', 'theta', 'vega'];
const MODELS = new Set(Object.values(PricingModel));

/** A stored settings record, or null when it is not one. */
export function cleanSettings(raw: unknown): PortfolioSettings | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const daysPassed = Number(r.daysPassed);
  const iv = Number(r.iv);
  if (!Number.isFinite(daysPassed) || !Number.isFinite(iv) || iv <= 0) return null;
  const probRange = [0, 1, 2, 3].includes(Number(r.probRange)) ? (Number(r.probRange) as 0 | 1 | 2 | 3) : 0;
  const curves = Array.isArray(r.curves) ? CURVES.filter(c => (r.curves as unknown[]).includes(c)) : [];
  return {
    daysPassed: Math.max(0, Math.round(daysPassed)),
    iv: Math.min(300, iv),
    probRange,
    curves: curves.length ? curves : ['pnl'],
    model: MODELS.has(r.model as PricingModel) ? (r.model as PricingModel) : PricingModel.BLACK_SCHOLES,
    exp: typeof r.exp === 'string' ? r.exp : '',
  };
}

export function cleanView(raw: unknown): PortfolioView | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const active = (PORTFOLIO_IDS as readonly number[]).includes(Number(r.active)) ? (Number(r.active) as PortfolioId) : 1;
  const settings: Partial<Record<PortfolioId, PortfolioSettings>> = {};
  const stored = r.settings && typeof r.settings === 'object' ? (r.settings as Record<string, unknown>) : {};
  for (const id of PORTFOLIO_IDS) {
    const clean = cleanSettings(stored[id]);
    if (clean) settings[id] = clean;
  }
  return { active, settings };
}

const readAll = (): Record<string, unknown> => {
  try {
    const parsed = JSON.parse(localStorage.getItem(PORTFOLIO_VIEWS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

export function loadPortfolioView(symbol: string): PortfolioView | null {
  return cleanView(readAll()[symbol.toUpperCase()]);
}

export function savePortfolioView(symbol: string, view: PortfolioView) {
  if (!symbol) return;
  try {
    const all = readAll();
    all[symbol.toUpperCase()] = view;
    localStorage.setItem(PORTFOLIO_VIEWS_KEY, JSON.stringify(all));
  } catch {
    // Storage full or unavailable: the settings simply are not kept.
  }
}
