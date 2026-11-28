
import { OptionType, Greeks } from '../types';

/**
 * Standard Cumulative Normal Distribution
 */
export function cnd(x: number): number {
  const a1 = 0.31938153;
  const a2 = -0.356563782;
  const a3 = 1.781477937;
  const a4 = -1.821255978;
  const a5 = 1.330274429;
  const L = Math.abs(x);
  const K = 1.0 / (1.0 + 0.2316419 * L);
  let w = 1.0 - 1.0 / Math.sqrt(2.0 * Math.PI) * Math.exp(-L * L / 2.0) * (a1 * K + a2 * K * K + a3 * Math.pow(K, 3) + a4 * Math.pow(K, 4) + a5 * Math.pow(K, 5));
  if (x < 0) w = 1.0 - w;
  return w;
}

/**
 * Normal Probability Density Function
 */
function nd(x: number): number {
  return (1.0 / Math.sqrt(2 * Math.PI)) * Math.exp(-0.5 * x * x);
}

/**
 * Calculates probability of price being below target in T years
 * based on log-normal distribution.
 */
export function calculateProbability(target: number, spot: number, iv: number, t: number, rate: number): number {
  if (t < 0.00001 || iv < 0.01) return target >= spot ? 1.0 : 0.0;
  const v = iv / 100;
  const r = rate / 100;
  const d2 = (Math.log(target / spot) - (r - (v * v) / 2) * t) / (v * Math.sqrt(t));
  return cnd(d2);
}

export function blackScholes(
  type: OptionType,
  S: number,
  K: number,
  T: number,
  r: number,
  v: number
): { price: number; greeks: Greeks } {
  if (T <= 0) {
    const intrinsic = type === OptionType.CALL ? Math.max(0, S - K) : Math.max(0, K - S);
    return {
      price: intrinsic,
      greeks: { delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0 }
    };
  }

  const d1 = (Math.log(S / K) + (r + (v * v) / 2) * T) / (v * Math.sqrt(T));
  const d2 = d1 - v * Math.sqrt(T);

  let price: number;
  let delta: number;

  if (type === OptionType.CALL) {
    price = S * cnd(d1) - K * Math.exp(-r * T) * cnd(d2);
    delta = cnd(d1);
  } else {
    price = K * Math.exp(-r * T) * cnd(-d2) - S * cnd(-d1);
    delta = cnd(d1) - 1;
  }

  const gamma = nd(d1) / (S * v * Math.sqrt(T));
  const vega = S * Math.sqrt(T) * nd(d1);
  
  let theta: number;
  if (type === OptionType.CALL) {
    theta = -(S * nd(d1) * v) / (2 * Math.sqrt(T)) - r * K * Math.exp(-r * T) * cnd(d2);
  } else {
    theta = -(S * nd(d1) * v) / (2 * Math.sqrt(T)) + r * K * Math.exp(-r * T) * cnd(-d2);
  }

  const rho = type === OptionType.CALL 
    ? K * T * Math.exp(-r * T) * cnd(d2)
    : -K * T * Math.exp(-r * T) * cnd(-d2);

  return {
    price,
    greeks: { delta, gamma, theta: theta / 365, vega: vega / 100, rho: rho / 100 }
  };
}
