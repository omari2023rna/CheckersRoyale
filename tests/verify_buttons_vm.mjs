import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';

const ROOT = process.cwd();
const APP_ASSETS = path.join(ROOT, 'app', 'src', 'main', 'assets');
const WIN_ASSETS = path.join(ROOT, 'windows', 'assets');

function walkFiles(dir, base = dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, base));
    else out.push(path.relative(base, full).replace(/\\/g, '/'));
  }
  return out.sort();
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

// 1. Verify exact SHA-256 parity between Android & Windows assets
const appFiles = walkFiles(APP_ASSETS);
const winFiles = walkFiles(WIN_ASSETS);
assert.deepEqual(winFiles, appFiles, 'Android and Windows asset file lists must match exactly');
for (const rel of appFiles) {
  assert.equal(
    sha256(path.join(WIN_ASSETS, rel)),
    sha256(path.join(APP_ASSETS, rel)),
    `Asset hash mismatch: ${rel}`
  );
}
console.log(`PASS asset parity (${appFiles.length} files SHA-256 identical)`);

// 2. Verify Electron security settings and diagnostics wiring stay intact
const winMain = fs.readFileSync(path.join(ROOT, 'windows', 'main.js'), 'utf8');
const winPreload = fs.readFileSync(path.join(ROOT, 'windows', 'preload.js'), 'utf8');
assert.ok(/contextIsolation:\s*true/.test(winMain), 'contextIsolation must stay true');
assert.ok(/nodeIntegration:\s*false/.test(winMain), 'nodeIntegration must stay false');
assert.ok(/sandbox:\s*true/.test(winMain), 'sandbox must stay true');
assert.ok(winMain.includes('commitWindowsHitTestBounds'), 'Windows DWM hit-test bounds commit helper required');
assert.ok(winMain.includes("win.webContents.on('did-fail-load'"), 'did-fail-load diagnostic required');
assert.ok(winMain.includes("win.webContents.on('preload-error'"), 'preload-error diagnostic required');
assert.ok(winMain.includes("win.webContents.on('render-process-gone'"), 'render-process-gone diagnostic required');
assert.ok(winPreload.includes("contextBridge.exposeInMainWorld('DesktopDiag'"), 'DesktopDiag bridge required');
assert.ok(!/process\.env\.CR_API_BASE/.test(winPreload), 'sandboxed preload must read apiBase from main bootstrap');
console.log('PASS Electron security & diagnostics invariants');

