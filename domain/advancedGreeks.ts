import { OptionType, PricingModel } from '../types';
import { calculateOption } from '../services/pricingModels';

export interface AdvancedGreeks {
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  rho: number;
  vanna: number;
  vomma: number;
  charm: number;
  speed: number;
  zomma: number;
  color: number;
  dvegaDtime: number;
  ultima: number;
}

export function calculateAdvancedGreeks(
  model: PricingModel,
  type: OptionType,
  spot: number,
  strike: number,
  years: number,
  rate: number,
  volatility: number,
  dividend = 0
): AdvancedGreeks {
  const ds = Math.max(spot * 0.0025, 0.01);
  const dv = 0.005;
  const dt = 1 / 365;
  const base = calculateOption(model, type, spot, strike, years, rate, volatility, dividend).greeks;
  const at = (s: number, t: number, v: number) => calculateOption(
    model, type, Math.max(0.001, s), strike, Math.max(0, t), rate, Math.max(0.0001, v), dividend
  ).greeks;
  const spotUp = at(spot + ds, years, volatility);
  const spotDown = at(spot - ds, years, volatility);
  const volUp = at(spot, years, volatility + dv);
  const volDown = at(spot, years, volatility - dv);
  const timeForward = at(spot, Math.max(0, years - dt), volatility);
  const volFarUp = at(spot, years, volatility + 2 * dv);
  const volFarDown = at(spot, years, volatility - 2 * dv);

  // Units, as brokers quote them: per 1 vol point (1%), per calendar day, per $1
  // of the underlying. `vega` itself is per vol point, so a derivative taken per
  // unit of volatility (dv in decimal) is scaled by POINT.
  const POINT = 0.01;
  return {
    ...base,
    vanna: ((volUp.delta - volDown.delta) / (2 * dv)) * POINT,          // Δ delta per +1 vol point
    vomma: ((volUp.vega - volDown.vega) / (2 * dv)) * POINT,            // Δ vega per +1 vol point
    charm: timeForward.delta - base.delta,                               // Δ delta per day
    speed: (spotUp.gamma - spotDown.gamma) / (2 * ds),                   // Δ gamma per $1
    zomma: ((volUp.gamma - volDown.gamma) / (2 * dv)) * POINT,          // Δ gamma per +1 vol point
    color: timeForward.gamma - base.gamma,                               // Δ gamma per day
    dvegaDtime: timeForward.vega - base.vega,                            // Δ vega per day
    ultima: ((volFarUp.vega - 2 * base.vega + volFarDown.vega) / (4 * dv * dv)) * POINT * POINT // d²vega per (vol point)²
  };
}
