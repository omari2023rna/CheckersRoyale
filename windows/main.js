const { app, BrowserWindow, Menu, dialog, ipcMain, nativeImage, safeStorage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// Fixed AppUserModelId ensures Windows taskbar displays the official icon properly
app.setAppUserModelId('com.checkersroyale.desktop');
app.setName('Checkers Royale');

// Allow only one running Checkers Royale process per operating-system user.
const hasSingleInstanceLock = app.requestSingleInstanceLock();
if (!hasSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    const existingWindow = BrowserWindow.getAllWindows().find((win) => !win.isDestroyed());
    if (!existingWindow) return;
    try {
      if (existingWindow.isMinimized()) existingWindow.restore();
      if (!existingWindow.isVisible()) existingWindow.show();
      existingWindow.focus();
      existingWindow.webContents.focus();
      dialog.showMessageBox(existingWindow, {
        type: 'info',
        title: 'Checkers Royale',
        message: 'اللعبة مفتوحة بالفعل.',
        detail: 'تم تفعيل نافذة Checkers Royale المفتوحة بدلاً من تشغيل نسخة ثانية.',
        buttons: ['موافق'],
        defaultId: 0,
        noLink: true
      }).catch((err) => logDiag('app:second-instance-dialog-error', err && err.message ? err.message : err));
    } catch (err) {
      logDiag('app:second-instance-error', err && err.message ? err.message : err);
    }
  });
}

// Pin userData to a stable per-user directory so portable EXE updates/restarts NEVER lose data
const PERSIST_DIR = path.join(app.getPath('appData'), 'CheckersRoyale2');
try {
  fs.mkdirSync(PERSIST_DIR, { recursive: true });
  app.setPath('userData', PERSIST_DIR);
} catch (_e) {}

const STATE_FILE = path.join(PERSIST_DIR, 'cr_state.json');
const DIAG_LOG_FILE = path.join(PERSIST_DIR, 'cr_diag.log');
const DIAG_MAX_BYTES = 64 * 1024;
const DIAG_VERBOSE = process.env.CR_DIAGNOSTICS === '1';
const ALLOWED_DIAG_TYPES = new Set([
  'ui:init',
  'ui:wired',
  'ui:screen',
  'ui:click',
  'ui:error',
  'ui:rejection',
  'preload:error'
]);
const ALLOWED_KEYS = new Set([
  'checkersRoyale.prefs.v2',
  'checkersRoyale.onboarding.v2',
  'checkersRoyale.session.v2'
]);
const SECRET_KEYS = new Set(['checkersRoyale.session.v2']);
const MAX_VALUE_LEN = 16384;

function sanitizeDiagText(input, maxLen = 240) {
  let s = String(input == null ? '' : input)
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer [redacted]')
    .replace(/("?(?:token|password|secret|authorization|cookie|email)"?\s*[:=]\s*)"?[^"\s,&}]{3,}"?/gi, '$1[redacted]')
    .trim();
  if (s.length > maxLen) s = s.slice(0, maxLen) + '...';
  return s;
}

function logDiag(event, detail = '') {
  try {
    fs.mkdirSync(PERSIST_DIR, { recursive: true });
    const line = `${new Date().toISOString()} [${sanitizeDiagText(event, 40)}] ${sanitizeDiagText(detail)}\n`;
    try {
      const st = fs.statSync(DIAG_LOG_FILE);
      if (st.size + Buffer.byteLength(line, 'utf8') > DIAG_MAX_BYTES) {
        const prev = fs.readFileSync(DIAG_LOG_FILE, 'utf8');
        const tail = prev.slice(Math.floor(prev.length / 2));
        fs.writeFileSync(DIAG_LOG_FILE, tail, { encoding: 'utf8', mode: 0o600 });
      }
    } catch (_statErr) {
      // File does not exist yet.
    }
    fs.appendFileSync(DIAG_LOG_FILE, line, { encoding: 'utf8', mode: 0o600 });
  } catch (_e) {
    // Diagnostics must never crash the game window.
  }
}