// 3. Extract and syntax-check all inline <script> blocks from windows/assets/index.html
const html = fs.readFileSync(path.join(WIN_ASSETS, 'index.html'), 'utf8');
const shellHtml = fs.readFileSync(path.join(ROOT, 'tools', 'shell.html'), 'utf8');
const scripts = [...html.matchAll(/<script[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
assert.ok(scripts.length >= 5, `Expected bundled scripts, found ${scripts.length}`);
scripts.forEach((src, i) => {
  new vm.Script(src, { filename: `bundle-script-${i}.js` });
});
console.log(`PASS script syntax check (${scripts.length} blocks)`);

// 4. Static HTML button integrity check on tools/shell.html
const idCounts = new Map();
for (const m of shellHtml.matchAll(/\bid="([^"]+)"/g)) {
  idCounts.set(m[1], (idCounts.get(m[1]) || 0) + 1);
}
const dupIds = [...idCounts.entries()].filter(([, c]) => c > 1);
assert.equal(dupIds.length, 0, `Duplicate HTML IDs: ${JSON.stringify(dupIds)}`);

const btnTags = [...shellHtml.matchAll(/<button\b([^>]*)>/gi)];
const btnsWithoutType = btnTags.filter((m) => !/\btype=/.test(m[1]));
assert.equal(btnsWithoutType.length, 0, 'Every <button> must declare an explicit type');
console.log(`PASS HTML integrity (${btnTags.length} buttons, 0 duplicate IDs, 0 missing types)`);

// Online match actions.
assert.ok(shellHtml.includes('id="resignBtn"') && shellHtml.indexOf('id="resignBtn"') < shellHtml.indexOf('id="topPlayer"'), 'Resign must be in the top bar');
assert.ok(!shellHtml.includes('class="mini-btn danger" id="resignBtn"'), 'Resign must not remain in the footer');
for (const id of ['playerActionsModal','playerActionsAddFriend','playerActionsOfferDraw','drawOfferModal','drawOfferAccept','drawOfferReject']) assert.ok(shellHtml.includes(`id="${id}"`), `Missing #${id}`);
const bundledJs = scripts.join('\n');
for (const token of ['openOpponentActions','/api/friends/request','match:draw_offer','match:draw_respond','openResignConfirm']) assert.ok(bundledJs.includes(token), `Missing client action ${token}`);
const hubSource = fs.readFileSync(path.join(ROOT, 'cloudflare', 'src', 'hubDO.js'), 'utf8');
for (const token of ['CREATE TABLE IF NOT EXISTS draw_offers','match:draw_offer','match:draw_respond',"finalizeMatchD1(this.env.DB, m.id, 0, 'agreement'"]) assert.ok(hubSource.includes(token), `Missing server action ${token}`);
console.log('PASS online match actions');

// 5. Minimal faithful DOM stub to execute the bundled Windows app and click buttons across all screens
function parseAttrs(str) {
  const attrs = {};
  for (const m of str.matchAll(/([a-zA-Z0-9_:-]+)(?:="([^"]*)")?/g)) {
    attrs[m[1]] = m[2] === undefined ? '' : m[2];
  }
  return attrs;
}

class FakeClassList {
  constructor(el) { this.el = el; }
  _set() { return new Set((this.el.className || '').split(/\s+/).filter(Boolean)); }
  _save(s) { this.el.className = [...s].join(' '); }
  add(...names) { const s = this._set(); names.forEach((n) => n && s.add(n)); this._save(s); }
  remove(...names) { const s = this._set(); names.forEach((n) => s.delete(n)); this._save(s); }
  contains(n) { return this._set().has(n); }
  toggle(n, force) {
    const s = this._set();
    const next = force === undefined ? !s.has(n) : Boolean(force);
    if (next) s.add(n); else s.delete(n);
    this._save(s);
    return next;
  }
}

function matchSimple(el, simple) {
  let s = simple.trim();
  if (!s) return true;
  let tag = null;
  const tagM = s.match(/^[a-zA-Z][a-zA-Z0-9-]*/);
  if (tagM) { tag = tagM[0].toUpperCase(); s = s.slice(tagM[0].length); }
  if (tag && el.tagName !== tag) return false;
  for (const idM of s.matchAll(/#([a-zA-Z0-9_-]+)/g)) {
    if (el.id !== idM[1]) return false;
  }
  for (const clsM of s.matchAll(/\.([a-zA-Z0-9_-]+)/g)) {
    if (!el.classList.contains(clsM[1])) return false;
  }
  for (const attrM of s.matchAll(/\[([^\]=]+)(?:=(?:"([^"]*)"|'([^']*)'|([^\]]+)))?\]/g)) {
    const k = attrM[1].trim();
    const v = attrM[2] ?? attrM[3] ?? attrM[4];
    if (!el.hasAttribute(k)) return false;
    if (v !== undefined && el.getAttribute(k) !== v) return false;
  }
  return true;
}

function matchesSel(el, sel) {
  return sel.split(',').some((part) => {
    const tokens = part.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length || !matchSimple(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentNode;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (cur && !matchSimple(cur, tokens[i])) cur = cur.parentNode;
      if (!cur) return false;
      cur = cur.parentNode;
    }
    return true;
  });
}

class FakeEl {
  constructor(tag, attrs = {}) {
    this.tagName = String(tag || 'DIV').toUpperCase();
    this.children = [];
    this.parentNode = null;
    this.attrs = {};
    this.style = { setProperty() {}, removeProperty() {}, getPropertyValue() { return ''; } };
    this.dataset = {};
    this.listeners = new Map();
    this.className = '';
    this.id = '';
    this.disabled = false;
    this.hidden = false;
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.scrollTop = 0;
    this.offsetHeight = 100;
    this.onclick = null;
    this.classList = new FakeClassList(this);
    for (const [k, v] of Object.entries(attrs)) this.setAttribute(k, v);
  }
  setAttribute(k, v) {
    const sv = String(v);
    this.attrs[k] = sv;
    if (k === 'id') this.id = sv;
    else if (k === 'class') this.className = sv;
    else if (k === 'disabled') this.disabled = true;
    else if (k === 'hidden') this.hidden = true;
    else if (k.startsWith('data-')) {
      const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      this.dataset[dk] = sv;
    }
  }
  getAttribute(k) {
    if (k === 'id') return this.id;
    if (k === 'class') return this.className;
    if (k.startsWith('data-')) {
      const dk = k.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
      return Object.prototype.hasOwnProperty.call(this.dataset, dk) ? this.dataset[dk] : null;
    }
    return Object.prototype.hasOwnProperty.call(this.attrs, k) ? this.attrs[k] : null;
  }
  hasAttribute(k) { return this.getAttribute(k) !== null; }
  removeAttribute(k) {
    delete this.attrs[k];
    if (k === 'disabled') this.disabled = false;
    if (k === 'hidden') this.hidden = false;
  }
  appendChild(ch) {
    if (!ch) return ch;
    if (ch.parentNode) {
      const idx = ch.parentNode.children.indexOf(ch);
      if (idx >= 0) ch.parentNode.children.splice(idx, 1);
    }
    ch.parentNode = this;
    this.children.push(ch);
    return ch;
  }
  append(...nodes) {
    for (const n of nodes) {
      if (typeof n === 'string') {
        const t = new FakeEl('#text');
        t.textContent = n;
        this.appendChild(t);
      } else {
        this.appendChild(n);
      }
    }
  }
  prepend(...nodes) {
    for (let i = nodes.length - 1; i >= 0; i--) {
      const n = nodes[i];
      const child = typeof n === 'string' ? Object.assign(new FakeEl('#text'), { textContent: n }) : n;
      if (child.parentNode) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx >= 0) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      this.children.unshift(child);
    }
  }
  replaceChildren(...nodes) {
    this.children = [];
    this.append(...nodes);
  }
  remove() {
    if (!this.parentNode) return;
    const idx = this.parentNode.children.indexOf(this);
    if (idx >= 0) this.parentNode.children.splice(idx, 1);
    this.parentNode = null;
  }
  contains(node) {
    let cur = node;
    while (cur) {
      if (cur === this) return true;
      cur = cur.parentNode;
    }
    return false;
  }
  closest(sel) {
    let cur = this;
    while (cur) {
      if (matchesSel(cur, sel)) return cur;
      cur = cur.parentNode;
    }
    return null;
  }
  querySelectorAll(sel) {
    const out = [];
    const walk = (n) => {
      for (const ch of n.children) {
        if (ch.tagName !== '#TEXT' && matchesSel(ch, sel)) out.push(ch);
        walk(ch);
      }
    };
    walk(this);
    return out;
  }
  querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  addEventListener(type, fn) {
    if (!this.listeners.has(type)) this.listeners.set(type, []);
    this.listeners.get(type).push(fn);
  }
  removeEventListener(type, fn) {
    const list = this.listeners.get(type);
    if (!list) return;
    const idx = list.indexOf(fn);
    if (idx >= 0) list.splice(idx, 1);
  }
  dispatchEvent(ev) {
    ev.target = ev.target || this;
    let stop = false;
    ev.stopPropagation = () => { stop = true; };
    ev.preventDefault = () => { ev.defaultPrevented = true; };
    const chain = [];
    let cur = this;
    while (cur) { chain.push(cur); cur = cur.parentNode; }
    for (let i = chain.length - 1; i >= 0 && !stop; i--) {
      const node = chain[i];
      for (const fn of (node.listeners.get(ev.type) || [])) fn.call(node, ev);
    }
    if (ev.type === 'click' && typeof this.onclick === 'function' && !stop) {
      this.onclick.call(this, ev);
    }
    for (let i = 1; i < chain.length && !stop; i++) {
      const node = chain[i];
      if (ev.type === 'click' && typeof node.onclick === 'function') node.onclick.call(node, ev);
    }
    return !ev.defaultPrevented;
  }
  click() {
    if (this.disabled) throw new Error(`Cannot click disabled element #${this.id}`);
    this.dispatchEvent({ type: 'click', bubbles: true });
  }
  focus() { doc.activeElement = this; }
  blur() { if (doc.activeElement === this) doc.activeElement = doc.body; }
  scrollIntoView() {}
  getBoundingClientRect() { return { left: 0, top: 0, width: 120, height: 40, right: 120, bottom: 40 }; }
  setPointerCapture() {}
  releasePointerCapture() {}
}

const voidTags = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr']);
const docEl = new FakeEl('html', { lang: 'en', dir: 'ltr' });
const bodyEl = new FakeEl('body');
docEl.appendChild(bodyEl);
const bodyMatch = shellHtml.match(/<body[^>]*>([\s\S]*?)<\/body>/i);
const stack = [bodyEl];
for (const m of (bodyMatch ? bodyMatch[1] : shellHtml).matchAll(/<!--[\s\S]*?-->|<\/([a-zA-Z0-9-]+)>|<([a-zA-Z0-9-]+)([^>]*)>/g)) {
  if (m[0].startsWith('<!--')) continue;
  if (m[1]) {
    const closeTag = m[1].toUpperCase();
    for (let i = stack.length - 1; i > 0; i--) {
      if (stack[i].tagName === closeTag) { stack.length = i; break; }
    }
  } else {
    const tag = m[2].toLowerCase();
    const el = new FakeEl(tag, parseAttrs(m[3] || ''));
    stack[stack.length - 1].appendChild(el);
    if (!voidTags.has(tag) && !m[3].trim().endsWith('/')) stack.push(el);
  }
}

const docListeners = new Map();
const doc = {
  documentElement: docEl,
  body: bodyEl,
  activeElement: bodyEl,
  hidden: false,
  getElementById(id) {
    const find = (n) => {
      if (n.id === id) return n;
      for (const ch of n.children) {
        const r = find(ch);
        if (r) return r;
      }
      return null;
    };
    return find(docEl);
  },
  querySelector(sel) { return docEl.querySelector(sel); },
  querySelectorAll(sel) { return docEl.querySelectorAll(sel); },
  createElement(tag) { return new FakeEl(tag); },
  createTextNode(t) { const el = new FakeEl('#text'); el.textContent = String(t); return el; },
  createDocumentFragment() { return new FakeEl('fragment'); },
  addEventListener(t, fn) {
    if (!docListeners.has(t)) docListeners.set(t, []);
    docListeners.get(t).push(fn);
  },
  removeEventListener() {},
  dispatchEvent() { return true; }
};

const store = new Map();
const diagLog = [];
const consoleErrors = [];
const fetchCalls = [];
const sandbox = {
  console: {
    log() {}, info() {}, warn() {},
    error: (...args) => consoleErrors.push(args.join(' '))
  },
  document: doc,
  navigator: { userAgent: 'Mozilla/5.0 Electron/35.0.0 Chrome/134.0.0.0', language: 'en-US' },
  location: { protocol: 'file:', href: 'file:///windows/assets/index.html', origin: 'null', search: '', hash: '' },
  localStorage: {
    getItem: (k) => store.has(k) ? store.get(k) : null,
    setItem: (k, v) => store.set(k, String(v)),
    removeItem: (k) => store.delete(k)
  },
  DesktopStore: {
    get: (k) => store.has(k) ? store.get(k) : null,
    set: (k, v) => { store.set(k, String(v)); return true; },
    remove: (k) => { store.delete(k); return true; }
  },
  DesktopDiag: {
    verbose: true,
    report: (type, detail) => { diagLog.push({ type, detail: String(detail || '') }); return true; }
  },
  fetch: async (url) => {
    const u = String(url);
    fetchCalls.push(u);
    if (u.includes('/api/auth/guest')) {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          token: 'guest-test-tok',
          user: { id: 'g1', username: 'GuestTest', isGuest: true, elo: 1000, country: 'US', wins: 0, losses: 0, draws: 0 }
        })
      };
    }
    return {
      ok: true,
      status: 200,
      json: async () => ({
        user: null, players: [], friends: [], incoming: [], outgoing: [],
        rooms: [], blocked: [], sessions: [], myRank: null, settings: {}
      })
    };
  },
  WebSocket: class { constructor() { this.readyState = 3; } send() {} close() {} },
  ResizeObserver: class { observe() {} disconnect() {} },
  Image: class { set src(_) {} },
  URL, URLSearchParams, Map, Set, WeakSet, WeakMap, Promise, Date, Math, JSON, RegExp, Error,
  Array, Object, String, Number, Boolean, parseInt, parseFloat, isNaN, isFinite,
  encodeURIComponent, decodeURIComponent, btoa, atob,
  setTimeout: () => 1,
  clearTimeout() {},
  setInterval: () => 1,
  clearInterval() {},
  requestAnimationFrame: (fn) => { fn(0); return 1; },
  cancelAnimationFrame() {},
  innerWidth: 1120,
  innerHeight: 780,
  devicePixelRatio: 1,
  addEventListener() {},
  removeEventListener() {},
  matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }),
  getComputedStyle: () => ({ getPropertyValue: () => '' })
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;

