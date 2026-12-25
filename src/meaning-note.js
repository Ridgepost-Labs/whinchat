'use strict';

(function attach(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.MeaningNote = factory();
})(typeof globalThis !== 'undefined' ? globalThis : this, function makeMeaningNote() {
  const MESSAGE = 'Match by meaning is off, so answers may be missed';

  function noteText(meaning, settings) {
    if (settings && settings.matchByMeaning === false) return MESSAGE;
    if (meaning && (meaning.state === 'unavailable' || meaning.state === 'off' || meaning.enabled === false)) {
      return MESSAGE;
    }
    return '';
  }

  return { noteText };
});
