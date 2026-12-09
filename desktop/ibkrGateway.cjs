const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { spawn, spawnSync, execFile } = require('node:child_process');

/** Official download page of the Client Portal Gateway (step 3, "Download"). */
const GATEWAY_DOWNLOAD_URL = 'https://www.interactivebrokers.com/docs/web-api/api/web-api/quick-start';
/** The Java gateway takes 10–30 s to listen; give it this long before giving up. */
const START_TIMEOUT_MS = 90 * 1000;

const isWindows = process.platform === 'win32';
const javaExe = isWindows ? 'java.exe' : 'java';

/** run.bat / run.sh and conf.yaml of an extracted clientportal.gw folder. */
function gatewayFiles(root) {
  if (!root) return null;
  return {
    run: path.join(root, 'bin', isWindows ? 'run.bat' : 'run.sh'),
    conf: path.join(root, 'root', 'conf.yaml')
  };
}

/** listenPort / listenSsl from conf.yaml: the gateway listens where its own file says. */
function readGatewayConf(text) {
  const port = Number(/^\s*listenPort\s*:\s*(\d+)/m.exec(text)?.[1]);
  const ssl = /^\s*listenSsl\s*:\s*(true|false)/m.exec(text)?.[1];
  return { port: Number.isInteger(port) && port > 0 ? port : null, ssl: ssl === undefined ? true : ssl === 'true' };
}

/** Folders where Java installers put java(.exe) on Windows. */
function windowsJavaDirs(env = process.env) {
  const dirs = [];
  const roots = [env.ProgramFiles || 'C:\\Program Files', env['ProgramFiles(x86)'] || 'C:\\Program Files (x86)', env.ProgramData || 'C:\\ProgramData'];
  for (const root of roots) {
    for (const link of ['javapath', 'java8path']) dirs.push(path.join(root, 'Common Files', 'Oracle', 'Java', link), path.join(root, 'Oracle', 'Java', link));
    for (const vendor of ['Java', 'Eclipse Adoptium', 'Microsoft', 'Zulu', 'Amazon Corretto', 'BellSoft', 'Semeru']) {
      const base = path.join(root, vendor);
      try {
        for (const name of fs.readdirSync(base)) dirs.push(path.join(base, name, 'bin'));
      } catch {}
    }
  }
  return dirs;
}

/**
 * PATH as Windows has it now (machine + user, from the registry): an app started
 * before Java was installed still has the old PATH in its own environment.
 */
function registryPathDirs(run = spawnSync) {
  const dirs = [];
  for (const key of ['HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment', 'HKCU\\Environment']) {
    try {
      const out = run('reg', ['query', key, '/v', 'Path'], { encoding: 'utf8', timeout: 5000, windowsHide: true });
      const value = /Path\s+REG_(?:EXPAND_)?SZ\s+(.*)/i.exec(out.stdout || '')?.[1] || '';
      for (const part of value.split(';')) {
        const dir = part.trim().replace(/%([^%]+)%/g, (_, name) => process.env[name] || `%${name}%`);
        if (dir) dirs.push(dir);
      }
    } catch {}
  }
  return dirs;
}

/** `java -version` of one candidate: its version, or null when it does not run. */
function probeJava(command) {
  return new Promise(resolve => {
    try {
      execFile(command, ['-version'], { timeout: 30000, windowsHide: true }, (error, stdout, stderr) => {
        if (error) return resolve(null);
        resolve(/version "([^"]+)"/.exec(`${stderr || ''}${stdout || ''}`)?.[1] || '?');
      });
    } catch {
      resolve(null);
    }
  });
}

const isFile = candidate => { try { return fs.statSync(candidate).isFile(); } catch { return false; } };

/**
 * The java the gateway will run with: the configured one (java.exe, its bin
 * folder or a JDK/JRE folder); else JAVA_HOME, the PATH, the PATH Windows has now
 * and the usual install folders. Null when none runs.
 */
