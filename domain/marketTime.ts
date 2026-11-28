/**
 * The time market data refers to — not when this app fetched it.
 *
 * CBOE's delayed-quotes JSON carries `timestamp: "2026-11-27 14:35:12"` in New
 * York time (its quotes are delayed about 15 minutes); Yahoo reports
 * `regularMarketTime` in epoch seconds. Both become epoch milliseconds here,
 * and the header shows them as ЧЧ:ММ:СС in the computer's local time.
 */

/** Offset of America/New_York from UTC at `utcMillis`, in minutes (−300 or −240). */
export function newYorkOffsetMinutes(utcMillis: number): number {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(utcMillis));
  const get = (type: string) => Number(parts.find(p => p.type === type)?.value);
  const asUtc = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.round((asUtc - Math.floor(utcMillis / 1000) * 1000) / 60000);
}

/**
 * "2026-11-27 14:35:12" → epoch ms, or null. CBOE's pages label this time ET,
 * so it is read as New York time. Delayed data can never be from the future: a
 * reading that lands more than 5 minutes ahead of `now` means the feed sent
 * UTC after all, and the same digits are taken as UTC instead.
 */
export function parseCboeTimestamp(text: unknown, now = Date.now()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z)?$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const naive = Date.UTC(y, mo - 1, d, h, mi, s);
  if (!Number.isFinite(naive)) return null;
  if (m[7]) return naive;
  // Two passes settle the offset across a DST change.
  let newYork = naive - newYorkOffsetMinutes(naive) * 60000;
  newYork = naive - newYorkOffsetMinutes(newYork) * 60000;
  return newYork > now + 5 * 60000 ? naive : newYork;
}

/** Epoch ms → "14:35:12" in local time. */
export function formatDataTime(millis: number | null | undefined): string {
  if (!millis || !Number.isFinite(millis)) return '—:—:—';
  return new Date(millis).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
