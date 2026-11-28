import { AnalysisPoint, Greeks, MarketData, OptionLeg, OptionType, PricingModel } from '../types';
import { calculateOption } from '../services/pricingModels';
import { daysToExpiration } from './dates';

export interface PortfolioSnapshot extends Greeks {
  pnl: number;
  theoreticalValue: number;
  entryValue: number;
}

export function calculatePortfolioSnapshot(
  legs: OptionLeg[],
  market: MarketData,
  model: PricingModel,
  scenario: { spot?: number; iv?: number; daysPassed?: number } = {}
): PortfolioSnapshot {
  const spot = scenario.spot ?? market.spot;
  const iv = (scenario.iv ?? market.iv) / 100;
  const daysPassed = scenario.daysPassed ?? 0;
  const result: PortfolioSnapshot = {
    pnl: 0, theoreticalValue: 0, entryValue: 0,
    delta: 0, gamma: 0, theta: 0, vega: 0, rho: 0
  };

  for (const leg of legs.filter(item => item.isActive)) {
    const direction = leg.side === 'BUY' ? 1 : -1;
    const multiplier = leg.type === OptionType.STOCK ? 1 : 100;
    const units = leg.quantity * multiplier * direction;
    let value = spot;
    let greeks: Greeks = { delta: 1, gamma: 0, theta: 0, vega: 0, rho: 0 };
    if (leg.type !== OptionType.STOCK) {
      const remainingDays = Math.max(0, daysToExpiration(leg.expiration) - daysPassed);
      const calculated = calculateOption(
        model, leg.type, spot, leg.strike, remainingDays / 365,
        market.rate / 100, iv, market.dividend / 100
      );
      value = calculated.price;
      greeks = calculated.greeks;
    }
    const entry = leg.price * units;
    const theoretical = value * units;
    result.entryValue += entry;
    result.theoreticalValue += theoretical;
    result.pnl += theoretical - entry;
    result.delta += greeks.delta * units;
    result.gamma += greeks.gamma * units;
    result.theta += greeks.theta * units;
    result.vega += greeks.vega * units;
    result.rho += greeks.rho * units;
  }
  return result;
}

export function buildScenarioCurve(
  legs: OptionLeg[],
  market: MarketData,
  model: PricingModel,
  scenario: { iv: number; daysPassed: number; min?: number; max?: number; steps?: number }
): AnalysisPoint[] {
  const min = scenario.min ?? market.spot * 0.7;
  const max = scenario.max ?? market.spot * 1.3;
  const steps = scenario.steps ?? 120;
  const optionDays = legs.filter(leg => leg.isActive && leg.type !== OptionType.STOCK).map(leg => daysToExpiration(leg.expiration));
  const nearestExpiration = optionDays.length ? Math.min(...optionDays) : 0;
  return Array.from({ length: steps + 1 }, (_, index) => {
    const price = min + ((max - min) * index) / steps;
    const now = calculatePortfolioSnapshot(legs, market, model, { spot: price, iv: scenario.iv, daysPassed: scenario.daysPassed });
    // "At expiration" is the position's NEAREST expiration: legs expiring later keep
    // their time value (calendars, diagonals), stock and expired legs are intrinsic.
    const expiration = calculatePortfolioSnapshot(legs, market, model, { spot: price, iv: scenario.iv, daysPassed: nearestExpiration });
    return { price, profitNow: now.pnl, profitAtExp: expiration.pnl };
  });
}