async function findJava(configured, env = process.env, probe = probeJava) {
  const fromDir = dir => [path.join(dir, javaExe), path.join(dir, 'bin', javaExe)];
  let candidates;
  if (configured) {
    candidates = [configured, ...fromDir(configured)];
  } else {
    candidates = [];
    if (env.JAVA_HOME) candidates.push(path.join(env.JAVA_HOME, 'bin', javaExe));
    const pathDirs = String(env.PATH || env.Path || '').split(path.delimiter).filter(Boolean);
    const extra = isWindows ? [...registryPathDirs(), ...windowsJavaDirs(env)] : ['/usr/bin', '/usr/local/bin'];
    for (const dir of [...pathDirs, ...extra]) candidates.push(path.join(dir, javaExe));
  }
  const seen = new Set();
  for (const candidate of candidates) {
    const key = candidate.toLowerCase();
    if (seen.has(key) || !isFile(candidate)) continue;
    seen.add(key);
    const version = await probe(candidate);
    if (version) return { command: candidate, version };
  }
  return null;
}

class IbkrGateway {
  constructor(settingsStore, options = {}) {
    this.settingsStore = settingsStore;
    this.process = null;
    this.state = 'stopped';
    this.error = null;
    this.log = [];
    this.findJava = options.findJava || findJava;
    this.spawn = options.spawn || spawn;
  }

  config() { return this.settingsStore.get().ibkr; }

  /** Port and protocol from the gateway's conf.yaml when it can be read, else the settings. */
  endpoint() {
    const files = gatewayFiles(this.config().gatewayPath);
    let conf = { port: null, ssl: true };
    try { if (files) conf = readGatewayConf(fs.readFileSync(files.conf, 'utf8')); } catch {}
    const port = conf.port || Number(this.config().port) || 5000;
    return { port, origin: `${conf.ssl ? 'https' : 'http'}://localhost:${port}` };
  }
  authUrl() { return this.endpoint().origin; }
  apiUrl() { return `${this.authUrl()}/v1/api`; }

  /** The Java to use; a found one is kept for 10 minutes per configured path, a miss is not kept. */
  async java() {
    const configured = this.config().javaPath || '';
    const cached = this.javaCache;
    if (cached && cached.path === configured && Date.now() - cached.at < 10 * 60000) return cached.java;
    let java = null;
    try { java = await this.findJava(configured); } catch { java = null; }
    this.javaCache = java ? { path: configured, at: Date.now(), java } : null;
    return java;
  }

  /** What is still missing before the gateway can start. */
  async check() {
    const config = this.config();
    const files = gatewayFiles(config.gatewayPath);
    const folder = !!files && isFile(files.run) && isFile(files.conf);
    const java = await this.java();
    return {
      folder,
      gatewayPath: config.gatewayPath || '',
      java: !!java,
      javaVersion: java?.version || '',
      javaPath: config.javaPath || '',
      port: this.endpoint().port,
      ready: folder && !!java,
      running: !!this.process,
      downloadUrl: GATEWAY_DOWNLOAD_URL
    };
  }

