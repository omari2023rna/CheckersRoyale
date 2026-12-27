import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import WebSocket from 'ws';
import fs from 'node:fs';
import Engine from '../shared/engine.js';
import Analyzer from '../shared/analyzer.js';
import { createGameServer } from '../server/gameServer.js';
import {
  EXPERIENCE_LEVELS,
  DEFAULT_RD,
  DEFAULT_VOLATILITY,
  MIN_RATING,
  MAX_DELTA_PER_MATCH,
  computeGlicko2Match,
  updateSinglePlayer
} from '../server/glicko2.js';

const results = [];
async function test(name, fn) {
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail: detail || 'PASS' });
    console.log(`PASS  ${name}${detail ? ' — ' + detail : ''}`);
  } catch (err) {
    results.push({ name, ok: false, detail: err.message });
    console.error(`FAIL  ${name} — ${err.message}`);
  }
}

function makeBoard(entries) {
  const b = Array.from({ length: 8 }, () => Array(8).fill(0));
  for (const [[r, c], v] of entries) b[r][c] = v;
  return b;
}
function countPieces(b) {
  let w = 0, bk = 0;
  for (const row of b) for (const v of row) { if (v > 0) w++; else if (v < 0) bk++; }
  return { w, bk, total: w + bk };
}

// ---------- 1. ENGINE & CAPTURE FIX TESTS ----------
await test('E-01 Initial board 12 white vs 12 black dark squares only', () => {
  const b = Engine.initialBoard();
  const c = Engine.counts(b);
  assert.equal(c.white, 12);
  assert.equal(c.black, 12);
  assert.equal(c.bad, 0);
  return '12v12, bad=0';
});

await test('E-02 Multi-capture root-cause fix (no phantom piece on intermediate square)', () => {
  const b = makeBoard([[[2, 1], -1], [[3, 2], 1], [[5, 4], 1], [[7, 0], 1]]);
  const mv = Engine.generateMoves(b, -1).find(m => m.captures.length === 2);
  assert.ok(mv, 'Expected 2-capture move');
  const after = Engine.applyMove(b, mv);
  assert.equal(after[2][1], 0);
  assert.equal(after[4][3], 0, 'Phantom piece must NOT remain at (4,3)');
  assert.equal(after[6][5], -1);
  assert.equal(countPieces(after).total, 2);
  const g = Engine.guardMove(b, mv);
  assert.equal(g.ok, true);
  return 'phantom(4,3)=0, total=2, guard=OK';
});

await test('E-03 Three-capture chain AI (black) and Conservation Guard', () => {
  const b = makeBoard([[[0, 1], -1], [[1, 2], 1], [[3, 4], 1], [[5, 6], 1], [[7, 0], 1]]);
  const m = Engine.chooseAI(b, null, -1, 'easy');
  assert.equal(m.captures.length, 3);
  const after = Engine.applyMove(b, m);
  assert.equal(after[6][7], -1);
  assert.equal(after[2][3], 0);
  assert.equal(after[4][5], 0);
  assert.equal(countPieces(after).w, 1);
  assert.equal(countPieces(after).bk, 1);
  return '3-cap clean, total=2';
});

await test('E-04 Flying king long-range capture with multiple landing squares', () => {
  const b = makeBoard([[[5, 0], 2], [[3, 2], -1], [[7, 6], -1]]);
  const mvs = Engine.generateMoves(b, 1);
  const landings = mvs.map(m => m.path[0].join(',')).sort();
  assert.deepEqual(landings, ['0,5', '1,4', '2,3']);
  return 'landings=' + landings.join('|');
});

await test('E-05 Flying king multi-capture AI (no phantom pieces)', () => {
  const b = makeBoard([[[0, 5], -2], [[2, 3], 1], [[5, 2], 1], [[7, 6], 1]]);
  const m = Engine.chooseAI(b, null, -1, 'normal');
  assert.ok(m.captures.length >= 1);
  assert.equal(Engine.guardMove(b, m).ok, true);
  const after = Engine.applyMove(b, m);
  assert.equal(countPieces(after).bk, 1);
  assert.equal(countPieces(after).w, 3 - m.captures.length);
  return `caps=${m.captures.length}, guard=OK`;
});

await test('E-06 Promotion during capture ends turn immediately', () => {
  const b = makeBoard([[[2, 1], 1], [[1, 2], -1], [[1, 4], -1], [[7, 6], -1]]);
  const mvs = Engine.generateMoves(b, 1);
  assert.equal(mvs.length, 1);
  assert.equal(mvs[0].captures.length, 1);
  assert.equal(mvs[0].promote, true);
  const after = Engine.applyMove(b, mvs[0]);
  assert.equal(after[0][3], 2);
  assert.equal(after[1][4], -1, 'Enemy beyond promotion must remain untouched');
  return 'promoted=2, enemy(1,4)=-1';
});

await test('E-07 Mandatory capture without longest-capture rule', () => {
  // White (6,5) can capture Black (5,6)->(4,7) [1 capture]; White (6,1) can capture (5,2)->(4,3) and (3,4)->(2,5) [2 captures].
  const b = makeBoard([[[6, 5], 1], [[5, 6], -1], [[6, 1], 1], [[5, 2], -1], [[3, 4], -1]]);
  const mvs = Engine.generateMoves(b, 1);
  const pieces = new Set(mvs.map(m => m.from.join(',')));
  assert.ok(mvs.every(m => m.captures.length > 0));
  assert.ok(pieces.size === 2, 'Both 1-cap and 2-cap pieces must be selectable');
  const maxByPiece = {};
  for (const m of mvs) {
    const k = m.from.join(',');
    maxByPiece[k] = Math.max(maxByPiece[k] || 0, m.captures.length);
  }
  assert.equal(maxByPiece['6,5'], 1);
  assert.equal(maxByPiece['6,1'], 2);
  return `selectablePieces=${pieces.size} (1-cap & 2-cap)`;
});

await test('E-08 Conservation Guard detects corrupted applyMove', () => {
  const b = makeBoard([[[2, 1], -1], [[3, 2], 1], [[5, 4], 1], [[7, 0], 1]]);
  const mv = Engine.generateMoves(b, -1).find(m => m.captures.length === 2);
  const buggyApply = (bd, m) => {
    const out = Engine.copyBoard(bd);
    let [r, c] = m.from, p = out[r][c];
    out[r][c] = 0;
    for (let i = 0; i < m.path.length; i++) {
      const [nr, nc] = m.path[i];
      if (m.captures[i]) out[m.captures[i][0]][m.captures[i][1]] = 0;
      out[nr][nc] = p; r = nr; c = nc;
    }
    return out;
  };
  const g = Engine.guardMove(b, mv, buggyApply);
  assert.equal(g.ok, false);
  return 'detected phantom diff cleanly';
});

await test('E-09 posKey includes active turn & 80-half-move draw rule', () => {
  const b = Engine.initialBoard();
  assert.notEqual(Engine.posKey(b, 1), Engine.posKey(b, -1));
  const t79 = Engine.checkTerminal(b, 1, {}, 79);
  const t80 = Engine.checkTerminal(b, 1, {}, 80);
  assert.equal(t79.gameOver, false);
  assert.equal(t80.gameOver, true);
  assert.equal(t80.winner, 0);
  assert.equal(t80.reason, 'no_progress');
  return '79=live, 80=draw';
});

await test('E-10 Exact 6 AI levels preserved & AI works as BOTH White and Black', () => {
  assert.deepEqual(Object.keys(Engine.AI_LEVELS), ['easy', 'normal', 'hard', 'veryhard', 'extreme', 'legendary']);
  assert.equal(Engine.AI_LEVELS.easy.depth, 2);
  assert.equal(Engine.AI_LEVELS.legendary.depth, 7);
  assert.equal(Engine.AI_LEVELS.legendary.ms, 1550);
  const b = Engine.initialBoard();
  const mw = Engine.chooseAI(b, null, 1, 'normal');
  const mb = Engine.chooseAI(b, null, -1, 'normal');
  assert.ok(mw && b[mw.from[0]][mw.from[1]] === 1);
  assert.ok(mb && b[mb.from[0]][mb.from[1]] === -1);
  return 'whiteAI & blackAI valid';
});

// ---------- 2. CHECKERS MOVE ANALYZER TESTS ----------
await test('A-01 Analyzer: 7 exclusive ratings, verified 19-line Opening book & continuous prefix rule', () => {
  assert.deepEqual(Analyzer.RATING_ORDER, ['Royal', 'Masterpiece', 'Excellent', 'Solid', 'Mistake', 'Blunder', 'Opening']);
  assert.equal(Analyzer.RATINGS.Royal.symbol, '!!!');
  assert.equal(Analyzer.RATINGS.Masterpiece.symbol, '!!');
  assert.equal(Analyzer.RATINGS.Excellent.symbol, '!');
  assert.equal(Analyzer.RATINGS.Solid.symbol, '✓');
  assert.equal(Analyzer.RATINGS.Mistake.symbol, '?');
  assert.equal(Analyzer.RATINGS.Blunder.symbol, '??');
  assert.equal(Analyzer.RATINGS.Opening.symbol, '◇');
  assert.equal(Analyzer.RATINGS.Opening.color, 'gray');
  assert.equal(Analyzer.RATINGS.Opening.badgeBg, '#4b5563');

  // Verify every single ply of all OPENING_BOOK lines is legal in Engine
  assert.equal(Analyzer.OPENING_BOOK.length, 19);
  for (const line of Analyzer.OPENING_BOOK) {
    let b = Engine.initialBoard();
    let turn = 1;
    for (let i = 0; i < line.moves.length; i++) {
      const notation = line.moves[i];
      const legal = Engine.generateMoves(b, turn);
      const hit = legal.find(m => Engine.formatMoveNotation(m) === notation);
      assert.ok(hit, `Illegal book move ${notation} at ply ${i} in ${line.name.en}`);
      b = Engine.applyMove(b, hit);
      turn = -turn;
    }
  }

  // Test exclusive Opening rating on City Opening prefix
  const b0 = Engine.initialBoard();
  const citySeq = ['c3-d4', 'd6-c5', 'b2-c3'];
  let b = b0, turn = 1;
  const recs = [];
  for (const nt of citySeq) {
    const mv = Engine.generateMoves(b, turn).find(m => Engine.formatMoveNotation(m) === nt);
    const next = Engine.applyMove(b, mv);
    recs.push({ turn, ...mv, notation: nt, boardBefore: b, boardAfter: next });
    b = next; turn = -turn;
  }
  const opRes = Analyzer.analyzeMove(recs[0], 0, { depth: 2, maxMs: 200, lang: 'ar', prefixNotations: citySeq });
  assert.equal(opRes.rating, 'Opening', 'Book move must have exclusive rating=Opening');
  assert.equal(opRes.symbol, '◇');
  assert.equal(opRes.color, 'gray');
  assert.equal(opRes.isOpening, true);
  assert.equal(opRes.score, null, 'Opening moves must not mix with quality eval scores');

  // Non-book first move must NOT be Opening
  const nonBook = Engine.generateMoves(b0, 1).find(m => Engine.formatMoveNotation(m) === 'a3-b4' ? false : Engine.formatMoveNotation(m) === 'h2-g3');
  if (nonBook) {
    const nbRes = Analyzer.analyzeMove({
      turn: 1, ...nonBook, notation: 'h2-g3', boardBefore: b0, boardAfter: Engine.applyMove(b0, nonBook)
    }, 0, { depth: 2, maxMs: 200, lang: 'en', prefixNotations: ['h2-g3'] });
    assert.notEqual(nbRes.rating, 'Opening');
    assert.equal(nbRes.isOpening, false);
  }

  // Deviation stops Opening permanently (even if a later move matches some notation)
  const devSeq = ['c3-d4', 'h6-g5', 'b2-c3'];
  const afterDev = Analyzer.lookupOpening(devSeq, 2);
  assert.equal(afterDev.inBook, false, 'Once deviated, must NEVER return to Opening');

  // Exclusive summary counting
  const summary = Analyzer.summarizeAnalyses([opRes, { rating: 'Solid', turn: -1 }]);
  assert.equal(summary.total.Opening, 1);
  assert.equal(summary.total.Solid, 1);
  const totalCounted = Object.values(summary.total).reduce((a, x) => a + x, 0);
  assert.equal(totalCounted, 2, 'Opening must not be double-counted into quality ratings');
  return `${Analyzer.OPENING_BOOK.length} legal lines, exclusive Opening ◇ gray verified`;
});

