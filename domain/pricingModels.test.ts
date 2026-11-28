import { describe, expect, it } from 'vitest';
import { calculateOption, findImpliedVolatility } from '../services/pricingModels';
import { OptionType, PricingModel } from '../types';
import { calculatePortfolioSnapshot } from './portfolioEngine';
import { modelSmile } from './volatilityEngine';
import { scoreOpportunity } from './smartFilterEngine';
import { calculateAdvancedGreeks } from './advancedGreeks';

describe('pricing engine', () => {
  it('matches a known Black-Scholes call value', () => {
    const result = calculateOption(PricingModel.BLACK_SCHOLES, OptionType.CALL, 100, 100, 1, 0.05, 0.2);
    expect(result.price).toBeCloseTo(10.45, 1);
  });

  it('recovers implied volatility', () => {
    const market = calculateOption(PricingModel.BLACK_SCHOLES, OptionType.PUT, 100, 105, 0.5, 0.03, 0.27).price;
    expect(findImpliedVolatility(PricingModel.BLACK_SCHOLES, OptionType.PUT, 100, 105, 0.5, 0.03, market)).toBeCloseTo(27, 0);
  });

  it('calculates stock portfolio PnL with signed quantity', () => {
    const snapshot = calculatePortfolioSnapshot([{
      id: 'stock', symbol: 'TEST', type: OptionType.STOCK, strike: 0, expiration: 'PERPETUAL',
      side: 'BUY', quantity: 100, price: 50, iv: 0, isLocked: true, isActive: true
    }], { symbol: 'TEST', spot: 55, iv: 20, hv: 20, rate: 4, dividend: 0 }, PricingModel.BLACK_SCHOLES);
    expect(snapshot.pnl).toBe(500);
    expect(snapshot.delta).toBe(100);
  });

  it('anchors the parametric smile at the spot strike', () => {
    expect(modelSmile(100, 100, 24, -0.5, 2)).toBe(24);
    expect(modelSmile(90, 100, 24, -0.5, 2)).toBeGreaterThan(24);
  });

  it('ranks liquid option markets above illiquid markets', () => {
    const liquid = scoreOpportunity({ symbol: 'A', price: 100, liquidContracts: 20, averageSpreadPercent: 5, averageIv: 25 });
    const illiquid = scoreOpportunity({ symbol: 'B', price: 100, liquidContracts: 1, averageSpreadPercent: 80, averageIv: 25 });
    expect(liquid.score).toBeGreaterThan(illiquid.score);
  });
});

/**
 * American models against a 6000-step CRR reference tree (computed offline):
 * [type, S, K, T, r, v, q] → value.
 */
const AMERICAN_REFERENCE: Array<[OptionType, number, number, number, number, number, number, number]> = [
  [OptionType.PUT, 100, 100, 0.5, 0.0525, 0.25, 0.006, 6.0734],
  [OptionType.PUT, 90, 100, 1, 0.05, 0.3, 0, 14.7066],
  [OptionType.CALL, 100, 100, 0.5, 0.02, 0.25, 0.05, 6.3527],
  [OptionType.CALL, 110, 100, 0.25, 0.0525, 0.2, 0.006, 11.8972]
];

describe('American pricing models', () => {
  const price = (model: PricingModel, [type, S, K, T, r, v, q]: typeof AMERICAN_REFERENCE[number]) =>
    calculateOption(model, type, S, K, T, r, v, q).price;

  it('binomial (BBSR) matches the reference tree to a cent', () => {
    for (const row of AMERICAN_REFERENCE) expect(Math.abs(price(PricingModel.BINOMIAL, row) - row[7])).toBeLessThan(0.01);
  });

  it('Barone-Adesi–Whaley stays within 1.5% of the reference', () => {
    for (const row of AMERICAN_REFERENCE) {
      const value = price(PricingModel.WHALEY, row);
      expect(Number.isFinite(value)).toBe(true);
      expect(Math.abs(value - row[7]) / row[7]).toBeLessThan(0.015);
    }
  });

  it('Bjerksund-Stensland (1993) is a tight lower bound of the reference', () => {
    for (const row of AMERICAN_REFERENCE) {
      const value = price(PricingModel.BJERKSUND_STENSLAND, row);
      expect(value).toBeLessThanOrEqual(row[7] + 0.01);
      expect((row[7] - value) / row[7]).toBeLessThan(0.025);
    }
  });

  it('never prices an American option below its European value or its intrinsic value', () => {
    for (const model of [PricingModel.BINOMIAL, PricingModel.BJERKSUND_STENSLAND, PricingModel.WHALEY]) {
      for (const row of AMERICAN_REFERENCE) {
        const [type, S, K, T, r, v, q] = row;
        const european = calculateOption(PricingModel.BLACK_SCHOLES, type, S, K, T, r, v, q).price;
        const intrinsic = type === OptionType.CALL ? Math.max(0, S - K) : Math.max(0, K - S);
        expect(price(model, row)).toBeGreaterThanOrEqual(Math.max(european, intrinsic) - 1e-6);
      }
    }
  });

  it('gives the binomial model a smooth gamma (no tree noise)', () => {
    const gamma = (S: number) => calculateOption(PricingModel.BINOMIAL, OptionType.PUT, S, 100, 0.1, 0.0525, 0.25, 0.006).greeks.gamma;
    const values = [98, 99, 100, 101, 102].map(gamma);
    for (const value of values) expect(value).toBeGreaterThan(0.04);
    for (const value of values) expect(value).toBeLessThan(0.065);
  });

  it('recovers implied volatility with every model', () => {
    for (const model of Object.values(PricingModel)) {
      const market = calculateOption(model, OptionType.PUT, 100, 100, 0.25, 0.0525, 0.3, 0.006).price;
      expect(findImpliedVolatility(model, OptionType.PUT, 100, 100, 0.25, 0.0525, market, 0.006)).toBeCloseTo(30, 1);
    }
  });

  it('quotes vanna per vol point', () => {
    const at = (v: number) => calculateOption(PricingModel.BLACK_SCHOLES, OptionType.CALL, 100, 105, 0.25, 0.05, v).greeks.delta;
    const vanna = calculateAdvancedGreeks(PricingModel.BLACK_SCHOLES, OptionType.CALL, 100, 105, 0.25, 0.05, 0.25).vanna;
    expect(vanna).toBeCloseTo(at(0.26) - at(0.25), 3);
  });
});
