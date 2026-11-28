import { OptionChainData, OptionType, PricingModel, RealOptionContract } from '../types';
import { findImpliedVolatility } from '../services/pricingModels';

/**
 * Volatility analytics of a real option board: the smile by strike and by
 * delta, skew metrics (25Δ / 10Δ risk reversal and butterfly), ATM IV, the
 * expected move, the term structure with forward volatilities, and historical
 * volatility from daily closes. IVs are in percent throughout.
 */

const SQRT2PI = Math.sqrt(2 * Math.PI);
const cnd = (x: number) => {
  // Abramowitz–Stegun 26.2.17, |error| < 7.5e-8.
  const t = 1 / (1 + 0.2316419 * Math.abs(x));
  const d = Math.exp(-x * x / 2) / SQRT2PI;
  const p = d * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return x > 0 ? 1 - p : p;
};

/** Years to expiration for `dte` calendar days; never zero (half a day on the day itself). */
export const yearsFor = (dte: number) => Math.max(dte, 0.5) / 365;

/** Black-Scholes delta (per share): call e^{−qT}N(d1), put e^{−qT}(N(d1)−1). */
export function bsDelta(type: OptionType, S: number, K: number, T: number, r: number, ivPct: number, q = 0): number {
  const v = ivPct / 100;
  if (!(S > 0 && K > 0 && T > 0 && v > 0)) return type === OptionType.CALL ? (S > K ? 1 : 0) : (S < K ? -1 : 0);
  const d1 = (Math.log(S / K) + (r - q + v * v / 2) * T) / (v * Math.sqrt(T));
  const carry = Math.exp(-q * T);
  return type === OptionType.CALL ? carry * cnd(d1) : carry * (cnd(d1) - 1);
}

/** Probability (risk-neutral, lognormal) that the price ends above K at T. */
export function probAbove(S: number, K: number, T: number, r: number, ivPct: number, q = 0): number {
  const v = ivPct / 100;
  if (!(S > 0 && K > 0 && T > 0 && v > 0)) return S > K ? 1 : 0;
  const d2 = (Math.log(S / K) + (r - q - v * v / 2) * T) / (v * Math.sqrt(T));
  return cnd(d2);
}

export const mid = (c?: RealOptionContract) => (c && c.bid > 0 && c.ask > 0 ? (c.bid + c.ask) / 2 : c && c.last > 0 ? c.last : 0);

/** The contract's IV in percent: the source's, else implied from its mid; null without either. */
export function contractIv(c: RealOptionContract | undefined, type: OptionType, S: number, T: number, r: number, q = 0): number | null {
  if (!c) return null;
  if (Number.isFinite(c.iv) && c.iv > 0.5 && c.iv < 500) return c.iv;
  const price = mid(c);
  if (!(price > 0)) return null;
  const iv = findImpliedVolatility(PricingModel.BLACK_SCHOLES, type, S, c.strike, T, r, price, q);
  return iv > 0.5 && iv < 500 ? iv : null;
}

export interface SmileRow {
  strike: number;
  callIv: number | null;
  putIv: number | null;
  /** IV of the out-of-the-money side (puts below spot, calls above). */
  otmIv: number | null;
  callDelta: number | null;
  putDelta: number | null;
  callMid: number;
  putMid: number;
  callOi: number;
  putOi: number;
  callVolume: number;
  putVolume: number;
}

