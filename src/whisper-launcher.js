'use strict';

// This small watchdog owns the whisper-server process. If the app disappears
// (including a forced crash), its IPC pipe closes and this process kills the server.
const { spawn } = require('child_process');

let child = null;
let shuttingDown = false;
const isWindows = process.platform === 'win32';

function killTree(pid, done) {
  if (!pid) return done();
  if (isWindows) {
    let finished = false;
    const finish = () => { if (!finished) { finished = true; done(); } };
    try {
      const killer = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
      killer.once('error', () => { try { if (child) child.kill('SIGKILL'); } catch { /* ignore */ } finish(); });
      killer.once('exit', finish);
      setTimeout(finish, 1500);
    } catch {
      try { if (child) child.kill('SIGKILL'); } catch { /* ignore */ }
      finish();
    }
  } else {
    try { if (child) child.kill('SIGKILL'); } catch { /* ignore */ }
    done();
  }
}

function shutdown() {
  if (shuttingDown) return;
  shuttingDown = true;
  if (!child || child.exitCode !== null) {
    process.exit(0);
    return;
  }
  const pid = child.pid;
  killTree(pid, () => setTimeout(() => process.exit(0), 30));
}

process.on('message', (message) => {
  if (!message || typeof message !== 'object') return;
  if (message.type === 'stop') {
    shutdown();
    return;
  }
  if (message.type !== 'start' || child) return;
  try {
    child = spawn(message.command, Array.isArray(message.args) ? message.args : [], {
      cwd: message.cwd || undefined,
      env: { ...process.env, ...(message.env || {}) },
      stdio: 'ignore',
      windowsHide: true
    });
  } catch {
    try { process.send({ type: 'error', code: 'SPAWN' }); } catch { /* ignore */ }
    process.exit(1);
  }
  child.once('spawn', () => {
    try { process.send({ type: 'spawned', pid: child.pid }); } catch { /* ignore */ }
  });
  child.once('error', () => {
    try { process.send({ type: 'error', code: 'SPAWN' }); } catch { /* ignore */ }
    process.exit(1);
  });
  child.once('exit', (code) => {
    try { process.send({ type: 'exit', code }); } catch { /* ignore */ }
    process.exit(0);
  });
});

process.on('disconnect', shutdown);
process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);
