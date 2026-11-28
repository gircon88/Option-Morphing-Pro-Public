import { OptionType } from '../types';

/**
 * P&L of a position at a horizon, for positions whose legs expire on different
 * dates (calendars, diagonals, double diagonals …).
 *
 * At a horizon H (days from today) a leg that has expired by then (dte ≤ H) is
 * worth its intrinsic value; a leg that is still alive is worth its model value
 * with dte − H days left. Valuing every leg at intrinsic — what the chart used
 * to do for "at expiration" — is only right when all legs share one date: for a
 * calendar it drops the long leg's remaining time value and draws a
 * debit-spread profile instead of the real tent.
 *
 * The chart's horizons are the position's own expiration dates: the nearest one
 * (the main "Exp P&L" curve) and each later one (extra dashed curves).
 */
export interface PnlLeg {
  type: OptionType;
  side: 'BUY' | 'SELL';
  quantity: number;
  /** Entry price per share / per contract unit. */
  price: number;
  strike: number;
  /** Days to expiration from today (ignored for stock). */
  dte: number;
}

/** Model value of one option with `days` left at underlying price `spot`. */
export type OptionPricer = (type: OptionType, spot: number, strike: number, days: number) => number;

export const intrinsicValue = (type: OptionType, spot: number, strike: number) =>
  type === OptionType.CALL ? Math.max(0, spot - strike) : type === OptionType.PUT ? Math.max(0, strike - spot) : spot;

/** The position's distinct option expirations, nearest first (in days from today). */
export function expirationHorizons(legs: PnlLeg[]): number[] {
  return [...new Set(legs.filter(leg => leg.type !== OptionType.STOCK).map(leg => Math.max(0, leg.dte)))].sort((a, b) => a - b);
}

export function pnlAtHorizon(legs: PnlLeg[], spot: number, horizon: number, pricer: OptionPricer): number {
  let total = 0;
  for (const leg of legs) {
    const side = leg.side === 'BUY' ? 1 : -1;
    if (leg.type === OptionType.STOCK) {
      total += (spot - leg.price) * leg.quantity * side;
      continue;
    }
    const left = Math.max(0, leg.dte) - horizon;
    const value = left <= 0 ? intrinsicValue(leg.type, spot, leg.strike) : pricer(leg.type, spot, leg.strike, left);
    total += (value - leg.price) * 100 * leg.quantity * side;
  }
  return total;
}
