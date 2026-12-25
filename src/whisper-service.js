'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const net = require('net');
const http = require('http');
const crypto = require('crypto');
const { EventEmitter } = require('events');
const { fork, spawn } = require('child_process');
const BRAND = require('./brand');

const WHISPER_HOST = '127.0.0.1';
const SAMPLE_RATE = 16000;
const MAX_RESPONSE_BYTES = 1024 * 1024;

function fail(code, message) {
  const error = new Error(message || code);
  error.code = code;
  return error;
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', () => reject(fail('PORT_UNAVAILABLE')));
    server.listen(0, WHISPER_HOST, () => {
      const port = server.address().port;
      server.close(() => resolve(port));
    });
  });
}

function waitForPort(port, timeoutMs, shouldAbort) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const attempt = () => {
      if (shouldAbort && shouldAbort()) return reject(fail('WHISPER_START_ABORTED'));
      if (Date.now() > deadline) return reject(fail('WHISPER_START_TIMEOUT'));
      const socket = net.connect({ host: WHISPER_HOST, port });
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        socket.destroy();
        if (ok) resolve();
        else setTimeout(attempt, 160);
      };
      socket.setTimeout(500, () => finish(false));
      socket.once('connect', () => finish(true));
      socket.once('error', () => finish(false));
    };
    attempt();
  });
}

function defaultWhisperArgs(logicalCpus) {
  const logical = Number.isFinite(logicalCpus)
    ? logicalCpus
    : (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length);
  const threads = Math.max(4, Math.min(8, Math.floor(logical / 2) || 4));
  return ['--threads', String(threads), '--audio-ctx', '1024'];
}

function wavFromPcm(pcm) {
  const data = Buffer.isBuffer(pcm) ? pcm : Buffer.from(pcm);
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii');
  header.writeUInt32LE(36 + data.length, 4);
  header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii');
  header.writeUInt32LE(16, 16);
  header.writeUInt16LE(1, 20);
  header.writeUInt16LE(1, 22);
  header.writeUInt32LE(SAMPLE_RATE, 24);
  header.writeUInt32LE(SAMPLE_RATE * 2, 28);
  header.writeUInt16LE(2, 32);
  header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii');
  header.writeUInt32LE(data.length, 40);
  return Buffer.concat([header, data]);
}

function multipartAudio(wav, boundary) {
  const head = Buffer.from(
    `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="audio.wav"\r\n` +
    `Content-Type: audio/wav\r\n\r\n`,
    'utf8'
  );
  const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
  return Buffer.concat([head, wav, tail]);
}

function killTree(pid) {
  if (!pid) return;
  try {
    if (process.platform === 'win32') {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.on('error', () => {});
    } else {
      process.kill(pid, 'SIGKILL');
    }
  } catch { /* ignore */ }
}

function packagedRuntime() {
  return Boolean(process.resourcesPath && !process.defaultApp);
}

function defaultResourceRoot() {
  return packagedRuntime() ? process.resourcesPath : path.join(__dirname, '..');
}

class WhisperService extends EventEmitter {
  constructor(options = {}) {
    super();
    const resourceRoot = defaultResourceRoot();
    const testServer = packagedRuntime() ? '' : process.env[BRAND.ENV_PREFIX + '_WHISPER_SERVER'];
    const testModel = packagedRuntime() ? '' : process.env[BRAND.ENV_PREFIX + '_WHISPER_MODEL'];
    this.serverPath = options.serverPath || testServer || path.join(resourceRoot, 'bin', 'whisper', 'whisper-server.exe');
    this.modelPath = options.modelPath || testModel || path.join(resourceRoot, 'models', 'ggml-small.en.bin');
    this.launcherPath = options.launcherPath || path.join(__dirname, 'whisper-launcher.js');
    this.startTimeoutMs = options.startTimeoutMs || 30000;
    this.transcribeTimeoutMs = options.transcribeTimeoutMs || 15000;
    this.extraArgs = Array.isArray(options.extraArgs) ? options.extraArgs.slice() : defaultWhisperArgs();
    this.launcher = null;
    this.launcherPid = null;
    this.serverPid = null;
    this.port = null;
    this.requestPath = null;
    this.running = false;
    this.stopping = false;
    this.startedAt = 0;
  }

  installed() {
    try {
      return fs.existsSync(this.serverPath) && fs.existsSync(this.modelPath);
    } catch {
      return false;
    }
  }

