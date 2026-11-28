import { DataSource } from '../types';

export const WORKSPACE_PREFERENCES_KEY = 'om_workspace_preferences_v1';

export interface WorkspacePreferences {
  schemaVersion: 1;
  symbol: string;
  symbolHistory: string[];
  visibleStrikes: number;
  expirationsBySymbol: Record<string, string>;
  dataSource: DataSource;
  pollInterval: number;
  uiScale: number;
  sidebarWidth: number;
  isSidebarOpen: boolean;
  isSlicesExpanded: boolean;
  isChartExpanded: boolean;
  isPortfolioExpanded: boolean;
}

export const DEFAULT_WORKSPACE_PREFERENCES: WorkspacePreferences = {
  schemaVersion: 1,
  symbol: 'QQQ',
  symbolHistory: ['QQQ', 'SPY', 'AAPL', 'NVDA', 'TSLA', 'MSFT', 'IWM'],
  visibleStrikes: 12,
  expirationsBySymbol: {},
  dataSource: DataSource.MANUAL,
  pollInterval: 60,
  uiScale: 1,
  sidebarWidth: 350,
  isSidebarOpen: true,
  isSlicesExpanded: true,
  isChartExpanded: true,
  isPortfolioExpanded: true
};

const finiteInRange = (value: unknown, fallback: number, min: number, max: number) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
};

export function loadWorkspacePreferences(): WorkspacePreferences {
  try {
    const stored = JSON.parse(localStorage.getItem(WORKSPACE_PREFERENCES_KEY) || '{}') as Partial<WorkspacePreferences>;
    const dataSources = new Set(Object.values(DataSource));
    const symbol = typeof stored.symbol === 'string' && stored.symbol.trim() ? stored.symbol.trim().toUpperCase() : 'QQQ';
    return {
      ...DEFAULT_WORKSPACE_PREFERENCES,
      ...stored,
      schemaVersion: 1,
      symbol,
      symbolHistory: Array.isArray(stored.symbolHistory)
        ? Array.from(new Set([symbol, ...stored.symbolHistory.filter((item): item is string => typeof item === 'string').map(item => item.toUpperCase())])).slice(0, 20)
        : DEFAULT_WORKSPACE_PREFERENCES.symbolHistory,
      visibleStrikes: stored.visibleStrikes === -1 ? -1 : Math.round(finiteInRange(stored.visibleStrikes, 12, 1, 250)),
      expirationsBySymbol: stored.expirationsBySymbol && typeof stored.expirationsBySymbol === 'object' ? stored.expirationsBySymbol : {},
      dataSource: dataSources.has(stored.dataSource as DataSource) ? stored.dataSource as DataSource : DataSource.MANUAL,
      pollInterval: Math.round(finiteInRange(stored.pollInterval, 60, 15, 300)),
      uiScale: finiteInRange(stored.uiScale, 1, 0.7, 1.5),
      sidebarWidth: finiteInRange(stored.sidebarWidth, 350, 280, 800),
      isSidebarOpen: stored.isSidebarOpen !== false,
      isSlicesExpanded: stored.isSlicesExpanded !== false,
      isChartExpanded: stored.isChartExpanded !== false,
      isPortfolioExpanded: stored.isPortfolioExpanded !== false
    };
  } catch {
    return { ...DEFAULT_WORKSPACE_PREFERENCES };
  }
}

export function saveWorkspacePreferences(preferences: WorkspacePreferences) {
  localStorage.setItem(WORKSPACE_PREFERENCES_KEY, JSON.stringify(preferences));
}
