import { describe, expect, it } from 'vitest';
import { findBreakEvens } from './breakEvens';

describe('break-evens', () => {
  it('finds the crossing of a long call', () => {
    // Bought the 100 call for 2: break-even at 102.
    const pnl = (s: number) => (Math.max(0, s - 100) - 2) * 100;
    const [be] = findBreakEvens(pnl, 50, 150, { existing: [100] });
    expect(be).toBeCloseTo(102, 1);
  });

  it('adds nothing for a flat zero stretch (0-cost option expiring today)', () => {
    // Bought for 0, expires today: P/L is exactly 0 below the strike, positive above.
    const pnl = (s: number) => Math.max(0, s - 637) * 100;
    expect(findBreakEvens(pnl, 300, 960, { existing: [637] })).toEqual([]);
  });

  it('gives one point for a zero stretch between a loss and a profit', () => {
    const pnl = (s: number) => (s < 90 ? -100 : s > 110 ? 100 : 0);
    const points = findBreakEvens(pnl, 50, 150);
    expect(points).toHaveLength(1);
    expect(points[0]).toBeGreaterThan(89);
    expect(points[0]).toBeLessThan(111);
  });

  it('finds both break-evens of a short straddle', () => {
    // Sold the 100 straddle for 10: break-evens at 90 and 110.
    const pnl = (s: number) => (10 - Math.abs(s - 100)) * 100;
    const points = findBreakEvens(pnl, 50, 150, { existing: [100] });
    expect(points.map(p => Math.round(p))).toEqual([90, 110]);
  });
});
