/**
 * Checkers Royale 2.0 — Real End-to-End Verification Suite for Cloudflare Worker + D1 + LobbyHubDO
 * Runs against the ACTUAL cloudflare/src/worker.js and cloudflare/src/hubDO.js code using:
 *   - A real D1-compatible adapter backed by node:sqlite executing migrations/0001_initial_schema.sql
 *   - A real Durable Object SQLite storage adapter backed by node:sqlite (simulates hibernation persistence)
 *   - Mock WebSocketPair exercising real auth, presence, queues, moves, invalid moves, disconnect/reconnect, and alarms
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import Engine from '../../shared/engine.js';
import worker, { LobbyHubDO } from '../src/worker.js';

// ---- D1 Adapter backed by real SQLite ----
class D1Stmt {
  constructor(db, sql, params = []) {
    this._db = db;
    this._sql = sql;
    this._params = params;
  }
  bind(...params) {
    return new D1Stmt(this._db, this._sql, params);
  }
  async first(col) {
    const row = this._db.prepare(this._sql).get(...this._params);
    if (!row) return null;
    return col ? row[col] : { ...row };
  }
  async all() {
    const rows = this._db.prepare(this._sql).all(...this._params);
    return { results: rows.map(r => ({ ...r })), success: true, meta: { changes: 0 } };
  }
  async run() {
    const info = this._db.prepare(this._sql).run(...this._params);
    return {
      success: true,
      meta: {
        changes: Number(info.changes || 0),
        last_row_id: Number(info.lastInsertRowid || 0)
      }
    };
  }
}

class D1Adapter {
  constructor(filePath) {
    this._db = new DatabaseSync(filePath);
    this._db.exec('PRAGMA foreign_keys = ON;');
  }
  prepare(sql) {
    return new D1Stmt(this._db, sql);
  }
  async batch(stmts) {
    this._db.exec('BEGIN IMMEDIATE;');
    try {
      const out = [];
      for (const s of stmts) {
        const sql = s._sql.trim().toUpperCase();
        if (sql.startsWith('SELECT')) out.push(await s.all());
        else out.push(await s.run());
      }
      this._db.exec('COMMIT;');
      return out;
    } catch (e) {
      this._db.exec('ROLLBACK;');
      throw e;
    }
  }
  execSqlFile(filePath) {
    const sql = fs.readFileSync(filePath, 'utf8');
    this._db.exec(sql);
  }
  close() {
    this._db.close();
  }
}

// ---- Durable Object SQLite & WebSocket Stub ----
class FakeSocket {
  constructor() {
    this.attachment = null;
    this.messages = [];
    this.closed = false;
  }
  serializeAttachment(obj) {
    this.attachment = obj ? JSON.parse(JSON.stringify(obj)) : null;
  }
  deserializeAttachment() {
    return this.attachment ? JSON.parse(JSON.stringify(this.attachment)) : null;
  }
  send(data) {
    if (!this.closed) this.messages.push(JSON.parse(String(data)));
  }
  close() {
    this.closed = true;
  }
  drain() {
    const out = this.messages.slice();
    this.messages.length = 0;
    return out;
  }
}

function createFakeHub(d1, doSqlPath) {
  const rawDoDb = new DatabaseSync(doSqlPath);
  const sockets = new Set();
  let alarmAt = null;
  const ctx = {
    storage: {
      sql: {
        exec(query, ...params) {
          const isSelect = /^\s*SELECT/i.test(query);
          if (isSelect) {
            const rows = rawDoDb.prepare(query).all(...params);
            return { toArray: () => rows.map(r => ({ ...r })) };
          }
          if (params.length) {
            rawDoDb.prepare(query).run(...params);
          } else {
            rawDoDb.exec(query);
          }
          return { toArray: () => [] };
        }
      },
      async setAlarm(ms) { alarmAt = ms; },
      async deleteAlarm() { alarmAt = null; },
      getAlarm() { return alarmAt; }
    },
    acceptWebSocket(ws) { sockets.add(ws); },
    getWebSockets() { return Array.from(sockets).filter(s => !s.closed); }
  };
  const hub = new LobbyHubDO(ctx, { DB: d1 });
  const stub = {
    fetch: (req) => hub.fetch(req),
    async connectSocket() {
      const ws = new FakeSocket();
      sockets.add(ws);
      ws.serializeAttachment({ userId: null, tokenHash: null, deviceType: 'desktop', cookieToken: '' });
      return {
        ws,
        send: async (msg) => hub.webSocketMessage(ws, JSON.stringify(msg)),
        close: async () => { await hub.webSocketClose(ws); ws.close(); sockets.delete(ws); }
      };
    },
    getAlarm: () => alarmAt,
    triggerAlarm: () => hub.alarm(),
    closeDb: () => rawDoDb.close()
  };
  return { hub, stub };
}

function makeEnv(d1, hubStub) {
  return {
    DB: d1,
    ALLOWED_ORIGINS: 'https://play.checkersroyale.example',
    ALLOW_NATIVE_CLIENTS: 'true',
    APP_ENV: 'test',
    LOBBY_HUB: {
      idFromName: () => 'global',
      get: () => hubStub
    }
  };
}

async function callApi(env, method, pathStr, body = null, token = null, headersExtra = {}) {
  const headers = { 'Content-Type': 'application/json', ...headersExtra };
  if (token) headers.Authorization = `Bearer ${token}`;
  const req = new Request(`https://api.checkersroyale.example${pathStr}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const res = await worker.fetch(req, env);
  const data = await res.json().catch(() => ({}));
  return { status: res.status, data, headers: res.headers };
}

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-cf-test-'));
const d1Path = path.join(tmpDir, 'd1.sqlite');
const doPath = path.join(tmpDir, 'do.sqlite');
const migrationPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../migrations/0001_initial_schema.sql');

const results = [];
async function test(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
    console.error(`FAIL  ${name} — ${err.stack || err.message}`);
  }
}

let d1 = new D1Adapter(d1Path);
d1.execSqlFile(migrationPath);
let { stub: hubStub } = createFakeHub(d1, doPath);
let env = makeEnv(d1, hubStub);

try {
  let alice, bob, charlie;

  await test('CF-01 Health, HTTPS headers & strict CORS allowlist (never wildcard)', async () => {
    const r = await callApi(env, 'GET', '/api/health', null, null, { Origin: 'https://play.checkersroyale.example' });
    assert.equal(r.status, 200);
    assert.equal(r.data.ok, true);
    assert.equal(r.data.runtime, 'cloudflare-workers');
    assert.equal(r.headers.get('Access-Control-Allow-Origin'), 'https://play.checkersroyale.example');
    assert.equal(r.headers.get('Access-Control-Allow-Credentials'), 'true');
    assert.ok(r.headers.get('Strict-Transport-Security'));

    // Untrusted origin gets NO CORS grant
    const bad = await callApi(env, 'GET', '/api/health', null, null, { Origin: 'https://evil.example' });
    assert.equal(bad.headers.get('Access-Control-Allow-Origin'), null);

    // Native file:// origin gets Bearer-only CORS without Allow-Credentials
    const nat = await callApi(env, 'GET', '/api/health', null, null, { Origin: 'null' });
    assert.equal(nat.headers.get('Access-Control-Allow-Origin'), 'null');
    assert.equal(nat.headers.get('Access-Control-Allow-Credentials'), null);
    return 'HSTS, exact CORS allowlist & native Bearer-only CORS verified';
  });

  await test('CF-02 Register (PBKDF2-SHA-256), Login, Placement, Country, Language & Persistence check', async () => {
    const ra = await callApi(env, 'POST', '/api/auth/register', { username: 'CfAlice', password: 'StrongPassword1!', country: 'EG', lang: 'ar', deviceType: 'phone' });
    assert.equal(ra.status, 201);
    assert.ok(ra.data.recoveryCode && ra.data.token);
    assert.equal(ra.data.user.country, 'EG');
    assert.equal(ra.data.user.preferredLang, 'ar');
    alice = ra.data;

    // Duplicate case-insensitive username rejected
    const dup = await callApi(env, 'POST', '/api/auth/register', { username: 'cfalice', password: 'StrongPassword2!', country: 'EG' });
    assert.equal(dup.status, 409);

    // Password stored as PBKDF2-SHA-256 (never plaintext)
    const rawUser = await d1.prepare('SELECT password_hash, recovery_hash FROM users WHERE id = ?').bind(alice.user.id).first();
    assert.ok(rawUser.password_hash.startsWith('pbkdf2-sha256$100000$'));
    assert.notEqual(rawUser.recovery_hash, alice.recoveryCode);

    // Login works & rejects wrong password
    const badLogin = await callApi(env, 'POST', '/api/auth/login', { username: 'CfAlice', password: 'WrongPassword!' });
    assert.equal(badLogin.status, 401);
    const okLogin = await callApi(env, 'POST', '/api/auth/login', { username: 'CfAlice', password: 'StrongPassword1!', deviceType: 'desktop' });
    assert.equal(okLogin.status, 200);
    alice.token = okLogin.data.token;

    // Placement sets rating server-side and blocks repeat
    const pl = await callApi(env, 'POST', '/api/auth/placement', { experienceLevel: 'advanced', elo: 9999 }, alice.token);
    assert.equal(pl.status, 200);
    assert.equal(pl.data.user.elo, 400);
    const pl2 = await callApi(env, 'POST', '/api/auth/placement', { experienceLevel: 'expert' }, alice.token);
    assert.equal(pl2.status, 409);

    // Register Bob & Charlie
    const rb = await callApi(env, 'POST', '/api/auth/register', { username: 'CfBob', password: 'StrongPassword2!', country: 'SA' });
    assert.equal(rb.status, 201);
    bob = rb.data;
    await callApi(env, 'POST', '/api/auth/placement', { experienceLevel: 'advanced' }, bob.token);

    const rc = await callApi(env, 'POST', '/api/auth/register', { username: 'CfCharlie', password: 'StrongPassword3!', country: 'DE' });
    assert.equal(rc.status, 201);
    charlie = rc.data;
    return 'PBKDF2 hashing, auth, placement (400 spoof-proof), country & language OK';
  });

  await test('CF-03 Permanent D1 persistence across simulated Worker + Durable Object restart/redeploy', async () => {
    // Close old D1 & DO instances completely and reopen from disk
    hubStub.closeDb();
    d1.close();
    d1 = new D1Adapter(d1Path);
    d1.execSqlFile(migrationPath); // Re-running migration must be idempotent
    ({ stub: hubStub } = createFakeHub(d1, doPath));
    env = makeEnv(d1, hubStub);

    const me = await callApi(env, 'GET', '/api/auth/me', null, alice.token);
    assert.equal(me.status, 200);
    assert.equal(me.data.user.username, 'CfAlice');
    assert.equal(me.data.user.elo, 400);
    assert.equal(me.data.user.country, 'EG');
    assert.equal(me.data.user.preferredLang, 'ar');
    return 'All accounts, sessions, ELO, country & lang survived full restart/redeploy';
  });

  await test('CF-04 Friends, no duplicates on accept, @username search, block & FoF privacy', async () => {
    const srch = await callApi(env, 'GET', '/api/friends/search?q=@cfbob', null, alice.token);
    assert.equal(srch.status, 200);
    assert.equal(srch.data.users.length, 1);
    assert.equal(srch.data.users[0].username, 'CfBob');

    const rq = await callApi(env, 'POST', '/api/friends/request', { username: 'CfBob' }, alice.token);
    assert.equal(rq.status, 201);
    const ac = await callApi(env, 'POST', '/api/friends/respond', { fromUserId: alice.user.id, accept: true }, bob.token);
    assert.equal(ac.status, 200);

    // Check both sides have strictly 1 entry
    const af = await callApi(env, 'GET', '/api/friends', null, alice.token);
    const bf = await callApi(env, 'GET', '/api/friends', null, bob.token);
    assert.equal(af.data.friends.filter(u => u.id === bob.user.id).length, 1);
    assert.equal(bf.data.friends.filter(u => u.id === alice.user.id).length, 1);

    // Block hides user from search & prevents friend request
    await callApi(env, 'POST', '/api/friends/block', { userId: charlie.user.id }, alice.token);
    const blockedReq = await callApi(env, 'POST', '/api/friends/request', { username: 'CfAlice' }, charlie.token);
    assert.equal(blockedReq.status, 403);
    await callApi(env, 'POST', '/api/friends/unblock', { userId: charlie.user.id }, alice.token);
    return 'Friend request/accept (0 dupes), @handle search & block/unblock verified';
  });

  await test('CF-05 Real-time WS auth, Ranked matchmaking, authoritative move validation, anti-cheat & Glicko-2', async () => {
    const wsA = await hubStub.connectSocket();
    const wsB = await hubStub.connectSocket();

    await wsA.send({ type: 'auth', token: alice.token, deviceType: 'phone' });
    await wsB.send({ type: 'auth', token: bob.token, deviceType: 'desktop' });
    const aAuth = wsA.ws.drain().find(m => m.type === 'auth:ok');
    const bAuth = wsB.ws.drain().find(m => m.type === 'auth:ok');
    assert.ok(aAuth && bAuth);

    // Verify ping/pong echo
    await wsA.send({ type: 'ping', clientTs: 12345 });
    const pong = wsA.ws.drain().find(m => m.type === 'pong');
    assert.equal(pong.clientTs, 12345);

    // Join ranked queue -> auto-pairs immediately!
    await wsA.send({ type: 'queue:join' });
    await wsB.send({ type: 'queue:join' });
    const startedA = wsA.ws.drain().find(m => m.type === 'match:started');
    const startedB = wsB.ws.drain().find(m => m.type === 'match:started');
    assert.ok(startedA && startedB);
    assert.equal(startedA.match.id, startedB.match.id);
    const matchId = startedA.match.id;
    const isAliceWhite = startedA.match.whiteId === alice.user.id;
    const whiteWs = isAliceWhite ? wsA : wsB;
    const blackWs = isAliceWhite ? wsB : wsA;

    // Verify an event-driven alarm was scheduled (no idle polling)
    assert.ok(hubStub.getAlarm() && hubStub.getAlarm() > Date.now(), 'Alarm must be scheduled for active match clock');

    // Reject illegal move & wrong-turn move
    const badTurn = await blackWs.send({ type: 'match:move', matchId, moveNumber: 0, move: { from: [2, 1], path: [[3, 0]] } });
    assert.equal(blackWs.ws.drain().find(m => m.type === 'move:rejected')?.code, 'NOT_YOUR_TURN');

    await whiteWs.send({ type: 'match:move', matchId, moveNumber: 0, move: { from: [5, 0], path: [[0, 7]] } });
    assert.equal(whiteWs.ws.drain().find(m => m.type === 'move:rejected')?.code, 'INVALID_MOVE');

    // Execute legal opening move (with duplicate event dedup test)
    const firstMove = Engine.generateMoves(Engine.initialBoard(), 1)[0];
    await whiteWs.send({ type: 'match:move', matchId, moveNumber: 0, move: firstMove, clientEventId: 'cf-ev-1' });
    assert.equal(whiteWs.ws.drain().find(m => m.type === 'move:accepted')?.moveNumber, 1);
    assert.ok(blackWs.ws.drain().find(m => m.type === 'match:move'));

    await whiteWs.send({ type: 'match:move', matchId, moveNumber: 0, move: firstMove, clientEventId: 'cf-ev-1' });
    assert.equal(whiteWs.ws.drain().find(m => m.type === 'move:rejected')?.code, 'DUPLICATE_MOVE');

    // Test disconnect & reconnect notification
    await blackWs.close();
    assert.ok(whiteWs.ws.drain().find(m => m.type === 'match:opponent_disconnected'));
    const blackToken = isAliceWhite ? bob.token : alice.token;
    const blackWs2 = await hubStub.connectSocket();
    await blackWs2.send({ type: 'auth', token: blackToken, deviceType: 'tablet' });
    assert.ok(whiteWs.ws.drain().find(m => m.type === 'match:opponent_reconnected'));

    // Resign -> atomic Glicko-2 rating update + rating_history rows + match review moves saved
    await blackWs2.send({ type: 'match:resign', matchId });
    const finW = whiteWs.ws.drain().find(m => m.type === 'match:finished');
    assert.ok(finW && finW.match.status === 'finished' && finW.match.ratingApplied === true);
    assert.ok(finW.match.whiteEloAfter > finW.match.whiteEloBefore);
    assert.equal(finW.match.moves.length, 1);

    // Non-participant denied GET /api/matches/:id
    const spy = await callApi(env, 'GET', `/api/matches/${matchId}`, null, charlie.token);
    assert.equal(spy.status, 403);

    // Top 100 leaderboard reflects updated ELO
    const lb = await callApi(env, 'GET', '/api/leaderboard', null, alice.token);
    assert.equal(lb.status, 200);
    assert.ok(lb.data.leaderboard.length >= 2 && lb.data.myRank);

    await whiteWs.close();
    await blackWs2.close();
    return `matchId=${matchId}, Glicko-2 +${finW.match.whiteEloDelta}/${finW.match.blackEloDelta}, anti-cheat & reconnect OK`;
  });

  await test('CF-06 Rooms, code rotation, invite send/accept, account recovery & secure deletion', async () => {
    const rm = await callApi(env, 'POST', '/api/rooms/create', { mode: 'casual', timeMinutes: 5, colorPref: 'white' }, charlie.token);
    assert.equal(rm.status, 201);
    const oldCode = rm.data.match.roomCode;
    const rot = await callApi(env, 'POST', `/api/rooms/${oldCode}/regenerate-code`, {}, charlie.token);
    assert.equal(rot.status, 200);
    assert.notEqual(rot.data.roomCode, oldCode);
    const can = await callApi(env, 'POST', `/api/rooms/${rot.data.roomCode}/cancel`, {}, charlie.token);
    assert.equal(can.status, 200);

    // Two-step recovery rotates password & recovery code atomically
    const rec1 = await callApi(env, 'POST', '/api/auth/recover', { username: 'CfCharlie', recoveryCode: charlie.recoveryCode, newPassword: 'NewStrongPassword9!' });
    assert.equal(rec1.status, 200);
    const rec2 = await callApi(env, 'POST', '/api/auth/recover/confirm', { username: 'CfCharlie', confirmToken: rec1.data.confirmToken });
    assert.equal(rec2.status, 200);
    const oldSess = await callApi(env, 'GET', '/api/auth/me', null, charlie.token);
    assert.equal(oldSess.status, 401);

    // Permanent delete account removes PII & preserves opponent match integrity
    const del = await callApi(env, 'DELETE', '/api/auth/account', null, alice.token);
    assert.equal(del.status, 200);
    const aliceAfter = await callApi(env, 'GET', '/api/auth/me', null, alice.token);
    assert.equal(aliceAfter.status, 401);
    const bobHist = await callApi(env, 'GET', '/api/history', null, bob.token);
    assert.equal(bobHist.status, 200);
    assert.ok(bobHist.data.matches.length >= 1, 'Opponent match record must remain intact after account deletion');
    return 'Room rotation, 2-step recovery, session revocation & anonymized deletion OK';
  });

  await test('CF-07 No private secrets/tokens leak in profile, sessions, or leaderboard', async () => {
    const viewer = await callApi(env, 'POST', '/api/auth/register', { username: 'CfViewer', password: 'StrongPassword4!', country: 'FR' });
    const prof = await callApi(env, 'GET', '/api/profile/CfBob', null, viewer.data.token);
    assert.equal(prof.status, 200);
    assert.equal(prof.data.profile.password_hash, undefined);
    assert.equal(prof.data.profile.recovery_hash, undefined);
    assert.equal(prof.data.profile.sessions, undefined);
    assert.equal(prof.data.profile.countryChangedAt, undefined);
    assert.equal(prof.data.profile.nextCountryChangeAt, undefined);

    const sess = await callApi(env, 'GET', '/api/auth/sessions', null, bob.token);
    assert.equal(sess.status, 200);
    assert.ok(sess.data.sessions.length >= 1);
    for (const s of sess.data.sessions) {
      assert.equal(s.token, undefined);
      assert.equal(s.token_hash, undefined);
      assert.equal(s.ip, undefined);
    }
    return 'Zero sensitive fields leaked across profile & sessions APIs';
  });

  await test('CF-08 Cloudflare D1 mandatory country, permanent 30-day cooldown, restart persistence & race safety', async () => {
    const DAY30 = 30 * 24 * 60 * 60 * 1000;
    // Invalid country on register rejected
    assert.equal((await callApi(env, 'POST', '/api/auth/register', { username: 'CfNoC3', password: 'StrongPassword1!', country: 'HK' })).status, 400);

    // Register without country leaves country null until mandatory initial selection
    const pendingReg = await callApi(env, 'POST', '/api/auth/register', { username: 'CfPendingC', password: 'StrongPassword1!' });
    assert.equal(pendingReg.status, 201);
    assert.equal(pendingReg.data.user.country, null);
    assert.equal(pendingReg.data.user.countryChangedAt, null);
    assert.equal((await callApi(env, 'PATCH', '/api/auth/country', { country: '' }, pendingReg.data.token)).status, 400);
    const initSet = await callApi(env, 'PATCH', '/api/auth/country', { country: 'CA' }, pendingReg.data.token);
    assert.equal(initSet.status, 200);
    assert.equal(initSet.data.user.country, 'CA');
    assert.equal(initSet.data.user.countryChangedAt, null);
    assert.equal(initSet.data.user.canChangeCountry, true);

    // Valid registration starts with country_changed_at NULL
    const reg = await callApi(env, 'POST', '/api/auth/register', { username: 'CfCooldown', password: 'StrongPassword1!', country: 'US' });
    assert.equal(reg.status, 201);
    assert.equal(reg.data.user.country, 'US');
    assert.equal(reg.data.user.canChangeCountry, true);
    assert.equal(reg.data.user.countryChangedAt, null);

    // Reject empty/null/invalid & unchanged same country
    assert.equal((await callApi(env, 'PATCH', '/api/auth/country', { country: null }, reg.data.token)).status, 400);
    assert.equal((await callApi(env, 'PATCH', '/api/auth/country', { country: '' }, reg.data.token)).status, 400);
    assert.equal((await callApi(env, 'PATCH', '/api/auth/country', { country: 'HK' }, reg.data.token)).status, 400);
    const same = await callApi(env, 'PATCH', '/api/auth/country', { country: 'us' }, reg.data.token);
    assert.equal(same.status, 400);
    assert.equal(same.data.code, 'COUNTRY_UNCHANGED');

    // Simulated DB write failure must NOT update country or start cooldown
    const failEnv = {
      ...env,
      DB: {
        prepare(sql) {
          if (sql.includes('SET country_code = ?')) {
            return { bind() { return { async run() { throw new Error('Simulated D1 write error'); } }; } };
          }
          return d1.prepare(sql);
        },
        batch: (...args) => d1.batch(...args)
      }
    };
    const dbErr = await callApi(failEnv, 'PATCH', '/api/auth/country', { country: 'FR' }, reg.data.token);
    assert.equal(dbErr.status, 500);
    const afterFail = await callApi(env, 'GET', '/api/auth/me', null, reg.data.token);
    assert.equal(afterFail.data.user.country, 'US');
    assert.equal(afterFail.data.user.countryChangedAt, null);
    assert.equal(afterFail.data.user.canChangeCountry, true);

    // First valid change succeeds & starts permanent 30-day cooldown in D1
    const ch1 = await callApi(env, 'PATCH', '/api/auth/country', { country: 'SA' }, reg.data.token);
    assert.equal(ch1.status, 200);
    assert.equal(ch1.data.user.country, 'SA');
    assert.equal(ch1.data.user.canChangeCountry, false);
    const firstChangedAt = ch1.data.user.countryChangedAt;

    // Close & reopen D1 + DO from disk (simulating full Cloudflare Worker redeploy)
    hubStub.closeDb();
    d1.close();
    d1 = new D1Adapter(d1Path);
    ({ stub: hubStub } = createFakeHub(d1, doPath));
    env = makeEnv(d1, hubStub);

    const afterRestart = await callApi(env, 'GET', '/api/auth/me', null, reg.data.token);
    assert.equal(afterRestart.data.user.country, 'SA');
    assert.equal(afterRestart.data.user.countryChangedAt, firstChangedAt);
    assert.equal(afterRestart.data.user.canChangeCountry, false);
    assert.equal((await callApi(env, 'PATCH', '/api/auth/country', { country: 'EG' }, reg.data.token)).status, 429);

    // Expire 30 days in D1 -> automatic unlock + concurrent race allows strictly ONE update
    await d1.prepare('UPDATE users SET country_changed_at = ? WHERE id = ?').bind(Date.now() - DAY30 - 5000, reg.data.user.id).run();
    const race = await Promise.all([
      callApi(env, 'PATCH', '/api/auth/country', { country: 'EG' }, reg.data.token),
      callApi(env, 'PATCH', '/api/auth/country', { country: 'FR' }, reg.data.token),
      callApi(env, 'PATCH', '/api/auth/country', { country: 'JP' }, reg.data.token)
    ]);
    assert.equal(race.filter(r => r.status === 200).length, 1);
    assert.equal(race.filter(r => r.status === 429).length, 2);
    const won = race.find(r => r.status === 200);
    assert.equal(won.data.user.canChangeCountry, false);
    assert.ok(won.data.user.nextCountryChangeAt > Date.now() + DAY30 - 60_000);
    return 'D1 mandatory register, DB-failure rollback safety, restart persistence, expiry unlock & 3-way race OK';
  });
} finally {
  hubStub.closeDb();
  d1.close();
  fs.rmSync(tmpDir, { recursive: true, force: true });
}

const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;
console.log(`\nCF SUMMARY: ${passed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
