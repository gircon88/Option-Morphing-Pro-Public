
import { OptionType, PricingModel, Greeks } from '../types';
import { cnd as bsCnd } from './blackScholes';

function cnd(x: number): number {
  return bsCnd(x);
}

function nd(x: number): number {
  return (1.0 / Math.sqrt(2 * Math.PI)) * Math.exp(-0.5 * x * x);
}

/**
 * Black-Scholes model with dividend yield
 */
function blackScholes(type: OptionType, S: number, K: number, T: number, r: number, v: number, q: number = 0): number {
  if (T <= 0) {
    return type === OptionType.CALL ? Math.max(0, S - K) : Math.max(0, K - S);
  }
  const d1 = (Math.log(S / K) + (r - q + (v * v) / 2) * T) / (v * Math.sqrt(T));
  const d2 = d1 - v * Math.sqrt(T);

  if (type === OptionType.CALL) {
    return S * Math.exp(-q * T) * cnd(d1) - K * Math.exp(-r * T) * cnd(d2);
  } else {
    return K * Math.exp(-r * T) * cnd(-d2) - S * Math.exp(-q * T) * cnd(-d1);
  }
}

const payoff = (type: OptionType, S: number, K: number) =>
  type === OptionType.CALL ? Math.max(0, S - K) : Math.max(0, K - S);

/**
 * One CRR tree for an American option. With `bbs` the last step is not the
 * payoff but the Black-Scholes value for one remaining step (Broadie–Detemple
 * "binomial Black-Scholes"), which removes the payoff kink that makes a plain
 * tree oscillate in S and in the number of steps.
 */
function crrTree(type: OptionType, S: number, K: number, T: number, r: number, v: number, q: number, steps: number, bbs: boolean): number {
  const dt = T / steps;
  const u = Math.exp(v * Math.sqrt(dt));
  const d = 1 / u;
  const p = (Math.exp((r - q) * dt) - d) / (u - d);
  const disc = Math.exp(-r * dt);
  if (!(p > 0 && p < 1)) return blackScholes(type, S, K, T, r, v, q); // degenerate tree (tiny vol)
  const last = bbs ? steps - 1 : steps;
  const d2 = d * d;
  const values = new Float64Array(last + 1);
  let spot = S * Math.pow(u, last);
  for (let i = 0; i <= last; i++, spot *= d2) {
    values[i] = bbs
      ? Math.max(payoff(type, spot, K), blackScholes(type, spot, K, dt, r, v, q))
      : payoff(type, spot, K);
  }
  const isCall = type === OptionType.CALL;
  const pd = disc * p;
  const qd = disc * (1 - p);
  let top = S * Math.pow(u, last - 1);
  for (let j = last - 1; j >= 0; j--, top *= d) {
    let node = top;
    for (let i = 0; i <= j; i++, node *= d2) {
      const exercise = isCall ? node - K : K - node;
      const hold = pd * values[i] + qd * values[i + 1];
      values[i] = exercise > hold ? exercise : hold;
    }
  }
  return values[0];
}

/**
 * Binomial model for American options: BBSR — the binomial Black-Scholes tree
 * with Richardson extrapolation over 80 and 40 steps. Smooth in S, so the
 * finite-difference greeks in `calculateOption` are not tree noise (a plain
 * 40-step CRR tree gave a gamma off by 10× and swinging between nodes).
 */
/**
 * Binomial prices already computed, by their exact inputs. The table, the slices
 * and the footer re-price the same contracts on every render; the tree is the
 * slow model, so those repeats cost a lookup. Cleared when it gets large.
 */
const BINOMIAL_CACHE = new Map<string, number>();
const BINOMIAL_CACHE_LIMIT = 50_000;

function binomialCRR(type: OptionType, S: number, K: number, T: number, r: number, v: number, q: number = 0): number {
  if (T <= 0) return payoff(type, S, K);
  // An American call on an underlying without dividends is never exercised
  // early (r ≥ 0): it is worth exactly the European call, no tree needed.
  if (type === OptionType.CALL && q <= 0 && r >= 0) return blackScholes(type, S, K, T, r, v, q);
  const key = `${type}|${S}|${K}|${T}|${r}|${v}|${q}`;
  const hit = BINOMIAL_CACHE.get(key);
  if (hit !== undefined) return hit;
  const value = binomialTree(type, S, K, T, r, v, q);
  if (BINOMIAL_CACHE.size >= BINOMIAL_CACHE_LIMIT) BINOMIAL_CACHE.clear();
  BINOMIAL_CACHE.set(key, value);
  return value;
}

function binomialTree(type: OptionType, S: number, K: number, T: number, r: number, v: number, q: number): number {
  const fine = crrTree(type, S, K, T, r, v, q, 80, true);
  const coarse = crrTree(type, S, K, T, r, v, q, 40, true);
  // Extrapolation can undershoot by a hair deep in the money: an American option
  // is never worth less than the European one or its intrinsic value.
  return Math.max(payoff(type, S, K), blackScholes(type, S, K, T, r, v, q), 2 * fine - coarse);
}

