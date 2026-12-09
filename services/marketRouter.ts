import { MarketDataProvider, MarketQuote, OptionChainData, DataSource } from '../types';
import { ibkr } from './ibkrService';
import { publicProvider } from './marketService';
import { L } from '../i18n';

export class MarketRouter {
  private activeSource: DataSource = DataSource.MANUAL;

  public setSource(source: DataSource) {
    if (source === this.activeSource) return;
    this.activeSource = source;
  }

  public getProvider(): MarketDataProvider {
    if (this.activeSource === DataSource.IBKR && ibkr.isConnected) {
      return ibkr;
    }
    return publicProvider;
  }

  /**
   * With IBKR chosen, every answer says where it really came from: IBKR's own,
   * or the public feed's marked "CBOE instead of IBKR · IBKR: <why>".
   */
  private async route<T>(ask: (provider: MarketDataProvider) => Promise<T | null>, mark: (value: T, reason: string) => T): Promise<T | null> {
    if (this.activeSource !== DataSource.IBKR) {
      try { return await ask(publicProvider); } catch { return null; }
    }
    let reason = L('session not connected', 'сессия не подключена');
    if (ibkr.isConnected) {
      try {
        const result = await ask(ibkr);
        if (result) return result;
        reason = ibkr.lastError || L('no answer', 'нет ответа');
      } catch (e: any) {
        reason = e?.message || String(e);
      }
      console.warn(`[MarketRouter] IBKR: ${reason} — public feed instead`);
    }
    let result: T | null = null;
    try { result = await ask(publicProvider); } catch { result = null; }
    return result ? mark(result, reason) : null;
  }

  private static instead<T extends { source?: string }>(value: T, reason: string): T {
    const [provider, ...rest] = String(value.source || '').split(' · ');
    return { ...value, source: [`${provider} ${L('instead of IBKR', 'вместо IBKR')}`, `IBKR: ${reason}`, ...rest].join(' · ') };
  }

  async getUnderlying(symbol: string): Promise<MarketQuote | null> {
    return this.route(p => p.getUnderlying(symbol), MarketRouter.instead);
  }

  async getExpirations(symbol: string): Promise<{ formatted: string[], timestamps: number[] } | null> {
    return this.route(p => p.getExpirations(symbol), value => value);
  }

  async getOptionChain(symbol: string, expiration: string | number, spot?: number): Promise<OptionChainData | null> {
    return this.route(p => p.getOptionChain(symbol, expiration, spot), MarketRouter.instead);
  }
}

const marketRouter = new MarketRouter();

/**
 * Router for the analytics tools. In their own windows it is that window's only
 * router anyway; embedded as a tab of the main window it keeps the tools'
 * requests (and their `setSource(MANUAL)`) from touching the workspace's source.
 */
export const toolMarketRouter = new MarketRouter();
export default marketRouter;
