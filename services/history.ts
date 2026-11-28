/**
 * Daily closes of an underlying (Yahoo chart API through the app's /proxy),
 * for historical volatility. Kept in memory for 30 minutes per ticker.
 */
const cache = new Map<string, { at: number; closes: number[] }>();
const TTL_MS = 30 * 60_000;

export async function fetchDailyCloses(symbol: string): Promise<number[]> {
  const up = symbol.trim().toUpperCase();
  const hit = cache.get(up);
  if (hit && Date.now() - hit.at < TTL_MS) return hit.closes;
  const ticker = ['SPX', 'NDX', 'RUT', 'VIX', 'DJI'].includes(up) ? `^${up}` : up;
  const target = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=1y`;
  try {
    const response = await fetch(`/proxy?url=${encodeURIComponent(target)}`);
    if (!response.ok) return [];
    const json = await response.json();
    const raw: unknown[] = json?.chart?.result?.[0]?.indicators?.quote?.[0]?.close ?? [];
    const closes = raw.filter((v): v is number => typeof v === 'number' && v > 0);
    cache.set(up, { at: Date.now(), closes });
    return closes;
  } catch {
    return [];
  }
}