export function smileRows(chain: OptionChainData, spot: number, dte: number, r: number, q = 0): SmileRow[] {
  const T = yearsFor(dte);
  const strikes = [...new Set([...chain.calls, ...chain.puts].map(c => c.strike))].filter(k => k > 0).sort((a, b) => a - b);
  const byStrike = (list: RealOptionContract[]) => new Map(list.map(c => [c.strike, c]));
  const calls = byStrike(chain.calls);
  const puts = byStrike(chain.puts);
  return strikes.map(strike => {
    const call = calls.get(strike);
    const put = puts.get(strike);
    const callIv = contractIv(call, OptionType.CALL, spot, T, r, q);
    const putIv = contractIv(put, OptionType.PUT, spot, T, r, q);
    const otmIv = strike >= spot ? (callIv ?? putIv) : (putIv ?? callIv);
    return {
      strike,
      callIv, putIv, otmIv,
      callDelta: callIv !== null ? bsDelta(OptionType.CALL, spot, strike, T, r, callIv, q) : null,
      putDelta: putIv !== null ? bsDelta(OptionType.PUT, spot, strike, T, r, putIv, q) : null,
      callMid: mid(call), putMid: mid(put),
      callOi: call?.openInterest ?? 0, putOi: put?.openInterest ?? 0,
      callVolume: call?.vol ?? 0, putVolume: put?.vol ?? 0,
    };
  });
}

/** Linear interpolation of y at x over points sorted by x; null outside their range. */
function interpolate(points: Array<[number, number]>, x: number): number | null {
  const sorted = [...points].sort((a, b) => a[0] - b[0]);
  if (!sorted.length || x < sorted[0][0] || x > sorted[sorted.length - 1][0]) return null;
  for (let i = 1; i < sorted.length; i++) {
    const [x0, y0] = sorted[i - 1];
    const [x1, y1] = sorted[i];
    if (x >= x0 && x <= x1) return x1 === x0 ? y0 : y0 + ((y1 - y0) * (x - x0)) / (x1 - x0);
  }
  return sorted[sorted.length - 1][1];
}

/** ATM IV: the OTM smile interpolated at the spot, else the IV nearest to it. */
export function atmIvOf(rows: SmileRow[], spot: number): number | null {
  const points = rows.filter(r => r.otmIv !== null).map(r => [r.strike, r.otmIv!] as [number, number]);
  if (!points.length) return null;
  return interpolate(points, spot) ?? points.reduce((best, p) => (Math.abs(p[0] - spot) < Math.abs(best[0] - spot) ? p : best))[1];
}

/** IV at a delta on one wing: OTM puts for a negative target (−0.25), OTM calls for a positive one. */
export function ivAtDelta(rows: SmileRow[], spot: number, target: number): number | null {
  const points = target < 0
    ? rows.filter(r => r.strike <= spot && r.putIv !== null && r.putDelta !== null).map(r => [r.putDelta!, r.putIv!] as [number, number])
    : rows.filter(r => r.strike >= spot && r.callIv !== null && r.callDelta !== null).map(r => [r.callDelta!, r.callIv!] as [number, number]);
  return interpolate(points, target);
}

export interface SkewMetrics {
  atm: number | null;
  put25: number | null;
  call25: number | null;
  /** 25Δ risk reversal: call25 − put25 (negative: puts are richer). */
  rr25: number | null;
  /** 25Δ butterfly: (call25 + put25)/2 − ATM (positive: wings are richer). */
  bf25: number | null;
  put10: number | null;
  call10: number | null;
  rr10: number | null;
}

export function skewMetrics(rows: SmileRow[], spot: number): SkewMetrics {
  const atm = atmIvOf(rows, spot);
  const put25 = ivAtDelta(rows, spot, -0.25);
  const call25 = ivAtDelta(rows, spot, 0.25);
  const put10 = ivAtDelta(rows, spot, -0.10);
  const call10 = ivAtDelta(rows, spot, 0.10);
  return {
    atm, put25, call25,
    rr25: put25 !== null && call25 !== null ? call25 - put25 : null,
    bf25: put25 !== null && call25 !== null && atm !== null ? (call25 + put25) / 2 - atm : null,
    put10, call10,
    rr10: put10 !== null && call10 !== null ? call10 - put10 : null,
  };
}

