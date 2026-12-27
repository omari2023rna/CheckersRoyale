'use strict';

// Real Electron automated button responsiveness test (runs on Windows 10/11 in GitHub Actions or locally with Electron).
// Sends genuine Chromium mouseDown/mouseUp input events with ZERO prior mouseMove immediately after screen transitions.

const { app, BrowserWindow, Menu, ipcMain } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ALLOWED_KEYS = new Set([
  'checkersRoyale.prefs.v2',
  'checkersRoyale.onboarding.v2',
  'checkersRoyale.session.v2'
]);
const memStore = new Map();
const diagEvents = [];
const fatalErrors = [];
const consoleErrors = [];

ipcMain.on('cr-store:bootstrap', (event) => {
  event.returnValue = {
    store: Object.fromEntries(memStore.entries()),
    apiBase: '',
    diagVerbose: true
  };
});
ipcMain.on('cr-store:get', (event, key) => {
  event.returnValue = ALLOWED_KEYS.has(key) && memStore.has(key) ? memStore.get(key) : null;
});
ipcMain.on('cr-store:set', (_event, key, value) => {
  if (ALLOWED_KEYS.has(key) && typeof value === 'string') memStore.set(key, value);
});
ipcMain.on('cr-store:remove', (_event, key) => {
  if (ALLOWED_KEYS.has(key)) memStore.delete(key);
});
ipcMain.on('cr-diag:event', (_event, type, detail) => {
  diagEvents.push({ type: String(type), detail: String(detail || '') });
  if (type === 'ui:error' || type === 'ui:rejection' || type === 'preload:error') {
    fatalErrors.push(`${type}: ${detail}`);
  }
});

function waitMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function commitWindowsHitTestBounds(win) {
  if (process.platform !== 'win32' || win.isDestroyed() || win.isMinimized() || win.isMaximized()) return;
  const b = win.getBounds();
  if (b && b.width > 420) {
    win.setBounds({ x: b.x, y: b.y, width: b.width - 1, height: b.height }, false);
    win.setBounds(b, false);
  }
}

async function exec(win, code) {
  return win.webContents.executeJavaScript(code, true);
}

async function waitFor(win, label, predicateCode, timeoutMs = 4000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const ok = await exec(win, `Boolean(${predicateCode})`);
    if (ok) return;
    await waitMs(40);
  }
  const snap = await exec(win, `({
    view: document.body.dataset.view,
    screen: document.body.dataset.screen,
    modals: Array.from(document.querySelectorAll('.modal.show')).map(m => m.id)
  })`);
  throw new Error(`Timeout waiting for ${label}; state=${JSON.stringify(snap)}`);
}

async function realClick(win, selector, description, assertCode, opts = {}) {
  await waitFor(win, `${description} visible`, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el || el.disabled) return false;
    el.scrollIntoView({ block: 'center', inline: 'center' });
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0;
  })()`);

  const target = await exec(win, `(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) return { err: 'missing' };
    const r = el.getBoundingClientRect();
    const cx = Math.round(r.left + r.width / 2);
    const cy = Math.round(r.top + r.height / 2);
    const hit = document.elementFromPoint(cx, cy);
    const hitOk = !!(hit && (hit === el || el.contains(hit)));
    return {
      cx, cy, width: Math.round(r.width), height: Math.round(r.height),
      hitOk,
      hitTag: hit ? hit.tagName : null,
      hitId: hit ? hit.id : null,
      hitClass: hit ? String(hit.className || '') : ''
    };
  })()`);

  assert.ok(!target.err, `${description}: target ${selector} missing`);
  assert.ok(
    target.hitOk,
    `${description}: elementFromPoint(${target.cx},${target.cy}) missed ${selector} (hit ${target.hitTag}#${target.hitId}.${target.hitClass})`
  );

  // Deliberately send mouseDown + mouseUp with ZERO preceding mouseMove to reproduce the real Windows bug!
  win.webContents.sendInputEvent({ type: 'mouseDown', x: target.cx, y: target.cy, button: 'left', clickCount: 1 });
  win.webContents.sendInputEvent({ type: 'mouseUp', x: target.cx, y: target.cy, button: 'left', clickCount: 1 });

  if (assertCode) {
    await waitFor(win, `${description} result`, assertCode, opts.timeoutMs || 4000);
  }
  console.log(`PASS click [${description}] (${target.cx},${target.cy}) zero-hover`);
}

