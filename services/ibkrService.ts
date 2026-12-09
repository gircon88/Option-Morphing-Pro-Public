import { IBKRPosition, OptionChainData, RealOptionContract, IBKRCredentials, MarketDataProvider, MarketQuote } from '../types';

const PROXY_BASE = '/v1/api';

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

export class IBKRService implements MarketDataProvider {
  public id = 'ibkr';
  public name = 'Interactive Brokers';
  public isRealtime = true;
  public isConnected: boolean = false;
  private currentConId: string = '';

  private async fetch(endpoint: string, options: RequestInit = {}, retries = 1): Promise<any> {
    const url = `${PROXY_BASE}${endpoint}`;
    
    if (process.env.NODE_ENV !== 'production') {
        console.debug(`[IBKR-REQ] ${options.method || 'GET'} ${endpoint}`);
    }

    try {
      const response = await fetch(url, options);
      const text = await response.text();

      if (response.status === 401 || response.status === 503) {
          this.isConnected = false;
          console.warn(`[IBKR-STATUS] Disconnected (${response.status})`);
      }

      // Retry logic for 500 Internal Server Error (common during Gateway cold start)
      if (response.status === 500 && retries > 0) {
          console.warn(`[IBKR-RETRY] 500 Error on ${endpoint}, retrying in 1s...`);
          await new Promise(r => setTimeout(r, 1000));
          return this.fetch(endpoint, options, retries - 1);
      }

      if (!response.ok) {
          console.error(`[IBKR-ERR] ${response.status} ${endpoint}:`, text);
      }

      try { return { ok: response.ok, status: response.status, data: JSON.parse(text) }; } 
      catch (e) { return { ok: false, status: response.status, error: text }; }
    } catch (e: any) { 
        console.error(`[IBKR-NET-ERR] ${endpoint}`, e);
        throw e; 
    }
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
      return true;
  }

  async getSessionStatus(): Promise<{ state: string, error?: string }> {
      try {
          const res = await fetch('/ibkr/session/status');
          const data = await res.json();
          this.isConnected = (data.state === 'connected');
          return data;
      } catch(e) { return { state: 'error' }; }
  }

  // --- Provider Interface Implementation ---

  async getUnderlying(symbol: string): Promise<MarketQuote | null> {
    if (!this.isConnected) return null;
    const upSymbol = symbol.toUpperCase();
    
    // Warmup: Tickle the accounts endpoint to ensure internal sessions are active
    // This often fixes the first 500 error on search.
    await this.fetch('/portfolio/accounts');

    // 1. Search for Contract ID (ConID)
    const search = await this.fetch('/iserver/secdef/search', {
        method: 'POST',
        body: JSON.stringify({ symbol: upSymbol, name: false, secType: 'STK' }),
        headers: { 'Content-Type': 'application/json' }
    });
    
    if (!search.ok || !search.data?.[0]) {
        console.warn(`[IBKR] Could not find ConID for ${upSymbol}`, search.data);
        return null;
    }
    
    this.currentConId = search.data[0].conid;
    console.log(`[IBKR] Resolved ${upSymbol} to ConID: ${this.currentConId}`);

    // 2. Request Market Data Snapshot
    // Fields: 31 (Last), 7281 (Implied Vol), 84 (Bid), 86 (Ask), 7633 (Implied Vol %)
    const snap = await this.fetch(`/iserver/marketdata/snapshot?conids=${this.currentConId}&fields=31,7281,84,86,7633`);
    
    if (!snap.ok || !snap.data?.[0]) {
        console.warn(`[IBKR] No market data for ${this.currentConId}`, snap.data);
        return null;
    }

    const d = snap.data[0];
    const spot = parseFloat(d['31']) || (parseFloat(d['84']) + parseFloat(d['86'])) / 2;
    const ivRaw = parseFloat(d['7633']) || parseFloat(d['7281']);

    return {
      symbol: upSymbol,
      spot: spot || 0,
      iv: isNaN(ivRaw) ? undefined : (ivRaw > 1 ? ivRaw : ivRaw * 100), // Normalize decimal vs percentage
      timestamp: Date.now() / 1000,
      source: 'IBKR'
    };
  }

