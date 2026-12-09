const { app, BrowserWindow, dialog, ipcMain, Menu, screen, shell } = require('electron');
const express = require('express');
const path = require('node:path');
const fs = require('node:fs');
const { createProxyMiddleware } = require('http-proxy-middleware');
const { SettingsStore } = require('./settingsStore.cjs');
const { IbkrGateway, GATEWAY_DOWNLOAD_URL } = require('./ibkrGateway.cjs');

const TOOL_WINDOWS = Object.freeze({
  smartFilter: { title: 'Smart Filter', width: 1320, height: 860 },
  optionBoard: { title: 'Option Board', width: 1420, height: 900, hidden: true },
  orderLadder: { title: 'Liquidity Ladder', width: 1120, height: 860 },
  calculator: { title: 'Advanced Option Calculator', width: 1100, height: 820 },
  scenario: { title: 'Scenario & Greeks Explorer', width: 1400, height: 900, hidden: true },
  portfolio: { title: 'Portfolio Risk', width: 1400, height: 900, hidden: true },
  volatility: { title: 'Volatility Lab', width: 1400, height: 900 },
  calendar: { title: 'Calendar Volatility', width: 1250, height: 820 },
  journal: { title: 'Strategy Journal', width: 1250, height: 820 },
  inspector: { title: 'Market Data Inspector', width: 1250, height: 820, hidden: true },
  settings: { title: 'Settings', width: 900, height: 780 }
});

let server;
let baseUrl;
let settingsStore;
let ibkr;
const windows = new Map();

function portableRoot() {
  if (!app.isPackaged) return path.resolve(__dirname, '..');
  return process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe'));
}

