import { describe, expect, it } from 'vitest';
import { createYahooClient, yahooTicker } from './yahooClient';

describe('Yahoo client', () => {
  it('moves to query2 when query1 gives nothing, then keeps asking query2 first', async () => {
    const asked: string[] = [];
    const client = createYahooClient(async url => {
      asked.push(new URL(url).hostname);
      return url.includes('query1') ? null : { ok: 1 };
    });
    expect(await client.get('/v7/finance/options/SPY')).toEqual({ ok: 1 });
    expect(asked).toEqual(['query1.finance.yahoo.com', 'query2.finance.yahoo.com']);
    expect(client.preferredHost).toBe('query2.finance.yahoo.com');
    asked.length = 0;
    await client.get('/v7/finance/options/QQQ');
    expect(asked).toEqual(['query2.finance.yahoo.com']);
  });

  it('treats an answer the caller cannot use as a failure', async () => {
    const client = createYahooClient(async url => url.includes('query1')
      ? { optionChain: { result: null, error: { code: 'Unauthorized' } } }
      : { optionChain: { result: [{ expirationDates: [1] }] } });
    const data = await client.get('/v7/finance/options/SPY', d => !!d?.optionChain?.result?.[0]);
    expect(data.optionChain.result[0].expirationDates).toEqual([1]);
  });

  it('returns null when both hosts fail, and keeps the path and query', async () => {
    const urls: string[] = [];
    const client = createYahooClient(async url => { urls.push(url); return null; });
    expect(await client.get('/v7/finance/options/%5ESPX?date=1765411200')).toBeNull();
    expect(urls).toEqual([
      'https://query1.finance.yahoo.com/v7/finance/options/%5ESPX?date=1765411200',
      'https://query2.finance.yahoo.com/v7/finance/options/%5ESPX?date=1765411200'
    ]);
  });

  it('puts a caret before index tickers', () => {
    expect(yahooTicker('spx')).toBe('^SPX');
    expect(yahooTicker('SNDK')).toBe('SNDK');
  });
});
