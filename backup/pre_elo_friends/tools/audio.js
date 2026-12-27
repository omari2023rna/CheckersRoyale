/**
 * Checkers Royale 2.00 — SFX-Only Professional Audio Engine
 * ZERO background music. Synthesized short crisp wooden/ui/online cues inspired by Chess.com.
 * Uses Web Audio API offline with zero external audio files and strict overlap protection.
 */
(function (root) {
  'use strict';
  const AUDIO_KEY = 'checkersRoyale.audio.v3';
  const defaults = {
    sfxOn: true,
    sfxVol: 0.78,
    sfxMute: false,
    lowTimeAlert: true
  };

  let cfg = Object.assign({}, defaults);
  try {
    const saved = JSON.parse(localStorage.getItem(AUDIO_KEY) || 'null');
    if (saved && typeof saved === 'object') {
      if (typeof saved.sfxOn === 'boolean') cfg.sfxOn = saved.sfxOn;
      if (typeof saved.sfxMute === 'boolean') cfg.sfxMute = saved.sfxMute;
      if (typeof saved.lowTimeAlert === 'boolean') cfg.lowTimeAlert = saved.lowTimeAlert;
      if (typeof saved.sfxVol === 'number' && Number.isFinite(saved.sfxVol)) {
        cfg.sfxVol = Math.max(0, Math.min(1, saved.sfxVol));
      }
    }
  } catch (_e) {}

  let ctx = null;
  let noiseBuf = null;
  let unlocked = false;
  const lastPlayedAt = Object.create(null);

  const save = () => {
    try { localStorage.setItem(AUDIO_KEY, JSON.stringify(cfg)); } catch (_e) {}
  };

  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        try { ctx.resume(); } catch (_e) {}
      }
      return ctx;
    }
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();
      if (ctx.state === 'suspended') ctx.resume();
      return ctx;
    } catch (_e) {
      return null;
    }
  }

  function getNoiseBuffer(c) {
    if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
    const len = Math.floor(c.sampleRate * 0.08);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (len * 0.25));
    }
    noiseBuf = buf;
    return buf;
  }

  function gainLevel() {
    if (!cfg.sfxOn || cfg.sfxMute) return 0;
    return Math.max(0, Math.min(1, cfg.sfxVol));
  }

  // Anti-overlap cooldown gate (in ms) per sound key
  function canPlay(key, cooldownMs) {
    const now = Date.now();
    const prev = lastPlayedAt[key] || 0;
    if (now - prev < cooldownMs) return false;
    lastPlayedAt[key] = now;
    return true;
  }

  function tone(freq, dur, type, vol, delay, slideTo) {
    if (vol <= 0.0005) return;
    const c = ensureCtx();
    if (!c) return;
    try {
      const t0 = c.currentTime + (delay || 0);
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(freq, t0);
      if (slideTo) osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + dur);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(c.destination);
      osc.start(t0);
      osc.stop(t0 + dur + 0.025);
    } catch (_e) {}
  }

  // Short filtered noise burst to emulate crisp wooden checker placement / snap
  function woodBurst(freq, q, dur, vol, delay) {
    if (vol <= 0.0005) return;
    const c = ensureCtx();
    if (!c) return;
    try {
      const t0 = c.currentTime + (delay || 0);
      const src = c.createBufferSource();
      src.buffer = getNoiseBuffer(c);
      const filter = c.createBiquadFilter();
      filter.type = 'bandpass';
      filter.frequency.setValueAtTime(freq, t0);
      filter.Q.setValueAtTime(q, t0);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(vol, t0 + 0.004);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(filter);
      filter.connect(g);
      g.connect(c.destination);
      src.start(t0);
      src.stop(t0 + dur + 0.015);
    } catch (_e) {}
  }

  function play(kind, meta) {
    const v = gainLevel();
    if (!v) return;
    const step = (meta && typeof meta.step === 'number') ? meta.step : 0;

    switch (kind) {
      // ---- Gameplay Sounds ----
      case 'move':
        if (!canPlay('move', 55)) return;
        woodBurst(950, 2.8, 0.045, 0.24 * v, 0);
        tone(195, 0.065, 'triangle', 0.14 * v, 0, 118);
        break;
      case 'capture':
        if (!canPlay('capture', 60)) return;
        woodBurst(1480, 2.1, 0.06, 0.34 * v, 0);
        tone(310, 0.075, 'triangle', 0.16 * v, 0, 130);
        tone(560, 0.08, 'sine', 0.075 * v, 0.025, 360);
        break;
      case 'capture_multi': {
        if (!canPlay('capture_multi', 70)) return;
        const boost = Math.min(step, 5) * 45;
        woodBurst(1550 + boost, 2.2, 0.055, 0.30 * v, 0);
        tone(320 + boost, 0.07, 'triangle', 0.15 * v, 0, 150 + boost * 0.4);
        tone(600 + boost, 0.075, 'sine', 0.08 * v, 0.022, 420 + boost * 0.4);
        break;
      }
      case 'promote':
        if (!canPlay('promote', 120)) return;
        woodBurst(1200, 2.4, 0.05, 0.22 * v, 0);
        tone(523.25, 0.11, 'triangle', 0.12 * v, 0.02);
        tone(659.25, 0.12, 'triangle', 0.12 * v, 0.09);
        tone(783.99, 0.14, 'triangle', 0.12 * v, 0.16);
        tone(1046.5, 0.26, 'sine', 0.13 * v, 0.23);
        break;
      case 'select':
        if (!canPlay('select', 70)) return;
        tone(720, 0.028, 'sine', 0.032 * v, 0, 620);
        break;
      case 'illegal':
        if (!canPlay('illegal', 140)) return;
        tone(160, 0.085, 'square', 0.045 * v, 0, 120);
        tone(125, 0.09, 'triangle', 0.06 * v, 0.06, 95);
        break;

      // ---- Game End Sounds (4 distinct cues!) ----
      case 'win':
        if (!canPlay('end', 250)) return;
        tone(392.0, 0.14, 'triangle', 0.12 * v, 0);
        tone(523.25, 0.14, 'triangle', 0.12 * v, 0.10);
        tone(659.25, 0.16, 'triangle', 0.13 * v, 0.20);
        tone(783.99, 0.34, 'sine', 0.14 * v, 0.31);
        break;
      case 'loss':
        if (!canPlay('end', 250)) return;
        tone(349.23, 0.18, 'triangle', 0.10 * v, 0, 329.63);
        tone(293.66, 0.19, 'triangle', 0.10 * v, 0.15, 277.18);
        tone(220.0, 0.36, 'sine', 0.11 * v, 0.31, 196.0);
        break;
      case 'draw':
        if (!canPlay('end', 250)) return;
        tone(440.0, 0.14, 'sine', 0.095 * v, 0);
        tone(440.0, 0.14, 'sine', 0.085 * v, 0.15);
        tone(392.0, 0.22, 'sine', 0.08 * v, 0.30);
        break;
      case 'timeout':
        if (!canPlay('end', 250)) return;
        tone(880, 0.10, 'triangle', 0.12 * v, 0);
        tone(698.46, 0.10, 'triangle', 0.12 * v, 0.11);
        tone(587.33, 0.10, 'triangle', 0.11 * v, 0.22);
        tone(440.0, 0.26, 'sine', 0.11 * v, 0.33, 329.63);
        break;

      // ---- UI Sounds ----
      case 'click':
        if (!canPlay('click', 45)) return;
        tone(580, 0.032, 'sine', 0.045 * v, 0, 490);
        break;
      case 'menu_open':
      case 'nav':
        if (!canPlay('nav', 60)) return;
        tone(440, 0.045, 'sine', 0.045 * v, 0, 560);
        break;
      case 'modal_close':
        if (!canPlay('modal_close', 60)) return;
        tone(520, 0.045, 'sine', 0.04 * v, 0, 380);
        break;
      case 'confirm':
        if (!canPlay('confirm', 65)) return;
        tone(523.25, 0.05, 'triangle', 0.065 * v, 0);
        tone(659.25, 0.075, 'sine', 0.07 * v, 0.045);
        break;
      case 'back':
        if (!canPlay('back', 55)) return;
        tone(490, 0.042, 'sine', 0.042 * v, 0, 390);
        break;
      case 'notify':
        if (!canPlay('notify', 160)) return;
        tone(659.25, 0.07, 'sine', 0.065 * v, 0);
        tone(880.0, 0.10, 'sine', 0.055 * v, 0.075);
        break;

      // ---- Online Sounds ----
      case 'match_found':
        if (!canPlay('match_found', 250)) return;
        tone(523.25, 0.09, 'triangle', 0.11 * v, 0);
        tone(659.25, 0.10, 'triangle', 0.11 * v, 0.085);
        tone(783.99, 0.18, 'sine', 0.12 * v, 0.17);
        break;
      case 'room_join':
        if (!canPlay('room_join', 180)) return;
        tone(493.88, 0.07, 'triangle', 0.085 * v, 0);
        tone(659.25, 0.11, 'sine', 0.09 * v, 0.065);
        break;
      case 'invite':
        if (!canPlay('invite', 300)) return;
        tone(783.99, 0.08, 'sine', 0.08 * v, 0);
        tone(1046.5, 0.12, 'sine', 0.075 * v, 0.09);
        break;
      case 'friend_accept':
        if (!canPlay('friend_accept', 200)) return;
        tone(587.33, 0.08, 'triangle', 0.08 * v, 0);
        tone(880.0, 0.13, 'sine', 0.085 * v, 0.075);
        break;
      case 'match_start':
        if (!canPlay('match_start', 220)) return;
        woodBurst(1050, 2.6, 0.05, 0.22 * v, 0);
        tone(440.0, 0.09, 'triangle', 0.10 * v, 0.02);
        tone(659.25, 0.16, 'sine', 0.11 * v, 0.10);
        break;
      case 'disconnect':
        if (!canPlay('disconnect', 350)) return;
        tone(330, 0.09, 'triangle', 0.075 * v, 0, 240);
        tone(240, 0.14, 'sine', 0.065 * v, 0.08, 180);
        break;
      case 'reconnect':
        if (!canPlay('reconnect', 350)) return;
        tone(392, 0.08, 'sine', 0.07 * v, 0, 523);
        tone(523, 0.12, 'sine', 0.075 * v, 0.08);
        break;
      case 'lowtime':
        if (cfg.lowTimeAlert && canPlay('lowtime', 900)) {
          tone(860, 0.055, 'sine', 0.06 * v, 0);
        }
        break;
      default:
        break;
    }
  }

  function unlock() {
    if (!unlocked) {
      unlocked = true;
      ensureCtx();
    }
  }

  if (typeof root.addEventListener === 'function') {
    root.addEventListener('pointerdown', unlock, { passive: true });
    root.addEventListener('keydown', unlock, { passive: true });
  }

  root.CheckersAudio = {
    getSettings: () => Object.assign({}, cfg),
    update: (patch) => {
      if (!patch || typeof patch !== 'object') return Object.assign({}, cfg);
      if (typeof patch.sfxOn === 'boolean') cfg.sfxOn = patch.sfxOn;
      if (typeof patch.sfxMute === 'boolean') cfg.sfxMute = patch.sfxMute;
      if (typeof patch.lowTimeAlert === 'boolean') cfg.lowTimeAlert = patch.lowTimeAlert;
      if (typeof patch.sfxVol === 'number' && Number.isFinite(patch.sfxVol)) {
        cfg.sfxVol = Math.max(0, Math.min(1, patch.sfxVol));
      }
      save();
      return Object.assign({}, cfg);
    },
    play,
    isEnabled: () => cfg.sfxOn && !cfg.sfxMute
  };
})(typeof window !== 'undefined' ? window : globalThis);