function configureDataDirectory() {
  const preferred = path.join(portableRoot(), 'data');
  try {
    fs.mkdirSync(preferred, { recursive: true });
    app.setPath('userData', path.join(preferred, 'chromium'));
    return preferred;
  } catch {
    const fallback = path.join(app.getPath('userData'), 'portable-data');
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

/**
 * Window/taskbar icon. The same build/icon.ico is packed into the executable by
 * electron-builder (build.win.icon); reading it through the asar gives the live
 * windows the same amber OM badge as the installer.
 */
function appIcon() {
  const file = path.join(__dirname, '..', 'build', 'icon.ico');
  return fs.existsSync(file) ? file : undefined;
}

/**
 * Yahoo's options/quote endpoints answer 401 "Invalid Crumb" without a session
 * cookie and its matching crumb. Both are fetched here, in the main process,
 * and reused until Yahoo rejects them; the renderer never sees them.
 */
let yahooSession = null;
const YAHOO_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function getYahooSession(force = false) {
  if (!force && yahooSession && Date.now() - yahooSession.at < 30 * 60 * 1000) return yahooSession;
  yahooSession = null;
  const cookies = [];
  for (const url of ['https://fc.yahoo.com/', 'https://finance.yahoo.com/']) {
    try {
      const response = await fetch(url, { headers: { 'User-Agent': YAHOO_UA }, redirect: 'manual', signal: AbortSignal.timeout(10000) });
      const set = typeof response.headers.getSetCookie === 'function' ? response.headers.getSetCookie() : [];
      for (const line of set) cookies.push(line.split(';')[0]);
      if (cookies.length) break;
    } catch {}
  }
  if (!cookies.length) return null;
  const cookie = cookies.join('; ');
  // Either API host hands out the crumb; one of them may be rate-limited or down.
  for (const host of ['query2.finance.yahoo.com', 'query1.finance.yahoo.com']) {
    try {
      const response = await fetch(`https://${host}/v1/test/getcrumb`, {
        headers: { 'User-Agent': YAHOO_UA, Cookie: cookie, Accept: 'text/plain' },
        signal: AbortSignal.timeout(10000)
      });
      const crumb = (await response.text()).trim();
      if (!response.ok || !crumb || crumb.length > 64 || /[<{\s]/.test(crumb)) continue;
      yahooSession = { cookie, crumb, at: Date.now() };
      return yahooSession;
    } catch {
      // try the other host
    }
  }
  return null;
}

async function fetchMarketData(target) {
  const isCboe = target.hostname === 'cdn.cboe.com' || target.hostname === 'cdn-api.cboe.com';
  const isYahoo = target.hostname.endsWith('finance.yahoo.com');
  const request = async session => {
    const url = new URL(target.href);
    if (session) url.searchParams.set('crumb', session.crumb);
    return fetch(url, {
      headers: {
        'User-Agent': YAHOO_UA,
        Accept: 'application/json, text/plain, */*',
        'Accept-Language': 'en-US,en;q=0.9',
        ...(isCboe ? { Referer: 'https://www.cboe.com/', Origin: 'https://www.cboe.com' } : {}),
        ...(isYahoo ? { Referer: 'https://finance.yahoo.com/' } : {}),
        ...(session ? { Cookie: session.cookie } : {})
      },
      signal: AbortSignal.timeout(15000)
    });
  };
  if (!isYahoo) return request(null);
  let response = await request(await getYahooSession());
  if (response.status === 401 || response.status === 403) {
    response = await request(await getYahooSession(true));
  }
  return response;
}

async function startLocalServer() {
  const web = express();
  const cache = new Map();
  const allowedHosts = new Set(['cdn.cboe.com', 'cdn-api.cboe.com', 'query1.finance.yahoo.com', 'query2.finance.yahoo.com']);

  web.disable('x-powered-by');
  web.use(express.json({ limit: '1mb' }));
  web.use((_, response, next) => {
    response.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; object-src 'none'; frame-src 'none'; base-uri 'self'");
    next();
  });

  web.get('/proxy', async (request, response) => {
    try {
      const target = new URL(String(request.query.url || ''));
      if (target.protocol !== 'https:' || !allowedHosts.has(target.hostname)) {
        return response.status(403).json({ error: 'Market data host is not allowed' });
      }
      const cached = cache.get(target.href);
      if (cached && Date.now() - cached.timestamp < 10000) {
        response.setHeader('Content-Type', cached.contentType);
        response.setHeader('X-Cache', 'HIT');
        return response.send(cached.body);
      }
      const upstream = await fetchMarketData(target);
      const body = await upstream.text();
      const contentType = upstream.headers.get('content-type') || 'application/json';
      if (!upstream.ok) {
        console.warn('[market]', upstream.status, target.hostname, target.pathname);
        return response.status(upstream.status).send(body);
      }
      cache.set(target.href, { body, contentType, timestamp: Date.now() });
      response.setHeader('Content-Type', contentType);
      return response.send(body);
    } catch (error) {
      console.warn('[market]', error.message);
      return response.status(502).json({ error: error.message });
    }
  });

  web.get('/ibkr/session/check', async (_, response) => {
    try { response.json(await ibkr.check()); }
    catch (error) { response.status(500).json({ error: error.message }); }
  });
  web.post('/ibkr/session/start', async (_, response) => {
    try {
      // Starting the gateway from the data-source dialog is asking for IBKR: switch it on.
      if (!settingsStore.get().ibkr.enabled) settingsStore.update({ ibkr: { enabled: true } });
      const result = await ibkr.start();
      await shell.openExternal(result.authUrl);
      response.json(result);
    } catch (error) {
      response.status(503).json({ error: error.message, state: 'error' });
    }
  });
  web.post('/ibkr/session/stop', async (_, response) => response.json(await ibkr.stop()));
  web.get('/ibkr/session/status', async (_, response) => response.json(await ibkr.requestStatus()));

  web.use('/v1/api', (request, response, next) => {
    if (!settingsStore.get().ibkr.enabled) return response.status(503).json({ error: 'IBKR integration is disabled' });
    next();
  }, createProxyMiddleware({
    target: 'https://127.0.0.1:5000/v1/api',
    router: () => ibkr.apiUrl(),
    changeOrigin: true,
    secure: false,
    pathRewrite: { '^/v1/api': '' },
    onError: (error, _, response) => response.status(502).json({ error: error.message })
  }));

  const dist = path.resolve(__dirname, '..', 'dist');
  web.use(express.static(dist, { etag: true, maxAge: '1h' }));
  web.get('*', (_, response) => response.sendFile(path.join(dist, 'index.html')));

  await new Promise((resolve, reject) => {
    // The port is fixed: the windows' localStorage (portfolios, journal, tickers,
    // every remembered setting) belongs to the page's origin, port included, so a
    // new port on every start used to begin with an empty storage each time.
    // `npm run dev:desktop` pins its own port so Vite can proxy /proxy, /ibkr and
    // /v1/api here. If the port is taken, the next ones are tried.
    const pinned = !app.isPackaged && Number(process.env.OM_LOCAL_PORT) > 0 ? Number(process.env.OM_LOCAL_PORT) : null;
    const candidates = pinned ? [pinned] : [47831, 47832, 47833, 47834, 47835];
    const tryPort = (index) => {
      const attempt = web.listen(candidates[index], '127.0.0.1', () => {
        server = attempt;
        baseUrl = `http://127.0.0.1:${attempt.address().port}`;
        if (index > 0) console.warn('[server] port', candidates[0], 'was busy, using', attempt.address().port);
        resolve();
      });
      attempt.once('error', (error) => {
        if (error.code === 'EADDRINUSE' && index + 1 < candidates.length) tryPort(index + 1);
        else reject(error);
      });
    };
    tryPort(0);
  });
}

/**
 * IPC is accepted only from the app's own pages: the local server, or — in
 * `npm run dev:desktop` only — the Vite dev server the windows are loaded from.
 */
function trustedOrigins() {
  const origins = [new URL(baseUrl).origin];
  if (!app.isPackaged && process.env.ELECTRON_RENDERER_URL) {
    try { origins.push(new URL(process.env.ELECTRON_RENDERER_URL).origin); } catch {}
  }
  return origins;
}

function validateSender(event) {
  let origin = '';
  try { origin = new URL(event.senderFrame?.url || '').origin; } catch {}
  if (!trustedOrigins().includes(origin)) throw new Error('Untrusted IPC sender');
}

function saveWindowBounds(key, win) {
  if (!win || win.isDestroyed() || win.isMinimized()) return;
  settingsStore.update({ windows: { [key]: win.getBounds() } });
}

/**
 * First-start size of the main window: about a third larger than the old 1500×980,
 * but never larger than the screen's work area (then it simply fills it).
 */
function mainWindowSize() {
  const area = screen.getPrimaryDisplay().workAreaSize;
  return { width: Math.min(2000, area.width), height: Math.min(1320, area.height) };
}

function createWindow(key = 'main', params = {}) {
  if (key !== 'main' && !TOOL_WINDOWS[key]) throw new Error(`Unknown window: ${key}`);
  const existing = windows.get(key);
  if (existing && !existing.isDestroyed()) {
    existing.focus();
    return existing;
  }
  const { hidden: _menuHidden, ...definition } = key === 'main'
    ? { title: 'Option Morphing Pro', ...mainWindowSize() }
    : TOOL_WINDOWS[key];
  const saved = settingsStore.get().windows[key] || {};
  const win = new BrowserWindow({
    ...definition,
    ...saved,
    minWidth: 760,
    minHeight: 560,
    show: false,
    icon: appIcon(),
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      webSecurity: true
    }
  });
  windows.set(key, win);
  const query = new URLSearchParams({ ...params });
  if (key !== 'main') query.set('tool', key);
  const rendererUrl = process.env.ELECTRON_RENDERER_URL || baseUrl;
  win.loadURL(`${rendererUrl}${query.size ? `?${query}` : ''}`);
  win.once('ready-to-show', () => win.show());
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith(rendererUrl)) event.preventDefault();
  });
  win.on('close', () => saveWindowBounds(key, win));
  win.on('closed', () => windows.delete(key));
  return win;
}

