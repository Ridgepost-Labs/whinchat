// Audio engine adapted from Glasswing (Copyright (c) 2026 Ridgepost Labs, MIT).
// Captures microphone ("you") and system loopback audio ("them"), downsamples to
// 16 kHz mono, runs lightweight voice-activity detection, and emits Int16 PCM
// utterance buffers for local speech-to-text. Audio stays in memory.
(function () {
  'use strict';

  const TARGET_RATE = 16000;

  async function getLoopbackStream() {
    // Chromium builds differ in which loopback constraint shape they accept.
    const attempts = [
      { video: true, audio: true },
      { video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } },
      { video: { width: 1, height: 1 }, audio: true }
    ];
    let lastErr;
    for (const constraints of attempts) {
      try {
        return await navigator.mediaDevices.getDisplayMedia(constraints);
      } catch (err) {
        if (err && err.name === 'NotAllowedError') throw err;
        lastErr = err;
      }
    }
    throw lastErr || new Error('system audio loopback unavailable');
  }

  function makeDownsampler(inRate, outRate) {
    const ratio = inRate / outRate;
    let buf = new Float32Array(0);
    let pos = 0;
    return function push(input) {
      const merged = new Float32Array(buf.length + input.length);
      merged.set(buf, 0);
      merged.set(input, buf.length);
      const out = [];
      while (Math.floor(pos) + 1 < merged.length) {
        const i = Math.floor(pos);
        const f = pos - i;
        out.push(merged[i] * (1 - f) + merged[i + 1] * f);
        pos += ratio;
      }
      const cut = Math.min(merged.length, Math.floor(pos));
      buf = merged.slice(cut);
      pos -= cut;
      return Float32Array.from(out);
    };
  }

  function rmsOf(arr) {
    let sum = 0;
    for (let i = 0; i < arr.length; i++) sum += arr[i] * arr[i];
    return Math.sqrt(sum / Math.max(1, arr.length));
  }

  function concatFloat(chunks) {
    let len = 0;
    for (const c of chunks) len += c.length;
    const out = new Float32Array(len);
    let off = 0;
    for (const c of chunks) { out.set(c, off); off += c.length; }
    return out;
  }

  function floatToInt16(arr) {
    const out = new Int16Array(arr.length);
    for (let i = 0; i < arr.length; i++) {
      const s = Math.max(-1, Math.min(1, arr[i]));
      out[i] = s < 0 ? Math.round(s * 0x8000) : Math.round(s * 0x7fff);
    }
    return out;
  }

  class AudioEngine {
    constructor({ onUtterance, onStatus, onLevel }) {
      this.onUtterance = onUtterance || (() => {});
      this.onStatus = onStatus || (() => {});
      this.onLevel = onLevel || (() => {});
      this.pipelines = [];
      this.running = false;
      this.startToken = 0;
    }

    _stopTracks(stream) {
      try {
        stream.getTracks().forEach((track) => { try { track.stop(); } catch { /* ignore */ } });
      } catch { /* ignore */ }
    }

    async start({ mic = false, system = true } = {}) {
      await this.stop();
      const token = ++this.startToken;
      this.running = true;
      const started = [];
      const errors = [];
      const abandoned = () => token !== this.startToken;

      if (mic) {
        try {
          const stream = await navigator.mediaDevices.getUserMedia({
            audio: {
              echoCancellation: true,
              noiseSuppression: true,
              autoGainControl: true,
              channelCount: 1
            }
          });
          if (abandoned()) {
            this._stopTracks(stream);
            return { started: [], errors, cancelled: true };
          }
          const p = await this._attach('you', stream, token);
          if (!p) {
            if (abandoned()) return { started: [], errors, cancelled: true };
            throw new Error('microphone stream could not be attached');
          }
          if (abandoned()) {
            await this._release(p);
            return { started: [], errors, cancelled: true };
          }
          this.pipelines.push(p);
          started.push('you');
          this.onStatus({ channel: 'you', state: 'on' });
        } catch (err) {
          errors.push('Microphone: ' + (err.message || err.name || 'unavailable'));
          this.onStatus({ channel: 'you', state: 'error', error: errors[errors.length - 1] });
        }
      }

      if (abandoned()) return { started: [], errors, cancelled: true };

      if (system) {
        try {
          const stream = await getLoopbackStream();
          if (abandoned()) {
            this._stopTracks(stream);
            return { started: [], errors, cancelled: true };
          }
          const audioTracks = stream.getAudioTracks();
          // Only loopback audio is needed; stop the video track immediately.
          stream.getVideoTracks().forEach((t) => { try { t.stop(); } catch { /* ignore */ } });
          if (!audioTracks.length) {
            this._stopTracks(stream);
            throw new Error('system audio loopback was not provided');
          }
          const audioOnly = new MediaStream(audioTracks);
          const p = await this._attach('them', audioOnly, token);
          if (!p) {
            if (abandoned()) return { started: [], errors, cancelled: true };
            throw new Error('system audio stream could not be attached');
          }
          if (abandoned()) {
            await this._release(p);
            return { started: [], errors, cancelled: true };
          }
          this.pipelines.push(p);
          started.push('them');
          this.onStatus({ channel: 'them', state: 'on' });
        } catch (err) {
          errors.push('System audio: ' + (err.message || err.name || 'unavailable'));
          this.onStatus({ channel: 'them', state: 'error', error: errors[errors.length - 1] });
        }
      }

      if (!started.length && token === this.startToken) this.running = false;
      return { started, errors, cancelled: abandoned() };
    }

    async _release(p) {
      try {
        if (p.proc) { p.proc.onaudioprocess = null; p.proc.disconnect(); }
        if (p.source) p.source.disconnect();
        if (p.mute) p.mute.disconnect();
      } catch { /* ignore */ }
      this._stopTracks(p.stream);
      try { await p.ctx.close(); } catch { /* ignore */ }
    }

    async _attach(channel, stream, token) {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      const ctx = new AudioCtx({ latencyHint: 'interactive' });
      try { await ctx.resume(); } catch { /* ignore */ }
      if (token !== undefined && token !== this.startToken) {
        this._stopTracks(stream);
        try { await ctx.close(); } catch { /* ignore */ }
        return null;
      }
      const source = ctx.createMediaStreamSource(stream);
      const proc = ctx.createScriptProcessor(4096, 1, 1);
      const mute = ctx.createGain();
      mute.gain.value = 0;
      source.connect(proc);
      proc.connect(mute);
      mute.connect(ctx.destination);

      const downsample = makeDownsampler(ctx.sampleRate, TARGET_RATE);
      const pipeline = {
        channel, stream, ctx, source, proc, mute,
        speaking: false,
        preRoll: [],
        utterance: [],
        voicedMs: 0,
        silenceMs: 0,
        totalMs: 0,
        noiseFloor: 0.004,
        lastLevelAt: 0
      };

      const flush = (force = false) => {
        const hasSpeech = pipeline.speaking && (pipeline.voicedMs >= 300 || (force && pipeline.voicedMs >= 120));
        if (hasSpeech && pipeline.utterance.length && this.running) {
          const audio = concatFloat(pipeline.utterance);
          const pcm = floatToInt16(audio);
          if (pcm.length >= TARGET_RATE * 0.25) {
            const endedAt = Date.now() - Math.max(0, Math.round(pipeline.silenceMs));
            const durationMs = Math.round((audio.length / TARGET_RATE) * 1000);
            this.onUtterance(channel, pcm, { endedAt, startedAt: endedAt - durationMs });
          }
        }
        pipeline.speaking = false;
        pipeline.utterance = [];
        pipeline.voicedMs = 0;
        pipeline.silenceMs = 0;
        pipeline.totalMs = 0;
      };

      proc.onaudioprocess = (ev) => {
        if (!this.running) return;
        const input = ev.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        const pcm16k = downsample(copy);
        if (!pcm16k.length) return;

        const durMs = (pcm16k.length / TARGET_RATE) * 1000;
        const rms = rmsOf(pcm16k);
        const now = performance.now();
        if (now - pipeline.lastLevelAt > 100) {
          pipeline.lastLevelAt = now;
          this.onLevel(channel, rms);
        }

        const threshold = Math.max(0.012, pipeline.noiseFloor * 3.2);

        if (!pipeline.speaking) {
          if (rms > threshold) {
            pipeline.speaking = true;
            pipeline.utterance = pipeline.preRoll.slice();
            pipeline.preRoll = [];
            pipeline.utterance.push(pcm16k);
            pipeline.voicedMs = durMs;
            pipeline.silenceMs = 0;
            pipeline.totalMs = durMs;
          } else {
            pipeline.preRoll.push(pcm16k);
            if (pipeline.preRoll.length > 4) pipeline.preRoll.shift();
            pipeline.noiseFloor = Math.max(0.001, pipeline.noiseFloor * 0.96 + Math.min(rms, threshold) * 0.04);
          }
          return;
        }

        pipeline.utterance.push(pcm16k);
        pipeline.totalMs += durMs;
        if (rms > threshold * 0.85) {
          pipeline.voicedMs += durMs;
          pipeline.silenceMs = 0;
        } else {
          pipeline.silenceMs += durMs;
        }

        if ((pipeline.silenceMs >= 750 && pipeline.voicedMs >= 300) || pipeline.totalMs >= 12000 || pipeline.voicedMs >= 12000) {
          flush(false);
        }
      };

      const audioTrack = stream.getAudioTracks()[0];
      if (audioTrack) {
        audioTrack.addEventListener('ended', () => {
          if (!this.running) return;
          this.onStatus({ channel, state: 'ended' });
          flush(true);
        });
      }

      return pipeline;
    }

    async stop() {
      this.startToken++;
      this.running = false;
      const list = this.pipelines.splice(0);
      for (const p of list) {
        try {
          if (p.proc) {
            p.proc.onaudioprocess = null;
            p.proc.disconnect();
          }
          if (p.source) p.source.disconnect();
          if (p.mute) p.mute.disconnect();
        } catch { /* ignore */ }
        this._stopTracks(p.stream);
        try { await p.ctx.close(); } catch { /* ignore */ }
        this.onStatus({ channel: p.channel, state: 'off' });
      }
    }
  }

  window.AudioEngine = AudioEngine;
})();