vm.createContext(sandbox);
scripts.forEach((src, i) => vm.runInContext(src, sandbox, { filename: `bundle-script-${i}.js` }));

const $ = (id) => doc.getElementById(id);
const clickId = (id, assertFn, label = id) => {
  const el = $(id);
  assert.ok(el, `Missing element #${id}`);
  el.click();
  if (assertFn) assert.ok(assertFn(), `Failed assertion after clicking #${label}`);
};

// Diagnostics milestones fired
assert.ok(diagLog.some((e) => e.type === 'ui:init'), 'Expected ui:init event from boot()');
assert.ok(diagLog.some((e) => e.type === 'ui:wired'), 'Expected ui:wired event from boot()');

// Test Entry Modal -> Offline Setup -> back
clickId('entryOfflineBtn', () => bodyEl.dataset.screen === 's-offline' && !$('entryChoiceModal').classList.contains('show'));
const pvpBtn = doc.querySelector('#s-offline [data-off-mode="pvp"]');
assert.ok(pvpBtn, 'Missing PvP mode button');
pvpBtn.click();
assert.ok(pvpBtn.classList.contains('on'), 'PvP chip should activate');
const whiteChip = doc.querySelector('#offColorChips [data-c="white"]');
assert.ok(whiteChip, 'Missing white color chip');
whiteChip.click();
clickId('mStartOfflineMatch', () => bodyEl.dataset.view === 'game');

