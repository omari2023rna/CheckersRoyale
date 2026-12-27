import assert from 'node:assert/strict';
import http from 'node:http';
import express from 'express';
import WebSocket from 'ws';
import fs from 'node:fs';
import Engine from '../shared/engine.js';
import Analyzer from '../shared/analyzer.js';
import { createGameServer } from '../server/gameServer.js';
import { computeElo } from '../server/auth.js';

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

await test('A-03 ELO formula sanity (win/loss/draw, expected score)', () => {
  const eq = computeElo(1200, 1200, 1, 32);
  assert.equal(eq.whiteDelta, 16);
  assert.equal(eq.blackDelta, -16);
  const draw = computeElo(1400, 1200, 0, 32);
  assert.ok(draw.whiteDelta < 0 && draw.blackDelta > 0);
  return `evenWin=+${eq.whiteDelta}/${eq.blackDelta}, upsetDraw=${draw.whiteDelta}/+${draw.blackDelta}`;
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
    alice = r1.data;
    bob = r2.data;
    return 'hashed & case-insensitive unique';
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
    assert.equal(meA.data.user.elo, 1200, 'Casual must NOT change ELO');
    return 'locked on join, ELO unchanged';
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

    // Resign finishes match & updates ELO
    blackWS.ws.send(JSON.stringify({ type: 'match:resign', matchId: m.id }));
    const fin = await waitMsg(whiteWS.msgs, x => x.type === 'match:finished' && x.match.id === m.id);
    assert.equal(fin.match.winner, 1);
    assert.equal(fin.match.whiteEloDelta, 16);
    assert.equal(fin.match.blackEloDelta, -16);
    const lb = await req('GET', '/api/leaderboard');
    assert.equal(lb.data.leaderboard.length, 2, 'Only registered accounts in leaderboard');
    return 'paired, verified, deduped, ELO +16/-16';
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
    const meA = await req('GET', '/api/auth/me', null, alice.token);
    const meB = await req('GET', '/api/auth/me', null, bob.token);
    assert.ok(meA.data.user.elo + meB.data.user.elo === 2400);
    return 'color=black honored, no ELO change';
  });

  await test('S-08 Built HTML files contain zero syntax errors & exact version 2.00', () => {
    for (const p of ['app/src/main/assets/index.html', 'public/index.html', 'tests/index.test.html']) {
      const html = fs.readFileSync(p, 'utf8');
      assert.ok(html.includes('2.00'));
      assert.ok(html.includes('انتهى الوقت — فاز الخصم بالوقت'));
      const scripts = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(m => m[1]);
      assert.ok(scripts.length >= 5);
      scripts.forEach(s => new Function(s));
    }
    return '3 built HTML bundles verified';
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

    // Account Circle (#accountFab) & Version badge (#verBadge) visible ONLY on main screen
    assert.ok(uiCss.includes('body[data-view="menu"][data-screen="s-main"] .account-fab'), 'accountFab must only show on s-main');
    assert.ok(uiCss.includes('body[data-view="menu"][data-screen="s-main"] .ver-badge'), 'verBadge must only show on s-main');
    assert.ok(uiJs.includes("document.body.dataset.view = 'menu'"), 'boot must explicitly set data-view=menu');
    assert.ok(uiJs.includes("${t('versionLabel')} ${APP_VERSION}"), 'verBadge must use APP_VERSION dynamically');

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
    const crJoinEnd = shellHtml.indexOf('id="s-account"');
    assert.ok(shellHtml.slice(crChoiceStart, crCreateStart).includes('center-content'), 'Casual Rooms choice must center');
    assert.ok(shellHtml.slice(crCreateStart, crJoinStart).includes('sticky-bar'), 'Create Room must keep sticky footer');
    assert.ok(shellHtml.slice(crJoinStart, crJoinEnd).includes('center-content'), 'Join Room searching view must center');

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

    // Full dedicated Account + Friends screen (#s-account)
    assert.ok(html.includes('id="accountFab"'));
    const accStart = shellHtml.indexOf('id="s-account"');
    const accEnd = shellHtml.indexOf('id="s-settings"');
    const accBlock = shellHtml.slice(accStart, accEnd);
    assert.ok(accBlock.includes('id="friendsSectionCard"') && accBlock.includes('id="btnOpenAddFriend"') && accBlock.includes('id="friendSearchInput"'));
    assert.ok(accBlock.includes('id="friendsList"') && accBlock.includes('id="invitesList"') && accBlock.includes('id="friendReqList"') && accBlock.includes('id="recoveryShowCard"'));

    // Entry Choice, Connected Auth, Read-only Back/Forward
    assert.ok(html.includes('id="entryChoiceModal"') && html.includes('كيف تريد اللعب؟'));
    assert.ok(html.includes('id="linkToRegister"') && html.includes('id="linkToRecover"'));
    assert.ok(html.includes('id="regPassConfirm"') && html.includes('id="recNewPassConfirm"'));
    assert.ok(html.includes('id="liveBack"') && html.includes('id="liveFwd"') && html.includes('id="viewBanner"'));
    return 'all 9 UI/UX fixes verified cleanly';
  });

  await test('S-13 SFX-only audio engine (ZERO music, all 24 Chess.com-inspired cues present)', () => {
    const audio = fs.readFileSync('tools/audio.js', 'utf8');
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    for (const forbidden of ['musicOn', 'musicVol', 'musicMute', 'inGameMusic', 'setMusicOn', 'setMusicVol', 'setMusicMute', 'setInGameMusic', 'CHORDS', 'setContext']) {
      assert.ok(!audio.includes(forbidden), `tools/audio.js must not contain ${forbidden}`);
      assert.ok(!shell.includes(forbidden), `tools/shell.html must not contain ${forbidden}`);
      assert.ok(!ui.includes(forbidden), `tools/ui.js must not contain ${forbidden}`);
    }
    const cues = [
      'move', 'capture', 'capture_multi', 'promote', 'select', 'illegal',
      'win', 'loss', 'draw', 'timeout',
      'click', 'menu_open', 'modal_close', 'confirm', 'back', 'notify',
      'match_found', 'room_join', 'invite', 'friend_accept', 'match_start', 'disconnect', 'reconnect',
      'lowtime'
    ];
    for (const cue of cues) {
      assert.ok(audio.includes(`case '${cue}':`), `Missing SFX cue '${cue}' in tools/audio.js`);
    }
    return `0 music refs, all ${cues.length} SFX cues verified`;
  });

  await test('S-14 Complete Arabic localization, approved rating names & DOM ID integrity', () => {
    const shell = fs.readFileSync('tools/shell.html', 'utf8');
    const ui = fs.readFileSync('tools/ui.js', 'utf8');
    const arRequired = [
      'ابدأ اللعبة', 'مباراة مصنّفة', 'الترتيب العالمي', 'الحساب والأصدقاء',
      'ملكية', 'تحفة', 'ممتازة', 'سليمة', 'خطأ فادح', 'افتتاحية',
      'انتهى الوقت — فاز الخصم بالوقت'
    ];
    for (const phrase of arRequired) {
      assert.ok(ui.includes(phrase), `Missing Arabic translation: ${phrase}`);
    }
    assert.ok(ui.includes("modeRanked: 'Ranked Match'"), 'EN modeRanked must be Ranked Match');
    const idsInHtml = new Set([...shell.matchAll(/id="([^"]+)"/g)].map(m => m[1]));
    const idsInUi = new Set([...ui.matchAll(/\$\('([a-zA-Z0-9_-]+)'\)/g)].map(m => m[1]));
    const missing = [...idsInUi].filter(id => !idsInHtml.has(id));
    assert.deepEqual(missing, [], `DOM IDs referenced in ui.js missing from shell.html: ${missing.join(', ')}`);
    return `${arRequired.length} AR phrases, Ranked Match EN/FR & ${idsInUi.size} DOM IDs verified`;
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

  await test('S-12 Casual Match queue (Guest allowed, fixed fair 5m ignoring client timeMinutes, zero ELO impact)', async () => {
    const beforeAlice = await req('GET', '/api/auth/me', null, alice.token);
    const eloBefore = beforeAlice.data.user.elo;
    const lbBefore = await req('GET', '/api/leaderboard');
    const gws = await connectWS(guest.token);
    aliceWS.msgs.length = 0;
    gws.msgs.length = 0;

    // Deliberately send bogus timeMinutes to prove server enforces fixed fair 5 min
    gws.ws.send(JSON.stringify({ type: 'casual_queue:join', timeMinutes: 30 }));
    await waitMsg(gws.msgs, m => m.type === 'casual_queue:status' && m.status === 'queued');
    aliceWS.ws.send(JSON.stringify({ type: 'casual_queue:join', timeMinutes: 1 }));

    const started = await waitMsg(gws.msgs, m => m.type === 'match:started', 4000);
    assert.equal(started.match.mode, 'casual_match');
    assert.equal(started.match.timeLimitMs, 5 * 60_000, 'Server must ignore client timeMinutes and use fixed 5 min');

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
    return `mode=casual_match, forced 5m, Guest paired, ELO=${eloBefore} unchanged`;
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
    assert.equal(lbRes.data.totalPlayers, 105);
    assert.equal(lbRes.data.leaderboard[0].elo, 1990);
    for (let i = 1; i < lbRes.data.leaderboard.length; i++) {
      assert.ok(lbRes.data.leaderboard[i - 1].elo >= lbRes.data.leaderboard[i].elo, 'Must sort ELO desc');
    }

    // Check Alice (elo=1216) IS in Top 100
    const lbAlice = await req('GET', '/api/leaderboard?limit=100', null, alice.token);
    assert.ok(lbAlice.data.myRank && lbAlice.data.myRank.inTop100 === true);
    assert.equal(lbAlice.data.myRank.username, alice.user.username);

    // Log in / inspect user #103 via session directly in :memory: DB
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
    assert.equal(lb103.data.myRank.rank, 105, 'Lowest ELO (970) out of 105 must rank #105');

    // Read-only profile endpoint for row click
    const prof = await req('GET', '/api/profile/RankTest001');
    assert.equal(prof.status, 200);
    assert.equal(prof.data.profile.username, 'RankTest001');
    assert.equal(prof.data.profile.elo, 1990);
    return `cap=100/105, #1=1990, outside=#${lb103.data.myRank.rank} (inTop100=false), profile API OK`;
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
