import { IBKRPosition, OptionChainData, RealOptionContract, IBKRCredentials, MarketDataProvider, MarketQuote } from '../types';
import { L } from '../i18n';
import { newYorkDate } from '../domain/occRoots';


export interface IbkrGatewayCheck {
  folder: boolean;
  gatewayPath: string;
  java: boolean;
  javaVersion: string;
  javaPath: string;
  port: number;
  ready: boolean;
  running: boolean;
  downloadUrl: string;
}

const PROXY_BASE = '/v1/api';
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
const INDICES = new Set(['SPX', 'NDX', 'RUT', 'VIX', 'DJI', 'XSP', 'OEX']);
/** The gateway allows 10 requests a second; one every 110 ms stays under it. */
const PACE_MS = 110;
/** Strikes around the spot loaded for a board (their contracts are looked up once per month). */
const BOARD_STRIKES = 40;

type Fetcher = (url: string, init?: RequestInit) => Promise<Response>;
interface Reply { ok: boolean; status: number; data?: any; error?: string }
interface Contract { conid: number; right: 'C' | 'P'; strike: number; maturity: string }

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** IBKR prices come as strings, sometimes marked: "C243.10" is the close, "H" a halted price. */
export const ibkrNumber = (value: unknown): number => {
  if (value === undefined || value === null) return NaN;
  return parseFloat(String(value).replace(/^[A-Za-z]+/, '').replace(/,/g, '').replace('%', ''));
};

/** "DEC26" for an expiration day "20261218". */
export const ibkrMonth = (yyyymmdd: string) => `${MONTHS[Number(yyyymmdd.slice(4, 6)) - 1]}${yyyymmdd.slice(2, 4)}`;

