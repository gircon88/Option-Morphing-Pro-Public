import { MarketDataProvider, MarketQuote, OptionChainData, DataSource } from '../types';
import { ibkr } from './ibkrService';
import { publicProvider } from './marketService';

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

  async getUnderlying(symbol: string): Promise<MarketQuote | null> {
    const provider = this.getProvider();
    try {
      const result = await provider.getUnderlying(symbol);
      // Fallback if IBKR returns null (e.g. search failed)
      if (!result && provider.id === 'ibkr') {
        console.warn("[MarketRouter] IBKR returned null, falling back to Public feed.");
        return await publicProvider.getUnderlying(symbol);
      }
      return result;
    } catch (e) {
      // Fallback on exception
      if (provider.id === 'ibkr') return await publicProvider.getUnderlying(symbol);
      return null;
    }
  }

  async getExpirations(symbol: string): Promise<{ formatted: string[], timestamps: number[] } | null> {
    const provider = this.getProvider();
    try {
      const result = await provider.getExpirations(symbol);
      if (!result && provider.id === 'ibkr') {
          return await publicProvider.getExpirations(symbol);
      }
      return result;
    } catch (e) {
      if (provider.id === 'ibkr') return await publicProvider.getExpirations(symbol);
      return null;
    }
  }

  async getOptionChain(symbol: string, expiration: string | number, spot?: number): Promise<OptionChainData | null> {
    const provider = this.getProvider();
    try {
      const result = await provider.getOptionChain(symbol, expiration, spot);
      if (!result && provider.id === 'ibkr') {
          return await publicProvider.getOptionChain(symbol, expiration, spot);
      }
      return result;
    } catch (e) {
      if (provider.id === 'ibkr') return await publicProvider.getOptionChain(symbol, expiration, spot);
      return null;
    }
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