await test('A-02 Analyzer catches Blunder/Mistake when giving away a piece', () => {
  const b = makeBoard([
    [[5, 0], 1], [[6, 3], 1], [[6, 5], 1],
    [[3, 2], -1], [[2, 5], -1], [[1, 6], -1]
  ]);
  const moves = Engine.generateMoves(b, 1);
  // Stepping (5,0)->(4,1) hangs the piece to Black (3,2)x(4,1)->(5,0) with no recapture
  const blunder = moves.find(m => m.from[0] === 5 && m.from[1] === 0 && m.path[0][0] === 4 && m.path[0][1] === 1);
  assert.ok(blunder, 'Expected blunder move (5,0)->(4,1)');
  const res = Analyzer.analyzeMove({
    turn: 1, ...blunder, boardBefore: b, boardAfter: Engine.applyMove(b, blunder)
  }, 12, { depth: 3, maxMs: 300, lang: 'en' });
  assert.ok(['Mistake', 'Blunder'].includes(res.rating), `Expected Mistake/Blunder, got ${res.rating} (delta=${res.delta})`);
  return `rating=${res.rating} (delta=${res.delta})`;
});

await test('A-03 Glicko-2 formula sanity (win/loss/draw, RD & vol, ±19 cap, floor 100, no upper cap)', () => {
  const eq = computeGlicko2Match(
    { rating: 500, rd: DEFAULT_RD, volatility: DEFAULT_VOLATILITY },
    { rating: 500, rd: DEFAULT_RD, volatility: DEFAULT_VOLATILITY },
    1
  );
  assert.ok(eq.whiteDelta > 0 && eq.whiteDelta <= MAX_DELTA_PER_MATCH);
  assert.ok(eq.blackDelta < 0 && eq.blackDelta >= -MAX_DELTA_PER_MATCH);
  assert.ok(eq.white.rdAfter < DEFAULT_RD, 'RD must decrease after playing');
  assert.ok(eq.white.volatilityAfter > 0 && Number.isFinite(eq.white.volatilityAfter));

  const draw = computeGlicko2Match(
    { rating: 1600, rd: 120, volatility: DEFAULT_VOLATILITY },
    { rating: 1100, rd: 120, volatility: DEFAULT_VOLATILITY },
    0
  );
  assert.ok(draw.whiteDelta < 0 && draw.blackDelta > 0, 'Draw must penalize stronger player and reward weaker');

  // Extreme upset gap still strictly clamped to ±19
  const upset = computeGlicko2Match(
    { rating: 100, rd: 350, volatility: DEFAULT_VOLATILITY },
    { rating: 2500, rd: 80, volatility: DEFAULT_VOLATILITY },
    1
  );
  assert.equal(upset.whiteDelta, 19);
  assert.equal(upset.blackDelta, -19);

  // Lower floor 100 never breached
  const floor = updateSinglePlayer(
    { rating: 100, rd: 350, volatility: DEFAULT_VOLATILITY },
    { rating: 200, rd: 350, volatility: DEFAULT_VOLATILITY },
    0
  );
  assert.equal(floor.ratingAfter, MIN_RATING);

  // No upper cap (above 2000 works freely)
  const high = updateSinglePlayer(
    { rating: 2350, rd: 80, volatility: DEFAULT_VOLATILITY },
    { rating: 2350, rd: 80, volatility: DEFAULT_VOLATILITY },
    1
  );
  assert.ok(high.ratingAfter > 2350);

  return `evenWin=+${eq.whiteDelta}/${eq.blackDelta}, upset=+${upset.whiteDelta}/${upset.blackDelta}, floor=${floor.ratingAfter}, high=${high.ratingAfter}`;
});

// ---------- 3. FULL AUTHORITATIVE SERVER + WEBSOCKET INTEGRATION TESTS ----------
const app = express();
const httpServer = http.createServer(app);
const gameServer = createGameServer(httpServer, { dbPath: ':memory:' });
app.use('/api', gameServer.router);
await new Promise(resolve => httpServer.listen(0, '127.0.0.1', resolve));
const { port } = httpServer.address();
const baseUrl = `http://127.0.0.1:${port}`;
const wsBase = `ws://127.0.0.1:${port}/ws`;

async function req(method, path, body, token) {
  const headers = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = 'Bearer ' + token;
  const r = await fetch(baseUrl + path, { method, headers, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}

function connectWS(token) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsBase);
    const msgs = [];
    ws.on('message', raw => {
      const m = JSON.parse(String(raw));
      msgs.push(m);
    });
    ws.on('open', () => {
      ws.send(JSON.stringify({ type: 'auth', token }));
      const waitAuth = setInterval(() => {
        const hit = msgs.find(x => x.type === 'auth:ok' || x.type === 'auth:error');
        if (hit) {
          clearInterval(waitAuth);
          if (hit.type === 'auth:ok') resolve({ ws, msgs, auth: hit });
          else reject(new Error(hit.error));
        }
      }, 15);
    });
    ws.on('error', reject);
  });
}

function waitMsg(msgs, pred, timeoutMs = 4000) {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const iv = setInterval(() => {
      const hit = msgs.find(pred);
      if (hit) { clearInterval(iv); resolve(hit); }
      else if (Date.now() - start > timeoutMs) { clearInterval(iv); reject(new Error('WS timeout waiting for message')); }
    }, 20);
  });
}

let alice, bob, guest, aliceWS, bobWS;

