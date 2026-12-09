
import { RealOptionContract, OptionChainData, MarketDataProvider, MarketQuote } from '../types';
import { parseCboeTimestamp } from '../domain/marketTime';
import { recordIv } from './ivHistory';
import { cboeIvPercent, newYorkDate, occRootOf, standardRoot, standardSeries } from '../domain/occRoots';
import { feedHealth } from '../domain/feedHealth';

interface CboeOption {
  option: string;
  bid: number;
  ask: number;
  strike?: number;
  expiration?: string;
  call_put?: 'C' | 'P';
  iv: number;
  open_interest: number;
  volume: number;
  last_trade_price: number;
}

interface CboeResponse {
  timestamp: string;
  data: {
    symbol: string;
    current_price: number;
    options: CboeOption[];
    iv30?: number;
  };
}

const cboeCache: Record<string, { fetchTime: number; data: CboeResponse }> = {};
const CACHE_TTL = 60 * 1000; 

async function fetchViaProxy(targetUrl: string): Promise<any> {
    try {
        const proxyUrl = `/proxy?url=${encodeURIComponent(targetUrl)}`;
        const res = await fetch(proxyUrl);
        if (!res.ok) return null;
        const text = await res.text();
        if (!text) return null;
        try { return JSON.parse(text); } catch (e) { return null; }
    } catch (e) { return null; }
}

const formatExp = (ts: number): string => {
  if (!ts || isNaN(ts)) return "N/A";
  const d = new Date(ts * 1000);
  const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
  // Use UTC to avoid timezone shifts
  return `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear().toString().slice(-2)}`;
};

// Helper to parse OCC Symbols (e.g., QQQ280616P00935000)
// Format: Root + YYMMDD + Side(C/P) + Strike(8 chars, /1000)
const parseOCC = (occ: string) => {
    if (!occ || occ.length < 15) return null;
    try {
        const len = occ.length;
        // Last 8 digits are strike
        const strikeStr = occ.substring(len - 8);
        // The char before strike is Side
        const side = occ.substring(len - 9, len - 8);
        // The 6 digits before Side are Date (YYMMDD)
        const dateStr = occ.substring(len - 15, len - 9); 
        
        const strike = parseInt(strikeStr, 10) / 1000;
        const year = 2000 + parseInt(dateStr.substring(0, 2), 10);
        const month = parseInt(dateStr.substring(2, 4), 10) - 1; // JS Month is 0-indexed
        const day = parseInt(dateStr.substring(4, 6), 10);
        
        // Create UTC date for comparison (Noon UTC)
        const date = new Date(Date.UTC(year, month, day, 12, 0, 0));
        
        return {
            timestamp: Math.floor(date.getTime() / 1000),
            isoDate: date.toISOString().split('T')[0], // YYYY-MM-DD
            side: side.toUpperCase() as 'C' | 'P',
            strike
        };
    } catch (e) { return null; }
};

class PublicMarketProvider implements MarketDataProvider {
  public id = 'public';
  public name = 'Public Feed (CBOE/Yahoo)';
  public isRealtime = false;

  private async fetchCboeData(symbol: string): Promise<CboeResponse | null> {
    const upSymbol = symbol.toUpperCase();
    if (cboeCache[upSymbol] && Date.now() - cboeCache[upSymbol].fetchTime < CACHE_TTL) {
        return cboeCache[upSymbol].data;
    }
    const indices = ['SPX', 'NDX', 'RUT', 'VIX', 'DJI'];
    const pathSymbol = indices.includes(upSymbol) ? `_${upSymbol}` : upSymbol;
    // cdn.cboe.com now redirects here; asking the new host directly saves the hop.
    const url = `https://cdn-api.cboe.com/api/global/delayed_quotes/options/${pathSymbol}.json`;
    
    const data = await fetchViaProxy(url);
    if (data?.data?.options) {
        cboeCache[upSymbol] = { fetchTime: Date.now(), data };
        return data;
    }
    return null;
  }

  private async fetchYahooOptions(symbol: string, dateTs?: number): Promise<any> {
      const upSymbol = symbol.toUpperCase();
      const ticker = ['SPX', 'NDX', 'RUT', 'VIX'].includes(upSymbol) ? `^${upSymbol}` : upSymbol;
      let url = `https://query1.finance.yahoo.com/v7/finance/options/${ticker}`;
      if (dateTs) url += `?date=${dateTs}`;
      
      return await fetchViaProxy(url);
  }

  /** Why the CBOE file of a ticker is not trusted right now (absent while it is). */
  private staleReason: Record<string, string | undefined> = {};

  /**
   * The CBOE file, if it can be trusted now. During the US session a file that has
   * stopped updating (old time, quotes on almost no contracts) is set aside so the
   * next provider answers; `allowStale` takes it anyway when no other provider can.
   */
  private async trustedCboe(upSymbol: string, allowStale: boolean): Promise<CboeResponse | null> {
    const cboe = await this.fetchCboeData(upSymbol);
    if (!cboe?.data) return null;
    const options = cboe.data.options ?? [];
    const health = feedHealth(parseCboeTimestamp(cboe.timestamp), options.filter(o => (o.bid || 0) > 0).length, options.length);
    this.staleReason[upSymbol] = health.stale ? health.reason : undefined;
    if (health.stale && !allowStale) console.warn(`[market] CBOE ${upSymbol} looks stale (${health.reason}) — using another provider`);
    return health.stale && !allowStale ? null : cboe;
  }

