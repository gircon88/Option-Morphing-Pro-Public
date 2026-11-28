/**
 * A local history of each ticker's IV30 (one value per day, the last one of
 * the day), so IV Rank and IV Percentile can be computed: free sources only
 * report today's IV30. Recorded whenever a quote carries it; kept for 400 days.
 */
export const IV_HISTORY_KEY = 'om_iv_history_v1';
const MAX_DAYS = 400;

type History = Record<string, Record<string, number>>;

const read = (): History => {
  try {
    const parsed = JSON.parse(localStorage.getItem(IV_HISTORY_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
};

const today = (now = new Date()) =>
  `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

export function recordIv(symbol: string, iv: number, now = new Date()) {
  if (typeof localStorage === 'undefined' || !symbol || !(iv > 0 && iv < 500)) return;
  try {
    const all = read();
    const key = symbol.toUpperCase();
    const days = { ...(all[key] || {}), [today(now)]: Math.round(iv * 100) / 100 };
    const kept = Object.keys(days).sort().slice(-MAX_DAYS);
    all[key] = Object.fromEntries(kept.map(day => [day, days[day]]));
    localStorage.setItem(IV_HISTORY_KEY, JSON.stringify(all));
  } catch {
    // Storage unavailable or full: the history just does not grow.
  }
}

/** The ticker's daily IV30 values, oldest first, with their dates. */
export function ivHistory(symbol: string): Array<{ date: string; iv: number }> {
  const days = read()[symbol.toUpperCase()] || {};
  return Object.keys(days).sort().map(date => ({ date, iv: days[date] }));
}
