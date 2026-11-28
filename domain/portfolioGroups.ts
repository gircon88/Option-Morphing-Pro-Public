import type { OptionLeg } from '../types';

/**
 * Portfolios 1–4 of the Portfolio Composition table: every leg belongs to one
 * (new legs to 1). With legs in more than one portfolio the table shows a
 * group per portfolio with its own subtotals and the chart draws one set of
 * curves per portfolio, so strategies can be compared side by side.
 */
export const PORTFOLIO_IDS = [1, 2, 3, 4] as const;
export type PortfolioId = typeof PORTFOLIO_IDS[number];

/** One colour per portfolio, used by the table's group bars and the chart's curves. */
export const PORTFOLIO_COLORS: Record<PortfolioId, string> = {
  1: '#10b981',
  2: '#60a5fa',
  3: '#fb7185',
  4: '#e879f9',
};

/** The leg's portfolio; anything missing or out of range counts as 1. */
export function portfolioOf(leg: Pick<OptionLeg, 'portfolio'>): PortfolioId {
  const id = Math.round(Number(leg.portfolio));
  return (PORTFOLIO_IDS as readonly number[]).includes(id) ? (id as PortfolioId) : 1;
}

export interface PortfolioGroup<T> {
  id: PortfolioId;
  legs: T[];
}

/** Legs by portfolio, in portfolio order, keeping the legs' own order; empty portfolios are left out. */
export function groupByPortfolio<T extends Pick<OptionLeg, 'portfolio'>>(legs: T[]): PortfolioGroup<T>[] {
  return PORTFOLIO_IDS
    .map(id => ({ id, legs: legs.filter(leg => portfolioOf(leg) === id) }))
    .filter(group => group.legs.length > 0);
}

/** True when the legs span more than one portfolio (the comparison view). */
export const isMultiPortfolio = (legs: Pick<OptionLeg, 'portfolio'>[]) => groupByPortfolio(legs).length > 1;
