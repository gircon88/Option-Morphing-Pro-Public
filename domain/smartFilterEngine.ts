export interface SmartFilterInput {
  symbol: string;
  price: number;
  changePercent?: number;
  rsi?: number;
  atrPercent?: number;
  relativeVolume?: number;
  aboveSma20Percent?: number;
  liquidContracts: number;
  averageSpreadPercent?: number;
  averageIv?: number;
}

export interface SmartFilterResult extends SmartFilterInput {
  score: number;
  bias: 'bullish' | 'bearish' | 'neutral';
  reasons: string[];
}

export function scoreOpportunity(input: SmartFilterInput): SmartFilterResult {
  let score = 0;
  const reasons: string[] = [];
  if (input.price >= 10) { score += 10; reasons.push('price threshold passed'); }
  if (input.liquidContracts >= 10) { score += 30; reasons.push('liquid option strikes'); }
  else if (input.liquidContracts >= 4) { score += 15; reasons.push('usable option liquidity'); }
  if (input.averageSpreadPercent !== undefined && input.averageSpreadPercent <= 12) {
    score += 20; reasons.push('controlled bid/ask spread');
  }
  if (input.relativeVolume !== undefined && input.relativeVolume >= 1) {
    score += 10; reasons.push('relative volume above average');
  }
  if (input.rsi !== undefined && input.rsi >= 35 && input.rsi <= 70) {
    score += 10; reasons.push('RSI is not extreme');
  }
  if (input.atrPercent !== undefined && input.atrPercent >= 1 && input.atrPercent <= 6) {
    score += 10; reasons.push('tradable volatility range');
  }
  if (input.averageIv !== undefined && input.averageIv >= 15) {
    score += 10; reasons.push('option premium is meaningful');
  }
  const directional = input.aboveSma20Percent ?? input.changePercent ?? 0;
  const bias = directional > 1 ? 'bullish' : directional < -1 ? 'bearish' : 'neutral';
  return { ...input, score: Math.min(100, score), bias, reasons };
}
