'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('path');
const { localPort, DEFAULT_PORT } = require('../src/ollama-client');
const { WhisperService } = require('../src/whisper-service');

test('packaged runtime ignores test-only speech, Ollama and data environment variables', () => {
  const oldResources = process.resourcesPath;
  const hadDefaultApp = Object.prototype.hasOwnProperty.call(process, 'defaultApp');
  const oldDefaultApp = process.defaultApp;
  const oldPort = process.env.WHINCHAT_OLLAMA_PORT;
  const oldServer = process.env.WHINCHAT_WHISPER_SERVER;
  const oldModel = process.env.WHINCHAT_WHISPER_MODEL;
  try {
    process.resourcesPath = path.join('C:', 'fake', 'Whinchat', 'resources');
    delete process.defaultApp;
    process.env.WHINCHAT_OLLAMA_PORT = '12345';
    process.env.WHINCHAT_WHISPER_SERVER = path.join('C:', 'fake', 'test-server.exe');
    process.env.WHINCHAT_WHISPER_MODEL = path.join('C:', 'fake', 'test-model.bin');
    assert.equal(localPort(process.env), DEFAULT_PORT);
    const service = new WhisperService();
    assert.equal(service.serverPath, path.join(process.resourcesPath, 'bin', 'whisper', 'whisper-server.exe'));
    assert.equal(service.modelPath, path.join(process.resourcesPath, 'models', 'ggml-small.en.bin'));
  } finally {
    if (oldResources === undefined) delete process.resourcesPath; else process.resourcesPath = oldResources;
    if (hadDefaultApp) process.defaultApp = oldDefaultApp; else delete process.defaultApp;
    if (oldPort === undefined) delete process.env.WHINCHAT_OLLAMA_PORT; else process.env.WHINCHAT_OLLAMA_PORT = oldPort;
    if (oldServer === undefined) delete process.env.WHINCHAT_WHISPER_SERVER; else process.env.WHINCHAT_WHISPER_SERVER = oldServer;
    if (oldModel === undefined) delete process.env.WHINCHAT_WHISPER_MODEL; else process.env.WHINCHAT_WHISPER_MODEL = oldModel;
  }
});
