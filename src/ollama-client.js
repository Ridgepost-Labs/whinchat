'use strict';

const http = require('http');
const BRAND = require('./brand');
const { selectSafeEmbeddingModel, isSafeModel } = require('./model-safety');

const OLLAMA_HOST = '127.0.0.1';
const DEFAULT_PORT = 11434;
const MAX_RESPONSE_BYTES = 8 * 1024 * 1024;

function packagedRuntime() {
  return Boolean(process.resourcesPath && !process.defaultApp);
}

function localPort(env = process.env) {
  if (packagedRuntime()) return DEFAULT_PORT;
  const raw = env[BRAND.ENV_PREFIX + '_OLLAMA_PORT'];
  if (raw === undefined || raw === '') return DEFAULT_PORT;
  const port = Number(raw);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return DEFAULT_PORT;
  return port;
}

function fail(code) {
  const error = new Error(code);
  error.code = code;
  return error;
}

class OllamaClient {
  constructor(options = {}) {
    this.port = Number.isInteger(options.port) ? options.port : localPort();
    this.maxResponseBytes = MAX_RESPONSE_BYTES;
  }

  requestJson({ method = 'GET', path, body, timeoutMs = 4000 }) {
    return new Promise((resolve, reject) => {
      const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8');
      const headers = { Accept: 'application/json' };
      if (payload) {
        headers['Content-Type'] = 'application/json';
        headers['Content-Length'] = payload.length;
      }
      let done = false;
      const finish = (fn, value) => { if (done) return; done = true; fn(value); };
      const req = http.request({
        host: OLLAMA_HOST,
        port: this.port,
        method,
        path,
        headers,
        agent: false
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400) {
          res.resume();
          return finish(reject, fail('REDIRECT'));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return finish(reject, fail('HTTP_' + res.statusCode));
        }
        const chunks = [];
        let size = 0;
        res.on('data', (chunk) => {
          size += chunk.length;
          if (size > this.maxResponseBytes) {
            req.destroy();
            finish(reject, fail('TOO_LARGE'));
            return;
          }
          chunks.push(chunk);
        });
        res.on('end', () => {
          try {
            finish(resolve, JSON.parse(Buffer.concat(chunks).toString('utf8')));
          } catch {
            finish(reject, fail('BAD_JSON'));
          }
        });
        res.on('error', () => finish(reject, fail('NETWORK')));
      });
      req.setTimeout(timeoutMs, () => req.destroy(fail('TIMEOUT')));
      req.on('error', () => finish(reject, fail('NETWORK')));
      if (payload) req.write(payload);
      req.end();
    });
  }

  async checkModel(timeoutMs = 1500) {
    const tags = await this.requestJson({ path: '/api/tags', timeoutMs });
    const selected = selectSafeEmbeddingModel(tags);
    if (!selected.ok) throw fail(selected.reason === 'refused' ? 'MODEL_REFUSED' : 'MODEL_MISSING');
    return selected.model;
  }

  async embed(texts, timeoutMs = 8000) {
    if (!Array.isArray(texts) || !texts.length) throw fail('EMPTY_INPUT');
    // Check model metadata immediately before every use; never cache authorization.
    const model = await this.checkModel(Math.min(2000, timeoutMs));
    const modelName = String(model.name || model.model);
    const response = await this.requestJson({
      method: 'POST',
      path: '/api/embed',
      body: { model: modelName, input: texts },
      timeoutMs
    });
    if (response && typeof response.model === 'string' && !isSafeModel({ name: response.model })) {
      throw fail('MODEL_REFUSED');
    }
    const embeddings = response && Array.isArray(response.embeddings) ? response.embeddings : null;
    if (!embeddings || embeddings.length !== texts.length) throw fail('BAD_EMBEDDINGS');
    const dims = embeddings[0] && embeddings[0].length ? embeddings[0].length : 0;
    if (!dims) throw fail('BAD_EMBEDDINGS');
    for (const vector of embeddings) {
      if (!Array.isArray(vector) || vector.length !== dims) throw fail('BAD_EMBEDDINGS');
      for (const value of vector) if (!Number.isFinite(value)) throw fail('BAD_EMBEDDINGS');
    }
    return { model: modelName, embeddings };
  }
}

module.exports = { OLLAMA_HOST, DEFAULT_PORT, localPort, OllamaClient };
