import { describe, expect, it } from 'vitest';
import { scanSignal, strategyIdeas } from './scanner';

describe('scanner', () => {
  it('signals from IV/HV and IV rank', () => {
    expect(scanSignal({ ivHv: 1.4, rank: null })).toBe('sell');
    expect(scanSignal({ ivHv: 0.8, rank: null })).toBe('buy');
    expect(scanSignal({ ivHv: 1.0, rank: 70 })).toBe('sell');
    expect(scanSignal({ ivHv: 1.0, rank: 10 })).toBe('buy');
    expect(scanSignal({ ivHv: 1.05, rank: 40 })).toBe('neutral');
    expect(scanSignal({ ivHv: null, rank: null })).toBe('neutral');
  });

  it('ideas follow the signal and the skew', () => {
    expect(strategyIdeas('sell', -5).map(i => i.no)).toEqual([29, 24, 10]);
    expect(strategyIdeas('sell', 2).map(i => i.no)).toEqual([29, 24, 11]);
    expect(strategyIdeas('buy', null).map(i => i.no)).toEqual([8, 13, 23]);
    expect(strategyIdeas('neutral', 0)).toEqual([]);
  });
});
