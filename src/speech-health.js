'use strict';

class SpeechHealth {
  constructor(options = {}) {
    this.threshold = Number.isFinite(options.threshold) && options.threshold > 0 ? options.threshold : 3;
    this.onWarning = typeof options.onWarning === 'function' ? options.onWarning : () => {};
    this.onRecover = typeof options.onRecover === 'function' ? options.onRecover : () => {};
    this.warning = 'Speech could not be transcribed. Typed search still works.';
    this.failures = 0;
    this.warned = false;
  }

  failed() {
    this.failures++;
    if (!this.warned && this.failures >= this.threshold) {
      this.warned = true;
      this.onWarning(this.warning);
    }
  }

  succeeded() {
    this.failures = 0;
    if (this.warned) {
      this.warned = false;
      this.onRecover();
    }
  }

  reset() {
    this.failures = 0;
    this.warned = false;
  }
}

module.exports = { SpeechHealth };