function getSafeRuntimeApiBase() {
  const raw = (process.env.CR_API_BASE || '').trim().replace(/\/$/, '');
  if (
    raw &&
    (raw.startsWith('https://') || raw.startsWith('http://localhost') || raw.startsWith('http://127.0.0.1'))
  ) {
    return raw;
  }
  return '';
}

process.on('uncaughtException', (err) => {
  logDiag('main:uncaughtException', err && err.message ? err.message : err);
});

process.on('unhandledRejection', (reason) => {
  logDiag('main:unhandledRejection', reason && reason.message ? reason.message : reason);
});

function readStateMap() {
  try {
    if (!fs.existsSync(STATE_FILE)) return {};
    const parsed = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
    return (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) ? parsed : {};
  } catch (_e) {
    return {};
  }
}

let writeTimer = null;
let writeDirty = false;
let writeInFlight = false;

function writeStateMapSync(map) {
  try {
    fs.mkdirSync(PERSIST_DIR, { recursive: true });
    const tmp = `${STATE_FILE}.tmp.${process.pid}`;
    fs.writeFileSync(tmp, JSON.stringify(map), { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, STATE_FILE);
    writeDirty = false;
    return true;
  } catch (_e) {
    return false;
  }
}

function flushStateAsync() {
  if (writeInFlight || !writeDirty) return;
  writeInFlight = true;
  writeDirty = false;
  const payload = JSON.stringify(stateCache);
  const tmp = `${STATE_FILE}.tmp.${process.pid}.${Date.now()}`;
  fs.promises.mkdir(PERSIST_DIR, { recursive: true })
    .then(() => fs.promises.writeFile(tmp, payload, { encoding: 'utf8', mode: 0o600 }))
    .then(() => fs.promises.rename(tmp, STATE_FILE))
    .catch(() => { writeDirty = true; })
    .finally(() => {
      writeInFlight = false;
      if (writeDirty) scheduleStateWrite(50);
    });
}

function scheduleStateWrite(delayMs = 120) {
  writeDirty = true;
  if (writeTimer) clearTimeout(writeTimer);
  writeTimer = setTimeout(() => {
    writeTimer = null;
    flushStateAsync();
  }, delayMs);
}

function flushStateSyncNow() {
  if (writeTimer) {
    clearTimeout(writeTimer);
    writeTimer = null;
  }
  if (writeDirty) writeStateMapSync(stateCache);
}

function encodeValue(key, value) {
  if (SECRET_KEYS.has(key)) {
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        return { enc: true, data: safeStorage.encryptString(value).toString('base64') };
      }
    } catch (_e) {}
  }
  return { enc: false, data: value };
}

function decodeValue(key, entry) {
  if (typeof entry === 'string') return entry;
  if (!entry || typeof entry !== 'object' || typeof entry.data !== 'string') return null;
  if (entry.enc) {
    try {
      if (safeStorage && safeStorage.isEncryptionAvailable()) {
        return safeStorage.decryptString(Buffer.from(entry.data, 'base64'));
      }
    } catch (_e) {
      return null;
    }
    return null;
  }
  return entry.data;
}

let stateCache = readStateMap();

function buildBootstrapPayload() {
  const store = {};
  for (const key of ALLOWED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(stateCache, key)) {
      const val = decodeValue(key, stateCache[key]);
      if (val !== null) store[key] = val;
    }
  }
  return {
    store,
    apiBase: getSafeRuntimeApiBase(),
    diagVerbose: DIAG_VERBOSE
  };
}

ipcMain.on('cr-store:bootstrap', (event) => {
  event.returnValue = buildBootstrapPayload();
});

ipcMain.on('cr-store:get', (event, key) => {
  if (typeof key !== 'string' || !ALLOWED_KEYS.has(key)) {
    event.returnValue = null;
    return;
  }
  event.returnValue = Object.prototype.hasOwnProperty.call(stateCache, key)
    ? decodeValue(key, stateCache[key])
    : null;
});

