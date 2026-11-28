/**
 * Tools asking the main workspace to open something: a ticker, a tab, a
 * strategy of the catalog. In the main window an event; for a tool in its own
 * window a localStorage note the main window hears through `storage`.
 */
export const OPEN_EVENT = 'om:open-in-workspace';
export const OPEN_KEY = 'om_open_in_workspace';

export interface OpenRequest {
  symbol?: string;
  /** Analysis tab to show: 'risk', 'strategies', a tool key. */
  tab?: string;
  /** Strategy number to select in the catalog. */
  strategy?: number;
}

export function openInWorkspace(request: OpenRequest) {
  try {
    if (request.strategy) localStorage.setItem('om_ui_strategies_selected', JSON.stringify(request.strategy));
    if (request.strategy) localStorage.setItem('om_ui_strategies_view', JSON.stringify('catalog'));
    localStorage.setItem(OPEN_KEY, JSON.stringify({ ...request, at: Date.now() }));
  } catch { /* storage off: the event below still works in this window */ }
  window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: request }));
}