// Move nav disabled before move 1, enabled after move 1
assert.equal($('liveFirst').disabled, true, 'liveFirst should be disabled before first move');
const sqFrom = doc.querySelector('.sq[aria-label="a3"]');
const sqTo = doc.querySelector('.sq[aria-label="b4"]');
assert.ok(sqFrom && sqTo, 'Expected board squares a3 and b4');
sqFrom.click();
assert.equal(sandbox.__cr.state().selected.r, 5);
sqTo.click();
assert.equal(sandbox.__cr.state().historyLen, 1);
// Live move nav (first / fwd / back / last) + fair-play guard prevents Game Review during active match
clickId('liveFirst', () => sandbox.__cr.state().viewIndex === 0);
clickId('liveFwd', () => sandbox.__cr.state().viewIndex === null);
clickId('liveBack', () => sandbox.__cr.state().viewIndex === 0);
clickId('liveLast', () => sandbox.__cr.state().viewIndex === null);
sandbox.__cr.openReview();
assert.equal(sandbox.__cr.state().reviewOpen, false, 'Fair-play guard must block Game Review during active match');

// Exit modal stay & leave
clickId('exitBtn', () => sandbox.__cr.state().exitOpen === true);
clickId('xStay', () => sandbox.__cr.state().exitOpen === false);
clickId('exitBtn', () => sandbox.__cr.state().exitOpen === true);
clickId('xLeave', () => bodyEl.dataset.view === 'menu' && bodyEl.dataset.screen === 's-offline');
doc.querySelector('#s-offline [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-main');