ipcMain.on('cr-store:set', (_event, key, value) => {
  if (typeof key !== 'string' || !ALLOWED_KEYS.has(key) || typeof value !== 'string' || value.length > MAX_VALUE_LEN) {
    return;
  }
  stateCache[key] = encodeValue(key, value);
  scheduleStateWrite(SECRET_KEYS.has(key) ? 0 : 120);
});

ipcMain.on('cr-store:remove', (_event, key) => {
  if (typeof key !== 'string' || !ALLOWED_KEYS.has(key)) {
    return;
  }
  delete stateCache[key];
  scheduleStateWrite(SECRET_KEYS.has(key) ? 0 : 120);
});

ipcMain.on('cr-diag:event', (_event, type, detail) => {
  if (typeof type !== 'string' || !ALLOWED_DIAG_TYPES.has(type)) return;
  if ((type === 'ui:screen' || type === 'ui:click') && !DIAG_VERBOSE) return;
  logDiag(type, detail);
});

function resolveAppIcon() {
  const candidates = process.platform === 'win32'
    ? [path.join(__dirname, 'icon.ico'), path.join(__dirname, 'icon.png')]
    : [path.join(__dirname, 'icon.png'), path.join(__dirname, 'icon.ico')];
  for (const p of candidates) {
    if (!fs.existsSync(p)) continue;
    const img = nativeImage.createFromPath(p);
    if (img && !img.isEmpty()) return { path: p, image: img };
  }
  return null;
}

function commitWindowsHitTestBounds(win) {
  if (process.platform !== 'win32' || win.isDestroyed() || win.isMinimized() || win.isMaximized() || win.isFullScreen()) {
    return;
  }
  // One-shot width -1/+1 recomposition forces Windows DWM/DirectComposition to sync
  // HWND hit-test bounds after transitioning from show:false -> visible.
  try {
    const b = win.getBounds();
    if (b && b.width > 420) {
      win.setBounds({ x: b.x, y: b.y, width: b.width - 1, height: b.height }, false);
      win.setBounds(b, false);
      logDiag('win:bounds-sync', `${b.width}x${b.height}`);
    }
  } catch (e) {
    logDiag('win:bounds-sync-err', e && e.message ? e.message : e);
  }
}

function focusGameSurface(win, reason) {
  if (!win || win.isDestroyed()) return;
  try {
    if (win.isVisible() && !win.isMinimized()) {
      win.focus();
      win.webContents.focus();
      if (DIAG_VERBOSE) logDiag('win:focus', reason);
    }
  } catch (e) {
    logDiag('win:focus-err', `${reason}: ${e && e.message ? e.message : e}`);
  }
}

