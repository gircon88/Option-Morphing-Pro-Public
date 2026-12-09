import { describe, expect, it } from 'vitest';
import { IBKRService, ibkrMaturity, ibkrMonth, ibkrNumber } from './ibkrService';

/**
 * A fake Client Portal Gateway: AAPL with options in DEC26 and JAN27, strikes
 * 240/245/250, two December maturities (and an expired one), one in January.
 * A snapshot answers prices only from the second request for a contract.
 */
function fakeGateway(options: { subscribed?: boolean } = {}) {
  const calls: string[] = [];
  const seen = new Set<string>();
  const maturities: Record<string, string[]> = { DEC26: ['20261204', '20261211', '20261218'], JAN27: ['20270115'] };
  const conidOf = (m: string, strike: number, right: string) => Number(`${m.slice(2)}${strike}${right === 'C' ? 1 : 2}`);
  const fetcher = async (url: string) => {
    const u = new URL(url, 'https://localhost');
    const path = u.pathname.replace('/v1/api', '');
    calls.push(path);
    const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status });
    if (path === '/iserver/accounts') return json({ accounts: ['DU1'] });
    if (path === '/iserver/secdef/search') return json([{ conid: 265598, symbol: 'AAPL', sections: [{ secType: 'STK' }, { secType: 'OPT', months: 'DEC26;JAN27' }] }]);
    if (path === '/iserver/secdef/strikes') return json({ call: [240, 245, 250], put: [240, 245, 250] });
    if (path === '/iserver/secdef/info') {
      const month = u.searchParams.get('month')!; const strike = Number(u.searchParams.get('strike')); const right = u.searchParams.get('right')!;
      return json(maturities[month].map(m => ({ conid: conidOf(m, strike, right), strike, right, maturityDate: m })));
    }
    if (path === '/iserver/marketdata/snapshot') {
      const ids = u.searchParams.get('conids')!.split(',');
      return json(ids.map(id => {
        const first = !seen.has(id); seen.add(id);
        if (first) return { conid: Number(id) };
        if (id === '265598') return { conid: 265598, '31': '243.10', '84': '243.05', '86': '243.15', '7283': '24.5%', '6509': 'RpB', _updated: 1796850000000 };
        if (options.subscribed === false) return { conid: Number(id), '6509': 'N' };
        return { conid: Number(id), '84': '5.10', '86': '5.30', '31': 'C5.20', '87': '120', '7633': '31.2%', '7638': '900', '6509': 'DpB', _updated: 1796850001000 };
      }));
    }
    return json({ error: 'unknown' }, 404);
  };
  return { fetcher, calls };
}

describe('IBKR provider', () => {
  it('reads IBKR numbers with their markers', () => {
    expect(ibkrNumber('C243.10')).toBe(243.1);
    expect(ibkrNumber('31.2%')).toBe(31.2);
    expect(ibkrNumber('1,250.5')).toBe(1250.5);
    expect(ibkrNumber(undefined)).toBeNaN();
    expect(ibkrMaturity('18 DEC 26')).toBe('20261218');
    expect(ibkrMaturity(Date.UTC(2026, 11, 18, 12) / 1000)).toBe('20261218');
    expect(ibkrMonth('20261218')).toBe('DEC26');
  });

  it('quotes the underlying after the snapshot pre-flight, asking for accounts first', async () => {
    const gw = fakeGateway();
    const ibkr = new IBKRService(gw.fetcher as any);
    ibkr.isConnected = true;
    const quote = await ibkr.getUnderlying('aapl');
    expect(quote).toMatchObject({ symbol: 'AAPL', spot: 243.1, iv: 24.5, source: 'IBKR' });
    expect(gw.calls[0]).toBe('/iserver/accounts');
    expect(gw.calls.filter(c => c === '/iserver/marketdata/snapshot').length).toBe(2);
    expect(gw.calls).not.toContain('/portfolio/accounts');
  });

  it('lists every maturity of every option month, without expired ones', async () => {
    const ibkr = new IBKRService(fakeGateway().fetcher as any);
    ibkr.isConnected = true;
    await ibkr.getUnderlying('AAPL');
    const exps = await ibkr.getExpirations('AAPL');
    expect(exps?.formatted).toEqual(['11 DEC 26', '18 DEC 26', '15 JAN 27']);
    expect(exps?.timestamps[1]).toBe(Date.UTC(2026, 11, 18, 12) / 1000);
  });

  it('builds a board of one maturity with prices, IV and open interest', async () => {
    const gw = fakeGateway();
    const ibkr = new IBKRService(gw.fetcher as any);
    ibkr.isConnected = true;
    const board = await ibkr.getOptionChain('AAPL', '18 DEC 26', 243);
    expect(board?.calls.map(c => c.strike)).toEqual([240, 245, 250]);
    expect(board?.puts.length).toBe(3);
    expect(board?.calls[0]).toMatchObject({ bid: 5.1, ask: 5.3, last: 5.2, iv: 31.2, openInterest: 900, vol: 120, inTheMoney: true });
    expect(board?.source).toBe('IBKR · delayed');
    expect(board?.dataTime).toBe(1796850001000);
    // Contracts of the month are kept: another December maturity needs no more secdef/info.
    const infoCalls = gw.calls.filter(c => c === '/iserver/secdef/info').length;
    await ibkr.getOptionChain('AAPL', '11 DEC 26', 243);
    expect(gw.calls.filter(c => c === '/iserver/secdef/info').length).toBe(infoCalls);
  });

  it('gives no board, with the reason, when the account has no option data subscription', async () => {
    const ibkr = new IBKRService(fakeGateway({ subscribed: false }).fetcher as any);
    ibkr.isConnected = true;
    expect(await ibkr.getOptionChain('AAPL', '18 DEC 26', 243)).toBeNull();
    expect(ibkr.lastError).toBe('no option market data subscription (OPRA)');
  });

  it('asks nothing while the session is not connected', async () => {
    const gw = fakeGateway();
    const ibkr = new IBKRService(gw.fetcher as any);
    expect(await ibkr.getOptionChain('AAPL', '18 DEC 26', 243)).toBeNull();
    expect(ibkr.lastError).toBe('session not connected');
    expect(gw.calls).toEqual([]);
  });
});
