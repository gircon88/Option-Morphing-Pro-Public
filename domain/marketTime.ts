/**
 * The time market data refers to — not when this app fetched it.
 *
 * CBOE's delayed-quotes JSON carries `timestamp: "2026-12-09 17:17:15"` in UTC
 * (its quotes are delayed about 15 minutes); Yahoo reports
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
 * "2026-12-09 17:17:15" → epoch ms, or null. The digits are UTC: they match the
 * file's own Last-Modified header in GMT (CBOE's pages label their times ET, the
 * JSON does not). Reading them as New York time made a file that had stopped
 * updating look hours fresher than it was. `now` is kept for callers; unused.
 */
export function parseCboeTimestamp(text: unknown, _now = Date.now()): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(?:\.\d+)?(Z)?$/.exec(String(text ?? '').trim());
  if (!m) return null;
  const [y, mo, d, h, mi, s] = m.slice(1, 7).map(Number);
  const utc = Date.UTC(y, mo - 1, d, h, mi, s);
  return Number.isFinite(utc) ? utc : null;
}

/** Epoch ms → "14:35:12" in local time. */
export function formatDataTime(millis: number | null | undefined): string {
  if (!millis || !Number.isFinite(millis)) return '—:—:—';
  return new Date(millis).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}
