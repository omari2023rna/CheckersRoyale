const { app, BrowserWindow, Menu, ipcMain, nativeImage, safeStorage, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');

// Fixed AppUserModelId ensures Windows taskbar displays the official icon properly
app.setAppUserModelId('com.checkersroyale.desktop');
app.setName('Checkers Royale');

// Pin userData to a stable per-user directory so portable EXE updates/restarts NEVER lose data
const PERSIST_DIR = path.join(app.getPath('appData'), 'CheckersRoyale2');
try {
  fs.mkdirSync(PERSIST_DIR, { recursive: true });
  app.setPath('userData', PERSIST_DIR);
} catch (_e) {}

const STATE_FILE = path.join(PERSIST_DIR, 'cr_state.json');
const ALLOWED_KEYS = new Set([
  'checkersRoyale.prefs.v2',
  'checkersRoyale.onboarding.v2',
  'checkersRoyale.session.v2'
]);
const SECRET_KEYS = new Set(['checkersRoyale.session.v2']);
const MAX_VALUE_LEN = 16384;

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

function buildStoreSnapshot() {
  const snap = {};
  for (const key of ALLOWED_KEYS) {
    if (Object.prototype.hasOwnProperty.call(stateCache, key)) {
      const val = decodeValue(key, stateCache[key]);
      if (val !== null) snap[key] = val;
    }
  }
  return snap;
}

ipcMain.on('cr-store:bootstrap', (event) => {
  event.returnValue = buildStoreSnapshot();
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

function createWindow() {
  const resolvedIcon = resolveAppIcon();
  Menu.setApplicationMenu(null);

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

  win.once('ready-to-show', () => {
    win.show();
    win.focus();
    win.webContents.focus();
  });

  // Never open arbitrary external URLs inside the game window
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) shell.openExternal(url);
    return { action: 'deny' };
  });

  const bundledPath = path.join(__dirname, 'assets', 'index.html');
  const fallbackPath = path.join(__dirname, '..', 'app', 'src', 'main', 'assets', 'index.html');
  win.loadFile(fs.existsSync(bundledPath) ? bundledPath : fallbackPath);
}

app.whenReady().then(() => {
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
