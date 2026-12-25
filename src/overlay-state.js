'use strict';

(function attach(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OverlayState = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function makeOverlayState() {
  function initial() {
    return { pinned: false, current: null, pending: null };
  }

  function applyResult(state, result, options = {}) {
    const current = state || initial();
    const automatic = Boolean(options.automatic);
    if (automatic && current.pinned) {
      return { ...current, pending: result };
    }
    return { ...current, current: result, pending: null };
  }

  function togglePin(state) {
    const current = state || initial();
    if (current.pinned) {
      const next = { ...current, pinned: false, pending: null };
      if (current.pending) next.current = current.pending;
      return next;
    }
    return { ...current, pinned: true };
  }

  function clear(state) {
    return { ...initial(), pinned: Boolean(state && state.pinned) };
  }

  function isHeardSource(result) {
    return Boolean(result && (result.source === 'question' || result.source === 'shortcut'));
  }

  function clearHeard(state) {
    const current = state || initial();
    if (isHeardSource(current.current)) return clear(current);
    if (isHeardSource(current.pending)) return { ...current, pending: null };
    return current;
  }

  function matchesHeard(piece, heardId, heardText) {
    if (!piece) return true;
    if (piece.id !== undefined && piece.id !== null) return piece.id === heardId;
    if (piece.text) return piece.text === heardText;
    return true;
  }

  function matchesHeardResult(result, piece) {
    if (!isHeardSource(result)) return false;
    if (!piece) return true;
    if (piece.id !== undefined && piece.id !== null) {
      if (result.queryId !== undefined && result.queryId !== null) return result.queryId === piece.id;
      return Boolean(piece.text && result.query === piece.text);
    }
    if (piece.text) return result.query === piece.text;
    return true;
  }

  function stripHeardQuery(result, piece) {
    if (!matchesHeardResult(result, piece)) return result;
    if (!Object.prototype.hasOwnProperty.call(result, 'query') &&
        !Object.prototype.hasOwnProperty.call(result, 'queryId')) return result;
    const copy = { ...result };
    delete copy.query;
    delete copy.queryId;
    return copy;
  }

  function clearHeardWords(state, piece = null) {
    const current = state || initial();
    const currentResult = stripHeardQuery(current.current, piece);
    const pendingResult = stripHeardQuery(current.pending, piece);
    if (currentResult === current.current && pendingResult === current.pending) return current;
    return { ...current, current: currentResult, pending: pendingResult };
  }

  return { initial, applyResult, togglePin, clear, clearHeard, clearHeardWords, matchesHeard };
});