  /** Does anything answer on the gateway's address (any HTTP status counts)? */
  probe() {
    return new Promise(resolve => {
      const request = https.get(`${this.authUrl()}/`, { rejectUnauthorized: false, timeout: 3000 }, response => {
        response.resume();
        resolve(true);
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve(false));
    });
  }

  remember(chunk) {
    for (const line of String(chunk).split(/\r?\n/)) if (line.trim()) this.log.push(line.trim());
    if (this.log.length > 40) this.log.splice(0, this.log.length - 40);
  }

  /**
   * Starts the gateway (unless something already listens on its port) and waits
   * until it answers, so the sign-in page is opened only once it can load.
   */
  async start() {
    const check = await this.check();
    if (!check.folder) throw new Error('Client Portal Gateway folder is not set or has no bin/run.bat and root/conf.yaml');
    if (!check.java) throw new Error('Java was not found: install Java or set its path in Settings');
    if (await this.probe()) {
      this.state = 'authentication-required';
      this.error = null;
      return { ...this.status(), authUrl: this.authUrl() };
    }
    if (!this.process) this.launch(await this.java());
    const deadline = Date.now() + START_TIMEOUT_MS;
    while (Date.now() < deadline) {
      if (!this.process) {
        const tail = this.log.slice(-5).join(' | ');
        throw new Error(`Gateway stopped while starting${tail ? `: ${tail}` : ''}`);
      }
      if (await this.probe()) {
        this.state = 'authentication-required';
        return { ...this.status(), authUrl: this.authUrl() };
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    this.state = 'error';
    this.error = `Gateway did not answer on port ${this.endpoint().port} within ${START_TIMEOUT_MS / 1000} s`;
    throw new Error(this.error);
  }

  launch(java) {
    const config = this.config();
    const files = gatewayFiles(config.gatewayPath);
    const env = { ...process.env };
    // run.bat calls plain `java`: the Java found goes first on its PATH (the app's
    // own PATH may predate the Java install).
    if (java) {
      const bin = path.dirname(java.command);
      env.PATH = `${bin}${path.delimiter}${env.PATH || env.Path || ''}`;
      if (isWindows) env.Path = env.PATH;
      if (path.basename(bin).toLowerCase() === 'bin') env.JAVA_HOME = path.dirname(bin);
    }
    this.state = 'starting';
    this.error = null;
    this.log = [];
    const child = isWindows
      ? this.spawn(process.env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', 'call', files.run, files.conf], { cwd: config.gatewayPath, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] })
      : this.spawn('sh', [files.run, files.conf], { cwd: config.gatewayPath, env, stdio: ['ignore', 'pipe', 'pipe'] });
    this.process = child;
    child.stdout?.on('data', chunk => this.remember(chunk));
    child.stderr?.on('data', chunk => this.remember(chunk));
    child.once('error', error => { this.remember(error.message); });
    child.once('exit', code => {
      if (this.process === child) this.process = null;
      if (this.state !== 'stopping') {
        this.state = code === 0 ? 'stopped' : 'error';
        if (code !== 0) this.error = `Gateway exited with code ${code}${this.log.length ? `: ${this.log.slice(-3).join(' | ')}` : ''}`;
      }
    });
  }

  /** POST to the gateway's API; resolves with the status code (0 when it does not answer). */
  post(pathname, body = {}) {
    return new Promise(resolve => {
      const payload = JSON.stringify(body);
      const request = https.request(`${this.apiUrl()}${pathname}`, {
        method: 'POST',
        rejectUnauthorized: false,
        timeout: 8000,
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) }
      }, response => { response.resume(); resolve(response.statusCode || 0); });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve(0));
      request.end(payload);
    });
  }

  /**
   * Keeps the session usable: after the browser sign-in the brokerage session may
   * still need /iserver/auth/ssodh/init (tried at most every 30 s), and a session
   * with no requests for a few minutes goes to sleep unless /tickle is called.
   */
  async keepAlive(status) {
    const now = Date.now();
    if (status.authenticated && status.connected) {
      if (!this.lastTickle || now - this.lastTickle > 60000) { this.lastTickle = now; await this.post('/tickle'); }
    } else if (status.connected !== undefined && (!this.lastInit || now - this.lastInit > 30000)) {
      this.lastInit = now;
      await this.post('/iserver/auth/ssodh/init', { publish: true, compete: true });
    }
  }

  async requestStatus() {
    const status = await this.fetchStatus();
    if (status.authenticated !== undefined) void this.keepAlive(status);
    return status;
  }

  fetchStatus() {
    return new Promise(resolve => {
      const request = https.get(`${this.apiUrl()}/iserver/auth/status`, {
        rejectUnauthorized: false,
        timeout: 5000
      }, response => {
        let body = '';
        response.setEncoding('utf8');
        response.on('data', chunk => { body += chunk; });
        response.on('end', () => {
          try {
            const data = JSON.parse(body);
            this.state = data.authenticated && data.connected ? 'connected' : 'authentication-required';
            resolve({ ...this.status(), ...data, authUrl: this.authUrl() });
          } catch {
            resolve({ ...this.status(), authUrl: this.authUrl() });
          }
        });
      });
      request.on('timeout', () => request.destroy());
      request.on('error', () => resolve({ ...this.status(), authUrl: this.authUrl() }));
    });
  }

  async stop() {
    if (!this.process) return this.status();
    this.state = 'stopping';
    const child = this.process;
    this.process = null;
    // cmd.exe runs java as a child: end the whole tree, not just the shell.
    if (isWindows && child.pid) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
    else child.kill();
    this.state = 'stopped';
    return this.status();
  }

  status() {
    return { state: this.config().enabled ? this.state : 'disabled', error: this.error, log: this.log.slice(-10) };
  }
}

module.exports = { IbkrGateway, findJava, readGatewayConf, gatewayFiles, GATEWAY_DOWNLOAD_URL };