  async getExpirations(symbol: string): Promise<{ formatted: string[], timestamps: number[] } | null> {
    if (!this.isConnected || !this.currentConId) return null;
    
    const res = await this.fetch(`/iserver/secdef/strikes?conid=${this.currentConId}&sectype=OPT&exchange=SMART`);
    
    if (!res.ok || !res.data?.expiration) {
        console.warn("[IBKR] Failed to get expirations", res);
        return null;
    }

    const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
    const formatted: string[] = [];
    const timestamps: number[] = [];
    
    // IBKR returns YYYYMMDD strings
    res.data.expiration.forEach((expStr: string) => {
        const y = parseInt(expStr.slice(0, 4));
        const m = parseInt(expStr.slice(4, 6)) - 1;
        const d = parseInt(expStr.slice(6, 8));
        formatted.push(`${d} ${months[m]} ${y.toString().slice(-2)}`);
        timestamps.push(Math.floor(Date.UTC(y, m, d, 12, 0, 0) / 1000));
    });
    
    return { formatted, timestamps };
  }

  async getOptionChain(symbol: string, expiration: string | number, spotPrice?: number): Promise<OptionChainData | null> {
    if (!this.isConnected || !this.currentConId) return null;
    
    let expStr = '';
    if (typeof expiration === 'string') expStr = expiration;
    else {
      const d = new Date(expiration * 1000);
      const months = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
      expStr = `${d.getUTCDate()} ${months[d.getUTCMonth()]} ${d.getUTCFullYear().toString().slice(-2)}`;
    }

    // Convert "19 DEC 25" -> monthCode and Maturity for IBKR
    const parts = expStr.split(' ');
    const monthMap: Record<string, string> = { 'JAN':'01', 'FEB':'02', 'MAR':'03', 'APR':'04', 'MAY':'05', 'JUN':'06', 'JUL':'07', 'AUG':'08', 'SEP':'09', 'OCT':'10', 'NOV':'11', 'DEC':'12' };
    const maturity = `20${parts[2]}${monthMap[parts[1]]}${parts[0].padStart(2, '0')}`;
    const monthCode = parts[1] + parts[2];

    // 1. Get SecDef Info (Contracts)
    const info = await this.fetch(`/iserver/secdef/info?conid=${this.currentConId}&sectype=OPT&month=${monthCode}&exchange=SMART`);
    if (!info.ok || !Array.isArray(info.data)) return null;

    // Filter for exact maturity match (handle weeklies vs monthlies in same month)
    const contracts = info.data.filter((c: any) => c.maturity === maturity);
    
    // 2. Batch Request Market Data
    const CHUNK_SIZE = 50; 
    const calls: RealOptionContract[] = [];
    const puts: RealOptionContract[] = [];
    
    for (let i = 0; i < contracts.length; i += CHUNK_SIZE) {
        const chunk = contracts.slice(i, i + CHUNK_SIZE);
        const conids = chunk.map((c: any) => c.conid).join(',');
        
        const snaps = await this.fetch(`/iserver/marketdata/snapshot?conids=${conids}&fields=31,84,86,7281,7633`);
        const snapData = Array.isArray(snaps.data) ? snaps.data : [];

        chunk.forEach((contract: any) => {
            const s = snapData.find((sd: any) => sd.conid === contract.conid);
            const opt: RealOptionContract = {
                strike: parseFloat(contract.strike),
                bid: s ? parseFloat(s['84']) || 0 : 0,
                ask: s ? parseFloat(s['86']) || 0 : 0,
                last: s ? parseFloat(s['31']) || 0 : 0,
                vol: 0, 
                iv: s ? (parseFloat(s['7633']) || parseFloat(s['7281']) || 0) * 100 : 0
            };
            
            if (opt.iv < 5 && opt.iv > 0) opt.iv *= 100;

            if (contract.right === 'C') calls.push(opt);
            else puts.push(opt);
        });
    }

    return { expiration: expStr, timestamp: Date.now() / 1000, calls, puts, source: 'IBKR' };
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