function phi(S: number, T: number, gamma: number, H: number, I: number, v: number, r: number, q: number): number {
  const b = r - q;
  const lambda = (-r + gamma * b + 0.5 * gamma * (gamma - 1) * v * v) * T;
  const d = -(Math.log(S / H) + (b + (gamma - 0.5) * v * v) * T) / (v * Math.sqrt(T));
  const kappa = (2 * b) / (v * v) + (2 * gamma - 1);
  return Math.exp(lambda) * Math.pow(S, gamma) * (cnd(d) - Math.pow(I / S, kappa) * cnd(d - (2 * Math.log(I / S)) / (v * Math.sqrt(T))));
}

/** Bjerksund–Stensland (1993) American call; b = r − q. */
function bjerksundStenslandCall(S: number, K: number, T: number, r: number, v: number, q: number): number {
  // With no dividend yield (b ≥ r) early exercise of a call is never optimal.
  if (q <= 0) return blackScholes(OptionType.CALL, S, K, T, r, v, q);
  const b = r - q;
  const v2 = v * v;
  const beta = (0.5 - b / v2) + Math.sqrt(Math.pow(b / v2 - 0.5, 2) + (2 * r) / v2);
  const bInfinity = (beta / (beta - 1)) * K;
  const b0 = Math.max(K, (r / (r - b)) * K);
  const h = -(b * T + 2 * v * Math.sqrt(T)) * (b0 / (bInfinity - b0));
  const trigger = b0 + (bInfinity - b0) * (1 - Math.exp(h));
  if (S >= trigger) return S - K;
  const alpha = (trigger - K) * Math.pow(trigger, -beta);
  return alpha * Math.pow(S, beta)
    - alpha * phi(S, T, beta, trigger, trigger, v, r, q)
    + phi(S, T, 1, trigger, trigger, v, r, q)
    - phi(S, T, 1, K, trigger, v, r, q)
    - K * phi(S, T, 0, trigger, trigger, v, r, q)
    + K * phi(S, T, 0, K, trigger, v, r, q);
}

function bjerksundStensland(type: OptionType, S: number, K: number, T: number, r: number, v: number, q: number = 0): number {
  if (T <= 0) return payoff(type, S, K);
  // Put via the put-call transformation: P(S, K, T, r, q) = C(K, S, T, q, r).
  const value = type === OptionType.CALL
    ? bjerksundStenslandCall(S, K, T, r, v, q)
    : bjerksundStenslandCall(K, S, T, q, v, r);
  // An American option is worth at least its European value and its intrinsic value.
  const floor = Math.max(payoff(type, S, K), blackScholes(type, S, K, T, r, v, q));
  return Number.isFinite(value) ? Math.max(value, floor) : floor;
}

/**
 * Barone-Adesi–Whaley quadratic approximation (as in Haug, "The Complete Guide
 * to Option Pricing Formulas"): critical price by Newton iteration from the
 * standard seed, then the early-exercise premium on top of Black-Scholes.
 */
function whaley(type: OptionType, S: number, K: number, T: number, r: number, v: number, q: number = 0): number {
  if (T <= 0) return payoff(type, S, K);
  const european = blackScholes(type, S, K, T, r, v, q);
  if (type === OptionType.CALL && q <= 0) return european; // never exercised early
  if (r <= 0) return binomialCRR(type, S, K, T, r, v, q);   // the approximation needs r > 0
  const b = r - q;
  const v2 = v * v;
  const sqrtT = v * Math.sqrt(T);
  const carry = Math.exp((b - r) * T);
  const M = (2 * r) / v2;
  const N = (2 * b) / v2;
  const K1 = 1 - Math.exp(-r * T);
  const d1 = (s: number) => (Math.log(s / K) + (b + v2 / 2) * T) / sqrtT;

  if (type === OptionType.CALL) {
    const q2 = (-(N - 1) + Math.sqrt(Math.pow(N - 1, 2) + (4 * M) / K1)) / 2;
    const q2Infinity = (-(N - 1) + Math.sqrt(Math.pow(N - 1, 2) + 4 * M)) / 2;
    const sInfinity = K / (1 - 1 / q2Infinity);
    const h2 = -(b * T + 2 * sqrtT) * (K / (sInfinity - K));
    let critical = K + (sInfinity - K) * (1 - Math.exp(h2));
    for (let i = 0; i < 100; i++) {
      const d = d1(critical);
      const rhs = blackScholes(OptionType.CALL, critical, K, T, r, v, q) + (1 - carry * cnd(d)) * critical / q2;
      const slope = carry * cnd(d) * (1 - 1 / q2) + (1 - (carry * nd(d)) / sqrtT) / q2;
      if (Math.abs(critical - K - rhs) / K < 1e-8) break;
      critical = (K + rhs - slope * critical) / (1 - slope);
    }
    if (!Number.isFinite(critical) || critical <= 0) return binomialCRR(type, S, K, T, r, v, q);
    if (S >= critical) return S - K;
    const A2 = (critical / q2) * (1 - carry * cnd(d1(critical)));
    return european + A2 * Math.pow(S / critical, q2);
  }

  const q1 = (-(N - 1) - Math.sqrt(Math.pow(N - 1, 2) + (4 * M) / K1)) / 2;
  const q1Infinity = (-(N - 1) - Math.sqrt(Math.pow(N - 1, 2) + 4 * M)) / 2;
  const sInfinity = K / (1 - 1 / q1Infinity);
  const h1 = (b * T - 2 * sqrtT) * (K / (K - sInfinity));
  let critical = sInfinity + (K - sInfinity) * Math.exp(h1);
  for (let i = 0; i < 100; i++) {
    const d = d1(critical);
    const rhs = blackScholes(OptionType.PUT, critical, K, T, r, v, q) - (1 - carry * cnd(-d)) * critical / q1;
    const slope = -carry * cnd(-d) * (1 - 1 / q1) - (1 + (carry * nd(d)) / sqrtT) / q1;
    if (Math.abs(K - critical - rhs) / K < 1e-8) break;
    critical = (K - rhs + slope * critical) / (1 + slope);
  }
  if (!Number.isFinite(critical) || critical <= 0) return binomialCRR(type, S, K, T, r, v, q);
  if (S <= critical) return K - S;
  const A1 = -(critical / q1) * (1 - carry * cnd(-d1(critical)));
  return european + A1 * Math.pow(S / critical, q1);
}

