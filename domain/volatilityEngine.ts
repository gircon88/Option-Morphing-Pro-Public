import { OptionChainData, OptionType, RealOptionContract } from '../types';

export interface SmilePoint {
  strike: number;
  moneyness: number;
  iv: number;
  side: OptionType.CALL | OptionType.PUT;
  bid: number;
  ask: number;
  volume: number;
  openInterest: number;
}

const valid = (contract: RealOptionContract) => Number.isFinite(contract.iv) && contract.iv > 0;

export function buildOtmSmile(chain: OptionChainData, spot: number): SmilePoint[] {
  const calls = chain.calls.filter(contract => contract.strike >= spot && valid(contract)).map(contract => map(contract, spot, OptionType.CALL));
  const puts = chain.puts.filter(contract => contract.strike < spot && valid(contract)).map(contract => map(contract, spot, OptionType.PUT));
  return [...puts, ...calls].sort((a, b) => a.strike - b.strike);
}

function map(contract: RealOptionContract, spot: number, side: OptionType.CALL | OptionType.PUT): SmilePoint {
  return {
    strike: contract.strike,
    moneyness: contract.strike / spot,
    iv: contract.iv,
    side,
    bid: contract.bid,
    ask: contract.ask,
    volume: contract.vol,
    openInterest: contract.openInterest || 0
  };
}

export function modelSmile(strike: number, anchor: number, level: number, skew: number, curvature: number): number {
  const x = strike / anchor - 1;
  return Math.max(0.01, level + skew * x * 100 + curvature * x * x * 100);
}

export function atmIv(chain: OptionChainData, spot: number): number | null {
  const contracts = [...chain.calls, ...chain.puts].filter(valid);
  if (!contracts.length) return null;
  return contracts.reduce((best, current) =>
    Math.abs(current.strike - spot) < Math.abs(best.strike - spot) ? current : best
  ).iv;
}
