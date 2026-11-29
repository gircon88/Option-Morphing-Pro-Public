import { L } from '../i18n';
import { OptionType } from '../types';

/**
 * Trade journal: a portfolio (P1–P4) of Portfolio Composition recorded as a
 * trade with its legs and entry prices, later closed at exit prices. Pure
 * functions here; storage in components/analytics/journalStore.ts.
 */
export interface JournalLeg {
  type: OptionType;
  side: 'BUY' | 'SELL';
  /** Contracts, or shares for stock. */
  quantity: number;
  strike: number;
  expiration: string;
  /** Entry price per share. */
  entry: number;
  /** Exit price per share, once closed. */
  exit?: number;
}

export interface JournalTrade {
  id: string;
  symbol: string;
  portfolio: number;
  name: string;
  openedAt: string;
  closedAt?: string;
  status: 'open' | 'closed';
  legs: JournalLeg[];
  /** Commissions and fees, total for the trade. */
  commission: number;
  notes: string;
  spotAtOpen?: number;
  spotAtClose?: number;
}

export const multiplier = (leg: Pick<JournalLeg, 'type'>) => (leg.type === OptionType.STOCK ? 1 : 100);
const sign = (leg: Pick<JournalLeg, 'side'>) => (leg.side === 'BUY' ? 1 : -1);

/** Cash paid to open (positive) or received (negative). */
export const openCost = (legs: JournalLeg[]) => legs.reduce((s, l) => s + sign(l) * l.entry * l.quantity * multiplier(l), 0);

/** P/L of the legs at the given prices per leg (exit or current marks), before commission. */
export function legsPnl(legs: JournalLeg[], prices: Array<number | null | undefined>): number | null {
  let total = 0;
  for (let i = 0; i < legs.length; i++) {
    const price = prices[i];
    if (price === null || price === undefined || !Number.isFinite(price)) return null;
    total += sign(legs[i]) * (price - legs[i].entry) * legs[i].quantity * multiplier(legs[i]);
  }
  return total;
}

/** Realized P/L of a closed trade, after commission. */
export function realizedPnl(trade: JournalTrade): number | null {
  if (trade.status !== 'closed') return null;
  const pnl = legsPnl(trade.legs, trade.legs.map(l => l.exit));
  return pnl === null ? null : pnl - (trade.commission || 0);
}

/**
 * Price a leg closes at: a long is sold at the bid, a short bought back at the
 * ask; without that side of the quote the mid, then the last trade.
 */
export function closingPrice(side: 'BUY' | 'SELL', quote: { bid?: number; ask?: number; last?: number } | null | undefined): number | null {
  if (!quote) return null;
  const { bid = 0, ask = 0, last = 0 } = quote;
  const own = side === 'BUY' ? bid : ask;
  if (own > 0) return own;
  if (bid > 0 && ask > 0) return (bid + ask) / 2;
  return last > 0 ? last : null;
}

export interface JournalStats {
  closed: number;
  open: number;
  wins: number;
  losses: number;
  winRate: number | null;
  total: number;
  avgWin: number | null;
  avgLoss: number | null;
  /** Gross profit / gross loss. */
  profitFactor: number | null;
  /** Average days a closed trade was held. */
  avgDays: number | null;
  byName: Array<{ name: string; trades: number; total: number; winRate: number }>;
}

const daysBetween = (a: string, b: string) => Math.max(0, (Date.parse(b) - Date.parse(a)) / 86_400_000);

/** Name a trade is grouped under in the statistics: its own name without the ticker in front. */
export const strategyKey = (trade: JournalTrade) => trade.name.trim() || L('Unnamed', 'Без названия');

export function journalStats(trades: JournalTrade[]): JournalStats {
  const closed = trades.filter(t => t.status === 'closed');
  const results = closed.map(t => ({ trade: t, pnl: realizedPnl(t) ?? 0 }));
  const wins = results.filter(r => r.pnl > 0);
  const losses = results.filter(r => r.pnl < 0);
  const grossWin = wins.reduce((s, r) => s + r.pnl, 0);
  const grossLoss = -losses.reduce((s, r) => s + r.pnl, 0);
  const groups = new Map<string, { trades: number; total: number; wins: number }>();
  for (const r of results) {
    const key = strategyKey(r.trade);
    const g = groups.get(key) ?? { trades: 0, total: 0, wins: 0 };
    g.trades += 1; g.total += r.pnl; if (r.pnl > 0) g.wins += 1;
    groups.set(key, g);
  }
  const held = closed.filter(t => t.closedAt).map(t => daysBetween(t.openedAt, t.closedAt!));
  return {
    closed: closed.length,
    open: trades.length - closed.length,
    wins: wins.length,
    losses: losses.length,
    winRate: closed.length ? (wins.length / closed.length) * 100 : null,
    total: results.reduce((s, r) => s + r.pnl, 0),
    avgWin: wins.length ? grossWin / wins.length : null,
    avgLoss: losses.length ? -grossLoss / losses.length : null,
    profitFactor: grossLoss > 0 ? grossWin / grossLoss : null,
    avgDays: held.length ? held.reduce((s, d) => s + d, 0) / held.length : null,
    byName: [...groups.entries()].map(([name, g]) => ({ name, trades: g.trades, total: g.total, winRate: (g.wins / g.trades) * 100 }))
      .sort((a, b) => b.total - a.total),
  };
}

