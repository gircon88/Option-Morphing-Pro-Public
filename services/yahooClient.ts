/**
 * Yahoo Finance through the app's /proxy, on either of its two API hosts.
 *
 * query1 and query2 serve the same data but fail independently: one of them can
 * answer 429 / 5xx or time out while the other works. A request goes to the host
 * that answered last and moves to the other one when it gets nothing usable; the
 * one that answers becomes the first choice for the next request.
 */
export const YAHOO_HOSTS = ['query1.finance.yahoo.com', 'query2.finance.yahoo.com'] as const;

export type JsonFetcher = (url: string) => Promise<any>;

export async function fetchJsonViaProxy(targetUrl: string): Promise<any> {
  try {
    const response = await fetch(`/proxy?url=${encodeURIComponent(targetUrl)}`);
    if (!response.ok) return null;
    const text = await response.text();
    if (!text) return null;
    try { return JSON.parse(text); } catch { return null; }
  } catch {
    return null;
  }
}

export function createYahooClient(fetcher: JsonFetcher = fetchJsonViaProxy) {
  let preferred = 0;
  return {
    /** The first host's answer that `usable` accepts, or null when neither host gives one. */
    async get<T = any>(pathAndQuery: string, usable: (data: any) => boolean = data => data != null): Promise<T | null> {
      for (let i = 0; i < YAHOO_HOSTS.length; i++) {
        const index = (preferred + i) % YAHOO_HOSTS.length;
        const data = await fetcher(`https://${YAHOO_HOSTS[index]}${pathAndQuery}`);
        if (data != null && usable(data)) {
          preferred = index;
          return data as T;
        }
      }
      return null;
    },
    get preferredHost() { return YAHOO_HOSTS[preferred]; }
  };
}

export const yahoo = createYahooClient();

/** Yahoo's ticker for an underlying: indices carry a caret. */
export const yahooTicker = (symbol: string) => {
  const up = symbol.trim().toUpperCase();
  return ['SPX', 'NDX', 'RUT', 'VIX', 'DJI'].includes(up) ? `^${up}` : up;
};
