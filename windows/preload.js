const { contextBridge, ipcRenderer } = require('electron');

// Production HTTPS/WSS server URL override at runtime via CR_API_BASE (never overwrites build-time URL when empty)
const runtimeBase = (process.env.CR_API_BASE || '').trim().replace(/\/$/, '');
if (
  runtimeBase &&
  (runtimeBase.startsWith('https://') || runtimeBase.startsWith('http://localhost') || runtimeBase.startsWith('http://127.0.0.1'))
) {
  contextBridge.exposeInMainWorld('CR_API_BASE', runtimeBase);
}

// Bootstrap allowlisted store ONCE at startup so runtime reads/writes NEVER block the renderer thread
const ALLOWED_KEYS = new Set([
  'checkersRoyale.prefs.v2',
  'checkersRoyale.onboarding.v2',
  'checkersRoyale.session.v2'
]);
const cache = new Map();
try {
  const snap = ipcRenderer.sendSync('cr-store:bootstrap');
  if (snap && typeof snap === 'object') {
    for (const key of ALLOWED_KEYS) {
      if (Object.prototype.hasOwnProperty.call(snap, key) && typeof snap[key] === 'string') {
        cache.set(key, snap[key]);
      }
    }
  }
} catch (_e) {}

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
