import { describe, expect, it } from 'vitest';
import { groupByPortfolio, isMultiPortfolio, portfolioOf } from './portfolioGroups';

describe('portfolio groups', () => {
  it('puts a leg without a portfolio, or with a wrong one, into portfolio 1', () => {
    expect(portfolioOf({})).toBe(1);
    expect(portfolioOf({ portfolio: 7 })).toBe(1);
    expect(portfolioOf({ portfolio: 3 })).toBe(3);
  });

  it('groups legs in portfolio order and keeps their own order inside a group', () => {
    const legs = [{ id: 'a', portfolio: 2 }, { id: 'b' }, { id: 'c', portfolio: 2 }, { id: 'd', portfolio: 4 }];
    expect(groupByPortfolio(legs).map(g => [g.id, g.legs.map(l => l.id)])).toEqual([[1, ['b']], [2, ['a', 'c']], [4, ['d']]]);
    expect(isMultiPortfolio(legs)).toBe(true);
    const single = [{ id: 'x' }, { id: 'y', portfolio: 1 }];
    expect(isMultiPortfolio(single)).toBe(false);
  });
});
