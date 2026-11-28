import type { OptionLeg } from '../../types';
import { describeLegs, type JournalTrade } from '../../domain/journal';

/**
 * The trade journal in localStorage, shared by the main window (which records
 * portfolios into it) and the Journal tab or window (which reads and edits it).
 */
export const JOURNAL_KEY = 'om_journal_v2';
export const JOURNAL_EVENT = 'om:journal-updated';

export function loadTrades(): JournalTrade[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(JOURNAL_KEY) || '[]');
    if (!Array.isArray(parsed)) return [];
    // Early records put the legs' description into the notes; that is shown in the header now.
    return parsed.map((t: JournalTrade) => (t.notes && t.notes === describeLegs(t.legs ?? []) ? { ...t, notes: '' } : t));
  } catch {
    return [];
  }
}

export function saveTrades(trades: JournalTrade[]) {
  localStorage.setItem(JOURNAL_KEY, JSON.stringify(trades));
  window.dispatchEvent(new CustomEvent(JOURNAL_EVENT));
}

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : Math.random().toString(36).slice(2));

/** Records the legs of one portfolio as an open trade; returns it. */
export function recordPortfolioTrade(symbol: string, portfolio: number, legs: OptionLeg[], spot: number | null): JournalTrade {
  const journalLegs = legs.map(l => ({ type: l.type, side: l.side, quantity: l.quantity, strike: l.strike, expiration: l.expiration, entry: l.price }));
  const trade: JournalTrade = {
    id: newId(),
    symbol: symbol.toUpperCase(),
    portfolio,
    name: `${symbol.toUpperCase()} P${portfolio}`,
    openedAt: new Date().toISOString(),
    status: 'open',
    legs: journalLegs,
    commission: 0,
    notes: '',
    spotAtOpen: spot ?? undefined,
  };
  saveTrades([trade, ...loadTrades()]);
  return trade;
}
