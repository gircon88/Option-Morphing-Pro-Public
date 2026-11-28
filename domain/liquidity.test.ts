import { describe, expect, it } from 'vitest';
import { OptionChainData } from '../types';
import { liquidityRows, liquiditySummary, maxPain, spreadPct, tradeable } from './liquidity';

const c = (strike: number, oi: number, bid = 1, ask = 1.1, vol = 10) => ({ strike, bid, ask, last: 1, vol, iv: 20, openInterest: oi });
const chain: OptionChainData = {
  expiration: 'X', timestamp: 0, source: 't',
  calls: [c(90, 10), c(95, 50), c(100, 300), c(105, 900), c(110, 200)],
  puts: [c(90, 400), c(95, 800, 1, 1.5), c(100, 250), c(105, 20), c(110, 5)],
};

describe('liquidity', () => {
  it('spreads and tradeability', () => {
    expect(spreadPct(c(100, 1, 1, 1.1))).toBeCloseTo(9.52, 2);
    expect(spreadPct(c(100, 1, 0, 1))).toBeNull();
    expect(tradeable(5, 200, 10, 100)).toBe(true);
    expect(tradeable(15, 200, 10, 100)).toBe(false);
    expect(tradeable(null, 200, 10, 100)).toBe(false);
  });

  it('max pain sits where holders collect least', () => {
    const rows = liquidityRows(chain);
    expect(maxPain(rows)).toBe(100);
  });

  it('walls, ratios, ATM spread', () => {
    const s = liquiditySummary(liquidityRows(chain), 101);
    expect(s.callWall).toBe(105);
    expect(s.putWall).toBe(95);
    expect(s.pcOi).toBeCloseTo(1475 / 1460, 6);
    expect(s.atmSpreadPct).toBeCloseTo(9.52, 2);
  });
});