  async start() {
    if (this.running) return { port: this.port, pid: this.serverPid };
    if (!this.installed()) throw fail('WHISPER_MISSING', 'Speech program or small.en model is not installed.');
    this.stopping = false;
    this.port = await freePort();
    this.requestPath = '/' + crypto.randomBytes(24).toString('hex');
    const args = [
      ...this.extraArgs,
      '--host', WHISPER_HOST,
      '--port', String(this.port),
      '--request-path', this.requestPath,
      '--model', this.modelPath
    ];

    let exitedEarly = false;
    let startError = null;
    const launcher = fork(this.launcherPath, [], {
      execArgv: [],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1', [BRAND.ENV_PREFIX + '_LAUNCHER']: '1' },
      stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      windowsHide: true
    });
    this.launcher = launcher;

    const spawned = new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(fail('WHISPER_SPAWN_TIMEOUT')), this.startTimeoutMs);
      launcher.on('message', (message) => {
        if (!message || typeof message !== 'object') return;
        if (message.type === 'spawned') {
          clearTimeout(timer);
          this.launcherPid = launcher.pid;
          this.serverPid = message.pid;
          resolve();
        } else if (message.type === 'error') {
          clearTimeout(timer);
          reject(fail('WHISPER_SPAWN_FAILED'));
        } else if (message.type === 'exit') {
          exitedEarly = true;
          clearTimeout(timer);
          reject(fail('WHISPER_EXITED'));
        }
      });
      launcher.once('error', () => {
        clearTimeout(timer);
        reject(fail('WHISPER_SPAWN_FAILED'));
      });
      launcher.once('exit', () => {
        exitedEarly = true;
        clearTimeout(timer);
        reject(fail('WHISPER_EXITED'));
      });
      try {
        launcher.send({
          type: 'start',
          command: this.serverPath,
          args,
          cwd: path.dirname(this.serverPath),
          env: {}
        });
      } catch {
        clearTimeout(timer);
        reject(fail('WHISPER_SPAWN_FAILED'));
      }
    });

    try {
      await spawned;
      await waitForPort(this.port, this.startTimeoutMs, () => exitedEarly || this.stopping);
    } catch (err) {
      startError = err;
      await this.stop();
      throw startError;
    }

    launcher.on('message', (message) => {
      if (!message || message.type !== 'exit') return;
      const wasRunning = this.running;
      this.running = false;
      this.serverPid = null;
      if (wasRunning && !this.stopping) this.emit('exit');
    });
    launcher.once('exit', () => {
      const wasRunning = this.running;
      this.running = false;
      this.serverPid = null;
      if (wasRunning && !this.stopping) this.emit('exit');
    });

    this.running = true;
    this.startedAt = Date.now();
    return { port: this.port, pid: this.serverPid };
  }

  async stop() {
    if (this.stopping) return;
    this.stopping = true;
    this.running = false;
    const launcher = this.launcher;
    const launcherPid = this.launcherPid;
    const serverPid = this.serverPid;
    this.launcher = null;
    this.launcherPid = null;
    this.serverPid = null;
    this.port = null;
    this.requestPath = null;
    if (!launcher) return;
    await new Promise((resolve) => {
      let done = false;
      const finish = () => { if (!done) { done = true; clearTimeout(timer); resolve(); } };
      const timer = setTimeout(() => {
        killTree(launcherPid);
        if (serverPid) killTree(serverPid);
        finish();
      }, 2200);
      launcher.once('exit', finish);
      try { launcher.send({ type: 'stop' }); } catch { killTree(launcherPid); if (serverPid) killTree(serverPid); finish(); }
    });
    try { launcher.kill('SIGKILL'); } catch { /* ignore */ }
  }

  transcribe(pcmBuffer) {
    if (!this.running || !this.port || !this.requestPath) {
      return Promise.reject(fail('WHISPER_NOT_RUNNING'));
    }
    const pcm = Buffer.isBuffer(pcmBuffer) ? pcmBuffer : Buffer.from(pcmBuffer);
    if (!pcm.length || pcm.length % 2 !== 0 || pcm.length > SAMPLE_RATE * 2 * 20) {
      return Promise.reject(fail('BAD_AUDIO'));
    }
    const wav = wavFromPcm(pcm);
    const boundary = '----bp' + crypto.randomBytes(16).toString('hex');
    const body = multipartAudio(wav, boundary);
    const port = this.port;
    const requestPath = this.requestPath;

    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, value) => { if (done) return; done = true; fn(value); };
      const req = http.request({
        host: WHISPER_HOST,
        port,
        path: requestPath + '/inference',
        method: 'POST',
        agent: false,
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': body.length,
          Accept: 'application/json'
        }
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          return finish(reject, fail('WHISPER_REDIRECT'));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return finish(reject, fail('WHISPER_HTTP_' + res.statusCode));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > MAX_RESPONSE_BYTES) {
            req.destroy();
            finish(reject, fail('WHISPER_RESPONSE_TOO_LARGE'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            const json = JSON.parse(Buffer.concat(chunks).toString('utf8'));
            const text = json && typeof json.text === 'string' ? json.text.replace(/\s+/g, ' ').trim() : '';
            finish(resolve, text);
          } catch {
            finish(reject, fail('WHISPER_BAD_JSON'));
          }
        });
        res.on('error', () => finish(reject, fail('WHISPER_NETWORK')));
      });
      req.setTimeout(this.transcribeTimeoutMs, () => req.destroy(fail('WHISPER_TIMEOUT')));
      req.on('error', () => finish(reject, fail('WHISPER_NETWORK')));
      req.write(body);
      req.end();
    });
  }
}

module.exports = {
  WHISPER_HOST,
  SAMPLE_RATE,
  freePort,
  waitForPort,
  wavFromPcm,
  defaultWhisperArgs,
  multipartAudio,
  killTree,
  WhisperService
};
