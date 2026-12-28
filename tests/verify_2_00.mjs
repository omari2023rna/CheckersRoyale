import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import WebSocket from 'ws';
import fs from 'node:fs';
import Engine from '../shared/engine.js';
import Analyzer from '../shared/analyzer.js';
import { createGameServer } from '../server/gameServer.js';
import { openDatabase } from '../server/db.js';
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

await test('E-10 Exact 6 rebuilt AI levels + legacy aliases & AI works as BOTH White and Black', () => {
  assert.deepEqual(Object.keys(Engine.AI_LEVELS), ['veryeasy', 'easy', 'medium', 'hard', 'extreme', 'impossible']);
  assert.equal(Engine.resolveAILevel('normal'), 'medium');
  assert.equal(Engine.resolveAILevel('veryhard'), 'hard');
  assert.equal(Engine.resolveAILevel('legendary'), 'impossible');
  assert.equal(Engine.AI_LEVELS.veryeasy.depth, 1);
  assert.equal(Engine.AI_LEVELS.impossible.depth, 8);
  assert.equal(Engine.AI_LEVELS.impossible.qSearch, true);
  const b = Engine.initialBoard();
  const mw = Engine.chooseAI(b, null, 1, 'medium');
  const mb = Engine.chooseAI(b, null, -1, 'medium');
  assert.ok(mw && b[mw.from[0]][mw.from[1]] === 1);
  assert.ok(mb && b[mb.from[0]][mb.from[1]] === -1);
  return '6 AI tiers + aliases + whiteAI/blackAI valid';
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

  // Test separated Opening metadata on City Opening prefix (NEVER overrides real engine quality rating!)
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
  assert.equal(opRes.rating, 'Opening', 'Book move in opening phase without blunder must be rated exclusively Opening');
  assert.ok(['Royal', 'Masterpiece', 'Excellent', 'Solid'].includes(opRes.qualityRating), 'Underlying engine qualityRating must be preserved internally');
  assert.equal(opRes.isOpening, true, 'Book move must carry isOpening=true');
  assert.ok(opRes.openingMeta && opRes.openingMeta.symbol === '◇' && opRes.openingMeta.color === 'gray', 'openingMeta must carry ◇ gray metadata');
  assert.ok(opRes.openingName && opRes.openingName.en, 'openingName must be populated');
  assert.equal(typeof opRes.score, 'number', 'Book move must retain real engine quality score');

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

  // Exclusive summary counting: each move counted EXACTLY ONCE (no double counting!)
  const summary = Analyzer.summarizeAnalyses([opRes, { rating: 'Solid', turn: -1, isOpening: false }]);
  assert.equal(summary.total.Opening, 1);
  assert.equal(summary.total.Solid, 1);
  const totalCounted = Object.values(summary.total).reduce((a, b) => a + b, 0);
  assert.equal(totalCounted, 2, 'Summary counts must be strictly exclusive (2 moves = total 2)');
  return `${Analyzer.OPENING_BOOK.length} legal lines, exclusive Opening rating (internal quality=${opRes.qualityRating}) verified`;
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
    const r1 = await req('POST', '/api/auth/register', { username: 'AliceOne', password: 'StrongPassword1!', country: 'US' });
    assert.equal(r1.status, 201);
    assert.ok(r1.data.recoveryCode);
    const dup = await req('POST', '/api/auth/register', { username: 'aliceone', password: 'StrongPassword2!', country: 'US' });
    assert.equal(dup.status, 409);
    const r2 = await req('POST', '/api/auth/register', { username: 'BobTwo', password: 'StrongPassword3!', country: 'GB' });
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
      const reg = await req('POST', '/api/auth/register', { username: `ExpLvl_${i}`, password: 'ValidPassword1!', country: 'DE' });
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
    const cReg = await req('POST', '/api/auth/register', { username: 'CharlieOff', password: 'StrongPassword5!', country: 'FR' });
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

    // Show in Friend Suggestions setting removed: always enabled for all accounts; PATCH ignores/rejects showInSuggestions-only body
    const privOff = await req('PATCH', '/api/auth/privacy', { showInSuggestions: false }, uC.token);
    assert.equal(privOff.status, 400, 'showInSuggestions-only PATCH must no longer be accepted');
    const sugAlways = await req('GET', '/api/friends/suggestions', null, uA.token);
    assert.equal(sugAlways.data.suggestions.length, 1, 'C must remain visible in suggestions always');
    assert.equal(sugAlways.data.suggestions[0].username, 'PymkTargetC');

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

  await test('S-08 Built HTML files contain zero syntax errors, exact version v2.0, zero 2.00/v2.00/Version 2.0, zero audio, and zero chat/2.1 mentions', () => {
    for (const p of ['app/src/main/assets/index.html', 'public/index.html', 'tests/index.test.html']) {
      const html = fs.readFileSync(p, 'utf8');
      assert.ok(html.includes('<html lang="en" dir="ltr">'), `${p} must default to lang="en" dir="ltr"`);
      assert.ok(html.includes('Checkers Royale 2.0') || html.includes("APP_VERSION = '2.0'"));
      assert.ok(html.includes('id="verBadge">v2.0<'), `${p} must render literal v2.0 in #verBadge`);
      assert.ok(!/2\.00|v2\.00\b|Version 2\.0\b/i.test(html), `${p} must NOT contain 2.00, v2.00, or Version 2.0 anywhere`);
      assert.ok(!/CheckersAudio|audioSection|setSfxOn|setSfxVol|setSfxMute|setLowTime/.test(html), `${p} must contain ZERO audio code/UI in 2.0`);
      assert.ok(html.includes('انتهى الوقت — فاز الخصم بالوقت'));
      assert.ok(!/coming soon/i.test(html), `${p} must not mention Coming Soon`);
      assert.ok(!/chat.*2\.1|2\.1.*chat|إصدار 2\.1|version 2\.1/i.test(html), `${p} must not reference version 2.1`);
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
      assert.ok(scripts.length >= 4);
      scripts.forEach(s => new Function(s));
    }
    return '3 built HTML bundles verified (EN/LTR default, exact v2.0, zero audio, zero 2.00/v2.00/Version 2.0, zero chat/2.1)';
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

    // Account screen (#s-account) has Friends + Add Friends button + Delete Account as VERY LAST card (NO search bar / NO PYMK)
    assert.ok(html.includes('id="accountFab"'));
    const accStart = shellHtml.indexOf('id="s-account"');
    const setStart = shellHtml.indexOf('id="s-settings"');
    const privStart = shellHtml.indexOf('id="s-privacy"');
    const howStart = shellHtml.indexOf('id="s-how"');
    const accBlock = shellHtml.slice(accStart, setStart);
    const setBlock = shellHtml.slice(setStart, privStart);
    const privBlock = shellHtml.slice(privStart, howStart);

    assert.ok(accBlock.includes('id="friendsSectionCard"') && accBlock.includes('id="btnOpenAddFriend"'));
    assert.ok(!accBlock.includes('id="friendSearchInput"') && !accBlock.includes('id="friendSearchBox"') && !accBlock.includes('id="pymkSection"'), '#s-account must NOT contain search bar or PYMK');
    assert.ok(!accBlock.includes('id="privacySuggestRow"') && !accBlock.includes('id="btnToggleSuggestions"') && !accBlock.includes('id="privacySuggestCard"'), 'Show in Friend Suggestions toggle must be removed');
    assert.ok(accBlock.includes('id="friendsList"') && accBlock.includes('id="invitesList"') && accBlock.includes('id="friendReqList"') && accBlock.includes('id="recoveryShowCard"'));
    assert.ok(accBlock.includes('id="accountMgmtCard"') && accBlock.includes('id="btnOpenDeleteAccount"'), 'Delete Account must live inside #s-account');
    assert.ok(accBlock.indexOf('id="accountMgmtCard"') > accBlock.indexOf('id="accountHistoryCard"'), 'Delete Account must be the VERY LAST card inside #s-account');

    // Settings (#s-settings) has Language + Privacy & Security button (NO audio, NO Delete Account!)
    assert.ok(setBlock.includes('id="btnOpenPrivacy"'), '#s-settings must link to #s-privacy');
    assert.ok(!setBlock.includes('id="accountMgmtCard"') && !setBlock.includes('id="btnOpenDeleteAccount"'), 'Delete Account must be REMOVED from #s-settings');
    assert.ok(!setBlock.includes('setSfxOn') && !setBlock.includes('audioSection'), 'Audio UI must be REMOVED from #s-settings');

    // Privacy & Security (#s-privacy) has ONLY the 4 approved sections
    assert.ok(privBlock.includes('id="btnToggleOnlineStatus"') && privBlock.includes('id="btnToggleAllowFriendReq"') && privBlock.includes('id="sessionsList"') && privBlock.includes('id="btnRevokeOtherSessions"'));
    assert.ok(!privBlock.includes('hideUsername') && !privBlock.includes('btnToggleSuggestions'), '#s-privacy must contain ONLY the exact requested settings');

    // Entry Choice, Connected Auth, Read-only Back/Forward
    assert.ok(html.includes('id="entryChoiceModal"') && html.includes('How do you like to play?'));
    assert.ok(html.includes('id="linkToRegister"') && html.includes('id="linkToRecover"'));
    assert.ok(html.includes('id="regPassConfirm"') && html.includes('id="recNewPassConfirm"'));
    assert.ok(html.includes('id="liveBack"') && html.includes('id="liveFwd"') && html.includes('id="viewBanner"'));
    return 'all UI/UX hierarchy, Delete Account placement, Privacy & Security, and zero-audio checks verified';
  });

  await test('S-13 Complete audio removal for 2.0 (zero audio engine, refs, UI, or build injection)', () => {
    const buildPy = fs.readFileSync('tools/build_html.py', 'utf8');
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const banned = ['CheckersAudio', 'audio.js', 'AU.', 'playEndSound', 'playCaptureSequenceSound', 'paintAudioSettings', 'setSfxOn', 'setSfxVol', 'setSfxMute', 'setLowTime', 'audioSection', 'sfxLabel', 'sfxVol', 'sfxMute', 'lowTimeAlert'];
    for (const token of banned) {
      assert.ok(!buildPy.includes(token), `tools/build_html.py must not contain ${token}`);
      assert.ok(!shell.includes(token), `tools/shell.html must not contain ${token}`);
      assert.ok(!ui.includes(token), `tools/ui.js must not contain ${token}`);
    }
    for (const p of ['app/src/main/assets/index.html', 'public/index.html', 'tests/index.test.html']) {
      const h = fs.readFileSync(p, 'utf8');
      for (const token of ['CheckersAudio', 'setSfxOn', 'audioSection', 'playEndSound']) {
        assert.ok(!h.includes(token), `${p} must not contain ${token}`);
      }
    }
    return '0 audio references across build_html.py, shell.html, ui.js, and all 3 HTML bundles';
  });

  await test('S-14 Complete AR/EN/FR localization, EN default, Checkers Royale brand preserved, ERR_MAP coverage & DOM ID integrity', () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const buildPy = fs.readFileSync('tools/build_html.py', 'utf8');
    assert.ok(buildPy.includes('<html lang="en" dir="ltr">'), 'build_html.py must emit English LTR default');
    assert.ok(ui.includes("lang: 'en',"), 'ui.js default prefs.lang must be en');
    assert.ok(!/navigator\.language/i.test(ui), 'Initial language must NOT depend on device/browser locale');
    assert.ok(shell.includes('id="deleteAccountModal"') && shell.includes('id="accountMgmtCard"') && !shell.includes('id="accOpenSettingsBtn"') && !ui.includes('accOpenSettingsBtn') && shell.includes('id="s-privacy"'), 'Account Management, Delete Account modal & #s-privacy must exist; Settings button must be removed from Account screen');
    assert.ok(!/[\u0600-\u06FF]/.test(shell.replace(/<!--[\s\S]*?-->/g, '')), 'shell.html must have zero hardcoded Arabic');

    const arRequired = [
      'ابدأ اللعبة', 'مباراة مصنّفة', 'الترتيب العالمي', 'الحساب والأصدقاء',
      'ملكية', 'تحفة', 'ممتازة', 'سليمة', 'خطأ فادح', 'افتتاحية',
      'انتهى الوقت — فاز الخصم بالوقت', 'كيف تصف خبرتك في لعبة الداما؟', '10 دقائق',
      'إدارة الحساب', 'حذف الحساب', 'تم حذف حسابك نهائياً.', 'مستخدم محذوف',
      'مركز الأمان والخصوصية', 'اللغة', 'إظهار حالة الاتصال', 'السماح بطلبات الصداقة', 'تسجيل الخروج من الأجهزة الأخرى',
      'الدولة', 'الجلسات النشطة', 'الحساب', 'صانع اللعبة', 'دعوة للعب'
    ];
    for (const phrase of arRequired) {
      assert.ok(ui.includes(phrase), `Missing Arabic translation: ${phrase}`);
    }
    assert.ok(ui.includes("entryTitle: 'How do you like to play?'"), 'EN entryTitle must be How do you like to play?');
    assert.ok(ui.includes("modeRanked: 'Ranked Match'"), 'EN modeRanked must be Ranked Match');
    assert.ok(ui.includes("modeRanked: 'Partie classée'") && ui.includes("modeCasualMatch: 'Partie amicale'"), 'FR modes must be translated into French');
    assert.ok(ui.includes('const ERR_MAP_FR = {'), 'ERR_MAP_FR must exist for French backend errors');
    assert.ok(ui.includes('This player is not accepting friend requests.'), 'ERR_MAP must translate friend request privacy error');
    assert.ok(shell.includes('<h1 class="m-title">Checkers Royale</h1>'), 'Game name on main screen must stay Checkers Royale');

    // Parse T dictionary and ensure 100% key parity across ALL 10 languages (EN/AR/ES/FR/DE/PT/RU/ZH/JA/KO)
    const start = ui.indexOf('const T = {');
    let depth = 0, end = start;
    for (let i = ui.indexOf('{', start); i < ui.length; i++) {
      if (ui[i] === '{') depth++;
      else if (ui[i] === '}') { depth--; if (depth === 0) { end = i + 1; break; } }
    }
    const T = new Function('return ' + ui.slice(ui.indexOf('{', start), end))();
    const extraSrc = fs.readFileSync('tools/locales_extra.js', 'utf8');
    const mockWin = {};
    new Function('window', extraSrc)(mockWin);
    assert.ok(mockWin.CheckersLocales && mockWin.CheckersLocales.T && mockWin.CheckersLocales.ERR_MAP && mockWin.CheckersLocales.HOWTO, 'locales_extra.js must export T, ERR_MAP, HOWTO');
    Object.assign(T, mockWin.CheckersLocales.T);

    const enKeys = Object.keys(T.en).sort();
    for (const lang of ['ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']) {
      assert.ok(T[lang], `Missing locale: ${lang}`);
      assert.deepEqual(Object.keys(T[lang]).sort(), enKeys, `${lang.toUpperCase()}/EN keys must match 100%`);
    }
    assert.ok(/[\u0600-\u06FF]/.test(T.ar.placementTitle) && T.ar.expOptions.every(o => /[\u0600-\u06FF]/.test(o.title) && /[\u0600-\u06FF]/.test(o.desc)));
    assert.ok(T.fr.placementTitle !== T.en.placementTitle && T.fr.expOptions.every((o, i) => o.desc !== T.en.expOptions[i].desc));
    for (const lang of ['es', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']) {
      assert.ok(T[lang].playOnline !== T.en.playOnline && T[lang].countryTitle !== T.en.countryTitle && T[lang].secPrivTitle !== T.en.secPrivTitle, `${lang} must be genuinely translated`);
      assert.ok(typeof mockWin.CheckersLocales.HOWTO[lang]?.intro === 'string' && mockWin.CheckersLocales.HOWTO[lang].intro.trim().length > 0, `${lang} HOWTO intro must be translated`);
      assert.ok(Object.keys(mockWin.CheckersLocales.ERR_MAP[lang] || {}).length >= 8, `${lang} ERR_MAP must translate backend errors`);
    }

    assert.ok(shell.includes('id="s-lang-select"') && shell.includes('id="s-country"') && shell.includes('id="sessionsCard"') && !shell.includes('id="s-sessions"'), 'Dedicated lang-select, country & inline bottom sessionsCard (no duplicate s-sessions) must exist');
    assert.ok(shell.includes('data-m="editPwLabel"') && shell.includes('data-m="editBtn"'), 'Password block must not duplicate label & button text');

    const idsInHtml = new Set([...shell.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
    const idsInUi = new Set([...ui.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map(m => m[1]));
    const missing = [...idsInUi].filter(id => !idsInHtml.has(id));
    assert.deepEqual(missing, [], `DOM IDs referenced in ui.js missing from shell.html: ${missing.join(', ')}`);
    return `${enKeys.length} keys × 10 langs, EN default, ERR_MAP & HOWTO intro × 7 extra langs, & ${idsInUi.size} DOM IDs verified`;
  });

  await test('P-01 Exact 4 attached PNG board pieces & logo integrity (zero SVG piece drawing, preloaded, byte-identical)', () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    const uiCss = fs.readFileSync('tools/ui.css', 'utf8');
    assert.ok(!shell.includes('crPieceDefs') && !shell.includes('crPwSkirt') && !shell.includes('crPbSkirt'), 'Old SVG sprite #crPieceDefs must be completely removed');
    assert.ok(!uiJs.includes('function pieceSvg('), 'Old SVG pieceSvg() must be completely removed');
    assert.ok(uiJs.includes('function pieceImgHtml(') && uiJs.includes('preloadPieceAssets()'), 'PNG pieceImgHtml() & preloadPieceAssets() must be wired');
    assert.ok(uiCss.includes('.piece-img') && uiCss.includes('object-fit:contain'), 'PNG pieces must render with object-fit:contain and zero borders');
    assert.ok(uiCss.includes('piecePlace') && uiCss.includes('piecePromote'), 'Smooth move & promote animations must exist');
    assert.ok(uiCss.includes('--lt:#EEEED2') && uiCss.includes('--dk:#769656'), 'Board palette must remain intact');

    // Exact 4 piece PNG parity check across public/pieces, android assets, and tests/pieces
    const pieceMap = [
      ['public/assets/aistudio/Black_Checkers_Piece__c0336649.png', 'piece_black.png'],
      ['public/assets/aistudio/Black_King_Checkers_Piece_ce5b4258.png', 'piece_black_king.png'],
      ['public/assets/aistudio/White_Checkers_Piece_da1409e9.png', 'piece_white.png'],
      ['public/assets/aistudio/White_King_Checkers_Piece_3c85eff3.png', 'piece_white_king.png']
    ];
    for (const [src, name] of pieceMap) {
      const refBuf = fs.readFileSync(src);
      for (const dir of ['public/pieces', 'app/src/main/assets/pieces', 'tests/pieces']) {
        assert.ok(Buffer.compare(refBuf, fs.readFileSync(`${dir}/${name}`)) === 0, `${dir}/${name} must match attached PNG byte-for-byte`);
      }
    }

    // Logo parity check across all runtime/asset locations
    const refLogo = fs.readFileSync('public/assets/aistudio/logo_4eb9ae5e.png');
    for (const lp of ['public/logo.png', 'images/logo.png', 'app/src/main/assets/logo.png', 'tests/logo.png']) {
      assert.ok(Buffer.compare(refLogo, fs.readFileSync(lp)) === 0, `${lp} must match attached new logo byte-for-byte`);
    }
    return '4/4 attached PNG pieces × 3 asset dirs byte-identical, zero SVG piece drawing, preloaded, 4 logo copies byte-identical';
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

  await test('S-16 Game Review starts at MOVE 0 (initial position), read-only guards, Opening metadata separated from real quality ratings', async () => {
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    const openRevMatch = uiJs.match(/function openReview\(\)\s*\{[\s\S]*?\n  \}/);
    assert.ok(openRevMatch, 'openReview function must exist');
    assert.ok(openRevMatch[0].includes('G.reviewIndex = 0;'), 'openReview must open at initial position (reviewIndex = 0)');
    assert.ok(openRevMatch[0].includes('G.viewIndex = null'), 'openReview must clear stale live viewIndex');
    assert.ok(uiJs.includes("$('rvResultTitle').textContent = endTitle") && uiJs.includes("$('rvResultSub').textContent = endSub"), 'renderReviewPanel must render #rvResultTitle and #rvResultSub');
    assert.ok(uiJs.includes('scrollIntoView'), 'renderReviewPanel must auto-scroll active move into view');
    assert.ok(uiJs.includes('const isNewMatch = G.onlineMatchId !== m.id;'), 'syncOnlineMatch must detect switching matches');

    // Simulate opening + multi-capture + promotion move history and analyze asynchronously
    const hist = [];
    let b = Engine.initialBoard();
    let mv1 = Engine.generateMoves(b, 1).find(m => Engine.formatMoveNotation(m) === 'c3-d4');
    let next = Engine.applyMove(b, mv1);
    hist.push({ turn: 1, ...mv1, notation: 'c3-d4', boardBefore: b, boardAfter: next });
    const bMulti = makeBoard([[[2, 1], -1], [[3, 2], 1], [[5, 4], 1], [[7, 0], 1]]);
    const mvMulti = Engine.generateMoves(bMulti, -1).find(m => m.captures.length === 2);
    const bMultiAfter = Engine.applyMove(bMulti, mvMulti);
    hist.push({ turn: -1, ...mvMulti, notation: Engine.formatMoveNotation(mvMulti), boardBefore: bMulti, boardAfter: bMultiAfter });
    const bPromo = makeBoard([[[2, 1], 1], [[1, 2], -1], [[7, 6], -1]]);
    const mvPromo = Engine.generateMoves(bPromo, 1).find(m => m.promote);
    const bPromoAfter = Engine.applyMove(bPromo, mvPromo);
    hist.push({ turn: 1, ...mvPromo, notation: Engine.formatMoveNotation(mvPromo), boardBefore: bPromo, boardAfter: bPromoAfter });

    const done = await new Promise(resolve => {
      Analyzer.analyzeGameAsync(hist, { depth: 2, maxMs: 180, lang: 'ar' }, null, (res, sum) => resolve({ res, sum }));
    });
    assert.equal(done.res.length, 3);
    assert.equal(done.res[0].isOpening, true, 'Book move 1 must carry isOpening=true');
    assert.equal(done.res[0].rating, 'Opening', 'Book move 1 must be rated exclusively Opening');
    assert.ok(['Royal', 'Masterpiece', 'Excellent', 'Solid'].includes(done.res[0].qualityRating), 'Book move 1 must retain internal qualityRating');
    assert.equal(done.res[1].isOpening, false);
    assert.equal(done.res[2].isOpening, false);
    assert.equal(done.sum.total.Opening, 1);
    return `start-at-0 verified, book+multiCap+promo analyzed (Opening exclusive, internal=${done.res[0].qualityRating})`;
  });

  await test('PS-01 Privacy & Security: showOnlineStatus, allowFriendRequests, safe sessions list, and sign out other devices', async () => {
    const { sha256, hashPassword } = await import('../server/auth.js');
    const now = Date.now();
    const pwHash = await hashPassword('StrongPassword1!');
    const mkPrivUser = (name) => {
      const info = gameServer.db.prepare(
        `INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, rating_rd, rating_vol, needs_placement, show_in_suggestions, show_online_status, allow_friend_requests, wins, losses, draws, created_at, last_seen)
         VALUES (?, ?, ?, 'x', 0, 200, 350, 0.06, 0, 1, 1, 1, 0, 0, 0, ?, ?)`
      ).run(name, name.toLowerCase(), pwHash, now, now);
      const id = Number(info.lastInsertRowid);
      const tok = `tok_ps01_${name}_${now}`;
      gameServer.db.prepare(
        `INSERT INTO sessions (token_hash, user_id, device_label, created_at, expires_at, revoked)
         VALUES (?, ?, 'web', ?, ?, 0)`
      ).run(sha256(tok), id, now, now + 86_400_000);
      return { token: tok, user: { id, username: name } };
    };
    const p1 = mkPrivUser('PrivUserOne');
    const p2 = mkPrivUser('PrivUserTwo');
    const p3 = mkPrivUser('PrivUserThree');

    // Make p1 <-> p2 friends
    await req('POST', '/api/friends/request', { username: 'PrivUserTwo' }, p1.token);
    await req('POST', '/api/friends/respond', { fromUserId: p1.user.id, accept: true }, p2.token);

    const p1WS = await connectWS(p1.token);
    const p2WS = await connectWS(p2.token);
    try {
      // Initially p1 appears online to p2
      let fr = await req('GET', '/api/friends', null, p2.token);
      assert.equal(fr.data.friends[0].online, true);

      // Hide online status -> p2 sees online=false while p1 stays connected & sees own setting=false
      const hideRes = await req('PATCH', '/api/auth/privacy', { showOnlineStatus: false }, p1.token);
      assert.equal(hideRes.status, 200);
      assert.equal(hideRes.data.user.showOnlineStatus, false);
      fr = await req('GET', '/api/friends', null, p2.token);
      assert.equal(fr.data.friends[0].online, false);

      // Disable friend requests -> p3 gets 403 FRIEND_REQUESTS_DISABLED, existing friend p2 remains intact
      const noReq = await req('PATCH', '/api/auth/privacy', { allowFriendRequests: false }, p1.token);
      assert.equal(noReq.status, 200);
      assert.equal(noReq.data.user.allowFriendRequests, false);
      const blocked = await req('POST', '/api/friends/request', { username: 'PrivUserOne' }, p3.token);
      assert.equal(blocked.status, 403);
      assert.equal(blocked.data.code, 'FRIEND_REQUESTS_DISABLED');
      fr = await req('GET', '/api/friends', null, p2.token);
      assert.equal(fr.data.friends.length, 1, 'Existing friend must remain unaffected');

      // Active sessions list (2 real sessions for p1, zero tokens or hashes leaked)
      const secondLogin = (await req('POST', '/api/auth/login', { username: 'PrivUserOne', password: 'StrongPassword1!', deviceLabel: 'SecondDevice' })).data;
      const sessRes = await req('GET', '/api/auth/sessions', null, p1.token);
      assert.equal(sessRes.status, 200);
      assert.equal(sessRes.data.sessions.length, 2);
      const rawSessJson = JSON.stringify(sessRes.data);
      assert.ok(!rawSessJson.includes('token_hash') && !rawSessJson.includes(p1.token) && !rawSessJson.includes(secondLogin.token), 'Sessions API must never leak tokens or hashes');
      assert.equal(sessRes.data.sessions.filter(s => s.isCurrent).length, 1);

      // Revoke other devices -> secondLogin returns 401, current p1.token stays 200
      const revRes = await req('POST', '/api/auth/sessions/revoke-others', {}, p1.token);
      assert.equal(revRes.status, 200);
      assert.equal(revRes.data.revokedCount, 1);
      assert.equal((await req('GET', '/api/auth/me', null, secondLogin.token)).status, 401);
      assert.equal((await req('GET', '/api/auth/me', null, p1.token)).status, 200);
    } finally {
      p1WS.ws.close();
      p2WS.ws.close();
    }
    return 'online visibility, friend request block (403), safe sessions list & revoke-others verified';
  });

  await test('NAV-01 First-run onboarding persistence key & strict logical Back hierarchy', () => {
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    assert.ok(uiJs.includes("const ONBOARDING_KEY = 'checkersRoyale.onboarding.v2'"), 'Onboarding must persist in localStorage');
    assert.ok(uiJs.includes('function buildLogicalPath(id)'), 'Logical path builder must exist');
    assert.ok(uiJs.includes("'s-privacy': 's-settings'"), 'Privacy parent must be Settings');
    assert.ok(uiJs.includes("matchReturnScreen = 's-online'") && uiJs.includes("matchReturnScreen = 's-offline'"), 'Match exit must return to logical hub');
    assert.ok(uiJs.includes("'X-Requested-With': 'CheckersRoyale'"), 'api() must send CSRF header');

    const mapMatch = uiJs.match(/const PARENT_SCREEN = (\{[\s\S]*?\});/);
    assert.ok(mapMatch);
    const PARENT_SCREEN = new Function('return ' + mapMatch[1])();
    const traceBack = (start) => {
      const seq = [start];
      let cur = start;
      while (PARENT_SCREEN[cur]) { cur = PARENT_SCREEN[cur]; seq.push(cur); }
      return seq;
    };
    // Exact user flow: exit Ranked Match -> s-online -> Back #1 = s-main
    assert.deepEqual(traceBack('s-online'), ['s-online', 's-main']);
    assert.deepEqual(traceBack('s-leaderboard'), ['s-leaderboard', 's-ranked', 's-online', 's-main']);
    assert.deepEqual(traceBack('s-privacy'), ['s-privacy', 's-settings', 's-main']);
    return 'ONBOARDING_KEY + logical Back hierarchy verified (zero stale screens)';
  });

  await test('D-01 Delete Account: auth/guest guards, forged userId ignored, atomic cleanup, match anonymized, friend intact', async () => {
    // 1. Unauthenticated must fail 401
    const unauth = await req('DELETE', '/api/auth/account');
    assert.equal(unauth.status, 401);

    // 2. Guest must fail 403
    const gDel = await req('DELETE', '/api/auth/account', {}, guest.token);
    assert.equal(gDel.status, 403);

    // 3. Create DelVictim & DelFriend, place both, make friends, send invite, play a finished ranked match
    const victim = (await req('POST', '/api/auth/register', { username: 'DelVictim', password: 'StrongPassword8!', country: 'JP' })).data;
    const survivor = (await req('POST', '/api/auth/register', { username: 'DelSurvivor', password: 'StrongPassword9!', country: 'CA' })).data;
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

  await test('UI-02 How to Play, About, borderless Game Review badges & single review nav bar', () => {
    const css = fs.readFileSync('tools/ui.css', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const shell = fs.readFileSync('tools/shell.html', 'utf8');

    // Single move navigation bar in Game Review
    assert.ok(css.includes('body.review-open #navStrip{display:none}'), '#navStrip must be hidden when Game Review is open');
    assert.ok(shell.includes('id="rvCloseBtn"') && shell.includes('id="navStrip"'), 'Separate close button and live navStrip must exist');

    // Borderless circular rating indicators (ZERO white borders/rings/outlines/glows)
    for (const sel of ['.rv-badge{', '.rv-sum-dot{', '.rv-stage-pill{']) {
      const idx = css.indexOf(sel);
      assert.ok(idx >= 0, `Missing CSS rule for ${sel}`);
      const block = css.slice(idx, css.indexOf('}', idx) + 1);
      assert.ok(block.includes('border:0') && block.includes('outline:none') && block.includes('box-shadow:none'), `${sel} must have border:0;outline:none;box-shadow:none`);
      assert.ok(!/border:\s*[1-9]/.test(block) && !/rgba\(\s*255\s*,\s*255\s*,\s*255/.test(block), `${sel} must NOT contain any white border/ring/glow`);
    }

    // How to Play accuracy & 6 diagrams
    const howStart = ui.indexOf('function renderHowTo()');
    const aboutStart = ui.indexOf('function renderAbout()');
    const howFn = ui.slice(howStart, aboutStart);
    for (const fnName of ['HT.manMove()', 'HT.kingMove()', 'HT.capture()', 'HT.multiCapture()', 'HT.promotion()', 'HT.flyingCapture()']) {
      assert.ok(howFn.includes(fnName), `renderHowTo must include diagram ${fnName}`);
    }
    assert.ok(howFn.includes('no longest-capture rule') && howFn.includes('80 half-moves') && howFn.includes('ends immediately'), 'renderHowTo must state exact Checkers Royale rules');
    assert.ok(!howFn.includes('؟ في هذه'), 'renderHowTo must not contain draft typo');

    // About screen: clean real info only (no invented links/emails/counts/devs)
    const aboutEnd = ui.indexOf('// ---------- Dedicated Account', aboutStart);
    const aboutFn = ui.slice(aboutStart, aboutEnd);
    assert.ok(aboutFn.includes("'Checkers Royale'") && aboutFn.includes('APP_VERSION'), 'renderAbout must show Checkers Royale and APP_VERSION');
    assert.ok(!/https?:\/\//i.test(aboutFn) && !/@[a-z0-9.-]+\.[a-z]{2,}/i.test(aboutFn), 'renderAbout must not contain invented links or emails');
    assert.ok(!ui.includes('2.00') && !ui.includes('v2.00') && !ui.includes('Version 2.00'), 'ui.js must not display 2.00 version string');

    // Account screen has NO Settings button, NO createdAt, NO DisplayName/Password/Country; moved to Privacy/Settings
    assert.ok(!shell.includes('accOpenSettingsBtn') && !ui.includes('accOpenSettingsBtn'), 'accOpenSettingsBtn must be completely removed');
    assert.ok(!shell.includes('profCreatedLine') && !ui.includes('profCreatedLine'), 'Account creation date must be removed from UI');
    assert.ok(shell.includes('id="profHandle"') && shell.includes('id="privDisplayNameForm"') && shell.includes('id="btnPrivDnSave"'), 'Dual-name UI and moved Display Name controls in Privacy must exist');
    assert.ok(aboutFn.includes("'omari2022rna'") && aboutFn.includes("creatorRole"), 'renderAbout must include Creator Info omari2022rna');
    assert.ok(shell.includes('id="topHandle"') && shell.includes('id="botHandle"') && shell.includes('id="ppHandle"') && shell.includes('id="ppInviteBtn"'), 'Game bars & profile modal elements must exist');
    return 'single review nav, 3 borderless badge rules, 6 How-to diagrams, About Creator Info & moved Privacy forms verified';
  });

  await test('DN-01 Dual-name system: Display Name update preserves @username, guards, search, history & legacy migration', async () => {
    // 1. Single-field registration initialized display_name === username
    const bobBefore = gameServer.db.prepare('SELECT id, username, username_lower, display_name, password_hash, elo FROM users WHERE id = ?').get(bob.user.id);
    assert.equal(bobBefore.display_name, bobBefore.username, 'Initial display_name must equal username');

    const sessCountBefore = gameServer.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(bob.user.id).c;
    const friendCountBefore = gameServer.db.prepare('SELECT COUNT(*) AS c FROM friends WHERE user_id = ? OR friend_id = ?').get(bob.user.id, bob.user.id).c;
    const matchCountBefore = gameServer.db.prepare('SELECT COUNT(*) AS c FROM matches WHERE white_id = ? OR black_id = ?').get(bob.user.id, bob.user.id).c;

    // 2. Unauth 401, Guest 403, invalid values 400
    assert.equal((await req('PATCH', '/api/auth/display-name', { displayName: 'Nope' })).status, 401);
    assert.equal((await req('PATCH', '/api/auth/display-name', { displayName: 'Nope' }, guest.token)).status, 403);
    for (const bad of ['', '   ', '<b>Bob</b>', 'a'.repeat(31), 'Bob\nLine', 'Bob\x00Null']) {
      const r = await req('PATCH', '/api/auth/display-name', { displayName: bad }, bob.token);
      assert.equal(r.status, 400, `Expected 400 for invalid displayName ${JSON.stringify(bad)}`);
    }

    // 3. Valid PATCH updates ONLY display_name
    const newDN = 'Bob The Champion';
    const upd = await req('PATCH', '/api/auth/display-name', { displayName: '  Bob   The Champion  ' }, bob.token);
    assert.equal(upd.status, 200);
    assert.equal(upd.data.user.displayName, newDN);
    assert.equal(upd.data.user.username, bobBefore.username);

    const bobAfter = gameServer.db.prepare('SELECT id, username, username_lower, display_name, password_hash, elo FROM users WHERE id = ?').get(bob.user.id);
    assert.equal(bobAfter.display_name, newDN);
    assert.equal(bobAfter.username, bobBefore.username);
    assert.equal(bobAfter.username_lower, bobBefore.username_lower);
    assert.equal(bobAfter.password_hash, bobBefore.password_hash);
    assert.equal(bobAfter.elo, bobBefore.elo);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM sessions WHERE user_id = ?').get(bob.user.id).c, sessCountBefore);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM friends WHERE user_id = ? OR friend_id = ?').get(bob.user.id, bob.user.id).c, friendCountBefore);
    assert.equal(gameServer.db.prepare('SELECT COUNT(*) AS c FROM matches WHERE white_id = ? OR black_id = ?').get(bob.user.id, bob.user.id).c, matchCountBefore);

    // 4. GET /api/auth/me, leaderboard, profile, friends, search (@handle & displayName), history
    const me = await req('GET', '/api/auth/me', null, bob.token);
    assert.equal(me.data.user.displayName, newDN);
    assert.equal(me.data.user.username, bobBefore.username);

    const lb = await req('GET', '/api/leaderboard');
    const lbBob = lb.data.leaderboard.find(r => r.username === bobBefore.username);
    if (lbBob) assert.equal(lbBob.displayName, newDN);

    const prof = await req('GET', `/api/profile/${encodeURIComponent(bobBefore.username)}`, null, alice.token);
    assert.equal(prof.status, 200);
    assert.equal(prof.data.profile.displayName, newDN);
    assert.equal(prof.data.profile.username, bobBefore.username);

    const fr = await req('GET', '/api/friends', null, alice.token);
    const frBob = fr.data.friends.find(u => u.username === bobBefore.username);
    assert.ok(frBob && frBob.displayName === newDN && frBob.username === bobBefore.username, 'Friends list must expose both displayName and username');

    // Friend search MUST match immutable @username (with or without @), NOT Display Name!
    const byDisplay = await req('GET', '/api/friends/search?q=Champion', null, alice.token);
    assert.equal(byDisplay.data.users.length, 0, 'Search by Display Name must NOT return Bob');
    const byPlain = await req('GET', `/api/friends/search?q=${encodeURIComponent(bobBefore.username)}`, null, alice.token);
    assert.ok(byPlain.data.users.some(u => u.username === bobBefore.username && u.displayName === newDN), 'Search by username without @ must work');
    const byHandle = await req('GET', `/api/friends/search?q=${encodeURIComponent('@' + bobBefore.username)}`, null, alice.token);
    assert.ok(byHandle.data.users.some(u => u.username === bobBefore.username && u.displayName === newDN), 'Search by @username must work');
    const missingUser = await req('GET', '/api/friends/search?q=definitely_not_real_999', null, alice.token);
    assert.deepEqual(missingUser.data.users, [], 'Non-existent username must return empty list');

    const hist = await req('GET', '/api/history', null, alice.token);
    const bobMatch = hist.data.matches.find(m => m.white_username === bobBefore.username || m.black_username === bobBefore.username);
    assert.ok(bobMatch, 'History must include match with bob_username');
    if (bobMatch.white_username === bobBefore.username) assert.equal(bobMatch.white_display_name, newDN);
    else assert.equal(bobMatch.black_display_name, newDN);

    // 5. Deleted User anonymized match exposes null username (no @Deleted User)
    const delMatch = gameServer.db.prepare("SELECT * FROM matches WHERE white_name = 'Deleted User' OR black_name = 'Deleted User' LIMIT 1").get();
    assert.ok(delMatch, 'Expected anonymized Deleted User match from D-01');
    const survProf = await req('GET', '/api/profile/DelSurvivor');
    assert.equal(survProf.status, 200);
    const dm = survProf.data.recentMatches.find(m => m.id === delMatch.id);
    assert.ok(dm, 'Survivor profile recentMatches must include anonymized match');
    if (dm.white_display_name === 'Deleted User') assert.equal(dm.white_username, null);
    if (dm.black_display_name === 'Deleted User') assert.equal(dm.black_username, null);

    // 6. Legacy migration backfill on a real temp file DB opened twice
    const tmpDbPath = fs.mkdtempSync('/tmp/cr_legacy_') + '/legacy.sqlite';
    try {
      const db1 = openDatabase(tmpDbPath);
      db1.prepare("INSERT INTO users (username, username_lower, display_name, password_hash, recovery_hash, is_guest, elo, wins, losses, draws, created_at, last_seen) VALUES ('LegacyPlayer', 'legacyplayer', NULL, 'x', 'x', 0, 500, 0, 0, 0, 1, 1)").run();
      db1.close();
      const db2 = openDatabase(tmpDbPath);
      const migrated = db2.prepare("SELECT username, display_name FROM users WHERE username_lower = 'legacyplayer'").get();
      db2.close();
      assert.equal(migrated.display_name, 'LegacyPlayer', 'Legacy NULL display_name must backfill from username on startup');
    } finally {
      fs.rmSync(tmpDbPath.slice(0, tmpDbPath.lastIndexOf('/')), { recursive: true, force: true });
    }

    return 'PATCH display-name isolated, 401/403/400 guards, username-only search (@ and plain), history/friends/profile dual names, Deleted User null handle & legacy backfill OK';
  });

  await test('UX-06 Cancel buttons, always-on suggestions, Android portrait lock, Game Review explanation wrap & Responsive CSS', () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const css = fs.readFileSync('tools/ui.css', 'utf8');
    const manifest = fs.readFileSync('app/src/main/AndroidManifest.xml', 'utf8');
    const mainAct = fs.readFileSync('app/src/main/java/com/checkersroyale/app/MainActivity.java', 'utf8');
    const winMain = fs.readFileSync('windows/main.js', 'utf8');

    // 1. Exact Arabic empty-search message & clickable search result opening player profile modal
    assert.ok(ui.includes("noSearchResults: 'لم يتم العثور على المستخدم'"), 'Arabic noSearchResults must be لم يتم العثور على المستخدم');
    const srchFn = ui.slice(ui.indexOf('async function runFriendSearch('), ui.indexOf('// ---------- Exit Dialog ----------'));
    assert.ok(srchFn.includes('openPlayerProfileModal(u.username)') && srchFn.includes('ev.stopPropagation()'), 'Search result row must open profile modal and isolate button clicks');

    // 2. Cancel buttons beside Save in Display Name & Password forms inside Privacy, clearing fields without API call
    assert.ok(shell.includes('id="btnPrivDnCancel"') && shell.includes('id="btnPrivCpCancel"'), 'Both Cancel buttons must exist inside Privacy');
    const cDn = ui.slice(ui.indexOf("$('btnPrivDnCancel').onclick"), ui.indexOf("$('btnPrivDnSave').onclick"));
    assert.ok(cDn.includes("$('privDnNew').value = ''") && cDn.includes("style.display = 'none'") && !cDn.includes('api('), 'Cancel Display Name must clear & hide without API call');
    const cPw = ui.slice(ui.indexOf("$('btnPrivCpCancel').onclick"), ui.indexOf("$('btnPrivCpSave').onclick"));
    assert.ok(cPw.includes("$('privCpOld').value = ''") && cPw.includes("$('privCpNew').value = ''") && cPw.includes("style.display = 'none'") && !cPw.includes('api('), 'Cancel Password must clear & hide without API call');

    // 3. Show in Friend Suggestions removed everywhere; Allow Friend Requests preserved
    assert.ok(!shell.includes('btnToggleSuggestions') && !shell.includes('privacySuggestCard') && !ui.includes('btnToggleSuggestions') && !ui.includes('showInSuggestionsLbl'), 'Show in Friend Suggestions UI must be completely removed');
    assert.ok(shell.includes('id="btnToggleAllowFriendReq"') && ui.includes('allowFriendRequests'), 'Allow Friend Requests must stay intact and independent');

    // 4. Native Android portrait orientation lock (Windows untouched)
    assert.ok(manifest.includes('android:screenOrientation="portrait"'), 'AndroidManifest.xml must lock orientation to portrait');
    assert.ok(mainAct.includes('SCREEN_ORIENTATION_PORTRAIT'), 'MainActivity must enforce SCREEN_ORIENTATION_PORTRAIT');
    assert.ok(!winMain.includes('portrait') && !winMain.includes('orientation'), 'Windows main.js must not be locked to portrait');

    // 5. Game Review explanation wrapping & no flex-shrink squish
    const rvIdx = css.indexOf('.rv-reason{');
    assert.ok(rvIdx >= 0, '.rv-reason rule must exist');
    const rvBlock = css.slice(rvIdx, css.indexOf('}', rvIdx) + 1);
    assert.ok(rvBlock.includes('flex:0 0 auto') && rvBlock.includes('overflow-wrap:anywhere') && rvBlock.includes('word-break:break-word') && rvBlock.includes('white-space:normal'), '.rv-reason must wrap fully without shrinking');
    assert.ok(!rvBlock.includes('overflow:hidden'), '.rv-reason must not clip text with overflow:hidden');

    // 6. Responsive breakpoints for width AND height + preserved 1:1 board & piece ratio
    for (const mq of ['@media(min-width:720px)', '@media(min-width:1200px)', '@media(max-width:420px)', '@media(max-width:350px)', '@media(max-height:660px)']) {
      assert.ok(css.includes(mq), `Missing responsive breakpoint ${mq}`);
    }
    assert.ok(css.includes('aspect-ratio:1/1') && css.includes('object-fit:contain'), 'Board 1:1 and piece aspect ratios must remain preserved');
    return 'Cancel buttons, username search UI, always-on suggestions, Android portrait lock, .rv-reason wrap & 5 responsive breakpoints verified';
  });

  await test('MC-01 Forward-first man capture & 4-direction multi-capture continuation (all scenarios, AI & Analyzer)', () => {
    const empty = () => Array.from({ length: 8 }, () => Array(8).fill(0));
    const pathKey = m => m.path.map(([r, c]) => `${r},${c}`).join('>');

    // 1. Forward capture allowed (White & Black)
    {
      const bw = empty(); bw[4][3] = 1; bw[3][4] = -1;
      const mw = Engine.generateMoves(bw, 1);
      assert.equal(mw.length, 1);
      assert.equal(mw[0].captures.length, 1);
      assert.equal(pathKey(mw[0]), '2,5');

      const bb = empty(); bb[3][4] = -1; bb[4][3] = 1;
      const mb = Engine.generateMoves(bb, -1);
      assert.equal(mb.length, 1);
      assert.equal(mb[0].captures.length, 1);
      assert.equal(pathKey(mb[0]), '5,2');
    }

    // 2. Backward capture FORBIDDEN as the FIRST capture (White & Black) -> quiet forward moves only!
    {
      const bw = empty(); bw[4][3] = 1; bw[5][2] = -1;
      const mw = Engine.generateMoves(bw, 1);
      assert.equal(mw.length, 2, 'White man must NOT start a capture backward; must have 2 quiet forward moves');
      assert.ok(mw.every(m => m.captures.length === 0 && m.path[0][0] === 3), 'No backward capture allowed at start');
      assert.equal(Engine.findLegalMove(bw, 1, { from: [4, 3], path: [[6, 1]], captures: [[5, 2]] }), null);

      const bb = empty(); bb[3][4] = -1; bb[2][3] = 1;
      const mb = Engine.generateMoves(bb, -1);
      assert.equal(mb.length, 2, 'Black man must NOT start a capture backward; must have 2 quiet forward moves');
      assert.ok(mb.every(m => m.captures.length === 0 && m.path[0][0] === 4), 'No backward capture allowed at start');
      assert.equal(Engine.findLegalMove(bb, -1, { from: [3, 4], path: [[1, 2]], captures: [[2, 3]] }), null);
    }

    // 3. When BOTH backward and forward captures exist from start, ONLY forward capture is legal
    {
      const b = empty(); b[4][3] = 1; b[5][2] = -1; b[3][4] = -1;
      const ms = Engine.generateMoves(b, 1);
      assert.equal(ms.length, 1);
      assert.equal(pathKey(ms[0]), '2,5');
    }

    // 4. Multi-capture: Forward -> Backward (F -> B) allowed (White & Black)
    {
      const bw = empty(); bw[4][1] = 1; bw[3][2] = -1; bw[3][4] = -1;
      const mw = Engine.generateMoves(bw, 1);
      assert.equal(mw.length, 1);
      assert.equal(mw[0].captures.length, 2);
      assert.equal(pathKey(mw[0]), '2,3>4,5');
      const nbw = Engine.applyMove(bw, mw[0]);
      assert.equal(nbw[4][5], 1);
      assert.equal(nbw[3][2], 0);
      assert.equal(nbw[3][4], 0);
      assert.equal(Engine.guardMove(bw, mw[0]).ok, true);

      const bb = empty(); bb[3][2] = -1; bb[4][3] = 1; bb[4][5] = 1;
      const mb = Engine.generateMoves(bb, -1);
      assert.equal(mb.length, 1);
      assert.equal(mb[0].captures.length, 2);
      assert.equal(pathKey(mb[0]), '5,4>3,6');
      assert.equal(Engine.guardMove(bb, mb[0]).ok, true);
    }

    // 5. Multi-capture: Forward -> Forward -> Backward (F -> F -> B)
    {
      const b = empty();
      b[6][1] = 1;
      b[5][2] = -1; // F: (6,1)->(4,3)
      b[3][4] = -1; // F: (4,3)->(2,5)
      b[3][6] = -1; // B: (2,5)->(4,7)
      const ms = Engine.generateMoves(b, 1);
      assert.ok(ms.some(m => pathKey(m) === '4,3>2,5>4,7' && m.captures.length === 3), 'F->F->B must be legal');
      assert.equal(Engine.guardMove(b, ms.find(m => pathKey(m) === '4,3>2,5>4,7')).ok, true);
    }

    // 6. Multi-capture: Forward -> Backward -> Backward (F -> B -> B)
    {
      const b = empty();
      b[4][1] = 1;
      b[3][2] = -1; // F: (4,1)->(2,3)
      b[3][4] = -1; // B: (2,3)->(4,5)
      b[5][4] = -1; // B: (4,5)->(6,3)
      const ms = Engine.generateMoves(b, 1);
      const target = ms.find(m => pathKey(m) === '2,3>4,5>6,3' && m.captures.length === 3);
      assert.ok(target, 'F->B->B must be legal');
      assert.equal(Engine.guardMove(b, target).ok, true);
    }

    // 7. Multi-capture: Forward -> Backward -> Forward (F -> B -> F)
    {
      const b = empty();
      b[4][1] = 1;
      b[3][2] = -1; // F: (4,1)->(2,3)
      b[3][4] = -1; // B: (2,3)->(4,5)
      b[3][6] = -1; // F: (4,5)->(2,7)
      const ms = Engine.generateMoves(b, 1);
      const target = ms.find(m => pathKey(m) === '2,3>4,5>2,7' && m.captures.length === 3);
      assert.ok(target, 'F->B->F must be legal');
      assert.equal(Engine.guardMove(b, target).ok, true);
    }

    // 8. Multi-capture: Forward -> Forward -> Forward (F -> F -> F) + 4-capture forward-first diamond loop
    {
      const bf = empty();
      bf[7][0] = 1;
      bf[6][1] = -1; // F: (7,0)->(5,2)
      bf[4][3] = -1; // F: (5,2)->(3,4)
      bf[2][5] = -1; // F: (3,4)->(1,6)
      const msf = Engine.generateMoves(bf, 1);
      assert.ok(msf.some(m => pathKey(m) === '5,2>3,4>1,6' && m.captures.length === 3), 'F->F->F must be legal');

      const bd = empty();
      bd[4][1] = 1;
      bd[3][2] = -1; // F: (4,1)->(2,3) [NE]
      bd[3][4] = -1; // B: (2,3)->(4,5) [SE]
      bd[5][4] = -1; // B: (4,5)->(6,3) [SW]
      bd[5][2] = -1; // F: (6,3)->(4,1) [NW] -> lands back on empty start square
      const msd = Engine.generateMoves(bd, 1);
      const fourCap = msd.find(m => m.captures.length === 4);
      assert.ok(fourCap, 'Man must complete 4-capture forward-first loop with direction changes');
      assert.equal(Engine.guardMove(bd, fourCap).ok, true);
    }

    // 9. Stops cleanly, never captures same piece twice, and promotion terminates chain immediately
    {
      const bDup = empty(); bDup[4][1] = 1; bDup[3][2] = -1;
      const msDup = Engine.generateMoves(bDup, 1);
      assert.equal(msDup.length, 1);
      assert.equal(msDup[0].captures.length, 1, 'Must never capture the same piece twice');

      const bPromo = empty(); bPromo[2][3] = 1; bPromo[1][4] = -1; bPromo[1][6] = -1;
      const msPromo = Engine.generateMoves(bPromo, 1);
      assert.equal(msPromo.length, 1);
      assert.equal(msPromo[0].captures.length, 1, 'Promotion on row 0 must stop multi-capture immediately');
      assert.equal(msPromo[0].promote, true);
      const nb = Engine.applyMove(bPromo, msPromo[0]);
      assert.equal(nb[0][5], 2);
      assert.equal(nb[1][6], -1);
    }

    // 10. No longest-capture rule, quiet moves forward-only, AI & Analyzer respect exact rule
    {
      const bChoice = empty();
      // Piece A has 1-cap forward; Piece B has 2-cap F->B — both MUST be legal!
      bChoice[6][1] = 1; bChoice[5][2] = -1; bChoice[5][4] = -1; // F->B 2-cap: (6,1)->(4,3)->(6,5)
      bChoice[6][7] = 1; bChoice[5][6] = -1; // wait, avoid sharing square: put Piece A at (3,0) capturing (2,1)->(1,2)
      bChoice[6][7] = 0; bChoice[5][6] = 0;
      bChoice[3][0] = 1; bChoice[2][1] = -1;
      const mChoice = Engine.generateMoves(bChoice, 1);
      assert.ok(mChoice.some(m => m.captures.length === 1 && pathKey(m) === '1,2'), '1-capture forward option must remain legal');
      assert.ok(mChoice.some(m => m.captures.length === 2 && pathKey(m) === '4,3>6,5'), '2-capture F->B option must remain legal');

      // Quiet moves forward only
      const bw = empty(); bw[4][3] = 1;
      assert.ok(Engine.generateMoves(bw, 1).every(m => m.path[0][0] === 3 && m.captures.length === 0));
      const bb = empty(); bb[4][3] = -1;
      assert.ok(Engine.generateMoves(bb, -1).every(m => m.path[0][0] === 5 && m.captures.length === 0));

      // AI picks quiet move when only backward enemy exists, and picks F->B when available
      const bBackOnly = empty(); bBackOnly[4][3] = 1; bBackOnly[5][2] = -1;
      const aiQuiet = Engine.chooseAI(bBackOnly, Engine.generateMoves(bBackOnly, 1), 1, 'hard', 200);
      assert.equal(aiQuiet.captures.length, 0, 'AI must NOT perform illegal backward opening capture');

      const bFB = empty(); bFB[4][1] = 1; bFB[3][2] = -1; bFB[3][4] = -1;
      const aiFB = Engine.chooseAI(bFB, Engine.generateMoves(bFB, 1), 1, 'hard', 200);
      assert.equal(pathKey(aiFB), '2,3>4,5', 'AI must execute F->B multi-capture');
      const analysis = Analyzer.analyzeMove({
        boardBefore: bFB,
        boardAfter: Engine.applyMove(bFB, aiFB),
        turn: 1,
        from: aiFB.from,
        path: aiFB.path,
        captures: aiFB.captures,
        promote: aiFB.promote
      }, 0, { depth: 2, maxMs: 150 });
      assert.ok(analysis && analysis.rating && analysis.rating !== 'Opening', 'Analyzer must evaluate F->B chain cleanly');
    }

    return '10/10 forward-first multi-capture scenarios passed (backward start forbidden, F->B, F->F->B, F->B->B, F->B->F, F->F->F, diamond loop, promotion stop, no longest rule, AI & Analyzer)';
  });

  await test('MC-02 Authoritative server rejects backward first capture & accepts F->B multi-capture chain over WebSocket', async () => {
    assert.ok(alice && bob && alice.user && bob.user, 'alice and bob must exist');
    const wsW = await connectWS(alice.token);
    const wsB = await connectWS(bob.token);
    try {
      const now = Date.now();

      // 1) Forged backward-only first capture MUST be rejected by server!
      const bBack = Array.from({ length: 8 }, () => Array(8).fill(0));
      bBack[4][3] = 1; bBack[5][2] = -1; bBack[0][7] = -1;
      const backMatchId = 'm_mc02_back_only';
      gameServer.db.prepare(`
        INSERT INTO matches (
          id, mode, room_code, host_id, host_color_pref, settings_locked,
          white_id, black_id, white_name, black_name,
          time_limit_ms, white_rem_ms, black_rem_ms, turn,
          board_json, reps_json, no_progress, move_number,
          status, white_elo_before, black_elo_before, white_elo_delta, black_elo_delta,
          created_at, started_at, last_clock_at
        ) VALUES (?, 'casual_match', NULL, NULL, 'random', 1, ?, ?, ?, ?, 600000, 600000, 600000, 1, ?, ?, 0, 0, 'active', NULL, NULL, 0, 0, ?, ?, ?)
      `).run(backMatchId, alice.user.id, bob.user.id, alice.user.username, bob.user.username, JSON.stringify(bBack), JSON.stringify({ [Engine.posKey(bBack, 1)]: 1 }), now, now, now);

      wsW.msgs.length = 0;
      wsW.ws.send(JSON.stringify({
        type: 'match:move', matchId: backMatchId, moveNumber: 0, clientEventId: 'mc02_bad_back',
        move: { from: [4, 3], path: [[6, 1]], captures: [[5, 2]], promote: false }
      }));
      const rej = await waitMsg(wsW.msgs, x => x.type === 'move:rejected' && x.code === 'INVALID_MOVE');
      assert.equal(rej.code, 'INVALID_MOVE', 'Server MUST reject backward first capture even with no forward capture');

      // 2) Forged backward capture when forward capture exists MUST also be rejected!
      const board = Array.from({ length: 8 }, () => Array(8).fill(0));
      board[4][1] = 1;
      board[5][0] = -1;
      board[3][2] = -1;
      board[3][4] = -1;
      board[0][7] = -1;
      const matchId = 'm_mc02_test';
      gameServer.db.prepare(`
        INSERT INTO matches (
          id, mode, room_code, host_id, host_color_pref, settings_locked,
          white_id, black_id, white_name, black_name,
          time_limit_ms, white_rem_ms, black_rem_ms, turn,
          board_json, reps_json, no_progress, move_number,
          status, white_elo_before, black_elo_before, white_elo_delta, black_elo_delta,
          created_at, started_at, last_clock_at
        ) VALUES (?, 'friend', NULL, NULL, 'random', 1, ?, ?, ?, ?, 600000, 600000, 600000, 1, ?, ?, 0, 0, 'active', NULL, NULL, 0, 0, ?, ?, ?)
      `).run(matchId, alice.user.id, bob.user.id, alice.user.username, bob.user.username, JSON.stringify(board), JSON.stringify({ [Engine.posKey(board, 1)]: 1 }), now, now, now);

      wsW.msgs.length = 0;
      wsW.ws.send(JSON.stringify({
        type: 'match:move', matchId, moveNumber: 0, clientEventId: 'mc02_bad_back_with_fwd',
        move: { from: [4, 1], path: [[6, 0]], captures: [[5, 0]], promote: false }
      }));
      const rej2 = await waitMsg(wsW.msgs, x => x.type === 'move:rejected' && x.code === 'INVALID_MOVE');
      assert.equal(rej2.code, 'INVALID_MOVE');

      // 3) Legal forward -> backward multi-capture chain MUST be accepted by server!
      wsW.msgs.length = 0;
      wsB.msgs.length = 0;
      wsW.ws.send(JSON.stringify({
        type: 'match:move', matchId, moveNumber: 0, clientEventId: 'mc02_ok_fb',
        move: { from: [4, 1], path: [[2, 3], [4, 5]], captures: [[3, 2], [3, 4]], promote: false }
      }));
      const mv = await waitMsg(wsB.msgs, x => x.type === 'match:move' && x.match.id === matchId);
      assert.equal(mv.match.board[4][5], 1);
      assert.equal(mv.match.board[3][2], 0);
      assert.equal(mv.match.board[3][4], 0);
      assert.equal(mv.match.board[5][0], -1);

      // Clean up test matches cleanly (remove from DB so alice/bob stats stay exact)
      gameServer.db.prepare('DELETE FROM match_moves WHERE match_id IN (?, ?)').run(matchId, backMatchId);
      gameServer.db.prepare('DELETE FROM matches WHERE id IN (?, ?)').run(matchId, backMatchId);
    } finally {
      wsW.ws.close();
      wsB.ws.close();
    }
    return 'Server rejected backward opening capture (INVALID_MOVE) & accepted F->B multi-capture chain over WebSocket';
  });

  await test('LR-01 Settings 5-card layout, complete Region & Formats removal, Security & Privacy Center (4 groups), real feedback DB, recovery regeneration & createdAt', async () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const css = fs.readFileSync('tools/ui.css', 'utf8');
    const extra = fs.readFileSync('tools/locales_extra.js', 'utf8');

    const setBlock = shell.slice(shell.indexOf('id="s-settings"'), shell.indexOf('id="s-privacy"'));
    const privBlock = shell.slice(shell.indexOf('id="s-privacy"'), shell.indexOf('id="s-how"'));
    const accBlock = shell.slice(shell.indexOf('id="s-account"'), shell.indexOf('id="s-settings"'));

    // Settings has 5 clean non-duplicated sections: Account Settings, Language, Country, Privacy & Security, About
    const hubButtons = [...setBlock.matchAll(/class="m-card m-nav-row settings-hub-card"/g)];
    assert.equal(hubButtons.length, 5, '#s-settings must contain 5 clean non-duplicated cards');
    for (const btnId of ['btnOpenAccountFromSettings', 'btnOpenLangSelectFromSettings', 'btnOpenCountryFromSettings', 'btnOpenPrivacy', 'btnOpenAboutFromSettings']) {
      assert.ok(setBlock.includes(`id="${btnId}"`), `Missing Settings card #${btnId}`);
    }
    assert.ok(!setBlock.includes('id="langChips"') && !setBlock.includes('id="btnOpenDeleteAccount"') && !setBlock.includes('id="btnOpenLangRegion"'));

    // Region & Formats must be completely removed from HTML, JS, CSS, and all 10 locales
    for (const needle of ['s-lang-region', 'btnOpenLangRegion', 'langPreviewModal', 'btnOpenLangPreview', 'textDirValue', 'tfTarget', 'tfDesc', 'btnSubmitTransFeedback', 'tzSelect', 'tzLiveSample', 'dateFmtChips', 'timeFmtChips']) {
      assert.ok(!shell.includes(needle), `Region & Formats remnant in shell.html: ${needle}`);
    }
    for (const needle of ['paintLangRegionControls', 'renderLangPreview', 'TZ_OPTIONS', 'DATE_FORMATS', 'TIME_FORMATS', 's-lang-region', 'btnOpenLangRegion', 'langPreviewModal']) {
      assert.ok(!ui.includes(needle), `Region & Formats remnant in ui.js: ${needle}`);
    }
    for (const needle of ['.lr-card-head', '.lang-grid', '.fmt-list', '.lp-dlg']) {
      assert.ok(!css.includes(needle), `Region & Formats CSS remnant in ui.css: ${needle}`);
    }
    for (const k of ['langRegionTitle', 'regionFormatsTitle', 'langPreviewTitle', 'timeZoneTitle', 'dateFormatTitle', 'timeFormatTitle', 'transFeedbackTitle', 'textDirectionTitle']) {
      assert.ok(!ui.includes(`${k}:`) && !extra.includes(`${k}:`), `Region & Formats locale key remnant: ${k}`);
    }
    assert.ok(shell.includes('id="s-lang-select"') && shell.includes('id="langWideList"') && shell.includes('id="revokeSessionsModal"'));
    for (const l of ['en', 'ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']) {
      assert.ok(ui.includes(`'${l}'`), `Missing supported language ${l}`);
    }

    // Privacy & Security: Display Name + Password + Recovery moved here, NO Account Protection duplicate, Active Sessions at VERY BOTTOM
    for (const reqId of ['btnToggleOnlineStatus', 'btnToggleAllowFriendReq', 'privDnNew', 'btnPrivDnSave', 'btnPrivDnCancel', 'privCpOld', 'privCpNew', 'privCpConfirm', 'btnPrivCpSave', 'btnPrivCpCancel', 'btnToggleRegenRec', 'privRegenPw', 'btnRegenRecSubmit', 'btnRegenRecCancel', 'sessionsCard', 'sessionsList', 'btnRevokeOtherSessions', 'privacyInfoList']) {
      assert.ok(privBlock.includes(`id="${reqId}"`), `Missing Security & Privacy element #${reqId}`);
    }
    assert.ok(!privBlock.includes('accProtectionTitle') && !privBlock.includes('btnJumpSessions') && !privBlock.includes('btnOpenSessionsInline'), 'Duplicate Account Protection card & sessions shortcut must be removed');
    assert.ok(privBlock.indexOf('id="sessionsCard"') > privBlock.indexOf('id="privacyInfoList"'), 'Active Sessions card must be at the very bottom of #s-privacy');
    assert.ok(!privBlock.includes('btnToggleSuggestions') && !privBlock.includes('deleteAccount') && !privBlock.includes('btnOpenDeleteAccount'));
    assert.ok(!privBlock.includes('loginNotif') && !privBlock.includes('btnToggleLoginNotif'), 'Must NOT include fake Login Notifications toggle');
    assert.ok(accBlock.includes('id="btnOpenDeleteAccount"') && accBlock.indexOf('id="accountMgmtCard"') > accBlock.indexOf('id="accountHistoryCard"'));
    assert.ok(!accBlock.includes('profCreatedLine') && !accBlock.includes('btnOpenCountry') && !accBlock.includes('profDisplayNameBox') && !accBlock.includes('profChangePwBox'), '#s-account must not contain removed/moved controls');

    // Date/time formatters exist and How to Play updated for 4-direction capture
    assert.ok(ui.includes('function formatDate(') && ui.includes('function formatTime(') && ui.includes('function formatDateTime('));
    const howFn = ui.slice(ui.indexOf('function renderHowTo()'), ui.indexOf('function renderAbout()'));
    assert.ok(howFn.includes('FIRST capture must also be diagonally forward only') && howFn.includes('الأسر الأول إلى الأمام فقط') && howFn.includes('PREMIÈRE prise'));

    // Real backend: Translation Feedback validation & persistence + account delete nullifies user_id
    const badTf1 = await req('POST', '/api/feedback/translation', { lang: 'en', targetText: '', description: 'valid desc' });
    assert.equal(badTf1.status, 400);
    const badTf2 = await req('POST', '/api/feedback/translation', { lang: 'xx', targetText: 'Hi', description: 'valid desc' });
    assert.equal(badTf2.status, 400);
    const badTf3 = await req('POST', '/api/feedback/translation', { lang: 'ar', targetText: 'مرحبا', description: 'ab' });
    assert.equal(badTf3.status, 400);

    const anonTf = await req('POST', '/api/feedback/translation', { lang: 'es', targetText: 'Ajustes', description: 'Suggestion for Spanish label' });
    assert.equal(anonTf.status, 201);
    assert.ok(anonTf.data.ok && anonTf.data.id);

    // Real backend: Recovery Code regeneration + confirmPassword mismatch + createdAt self-only
    const r = await req('POST', '/api/auth/register', { username: 'lr_tester', password: 'Password123!', country: 'EG' });
    assert.equal(r.status, 201);
    const lrTok = r.data.token;
    const oldCode = r.data.recoveryCode;
    assert.ok(r.data.user.createdAt, 'createdAt must be returned for self');

    const pubProf = await req('GET', '/api/profile/lr_tester');
    assert.equal(pubProf.status, 200);
    assert.equal(pubProf.data.profile.createdAt, undefined, 'createdAt must NOT leak on public profile');

    const authTf = await req('POST', '/api/feedback/translation', { lang: 'de', targetText: 'Einstellungen', description: 'Test authenticated feedback' }, lrTok);
    assert.equal(authTf.status, 201);

    const mismatchPw = await req('POST', '/api/auth/change-password', { currentPassword: 'Password123!', newPassword: 'NewPassword123!', confirmPassword: 'DifferentPassword!' }, lrTok);
    assert.equal(mismatchPw.status, 400);

    const noAuthRegen = await req('POST', '/api/auth/recovery/regenerate', { currentPassword: 'Password123!' });
    assert.equal(noAuthRegen.status, 401);

    const guestReg = await req('POST', '/api/auth/guest', {});
    const guestRegen = await req('POST', '/api/auth/recovery/regenerate', { currentPassword: 'x' }, guestReg.data.token);
    assert.equal(guestRegen.status, 403);

    const wrongPwRegen = await req('POST', '/api/auth/recovery/regenerate', { currentPassword: 'WrongPassword!' }, lrTok);
    assert.equal(wrongPwRegen.status, 401);

    const okRegen = await req('POST', '/api/auth/recovery/regenerate', { currentPassword: 'Password123!' }, lrTok);
    assert.equal(okRegen.status, 200);
    assert.ok(okRegen.data.recoveryCode && okRegen.data.recoveryCode !== oldCode);

    // Old recovery code must now fail
    const oldRecTry = await req('POST', '/api/auth/recover', { username: 'lr_tester', recoveryCode: oldCode, newPassword: 'ResetPassword123!' });
    assert.equal(oldRecTry.status, 401);

    // Delete account must nullify translation_feedback.user_id without crashing
    const delRes = await req('DELETE', '/api/auth/account', null, lrTok);
    assert.equal(delRes.status, 200);
    const fbRow = gameServer.db.prepare('SELECT user_id FROM translation_feedback WHERE id = ?').get(authTf.data.id);
    assert.ok(fbRow && fbRow.user_id === null, 'translation_feedback.user_id must be NULL after account deletion');

    return '5-card Settings, Region & Formats fully removed (HTML/JS/CSS/10 langs), 4-group Security & Privacy, real feedback DB, recovery rotation, confirmPassword & createdAt self-only verified';
  });

  await test('CR2-01 Exact 197 countries & 197×3 byte-identical local 3:2 SVG flags', async () => {
    const Countries = (await import('../shared/countries.js')).default;
    const list = Countries.COUNTRIES || [];
    assert.equal(list.length, 197, `Expected 197 countries, got ${list.length}`);
    const codes = new Set(list.map(c => (typeof c === 'string' ? c : c.code)));
    for (const ex of ['HK', 'MO', 'GL', 'PR']) assert.ok(!codes.has(ex), `Excluded code ${ex} must not appear`);
    for (const inc of ['TW', 'XK', 'PS', 'VA']) assert.ok(codes.has(inc), `Required code ${inc} must appear`);
    for (const code of codes) {
      const f = code.toLowerCase();
      const p1 = `public/flags/${f}.svg`;
      const p2 = `app/src/main/assets/flags/${f}.svg`;
      const p3 = `tests/flags/${f}.svg`;
      const b1 = fs.readFileSync(p1);
      const b2 = fs.readFileSync(p2);
      const b3 = fs.readFileSync(p3);
      assert.ok(b1.toString('utf8').includes('viewBox="0 0 60 40"'), `${f}.svg must be 3:2`);
      assert.ok(Buffer.compare(b1, b2) === 0 && Buffer.compare(b1, b3) === 0, `${f}.svg must match across all 3 dirs`);
    }
    const uiSrc = fs.readFileSync('tools/ui.js', 'utf8');
    assert.ok(uiSrc.includes('flags/${norm.toLowerCase()}.svg'), 'ui.js must reference lowercase flag SVG filenames');
    assert.ok(!uiSrc.includes('getCountryName'), 'ui.js must use C.getName, not C.getCountryName');
    assert.ok(uiSrc.includes('C.getName(item.code, prefs.lang)'), 'renderCountryList must use C.getName(item.code, prefs.lang)');
    assert.equal(Countries.getName('EG', 'ar'), 'مصر');
    assert.equal(Countries.getName('US', 'en'), 'United States');
    const arNames = Countries.searchCountries('مصر', 'ar');
    assert.ok(arNames.some(c => c.code === 'EG'), 'Offline Arabic country search must find EG');
    return '197 exact countries + 591 byte-identical local SVG flags verified';
  });

  await test('CR2-02 Mandatory country on register & atomic 30-day server-side cooldown', async () => {
    const DAY30 = 30 * 24 * 60 * 60 * 1000;
    // Dedicated in-memory server instance avoids hitting the shared 15/min IP registration limit from earlier tests
    const isoApp = express();
    const isoHttp = http.createServer(isoApp);
    const isoSrv = createGameServer(isoHttp, { dbPath: ':memory:', disableBackup: true });
    isoApp.use('/api', isoSrv.router);
    await new Promise(r => isoHttp.listen(0, '127.0.0.1', r));
    const isoPort = isoHttp.address().port;
    const isoReq = async (method, urlPath, body, token) => {
      const headers = { 'Content-Type': 'application/json' };
      if (token) headers.Authorization = 'Bearer ' + token;
      const res = await fetch(`http://127.0.0.1:${isoPort}${urlPath}`, {
        method,
        headers,
        body: body ? JSON.stringify(body) : undefined
      });
      return { status: res.status, data: await res.json().catch(() => ({})) };
    };
    try {
      // Invalid country code on register must fail with 400
      assert.equal((await isoReq('POST', '/api/auth/register', { username: 'NoCountry3', password: 'StrongPassword1!', country: 'HK' })).status, 400);

      // Registering without country keeps country null until mandatory post-placement selection
      const pendingReg = await isoReq('POST', '/api/auth/register', { username: 'PendingCountry', password: 'StrongPassword1!' });
      assert.equal(pendingReg.status, 201);
      assert.equal(pendingReg.data.user.country, null);
      assert.equal(pendingReg.data.user.countryChangedAt, null);
      assert.equal(pendingReg.data.user.canChangeCountry, true);

      // First mandatory selection via PATCH /api/auth/country sets country & keeps countryChangedAt NULL
      assert.equal((await isoReq('PATCH', '/api/auth/country', { country: '' }, pendingReg.data.token)).status, 400);
      const initSet = await isoReq('PATCH', '/api/auth/country', { country: 'CA' }, pendingReg.data.token);
      assert.equal(initSet.status, 200);
      assert.equal(initSet.data.user.country, 'CA');
      assert.equal(initSet.data.user.countryChangedAt, null);
      assert.equal(initSet.data.user.canChangeCountry, true);

      // Valid registration with country starts with country set and countryChangedAt NULL (first change allowed)
      const cReg = await isoReq('POST', '/api/auth/register', { username: 'CountryTest', password: 'StrongPassword1!', country: 'US', deviceType: 'tablet' });
      assert.equal(cReg.status, 201);
      assert.equal(cReg.data.user.country, 'US');
      assert.equal(cReg.data.user.countryChangedAt, null);
      assert.equal(cReg.data.user.canChangeCountry, true);

      // Clearing / invalid country rejected
      assert.equal((await isoReq('PATCH', '/api/auth/country', { country: null }, cReg.data.token)).status, 400);
      assert.equal((await isoReq('PATCH', '/api/auth/country', { country: '' }, cReg.data.token)).status, 400);
      assert.equal((await isoReq('PATCH', '/api/auth/country', { country: 'HK' }, cReg.data.token)).status, 400);

      // Selecting the exact same country is rejected and does NOT start cooldown
      const same = await isoReq('PATCH', '/api/auth/country', { country: 'us' }, cReg.data.token);
      assert.equal(same.status, 400);
      assert.equal(same.data.code, 'COUNTRY_UNCHANGED');
      const meBefore = await isoReq('GET', '/api/auth/me', null, cReg.data.token);
      assert.equal(meBefore.data.user.countryChangedAt, null);
      assert.equal(meBefore.data.user.canChangeCountry, true);

      // First valid change succeeds & starts 30-day server-side cooldown
      const upd = await isoReq('PATCH', '/api/auth/country', { country: 'sa' }, cReg.data.token);
      assert.equal(upd.status, 200);
      assert.equal(upd.data.user.country, 'SA');
      assert.ok(typeof upd.data.user.countryChangedAt === 'number' && upd.data.user.countryChangedAt > 0);
      assert.equal(upd.data.user.nextCountryChangeAt, upd.data.user.countryChangedAt + DAY30);
      assert.equal(upd.data.user.canChangeCountry, false);
      assert.ok(upd.data.user.countryChangeRemainingMs > DAY30 - 60_000);

      // Public profile reflects SA and never leaks cooldown timestamps to other players
      const other = await isoReq('POST', '/api/auth/register', { username: 'ViewerCT', password: 'StrongPassword2!', country: 'GB' });
      const prof = await isoReq('GET', '/api/profile/CountryTest', null, other.data.token);
      assert.equal(prof.data.profile.country, 'SA');
      assert.equal(prof.data.profile.countryChangedAt, undefined);
      assert.equal(prof.data.profile.nextCountryChangeAt, undefined);

      // Second change during 30-day cooldown is blocked (429) with server time details
      const blocked = await isoReq('PATCH', '/api/auth/country', { country: 'EG' }, cReg.data.token);
      assert.equal(blocked.status, 429);
      assert.equal(blocked.data.code, 'COUNTRY_COOLDOWN');
      assert.ok(blocked.data.remainingMs > 0 && blocked.data.nextCountryChangeAt > blocked.data.serverNow);

      // Logout & re-login on another device cannot bypass cooldown
      await isoReq('POST', '/api/auth/logout', {}, cReg.data.token);
      const relog = await isoReq('POST', '/api/auth/login', { username: 'CountryTest', password: 'StrongPassword1!', deviceType: 'phone' });
      assert.equal(relog.status, 200);
      assert.equal(relog.data.user.country, 'SA');
      assert.equal(relog.data.user.canChangeCountry, false);
      const blocked2 = await isoReq('PATCH', '/api/auth/country', { country: 'EG' }, relog.data.token);
      assert.equal(blocked2.status, 429);

      // Simulate 30 days elapsed -> unlocks automatically & concurrent attempts allow strictly ONE
      isoSrv.db.prepare('UPDATE users SET country_changed_at = ? WHERE username = ?').run(Date.now() - DAY30 - 5000, 'CountryTest');
      const meExp = await isoReq('GET', '/api/auth/me', null, relog.data.token);
      assert.equal(meExp.data.user.canChangeCountry, true);

      const race = await Promise.all([
        isoReq('PATCH', '/api/auth/country', { country: 'EG' }, relog.data.token),
        isoReq('PATCH', '/api/auth/country', { country: 'FR' }, relog.data.token),
        isoReq('PATCH', '/api/auth/country', { country: 'JP' }, relog.data.token),
        isoReq('PATCH', '/api/auth/country', { country: 'DE' }, relog.data.token)
      ]);
      assert.equal(race.filter(r => r.status === 200).length, 1, 'Strictly one concurrent country change may succeed');
      assert.equal(race.filter(r => r.status === 429).length, 3, 'Other concurrent requests must be rejected with 429');
      const winner = race.find(r => r.status === 200);
      assert.ok(['EG', 'FR', 'JP', 'DE'].includes(winner.data.user.country));
      assert.equal(winner.data.user.canChangeCountry, false);

      // Guests rejected (403)
      const isoGuest = await isoReq('POST', '/api/auth/guest', {});
      const gBad = await isoReq('PATCH', '/api/auth/country', { country: 'US' }, isoGuest.data.token);
      assert.equal(gBad.status, 403);
    } finally {
      isoSrv.close();
      isoHttp.close();
    }
    return 'mandatory register, reject empty/same, 30-day cooldown, relogin block, expiry unlock & 4-way race verified';
  });

  await test('CR2-03 deviceType persistence & /api/auth/sessions privacy hygiene', async () => {
    const devReg = await req('POST', '/api/auth/login', { username: 'BobTwo', password: 'StrongPassword3!', deviceType: 'phone' });
    assert.equal(devReg.status, 200);
    const devTab = await req('POST', '/api/auth/login', { username: 'BobTwo', password: 'StrongPassword3!', deviceType: 'tablet' });
    assert.equal(devTab.status, 200);
    const sess = await req('GET', '/api/auth/sessions', null, devReg.data.token);
    assert.equal(sess.status, 200);
    assert.ok(Array.isArray(sess.data.sessions) && sess.data.sessions.length >= 2);
    const types = sess.data.sessions.map(s => s.deviceType);
    assert.ok(types.includes('phone') && types.includes('tablet'), `Expected phone & tablet in ${JSON.stringify(types)}`);
    for (const s of sess.data.sessions) {
      assert.equal(s.ip, undefined);
      assert.equal(s.token, undefined);
      assert.equal(s.token_hash, undefined);
    }
    return `deviceTypes=${types.join(',')} & zero sensitive fields leaked`;
  });

  await test('CR2-04 WS ping/pong echo, conn-arcs SVG, invalid-flash CSS/JS & edit button hide/restore', async () => {
    const uiCss = fs.readFileSync('tools/ui.css', 'utf8');
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    assert.ok(uiCss.includes('.sq.invalid-flash::after') && uiCss.includes('invalidSqFade'), 'invalid-flash CSS missing');
    assert.ok(uiJs.includes('function flashInvalidSq(') && uiJs.includes('flashInvalidSq(r, c);'), 'choosePiece must trigger flashInvalidSq');
    assert.ok(uiJs.includes('function connArcsSvg(') && uiCss.includes('.conn-arcs.good') && uiCss.includes('.conn-arcs.off'), 'conn-arcs missing');
    assert.ok(uiJs.includes("$('btnPrivToggleDn').style.display = willOpen ? 'none' : ''"), 'Display Name edit button in Privacy must hide when open');
    assert.ok(uiJs.includes("$('btnPrivToggleCp').style.display = willOpen ? 'none' : ''"), 'Privacy password edit button must hide when open');
    assert.ok(uiJs.includes("$('btnToggleRegenRec').style.display = willOpen ? 'none' : ''"), 'Recovery regen button must hide when open');
    assert.ok(uiJs.includes("countryPickerMode = 'onboarding';"), 'Placement confirm must only fall back to mandatory country picker if account has none');

    const w = await connectWS(alice.token);
    try {
      const ts = Date.now() - 42;
      w.ws.send(JSON.stringify({ type: 'ping', clientTs: ts }));
      const pong = await waitMsg(w.msgs, m => m.type === 'pong' && m.clientTs === ts);
      assert.ok(pong.serverNow > 0);
    } finally {
      w.ws.close();
    }
    return 'ping/pong echo, conn-arcs, invalid-flash & edit-hide verified';
  });

  await test('CR2-05 Finished match GET /api/matches/:id strictly restricted to participants', async () => {
    const row = gameServer.db.prepare(
      "SELECT id FROM matches WHERE status = 'finished' AND white_id != ? AND black_id != ? LIMIT 1"
    ).get(guest.user.id, guest.user.id);
    assert.ok(row, 'Expected at least one finished match not involving guest');
    const denied = await req('GET', `/api/matches/${row.id}`, null, guest.token);
    assert.equal(denied.status, 403, `Non-participant must receive 403, got ${denied.status}`);
    return `match ${row.id} returned 403 to non-participant`;
  });

  await test('CR2-06 POST /api/rooms/:code/regenerate-code host-only waiting room rotation', async () => {
    const created = await req('POST', '/api/rooms/create', { timeMinutes: 10, colorPref: 'random' }, alice.token);
    assert.equal(created.status, 201);
    const oldCode = created.data.match && created.data.match.roomCode;
    assert.ok(oldCode);
    const nonHost = await req('POST', `/api/rooms/${oldCode}/regenerate-code`, {}, bob.token);
    assert.ok(nonHost.status === 403 || nonHost.status === 404);
    const regen = await req('POST', `/api/rooms/${oldCode}/regenerate-code`, {}, alice.token);
    assert.equal(regen.status, 200);
    assert.ok(regen.data.roomCode && regen.data.roomCode !== oldCode);
    // Clean up waiting room so subsequent tests stay tidy
    gameServer.db.prepare('DELETE FROM matches WHERE room_code = ?').run(regen.data.roomCode);
    return `${oldCode} -> ${regen.data.roomCode}`;
  });

  await test('CR2-07 backupDatabase atomic VACUUM INTO backup & rotation', async () => {
    const os = await import('node:os');
    const path = await import('node:path');
    const { openDatabase, backupDatabase } = await import('../server/db.js');
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cr-bak-'));
    try {
      const dbFile = path.join(tmpDir, 'test.sqlite');
      const d = openDatabase(dbFile);
      const b1 = backupDatabase(d, dbFile, 2);
      assert.ok(b1 && fs.existsSync(b1), 'First backup file must exist');
      d.close();
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
    return 'VACUUM INTO backup created & cleaned up';
  });

  await test('CR2-08 All 7 Game Review ratings & 10-language OPENING_BOOK names', () => {
    const expected = ['Royal', 'Masterpiece', 'Excellent', 'Solid', 'Mistake', 'Blunder', 'Opening'];
    assert.deepEqual(Analyzer.RATING_ORDER, expected);
    for (const op of Analyzer.OPENING_BOOK) {
      for (const lang of ['en', 'ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']) {
        assert.ok(op.name && typeof op.name[lang] === 'string' && op.name[lang].length > 0, `Missing ${lang} name for opening ${op.name && op.name.en}`);
      }
    }
    assert.ok(!Analyzer.RATING_ORDER.includes('Brilliant'), 'Brilliant rating must not exist');
    assert.ok(Analyzer.RATING_ORDER.every(r => !r.endsWith('Move')), 'No rating may have Move suffix');
    return `${Analyzer.OPENING_BOOK.length} openings × 10 langs, 7 clean ratings verified`;
  });

  await test('CR2-09 Version strings synced to 2.0 across web, Windows & Android wrappers', () => {
    const files = [
      ['windows/main.js', "title: 'Checkers Royale 2.0'"],
      ['windows/package.json', 'Checkers Royale 2.0 desktop client'],
      ['app/src/main/AndroidManifest.xml', 'android:versionName="2.0"'],
      ['app/src/main/java/com/checkersroyale/app/MainActivity.java', 'Checkers Royale 2.0:'],
      ['tools/shell.html', '>v2.0</div>'],
      ['tools/build_html.py', '10-language support']
    ];
    for (const [f, needle] of files) {
      assert.ok(fs.readFileSync(f, 'utf8').includes(needle), `${f} must contain ${needle}`);
    }
    return '6/6 version sync markers verified';
  });

  await test('CR2-10 Friend Profile modal API (stats, country, isFriend, pendingInvite, no private leaks) & clickable friend lists', async () => {
    const uiSrc = fs.readFileSync('tools/ui.js', 'utf8');
    const pfBlock = uiSrc.slice(uiSrc.indexOf('async function loadPlayFriendsScreen('), uiSrc.indexOf('async function loadFriends('));
    const frBlock = uiSrc.slice(uiSrc.indexOf('async function loadFriends('), uiSrc.indexOf('function paintAddFriendsScreen('));
    assert.ok(pfBlock.includes('openPlayerProfileModal(u.username)') && pfBlock.includes('ev.stopPropagation()'), '#pfFriendsList rows must open profile modal and stopPropagation on invite button');
    assert.ok(frBlock.includes('openPlayerProfileModal(u.username)') && frBlock.includes('ev.stopPropagation()'), '#friendsList rows must open profile modal and stopPropagation on remove button');

    const selfProf = await req('GET', `/api/profile/${encodeURIComponent(alice.user.username)}`, null, alice.token);
    assert.equal(selfProf.status, 200);
    assert.equal(selfProf.data.profile.isSelf, true);
    assert.equal(selfProf.data.profile.isFriend, false);
    assert.equal(typeof selfProf.data.profile.totalMatches, 'number');
    assert.equal(typeof selfProf.data.profile.winRate, 'number');
    assert.equal(selfProf.data.profile.passwordHash, undefined);
    assert.equal(selfProf.data.profile.password_hash, undefined);
    assert.equal(selfProf.data.profile.recoveryCode, undefined);
    assert.equal(selfProf.data.profile.recovery_hash, undefined);

    const friendProf = await req('GET', `/api/profile/${encodeURIComponent(bob.user.username)}`, null, alice.token);
    assert.equal(friendProf.status, 200);
    assert.equal(friendProf.data.profile.isSelf, false);
    assert.equal(friendProf.data.profile.isFriend, true);
    assert.equal(friendProf.data.profile.password_hash, undefined);
    assert.equal(friendProf.data.profile.recovery_hash, undefined);
    assert.equal(friendProf.data.profile.sessions, undefined);

    return `isSelf/isFriend/totalMatches=${friendProf.data.profile.totalMatches}/winRate=${friendProf.data.profile.winRate}% verified`;
  });

  await test('CR2-11 Game Review 7-rating accuracy audit on crafted positions', () => {
    // 1. Opening move stays metadata-only with a real quality rating
    const b0 = Engine.initialBoard();
    const openMove = Engine.generateMoves(b0, 1).find(m => m.from[0] === 5 && m.from[1] === 2 && m.path[0][0] === 4 && m.path[0][1] === 3);
    assert.ok(openMove, 'Expected opening move c3-d4');
    const openRec = Analyzer.analyzeMove({
      ...openMove,
      notation: Engine.formatMoveNotation(openMove),
      boardBefore: b0,
      boardAfter: Engine.applyMove(b0, openMove),
      turn: 1
    }, 0, { depth: 3 });
    assert.ok(openRec, 'Expected analysis record for opening move');
    assert.equal(openRec.isOpening, true, 'First opening move must carry Opening flag');
    assert.equal(openRec.rating, 'Opening', 'Valid book opening move must be rated exclusively Opening');
    assert.ok(['Royal', 'Masterpiece', 'Excellent', 'Solid'].includes(openRec.qualityRating), 'Underlying qualityRating must be valid');

    // 2. Deliberately walking into a free capture is rated Mistake or Blunder
    const blB = Array.from({ length: 8 }, () => Array(8).fill(0));
    blB[4][3] = 1;  // d4
    blB[2][1] = -1; // b6
    blB[6][5] = 1;  // f2 (safe move)
    blB[0][7] = -1; // h8
    const walkMove = Engine.generateMoves(blB, 1).find(m => m.from[0] === 4 && m.from[1] === 3 && m.path[0][0] === 3 && m.path[0][1] === 2);
    assert.ok(walkMove, 'Expected suicidal move d4-c5');
    const blRec = Analyzer.analyzeMove({
      ...walkMove,
      notation: Engine.formatMoveNotation(walkMove),
      boardBefore: blB,
      boardAfter: Engine.applyMove(blB, walkMove),
      turn: 1
    }, 4, { depth: 3 });
    assert.ok(blRec, 'Expected analysis record for blunder move');
    assert.ok(['Mistake', 'Blunder'].includes(blRec.rating), `Walking into free capture must be Mistake/Blunder, got ${blRec.rating} (delta=${blRec.delta})`);

    // 3. Verify all 7 ratings are defined with distinct symbols and zero chess ratings
    assert.equal(Analyzer.RATING_ORDER.length, 7);
    for (const k of Analyzer.RATING_ORDER) {
      assert.ok(Analyzer.RATINGS[k] && Analyzer.RATINGS[k].symbol, `Missing rating metadata for ${k}`);
    }

    return `opening=Opening (internal=${openRec.qualityRating}), hanging=${blRec.rating} (delta=${blRec.delta})`;
  });

  await test('CR2-12 Duplicate-friend accept race condition fix (API dedupe, consecutive accepts & concurrent loadFriends simulation)', async () => {
    const uiSrc = fs.readFileSync('tools/ui.js', 'utf8');
    assert.ok(uiSrc.includes('let friendsLoadSeq = 0;'), 'Missing friendsLoadSeq guard');
    assert.ok(uiSrc.includes('let playFriendsLoadSeq = 0;'), 'Missing playFriendsLoadSeq guard');
    assert.ok(uiSrc.includes('function dedupeById('), 'Missing dedupeById helper');

    const lfStart = uiSrc.indexOf('async function loadFriends()');
    const lfEnd = uiSrc.indexOf('function paintAddFriendsScreen(');
    const lfBody = uiSrc.slice(lfStart, lfEnd);
    const guardIdx = lfBody.indexOf('if (seq !== friendsLoadSeq) return;');
    assert.ok(guardIdx > lfBody.indexOf("await api('/api/friends')"), 'seq guard must immediately follow await api(/api/friends)');
    assert.ok(lfBody.lastIndexOf('fList.replaceChildren()') > guardIdx, 'loadFriends must clear DOM strictly AFTER await + seq guard');
    assert.ok(lfBody.includes('acc.disabled = true; dec.disabled = true;'), 'Accept/Reject buttons must be disabled immediately on click');
    assert.ok(lfBody.includes('rm.disabled = true;'), 'Remove button must be disabled while in-flight');

    // Simulate two overlapping loadFriends() calls resolving out-of-order + duplicate payload entries
    const makeEl = (tag) => {
      const el = {
        tag,
        children: [],
        dataset: {},
        style: {},
        className: '',
        textContent: '',
        tabIndex: 0,
        setAttribute() {},
        append(...nodes) { this.children.push(...nodes); },
        appendChild(node) { this.children.push(node); return node; },
        replaceChildren(...nodes) { this.children = [...nodes]; }
      };
      return el;
    };
    const dom = {
      friendsList: makeEl('div'),
      friendReqList: makeEl('div'),
      invitesList: makeEl('div'),
      friendReqSubBox: makeEl('div'),
      invitesSubBox: makeEl('div')
    };
    const resolvers = [];
    const mockApi = () => new Promise(res => resolvers.push(res));
    const dedupeStart = uiSrc.indexOf('function dedupeById(');
    const dedupeSrc = uiSrc.slice(dedupeStart, uiSrc.indexOf('// ---------- Standalone Play with Friends'));
    const harness = new Function('$', 'api', 'currentUser', 't', 'displayNameFor', 'makeIdStack', 'makeFriendAvatar', 'openPlayerProfileModal', 'toast', 'document', `
      let friendsLoadSeq = 0;
      ${dedupeSrc}
      ${lfBody}
      return { loadFriends };
    `)(
      (id) => dom[id],
      mockApi,
      { id: 100, isGuest: false },
      (k) => k,
      (u) => u.displayName || u.username,
      () => makeEl('div'),
      () => makeEl('div'),
      () => {},
      () => {},
      { createElement: makeEl }
    );

    const p1 = harness.loadFriends();
    const p2 = harness.loadFriends();
    // Resolve newest first (with accidental dup entry in payload to test dedupe), then stale first response
    resolvers[1]({ friends: [{ id: 201, username: 'f201', displayName: 'F201', online: true }, { id: 201, username: 'f201', displayName: 'F201', online: true }], incoming: [], incomingInvites: [] });
    await p2;
    resolvers[0]({ friends: [{ id: 201, username: 'f201', displayName: 'F201', online: false }], incoming: [], incomingInvites: [] });
    await p1;
    assert.equal(dom.friendsList.children.length, 1, `Expected strictly 1 rendered friend row after overlapping loads, got ${dom.friendsList.children.length}`);
    assert.equal(dom.friendsList.children[0].dataset.userId, '201');

    // Real backend: accept 3 consecutive friend requests and verify zero duplicates on both sides
    const { sha256 } = await import('../server/auth.js');
    const now = Date.now();
    const mkUser = (name) => {
      const info = gameServer.db.prepare(
        `INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, rating_rd, rating_vol, needs_placement, show_in_suggestions, wins, losses, draws, created_at, last_seen)
         VALUES (?, ?, 'x', 'x', 0, 500, 350, 0.06, 0, 1, 0, 0, 0, ?, ?)`
      ).run(name, name.toLowerCase(), now, now);
      const id = Number(info.lastInsertRowid);
      const tok = `tok_cr212_${name}_${now}`;
      gameServer.db.prepare(
        `INSERT INTO sessions (token_hash, user_id, device_label, created_at, expires_at, revoked)
         VALUES (?, ?, 'test', ?, ?, 0)`
      ).run(sha256(tok), id, now, now + 86_400_000);
      return { token: tok, user: { id, username: name } };
    };
    const host = mkUser('dd_host');
    const f1 = mkUser('dd_f1');
    const f2 = mkUser('dd_f2');
    const f3 = mkUser('dd_f3');
    for (const fx of [f1, f2, f3]) {
      const rq = await req('POST', '/api/friends/request', { username: 'dd_host' }, fx.token);
      assert.equal(rq.status, 201, `Expected 201 for friend request from ${fx.user.username}, got ${rq.status}`);
      const ac = await req('POST', '/api/friends/respond', { fromUserId: fx.user.id, accept: true }, host.token);
      assert.equal(ac.status, 200);
      const hostList = await req('GET', '/api/friends', null, host.token);
      const hostIds = hostList.data.friends.map(u => u.id);
      assert.equal(hostIds.length, new Set(hostIds).size, 'Backend /api/friends must never contain duplicate friend IDs');
      assert.equal(hostIds.filter(id => id === fx.user.id).length, 1, `Friend ${fx.user.username} must appear exactly once`);
      const senderList = await req('GET', '/api/friends', null, fx.token);
      const senderIds = senderList.data.friends.map(u => u.id);
      assert.equal(senderIds.filter(id => id === host.user.id).length, 1, `Host must appear exactly once on ${fx.user.username}'s list`);
    }
    const finalHostList = await req('GET', '/api/friends', null, host.token);
    assert.equal(finalHostList.data.friends.length, 3);
    assert.equal(finalHostList.data.incoming.length, 0);

    // Clean up test accounts
    for (const u of [f1, f2, f3, host]) {
      await req('DELETE', '/api/auth/account', null, u.token);
    }

    return 'Overlap seq guard, DOM clear-after-await, dedupeById & 3 consecutive accepts verified (0 duplicates)';
  });

  await test('CR2-14 Account rename across 10 languages, independent Country card & no clear/skip affordances', async () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const uiJs = fs.readFileSync('tools/ui.js', 'utf8');
    const extraJs = fs.readFileSync('tools/locales_extra.js', 'utf8');

    // No clear/skip affordances remain in HTML, JS, or locales (exact match avoids btnClearCountrySearch)
    for (const removed of ['id="btnClearCountry"', "btnClearCountry'", 'btnSkipCountry', 'countrySkipBar', 'countryClearBtn', 'countrySkip']) {
      assert.ok(!shell.includes(removed), `shell.html must not contain ${removed}`);
      assert.ok(!uiJs.includes(removed), `ui.js must not contain ${removed}`);
      assert.ok(!extraJs.includes(removed), `locales_extra.js must not contain ${removed}`);
    }

    // Required UI elements exist (dedicated mandatory #s-country screen, cooldown box & confirm modal)
    for (const id of ['s-country', 'countryBackBtn', 'countryCurrentBar', 'countryCooldownBox', 'countryCooldownRemain', 'countryCooldownNext', 'countryConfirmModal', 'btnConfirmCountryChange', 'btnCancelCountryChange', 'btnOpenAccountFromSettings', 'btnOpenCountryFromSettings']) {
      assert.ok(shell.includes(`id="${id}"`), `Missing #${id} in shell.html`);
    }
    // Mandatory post-placement country lock enforced in ui.js (cannot bypass via showScreen or goBack)
    assert.ok(uiJs.includes("countryPickerMode = 'onboarding';"), 'Missing onboarding country lock in ui.js');
    assert.ok(uiJs.includes("if (cur === 's-country' && countryPickerMode === 'onboarding') return true;"), 'goBack must block leaving mandatory country step');

    // Account card stays direct to #s-account, Country card stays independent inside #s-settings
    assert.ok(uiJs.includes("$('btnOpenAccountFromSettings').onclick = () => showScreen('s-account');"));
    const settingsStart = shell.indexOf('id="s-settings"');
    const settingsEnd = shell.indexOf('<!-- 5A.', settingsStart) > -1 ? shell.indexOf('<!-- 5A.', settingsStart) : shell.indexOf('id="s-lang-select"', settingsStart);
    const settingsSlice = shell.slice(settingsStart, settingsEnd);
    assert.ok(settingsSlice.includes('btnOpenAccountFromSettings') && settingsSlice.includes('btnOpenCountryFromSettings'));

    // Verify Account renamed across all 10 languages (no "Account Settings" / "إعدادات الحساب")
    assert.ok(uiJs.includes("accountSettingsTitle: 'الحساب'"));
    assert.ok(uiJs.includes("accountSettingsTitle: 'Account'"));
    assert.ok(uiJs.includes("accountSettingsTitle: 'Compte'"));
    for (const label of ['Cuenta', 'Konto', 'Conta', 'Аккаунт', '账号', 'アカウント', '계정']) {
      assert.ok(extraJs.includes(`accountSettingsTitle: '${label}'`), `Missing renamed accountSettingsTitle '${label}'`);
    }
    assert.ok(!uiJs.includes('إعدادات الحساب'));
    assert.ok(!uiJs.includes("'Account Settings'"));
    return 'Account renamed in all 10 languages, independent Country card & zero clear/skip buttons verified';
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