async function run() {
  await app.whenReady();
  Menu.setApplicationMenu(null);

  const htmlPath = path.join(__dirname, 'assets', 'index.html');
  assert.ok(fs.existsSync(htmlPath), `Missing bundled HTML at ${htmlPath}`);

  const win = new BrowserWindow({
    width: 1120,
    height: 780,
    minWidth: 420,
    minHeight: 620,
    show: false,
    backgroundColor: '#302E2B',
    title: 'Checkers Royale 2.0 (Electron Test)',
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

  win.webContents.on('did-fail-load', (_e, code, desc, _url, isMain) => {
    if (isMain) fatalErrors.push(`did-fail-load: ${code} ${desc}`);
  });
  win.webContents.on('preload-error', (_e, p, err) => {
    fatalErrors.push(`preload-error: ${path.basename(String(p || ''))} ${err && err.message ? err.message : err}`);
  });
  win.webContents.on('render-process-gone', (_e, details) => {
    fatalErrors.push(`render-process-gone: ${details && details.reason}`);
  });
  win.webContents.on('unresponsive', () => {
    fatalErrors.push('window became unresponsive');
  });
  win.webContents.on('console-message', (event, level, message) => {
    const isObj = event && typeof event === 'object' && typeof event.level === 'string';
    const lvl = isObj ? ({ error: 3 }[event.level] ?? 1) : Number(level);
    const msg = isObj ? event.message : message;
    if (lvl >= 3) consoleErrors.push(String(msg));
  });

  let readyResolve;
  const readyPromise = new Promise((r) => { readyResolve = r; });
  let readyToShow = false;
  let loaded = false;
  const maybeShow = () => {
    if (readyToShow && loaded) {
      win.show();
      commitWindowsHitTestBounds(win);
      win.focus();
      win.webContents.focus();
      readyResolve();
    }
  };
  win.once('ready-to-show', () => { readyToShow = true; maybeShow(); });
  win.webContents.once('did-finish-load', () => { loaded = true; maybeShow(); });
  // Fallback if headless environment skips ready-to-show
  const showFallback = setTimeout(() => {
    if (loaded) {
      win.show();
      commitWindowsHitTestBounds(win);
      win.focus();
      win.webContents.focus();
      readyResolve();
    }
  }, 3000);

  await win.loadFile(htmlPath);
  await readyPromise;
  clearTimeout(showFallback);
  await waitMs(150);

  // Verify security boundaries stayed intact
  const envCheck = await exec(win, `({
    hasRequire: typeof window.require !== 'undefined',
    hasDesktopStore: !!(window.DesktopStore && typeof window.DesktopStore.get === 'function'),
    hasDesktopDiag: !!(window.DesktopDiag && typeof window.DesktopDiag.report === 'function'),
    screen: document.body.dataset.screen
  })`);
  assert.equal(envCheck.hasRequire, false, 'nodeIntegration must remain disabled');
  assert.equal(envCheck.hasDesktopStore, true, 'DesktopStore must be exposed by preload');
  assert.equal(envCheck.hasDesktopDiag, true, 'DesktopDiag must be exposed by preload');
  assert.equal(envCheck.screen, 's-main', 'Initial screen should be s-main');

  // Verify init & wiring milestones logged cleanly
  assert.ok(diagEvents.some((e) => e.type === 'ui:init'), 'Expected ui:init diagnostic event');
  assert.ok(diagEvents.some((e) => e.type === 'ui:wired'), 'Expected ui:wired diagnostic event');

  // First-launch onboarding modal -> Offline Setup
  await realClick(win, '#entryOfflineBtn', 'entryOfflineBtn', `document.body.dataset.screen === 's-offline' && !document.getElementById('entryChoiceModal').classList.contains('show')`);
  await realClick(win, '#s-offline [data-back]', 's-offline back', `document.body.dataset.screen === 's-main'`);

  // Main Menu -> Settings -> Language -> Country -> Privacy -> About -> Account -> Back
  await realClick(win, '#mSettings', 'mSettings', `document.body.dataset.screen === 's-settings'`);
  await realClick(win, '#btnOpenLangSelectFromSettings', 'open lang select', `document.body.dataset.screen === 's-lang-select'`);
  await realClick(win, '#langWideList button[data-l="en"]', 'select English', `document.documentElement.lang === 'en'`);
  await realClick(win, '#s-lang-select [data-back]', 'lang back', `document.body.dataset.screen === 's-settings'`);

  await realClick(win, '#btnOpenCountryFromSettings', 'open country', `document.body.dataset.screen === 's-country'`);
  await realClick(win, '#s-country [data-back]', 'country back', `document.body.dataset.screen === 's-settings'`);

  await realClick(win, '#btnOpenPrivacy', 'open privacy', `document.body.dataset.screen === 's-privacy'`);
  await realClick(win, '#s-privacy [data-back]', 'privacy back', `document.body.dataset.screen === 's-settings'`);

  await realClick(win, '#btnOpenAboutFromSettings', 'open about', `document.body.dataset.screen === 's-about'`);
  await realClick(win, '#s-about [data-back]', 'about back', `document.body.dataset.screen === 's-settings'`);

  await realClick(win, '#btnOpenAccountFromSettings', 'open account', `document.body.dataset.screen === 's-account'`);
  await realClick(win, '#linkToRegister', 'switch to register', `document.getElementById('authFormReg').style.display !== 'none'`);
  await realClick(win, '#linkRegToLogin', 'back to login', `document.getElementById('authFormLogin').style.display !== 'none'`);
  await realClick(win, '#linkToRecover', 'switch to recover', `document.getElementById('authFormRec').style.display !== 'none'`);
  await realClick(win, '#linkRecToLogin', 'recover back to login', `document.getElementById('authFormLogin').style.display !== 'none'`);
  await realClick(win, '#s-account [data-back]', 'account back', `document.body.dataset.screen === 's-settings'`);
  await realClick(win, '#s-settings [data-back]', 'settings back', `document.body.dataset.screen === 's-main'`);

  // Minimize + Restore round-trip followed immediately by zero-hover click
  win.minimize();
  await waitMs(250);
  win.restore();
  win.focus();
  win.webContents.focus();
  await waitMs(250);
  await realClick(win, '#mHow', 'mHow after restore', `document.body.dataset.screen === 's-how'`);
  await realClick(win, '#s-how [data-back]', 's-how back', `document.body.dataset.screen === 's-main'`);

  // Account FAB from main screen
  await realClick(win, '#accountFab', 'accountFab', `document.body.dataset.screen === 's-account'`);
  await realClick(win, '#s-account [data-back]', 'accountFab back', `document.body.dataset.screen === 's-main'`);

  // Online Hub button redirects logged-out user cleanly to s-account login form
  await realClick(win, '#mPlayOnline', 'mPlayOnline auth gate', `document.body.dataset.screen === 's-account' && document.getElementById('authFormLogin').style.display !== 'none'`);
  await realClick(win, '#s-account [data-back]', 'online auth gate back', `document.body.dataset.screen === 's-main'`);

  // Offline PvP match + real square clicks + live nav + exit modal
  await realClick(win, '#mPlayOffline', 'mPlayOffline', `document.body.dataset.screen === 's-offline'`);
  await realClick(win, '#s-offline [data-off-mode="pvp"]', 'select PvP mode', `document.querySelector('#s-offline [data-off-mode="pvp"]').classList.contains('on')`);
  await realClick(win, '#offColorChips [data-c="white"]', 'select white side', `document.querySelector('#offColorChips [data-c="white"]').classList.contains('on')`);
  await realClick(win, '#mStartOfflineMatch', 'start offline PvP', `document.body.dataset.view === 'game'`);
  await realClick(win, '.sq[aria-label="a3"]', 'select white piece a3', `window.__cr.state().selected && window.__cr.state().selected.r === 5`);
  await realClick(win, '.sq[aria-label="b4"]', 'move white piece to b4', `window.__cr.state().historyLen === 1`);
  await realClick(win, '#liveFirst', 'liveFirst', `window.__cr.state().viewIndex === 0`);
  await realClick(win, '#liveLast', 'liveLast', `window.__cr.state().viewIndex === null`);
  await realClick(win, '#exitBtn', 'exitBtn', `window.__cr.state().exitOpen === true`);
  await realClick(win, '#xStay', 'xStay', `window.__cr.state().exitOpen === false`);
  await realClick(win, '#exitBtn', 'exitBtn again', `window.__cr.state().exitOpen === true`);
  await realClick(win, '#xLeave', 'xLeave', `document.body.dataset.view === 'menu' && document.body.dataset.screen === 's-offline'`);
  await realClick(win, '#s-offline [data-back]', 's-offline back after leave', `document.body.dataset.screen === 's-main'`);

  assert.equal(fatalErrors.length, 0, `Fatal Electron/renderer errors: ${fatalErrors.join(' | ')}`);
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);

  console.log(`ALL_ELECTRON_ZERO_HOVER_BUTTON_TESTS_PASSED (diagEvents=${diagEvents.length})`);
  win.destroy();
  app.quit();
}

run().catch((err) => {
  console.error('ELECTRON_BUTTON_TEST_FAILED:', err && err.stack ? err.stack : err);
  if (fatalErrors.length) console.error('FATAL_ERRORS:', fatalErrors);
  if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors);
  app.exit(1);
});
