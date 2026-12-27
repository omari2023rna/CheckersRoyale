/**
 * Checkers Royale 2.0 — SFX-Only Professional Audio Engine
 * ZERO background music. Warm, tactile, Chess.com-inspired wooden & UI cues
 * synthesized cleanly offline via Web Audio API with a master dynamics limiter,
 * active-node cleanup, and strict anti-overlap gating.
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
  let masterGain = null;
  let limiter = null;
  let noiseBuf = null;
  let unlocked = false;
  const activeNodes = new Set();
  const lastPlayedAt = Object.create(null);

  const save = () => {
    try { localStorage.setItem(AUDIO_KEY, JSON.stringify(cfg)); } catch (_e) {}
  };

  function ensureCtx() {
    if (ctx) {
      if (ctx.state === 'suspended') {
        try { ctx.resume().catch(() => {}); } catch (_e) {}
      }
      return ctx;
    }
    try {
      const AC = root.AudioContext || root.webkitAudioContext;
      if (!AC) return null;
      ctx = new AC();

      // Master bus with gentle peak limiting to prevent clipping on mobile speakers
      masterGain = ctx.createGain();
      masterGain.gain.value = 0.92;
      if (typeof ctx.createDynamicsCompressor === 'function') {
        limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -10;
        limiter.knee.value = 12;
        limiter.ratio.value = 6;
        limiter.attack.value = 0.003;
        limiter.release.value = 0.12;
        masterGain.connect(limiter);
        limiter.connect(ctx.destination);
      } else {
        masterGain.connect(ctx.destination);
      }

      if (ctx.state === 'suspended') {
        try { ctx.resume().catch(() => {}); } catch (_e) {}
      }
      return ctx;
    } catch (_e) {
      ctx = null;
      return null;
    }
  }

  function outNode(c) {
    return masterGain || c.destination;
  }

  function trackNode(node) {
    activeNodes.add(node);
    const cleanup = () => {
      activeNodes.delete(node);
      try { node.disconnect(); } catch (_e) {}
    };
    try { node.onended = cleanup; } catch (_e) {}
  }

  function stopAll() {
    for (const node of Array.from(activeNodes)) {
      try { node.stop(); } catch (_e) {}
      try { node.disconnect(); } catch (_e) {}
      activeNodes.delete(node);
    }
  }

  // Smooth exponential-decay white noise buffer (reused once per sampleRate)
  function getNoiseBuffer(c) {
    if (noiseBuf && noiseBuf.sampleRate === c.sampleRate) return noiseBuf;
    const len = Math.floor(c.sampleRate * 0.11);
    const buf = c.createBuffer(1, len, c.sampleRate);
    const data = buf.getChannelData(0);
    // Warm pink-ish smoothing avoids harsh hiss
    let last = 0;
    for (let i = 0; i < len; i++) {
      const white = Math.random() * 2 - 1;
      last = (last * 0.42) + (white * 0.58);
      const env = Math.exp(-i / (len * 0.24));
      data[i] = last * env;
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

  // Clean pitched tone with click-free attack & exponential release
  function tone(freq, dur, type, vol, delay, slideTo, attackMs) {
    if (vol <= 0.0005) return;
    const c = ensureCtx();
    if (!c) return;
    try {
      const t0 = c.currentTime + (delay || 0);
      const atk = Math.max(0.004, (attackMs || 8) / 1000);
      const osc = c.createOscillator();
      const g = c.createGain();
      osc.type = type || 'sine';
      osc.frequency.setValueAtTime(Math.max(45, freq), t0);
      if (slideTo) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, slideTo), t0 + dur);
      }
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + atk);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      osc.connect(g);
      g.connect(outNode(c));
      trackNode(osc);
      osc.start(t0);
      osc.stop(t0 + dur + 0.025);
    } catch (_e) {}
  }

  // Tactile wooden checker tap/slide (bandpass + gentle lowpass body)
  function woodTap(freq, q, dur, vol, delay) {
    if (vol <= 0.0005) return;
    const c = ensureCtx();
    if (!c) return;
    try {
      const t0 = c.currentTime + (delay || 0);
      const src = c.createBufferSource();
      src.buffer = getNoiseBuffer(c);
      const bp = c.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq, t0);
      bp.Q.setValueAtTime(q, t0);
      const lp = c.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(Math.min(2600, freq * 1.9), t0);
      const g = c.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(vol, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
      src.connect(bp);
      bp.connect(lp);
      lp.connect(g);
      g.connect(outNode(c));
      trackNode(src);
      src.start(t0);
      src.stop(t0 + dur + 0.015);
    } catch (_e) {}
  }

  function play(kind, meta) {
    const v = gainLevel();
    if (!v) return;
    const step = (meta && typeof meta.step === 'number') ? meta.step : 0;

    switch (kind) {
      // ---- Gameplay Sounds (Warm Wooden Checkers Craft) ----
      case 'move':
        if (!canPlay('move', 55)) return;
        woodTap(820, 3.0, 0.042, 0.25 * v, 0);
        tone(175, 0.068, 'triangle', 0.145 * v, 0, 108, 4);
        break;
      case 'king_move':
        if (!canPlay('move', 55)) return;
        woodTap(700, 2.7, 0.055, 0.26 * v, 0);
        tone(152, 0.085, 'triangle', 0.15 * v, 0, 96, 5);
        tone(304, 0.075, 'sine', 0.055 * v, 0.012, 240, 6);
        break;
      case 'capture':
        if (!canPlay('capture', 60)) return;
        // Distinct crisp double-wood snap
        woodTap(1220, 2.2, 0.055, 0.34 * v, 0);
        tone(265, 0.072, 'triangle', 0.17 * v, 0, 125, 3);
        woodTap(1620, 2.5, 0.045, 0.22 * v, 0.028);
        tone(440, 0.075, 'sine', 0.075 * v, 0.022, 290, 5);
        break;
      case 'capture_multi': {
        if (!canPlay('capture_multi', 80)) return;
        const lift = Math.min(step, 5) * 38;
        woodTap(1280 + lift, 2.4, 0.05, 0.31 * v, 0);
        tone(280 + lift, 0.068, 'triangle', 0.16 * v, 0, 140 + lift * 0.35, 3);
        tone(520 + lift, 0.07, 'sine', 0.072 * v, 0.02, 370 + lift * 0.35, 5);
        break;
      }
      case 'promote':
        if (!canPlay('promote', 140)) return;
        // Brief, dignified golden crown ascent (not a song)
        woodTap(980, 2.6, 0.05, 0.22 * v, 0);
        tone(392.0, 0.12, 'triangle', 0.105 * v, 0.02, null, 7);
        tone(523.25, 0.13, 'triangle', 0.115 * v, 0.085, null, 7);
        tone(659.25, 0.15, 'sine', 0.115 * v, 0.15, null, 8);
        tone(783.99, 0.28, 'sine', 0.125 * v, 0.215, null, 10);
        break;
      case 'select':
        if (!canPlay('select', 70)) return;
        tone(640, 0.026, 'sine', 0.032 * v, 0, 560, 4);
        break;
      case 'illegal':
        if (!canPlay('illegal', 150)) return;
        tone(178, 0.075, 'triangle', 0.08 * v, 0, 132, 5);
        tone(136, 0.085, 'triangle', 0.075 * v, 0.065, 102, 5);
        break;

      // ---- Game End Sounds (5 distinct restrained cues) ----
      case 'win':
        if (!canPlay('end', 250)) return;
        stopAll();
        tone(392.0, 0.13, 'triangle', 0.115 * v, 0, null, 8);
        tone(493.88, 0.13, 'triangle', 0.115 * v, 0.095, null, 8);
        tone(587.33, 0.15, 'triangle', 0.12 * v, 0.19, null, 8);
        tone(783.99, 0.34, 'sine', 0.135 * v, 0.29, null, 10);
        break;
      case 'loss':
        if (!canPlay('end', 250)) return;
        stopAll();
        tone(349.23, 0.17, 'triangle', 0.095 * v, 0, 329.63, 10);
        tone(293.66, 0.18, 'triangle', 0.095 * v, 0.14, 277.18, 10);
        tone(220.0, 0.34, 'sine', 0.105 * v, 0.285, 196.0, 12);
        break;
      case 'draw':
        if (!canPlay('end', 250)) return;
        stopAll();
        tone(440.0, 0.13, 'sine', 0.09 * v, 0, null, 9);
        tone(440.0, 0.13, 'sine', 0.082 * v, 0.145, null, 9);
        tone(392.0, 0.22, 'sine', 0.075 * v, 0.29, null, 10);
        break;
      case 'timeout':
        if (!canPlay('end', 250)) return;
        stopAll();
        tone(783.99, 0.095, 'triangle', 0.115 * v, 0, null, 5);
        tone(659.25, 0.095, 'triangle', 0.11 * v, 0.105, null, 5);
        tone(523.25, 0.10, 'triangle', 0.105 * v, 0.21, null, 6);
        tone(392.0, 0.25, 'sine', 0.105 * v, 0.32, 329.63, 8);
        break;
      case 'resign':
        if (!canPlay('end', 250)) return;
        stopAll();
        woodTap(680, 2.8, 0.06, 0.16 * v, 0);
        tone(311.13, 0.16, 'triangle', 0.09 * v, 0.03, 261.63, 8);
        tone(220.0, 0.28, 'sine', 0.09 * v, 0.18, 196.0, 10);
        break;

      // ---- UI Sounds (Soft & Non-fatiguing) ----
      case 'click':
        if (!canPlay('click', 45)) return;
        tone(540, 0.028, 'sine', 0.038 * v, 0, 460, 4);
        break;
      case 'menu_open':
      case 'nav':
        if (!canPlay('nav', 65)) return;
        tone(420, 0.042, 'sine', 0.038 * v, 0, 520, 5);
        break;
      case 'modal_close':
        if (!canPlay('modal_close', 65)) return;
        tone(490, 0.042, 'sine', 0.036 * v, 0, 370, 5);
        break;
      case 'confirm':
        if (!canPlay('confirm', 65)) return;
        tone(523.25, 0.05, 'triangle', 0.058 * v, 0, null, 5);
        tone(659.25, 0.075, 'sine', 0.065 * v, 0.045, null, 6);
        break;
      case 'back':
        if (!canPlay('back', 55)) return;
        tone(470, 0.038, 'sine', 0.036 * v, 0, 380, 4);
        break;
      case 'notify':
        if (!canPlay('notify', 180)) return;
        tone(659.25, 0.068, 'sine', 0.06 * v, 0, null, 6);
        tone(880.0, 0.095, 'sine', 0.05 * v, 0.075, null, 6);
        break;

      // ---- Online & Social Sounds ----
      case 'match_found':
        if (!canPlay('match_found', 260)) return;
        tone(523.25, 0.088, 'triangle', 0.105 * v, 0, null, 6);
        tone(659.25, 0.095, 'triangle', 0.105 * v, 0.085, null, 6);
        tone(783.99, 0.17, 'sine', 0.115 * v, 0.17, null, 8);
        break;
      case 'room_join':
        if (!canPlay('room_join', 180)) return;
        tone(493.88, 0.068, 'triangle', 0.08 * v, 0, null, 6);
        tone(659.25, 0.105, 'sine', 0.085 * v, 0.065, null, 6);
        break;
      case 'invite':
        if (!canPlay('invite', 320)) return;
        tone(740.0, 0.075, 'sine', 0.075 * v, 0, null, 6);
        tone(987.77, 0.115, 'sine', 0.07 * v, 0.09, null, 6);
        break;
      case 'invite_accept':
        if (!canPlay('invite_accept', 200)) return;
        tone(523.25, 0.075, 'triangle', 0.08 * v, 0, null, 6);
        tone(783.99, 0.12, 'sine', 0.082 * v, 0.07, null, 6);
        break;
      case 'invite_decline':
        if (!canPlay('invite_decline', 200)) return;
        tone(440.0, 0.075, 'sine', 0.06 * v, 0, 392.0, 6);
        tone(349.23, 0.11, 'sine', 0.055 * v, 0.075, 311.13, 6);
        break;
      case 'friend_accept':
        if (!canPlay('friend_accept', 220)) return;
        tone(587.33, 0.078, 'triangle', 0.075 * v, 0, null, 6);
        tone(880.0, 0.125, 'sine', 0.08 * v, 0.075, null, 6);
        break;
      case 'match_start':
        if (!canPlay('match_start', 240)) return;
        woodTap(900, 2.8, 0.048, 0.22 * v, 0);
        tone(440.0, 0.085, 'triangle', 0.095 * v, 0.02, null, 6);
        tone(659.25, 0.155, 'sine', 0.105 * v, 0.095, null, 7);
        break;
      case 'disconnect':
        if (!canPlay('disconnect', 380)) return;
        tone(330, 0.085, 'triangle', 0.07 * v, 0, 246, 6);
        tone(246, 0.13, 'sine', 0.06 * v, 0.08, 190, 7);
        break;
      case 'reconnect':
        if (!canPlay('reconnect', 380)) return;
        tone(392, 0.075, 'sine', 0.068 * v, 0, 523.25, 6);
        tone(523.25, 0.115, 'sine', 0.072 * v, 0.08, null, 6);
        break;
      case 'lowtime':
        if (cfg.lowTimeAlert && canPlay('lowtime', 920)) {
          woodTap(1650, 5.2, 0.028, 0.09 * v, 0);
          tone(860, 0.052, 'sine', 0.058 * v, 0, null, 4);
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
    } else if (ctx && ctx.state === 'suspended') {
      try { ctx.resume().catch(() => {}); } catch (_e) {}
    }
  }

  if (typeof root.addEventListener === 'function') {
    root.addEventListener('pointerdown', unlock, { passive: true });
    root.addEventListener('keydown', unlock, { passive: true });
    root.addEventListener('touchstart', unlock, { passive: true });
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
      if (!cfg.sfxOn || cfg.sfxMute) stopAll();
      save();
      return Object.assign({}, cfg);
    },
    play,
    stopAll,
    isEnabled: () => cfg.sfxOn && !cfg.sfxMute
  };
})(typeof window !== 'undefined' ? window : globalThis);
