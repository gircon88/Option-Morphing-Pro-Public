import { OptionChainData, RealOptionContract } from '../types';

/**
 * Liquidity and open interest of one option board: per-strike spreads and
 * tradeability, the OI profile, put/call ratios, max pain and the OI walls.
 */

export interface LiquidityRow {
  strike: number;
  call?: RealOptionContract;
  put?: RealOptionContract;
  callSpreadPct: number | null;
  putSpreadPct: number | null;
  callOi: number;
  putOi: number;
  callVolume: number;
  putVolume: number;
}

/** Bid/ask spread as a percent of the mid; null without a two-sided quote. */
export function spreadPct(c?: RealOptionContract): number | null {
  if (!c || !(c.bid > 0) || !(c.ask > 0) || c.ask < c.bid) return null;
  const mid = (c.bid + c.ask) / 2;
  return ((c.ask - c.bid) / mid) * 100;
}

export function liquidityRows(chain: OptionChainData): LiquidityRow[] {
  const calls = new Map(chain.calls.map(c => [c.strike, c]));
  const puts = new Map(chain.puts.map(c => [c.strike, c]));
  const strikes = [...new Set([...calls.keys(), ...puts.keys()])].filter(k => k > 0).sort((a, b) => a - b);
  return strikes.map(strike => {
    const call = calls.get(strike);
    const put = puts.get(strike);
    return {
      strike, call, put,
      callSpreadPct: spreadPct(call), putSpreadPct: spreadPct(put),
      callOi: call?.openInterest ?? 0, putOi: put?.openInterest ?? 0,
      callVolume: call?.vol ?? 0, putVolume: put?.vol ?? 0,
    };
  });
}

/** Tradeable: a two-sided quote no wider than `maxSpreadPct` and at least `minOi` contracts open. */
export const tradeable = (spread: number | null, oi: number, maxSpreadPct: number, minOi: number) =>
  spread !== null && spread <= maxSpreadPct && oi >= minOi;

/**
 * Max pain: the expiration price at which option holders (by open interest)
 * would collect the least — the strike minimising Σ call OI·(S−K)⁺ + put OI·(K−S)⁺.
 */
export function maxPain(rows: LiquidityRow[]): number | null {
  const withOi = rows.filter(r => r.callOi > 0 || r.putOi > 0);
  if (!withOi.length) return null;
  let best: { strike: number; pain: number } | null = null;
  for (const at of withOi) {
    const S = at.strike;
    let pain = 0;
    for (const r of withOi) pain += r.callOi * Math.max(0, S - r.strike) + r.putOi * Math.max(0, r.strike - S);
    if (!best || pain < best.pain) best = { strike: S, pain };
  }
  return best!.strike;
}

export interface LiquiditySummary {
  callOi: number;
  putOi: number;
  callVolume: number;
  putVolume: number;
  /** Put OI / call OI. */
  pcOi: number | null;
  /** Put volume / call volume. */
  pcVolume: number | null;
  maxPain: number | null;
  /** Strike with the most call OI at or above the spot: resistance a market maker hedges against. */
  callWall: number | null;
  /** Strike with the most put OI at or below the spot: support. */
  putWall: number | null;
  /** Median spread % of the strikes within ±5 % of the spot (calls and puts). */
  atmSpreadPct: number | null;
}

export function liquiditySummary(rows: LiquidityRow[], spot: number): LiquiditySummary {
  const sum = (pick: (r: LiquidityRow) => number) => rows.reduce((s, r) => s + pick(r), 0);
  const callOi = sum(r => r.callOi);
  const putOi = sum(r => r.putOi);
  const callVolume = sum(r => r.callVolume);
  const putVolume = sum(r => r.putVolume);
  const above = rows.filter(r => r.strike >= spot && r.callOi > 0);
  const below = rows.filter(r => r.strike <= spot && r.putOi > 0);
  const callWall = above.length ? above.reduce((b, r) => (r.callOi > b.callOi ? r : b)).strike : null;
  const putWall = below.length ? below.reduce((b, r) => (r.putOi > b.putOi ? r : b)).strike : null;
  const near = rows.filter(r => Math.abs(r.strike / spot - 1) <= 0.05)
    .flatMap(r => [r.callSpreadPct, r.putSpreadPct]).filter((v): v is number => v !== null).sort((a, b) => a - b);
  return {
    callOi, putOi, callVolume, putVolume,
    pcOi: callOi > 0 ? putOi / callOi : null,
    pcVolume: callVolume > 0 ? putVolume / callVolume : null,
    maxPain: maxPain(rows),
    callWall, putWall,
    atmSpreadPct: near.length ? near[Math.floor(near.length / 2)] : null,
  };
}
