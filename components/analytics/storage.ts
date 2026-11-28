import { OptionLeg, PricingModel } from '../../types';
import { portfolioKey } from '../../domain/portfolioIdentity';

export interface StoredPortfolio {
  symbol: string;
  legs: OptionLeg[];
  pricingModel: PricingModel;
  priceSlices: number[];
  analysis?: string;
  timestamp?: number;
}

/**
 * A tool's portfolio record, read and written under the SAME key the main workspace
 * uses (`domain/portfolioIdentity`): the committed ticker, spelt the way a ticker is
 * spelt. Two spellings of one key would mean two records for one company — and the
 * workspace's spelling is the one its own saves, exports and imports all use, so a
 * tool that spelt it its own way would read and write a portfolio nobody else can
 * find. The symbol handed in is whatever the window is committed to; a tool window
 * keeps its typing in its own box until Enter, for exactly this reason.
 */
export function loadPortfolio(symbol: string): StoredPortfolio | null {
  try {
    const value = localStorage.getItem(portfolioKey(symbol));
    return value ? JSON.parse(value) : null;
  } catch {
    return null;
  }
}

export function savePortfolio(portfolio: StoredPortfolio) {
  localStorage.setItem(portfolioKey(portfolio.symbol), JSON.stringify({
    ...portfolio,
    timestamp: Date.now()
  }));
  window.dispatchEvent(new CustomEvent('om:portfolio-updated', { detail: portfolio.symbol }));
}

export interface JournalEntry {
  id: string;
  strategy: string;
  symbol: string;
  action: string;
  quantity: number;
  price: number;
  commission: number;
  timestamp: string;
  notes: string;
}

export function loadJournal(): JournalEntry[] {
  try { return JSON.parse(localStorage.getItem('om_strategy_journal') || '[]'); }
  catch { return []; }
}

export function saveJournal(entries: JournalEntry[]) {
  localStorage.setItem('om_strategy_journal', JSON.stringify(entries));
}
