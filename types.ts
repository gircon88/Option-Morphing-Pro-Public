
export enum OptionType {
  CALL = 'CALL',
  PUT = 'PUT',
  STOCK = 'STOCK'
}

export enum PricingModel {
  BLACK_SCHOLES = 'Black-Scholes',
  BINOMIAL = 'Binomial (CRR)',
  BJERKSUND_STENSLAND = 'Bjerksund-Stensland',
  WHALEY = 'Whaley (Quadratic)'
}

export enum DataSource {
  MANUAL = 'Manual',
  IBKR = 'Interactive Brokers'
}

/**
 * Unified Market Quote for Underlyings
 */
export interface MarketQuote {
  symbol: string;
  spot: number;
  change?: number;
  changePercent?: number;
  iv?: number; // Optional overall implied volatility (VIX-style or mean)
  /**
   * Time the quote refers to, in epoch seconds, or null when the source does
   * not report one. Never filled with the fetch time: a source that cannot say
   * when its price is from leaves this null and the UI says so.
   */
  timestamp: number | null;
  source: string;
}

/**
 * Unified Option Contract data from any source
 */
export interface RealOptionContract {
  strike: number;
  bid: number;
  ask: number;
  last: number;
  vol: number;
  iv: number;
  openInterest?: number;
  inTheMoney?: boolean;
  /** OCC root of the contract (QQQ, SPXW …), when the source names it. */
  occRoot?: string;
}

export interface OptionChainData {
  expiration: string;
  timestamp: number;
  calls: RealOptionContract[];
  puts: RealOptionContract[];
  source: string;
  /** When the board's prices were fetched (epoch ms), for boards priced on demand. */
  quotedAt?: number;
  /** The time the source says its prices are from (epoch ms), when it says so. */
  dataTime?: number;
}

export interface OptionLeg {
  id: string;
  symbol: string;
  type: OptionType;
  strike: number;
  expiration: string;
  side: 'BUY' | 'SELL';
  quantity: number;
  price: number; 
  iv: number; 
  isLocked: boolean; 
  isActive: boolean; 
  /** Portfolio the leg belongs to (1–4) for side-by-side comparison; absent means 1. */
  portfolio?: number;
}

export interface MarketData {
  symbol: string;
  spot: number;
  iv: number;
  hv: number; 
  dividend: number;
  rate: number;
  conid?: string; 
}

export interface AnalysisPoint {
  price: number;
  profitAtExp: number;
  profitNow: number;
  profitWhatIf?: number;
  greekValue?: number;
  extraExpProfits?: number[];
  /** Position greeks at this price on the scenario date, when the chart shows them. */
  delta?: number;
  gamma?: number;
  theta?: number;
  vega?: number;
  /** Per-portfolio curves when the position spans several portfolios (same order as the chart's `portfolioCurves`). */
  portfolios?: Array<{ exp: number; now: number; delta?: number; gamma?: number; theta?: number; vega?: number }>;
}

/** Curves the risk chart can draw, each on its own vertical axis. */
export type ChartCurve = 'pnl' | 'delta' | 'gamma' | 'theta' | 'vega';

export interface Greeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
}

export interface IBKRPosition {
  conid: number;
  contractDesc: string;
  position: number;
  mktPrice: number;
  mktValue: number;
  avgCost: number;
  unrealizedPnl: number;
  realizedPnl: number;
  currency: string;
  secType: string;
  symbol?: string;
}

export interface IBKRCredentials {
  username: string;
  password: string;
  pin?: string;
  mode: 'live' | 'paper';
}

/**
 * Interface for Market Data Providers (Public vs IBKR)
 */
export interface MarketDataProvider {
  id: string;
  name: string;
  isRealtime: boolean;
  getUnderlying(symbol: string): Promise<MarketQuote | null>;
  getExpirations(symbol: string): Promise<{ formatted: string[], timestamps: number[] } | null>;
  getOptionChain(symbol: string, expiration: string | number, spot?: number): Promise<OptionChainData | null>;
}
