import { L } from '../i18n';

/**
 * Whether a delayed feed can be trusted right now.
 *
 * A file can keep being served while its producer has stopped updating it: CBOE's
 * delayed-quotes JSON once stayed at its pre-market state for the whole session —
 * a 07:33 New York timestamp and quotes on a couple of percent of the contracts —
 * while looking like a normal answer. During the regular session such a file is
 * treated as stale and another provider is asked; outside it, old data is normal.
 */
export interface FeedHealth {
  stale: boolean;
  /** Short reason for the source label, e.g. "data from 13:33". */
  reason?: string;
}

/** Older than this during the session, the data no longer counts as delayed but as stopped. */
export const STALE_AFTER_MS = 30 * 60 * 1000;
/** A session board with quotes on fewer contracts than this share is not a live board. */
export const MIN_QUOTED_SHARE = 0.1;

const newYorkParts = (now: Date) => {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(now);
  const get = (type: string) => parts.find(p => p.type === type)?.value ?? '';
  return { weekday: get('weekday'), minutes: Number(get('hour')) * 60 + Number(get('minute')) };
};

/** US regular session: Monday–Friday 9:30–16:00 New York (exchange holidays are not known here). */
export function usSessionOpen(now = new Date()): boolean {
  const { weekday, minutes } = newYorkParts(now);
  if (weekday === 'Sat' || weekday === 'Sun') return false;
  return minutes >= 9 * 60 + 30 && minutes < 16 * 60;
}

const hhmm = (millis: number) => new Date(millis).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

export function feedHealth(dataTime: number | null, quoted: number, total: number, now = new Date()): FeedHealth {
  if (!usSessionOpen(now)) return { stale: false };
  if (dataTime === null) return { stale: true, reason: L('no data time', 'нет времени данных') };
  if (now.getTime() - dataTime > STALE_AFTER_MS) return { stale: true, reason: L(`data from ${hhmm(dataTime)}`, `данные от ${hhmm(dataTime)}`) };
  if (total >= 100 && quoted / total < MIN_QUOTED_SHARE) return { stale: true, reason: L('almost no quotes', 'почти нет котировок') };
  return { stale: false };
}