/** "20261218" for a board's expiration: noon-UTC seconds or "18 DEC 26". */
export const ibkrMaturity = (expiration: string | number): string => {
  if (typeof expiration === 'number') {
    const d = new Date(expiration * 1000);
    return `${d.getUTCFullYear()}${String(d.getUTCMonth() + 1).padStart(2, '0')}${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  const [day, month, year] = expiration.trim().toUpperCase().split(/\s+/);
  return `20${year}${String(MONTHS.indexOf(month) + 1).padStart(2, '0')}${day.padStart(2, '0')}`;
};

const formatExp = (yyyymmdd: string) => `${Number(yyyymmdd.slice(6, 8))} ${MONTHS[Number(yyyymmdd.slice(4, 6)) - 1]} ${yyyymmdd.slice(2, 4)}`;
const noonUtc = (yyyymmdd: string) => Math.floor(Date.UTC(Number(yyyymmdd.slice(0, 4)), Number(yyyymmdd.slice(4, 6)) - 1, Number(yyyymmdd.slice(6, 8)), 12) / 1000);

/** What field 6509 says about the data: real-time, delayed, frozen or not subscribed. */
const availability = (code: unknown) => {
  const c = String(code ?? '').charAt(0);
  if (c === 'D' || c === 'Y') return L('delayed', 'задержка');
  if (c === 'Z') return L('frozen', 'заморожены');
  if (c === 'N') return L('not subscribed', 'нет подписки');
  return '';
};

/**
 * IBKR through the Client Portal Gateway, following IBKR's documented order:
 * /iserver/accounts once, /iserver/secdef/search for the underlying (its option
 * months), /secdef/strikes per month, /secdef/info per strike and right (all the
 * month's maturities at once), then /iserver/marketdata/snapshot — whose first
 * request for a contract only subscribes it and returns no prices.
 */
export class IBKRService implements MarketDataProvider {
  public id = 'ibkr';
  public name = 'Interactive Brokers';
  public isRealtime = true;
  public isConnected: boolean = false;
  /** Why the last request for data gave nothing; shown when the public feed stands in. */
  public lastError = '';

  private accountsReady = false;
  private nextSlot = 0;
  private underlyings = new Map<string, { conid: number; months: string[]; at: number }>();
  private strikeLists = new Map<string, number[]>();
  private contractLists = new Map<string, Contract[]>();
  private expirationLists = new Map<string, { value: { formatted: string[]; timestamps: number[] }; at: number }>();
  private spots = new Map<string, number>();

  constructor(private fetcher: Fetcher = (url, init) => fetch(url, init)) {}

  private async fetch(endpoint: string, options: RequestInit = {}): Promise<Reply> {
    const wait = Math.max(0, this.nextSlot - Date.now());
    this.nextSlot = Math.max(Date.now(), this.nextSlot) + PACE_MS;
    if (wait) await sleep(wait);
    try {
      const response = await this.fetcher(`${PROXY_BASE}${endpoint}`, options);
      const text = await response.text();
      if (response.status === 401) { this.isConnected = false; this.accountsReady = false; }
      if (response.status === 429) this.lastError = L('IBKR request limit (429)', 'лимит запросов IBKR (429)');
      if (!response.ok) console.warn(`[IBKR] ${response.status} ${endpoint}`, text.slice(0, 200));
      try { return { ok: response.ok, status: response.status, data: JSON.parse(text) }; }
      catch { return { ok: false, status: response.status, error: text }; }
    } catch (e: any) {
      return { ok: false, status: 0, error: e?.message || String(e) };
    }
  }

  /** IBKR asks for /iserver/accounts before market data, once per session. */
  private async ensureAccounts() {
    if (this.accountsReady) return;
    const res = await this.fetch('/iserver/accounts');
    this.accountsReady = res.ok;
  }

  /** The underlying's conid and option months ("DEC26", "JAN27", …), kept for 6 hours. */
  private async resolve(symbol: string) {
    const up = symbol.trim().toUpperCase();
    const hit = this.underlyings.get(up);
    if (hit && Date.now() - hit.at < 6 * 3600_000) return hit;
    await this.ensureAccounts();
    const secType = INDICES.has(up) ? 'IND' : 'STK';
    let res = await this.fetch(`/iserver/secdef/search?symbol=${encodeURIComponent(up)}&secType=${secType}`);
    if (!res.ok || !Array.isArray(res.data)) {
      res = await this.fetch('/iserver/secdef/search', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ symbol: up, secType, name: false }) });
    }
    const list: any[] = Array.isArray(res.data) ? res.data : [];
    const item = list.find(x => String(x.symbol).toUpperCase() === up && (x.sections || []).some((s: any) => s.secType === 'OPT')) || list[0];
    if (!item?.conid) {
      this.lastError = L(`${up} not found at IBKR`, `${up} не найден в IBKR`);
      return null;
    }
    const opt = (item.sections || []).find((s: any) => s.secType === 'OPT');
    const months = String(opt?.months || '').split(';').map((m: string) => m.trim().toUpperCase()).filter(Boolean);
    const value = { conid: Number(item.conid), months, at: Date.now() };
    this.underlyings.set(up, value);
    return value;
  }

  /**
   * Snapshot fields of contracts. A contract's first request only subscribes it, so
   * contracts without prices are asked again (up to three times, 0.7 s apart).
   */
  private async snapshot(conids: number[], fields: string[], priceFields: string[]): Promise<Map<number, any>> {
    await this.ensureAccounts();
    const out = new Map<number, any>();
    for (let attempt = 0; attempt < 4; attempt++) {
      const missing = conids.filter(id => !priceFields.some(f => out.get(id)?.[f] !== undefined));
      if (!missing.length) break;
      if (attempt) await sleep(700);
      for (let i = 0; i < missing.length; i += 100) {
        const chunk = missing.slice(i, i + 100);
        const res = await this.fetch(`/iserver/marketdata/snapshot?conids=${chunk.join(',')}&fields=${fields.join(',')}`);
        for (const row of Array.isArray(res.data) ? res.data : []) {
          const id = Number(row.conid ?? row.conidEx);
          if (Number.isFinite(id)) out.set(id, { ...out.get(id), ...row });
        }
      }
    }
    return out;
  }

  async getUnderlying(symbol: string): Promise<MarketQuote | null> {
    if (!this.isConnected) { this.lastError = L('session not connected', 'сессия не подключена'); return null; }
    const up = symbol.trim().toUpperCase();
    const und = await this.resolve(up);
    if (!und) return null;
    const row = (await this.snapshot([und.conid], ['31', '84', '86', '7283', '6509'], ['31', '84', '86'])).get(und.conid);
    const last = ibkrNumber(row?.['31']);
    const bid = ibkrNumber(row?.['84']);
    const ask = ibkrNumber(row?.['86']);
    const spot = last > 0 ? last : (bid > 0 && ask > 0 ? (bid + ask) / 2 : NaN);
    if (!(spot > 0)) {
      this.lastError = row?.['6509']?.startsWith?.('N') ? L(`no market data subscription for ${up}`, `нет подписки на данные по ${up}`) : L(`no quote for ${up}`, `нет котировки ${up}`);
      return null;
    }
    this.spots.set(up, spot);
    const iv = ibkrNumber(row?.['7283']);
    const note = availability(row?.['6509']);
    return {
      symbol: up,
      spot,
      iv: Number.isFinite(iv) && iv > 0 ? (iv < 5 ? iv * 100 : iv) : undefined,
      timestamp: Number(row?._updated) > 0 ? Number(row._updated) / 1000 : Date.now() / 1000,
      source: note ? `IBKR · ${note}` : 'IBKR'
    };
  }

  private async strikes(conid: number, month: string): Promise<number[]> {
    const key = `${conid}:${month}`;
    const hit = this.strikeLists.get(key);
    if (hit) return hit;
    const res = await this.fetch(`/iserver/secdef/strikes?conid=${conid}&sectype=OPT&month=${month}&exchange=SMART`);
    const list = [...new Set<number>([...(res.data?.call || []), ...(res.data?.put || [])].map(Number).filter(Number.isFinite))].sort((a, b) => a - b);
    if (list.length) this.strikeLists.set(key, list);
    return list;
  }

  /** The contracts of one strike and right for every maturity of the month. */
  private async contracts(conid: number, month: string, strike: number, right: 'C' | 'P'): Promise<Contract[]> {
    const key = `${conid}:${month}:${strike}:${right}`;
    const hit = this.contractLists.get(key);
    if (hit) return hit;
    const res = await this.fetch(`/iserver/secdef/info?conid=${conid}&sectype=OPT&month=${month}&strike=${strike}&right=${right}&exchange=SMART`);
    const rows: any[] = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
    const list = rows.filter(r => r?.conid && r?.maturityDate).map(r => ({ conid: Number(r.conid), right, strike: Number(r.strike ?? strike), maturity: String(r.maturityDate) }));
    if (res.ok) this.contractLists.set(key, list);
    return list;
  }

  private nearest(strikes: number[], spot: number | undefined, count: number) {
    if (!spot) return strikes.slice(Math.max(0, Math.floor(strikes.length / 2 - count / 2)), Math.floor(strikes.length / 2 + count / 2));
    return [...strikes].sort((a, b) => Math.abs(a - spot) - Math.abs(b - spot)).slice(0, count).sort((a, b) => a - b);
  }

  async getExpirations(symbol: string): Promise<{ formatted: string[], timestamps: number[] } | null> {
    if (!this.isConnected) { this.lastError = L('session not connected', 'сессия не подключена'); return null; }
    const up = symbol.trim().toUpperCase();
    const cached = this.expirationLists.get(up);
    if (cached && Date.now() - cached.at < 30 * 60_000) return cached.value;
    const und = await this.resolve(up);
    if (!und) return null;
    if (!und.months.length) { this.lastError = L(`no options for ${up} at IBKR`, `нет опционов ${up} в IBKR`); return null; }
    // A month lists all its maturities (weeklies too) under any strike: the one nearest the spot.
    const days = new Set<string>();
    for (const month of und.months) {
      const strikes = await this.strikes(und.conid, month);
      const [strike] = this.nearest(strikes, this.spots.get(up), 1);
      if (strike === undefined) continue;
      for (const c of await this.contracts(und.conid, month, strike, 'C')) days.add(c.maturity);
    }
    const today = newYorkDate().replace(/-/g, '');
    const list = [...days].filter(d => /^\d{8}$/.test(d) && d >= today).sort();
    if (!list.length) { this.lastError = L(`no expirations for ${up} from IBKR`, `IBKR не вернул экспирации ${up}`); return null; }
    const value = { formatted: list.map(formatExp), timestamps: list.map(noonUtc) };
    this.expirationLists.set(up, { value, at: Date.now() });
    return value;
  }

  async getOptionChain(symbol: string, expiration: string | number, spotPrice?: number): Promise<OptionChainData | null> {
    if (!this.isConnected) { this.lastError = L('session not connected', 'сессия не подключена'); return null; }
    const up = symbol.trim().toUpperCase();
    const maturity = ibkrMaturity(expiration);
    const month = ibkrMonth(maturity);
    const und = await this.resolve(up);
    if (!und) return null;
    const strikes = this.nearest(await this.strikes(und.conid, month), spotPrice || this.spots.get(up), BOARD_STRIKES);
    if (!strikes.length) { this.lastError = L(`no strikes for ${month}`, `нет страйков за ${month}`); return null; }
    const board: Contract[] = [];
    for (const strike of strikes) {
      for (const right of ['C', 'P'] as const) {
        board.push(...(await this.contracts(und.conid, month, strike, right)).filter(c => c.maturity === maturity));
      }
    }
    if (!board.length) { this.lastError = L(`no contracts for ${formatExp(maturity)}`, `нет контрактов на ${formatExp(maturity)}`); return null; }
    const rows = await this.snapshot(board.map(c => c.conid), ['31', '84', '86', '87', '7633', '7638', '6509'], ['84', '86', '31']);
    let latest = 0;
    let note = '';
    const toContract = (c: Contract): RealOptionContract => {
      const r = rows.get(c.conid) || {};
      if (Number(r._updated) > latest) latest = Number(r._updated);
      note ||= availability(r['6509']);
      const iv = ibkrNumber(r['7633']);
      const spot = spotPrice || this.spots.get(up);
      return {
        strike: c.strike,
        bid: ibkrNumber(r['84']) > 0 ? ibkrNumber(r['84']) : 0,
        ask: ibkrNumber(r['86']) > 0 ? ibkrNumber(r['86']) : 0,
        last: ibkrNumber(r['31']) > 0 ? ibkrNumber(r['31']) : 0,
        vol: ibkrNumber(r['87']) > 0 ? ibkrNumber(r['87']) : 0,
        iv: Number.isFinite(iv) && iv > 0 ? (iv < 5 ? iv * 100 : iv) : 0,
        openInterest: ibkrNumber(r['7638']) > 0 ? ibkrNumber(r['7638']) : 0,
        inTheMoney: spot ? (c.right === 'C' ? spot > c.strike : spot < c.strike) : false
      };
    };
    const calls = board.filter(c => c.right === 'C').map(toContract).sort((a, b) => a.strike - b.strike);
    const puts = board.filter(c => c.right === 'P').map(toContract).sort((a, b) => a.strike - b.strike);
    if (![...calls, ...puts].some(o => o.bid > 0 || o.ask > 0 || o.last > 0)) {
      this.lastError = note === L('not subscribed', 'нет подписки')
        ? L('no option market data subscription (OPRA)', 'нет подписки на данные опционов (OPRA)')
        : L('IBKR returned no option quotes', 'IBKR не вернул котировки опционов');
      return null;
    }
    return {
      expiration: formatExp(maturity),
      timestamp: noonUtc(maturity),
      calls,
      puts,
      source: note ? `IBKR · ${note}` : 'IBKR',
      dataTime: latest || Date.now()
    };
  }

  // --- Session Management ---
  /** Whether the gateway can start: its folder, Java, the port it listens on. */
  async checkGateway(): Promise<IbkrGatewayCheck | null> {
    try {
      const res = await fetch('/ibkr/session/check');
      return res.ok ? await res.json() : null;
    } catch { return null; }
  }

  /** Starts the gateway and opens its sign-in page; the reason when it cannot. */
  async startSession(creds?: IBKRCredentials): Promise<{ ok: boolean; error?: string }> {
    try {
      const res = await fetch('/ibkr/session/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(creds || {})
      });
      const data = await res.json().catch(() => ({}));
      return res.ok ? { ok: true } : { ok: false, error: data?.error || `HTTP ${res.status}` };
    } catch (e: any) {
      return { ok: false, error: e?.message || String(e) };
    }
  }

  async stopSession(): Promise<boolean> {
      console.log("[IBKR] Stopping session...");
      await fetch('/ibkr/session/stop', { method: 'POST' });
      this.isConnected = false;
      this.accountsReady = false;
      return true;
  }

  async getSessionStatus(): Promise<{ state: string, error?: string }> {
      try {
          const res = await fetch('/ibkr/session/status');
          const data = await res.json();
          this.isConnected = (data.state === 'connected');
          if (!this.isConnected) this.accountsReady = false;
          return data;
      } catch(e) { return { state: 'error' }; }
  }

  // --- IBKR Portfolio Methods ---
  async getAccounts(): Promise<string[]> {
      const res = await this.fetch('/portfolio/accounts');
      return res.ok && Array.isArray(res.data) ? res.data.map((a: any) => a.id || a.accountId) : [];
  }

  async getPositions(accountId: string): Promise<IBKRPosition[]> {
      const res = await this.fetch(`/portfolio/${accountId}/positions/0`);
      return res.ok && Array.isArray(res.data) ? res.data.map((p: any) => ({
        conid: p.conid, contractDesc: p.contractDesc, position: p.position, mktPrice: p.mktPrice, 
        mktValue: p.mktValue, avgCost: p.avgCost, unrealizedPnl: p.unrealizedPnl, 
        realizedPnl: p.realizedPnl, currency: p.currency, secType: p.secType || p.assetClass,
        symbol: p.ticker || p.contractDesc?.split(' ')[0]
      })) : [];
  }
}

export const ibkr = new IBKRService();
