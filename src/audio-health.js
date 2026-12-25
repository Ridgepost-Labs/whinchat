'use strict';

(function attach(root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AudioHealth = factory().AudioHealth;
})(typeof globalThis !== 'undefined' ? globalThis : this, function makeAudioHealth() {
  class AudioHealth {
    constructor() {
      this.channels = new Set();
      this.message = '';
    }

    startResult(result) {
      const started = result && Array.isArray(result.started) ? result.started : [];
      this.channels = new Set(started);
      this.message = '';
      if (this.channels.has('you') && !this.channels.has('them')) {
        this.message = 'System audio could not start. Still listening through the microphone.';
      } else if (this.channels.has('them') && !this.channels.has('you')) {
        const errors = result && Array.isArray(result.errors) ? result.errors : [];
        if (errors.some((text) => /microphone/i.test(text))) {
          this.message = 'Microphone could not start. Still listening to system audio.';
        }
      }
      return this.message;
    }

    status(status) {
      if (!status || !status.channel) return this.message;
      if (status.state === 'on') {
        this.channels.add(status.channel);
        if (this.channels.has('them') || status.channel === 'them') this.message = '';
        return this.message;
      }
      if (status.state === 'error' || status.state === 'ended' || status.state === 'off') {
        this.channels.delete(status.channel);
        if (status.channel === 'them' && this.channels.has('you')) {
          this.message = status.state === 'ended'
            ? 'System audio ended. Still listening through the microphone.'
            : 'System audio stopped. Still listening through the microphone.';
        } else if (status.channel === 'them' && status.state === 'ended') {
          this.message = 'System audio ended.';
        } else if (status.channel === 'you' && this.channels.has('them')) {
          this.message = status.state === 'ended'
            ? 'Microphone ended. Still listening to system audio.'
            : 'Microphone stopped. Still listening to system audio.';
        }
      }
      return this.message;
    }

    notice() {
      return this.message;
    }

    has(channel) {
      return this.channels.has(channel);
    }

    stop() {
      this.channels.clear();
      this.message = '';
    }
  }

  return { AudioHealth };
});
