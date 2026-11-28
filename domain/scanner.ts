/**
 * Options scanner rules: a volatility signal per ticker and strategy ideas
 * from the catalog (strategy numbers of the catalog).
 */
export type ScanSignal = 'sell' | 'buy' | 'neutral';

export interface ScanInput {
  /** ATM IV of the nearest monthly over HV20. */
  ivHv: number | null;
  /** IV Rank 0–100 from the local IV30 history, when there is enough. */
  rank: number | null;
}

export function scanSignal({ ivHv, rank }: ScanInput): ScanSignal {
  const sell = (ivHv !== null && ivHv > 1.2) || (rank !== null && rank > 50);
  const buy = (ivHv !== null && ivHv < 0.9) || (rank !== null && rank < 25);
  if (sell && !buy) return 'sell';
  if (buy && !sell) return 'buy';
  if (sell && buy) return ivHv !== null && ivHv > 1 ? 'sell' : 'buy';
  return 'neutral';
}

export interface StrategyIdea { no: number; name: string }

const IDEAS: Record<number, string> = {
  8: 'Long straddle', 9: 'Bull call spread', 10: 'Bull put spread', 11: 'Bear call spread',
  13: 'Call calendar', 15: 'Butterfly', 23: 'Long strangle', 24: 'Short strangle', 29: 'Condor',
};
const idea = (no: number): StrategyIdea => ({ no, name: IDEAS[no] });

/**
 * Ideas for a signal, tilted by the skew: rich puts (RR25 well below zero)
 * favour selling puts / buying calls, rich calls the opposite.
 */
export function strategyIdeas(signal: ScanSignal, rr25: number | null): StrategyIdea[] {
  const putsRich = rr25 !== null && rr25 < -3;
  const callsRich = rr25 !== null && rr25 > 1;
  if (signal === 'sell') return [idea(29), idea(24), ...(putsRich ? [idea(10)] : callsRich ? [idea(11)] : [idea(15)])];
  if (signal === 'buy') return [idea(8), idea(13), putsRich ? idea(9) : idea(23)];
  return putsRich ? [idea(10)] : callsRich ? [idea(11)] : [];
}
