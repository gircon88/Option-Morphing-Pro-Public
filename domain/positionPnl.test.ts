import { describe, expect, it } from 'vitest';
import { OptionType } from '../types';
import { expirationHorizons, pnlAtHorizon, type PnlLeg } from './positionPnl';

// A toy pricer: intrinsic + 0.1 per day left. Enough to tell "alive" from "expired".
const pricer = (type: OptionType, spot: number, strike: number, days: number) =>
  (type === OptionType.CALL ? Math.max(0, spot - strike) : Math.max(0, strike - spot)) + 0.1 * days;

const calendar: PnlLeg[] = [
  { type: OptionType.CALL, side: 'SELL', quantity: 1, price: 2, strike: 100, dte: 10 },
  { type: OptionType.CALL, side: 'BUY', quantity: 1, price: 5, strike: 100, dte: 40 }
];

describe('position P&L across expirations', () => {
  it('lists the position\'s expirations nearest first', () => {
    expect(expirationHorizons(calendar)).toEqual([10, 40]);
    expect(expirationHorizons([{ type: OptionType.STOCK, side: 'BUY', quantity: 100, price: 1, strike: 0, dte: 0 }])).toEqual([]);
  });

  it('keeps the far leg\'s time value at the near expiration (calendar)', () => {
    // At the near date at the strike: short expires worthless (+2), long is worth 0 + 0.1*30 = 3 (−2).
    expect(pnlAtHorizon(calendar, 100, 10, pricer)).toBeCloseTo((2 - 0) * 100 + (3 - 5) * 100);
  });

  it('values every leg at intrinsic at the last expiration', () => {
    expect(pnlAtHorizon(calendar, 110, 40, pricer)).toBeCloseTo(-(10 - 2) * 100 + (10 - 5) * 100);
  });

  it('matches the old intrinsic curve when all legs share one date', () => {
    const vertical: PnlLeg[] = [
      { type: OptionType.CALL, side: 'BUY', quantity: 1, price: 3, strike: 100, dte: 20 },
      { type: OptionType.CALL, side: 'SELL', quantity: 1, price: 1, strike: 105, dte: 20 }
    ];
    expect(pnlAtHorizon(vertical, 107, 20, pricer)).toBeCloseTo((7 - 3) * 100 - (2 - 1) * 100);
  });
});
