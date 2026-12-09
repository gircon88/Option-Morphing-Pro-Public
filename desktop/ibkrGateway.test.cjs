const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { IbkrGateway, readGatewayConf, findJava } = require('./ibkrGateway.cjs');

const store = ibkr => ({ get: () => ({ ibkr: { enabled: true, gatewayPath: '', javaPath: '', port: 5000, mode: 'paper', ...ibkr } }) });

const fakeGateway = (port = 5000) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cpgw-'));
  fs.mkdirSync(path.join(root, 'bin')); fs.mkdirSync(path.join(root, 'root'));
  fs.writeFileSync(path.join(root, 'bin', process.platform === 'win32' ? 'run.bat' : 'run.sh'), '');
  fs.writeFileSync(path.join(root, 'root', 'conf.yaml'), `ips:\n  allow: []\nlistenPort: ${port}\nlistenSsl: true\n`);
  return root;
};

test('reads the port and protocol from conf.yaml', () => {
  assert.deepEqual(readGatewayConf('listenPort: 5001\nlistenSsl: false\n'), { port: 5001, ssl: false });
  assert.deepEqual(readGatewayConf('# none'), { port: null, ssl: true });
});

test('the gateway listens where its conf.yaml says, not where the settings guess', () => {
  const gateway = new IbkrGateway(store({ gatewayPath: fakeGateway(5055), port: 5000 }), { findJava: () => null });
  assert.equal(gateway.authUrl(), 'https://localhost:5055');
});

test('check reports a missing folder and missing Java; ready only with both', () => {
  const none = new IbkrGateway(store({}), { findJava: () => null }).check();
  assert.equal(none.folder, false); assert.equal(none.java, false); assert.equal(none.ready, false);
  const ok = new IbkrGateway(store({ gatewayPath: fakeGateway() }), { findJava: () => ({ command: 'java', version: '21.0.5', explicit: false }) }).check();
  assert.equal(ok.folder, true); assert.equal(ok.java, true); assert.equal(ok.javaVersion, '21.0.5'); assert.equal(ok.ready, true);
});

test('start refuses before launching anything when the gateway is not set up', async () => {
  let spawned = false;
  const gateway = new IbkrGateway(store({}), { findJava: () => null, spawn: () => { spawned = true; } });
  await assert.rejects(gateway.start(), /folder/);
  const noJava = new IbkrGateway(store({ gatewayPath: fakeGateway() }), { findJava: () => null, spawn: () => { spawned = true; } });
  await assert.rejects(noJava.start(), /Java/);
  assert.equal(spawned, false);
});

test('a gateway that exits while starting is reported with its last output', async () => {
  const { EventEmitter } = require('node:events');
  const gateway = new IbkrGateway(store({ gatewayPath: fakeGateway(5999) }), {
    findJava: () => ({ command: 'java', version: '21', explicit: false }),
    spawn: () => {
      const child = new EventEmitter(); child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
      setTimeout(() => { child.stderr.emit('data', "Error: Could not find or load main class ibgroup.web.core.clientportal.gw.GatewayStart\n"); child.emit('exit', 1); }, 50);
      return child;
    }
  });
  gateway.probe = async () => false;
  await assert.rejects(gateway.start(), /stopped while starting: Error: Could not find or load main class/);
  assert.equal(gateway.status().state, 'error');
});

test('findJava takes a configured JDK folder and reads the version', () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jdk-'));
  fs.mkdirSync(path.join(home, 'bin'));
  const exe = path.join(home, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  fs.writeFileSync(exe, '');
  const java = findJava(home, {}, (command) => command === exe ? { status: 0, stderr: 'openjdk version "21.0.5" 2024-10-15' } : { status: 1 });
  assert.equal(java.command, exe); assert.equal(java.version, '21.0.5'); assert.equal(java.explicit, true);
  assert.equal(findJava(home, {}, () => ({ status: 1 })), null);
});