function createWindow() {
  const resolvedIcon = resolveAppIcon();
  Menu.setApplicationMenu(null);

  logDiag(
    'app:start',
    `platform=${process.platform} arch=${process.arch} electron=${process.versions.electron || '?'} chrome=${process.versions.chrome || '?'}`
  );

  const win = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 420,
    minHeight: 620,
    show: false,
    backgroundColor: '#302E2B',
    title: 'Checkers Royale 2.0',
    icon: resolvedIcon ? resolvedIcon.image : undefined,
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
      backgroundThrottling: false
    }
  });

  if (resolvedIcon && process.platform === 'win32') {
    try { win.setIcon(resolvedIcon.image); } catch (_e) {
      try { win.setIcon(resolvedIcon.path); } catch (_e2) {}
    }
  }

  let readyToShow = false;
  let pageLoaded = false;
  let shownOnce = false;
  let fallbackShowTimer = null;

  const showWindowNow = (trigger) => {
    if (shownOnce || win.isDestroyed()) return;
    shownOnce = true;
    if (fallbackShowTimer) {
      clearTimeout(fallbackShowTimer);
      fallbackShowTimer = null;
    }
    win.show();
    commitWindowsHitTestBounds(win);
    focusGameSurface(win, trigger);
    logDiag('win:shown', `trigger=${trigger}`);
    if (process.env.CR_OPEN_DEVTOOLS === '1') {
      win.webContents.openDevTools({ mode: 'detach' });
    }
  };

  win.once('ready-to-show', () => {
    readyToShow = true;
    logDiag('win:ready-to-show', `pageLoaded=${pageLoaded}`);
    if (pageLoaded) {
      showWindowNow('ready+loaded');
    } else if (!fallbackShowTimer) {
      fallbackShowTimer = setTimeout(() => showWindowNow('ready-fallback'), 1500);
    }
  });

  win.webContents.once('did-finish-load', () => {
    pageLoaded = true;
    logDiag('win:did-finish-load', `readyToShow=${readyToShow}`);
    if (readyToShow) {
      showWindowNow('loaded+ready');
    } else if (!fallbackShowTimer) {
      fallbackShowTimer = setTimeout(() => showWindowNow('loaded-fallback'), 1500);
    } else {
      focusGameSurface(win, 'did-finish-load');
    }
  });

  // F11 toggles native desktop fullscreen without affecting the in-game controls.
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || input.key !== 'F11' || input.isAutoRepeat) return;
    event.preventDefault();
    try {
      win.setFullScreen(!win.isFullScreen());
      logDiag('win:fullscreen-toggle', win.isFullScreen() ? 'enabled' : 'disabled');
    } catch (err) {
      logDiag('win:fullscreen-error', err && err.message ? err.message : err);
    }
  });

  win.on('restore', () => focusGameSurface(win, 'restore'));
  win.on('focus', () => focusGameSurface(win, 'focus'));
  win.on('unresponsive', () => logDiag('win:unresponsive', 'renderer unresponsive'));
  win.on('responsive', () => logDiag('win:responsive', 'renderer responsive again'));
  win.on('closed', () => {
    if (fallbackShowTimer) {
      clearTimeout(fallbackShowTimer);
      fallbackShowTimer = null;
    }
  });

  win.webContents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
    logDiag('win:did-fail-load', `code=${errorCode} main=${isMainFrame} desc=${errorDescription}`);
  });

  win.webContents.on('preload-error', (_event, preloadPath, error) => {
    logDiag('win:preload-error', `${path.basename(String(preloadPath || ''))}: ${error && error.message ? error.message : error}`);
  });

  win.webContents.on('render-process-gone', (_event, details) => {
    logDiag('win:render-process-gone', `reason=${details && details.reason} exitCode=${details && details.exitCode}`);
  });

  win.webContents.on('console-message', (event, level, message, line, sourceId) => {
    // Electron 35 emits an Event object with level/message/lineNumber/sourceId; older builds pass positional args.
    const isObj = event && typeof event === 'object' && typeof event.level === 'string';
    const lvl = isObj
      ? ({ verbose: 0, debug: 0, info: 1, warning: 2, error: 3 }[event.level] ?? 1)
      : Number(level);
    const msg = isObj ? event.message : message;
    const ln = isObj ? (event.lineNumber ?? 0) : line;
    const srcRaw = isObj ? event.sourceId : sourceId;
    if (lvl >= 2) {
      const src = srcRaw ? path.basename(String(srcRaw)) : '';
      logDiag(lvl >= 3 ? 'renderer:error' : 'renderer:warn', `${src}:${ln} ${msg}`);
    }
  });

  // Never open arbitrary external URLs inside the game window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  const bundledPath = path.join(__dirname, 'assets', 'index.html');
  const fallbackPath = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'index.html');
  const targetPath = fs.existsSync(bundledPath) ? bundledPath : fallbackPath;
  logDiag('win:loadFile', `bundled=${targetPath === bundledPath}`);
  win.loadFile(targetPath).catch((err) => {
    logDiag('win:loadFile-reject', err && err.message ? err.message : err);
  });
}

app.whenReady().then(() => {
  if (!hasSingleInstanceLock) return;
  stateCache = readStateMap();
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  flushStateSyncNow();
});

app.on('window-all-closed', () => {
  flushStateSyncNow();
  if (process.platform !== 'darwin') app.quit();
});