// Settings Hub, Languages (10), Country (197+), Privacy, About, Account, How to Play
clickId('mSettings', () => bodyEl.dataset.screen === 's-settings');
clickId('btnOpenLangSelectFromSettings', () => bodyEl.dataset.screen === 's-lang-select');
const langBtns = doc.querySelectorAll('#langWideList button[data-l]');
assert.equal(langBtns.length, 10, 'Expected 10 language buttons');
langBtns.find((b) => b.dataset.l === 'ar').click();
assert.equal(docEl.dir, 'rtl');
assert.equal(docEl.lang, 'ar');
langBtns.find((b) => b.dataset.l === 'en').click();
assert.equal(docEl.dir, 'ltr');
assert.equal(docEl.lang, 'en');
doc.querySelector('#s-lang-select [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-settings');

clickId('btnOpenCountryFromSettings', () => bodyEl.dataset.screen === 's-country');
assert.ok(doc.querySelectorAll('#countryList .country-item').length >= 190, 'Expected full country list');
doc.querySelector('#s-country [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-settings');

clickId('btnOpenPrivacy', () => bodyEl.dataset.screen === 's-privacy');
doc.querySelector('#s-privacy [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-settings');

clickId('btnOpenAboutFromSettings', () => bodyEl.dataset.screen === 's-about');
doc.querySelector('#s-about [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-settings');

