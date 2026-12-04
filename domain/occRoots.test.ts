import { describe, expect, it } from 'vitest';
import { cboeIvPercent, occRootOf, standardRoot, standardSeries } from './occRoots';

const c = (option: string) => ({ option });

describe('OCC roots of a CBOE board', () => {
  it('reads the root in front of date, side and strike', () => {
    expect(occRootOf('TSLA261218C00415000')).toBe('TSLA');
    expect(occRootOf('B1SLA261204C00415000')).toBe('B1SLA');
    expect(occRootOf('SPXW261204P05800000')).toBe('SPXW');
    expect(occRootOf('X')).toBe('');
  });

  it('keeps the standard series and drops adjusted ones (a digit in the root)', () => {
    const day = [c('B1SLA261204C00415000'), c('TSLA261204C00415000'), c('B1SLA261204P00415000'), c('TSLA261204P00415000')];
    expect(standardRoot(day.map(x => occRootOf(x.option)), 'TSLA')).toBe('TSLA');
    expect(standardSeries(day, 'TSLA').map(x => x.option)).toEqual(['TSLA261204C00415000', 'TSLA261204P00415000']);
  });

  it('an expiration with only adjusted series has none to show', () => {
    expect(standardSeries([c('B1SLA270115C00415000')], 'TSLA')).toEqual([]);
  });

  it('an index: the ticker root on a monthly date, the weekly root otherwise', () => {
    expect(standardRoot(['SPX', 'SPXW', 'SPXW'], '_SPX')).toBe('SPX');
    expect(standardRoot(['SPXW', 'SPXW'], 'SPX')).toBe('SPXW');
    expect(standardRoot(['NDXP', 'NDXP', 'XNDX'], 'NDX')).toBe('NDXP');
  });

  it('turns the CBOE fraction into percent, high IV included', () => {
    expect(cboeIvPercent(0.4795)).toBeCloseTo(47.95, 6);
    expect(cboeIvPercent(1.25)).toBeCloseTo(125, 6);
    expect(cboeIvPercent(7.1877)).toBeCloseTo(718.77, 6);
    expect(cboeIvPercent(0)).toBe(0);
    expect(cboeIvPercent(undefined)).toBe(0);
  });
});
