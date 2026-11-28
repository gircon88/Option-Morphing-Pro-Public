import type { OptionChainData } from '../types';
import { atmStraddle, expectedMove, historicalVol, ivRank, skewMetrics, smileRows, termStructure } from '../domain/volAnalytics';
import { liquidityRows, liquiditySummary } from '../domain/liquidity';
import { daysToExpiration } from '../domain/dates';
import type { ExpiryContext, MarketContext } from '../domain/aiPrompt';
import { fetchDailyCloses } from './history';
import { ivHistory } from './ivHistory';

export interface ContextRequest {
  symbol: string;
  spot: number | null;
  dataTime: string | null;
  source: string;
  rate: number;
  dividend: number;
  pricingIv: number;
  /** IV30 of the quote, %. */
  iv30: number | null;
  /** Every listed expiration, nearest first. */
  expirations: string[];
  /** Expirations of the position (shown in the expiry table). */
  positionExpirations: string[];
  loadChain: (expiration: string) => Promise<OptionChainData | null>;
  /** How many nearest expirations to read for the term structure. */
  termCount?: number;
  now?: Date;
}

const pad = (n: number) => String(n).padStart(2, '0');
const dateText = (d: Date) => `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;

/**
 * Reads the chains the prompt needs (the position's expirations and the nearest few
 * for the term structure, a few at a time) and the daily closes, and turns them into
 * the prompt's market context. A chain that fails to load is just left out.
 */
export async function collectMarketContext(req: ContextRequest, onProgress?: (done: number, total: number) => void): Promise<MarketContext> {
  const now = req.now ?? new Date();
  const spot = req.spot;
  const r = req.rate / 100;
  const q = req.dividend / 100;
  const termExps = req.expirations.slice(0, req.termCount ?? 8);
  const wanted = [...new Set([...req.positionExpirations, ...termExps])];

  const chains: Record<string, OptionChainData | null> = {};
  let done = 0;
  const queue = [...wanted];
  const worker = async () => {
    while (queue.length) {
      const exp = queue.shift()!;
      chains[exp] = await req.loadChain(exp).catch(() => null);
      onProgress?.(++done, wanted.length);
    }
  };
  const closesPromise = req.symbol ? fetchDailyCloses(req.symbol).catch(() => [] as number[]) : Promise.resolve([] as number[]);
  if (spot !== null) await Promise.all([worker(), worker(), worker()]);
  const closes = await closesPromise;

  const expiryOf = (expiration: string): (ExpiryContext & { smileAtm: number | null }) | null => {
    const chain = chains[expiration];
    if (!chain || spot === null) return null;
    const dte = Math.max(0, daysToExpiration(expiration, now));
    const smile = smileRows(chain, spot, dte, r, q);
    const skew = skewMetrics(smile, spot);
    const liq = liquiditySummary(liquidityRows(chain), spot);
    return {
      expiration, dte, smileAtm: skew.atm,
      atmIv: skew.atm, rr25: skew.rr25, bf25: skew.bf25,
      expectedMove: skew.atm ? expectedMove(spot, skew.atm, dte) : null,
      straddle: atmStraddle(smile, spot)?.price ?? null,
      pcOi: liq.pcOi, maxPain: liq.maxPain, callWall: liq.callWall, putWall: liq.putWall, atmSpreadPct: liq.atmSpreadPct,
    };
  };

  const byExp = new Map(wanted.map(exp => [exp, expiryOf(exp)]));
  const expiries = req.positionExpirations
    .map(exp => byExp.get(exp))
    .filter((e): e is NonNullable<typeof e> => !!e)
    .sort((a, b) => a.dte - b.dte)
    .map(({ smileAtm: _skip, ...rest }) => rest);
  const termPoints = termExps
    .map(exp => byExp.get(exp))
    .filter((e): e is NonNullable<typeof e> => !!e && e.atmIv !== null && e.atmIv > 0)
    .map(e => ({ expiration: e.expiration, dte: e.dte, atmIv: e.atmIv as number }));
  const term = termPoints.length >= 2 ? termStructure(termPoints) : null;

  const history = req.symbol ? ivHistory(req.symbol) : [];
  const rank = req.iv30 ? ivRank(history.map(h => h.iv), req.iv30) : null;

  return {
    symbol: req.symbol,
    spot,
    dataTime: req.dataTime,
    source: req.source,
    today: dateText(now),
    rate: req.rate,
    dividend: req.dividend,
    pricingIv: req.pricingIv,
    iv30: req.iv30,
    hv20: historicalVol(closes, 20),
    hv60: historicalVol(closes, 60),
    ivRank: rank?.rank ?? null,
    ivPercentile: rank?.percentile ?? null,
    ivHistoryDays: history.length,
    expiries,
    term,
  };
}
