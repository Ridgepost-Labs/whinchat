'use strict';

const path = require('path');
const { WhisperService } = require('../../src/whisper-service');

(async () => {
  const fake = path.join(__dirname, 'fake-whisper.js');
  const svc = new WhisperService({ serverPath: process.execPath, modelPath: fake, extraArgs: [fake] });
  const info = await svc.start();
  process.stdout.write(JSON.stringify({ serverPid: info.pid, port: info.port }) + '\n');
  setInterval(() => {}, 1000);
})().catch((err) => {
  process.stderr.write(String(err && err.code) + '\n');
  process.exit(1);
});