clickId('btnOpenAccountFromSettings', () => bodyEl.dataset.screen === 's-account');
clickId('linkToRegister', () => $('authFormReg').style.display !== 'none');
clickId('linkRegToLogin', () => $('authFormLogin').style.display !== 'none');
clickId('linkToRecover', () => $('authFormRec').style.display !== 'none');
clickId('linkRecToLogin', () => $('authFormLogin').style.display !== 'none');
doc.querySelector('#s-account [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-settings');
doc.querySelector('#s-settings [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-main');

// Online Hub sub-screens
clickId('mHow', () => bodyEl.dataset.screen === 's-how');
doc.querySelector('#s-how [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-main');
clickId('accountFab', () => bodyEl.dataset.screen === 's-account');
doc.querySelector('#s-account [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-main');

// Logged-out Online button redirects to s-account; guest login unlocks Online Hub
clickId('mPlayOnline', () => bodyEl.dataset.screen === 's-account');
const guestBtn = $('btnGuest') || $('btnContinueGuest') || $('guestLoginBtn');
assert.ok(guestBtn, 'Expected guest login button on s-account');
guestBtn.click();
await Promise.resolve();
await Promise.resolve();
await Promise.resolve();
if (bodyEl.dataset.screen !== 's-online') {
  // Retry once in case async api() resolved on subsequent microtask
  await new Promise((r) => setImmediate(r));
}
assert.equal(bodyEl.dataset.screen, 's-online', 'Guest login should enter s-online');
clickId('openCasualRoomsBtn', () => bodyEl.dataset.screen === 's-casual-rooms');
clickId('openCreateRoomBtn', () => bodyEl.dataset.screen === 's-casual-room-create');
clickId('crCreateBackBtn', () => bodyEl.dataset.screen === 's-casual-rooms');
doc.querySelector('#s-casual-rooms [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-online');
clickId('openRankedMatchBtn', () => bodyEl.dataset.screen === 's-ranked');
clickId('btnOpenLeaderboard', () => bodyEl.dataset.screen === 's-leaderboard');
clickId('lbBackBtn', () => bodyEl.dataset.screen === 's-ranked');
doc.querySelector('#s-ranked [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-online');
clickId('openPlayFriendsBtn', () => bodyEl.dataset.screen === 's-play-friends');
clickId('pfAddFriendsBtn', () => bodyEl.dataset.screen === 's-add-friends');
clickId('afBackBtn', () => bodyEl.dataset.screen === 's-play-friends');
doc.querySelector('#s-play-friends [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-online');
clickId('openCasualMatchBtn', () => bodyEl.dataset.screen === 's-casual-match');
clickId('cmBackBtn', () => bodyEl.dataset.screen === 's-online');
doc.querySelector('#s-online [data-back]').click();
assert.equal(bodyEl.dataset.screen, 's-main');

assert.equal(consoleErrors.length, 0, `Unexpected console errors: ${consoleErrors.join(' | ')}`);
console.log(`ALL_VM_BUTTON_TESTS_PASSED (diag=${diagLog.length}, fetchCalls=${fetchCalls.length}, consoleErrors=0)`);
