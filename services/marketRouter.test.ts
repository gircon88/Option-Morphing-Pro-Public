import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Routing: the public feed by default, IBKR only while connected, and the public
 * feed again when IBKR has no answer. Quotes keep their source's own time.
 */
const mocks = vi.hoisted(() => ({
  ibkr: { id: 'ibkr', isConnected: false, getUnderlying: vi.fn(), getExpirations: vi.fn(), getOptionChain: vi.fn() },
  publicGetUnderlying: vi.fn(),
  publicGetOptionChain: vi.fn(),
}));

vi.mock('./ibkrService', () => ({ ibkr: mocks.ibkr }));

vi.mock('./marketService', () => ({
  publicProvider: {
    id: 'public',
    getUnderlying: mocks.publicGetUnderlying,
    getExpirations: vi.fn(),
    getOptionChain: mocks.publicGetOptionChain,
  },
}));

import { MarketRouter } from './marketRouter';
import { DataSource } from '../types';

describe('marketRouter', () => {
  beforeEach(() => {
    mocks.publicGetUnderlying.mockReset();
    mocks.publicGetOptionChain.mockReset();
    mocks.ibkr.getUnderlying.mockReset();
    mocks.ibkr.isConnected = false;
  });

  it('serves the public feed and keeps the time the source reported', async () => {
    const router = new MarketRouter();
    mocks.publicGetUnderlying.mockResolvedValueOnce({ symbol: 'AAPL', spot: 240.5, iv: 21, timestamp: 1_700_000_000, source: 'CBOE' });
    const quote = await router.getUnderlying('AAPL');
    expect(quote?.timestamp).toBe(1_700_000_000);
    expect(quote?.source).toBe('CBOE');
  });

  it('uses IBKR only while it is connected, and falls back to the public feed without an answer', async () => {
    const router = new MarketRouter();
    router.setSource(DataSource.IBKR);
    mocks.publicGetUnderlying.mockResolvedValue({ symbol: 'AAPL', spot: 240, timestamp: null, source: 'CBOE' });
    await router.getUnderlying('AAPL');
    expect(mocks.ibkr.getUnderlying).not.toHaveBeenCalled();
    expect((await router.getUnderlying('AAPL'))?.source).toBe('CBOE instead of IBKR · IBKR: session not connected');

    mocks.ibkr.isConnected = true;
    (mocks.ibkr as any).lastError = 'no quote for AAPL';
    mocks.ibkr.getUnderlying.mockResolvedValueOnce(null);
    const quote = await router.getUnderlying('AAPL');
    expect(mocks.ibkr.getUnderlying).toHaveBeenCalledTimes(1);
    // The public feed stands in, and says so.
    expect(quote?.source).toBe('CBOE instead of IBKR · IBKR: no quote for AAPL');

    mocks.ibkr.getUnderlying.mockResolvedValueOnce({ symbol: 'AAPL', spot: 241, timestamp: 1, source: 'IBKR' });
    expect((await router.getUnderlying('AAPL'))?.source).toBe('IBKR');
  });

  it('loads option boards from the public feed', async () => {
    const router = new MarketRouter();
    mocks.publicGetOptionChain.mockResolvedValueOnce({ expiration: '18 DEC 26', timestamp: 0, calls: [], puts: [], source: 'CBOE', dataTime: 1 });
    const chain = await router.getOptionChain('AAPL', '18 DEC 26', 240);
    expect(chain?.source).toBe('CBOE');
    expect(mocks.publicGetOptionChain).toHaveBeenCalledWith('AAPL', '18 DEC 26', 240);
  });
});
