const { contextBridge, ipcRenderer } = require('electron');

// Bootstrap allowlisted store + runtime config ONCE from main process
// so sandboxed preload never depends on restricted process.env shims.
const ALLOWED_KEYS = new Set([
  'checkersRoyale.prefs.v2',
  'checkersRoyale.onboarding.v2',
  'checkersRoyale.session.v2'
]);
const ALLOWED_DIAG_TYPES = new Set([
  'ui:init',
  'ui:wired',
  'ui:screen',
  'ui:click',
  'ui:error',
  'ui:rejection',
  'preload:error'
]);
const cache = new Map();
let runtimeBase = '';
let diagVerbose = false;

function reportDiag(type, detail) {
  if (typeof type !== 'string' || !ALLOWED_DIAG_TYPES.has(type)) return false;
  if ((type === 'ui:screen' || type === 'ui:click') && !diagVerbose) return false;
  try {
    const safe = String(detail == null ? '' : detail).slice(0, 240);
    ipcRenderer.send('cr-diag:event', type, safe);
    return true;
  } catch (_e) {
    return false;
  }
}

try {
  const payload = ipcRenderer.sendSync('cr-store:bootstrap');
  if (payload && typeof payload === 'object') {
    const store = (payload.store && typeof payload.store === 'object') ? payload.store : payload;
    for (const key of ALLOWED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(store, key) && typeof store[key] === 'string') {
        cache.set(key, store[key]);
      }
    }
    if (typeof payload.apiBase === 'string') {
      const candidate = payload.apiBase.trim().replace(/\/$/, '');
      if (
        candidate &&
        (candidate.startsWith('https://') || candidate.startsWith('http://localhost') || candidate.startsWith('http://127.0.0.1'))
      ) {
        runtimeBase = candidate;
      }
    }
    diagVerbose = payload.diagVerbose === true;
  }
} catch (err) {
  reportDiag('preload:error', err && err.message ? err.message : err);
}

// Production HTTPS/WSS server URL override at runtime (never overwrites build-time URL when empty)
if (runtimeBase) {
  contextBridge.exposeInMainWorld('CR_API_BASE', runtimeBase);
}

// Persistent, non-blocking allowlisted desktop storage (survives portable EXE restarts & path changes)
contextBridge.exposeInMainWorld('DesktopStore', {
  get: (key) => {
    const k = String(key || '');
    return cache.has(k) ? cache.get(k) : null;
  },
  set: (key, value) => {
    const k = String(key || '');
    if (!ALLOWED_KEYS.has(k)) return false;
    const v = String(value ?? '');
    if (v.length > 16384) return false;
    cache.set(k, v);
    ipcRenderer.send('cr-store:set', k, v);
    return true;
  },
  remove: (key) => {
    const k = String(key || '');
    if (!ALLOWED_KEYS.has(k)) return false;
    cache.delete(k);
    ipcRenderer.send('cr-store:remove', k);
    return true;
  }
});

// Minimal non-sensitive diagnostics bridge for Electron main log (no user data, tokens, or secrets)
contextBridge.exposeInMainWorld('DesktopDiag', {
  verbose: diagVerbose,
  report: reportDiag
});
