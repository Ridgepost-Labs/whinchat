'use strict';

const { QuestionTracker, WORDS_LIFETIME_MS } = require('./question-finder');

class HeardMemory {
  constructor(options = {}) {
    this.now = options.now || Date.now;
    this.lifetimeMs = Number.isFinite(options.lifetimeMs) ? options.lifetimeMs : WORDS_LIFETIME_MS;
    this.setTimer = options.setTimer || setTimeout;
    this.clearTimer = options.clearTimer || clearTimeout;
    this.onExpire = typeof options.onExpire === 'function' ? options.onExpire : () => {};
    this.tracker = options.tracker || new QuestionTracker(this.now);
    this.timers = new Map();
  }

  push(channel, text, meta = {}) {
    const beforeId = this.tracker.lastHeardId;
    const heard = this.tracker.push(channel, text, meta);
    const piece = this.tracker.getLastPiece();
    if (piece && piece.id && piece.id !== beforeId) this.armPiece(piece);
    return heard;
  }

  armPiece(piece) {
    const delay = Math.max(0, (Number(piece.heardAt) || this.now()) + this.lifetimeMs - this.now());
    const timer = this.setTimer(() => {
      this.timers.delete(piece.id);
      this.tracker.expirePiece(piece.id);
      this.onExpire(piece);
    }, delay);
    if (timer && typeof timer.unref === 'function') timer.unref();
    this.timers.set(piece.id, timer);
  }

  getLastHeard(now = this.now()) {
    return this.tracker.getLastHeard(now);
  }

  clear() {
    for (const timer of this.timers.values()) this.clearTimer(timer);
    this.timers.clear();
    this.tracker.clear();
  }
}

module.exports = { HeardMemory };
