const fs = require('node:fs');
const path = require('node:path');

const CURRENT_SCHEMA = 4;

const DEFAULTS = Object.freeze({
  schemaVersion: CURRENT_SCHEMA,
  ibkr: {
    enabled: false,
    gatewayPath: '',
    javaPath: '',
    port: 5000,
    mode: 'paper'
  },
  smartFilter: {
    enabled: true,
    maxConcurrency: 3,
    defaultSymbols: ['SPY', 'QQQ', 'IWM', 'AAPL', 'MSFT', 'NVDA']
  },
  windows: {}
});

const merge = (base, extra) => {
  if (!extra || typeof extra !== 'object' || Array.isArray(extra)) return base;
  const result = { ...base };
  for (const [key, value] of Object.entries(extra)) {
    result[key] = value && typeof value === 'object' && !Array.isArray(value)
      ? merge(base[key] || {}, value)
      : value;
  }
  return result;
};

/**
 * TradingView was removed in 3.2 (its option quotes were 15 minutes delayed,
 * no better than the public feed): settings written by older versions lose
 * their `tradingView` section on load.
 */
const LEGACY_KEYS = ['tradingView'];

class SettingsStore {
  constructor(dataDirectory) {
    this.dataDirectory = dataDirectory;
    this.file = path.join(dataDirectory, 'settings.json');
    fs.mkdirSync(dataDirectory, { recursive: true });
    this.data = this.load();
  }

  load() {
    let stored = null;
    try { stored = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch { stored = null; }
    if (!stored || typeof stored !== 'object') return structuredClone(DEFAULTS);
    const merged = merge(DEFAULTS, stored);
    const legacy = LEGACY_KEYS.some(key => key in merged);
    for (const key of LEGACY_KEYS) delete merged[key];
    // Schema 4 enlarged the main window: a size saved before it is dropped once,
    // so the new first-start size applies; later sizes are remembered as before.
    if ((Number(stored.schemaVersion) || 0) < 4 && merged.windows) delete merged.windows.main;
    if (merged.schemaVersion !== CURRENT_SCHEMA || legacy) {
      merged.schemaVersion = CURRENT_SCHEMA;
      this.write(merged);
    }
    return merged;
  }

  get() {
    return structuredClone(this.data);
  }

  update(patch) {
    this.data = merge(this.data, patch);
    this.write(this.data);
    return this.get();
  }

  write(data) {
    const temporary = `${this.file}.tmp`;
    fs.writeFileSync(temporary, JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(temporary, this.file);
  }
}

module.exports = { SettingsStore, DEFAULTS, CURRENT_SCHEMA };
