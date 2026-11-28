const fs = require('node:fs');
const path = require('node:path');
const https = require('node:https');
const { spawn } = require('node:child_process');

class IbkrGateway {
  constructor(settingsStore) {
    this.settingsStore = settingsStore;
    this.process = null;
    this.state = 'stopped';
    this.error = null;
  }

  config() { return this.settingsStore.get().ibkr; }
  authUrl() { return `https://localhost:${Number(this.config().port) || 5000}`; }
  apiUrl() { return `${this.authUrl()}/v1/api`; }

  async start() {
    const config = this.config();
    if (!config.enabled) throw new Error('IBKR integration is disabled');
    const gatewayRoot = config.gatewayPath;
    const runFile = gatewayRoot ? path.join(gatewayRoot, 'bin', 'run.bat') : '';
    const confFile = gatewayRoot ? path.join(gatewayRoot, 'root', 'conf.yaml') : '';
    if (!runFile || !fs.existsSync(runFile) || !fs.existsSync(confFile)) {
      throw new Error('Configure the extracted Client Portal Gateway directory');
    }
    if (this.process) return this.status();
    this.state = 'starting';
    this.error = null;
    const command = process.env.ComSpec || 'cmd.exe';
    this.process = spawn(command, ['/d', '/s', '/c', 'call', runFile, confFile], {
      cwd: gatewayRoot,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    this.process.once('exit', code => {
      this.process = null;
      if (this.state !== 'stopping') {
        this.state = code === 0 ? 'stopped' : 'error';
        if (code !== 0) this.error = `Gateway exited with code ${code}`;
      }
    });
    return { ...this.status(), authUrl: this.authUrl() };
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
    this.process.kill();
    this.process = null;
    this.state = 'stopped';
    return this.status();
  }

  status() {
    return { state: this.config().enabled ? this.state : 'disabled', error: this.error };
  }
}

module.exports = { IbkrGateway };