/**
 * The model price alone. P/L curves only need prices: `calculateOption` also
 * returns finite-difference greeks, which costs six more pricings per call
 * (and with the binomial tree that is most of the chart's time).
 */
export function optionPrice(
  model: PricingModel,
  type: OptionType,
  S: number,
  K: number,
  T: number,
  r: number,
  v: number,
  q: number = 0
): number {
  const safeS = Math.max(0.001, S);
  const safeT = Math.max(0, T);
  const safeV = Math.max(0.0001, v);
  switch (model) {
    case PricingModel.BINOMIAL: return binomialCRR(type, safeS, K, safeT, r, safeV, q);
    case PricingModel.BJERKSUND_STENSLAND: return bjerksundStensland(type, safeS, K, safeT, r, safeV, q);
    case PricingModel.WHALEY: return whaley(type, safeS, K, safeT, r, safeV, q);
    default: return blackScholes(type, safeS, K, safeT, r, safeV, q);
  }
}

/** Which finite-difference greeks to compute; each costs extra pricings. */
export type GreekRequest = Partial<Record<'delta' | 'gamma' | 'theta' | 'vega' | 'rho', boolean>>;
const ALL_GREEKS: GreekRequest = { delta: true, gamma: true, theta: true, vega: true, rho: true };

/**
 * Price and finite-difference greeks. Greeks not in `want` are 0 and cost
 * nothing: delta and gamma share two pricings, theta, vega and rho one each.
 */
export function optionGreeks(
  model: PricingModel,
  type: OptionType,
  S: number,
  K: number,
  T: number,
  r: number,
  v: number,
  q: number = 0,
  want: GreekRequest = ALL_GREEKS
): { price: number; greeks: Greeks } {
  const getPrice = (s: number, t: number, vol: number, rate: number) => optionPrice(model, type, s, K, t, rate, vol, q);

  const price = getPrice(S, T, v, r);
  const ds = S * 0.005 || 0.01;
  const dt = 1 / 365;
  const dv = 0.01;
  const dr = 0.001;

  let delta = 0, gamma = 0, theta = 0, vega = 0, rho = 0;
  if (want.delta || want.gamma) {
    const p_up = getPrice(S + ds, T, v, r);
    const p_dn = getPrice(S - ds, T, v, r);
    delta = (p_up - p_dn) / (2 * ds);
    gamma = (p_up - 2 * price + p_dn) / (ds * ds);
  }
  if (want.theta) theta = getPrice(S, Math.max(0, T - dt), v, r) - price;
  if (want.vega) vega = (getPrice(S, T, v + dv, r) - price) / (dv * 100);
  if (want.rho) rho = (getPrice(S, T, v, r + dr) - price) / (dr * 100);

  return { price, greeks: { delta, gamma, theta, vega, rho } };
}

export function calculateOption(
  model: PricingModel,
  type: OptionType,
  S: number,
  K: number,
  T: number,
  r: number,
  v: number,
  q: number = 0
): { price: number; greeks: Greeks } {
  return optionGreeks(model, type, S, K, T, r, v, q, ALL_GREEKS);
}

export function findImpliedVolatility(
  model: PricingModel,
  type: OptionType,
  S: number,
  K: number,
  T: number,
  r: number,
  marketPrice: number,
  q: number = 0
): number {
  const intrinsic = type === OptionType.CALL ? Math.max(0, S - K) : Math.max(0, K - S);
  if (!Number.isFinite(marketPrice) || marketPrice <= intrinsic) return 0.01;
  let low = 0.0001;
  let high = 5;
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    const price = optionPrice(model, type, S, K, T, r, mid, q);
    if (Math.abs(price - marketPrice) < 0.0001) return mid * 100;
    if (price > marketPrice) high = mid;
    else low = mid;
  }
  return ((low + high) / 2) * 100;
}