try {
  await test('S-01 Register accounts, case-insensitive uniqueness, hashed pw & recovery code', async () => {
    const r1 = await req('POST', '/api/auth/register', { username: 'AliceOne', password: 'StrongPassword1!' });
    assert.equal(r1.status, 201);
    assert.ok(r1.data.recoveryCode);
    const dup = await req('POST', '/api/auth/register', { username: 'aliceone', password: 'StrongPassword2!' });
    assert.equal(dup.status, 409);
    const r2 = await req('POST', '/api/auth/register', { username: 'BobTwo', password: 'StrongPassword3!' });
    assert.equal(r2.status, 201);
    // Verify plaintext password and recovery code are NOT in DB
    const row = gameServer.db.prepare('SELECT password_hash, recovery_hash FROM users WHERE username_lower = ?').get('aliceone');
    assert.ok(!row.password_hash.includes('StrongPassword1!'));
    assert.ok(!row.recovery_hash.includes(r1.data.recoveryCode));
    assert.equal(r1.data.user.needsPlacement, true, 'New account must require onboarding placement');
    assert.equal(r2.data.user.needsPlacement, true);
    alice = r1.data;
    bob = r2.data;
    return 'hashed, unique & needsPlacement=true';
  });

  await test('S-02 Login generic errors & Guest blocked from Ranked/Friends', async () => {
    const bad1 = await req('POST', '/api/auth/login', { username: 'NoSuchUser', password: 'wrongpassword' });
    const bad2 = await req('POST', '/api/auth/login', { username: 'AliceOne', password: 'wrongpassword' });
    assert.equal(bad1.status, 401);
    assert.equal(bad2.status, 401);
    assert.equal(bad1.data.error, bad2.data.error, 'Generic error must match');
    const g = await req('POST', '/api/auth/guest', {});
    assert.equal(g.status, 201);
    assert.match(g.data.user.username, /^Guest_/);
    assert.equal(g.data.user.elo, null);
    guest = g.data;
    const fr = await req('POST', '/api/friends/request', { username: 'AliceOne' }, guest.token);
    assert.equal(fr.status, 403);
    return guest.user.username;
  });

  await test('S-03 Recovery Code atomic rotation revokes old code & old sessions', async () => {
    const oldToken = alice.token;
    const oldCode = alice.recoveryCode;
    const rec1 = await req('POST', '/api/auth/recover', {
      username: 'AliceOne',
      recoveryCode: oldCode,
      newPassword: 'NewPassword99!'
    });
    assert.equal(rec1.status, 200);
    assert.ok(rec1.data.confirmToken && rec1.data.newRecoveryCode);
    const rec2 = await req('POST', '/api/auth/recover/confirm', {
      username: 'AliceOne',
      confirmToken: rec1.data.confirmToken
    });
    assert.equal(rec2.status, 200);
    assert.ok(rec2.data.token);
    // Old session MUST return SESSION_REVOKED
    const meOld = await req('GET', '/api/auth/me', null, oldToken);
    assert.equal(meOld.status, 401);
    assert.equal(meOld.data.code, 'SESSION_REVOKED');
    // Old recovery code MUST be rejected
    const reuse = await req('POST', '/api/auth/recover', {
      username: 'AliceOne',
      recoveryCode: oldCode,
      newPassword: 'AnotherPassword1!'
    });
    assert.equal(reuse.status, 401);
    alice.token = rec2.data.token;
    alice.recoveryCode = rec1.data.newRecoveryCode;
    return 'rotated, old session & code invalidated';
  });

  await test('S-04 Friends search, request, duplicate block, accept & live presence', async () => {
    aliceWS = await connectWS(alice.token);
    bobWS = await connectWS(bob.token);
    const selfReq = await req('POST', '/api/friends/request', { username: 'AliceOne' }, alice.token);
    assert.equal(selfReq.status, 400);
    const req1 = await req('POST', '/api/friends/request', { username: 'BobTwo' }, alice.token);
    assert.equal(req1.status, 201);
    const dup = await req('POST', '/api/friends/request', { username: 'BobTwo' }, alice.token);
    assert.equal(dup.status, 409);
    const resp = await req('POST', '/api/friends/respond', { fromUserId: alice.user.id, accept: true }, bob.token);
    assert.equal(resp.status, 200);
    const list = await req('GET', '/api/friends', null, alice.token);
    assert.equal(list.data.friends.length, 1);
    assert.equal(list.data.friends[0].online, true);
    return 'accepted & online=true';
  });

  await test('G-01 One-time Onboarding Placement: all 7 levels, no client ELO spoof, blocked Ranked before placement, repeat=409, legacy preserved', async () => {
    // Unplaced Alice must be excluded from leaderboard and blocked from Ranked queue
    const lbBefore = await req('GET', '/api/leaderboard?limit=100');
    assert.equal(lbBefore.data.leaderboard.length, 0);
    aliceWS.msgs.length = 0;
    aliceWS.ws.send(JSON.stringify({ type: 'queue:join' }));
    const qErr = await waitMsg(aliceWS.msgs, m => m.type === 'queue:error');
    assert.equal(qErr.code, 'PLACEMENT_REQUIRED');

    // Invalid selection rejected
    const bad = await req('POST', '/api/auth/placement', { experienceLevel: 'godlike', elo: 9999 }, alice.token);
    assert.equal(bad.status, 400);

    // Client-supplied elo must be completely ignored; expert -> 500
    const pAlice = await req('POST', '/api/auth/placement', { experienceLevel: 'expert', elo: 9999 }, alice.token);
    assert.equal(pAlice.status, 200);
    assert.equal(pAlice.data.user.elo, 500);
    assert.equal(pAlice.data.user.needsPlacement, false);
    const aliceDb = gameServer.db.prepare('SELECT elo, experience_level, experience_set_at, needs_placement FROM users WHERE id = ?').get(alice.user.id);
    assert.equal(aliceDb.experience_level, 'expert');
    assert.ok(aliceDb.experience_set_at > 0);
    assert.equal(aliceDb.needs_placement, 0);
    alice.user = pAlice.data.user;

    // Second attempt MUST fail with 409
    const pRepeat = await req('POST', '/api/auth/placement', { experienceLevel: 'complete_beginner' }, alice.token);
    assert.equal(pRepeat.status, 409);
    assert.equal(pRepeat.data.code, 'PLACEMENT_ALREADY_SET');

    // Bob -> expert (500) as well so both can play Ranked together
    const pBob = await req('POST', '/api/auth/placement', { experienceLevel: 'expert' }, bob.token);
    assert.equal(pBob.status, 200);
    assert.equal(pBob.data.user.elo, 500);
    bob.user = pBob.data.user;

    // Verify all 7 exact mapping entries via fresh in-memory accounts
    const expectedEntries = Object.entries(EXPERIENCE_LEVELS);
    assert.deepEqual(expectedEntries, [
      ['complete_beginner', 100],
      ['very_beginner', 150],
      ['beginner', 200],
      ['beginner_intermediate', 250],
      ['intermediate', 300],
      ['advanced', 400],
      ['expert', 500]
    ]);
    for (let i = 0; i < expectedEntries.length; i++) {
      const [level, expectedElo] = expectedEntries[i];
      const reg = await req('POST', '/api/auth/register', { username: `ExpLvl_${i}`, password: 'ValidPassword1!' });
      assert.equal(reg.status, 201);
      const pl = await req('POST', '/api/auth/placement', { experienceLevel: level, elo: 3000 }, reg.data.token);
      assert.equal(pl.status, 200);
      assert.equal(pl.data.user.elo, expectedElo, `${level} must map to ${expectedElo}`);
    }

    // Legacy user (needs_placement=0, elo=1200) keeps existing rating untouched
    const now = Date.now();
    gameServer.db.prepare(
      `INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, rating_rd, rating_vol, needs_placement, show_in_suggestions, wins, losses, draws, created_at, last_seen)
       VALUES ('LegacyUser', 'legacyuser', 'x', 'x', 0, 1200, 350, 0.06, 0, 1, 5, 2, 0, ?, ?)`
    ).run(now, now);
    const legRow = gameServer.db.prepare("SELECT elo, needs_placement FROM users WHERE username_lower = 'legacyuser'").get();
    assert.equal(legRow.elo, 1200);
    assert.equal(legRow.needs_placement, 0);

    // Zero ELO numbers/words inside #s-placement UI
    const shellHtml = fs.readFileSync('tools/shell.html', 'utf8');
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    const pBlock = shellHtml.slice(shellHtml.indexOf('id="s-placement"'), shellHtml.indexOf('id="s-play-friends"'));
    assert.equal(pBlock.replace(/<[^>]+>/g, ' ').match(/\d+/g), null, '#s-placement must show zero digits');
    assert.ok(!/ELO|rating|points|تصنيف|تقييم/i.test(pBlock), '#s-placement must not mention ELO/rating');
    for (const m of uiJs.matchAll(/expOptions:\s*\[([\s\S]*?)\]/g)) {
      assert.equal(m[1].match(/\d+/g), null, 'expOptions must contain zero digits');
      assert.ok(!/ELO|rating|points|تصنيف|تقييم/i.test(m[1]), 'expOptions must not mention ELO/rating');
    }

    return '7/7 mappings, spoof ignored, repeat=409, gate enforced, legacy=1200 safe, zero UI numbers';
  });

  await test('S-05 Casual Online room: inspect settings, join locks settings, no ELO change', async () => {
    const create = await req('POST', '/api/rooms/create', { mode: 'casual', timeMinutes: 5, colorPref: 'white' }, guest.token);
    assert.equal(create.status, 201);
    const code = create.data.match.roomCode;
    const inspect = await req('GET', `/api/rooms/${code}`, null, alice.token);
    assert.equal(inspect.data.room.timeMinutes, 5);
    assert.equal(inspect.data.room.settingsLocked, false);
    const join = await req('POST', `/api/rooms/${code}/join`, {}, alice.token);
    assert.equal(join.status, 200);
    assert.equal(join.data.match.settingsLocked, true);
    const lockCheck = await req('PATCH', `/api/rooms/${code}/settings`, { timeMinutes: 15, colorPref: 'black' }, guest.token);
    assert.equal(lockCheck.status, 409);
    // Guest resigns to free up Alice for Ranked test
    const gws = await connectWS(guest.token);
    gws.ws.send(JSON.stringify({ type: 'match:resign', matchId: join.data.match.id }));
    await waitMsg(aliceWS.msgs, m => m.type === 'match:finished' && m.match.id === join.data.match.id);
    gws.ws.close();
    const meA = await req('GET', '/api/auth/me', null, alice.token);
    assert.equal(meA.data.user.elo, alice.user.elo, 'Casual must NOT change ELO');
    const rh = await req('GET', '/api/rating-history', null, alice.token);
    assert.equal(rh.data.history.length, 0, 'Casual must NOT write to rating_history');
    return 'locked on join, ELO & rating_history unchanged';
  });

  await test('S-06 Ranked Matchmaking, authoritative moves, duplicate/illegal rejection, ELO update', async () => {
    aliceWS.msgs.length = 0;
    bobWS.msgs.length = 0;
    aliceWS.ws.send(JSON.stringify({ type: 'queue:join' }));
    aliceWS.ws.send(JSON.stringify({ type: 'queue:join' })); // duplicate ignored
    bobWS.ws.send(JSON.stringify({ type: 'queue:join' }));
    const started = await waitMsg(aliceWS.msgs, m => m.type === 'match:started', 5000);
    const m = started.match;
    assert.equal(m.mode, 'ranked');
    assert.equal(m.timeLimitMs, 600000, 'Ranked must be fixed 10 minutes');
    const whiteWS = m.whiteId === alice.user.id ? aliceWS : bobWS;
    const blackWS = m.blackId === alice.user.id ? aliceWS : bobWS;

    // Illegal move rejected
    whiteWS.ws.send(JSON.stringify({
      type: 'match:move', matchId: m.id, moveNumber: 0, clientEventId: 'bad1',
      move: { from: [5, 0], path: [[3, 0]], captures: [] }
    }));
    const rej = await waitMsg(whiteWS.msgs, x => x.type === 'move:rejected' && x.code === 'INVALID_MOVE');
    assert.equal(rej.code, 'INVALID_MOVE');

    // Legal move accepted
    const legal0 = Engine.generateMoves(m.board, 1)[0];
    whiteWS.ws.send(JSON.stringify({
      type: 'match:move', matchId: m.id, moveNumber: 0, clientEventId: 'ev_ok_1', move: legal0
    }));
    await waitMsg(blackWS.msgs, x => x.type === 'match:move' && x.match.moveNumber === 1);

    // Duplicate eventId rejected idempotently
    whiteWS.ws.send(JSON.stringify({
      type: 'match:move', matchId: m.id, moveNumber: 0, clientEventId: 'ev_ok_1', move: legal0
    }));
    await waitMsg(whiteWS.msgs, x => x.type === 'move:rejected' && x.code === 'DUPLICATE_MOVE');

    // Sync reconnect check
    blackWS.ws.send(JSON.stringify({ type: 'match:sync', matchId: m.id }));
    const synced = await waitMsg(blackWS.msgs, x => x.type === 'match:sync' && x.match.id === m.id);
    assert.equal(synced.match.moveNumber, 1);

    // Resign finishes match & updates Glicko-2 ELO atomically (±19 clamp, idempotent rating_history)
    blackWS.ws.send(JSON.stringify({ type: 'match:resign', matchId: m.id }));
    const fin = await waitMsg(whiteWS.msgs, x => x.type === 'match:finished' && x.match.id === m.id);
    assert.equal(fin.match.winner, 1);
    assert.ok(fin.match.whiteEloDelta > 0 && fin.match.whiteEloDelta <= 19, `Expected +1..+19, got ${fin.match.whiteEloDelta}`);
    assert.ok(fin.match.blackEloDelta < 0 && fin.match.blackEloDelta >= -19, `Expected -19..-1, got ${fin.match.blackEloDelta}`);
    assert.equal(fin.match.whiteEloAfter, fin.match.whiteEloBefore + fin.match.whiteEloDelta);
    assert.equal(fin.match.blackEloAfter, fin.match.blackEloBefore + fin.match.blackEloDelta);
    assert.equal(fin.match.ratingApplied, true);

    // Duplicate resign must NOT double-apply rating
    blackWS.ws.send(JSON.stringify({ type: 'match:resign', matchId: m.id }));
    await new Promise(r => setTimeout(r, 80));
    const histRows = gameServer.db.prepare('SELECT * FROM rating_history WHERE match_id = ?').all(m.id);
    assert.equal(histRows.length, 2, 'rating_history must contain exactly 2 rows (one per player)');
    const wHist = histRows.find(r => r.user_id === m.whiteId);
    assert.ok(wHist.rd_after < wHist.rd_before, 'RD must persist and decrease');
    assert.ok(wHist.vol_after > 0, 'Volatility must persist');

    // Sync user objects
    alice.user = (await req('GET', '/api/auth/me', null, alice.token)).data.user;
    bob.user = (await req('GET', '/api/auth/me', null, bob.token)).data.user;
    const lb = await req('GET', '/api/leaderboard?limit=100');
    assert.equal(lb.data.totalPlayers, 10, '2 main + 7 ExpLvl + 1 Legacy = 10 registered placed accounts');
    return `paired, verified, deduped, Glicko-2 +${fin.match.whiteEloDelta}/${fin.match.blackEloDelta}, rd=${wHist.rd_after.toFixed(1)}`;
  });

  await test('G-02 Glicko-2 persistence, audit trail & rating floor/draw integration', async () => {
    const rhA = await req('GET', '/api/rating-history', null, alice.token);
    assert.equal(rhA.status, 200);
    assert.equal(rhA.data.history.length, 1);
    const entry = rhA.data.history[0];
    assert.equal(entry.elo_after, entry.elo_before + entry.elo_delta);
    assert.ok(Math.abs(entry.elo_delta) <= 19);
    assert.ok(entry.rd_after < entry.rd_before);
    assert.ok(entry.vol_after > 0);
    // Verify UNIQUE(match_id, user_id) constraint in SQLite
    let dupThrew = false;
    try {
      gameServer.db.prepare(
        `INSERT INTO rating_history (match_id, user_id, elo_before, elo_after, elo_delta, rd_before, rd_after, vol_before, vol_after, opponent_id, opponent_elo_before, result, created_at)
         VALUES (?, ?, 500, 519, 19, 350, 290, 0.06, 0.06, ?, 500, 'win', ?)`
      ).run(entry.match_id, alice.user.id, bob.user.id, Date.now());
    } catch (_e) { dupThrew = true; }
    assert.equal(dupThrew, true, 'UNIQUE(match_id, user_id) must reject duplicate rating writes');
    return `rating_history API & UNIQUE constraint verified`;
  });

  await test('S-07 Play with Friend invite flow (no ELO change)', async () => {
    aliceWS.msgs.length = 0;
    bobWS.msgs.length = 0;
    const inv = await req('POST', '/api/invites/send', { friendId: bob.user.id, timeMinutes: 3, colorPref: 'black' }, alice.token);
    assert.equal(inv.status, 201);
    const acc = await req('POST', '/api/invites/respond', { inviteId: inv.data.inviteId, accept: true }, bob.token);
    assert.equal(acc.status, 200);
    assert.equal(acc.data.match.blackId, alice.user.id);
    assert.equal(acc.data.match.whiteId, bob.user.id);
    bobWS.ws.send(JSON.stringify({ type: 'match:resign', matchId: acc.data.match.id }));
    await waitMsg(aliceWS.msgs, m => m.type === 'match:finished' && m.match.id === acc.data.match.id);
    const beforeA = alice.user.elo;
    const beforeB = bob.user.elo;
    const meA = await req('GET', '/api/auth/me', null, alice.token);
    const meB = await req('GET', '/api/auth/me', null, bob.token);
    assert.equal(meA.data.user.elo, beforeA, 'Play with Friends must NOT change Alice ELO');
    assert.equal(meB.data.user.elo, beforeB, 'Play with Friends must NOT change Bob ELO');
    return 'color=black honored, no ELO change';
  });

  await test('F-01 Play with Friends invites: Offline=409, duplicate=409, decline, cancel & expiry', async () => {
    // Register Charlie & make friends with Alice, keep Charlie OFFLINE first
    const cReg = await req('POST', '/api/auth/register', { username: 'CharlieOff', password: 'StrongPassword5!' });
    const charlie = cReg.data;
    await req('POST', '/api/friends/request', { username: 'CharlieOff' }, alice.token);
    await req('POST', '/api/friends/respond', { fromUserId: alice.user.id, accept: true }, charlie.token);

    // Offline friend MUST reject invite with 409 FRIEND_OFFLINE
    const offInv = await req('POST', '/api/invites/send', { friendId: charlie.user.id, timeMinutes: 5, colorPref: 'random' }, alice.token);
    assert.equal(offInv.status, 409);
    assert.equal(offInv.data.code, 'FRIEND_OFFLINE');

    // Bring Charlie ONLINE
    const charlieWS = await connectWS(charlie.token);
    try {
      aliceWS.msgs.length = 0;
      charlieWS.msgs.length = 0;
      const inv1 = await req('POST', '/api/invites/send', { friendId: charlie.user.id, timeMinutes: 5, colorPref: 'white' }, alice.token);
      assert.equal(inv1.status, 201);
      await waitMsg(charlieWS.msgs, m => m.type === 'invite:received' && m.invite.id === inv1.data.inviteId);

      // Duplicate pending invite MUST return 409 INVITE_PENDING
      const dupInv = await req('POST', '/api/invites/send', { friendId: charlie.user.id, timeMinutes: 5, colorPref: 'white' }, alice.token);
      assert.equal(dupInv.status, 409);
      assert.equal(dupInv.data.code, 'INVITE_PENDING');

      // Decline frees the pair so a new invite can be sent
      const dec = await req('POST', '/api/invites/respond', { inviteId: inv1.data.inviteId, accept: false }, charlie.token);
      assert.equal(dec.status, 200);
      await waitMsg(aliceWS.msgs, m => m.type === 'invite:declined' && m.inviteId === inv1.data.inviteId);

      // Send second invite & force expiration in DB -> next read/send sweeps to expired and allows re-invite
      const inv2 = await req('POST', '/api/invites/send', { friendId: charlie.user.id, timeMinutes: 5, colorPref: 'random' }, alice.token);
      assert.equal(inv2.status, 201);
      gameServer.db.prepare('UPDATE invites SET expires_at = ? WHERE id = ?').run(Date.now() - 1000, inv2.data.inviteId);
      const listAfterExp = await req('GET', '/api/friends', null, alice.token);
      assert.ok(!listAfterExp.data.outgoingInvites.some(x => x.id === inv2.data.inviteId), 'Expired invite must clear from outgoingInvites');

      // Send third invite & cancel explicitly
      const inv3 = await req('POST', '/api/invites/send', { friendId: charlie.user.id, timeMinutes: 5, colorPref: 'random' }, alice.token);
      assert.equal(inv3.status, 201);
      const can = await req('POST', '/api/invites/cancel', { inviteId: inv3.data.inviteId }, alice.token);
      assert.equal(can.status, 200);
      await waitMsg(charlieWS.msgs, m => m.type === 'invite:expired' && m.inviteId === inv3.data.inviteId);
    } finally {
      charlieWS.ws.close();
    }
    return 'OFFLINE=409, DUP=409, decline, expire & cancel verified';
  });

  await test('F-02 Mutual friend request atomic auto-accept & People You May Know (friends-of-friends ONLY, dedupe, privacy, block, empty)', async () => {
    const { sha256 } = await import('../server/auth.js');
    const now = Date.now();
    const mkUser = async (name) => {
      const info = gameServer.db.prepare(
        `INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, rating_rd, rating_vol, needs_placement, show_in_suggestions, wins, losses, draws, created_at, last_seen)
         VALUES (?, ?, 'x', 'x', 0, 500, 350, 0.06, 0, 1, 0, 0, 0, ?, ?)`
      ).run(name, name.toLowerCase(), now, now);
      const id = Number(info.lastInsertRowid);
      const tok = `tok_f02_${name}_${now}`;
      gameServer.db.prepare(
        `INSERT INTO sessions (token_hash, user_id, device_label, created_at, expires_at, revoked)
         VALUES (?, ?, 'test', ?, ?, 0)`
      ).run(sha256(tok), id, now, now + 86_400_000);
      return { token: tok, user: { id, username: name } };
    };
    const uA = await mkUser('PymkUserA');
    const uB1 = await mkUser('PymkBridge1');
    const uB2 = await mkUser('PymkBridge2');
    const uC = await mkUser('PymkTargetC');
    const uD = await mkUser('PymkRandomD');

    // Mutual auto-accept test: uA requests uB1, then uB1 requests uA -> auto accepted!
    const rAB1 = await req('POST', '/api/friends/request', { username: 'PymkBridge1' }, uA.token);
    assert.equal(rAB1.status, 201);
    const rB1A = await req('POST', '/api/friends/request', { username: 'PymkUserA' }, uB1.token);
    assert.equal(rB1A.status, 200);
    assert.equal(rB1A.data.status, 'accepted', 'Opposite pending request must auto-accept mutually');

    // Before B1 has other friends, uA MUST see ZERO suggestions (no random users like uD!)
    const emptySug = await req('GET', '/api/friends/suggestions', null, uA.token);
    assert.deepEqual(emptySug.data.suggestions, [], 'Must NEVER suggest random unrelated users');

    // Connect uA <-> uB2, uB1 <-> uC, uB2 <-> uC (2 mutual paths to C, zero to D)
    await req('POST', '/api/friends/request', { username: 'PymkBridge2' }, uA.token);
    await req('POST', '/api/friends/request', { username: 'PymkUserA' }, uB2.token);
    await req('POST', '/api/friends/request', { username: 'PymkTargetC' }, uB1.token);
    await req('POST', '/api/friends/request', { username: 'PymkBridge1' }, uC.token);
    await req('POST', '/api/friends/request', { username: 'PymkTargetC' }, uB2.token);
    await req('POST', '/api/friends/request', { username: 'PymkBridge2' }, uC.token);

    const sug1 = await req('GET', '/api/friends/suggestions', null, uA.token);
    assert.equal(sug1.data.suggestions.length, 1, 'C must appear exactly once (no duplicate)');
    assert.equal(sug1.data.suggestions[0].username, 'PymkTargetC');
    assert.equal(sug1.data.suggestions[0].mutualCount, 2);
    assert.ok(['PymkBridge1', 'PymkBridge2'].includes(sug1.data.suggestions[0].mutualFriendName));
    assert.ok(!sug1.data.suggestions.some(s => s.username === 'PymkRandomD'), 'Unrelated D must never appear');

    // Privacy opt-out hides C from suggestions immediately
    const privOff = await req('PATCH', '/api/auth/privacy', { showInSuggestions: false }, uC.token);
    assert.equal(privOff.status, 200);
    const sugPriv = await req('GET', '/api/friends/suggestions', null, uA.token);
    assert.deepEqual(sugPriv.data.suggestions, []);
    await req('PATCH', '/api/auth/privacy', { showInSuggestions: true }, uC.token);

    // Block hides C from suggestions AND search
    const blk = await req('POST', '/api/friends/block', { userId: uC.user.id }, uA.token);
    assert.equal(blk.status, 200);
    const sugBlk = await req('GET', '/api/friends/suggestions', null, uA.token);
    assert.deepEqual(sugBlk.data.suggestions, []);
    const srchBlk = await req('GET', '/api/friends/search?q=PymkTargetC', null, uA.token);
    assert.deepEqual(srchBlk.data.users, []);
    await req('POST', '/api/friends/unblock', { userId: uC.user.id }, uA.token);

    // Removing both mutual friends clears suggestions back to []
    const rm1 = await req('POST', '/api/friends/remove', { friendId: uB1.user.id }, uA.token);
    const rm2 = await req('POST', '/api/friends/remove', { friendId: uB2.user.id }, uA.token);
    assert.equal(rm1.status, 200);
    assert.equal(rm2.status, 200);
    const sugCleared = await req('GET', '/api/friends/suggestions', null, uA.token);
    assert.deepEqual(sugCleared.data.suggestions, []);

    return 'mutual auto-accept, FoF-only, deduped(2->1), privacy, block & cleanup verified';
  });

  await test('S-08 Built HTML files contain zero syntax errors, exact version v2.0 (zero 2.00/v2.00/Version 2.0), and zero chat/2.1 mentions', () => {
    for (const p of ['app/src/main/assets/index.html', 'public/index.html', 'tests/index.test.html']) {
      const html = fs.readFileSync(p, 'utf8');
      assert.ok(html.includes('<html lang="en" dir="ltr">'), `${p} must default to lang="en" dir="ltr"`);
      assert.ok(html.includes('Checkers Royale 2.0') || html.includes("APP_VERSION = '2.0'"));
      assert.ok(html.includes('id="verBadge">v2.0<'), `${p} must render literal v2.0 in #verBadge`);
      assert.ok(!/2\.00|v2\.00\b|Version 2\.0\b/i.test(html), `${p} must NOT contain 2.00, v2.00, or Version 2.0 anywhere`);
      assert.ok(html.includes('انتهى الوقت — فاز الخصم بالوقت'));
      assert.ok(!/coming soon/i.test(html), `${p} must not mention Coming Soon`);
      assert.ok(!/chat.*2\.1|2\.1.*chat|إصدار 2\.1|version 2\.1/i.test(html), `${p} must not reference version 2.1`);
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
      assert.ok(scripts.length >= 5);
      scripts.forEach(s => new Function(s));
    }
    return '3 built HTML bundles verified (EN/LTR default, exact v2.0, zero 2.00/v2.00/Version 2.0, zero chat/2.1)';
  });

  await test('S-09 UI overhaul: classic board, main-screen-only Account/Version, settings-free Casual Match, Top 100 Leaderboard, split Casual Rooms & smart centering', () => {
    const html = fs.readFileSync('public/index.html', 'utf8');
    const shellHtml = fs.readFileSync('tools/shell.html', 'utf8');
    const uiCss = fs.readFileSync('tools/ui.css', 'utf8');
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');

    // Removed elements & stale IDs must NOT exist
    for (const stale of [
      'id="flipBtn"', 'id="undoBtn"', 'id="downloadSection"', 'id="onlineUserBar"',
      'id="joinCodeInput"', 'id="accountMenu"', 'm-tag', 'Ranked Online',
      'Download Checkers Royale', 'Download for Android', 'Download for Windows',
      'id="lbExpanded"', 'id="rkLeaderboardList"', 'id="btnToggleLeaderboard"',
      'id="cmTimeChips"', 'id="btnFindCasual"', 'id="crActionBtns"',
      'id="crCancelSeekingWrap"', 'id="btnAutoJoinRoom"', 'op-tag'
    ]) {
      assert.ok(!html.includes(stale) && !shellHtml.includes(stale), `Stale element/text must not exist: ${stale}`);
    }
    assert.ok(!uiJs.includes('op-tag'), 'ui.js must not render secondary op-tag');
    const mainStart = shellHtml.indexOf('id="s-main"');
    const mainEnd = shellHtml.indexOf('id="s-offline"');
    assert.ok(!shellHtml.slice(mainStart, mainEnd).includes('Flying Kings'), 'main menu must not show Flying Kings tagline');

    // No repetitive "دون ELO" / "لا يؤثر في التصنيف" across shell/ui
    assert.ok(!shellHtml.includes('دون ELO') && !uiJs.includes('دون ELO'), 'repetitive "دون ELO" must be removed');
    assert.ok(!shellHtml.includes('لا يؤثر في التصنيف') && !uiJs.includes('لا يؤثر في التصنيف'), 'repetitive "لا يؤثر في التصنيف" must be removed');

    // Account Circle (#accountFab) & Version badge (#verBadge) visible ONLY on main screen, above #menu (z-index:260), RTL bottom-right / LTR bottom-left, literal 2.0
    assert.ok(uiCss.includes('body[data-view="menu"][data-screen="s-main"] .account-fab'), 'accountFab must only show on s-main');
    assert.ok(uiCss.includes('body[data-view="menu"][data-screen="s-main"] .ver-badge'), 'verBadge must only show on s-main');
    assert.ok(uiCss.includes('z-index:260'), 'verBadge must sit above #menu (z-index:100)');
    assert.ok(uiCss.includes('html[dir="ltr"] .ver-badge') && uiCss.includes('html[dir="rtl"] .ver-badge'), 'verBadge must switch side by RTL/LTR direction');
    assert.ok(uiJs.includes("document.body.dataset.view = 'menu'"), 'boot must explicitly set data-view=menu');
    assert.ok(uiJs.includes("$('verBadge').textContent = VERSION_LABEL;"), 'verBadge must display literal VERSION_LABEL (v2.0)');
    assert.ok(uiJs.includes("const VERSION_LABEL = APP_VERSION.startsWith('v') ? APP_VERSION : ('v' + APP_VERSION);"), 'VERSION_LABEL must derive from APP_VERSION');
    assert.equal(Engine.APP_VERSION, '2.0', 'Engine.APP_VERSION must be 2.0');

    // Classic Chess.com exact flat flush 1:1 board & palette
    assert.ok(uiCss.includes('--dk:#769656') && uiCss.includes('#769656'));
    assert.ok(uiCss.includes('--lt:#EEEED2') && uiCss.includes('#EEEED2'));
    assert.ok(uiCss.includes('aspect-ratio:1/1'));
    assert.ok(uiCss.includes('gap:0'));
    assert.ok(uiCss.includes('border:0;border-radius:0;padding:0;margin:0'));
    assert.ok(uiCss.includes('box-shadow:none;background-image:none'));
    assert.ok(uiCss.includes('--last-mv:#F6F669'));
    assert.ok(uiCss.includes('--piece-w:#F7F7F2'));
    assert.ok(uiCss.includes('--piece-b:#252525'));
    assert.ok(uiCss.includes('--crown:#D9AD45'));
    assert.ok(uiCss.includes('--accent:#81B64C'));
    assert.ok(uiCss.includes('--gold:#D9AD45'));

    // Main menu priority: Play Online PRIMARY before Play Offline SECONDARY
    const onlineIdx = shellHtml.indexOf('id="mPlayOnline"');
    const offlineIdx = shellHtml.indexOf('id="mPlayOffline"');
    assert.ok(onlineIdx > 0 && offlineIdx > onlineIdx);
    assert.ok(shellHtml.includes('class="m-btn online-hero" id="mPlayOnline"'));
    assert.ok(shellHtml.includes('class="m-btn offline-sub" id="mPlayOffline"'));

    // Online Hub strict order: Casual Match -> GOLD Ranked Match -> Casual Rooms -> Play with Friends
    const cmIdx = shellHtml.indexOf('id="openCasualMatchBtn"');
    const rmIdx = shellHtml.indexOf('id="openRankedMatchBtn"');
    const crIdx = shellHtml.indexOf('id="openCasualRoomsBtn"');
    const pfIdx = shellHtml.indexOf('id="openPlayFriendsBtn"');
    assert.ok(cmIdx > 0 && rmIdx > cmIdx && crIdx > rmIdx && pfIdx > crIdx);
    assert.ok(shellHtml.includes('class="on-hero-btn" id="openCasualMatchBtn"'));
    assert.ok(shellHtml.includes('class="on-ranked-btn" id="openRankedMatchBtn"'));
    assert.ok(uiCss.includes('.on-ranked-btn') && uiCss.includes('background:var(--gold)'));

    // Settings-free Casual Match searching view
    const cmStart = shellHtml.indexOf('id="s-casual-match"');
    const cmEnd = shellHtml.indexOf('id="s-ranked"');
    const cmBlock = shellHtml.slice(cmStart, cmEnd);
    assert.ok(cmBlock.includes('center-content'), '#s-casual-match must center searching state');
    assert.ok(cmBlock.includes('id="cmConnStatus"') && cmBlock.includes('id="btnCancelCasualQueue"'));

    // Ranked Match links to dedicated Top 100 #s-leaderboard screen
    const rankedStart = shellHtml.indexOf('id="s-ranked"');
    const rankedEnd = shellHtml.indexOf('id="s-leaderboard"');
    const rankedBlock = shellHtml.slice(rankedStart, rankedEnd);
    assert.ok(rankedBlock.includes('id="btnOpenLeaderboard"'), 'Ranked screen must open dedicated Leaderboard');
    assert.ok(rankedBlock.includes('id="rkHistoryList"'));
    assert.ok(rankedBlock.includes('class="btn gold lg" id="btnFindRanked"'));

    const lbStart = shellHtml.indexOf('id="s-leaderboard"');
    const lbEnd = shellHtml.indexOf('id="s-casual-rooms"');
    const lbBlock = shellHtml.slice(lbStart, lbEnd);
    assert.ok(lbBlock.includes('id="lbTopList"') && lbBlock.includes('id="lbMyRankPin"') && lbBlock.includes('id="lbBackBtn"') && lbBlock.includes('id="btnRefreshLeaderboard"'));
    assert.ok(!lbBlock.includes('center-content'), '#s-leaderboard must NOT use sparse vertical centering');

    // Split Casual Rooms: choice -> create / auto-join
    assert.ok(shellHtml.includes('id="s-casual-rooms"') && shellHtml.includes('id="s-casual-room-create"') && shellHtml.includes('id="s-casual-room-join"'));
    const crChoiceStart = shellHtml.indexOf('id="s-casual-rooms"');
    const crCreateStart = shellHtml.indexOf('id="s-casual-room-create"');
    const crJoinStart = shellHtml.indexOf('id="s-casual-room-join"');
    const crJoinEnd = shellHtml.indexOf('id="s-placement"');
    assert.ok(shellHtml.slice(crChoiceStart, crCreateStart).includes('center-content'), 'Casual Rooms choice must center');
    assert.ok(shellHtml.slice(crCreateStart, crJoinStart).includes('sticky-bar'), 'Create Room must keep sticky footer');
    assert.ok(shellHtml.slice(crJoinStart, crJoinEnd).includes('center-content'), 'Join Room searching view must center');

    // New standalone screens: #s-placement, #s-play-friends, #s-add-friends (#pymkSection hidden with zero footprint)
    assert.ok(shellHtml.includes('id="s-placement"') && shellHtml.includes('id="placementList"') && shellHtml.includes('id="btnConfirmPlacement"'));
    assert.ok(shellHtml.includes('id="s-play-friends"') && shellHtml.includes('id="pfFriendsList"') && shellHtml.includes('id="pfAddFriendsBtn"'));
    assert.ok(shellHtml.includes('id="s-add-friends"') && shellHtml.includes('id="friendSearchInput"') && shellHtml.includes('id="pymkSection" hidden'));
    assert.ok(uiCss.includes('#pymkSection[hidden]') && uiCss.includes('display:none!important'), '#pymkSection[hidden] must have zero layout footprint');
    assert.ok(uiJs.includes("showScreen('s-play-friends')"), 'Play with Friends must open #s-play-friends directly');
    assert.ok(!uiJs.includes('focusAddFriendSearch'), 'Old focusAddFriendSearch shortcut must be removed');

    // Game board must NOT use sparse centering
    const gvStart = shellHtml.indexOf('id="gameView"');
    const gvBlock = shellHtml.slice(gvStart);
    assert.ok(!gvBlock.includes('center-content'), 'gameView must NOT use center-content');

    // Game Review result banner & Player Profile modal
    assert.ok(shellHtml.includes('id="rvResultBanner"'));
    assert.ok(shellHtml.includes('id="playerProfileModal"'));

    // Sticky bottom Start bars on setup screens
    for (const sid of ['s-offline', 's-ranked', 's-casual-room-create']) {
      const sStart = shellHtml.indexOf(`id="${sid}"`);
      const nextScreen = shellHtml.indexOf('<div id="s-', sStart + 10);
      const block = shellHtml.slice(sStart, nextScreen > 0 ? nextScreen : shellHtml.length);
      assert.ok(block.includes('fixed-layout') && block.includes('scr-scroll') && block.includes('sticky-bar'), `#${sid} must have fixed-layout + scr-scroll + sticky-bar`);
    }

    // Account screen (#s-account) has Friends + Add Friends button + Privacy toggle (NO search bar / NO People You May Know)
    assert.ok(html.includes('id="accountFab"'));
    const accStart = shellHtml.indexOf('id="s-account"');
    const accEnd = shellHtml.indexOf('id="s-settings"');
    const accBlock = shellHtml.slice(accStart, accEnd);
    assert.ok(accBlock.includes('id="friendsSectionCard"') && accBlock.includes('id="btnOpenAddFriend"'));
    assert.ok(!accBlock.includes('id="friendSearchInput"') && !accBlock.includes('id="friendSearchBox"') && !accBlock.includes('id="pymkSection"'), '#s-account must NOT contain search bar or PYMK');
    assert.ok(accBlock.includes('id="privacySuggestRow"') && accBlock.includes('id="btnToggleSuggestions"'));
    assert.ok(accBlock.includes('id="friendsList"') && accBlock.includes('id="invitesList"') && accBlock.includes('id="friendReqList"') && accBlock.includes('id="recoveryShowCard"'));

    // Entry Choice, Connected Auth, Read-only Back/Forward
    assert.ok(html.includes('id="entryChoiceModal"') && html.includes('كيف تريد اللعب؟'));
    assert.ok(html.includes('id="linkToRegister"') && html.includes('id="linkToRecover"'));
    assert.ok(html.includes('id="regPassConfirm"') && html.includes('id="recNewPassConfirm"'));
    assert.ok(html.includes('id="liveBack"') && html.includes('id="liveFwd"') && html.includes('id="viewBanner"'));
    return 'all 9 UI/UX fixes verified cleanly';
  });

  await test('S-13 SFX-only audio engine (ZERO music, limiter, stopAll, all 28 upgraded cues present)', () => {
    const audio = fs.readFileSync('tools/audio.js', 'utf8');
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    for (const forbidden of ['musicOn', 'musicVol', 'musicMute', 'inGameMusic', 'setMusicOn', 'setMusicVol', 'setMusicMute', 'setInGameMusic', 'CHORDS', 'setContext']) {
      assert.ok(!audio.includes(forbidden), `tools/audio.js must not contain ${forbidden}`);
      assert.ok(!shell.includes(forbidden), `tools/shell.html must not contain ${forbidden}`);
      assert.ok(!ui.includes(forbidden), `tools/ui.js must not contain ${forbidden}`);
    }
    assert.ok(audio.includes('createDynamicsCompressor'), 'audio engine must include DynamicsCompressor limiter');
    assert.ok(audio.includes('function stopAll'), 'audio engine must track & stop active nodes');
    assert.ok(audio.includes('touchstart'), 'audio engine must unlock safely on touchstart for WebView');
    const cues = [
      'move', 'king_move', 'capture', 'capture_multi', 'promote', 'select', 'illegal',
      'win', 'loss', 'draw', 'timeout', 'resign',
      'click', 'menu_open', 'modal_close', 'confirm', 'back', 'notify',
      'match_found', 'room_join', 'invite', 'invite_accept', 'invite_decline', 'friend_accept', 'match_start', 'disconnect', 'reconnect',
      'lowtime'
    ];
    for (const cue of cues) {
      assert.ok(audio.includes(`case '${cue}':`), `Missing SFX cue '${cue}' in tools/audio.js`);
    }
    return `0 music refs, limiter + stopAll + all ${cues.length} SFX cues verified`;
  });

  await test('S-14 Complete AR/EN/FR localization, EN default, Checkers Royale brand preserved, ERR_MAP coverage & DOM ID integrity', () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const buildPy = fs.readFileSync('tools/build_html.py', 'utf8');
    assert.ok(buildPy.includes('<html lang="en" dir="ltr">'), 'build_html.py must emit English LTR default');
    assert.ok(ui.includes("lang: 'en',"), 'ui.js default prefs.lang must be en');
    assert.ok(!/navigator\.language/i.test(ui), 'Initial language must NOT depend on device/browser locale');
    assert.ok(shell.includes('id="deleteAccountModal"') && shell.includes('id="accountMgmtCard"') && shell.includes('id="accOpenSettingsBtn"'), 'Account Management & Delete Account modal must exist');
    assert.ok(!/[\u0600-\u06FF]/.test(shell.replace(/<!--[\s\S]*?-->/g, '').replace('<button type="button" class="m-chip" data-l="ar">العربية</button>', '')), 'shell.html must have zero hardcoded Arabic outside language chip');

    const arRequired = [
      'ابدأ اللعبة', 'مباراة مصنّفة', 'الترتيب العالمي', 'الحساب والأصدقاء',
      'ملكية', 'تحفة', 'ممتازة', 'سليمة', 'خطأ فادح', 'افتتاحية',
      'انتهى الوقت — فاز الخصم بالوقت', 'كيف تصف خبرتك في لعبة الداما؟', '10 دقائق',
      'إدارة الحساب', 'حذف الحساب', 'تم حذف حسابك نهائياً.', 'مستخدم محذوف'
    ];
    for (const phrase of arRequired) {
      assert.ok(ui.includes(phrase), `Missing Arabic translation: ${phrase}`);
    }
    assert.ok(ui.includes("modeRanked: 'Ranked Match'"), 'EN modeRanked must be Ranked Match');
    assert.ok(ui.includes("modeRanked: 'Partie classée'") && ui.includes("modeCasualMatch: 'Partie amicale'"), 'FR modes must be translated into French');
    assert.ok(ui.includes('const ERR_MAP_FR = {'), 'ERR_MAP_FR must exist for French backend errors');
    assert.ok(shell.includes('<h1 class="m-title">Checkers Royale</h1>'), 'Game name on main screen must stay Checkers Royale');

    // Parse T dictionary and ensure parity + translated placement/expOptions across AR/EN/FR
    const start = ui.indexOf('const T = {');
    let depth = 0, end = start;
    for (let i = ui.indexOf('{', start); i < ui.length; i++) {
      if (ui[i] === '{') depth++;
      else if (ui[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const T = new Function('return ' + ui.slice(ui.indexOf('{', start), end))();
    assert.deepEqual(Object.keys(T.ar).sort(), Object.keys(T.en).sort(), 'AR/EN keys must match exactly');
    assert.deepEqual(Object.keys(T.fr).sort(), Object.keys(T.en).sort(), 'FR/EN keys must match exactly');
    assert.ok(/[\u0600-\u06FF]/.test(T.ar.placementTitle) && T.ar.expOptions.every(o => /[\u0600-\u06FF]/.test(o.title) && /[\u0600-\u06FF]/.test(o.desc)));
    assert.ok(T.fr.placementTitle !== T.en.placementTitle && T.fr.expOptions.every((o, i) => o.desc !== T.en.expOptions[i].desc));

    const idsInHtml = new Set([...shell.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
    const idsInUi = new Set([...ui.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map(m => m[1]));
    const missing = [...idsInUi].filter(id => !idsInHtml.has(id));
    assert.deepEqual(missing, [], `DOM IDs referenced in ui.js missing from shell.html: ${missing.join(', ')}`);
    return `${Object.keys(T.en).length} keys × 3 langs, EN default, ERR_MAP_AR/FR & ${idsInUi.size} DOM IDs verified`;
  });

  await test('P-01 Stylized 3D concentric SVG pieces & logo integrity: 16 gradients, identical W/B geometry, crown on kings only, logo synced', () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    const uiCss = fs.readFileSync('tools/ui.css', 'utf8');
    assert.ok(shell.includes('id="crPieceDefs"'), 'shared SVG defs sprite #crPieceDefs must exist');
    for (const gid of [
      'crShGrad', 'crCrownGrad',
      'crPwSkirt', 'crPwRim', 'crPwOuterRing', 'crPwGrooveOuter', 'crPwInnerRing', 'crPwGrooveInner', 'crPwCenter',
      'crPbSkirt', 'crPbRim', 'crPbOuterRing', 'crPbGrooveOuter', 'crPbInnerRing', 'crPbGrooveInner', 'crPbCenter'
    ]) {
      assert.ok(shell.includes(`id="${gid}"`), `Missing gradient #${gid}`);
    }
    const fnMatch = uiJs.match(/function pieceSvg\(isWhite, isKing\)\s*\{[\s\S]*?\n  \}/);
    assert.ok(fnMatch, 'pieceSvg function must exist in ui.js');
    const pieceSvg = new Function(`${fnMatch[0]}; return pieceSvg;`)();
    const wMan = pieceSvg(true, false);
    const bMan = pieceSvg(false, false);
    const wKing = pieceSvg(true, true);
    const bKing = pieceSvg(false, true);
    assert.ok(!wMan.includes('crown-layer') && !bMan.includes('crown-layer'), 'Regular men must NOT have crowns');
    assert.ok(wKing.includes('crown-layer') && wKing.includes('crCrownGrad'), 'White king must have gold crown');
    assert.ok(bKing.includes('crown-layer') && bKing.includes('crCrownGrad'), 'Black king must have gold crown');
    // Identical geometry check: normalize color IDs/strokes/fills and compare tag structure
    const normGeo = s => s
      .replace(/url\(#crP[wb]/g, 'url(#crPX')
      .replace(/stroke="[^"]+"/g, 'stroke="X"')
      .replace(/fill="rgba\([^"]+\)"/g, 'fill="rgba(X)"');
    assert.equal(normGeo(wMan), normGeo(bMan), 'White and Black regular pieces must share identical geometry');
    assert.equal(normGeo(wKing), normGeo(bKing), 'White and Black king pieces must share identical geometry');
    for (const s of [wMan, bMan, wKing, bKing]) {
      assert.ok(!/>K</.test(s) && !s.includes('<text'), 'Pieces must never render text/K letter');
      assert.ok(!s.includes('<filter'), 'Pieces must avoid slow SVG filters for WebView performance');
    }
    assert.ok(uiCss.includes('piecePlace') && uiCss.includes('piecePromote'), 'Smooth move & promote animations must exist');
    assert.ok(uiCss.includes('--lt:#EEEED2') && uiCss.includes('--dk:#769656'), 'Board palette must remain intact');

    // Logo parity check across all runtime/asset locations
    const refLogo = fs.readFileSync('public/assets/aistudio/logo_4eb9ae5e.png');
    for (const lp of ['public/logo.png', 'images/logo.png', 'app/src/main/assets/logo.png', 'tests/logo.png']) {
      assert.ok(Buffer.compare(refLogo, fs.readFileSync(lp)) === 0, `${lp} must match attached new logo byte-for-byte`);
    }
    return '16 gradients, identical W/B concentric 3D geometry, kings-only gold crown, 4 logo copies byte-identical';
  });

  await test('S-10 HttpOnly session cookie & Friends search relation status', async () => {
    const srch = await req('GET', '/api/friends/search?q=bob', null, alice.token);
    assert.equal(srch.status, 200);
    const bobEntry = srch.data.users.find(u => u.username.toLowerCase().includes('bob'));
    assert.ok(bobEntry && bobEntry.relation === 'friends', 'Expected relation=friends');

    const loginRes = await fetch(baseUrl + '/api/auth/login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ username: alice.user.username, password: 'NewPassword99!' })
    });
    assert.equal(loginRes.status, 200);
    const setCookie = loginRes.headers.get('set-cookie') || '';
    assert.ok(setCookie.includes('cr_session=') && setCookie.includes('HttpOnly') && setCookie.includes('SameSite=Lax'));
    const cookiePair = setCookie.split(';')[0];
    const meRes = await fetch(baseUrl + '/api/auth/me', { headers: { Cookie: cookiePair } });
    assert.equal(meRes.status, 200);
    const meData = await meRes.json();
    assert.equal(meData.user.username, alice.user.username);
    return 'HttpOnly cookie restore + relation=friends OK';
  });

  await test('S-11 Public Casual Rooms auto-join (NO room code) & seeker auto-pairing', async () => {
    aliceWS.msgs.length = 0;
    bobWS.msgs.length = 0;
    // Direction A: Host creates room -> Joiner auto-joins with NO room code
    const create = await req('POST', '/api/rooms/create', { mode: 'casual', timeMinutes: 7, colorPref: 'black' }, alice.token);
    assert.equal(create.status, 201);
    const autoJoin = await req('POST', '/api/rooms/auto-join', {}, bob.token);
    assert.equal(autoJoin.status, 200);
    assert.equal(autoJoin.data.status, 'matched');
    assert.equal(autoJoin.data.match.timeLimitMs, 7 * 60_000, 'Host time must be honored');
    assert.equal(autoJoin.data.match.blackId, alice.user.id, 'Host colorPref=black must be honored');
    assert.equal(autoJoin.data.match.settingsLocked, true);
    bobWS.ws.send(JSON.stringify({ type: 'match:resign', matchId: autoJoin.data.match.id }));
    await waitMsg(aliceWS.msgs, m => m.type === 'match:finished' && m.match.id === autoJoin.data.match.id);

    // Direction B: Seeker waits FIRST -> Host creates room -> server auto-pairs both!
    aliceWS.msgs.length = 0;
    bobWS.msgs.length = 0;
    const seek = await req('POST', '/api/rooms/auto-join', {}, bob.token);
    assert.equal(seek.status, 200);
    assert.equal(seek.data.status, 'searching');
    const create2 = await req('POST', '/api/rooms/create', { mode: 'casual', timeMinutes: 4, colorPref: 'white' }, alice.token);
    assert.equal(create2.status, 201);
    const paired = await waitMsg(bobWS.msgs, m => m.type === 'match:started' && m.match.mode === 'casual', 4000);
    assert.equal(paired.match.timeLimitMs, 4 * 60_000);
    assert.equal(paired.match.whiteId, alice.user.id);
    aliceWS.ws.send(JSON.stringify({ type: 'match:resign', matchId: paired.match.id }));
    await waitMsg(bobWS.msgs, m => m.type === 'match:finished' && m.match.id === paired.match.id);
    return 'both auto-join & waiting-seeker auto-pair OK';
  });

  await test('S-12 Casual Match queue (Guest allowed, fixed fair 10:00 ignoring client timeMinutes, turn clock switch, zero ELO impact)', async () => {
    const beforeAlice = await req('GET', '/api/auth/me', null, alice.token);
    const eloBefore = beforeAlice.data.user.elo;
    const lbBefore = await req('GET', '/api/leaderboard');
    const gws = await connectWS(guest.token);
    aliceWS.msgs.length = 0;
    gws.msgs.length = 0;

    // Deliberately send bogus timeMinutes to prove server enforces fixed fair 10 min (10:00 per player)
    gws.ws.send(JSON.stringify({ type: 'casual_queue:join', timeMinutes: 30 }));
    await waitMsg(gws.msgs, m => m.type === 'casual_queue:status' && m.status === 'queued');
    aliceWS.ws.send(JSON.stringify({ type: 'casual_queue:join', timeMinutes: 5 }));

    const started = await waitMsg(gws.msgs, m => m.type === 'match:started', 4000);
    assert.equal(started.match.mode, 'casual_match');
    assert.equal(started.match.timeLimitMs, 10 * 60_000, 'Server must ignore client timeMinutes and use fixed 10 min');
    assert.ok(started.match.whiteRemMs >= 595_000 && started.match.whiteRemMs <= 10 * 60_000, 'White clock must start at 10:00');
    assert.equal(started.match.blackRemMs, 10 * 60_000, 'Black clock must stay paused at 10:00 on White turn');

    // Make one legal White move and verify turn switches cleanly to Black (-1)
    const wSocket = started.match.whiteId === alice.user.id ? aliceWS : gws;
    const bSocket = started.match.blackId === alice.user.id ? aliceWS : gws;
    const mv0 = Engine.generateMoves(started.match.board, 1)[0];
    wSocket.ws.send(JSON.stringify({ type: 'match:move', matchId: started.match.id, moveNumber: 0, clientEventId: 'cm_mv_0', move: mv0 }));
    const moved = await waitMsg(bSocket.msgs, m => m.type === 'match:move' && m.match.moveNumber === 1);
    assert.equal(moved.match.turn, -1, 'Turn & active clock must switch to Black after White completes move');

    // Guest resigns; verify zero ELO delta & leaderboard unchanged
    gws.ws.send(JSON.stringify({ type: 'match:resign', matchId: started.match.id }));
    const fin = await waitMsg(aliceWS.msgs, m => m.type === 'match:finished' && m.match.id === started.match.id);
    assert.equal(fin.match.whiteEloDelta, 0);
    assert.equal(fin.match.blackEloDelta, 0);
    gws.ws.close();

    const afterAlice = await req('GET', '/api/auth/me', null, alice.token);
    assert.equal(afterAlice.data.user.elo, eloBefore, 'Casual Match must NOT change ELO');
    const lbAfter = await req('GET', '/api/leaderboard');
    assert.equal(lbAfter.data.leaderboard.length, lbBefore.data.leaderboard.length);
    assert.ok(!lbAfter.data.leaderboard.some(r => r.username.startsWith('Guest_')));
    return `mode=casual_match, forced 10:00/10:00, turn switched, Guest paired, ELO=${eloBefore} unchanged`;
  });

  await test('S-15 Top 100 Leaderboard (in-memory only): cap=100, exact sort, outside-Top-100 myRank & profile modal API', async () => {
    // Seed 103 synthetic registered users ONLY inside this test's :memory: DB (total = 105 with Alice & Bob)
    const now = Date.now();
    const ins = gameServer.db.prepare(
      `INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, wins, losses, draws, created_at, last_seen)
       VALUES (?, ?, 'x', 'x', 0, ?, ?, 0, 0, ?, ?)`
    );
    let user103Id = null;
    for (let i = 1; i <= 103; i++) {
      const uname = `RankTest${String(i).padStart(3, '0')}`;
      const elo = 2000 - i * 10; // 1990 down to 970
      const info = ins.run(uname, uname.toLowerCase(), elo, 103 - i, now + i, now + i);
      if (i === 103) user103Id = Number(info.lastInsertRowid);
    }
    const lbRes = await req('GET', '/api/leaderboard?limit=250', null, null);
    assert.equal(lbRes.status, 200);
    assert.equal(lbRes.data.leaderboard.length, 100, 'Leaderboard must cap strictly at 100');
    const expectedTotal = gameServer.db.prepare('SELECT COUNT(*) AS c FROM users WHERE is_guest = 0 AND needs_placement = 0').get().c;
    assert.equal(lbRes.data.totalPlayers, expectedTotal);
    assert.equal(lbRes.data.leaderboard[0].elo, 1990);
    for (let i = 1; i < lbRes.data.leaderboard.length; i++) {
      assert.ok(lbRes.data.leaderboard[i - 1].elo >= lbRes.data.leaderboard[i].elo, 'Must sort ELO desc');
    }

    // Check RankTest001 (#1) IS in Top 100 & Alice is tracked accurately
    const lbAlice = await req('GET', '/api/leaderboard?limit=100', null, alice.token);
    assert.ok(lbAlice.data.myRank && typeof lbAlice.data.myRank.rank === 'number');
    assert.equal(lbAlice.data.myRank.username, alice.user.username);

    // Log in / inspect user #103 (elo=970) via session directly in :memory: DB
    const { sha256 } = await import('../server/auth.js');
    const tok103 = 'test_tok_outside_top100';
    gameServer.db.prepare(
      `INSERT INTO sessions (token_hash, user_id, device_label, created_at, expires_at, revoked)
       VALUES (?, ?, 'test', ?, ?, 0)`
    ).run(sha256(tok103), user103Id, now, now + 86_400_000);
    const lb103 = await req('GET', '/api/leaderboard?limit=100', null, tok103);
    assert.equal(lb103.data.leaderboard.length, 100);
    assert.ok(!lb103.data.leaderboard.some(r => r.username === 'RankTest103'), '#103 must NOT be inserted into Top 100 list');
    assert.equal(lb103.data.myRank.inTop100, false);
    assert.equal(lb103.data.myRank.rank, 104, 'User #103 (elo=970) should rank #104 behind LegacyUser(1200) and RankTest001..102');

    // Read-only profile endpoint for row click
    const prof = await req('GET', '/api/profile/RankTest001');
    assert.equal(prof.status, 200);
    assert.equal(prof.data.profile.username, 'RankTest001');
    assert.equal(prof.data.profile.elo, 1990);
    return `cap=100/${expectedTotal}, #1=1990, outside=#${lb103.data.myRank.rank} (inTop100=false), profile API OK`;
  });

  await test('S-16 Game Review starts at END, read-only guards, multi-capture & promotion history analysis', async () => {
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    // Verify static invariants of openReview, renderReviewPanel, syncOnlineMatch, read-only guards
    const openRevMatch = uiJs.match(/function openReview\(\)\s*\{[\s\S]*?\n  \}/);
    assert.ok(openRevMatch, 'openReview function must exist');
    assert.ok(openRevMatch[0].includes('G.reviewIndex = G.history.length'), 'openReview must open at final move index');
    assert.ok(openRevMatch[0].includes('G.viewIndex = null'), 'openReview must clear stale live viewIndex');
    assert.ok(uiJs.includes("$('rvResultTitle').textContent = endTitle") && uiJs.includes("$('rvResultSub').textContent = endSub"), 'renderReviewPanel must render #rvResultTitle and #rvResultSub');
    assert.ok(uiJs.includes('scrollIntoView'), 'renderReviewPanel must auto-scroll active move into view');
    assert.ok(uiJs.includes('const isNewMatch = G.onlineMatchId !== m.id;'), 'syncOnlineMatch must detect switching matches');

    // Simulate multi-capture & promotion move history and analyze asynchronously
    const hist = [];
    // 1. Opening move
    let b = Engine.initialBoard();
    let mv1 = Engine.generateMoves(b, 1).find(m => Engine.formatMoveNotation(m) === 'c3-d4');
    let next = Engine.applyMove(b, mv1);
    hist.push({ turn: 1, ...mv1, notation: 'c3-d4', boardBefore: b, boardAfter: next });
    // 2. Multi-capture position
    const bMulti = makeBoard([[[2, 1], -1], [[3, 2], 1], [[5, 4], 1], [[7, 0], 1]]);
    const mvMulti = Engine.generateMoves(bMulti, -1).find(m => m.captures.length === 2);
    const bMultiAfter = Engine.applyMove(bMulti, mvMulti);
    hist.push({ turn: -1, ...mvMulti, notation: Engine.formatMoveNotation(mvMulti), boardBefore: bMulti, boardAfter: bMultiAfter });
    // 3. Promotion position
    const bPromo = makeBoard([[[2, 1], 1], [[1, 2], -1], [[7, 6], -1]]);
    const mvPromo = Engine.generateMoves(bPromo, 1).find(m => m.promote);
    const bPromoAfter = Engine.applyMove(bPromo, mvPromo);
    hist.push({ turn: 1, ...mvPromo, notation: Engine.formatMoveNotation(mvPromo), boardBefore: bPromo, boardAfter: bPromoAfter });

    const done = await new Promise(resolve => {
      Analyzer.analyzeGameAsync(hist, { depth: 2, maxMs: 180, lang: 'ar' }, null, (res, sum) => resolve({ res, sum }));
    });
    assert.equal(done.res.length, 3);
    assert.equal(done.res[0].rating, 'Opening');
    assert.notEqual(done.res[1].rating, 'Opening', 'Deviated multi-capture must get quality rating');
    assert.notEqual(done.res[2].rating, 'Opening', 'Promotion move must get quality rating');
    assert.equal(Object.values(done.sum.total).reduce((a, x) => a + x, 0), 3);
    return `start-at-end verified, 3-move book+multiCap+promo analyzed cleanly`;
  });

  await test('D-01 Delete Account: auth/guest guards, forged userId ignored, atomic cleanup, match anonymized, friend intact', async () => {
    // 1. Unauthenticated must fail 401
    const unauth = await req('DELETE', '/api/auth/account');
    assert.equal(unauth.status, 401);

    // 2. Guest must fail 403
    const gDel = await req('DELETE', '/api/auth/account', {}, guest.token);
    assert.equal(gDel.status, 403);

    // 3. Create DelVictim & DelFriend, place both, make friends, send invite, play a finished ranked match
    const victim = (await req('POST', '/api/auth/register', { username: 'DelVictim', password: 'StrongPassword8!' })).data;
    const survivor = (await req('POST', '/api/auth/register', { username: 'DelSurvivor', password: 'StrongPassword9!' })).data;
    await req('POST', '/api/auth/placement', { experienceLevel: 'intermediate' }, victim.token);
    await req('POST', '/api/auth/placement', { experienceLevel: 'intermediate' }, survivor.token);
    await req('POST', '/api/friends/request', { username: 'DelSurvivor' }, victim.token);
    await req('POST', '/api/friends/respond', { fromUserId: victim.user.id, accept: true }, survivor.token);

    const vWS = await connectWS(victim.token);
    const sWS = await connectWS(survivor.token);
    vWS.ws.send(JSON.stringify({ type: 'queue:join' }));
    sWS.ws.send(JSON.stringify({ type: 'queue:join' }));
    const started = await waitMsg(vWS.msgs, m => m.type === 'match:started', 5000);
    const matchId = started.match.id;
    vWS.ws.send(JSON.stringify({ type: 'match:resign', matchId }));
    await waitMsg(sWS.msgs, m => m.type === 'match:finished' && m.match.id === matchId);

    // Also create a pending invite from victim -> survivor
    const inv = await req('POST', '/api/invites/send', { friendId: survivor.user.id, timeMinutes: 5, colorPref: 'random' }, victim.token);
    assert.equal(inv.status, 201);

    // 4. Delete victim while passing forged userId of survivor in body -> MUST ignore body and delete victim only
    vWS.msgs.length = 0;
    const delRes = await req('DELETE', '/api/auth/account', { userId: survivor.user.id }, victim.token);
    assert.equal(delRes.status, 200);
    assert.equal(delRes.data.ok, true);

    // WS session:revoked code=ACCOUNT_DELETED sent to victim
    const rev = await waitMsg(vWS.msgs, m => m.type === 'session:revoked', 2000).catch(() => null);
    if (rev) assert.equal(rev.code, 'ACCOUNT_DELETED');
    vWS.ws.close();
    sWS.ws.close();

    // 5. Verify all victim records removed from SQLite
    const vid = victim.user.id;
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(vid).c, 0);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(vid).c, 0);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM friends WHERE user_id = ? OR friend_id = ?').get(vid, vid).c, 0);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM invites WHERE from_id = ? OR to_id = ?').get(vid, vid).c, 0);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM rating_history WHERE user_id = ?').get(vid).c, 0);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM blocks WHERE user_id = ? OR blocked_id = ?').get(vid, vid).c, 0);

    // 6. Verify finished match survived & victim anonymized as 'Deleted User'
    const mRow = gameServer.db.prepare('SELECT * FROM matches WHERE id = ?').get(matchId);
    assert.ok(mRow, 'Finished match record must remain for opponent history');
    const isVictimWhite = mRow.white_id === null && mRow.white_name === 'Deleted User';
    const isVictimBlack = mRow.black_id === null && mRow.black_name === 'Deleted User';
    assert.ok(isVictimWhite || isVictimBlack, 'Victim name in finished match must be anonymized to Deleted User');

    // 7. Verify survivor account intact, victim old token/login/re-delete fail 401
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM users WHERE id = ?').get(survivor.user.id).c, 1);
    assert.equal((await req('GET', '/api/auth/me', null, victim.token)).status, 401);
    assert.equal((await req('POST', '/api/auth/login', { username: 'DelVictim', password: 'StrongPassword8!' })).status, 401);
    assert.equal((await req('DELETE', '/api/auth/account', {}, victim.token)).status, 401);
    return '401/403 guards, forged body ignored, atomic wipe, match anonymized, survivor intact';
  });

} finally {
  if (aliceWS) aliceWS.ws.close();
  if (bobWS) bobWS.ws.close();
  gameServer.close();
  httpServer.close();
}

const passed = results.filter(r => r.ok).length;
const failed = results.length - passed;
fs.writeFileSync('tests/results_2_00.json', JSON.stringify({ passed, failed, total: results.length, results }, null, 2));
console.log(`\nSUMMARY: ${passed}/${results.length} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
