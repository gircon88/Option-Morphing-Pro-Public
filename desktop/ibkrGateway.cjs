const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { spawn, spawnSync } = require('node:child_process');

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

/**
 * The java the gateway will run with: the configured one (a java.exe, its bin
 * folder or a JDK/JRE folder), else JAVA_HOME, else the PATH. Null when none works.
 */
function findJava(configured, env = process.env, run = spawnSync) {
  const candidates = [];
  if (configured) {
    candidates.push(configured, path.join(configured, javaExe), path.join(configured, 'bin', javaExe));
  } else {
    if (env.JAVA_HOME) candidates.push(path.join(env.JAVA_HOME, 'bin', javaExe));
    candidates.push('java');
  }
  for (const candidate of candidates) {
    if (candidate !== 'java' && !(fs.existsSync(candidate) && fs.statSync(candidate).isFile())) continue;
    const probe = run(candidate, ['-version'], { encoding: 'utf8', timeout: 10000, windowsHide: true });
    if (probe.status === 0) {
      const version = /version "([^"]+)"/.exec(`${probe.stderr || ''}${probe.stdout || ''}`)?.[1] || '';
      return { command: candidate, version, explicit: candidate !== 'java' };
    }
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

  /** What is still missing before the gateway can start. */
  check() {
    const config = this.config();
    const files = gatewayFiles(config.gatewayPath);
    const folder = !!files && fs.existsSync(files.run) && fs.existsSync(files.conf);
    // `java -version` takes a moment: its answer is kept for a minute per configured path.
    if (!this.javaCache || this.javaCache.path !== config.javaPath || Date.now() - this.javaCache.at > 60000) {
      this.javaCache = { path: config.javaPath, at: Date.now(), java: this.findJava(config.javaPath) };
    }
    const java = this.javaCache.java;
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
    const check = this.check();
    if (!check.folder) throw new Error('Client Portal Gateway folder is not set or has no bin/run.bat and root/conf.yaml');
    if (!check.java) throw new Error('Java was not found: install Java or set its path in Settings');
    if (await this.probe()) {
      this.state = 'authentication-required';
      this.error = null;
      return { ...this.status(), authUrl: this.authUrl() };
    }
    if (!this.process) this.launch();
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

  launch() {
    const config = this.config();
    const files = gatewayFiles(config.gatewayPath);
    const java = this.findJava(config.javaPath);
    const env = { ...process.env };
    // run.bat calls plain `java`: a configured Java goes first on its PATH.
    if (java?.explicit) {
      const bin = path.dirname(java.command);
      env.PATH = `${bin}${path.delimiter}${env.PATH || env.Path || ''}`;
      if (isWindows) env.Path = env.PATH;
      env.JAVA_HOME = path.dirname(bin);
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

  requestStatus() {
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