function installIpc() {
  ipcMain.handle('window:open', (event, key, params) => {
    validateSender(event);
    createWindow(key, params || {});
    return true;
  });
  ipcMain.handle('settings:get', event => { validateSender(event); return settingsStore.get(); });
  ipcMain.handle('settings:update', (event, patch) => {
    validateSender(event);
    return settingsStore.update(patch);
  });
  ipcMain.handle('dialog:directory', async event => {
    validateSender(event);
    const result = await dialog.showOpenDialog({ properties: ['openDirectory'] });
    return result.canceled ? '' : result.filePaths[0];
  });

  ipcMain.handle('ibkr:open-auth', async event => { validateSender(event); await shell.openExternal(ibkr.authUrl()); return true; });
  ipcMain.handle('ibkr:open-download', async event => { validateSender(event); await shell.openExternal(GATEWAY_DOWNLOAD_URL); return true; });
  // AI ANALYSIS: the prompt is copied by the user; the app only opens one of these chats.
  const AI_CHATS = { chatgpt: 'https://chatgpt.com/', claude: 'https://claude.ai/new', gemini: 'https://gemini.google.com/app' };
  ipcMain.handle('ai:open-chat', async (event, id) => {
    validateSender(event);
    const url = AI_CHATS[id];
    if (!url) return false;
    await shell.openExternal(url);
    return true;
  });
}

function installMenu() {
  // Hidden tools (board, scenarios, portfolio) live in the main window itself.
  const toolItems = Object.entries(TOOL_WINDOWS).filter(([, value]) => !value.hidden).map(([key, value]) => ({
    label: value.title,
    click: () => createWindow(key)
  }));
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    { label: 'Analytics', submenu: toolItems },
    { label: 'View', submenu: [{ role: 'reload' }, { role: 'toggleDevTools' }, { type: 'separator' }, { role: 'resetZoom' }, { role: 'zoomIn' }, { role: 'zoomOut' }] }
  ]));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => createWindow('main').focus());
  app.whenReady().then(async () => {
    app.setAppUserModelId('com.optionmorphing.desktop');
    const dataDirectory = configureDataDirectory();
    settingsStore = new SettingsStore(dataDirectory);
    ibkr = new IbkrGateway(settingsStore);
    installIpc();
    await startLocalServer();
    installMenu();
    createWindow('main');
  });
}

app.on('window-all-closed', () => app.quit());
app.on('before-quit', () => {
  ibkr?.stop();
  server?.close();
});