/** A short description of the legs: "−1 C 500 / +1 C 510 · 18 DEC 26". */
export function describeLegs(legs: JournalLeg[]): string {
  const exps = [...new Set(legs.filter(l => l.type !== OptionType.STOCK).map(l => l.expiration))];
  const parts = legs.map(l => `${l.side === 'BUY' ? '+' : '−'}${l.quantity} ${l.type === OptionType.STOCK ? 'STK' : `${l.type[0]} ${l.strike}`}`);
  return `${parts.join(' / ')}${exps.length ? ` · ${exps.join(', ')}` : ''}`;
}

// ---------------------------------------------------------------- dates and export

const pad = (n: number) => String(n).padStart(2, '0');

/** ISO time → "28.11.2026" (local date). */
export function formatJournalDate(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;
}

/**
 * "28.11.2026" → ISO time on that local date, keeping the time of day of
 * `keepTimeOf` (noon when there is none); null when it is not a real date.
 */
export function parseJournalDate(text: string, keepTimeOf?: string): string | null {
  const m = /^\s*(\d{1,2})\.(\d{1,2})\.(\d{4})\s*$/.exec(text);
  if (!m) return null;
  const [day, month, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const base = keepTimeOf ? new Date(keepTimeOf) : null;
  const d = new Date(year, month - 1, day, base ? base.getHours() : 12, base ? base.getMinutes() : 0, base ? base.getSeconds() : 0);
  if (d.getFullYear() !== year || d.getMonth() !== month - 1 || d.getDate() !== day) return null;
  return d.toISOString();
}

type Cell = string | number | null;
const round2 = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);

/** The journal as tables for a spreadsheet: one row per trade, one row per leg, statistics. */
export function journalTables(trades: JournalTrade[]): { trades: Cell[][]; legs: Cell[][]; stats: Cell[][] } {
  const tradeRows: Cell[][] = [[L('Name', 'Название'), L('Symbol', 'Тикер'), L('Portfolio', 'Портфель'), L('Status', 'Статус'), L('Opened', 'Открыта'), L('Closed', 'Закрыта'), L('Days held', 'Дней в сделке'), L('Legs', 'Ноги'), L('Open cost (debit +)', 'Стоимость открытия (дебет +)'), L('Commission', 'Комиссия'), L('Realized P/L', 'Реализованный P/L'), L('Spot at open', 'Цена при открытии'), L('Notes', 'Заметки')]];
  const legRows: Cell[][] = [[L('Trade', 'Сделка'), L('Symbol', 'Тикер'), L('Portfolio', 'Портфель'), L('Status', 'Статус'), L('Opened', 'Открыта'), L('Side', 'Сторона'), L('Qty', 'Кол-во'), L('Type', 'Тип'), L('Strike', 'Страйк'), L('Expiration', 'Экспирация'), L('Entry', 'Вход'), L('Exit', 'Выход'), L('Leg P/L', 'P/L ноги')]];
  for (const t of trades) {
    const days = t.closedAt ? Math.round(daysBetween(t.openedAt, t.closedAt)) : null;
    tradeRows.push([t.name, t.symbol, `P${t.portfolio}`, t.status === 'open' ? L('open', 'открыта') : L('closed', 'закрыта'), formatJournalDate(t.openedAt), formatJournalDate(t.closedAt), days,
      describeLegs(t.legs), round2(openCost(t.legs)), round2(t.commission || 0), round2(realizedPnl(t)), t.spotAtOpen ?? null, t.notes || '']);
    for (const l of t.legs) {
      legRows.push([t.name, t.symbol, `P${t.portfolio}`, t.status === 'open' ? L('open', 'открыта') : L('closed', 'закрыта'), formatJournalDate(t.openedAt), l.side, l.quantity, l.type,
        l.type === OptionType.STOCK ? null : l.strike, l.type === OptionType.STOCK ? '' : l.expiration, l.entry, l.exit ?? null,
        l.exit !== undefined ? round2(legsPnl([l], [l.exit])) : null]);
    }
  }
  const s = journalStats(trades);
  const stats: Cell[][] = [
    ['Metric', 'Value'],
    ['Open trades', s.open], ['Closed trades', s.closed], ['Wins', s.wins], ['Losses', s.losses],
    ['Win rate %', round2(s.winRate)], ['Realized P/L', round2(s.total)], ['Average win', round2(s.avgWin)], ['Average loss', round2(s.avgLoss)],
    ['Profit factor', round2(s.profitFactor)], ['Average days held', round2(s.avgDays)],
    [], ['Strategy', 'Trades', 'Win rate %', 'Total P/L'],
    ...s.byName.map(r => [r.name, r.trades, round2(r.winRate), round2(r.total)] as Cell[]),
  ];
  return { trades: tradeRows, legs: legRows, stats };
}
