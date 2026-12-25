'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const { scanFolder, SearchEngine, IndexManager } = require('../src/file-index');
const { tempDir, waitFor } = require('./support/helpers');

async function lockFile(filePath) {
  const escaped = filePath.replace(/'/g, "''");
  const script = `$fs=[System.IO.File]::Open('${escaped}','Open','Read','None'); [Console]::Out.WriteLine('LOCKED'); [Console]::Out.Flush(); [Console]::In.ReadLine() | Out-Null; $fs.Close()`;
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true
  });
  await new Promise((resolve, reject) => {
    let out = '';
    const timer = setTimeout(() => reject(new Error('lock helper timed out: ' + out)), 5000);
    child.stdout.on('data', (chunk) => {
      out += chunk.toString('utf8');
      if (out.includes('LOCKED')) { clearTimeout(timer); resolve(); }
    });
    child.once('error', (err) => { clearTimeout(timer); reject(err); });
  });
  return {
    async release() {
      try { child.stdin.write('\n'); } catch { /* ignore */ }
      await new Promise((resolve) => {
        const timer = setTimeout(() => { try { child.kill('SIGKILL'); } catch { /* ignore */ } resolve(); }, 2000);
        child.once('exit', () => { clearTimeout(timer); resolve(); });
      });
    }
  };
}

test('a locked file is retried after unlock while content skips are reused', async () => {
  const root = tempDir('whinchat-locked-real-');
  const lockedPath = path.join(root, 'locked.txt');
  try {
    fs.writeFileSync(lockedPath, 'This locked file has a real warranty passage.');
    fs.writeFileSync(path.join(root, 'broken.docx'), Buffer.from('not a docx archive', 'utf8'));
    const lock = await lockFile(lockedPath);
    let first;
    try {
      first = await scanFolder(root);
    } finally {
      await lock.release();
    }
    const lockedSkip = first.skipped.find((s) => s.relPath === 'locked.txt');
    assert.equal(lockedSkip && lockedSkip.reason, 'locked or unreadable');
    assert.equal(first.files.some((f) => f.name === 'locked.txt'), false);

    const second = await scanFolder(root, { previous: first });
    assert.equal(second.files.some((f) => f.name === 'locked.txt'), true, 'unlocked file must be read');
    assert.equal(second.readCount, 1, 'locked file must be retried after unlock');
    assert.equal(second.reusedCount, 0);
    assert.ok(second.passages.some((p) => /real warranty passage/.test(p.text)));
    assert.equal(second.cachedSkipCount, 1, 'damaged content skip may be reused');
    assert.equal(second.skipped.find((s) => s.relPath === 'broken.docx').reason, 'damaged or unreadable document');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('forced rescan reads every file again and reuses nothing', async () => {
  const root = tempDir('whinchat-force-rescan-');
  try {
    fs.writeFileSync(path.join(root, 'a.txt'), 'Alpha file content.');
    fs.writeFileSync(path.join(root, 'b.txt'), 'Beta file content.');
    const first = await scanFolder(root);
    const forced = await scanFolder(root, { previous: first, forceAll: true });
    assert.equal(forced.readCount, 2);
    assert.equal(forced.reusedCount, 0);
    assert.equal(forced.cachedSkipCount, 0);

    const engine = new SearchEngine();
    const manager = new IndexManager(engine, { retryDelayMs: 50 });
    const events = [];
    manager.on('index-changed', (data) => events.push(data));
    try {
      await manager.setFolder(root);
      events.length = 0;
      await manager.rebuild({ forceAll: true });
      assert.equal(events.length, 1);
      assert.equal(events[0].readCount, 2);
      assert.equal(events[0].reusedCount, 0);
    } finally {
      manager.close();
    }
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('a retry timer reads a previously locked file after it is unlocked', async () => {
  const root = tempDir('whinchat-retry-locked-');
  const lockedPath = path.join(root, 'later.txt');
  let lock = null;
  let manager = null;
  try {
    fs.writeFileSync(lockedPath, 'This file was locked during the first scan.');
    lock = await lockFile(lockedPath);
    const engine = new SearchEngine();
    manager = new IndexManager(engine, { retryDelayMs: 120 });
    await manager.setFolder(root);
    assert.equal(engine.snapshot().fileCount, 0);
    assert.equal(engine.snapshot().skipped[0].reason, 'locked or unreadable');
    await lock.release();
    lock = null;
    await waitFor(() => engine.snapshot().fileCount === 1, 4000, 60);
    assert.match(engine.snapshot().files[0].name, /later\.txt/);
  } finally {
    if (lock) await lock.release();
    if (manager) manager.close();
    fs.rmSync(root, { recursive: true, force: true });
  }
});