/** One-sigma move to expiration implied by an IV: S·σ·√T. */
export const expectedMove = (spot: number, ivPct: number, dte: number) => spot * (ivPct / 100) * Math.sqrt(yearsFor(dte));

/** Price of the ATM straddle (strike nearest the spot): what the market charges for a move. */
export function atmStraddle(rows: SmileRow[], spot: number): { strike: number; price: number } | null {
  const priced = rows.filter(r => r.callMid > 0 && r.putMid > 0);
  if (!priced.length) return null;
  const atm = priced.reduce((best, r) => (Math.abs(r.strike - spot) < Math.abs(best.strike - spot) ? r : best));
  return { strike: atm.strike, price: atm.callMid + atm.putMid };
}

/** Forward volatility between two expirations: √((σ₂²t₂ − σ₁²t₁)/(t₂ − t₁)); null when that is not positive. */
export function forwardVol(iv1: number, dte1: number, iv2: number, dte2: number): number | null {
  const t1 = yearsFor(dte1);
  const t2 = yearsFor(dte2);
  if (!(t2 > t1)) return null;
  const variance = ((iv2 / 100) ** 2 * t2 - (iv1 / 100) ** 2 * t1) / (t2 - t1);
  return variance > 0 ? Math.sqrt(variance) * 100 : null;
}

export interface TermPoint {
  expiration: string;
  dte: number;
  atmIv: number;
  /** Forward vol from the previous expiration to this one (null for the first). */
  forward: number | null;
  /** The forward vol into this date stands well above the others: an event (earnings) is likely priced in. */
  event: boolean;
}

export type TermShape = 'contango' | 'backwardation' | 'flat';

export function termStructure(points: Array<{ expiration: string; dte: number; atmIv: number }>): { points: TermPoint[]; shape: TermShape } {
  const sorted = [...points].filter(p => p.atmIv > 0).sort((a, b) => a.dte - b.dte);
  const withFwd = sorted.map((p, i) => ({
    ...p,
    forward: i ? forwardVol(sorted[i - 1].atmIv, sorted[i - 1].dte, p.atmIv, p.dte) : null,
    event: false,
  }));
  const fwds = withFwd.map(p => p.forward).filter((v): v is number => v !== null).sort((a, b) => a - b);
  const median = fwds.length ? fwds[Math.floor(fwds.length / 2)] : null;
  for (const p of withFwd) {
    if (p.forward !== null && median !== null && fwds.length >= 3 && p.forward > median * 1.25) p.event = true;
  }
  let shape: TermShape = 'flat';
  if (sorted.length >= 2) {
    const front = sorted[0].atmIv;
    const back = sorted[Math.min(sorted.length - 1, 3)].atmIv;
    if (back - front > 0.5) shape = 'contango';
    else if (front - back > 0.5) shape = 'backwardation';
  }
  return { points: withFwd, shape };
}

/** Annualised historical (close-to-close) volatility of the last `window` returns, in percent. */
export function historicalVol(closes: number[], window: number): number | null {
  const clean = closes.filter(c => Number.isFinite(c) && c > 0);
  if (clean.length < window + 1) return null;
  const recent = clean.slice(-(window + 1));
  const returns = recent.slice(1).map((c, i) => Math.log(c / recent[i]));
  const mean = returns.reduce((s, x) => s + x, 0) / returns.length;
  const variance = returns.reduce((s, x) => s + (x - mean) ** 2, 0) / (returns.length - 1);
  return Math.sqrt(variance * 252) * 100;
}

/** IV rank (0–100: where the IV sits between the period's low and high) and percentile (share of days below it). */
export function ivRank(history: number[], current: number): { rank: number; percentile: number } | null {
  const values = history.filter(v => Number.isFinite(v) && v > 0);
  if (values.length < 2) return null;
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return {
    rank: hi > lo ? ((current - lo) / (hi - lo)) * 100 : 50,
    percentile: (values.filter(v => v < current).length / values.length) * 100,
  };
}
