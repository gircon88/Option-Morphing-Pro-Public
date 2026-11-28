import { describe, expect, it } from 'vitest';
import { PricingModel } from '../types';
import { cleanView } from './portfolioViews';

describe('portfolio views', () => {
  it('keeps valid settings and drops what is not one', () => {
    const view = cleanView({
      active: 2,
      settings: {
        1: { daysPassed: 3, iv: 21.5, probRange: 2, curves: ['pnl', 'delta', 'bogus'], model: PricingModel.BINOMIAL, exp: '18 DEC 26' },
        2: { daysPassed: 'x', iv: 20 },
        3: { daysPassed: 0, iv: 18, probRange: 9, curves: [], model: 'nope', exp: 5 },
      },
    })!;
    expect(view.active).toBe(2);
    expect(view.settings[1]).toEqual({ daysPassed: 3, iv: 21.5, probRange: 2, curves: ['pnl', 'delta'], model: PricingModel.BINOMIAL, exp: '18 DEC 26' });
    expect(view.settings[2]).toBeUndefined();
    expect(view.settings[3]).toEqual({ daysPassed: 0, iv: 18, probRange: 0, curves: ['pnl'], model: PricingModel.BLACK_SCHOLES, exp: '' });
    expect(cleanView({ active: 9 })?.active).toBe(1);
    expect(cleanView(null)).toBeNull();
  });
});
