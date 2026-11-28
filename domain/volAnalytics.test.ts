import { describe, expect, it } from 'vitest';
import { OptionChainData, OptionType, PricingModel } from '../types';
import { optionPrice } from '../services/pricingModels';
import {
  atmIvOf, atmStraddle, bsDelta, contractIv, expectedMove, forwardVol, historicalVol, ivRank, probAbove,
  skewMetrics, smileRows, termStructure, yearsFor,
} from './volAnalytics';

const chain = (ivOf: (k: number) => number, withIv = true): OptionChainData => {
  const T = yearsFor(30);
  const strikes = Array.from({ length: 41 }, (_, i) => 80 + i);
  const quote = (type: OptionType, k: number) => {
    const iv = ivOf(k);
    const p = optionPrice(PricingModel.BLACK_SCHOLES, type, 100, k, T, 0.04, iv / 100, 0);
    return { strike: k, bid: p * 0.99, ask: p * 1.01, last: p, vol: 10, iv: withIv ? iv : 0, openInterest: 100 };
  };
  return { expiration: '27 DEC 26', timestamp: 0, source: 'test', calls: strikes.map(k => quote(OptionType.CALL, k)), puts: strikes.map(k => quote(OptionType.PUT, k)) };
};

describe('vol analytics: smile and skew', () => {
  it('a flat smile has ATM = the level and no skew', () => {
    const rows = smileRows(chain(() => 25), 100, 30, 0.04);
    const m = skewMetrics(rows, 100);
    expect(m.atm).toBeCloseTo(25, 5);
    expect(m.rr25).toBeCloseTo(0, 5);
    expect(m.bf25).toBeCloseTo(0, 5);
  });

  it('richer puts give a negative risk reversal', () => {
    const rows = smileRows(chain(k => 25 + Math.max(0, 100 - k) * 0.4), 100, 30, 0.04);
    const m = skewMetrics(rows, 100);
    expect(m.put25!).toBeGreaterThan(m.call25!);
    expect(m.rr25!).toBeLessThan(-1);
  });

  it('implies the IV from the mid when the source has none', () => {
    const rows = smileRows(chain(() => 30, false), 100, 30, 0.04);
    expect(rows.find(r => r.strike === 100)!.callIv!).toBeCloseTo(30, 0);
    expect(contractIv(undefined, OptionType.CALL, 100, 0.1, 0.04)).toBeNull();
  });

  it('delta, probability and expected move', () => {
    expect(bsDelta(OptionType.CALL, 100, 100, 0.25, 0, 20)).toBeCloseTo(0.5199, 3);
    expect(bsDelta(OptionType.PUT, 100, 100, 0.25, 0, 20)).toBeCloseTo(-0.4801, 3);
    expect(probAbove(100, 100, 0.25, 0, 20)).toBeCloseTo(0.4801, 3);
    expect(expectedMove(100, 20, 365)).toBeCloseTo(20, 6);
    const rows = smileRows(chain(() => 25), 100, 30, 0.04);
    expect(atmStraddle(rows, 100.2)!.strike).toBe(100);
    expect(atmIvOf(rows, 100.5)).toBeCloseTo(25, 5);
  });
});

describe('vol analytics: term structure', () => {
  it('forward vol: flat stays flat, a later bump shows up between the dates', () => {
    expect(forwardVol(20, 30, 20, 60)).toBeCloseTo(20, 6);
    expect(forwardVol(20, 30, 25, 60)!).toBeGreaterThan(25);
    expect(forwardVol(30, 30, 10, 60)).toBeNull();
  });

  it('flags the event expiration and the shape', () => {
    const t = termStructure([
      { expiration: 'A', dte: 7, atmIv: 20 },
      { expiration: 'B', dte: 14, atmIv: 20.5 },
      { expiration: 'C', dte: 21, atmIv: 28 },
      { expiration: 'D', dte: 28, atmIv: 26.5 },
      { expiration: 'E', dte: 35, atmIv: 25.8 },
    ]);
    expect(t.points.find(p => p.expiration === 'C')!.event).toBe(true);
    expect(t.points.filter(p => p.event).length).toBe(1);
    expect(t.shape).toBe('contango');
    expect(termStructure([{ expiration: 'A', dte: 7, atmIv: 40 }, { expiration: 'B', dte: 40, atmIv: 30 }]).shape).toBe('backwardation');
  });
});

describe('vol analytics: history', () => {
  it('historical vol of a steady trend is zero, of alternating moves is not', () => {
    const steady = Array.from({ length: 30 }, (_, i) => 100 * 1.001 ** i);
    expect(historicalVol(steady, 20)).toBeCloseTo(0, 6);
    const choppy = Array.from({ length: 30 }, (_, i) => (i % 2 ? 101 : 99));
    expect(historicalVol(choppy, 20)!).toBeGreaterThan(20);
    expect(historicalVol([1, 2], 20)).toBeNull();
  });

  it('IV rank and percentile', () => {
    const r = ivRank([10, 20, 30], 25)!;
    expect(r.rank).toBeCloseTo(75, 9);
    expect(r.percentile).toBeCloseTo(66.667, 2);
    expect(ivRank([15], 20)).toBeNull();
  });
});
