'use strict';

const EMBEDDING_MODEL = 'embeddinggemma';

function hasValue(value) {
  if (value === undefined || value === null || value === false) return false;
  return String(value).trim() !== '';
}

function hasCloudTag(name) {
  const text = String(name || '').trim();
  if (!text) return false;
  const colon = text.lastIndexOf(':');
  const tag = colon >= 0 ? text.slice(colon + 1) : text;
  return /cloud/i.test(tag);
}

function isSafeModel(model) {
  if (!model || typeof model !== 'object') return false;
  if (hasValue(model.remote_host) || hasValue(model.remote_model)) return false;
  const names = [model.name, model.model, model.tag].filter((v) => typeof v === 'string' && v);
  if (!names.length) return false;
  for (const name of names) {
    if (hasCloudTag(name)) return false;
  }
  return true;
}

function baseName(name) {
  const text = String(name || '');
  const colon = text.lastIndexOf(':');
  return colon >= 0 ? text.slice(0, colon) : text;
}

function selectSafeEmbeddingModel(tagsResponse) {
  const list = tagsResponse && Array.isArray(tagsResponse.models) ? tagsResponse.models : [];
  const candidates = list.filter((model) => {
    if (!model || typeof model !== 'object') return false;
    const names = [model.name, model.model].filter((v) => typeof v === 'string');
    return names.some((name) => baseName(name).toLowerCase() === EMBEDDING_MODEL);
  });
  if (!candidates.length) return { ok: false, reason: 'missing', model: null };
  const safe = candidates.filter(isSafeModel);
  if (!safe.length) return { ok: false, reason: 'refused', model: null };
  const preferred = safe.find((m) => String(m.name || m.model).toLowerCase() === EMBEDDING_MODEL + ':latest');
  return { ok: true, reason: '', model: preferred || safe[0] };
}

module.exports = {
  EMBEDDING_MODEL,
  isSafeModel,
  selectSafeEmbeddingModel
};