  /** Source label: the provider, and why CBOE was passed over or why its data is suspect. */
  private sourceLabel(provider: 'CBOE' | 'Yahoo', upSymbol: string): string {
    const reason = this.staleReason[upSymbol];
    if (!reason) return provider;
    return provider === 'CBOE' ? `CBOE · ${reason}` : `Yahoo · CBOE: ${reason}`;
  }

  async getUnderlying(symbol: string, allowStale = false): Promise<MarketQuote | null> {
    const upSymbol = symbol.toUpperCase();
    
    // Try CBOE first for indices, Yahoo for stocks
    const cboe = await this.trustedCboe(upSymbol, allowStale);
    if (cboe?.data?.current_price) {
        // IV30 builds the local history behind IV Rank / IV Percentile.
        if (cboe.data.iv30) recordIv(upSymbol, cboe.data.iv30);
        return { 
          symbol: upSymbol, 
          spot: cboe.data.current_price,
          iv: cboe.data.iv30, // Extract IV30 from CBOE JSON
          // CBOE's own time for its (delayed) data, not the moment we fetched it.
          timestamp: (() => { const t = parseCboeTimestamp(cboe.timestamp); return t === null ? null : t / 1000; })(),
          source: this.sourceLabel('CBOE', upSymbol)
        };
    }

    const ticker = ['SPX', 'NDX', 'RUT', 'VIX'].includes(upSymbol) ? `^${upSymbol}` : upSymbol;
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${ticker}?interval=1m&range=1d`;
    const data = await fetchViaProxy(url);
    if (data?.chart?.result?.[0]) {
        const meta = data.chart.result[0].meta;
        return {
            symbol: upSymbol,
            spot: meta.regularMarketPrice,
            change: meta.regularMarketPrice - (meta.previousClose || meta.chartPreviousClose),
            changePercent: meta.previousClose ? ((meta.regularMarketPrice - meta.previousClose) / meta.previousClose) * 100 : 0,
            timestamp: meta.regularMarketTime || Date.now() / 1000,
            source: this.sourceLabel('Yahoo', upSymbol)
        };
    }
    // Nobody else answered: a stale CBOE quote is still better than none.
    return !allowStale && this.staleReason[upSymbol] ? this.getUnderlying(symbol, true) : null;
  }

  async getExpirations(symbol: string, allowStale = false): Promise<{ formatted: string[], timestamps: number[] } | null> {
    const upSymbol = symbol.toUpperCase();
    
    // Strategy: Try CBOE, fallback to Yahoo
    const cboe = await this.trustedCboe(upSymbol, allowStale);
    if (cboe?.data?.options) {
        // Robust extraction: Parse OCC symbol instead of relying on 'expiration' field
        const timestampSet = new Set<number>();
        // An expiration is listed only if it has a standard series: a date that only
        // an adjusted series (B1SLA next to TSLA) trades is not this ticker's board.
        const rootsByDate = new Map<number, string[]>();
        // The file still carries yesterday's expiration (zero quotes, junk IV) until CBOE drops it.
        const today = newYorkDate();
        cboe.data.options.forEach(o => {
            const parsed = parseOCC(o.option);
            if (parsed) rootsByDate.set(parsed.timestamp, [...(rootsByDate.get(parsed.timestamp) ?? []), occRootOf(o.option)]);
        });
        
        cboe.data.options.forEach(o => {
            const parsed = parseOCC(o.option);
            if (parsed) {
                if (parsed.isoDate >= today && standardRoot(rootsByDate.get(parsed.timestamp) ?? [], upSymbol) !== null) timestampSet.add(parsed.timestamp);
            } else if (o.expiration) {
                // Fallback to explicit field if present
                const d = new Date(o.expiration);
                if (!isNaN(d.getTime())) {
                    timestampSet.add(Math.floor(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12, 0, 0) / 1000));
                }
            }
        });

        const timestamps = Array.from(timestampSet).sort((a, b) => a - b);
        
        return { 
            formatted: timestamps.map(formatExp), 
            timestamps 
        };
    }

    // Fallback to Yahoo
    const yData = await this.fetchYahooOptions(upSymbol);
    if (yData?.optionChain?.result?.[0]?.expirationDates) {
        const timestamps = yData.optionChain.result[0].expirationDates as number[];
        return {
            formatted: timestamps.map(formatExp),
            timestamps
        };
    }

    return !allowStale && this.staleReason[upSymbol] ? this.getExpirations(symbol, true) : null;
  }

  async getOptionChain(symbol: string, expiration: string | number, spot?: number, allowStale = false): Promise<OptionChainData | null> {
    const upSymbol = symbol.toUpperCase();
    
    let targetTs = 0;
    if (typeof expiration === 'number') {
        targetTs = expiration;
    } else {
        targetTs = this.parseFormattedExpToTs(expiration);
    }

    // 1. Try CBOE with robust parsing
    const cboe = await this.trustedCboe(upSymbol, allowStale);
    if (cboe?.data?.options) {
        const targetDateObj = new Date(targetTs * 1000);
        const targetDateStr = targetDateObj.toISOString().split('T')[0]; // YYYY-MM-DD

        // Filter by parsing the OCC Symbol, not just relying on the JSON structure
        const sameDate = cboe.data.options.filter(o => {
            const parsed = parseOCC(o.option);
            if (parsed) {
                return parsed.isoDate === targetDateStr;
            }
            // Fallback
            return o.expiration === targetDateStr;
        });
        // One series per board: the standard one, without adjusted or second roots
        // that would put two contracts on one strike.
        const filtered = standardSeries(sameDate, upSymbol);

        if (filtered.length > 0) {
            const mapper = (o: CboeOption): RealOptionContract => {
                // Determine metadata from OCC symbol first, fallback to fields
                const parsed = parseOCC(o.option);
                const strike = parsed ? parsed.strike : (o.strike || 0);
                const side = parsed ? parsed.side : (o.call_put || 'C');

                return {
                    strike: strike,
                    bid: o.bid || 0,
                    ask: o.ask || 0,
                    last: o.last_trade_price || 0,
                    vol: o.volume || 0,
                    // CBOE quotes IV as a fraction: 0.48 is 48 %, 1.25 is 125 %.
                    iv: cboeIvPercent(o.iv),
                    openInterest: o.open_interest || 0,
                    inTheMoney: side === 'C' ? (spot ? spot > strike : false) : (spot ? spot < strike : false),
                    occRoot: parsed && o.option.length > 15 ? o.option.slice(0, o.option.length - 15).trim() : undefined
                };
            };

            // Separate manually by side derived from OCC
            const calls = filtered
                .filter(o => (parseOCC(o.option)?.side || o.call_put) === 'C')
                .map(mapper)
                .sort((a,b) => a.strike - b.strike);
                
            const puts = filtered
                .filter(o => (parseOCC(o.option)?.side || o.call_put) === 'P')
                .map(mapper)
                .sort((a,b) => a.strike - b.strike);

            return {
                expiration: formatExp(targetTs),
                timestamp: targetTs,
                calls,
                puts,
                source: this.sourceLabel('CBOE', upSymbol),
                dataTime: parseCboeTimestamp(cboe.timestamp) ?? undefined
            };
        }
    }

    // 2. Fallback to Yahoo
    // Yahoo answers only for the exact timestamp it lists (midnight UTC of the
    // expiration day); any other moment of the same day gets an empty board. The
    // app keeps expirations at noon UTC, so the day is matched against Yahoo's list.
    const day = Math.floor(targetTs / 86400);
    let yData = await this.fetchYahooOptions(upSymbol, day * 86400);
    let result = yData?.optionChain?.result?.[0];
    const listed = (result?.expirationDates ?? []) as number[];
    const exact = listed.find(ts => Math.floor(ts / 86400) === day);
    if (exact !== undefined && exact !== day * 86400) {
        yData = await this.fetchYahooOptions(upSymbol, exact);
        result = yData?.optionChain?.result?.[0];
    }
    const yahooChain = result?.options?.[0];
    if (yahooChain && ((yahooChain.calls?.length ?? 0) + (yahooChain.puts?.length ?? 0)) > 0) {
        const chain = yahooChain;
        const mapper = (o: any): RealOptionContract => ({
            strike: o.strike,
            bid: o.bid || 0,
            ask: o.ask || 0,
            last: o.lastPrice || 0,
            vol: o.volume || 0,
            iv: (o.impliedVolatility || 0) * 100,
            openInterest: o.openInterest,
            inTheMoney: o.inTheMoney
        });

        return {
            expiration: formatExp(targetTs),
            timestamp: targetTs,
            calls: (chain.calls || []).map(mapper),
            puts: (chain.puts || []).map(mapper),
            source: this.sourceLabel('Yahoo', upSymbol),
            dataTime: Number.isFinite(result.quote?.regularMarketTime) ? result.quote.regularMarketTime * 1000 : undefined
        };
    }

    return !allowStale && this.staleReason[upSymbol] ? this.getOptionChain(symbol, expiration, spot, true) : null;
  }

  private parseFormattedExpToTs(exp: string): number {
    const parts = exp.split(' ');
    if (parts.length < 3) return Math.floor(Date.now() / 1000);
    const day = parseInt(parts[0]);
    const months: Record<string, number> = { 'JAN':0, 'FEB':1, 'MAR':2, 'APR':3, 'MAY':4, 'JUN':5, 'JUL':6, 'AUG':7, 'SEP':8, 'OCT':9, 'NOV':10, 'DEC':11 };
    const month = months[parts[1].toUpperCase()];
    const year = 2000 + parseInt(parts[2]);
    // Create Date at Noon UTC to avoid timezone issues when converting back to YYYY-MM-DD
    return Math.floor(Date.UTC(year, month, day, 12, 0, 0) / 1000);
  }
}

export const publicProvider = new PublicMarketProvider();
