import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import Engine from '../shared/engine.js';
import { openDatabase } from './db.js';
import {
  SESSION_TTL_MS,
  RECOVERY_CONFIRM_TTL_MS,
  isValidUsername,
  isValidPassword,
  hashPassword,
  verifyPassword,
  sha256,
  safeEqualHex,
  generateSessionToken,
  generateRecoveryCode,
  normalizeRecoveryCode,
  generateRoomCode,
  generateGuestUsername,
  createRateLimiter,
  computeElo
} from './auth.js';

const RECONNECT_WINDOW_MS = 60_000;
const RANKED_TIME_MS = 10 * 60 * 1000; // Fixed 10 minutes per player in Ranked
const CASUAL_DEFAULT_TIME_MIN = 5; // Fixed fair default time for direct Casual Match matchmaking

function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export function createGameServer(httpServer, opts = {}) {
  const db = openDatabase(opts.dbPath);
  const authLimiter = createRateLimiter(60_000, 15);
  const recoverLimiter = createRateLimiter(60_000, 6);

  // Live WebSocket presence: userId -> Set<WebSocket>
  const userSockets = new Map();
  // Disconnect timestamps: `${matchId}:${userId}` -> timestamp
  const disconnectedAt = new Map();
  // Ranked queue: userId -> { userId, elo, username, joinedAt }
  const rankedQueue = new Map();
  // Separate Casual Match queue (no ELO, open to registered + guests): userId -> { userId, username, timeMinutes, joinedAt }
  const casualQueue = new Map();
  // Players waiting for any public Casual Room to open (auto-join without room code)
  const roomSeekers = new Map();
  // Seen clientEventIds for idempotent move rejection: matchId -> Set<string>
  const seenEvents = new Map();

  // ---- Prepared DB helpers ----
  const getUserById = db.prepare('SELECT id, username, username_lower, is_guest, elo, wins, losses, draws, created_at, last_seen FROM users WHERE id = ?');
  const getUserAuthByLower = db.prepare('SELECT * FROM users WHERE username_lower = ?');
  const getSessionStmt = db.prepare('SELECT * FROM sessions WHERE token_hash = ?');
  const getMatchByIdStmt = db.prepare('SELECT * FROM matches WHERE id = ?');
  const getMatchByCodeStmt = db.prepare('SELECT * FROM matches WHERE room_code = ?');
  const getMovesStmt = db.prepare('SELECT move_number, turn, move_json, board_before_json, board_after_json, notation, created_at FROM match_moves WHERE match_id = ? ORDER BY move_number ASC');

  function getGlobalRank(userId) {
    const u = getUserById.get(userId);
    if (!u || u.is_guest) return null;
    const row = db.prepare(
      'SELECT COUNT(*) + 1 AS rank FROM users WHERE is_guest = 0 AND (elo > ? OR (elo = ? AND wins > ?))'
    ).get(u.elo, u.elo, u.wins);
    return row ? row.rank : 1;
  }

  function publicUser(u) {
    if (!u) return null;
    return {
      id: u.id,
      username: u.username,
      isGuest: !!u.is_guest,
      elo: u.is_guest ? null : u.elo,
      wins: u.wins,
      losses: u.losses,
      draws: u.draws,
      rank: u.is_guest ? null : getGlobalRank(u.id),
      online: isUserOnline(u.id)
    };
  }

  function isUserOnline(userId) {
    const set = userSockets.get(userId);
    return !!(set && set.size > 0);
  }

  function sendToUser(userId, payload) {
    const set = userSockets.get(userId);
    if (!set) return;
    const data = JSON.stringify(payload);
    for (const ws of set) {
      if (ws.readyState === 1) {
        try { ws.send(data); } catch { /* ignore broken pipe */ }
      }
    }
  }

  function broadcastToFriends(userId, payload) {
    const rows = db.prepare(
      "SELECT friend_id FROM friends WHERE user_id = ? AND status = 'accepted'"
    ).all(userId);
    for (const r of rows) {
      sendToUser(r.friend_id, payload);
    }
  }

  function createSession(userId, deviceLabel = 'web') {
    const token = generateSessionToken();
    const now = Date.now();
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, device_label, created_at, expires_at, revoked) VALUES (?, ?, ?, ?, ?, 0)'
    ).run(sha256(token), userId, String(deviceLabel).slice(0, 60), now, now + SESSION_TTL_MS);
    return token;
  }

  function resolveSession(token) {
    if (typeof token !== 'string' || token.length < 16) {
      return { ok: false, code: 'MISSING_SESSION' };
    }
    const row = getSessionStmt.get(sha256(token));
    if (!row) return { ok: false, code: 'SESSION_INVALID' };
    if (row.revoked) return { ok: false, code: 'SESSION_REVOKED' };
    if (row.expires_at < Date.now()) return { ok: false, code: 'SESSION_EXPIRED' };
    const user = getUserById.get(row.user_id);
    if (!user) return { ok: false, code: 'SESSION_INVALID' };
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), user.id);
    return { ok: true, user, tokenHash: row.token_hash };
  }

  function parseCookies(header) {
    const out = {};
    if (!header || typeof header !== 'string') return out;
    for (const part of header.split(';')) {
      const idx = part.indexOf('=');
      if (idx === -1) continue;
      const k = part.slice(0, idx).trim();
      const v = part.slice(idx + 1).trim();
      if (k) out[k] = decodeURIComponent(v);
    }
    return out;
  }

  function isSecureReq(req) {
    return !!(req && (req.secure || req.headers['x-forwarded-proto'] === 'https'));
  }

  function setSessionCookie(req, res, token) {
    const maxAgeSec = Math.floor(SESSION_TTL_MS / 1000);
    const parts = [
      `cr_session=${encodeURIComponent(token)}`,
      'HttpOnly',
      'SameSite=Lax',
      'Path=/',
      `Max-Age=${maxAgeSec}`
    ];
    if (isSecureReq(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function clearSessionCookie(req, res) {
    const parts = ['cr_session=', 'HttpOnly', 'SameSite=Lax', 'Path=/', 'Max-Age=0'];
    if (isSecureReq(req)) parts.push('Secure');
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function extractToken(req) {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) return h.slice(7).trim();
    const cookies = parseCookies(req.headers.cookie);
    return cookies.cr_session || '';
  }

  function requireAuth(req, res, next) {
    const s = resolveSession(extractToken(req));
    if (!s.ok) {
      return res.status(401).json({ error: 'Authentication required', code: s.code });
    }
    req.user = s.user;
    req.tokenHash = s.tokenHash;
    next();
  }

  function getUserActiveMatch(userId) {
    return db.prepare(
      "SELECT * FROM matches WHERE status IN ('waiting', 'active') AND (white_id = ? OR black_id = ? OR host_id = ?) ORDER BY created_at DESC LIMIT 1"
    ).get(userId, userId, userId);
  }

  function getLiveClocks(m, now = Date.now()) {
    let w = m.white_rem_ms;
    let b = m.black_rem_ms;
    if (m.status === 'active' && m.last_clock_at) {
      const elapsed = Math.max(0, now - m.last_clock_at);
      if (m.turn === 1) w -= elapsed;
      else b -= elapsed;
    }
    return {
      whiteRemMs: Math.max(0, Math.round(w)),
      blackRemMs: Math.max(0, Math.round(b)),
      rawWhite: w,
      rawBlack: b
    };
  }

  function serializeMatch(m, includeMoves = false) {
    if (!m) return null;
    const clocks = getLiveClocks(m);
    const out = {
      id: m.id,
      mode: m.mode,
      roomCode: m.room_code,
      hostId: m.host_id,
      hostColorPref: m.host_color_pref,
      settingsLocked: !!m.settings_locked,
      whiteId: m.white_id,
      blackId: m.black_id,
      whiteName: m.white_name,
      blackName: m.black_name,
      timeLimitMs: m.time_limit_ms,
      whiteRemMs: clocks.whiteRemMs,
      blackRemMs: clocks.blackRemMs,
      turn: m.turn,
      board: safeJsonParse(m.board_json, Engine.initialBoard()),
      noProgress: m.no_progress,
      moveNumber: m.move_number,
      status: m.status,
      winner: m.winner,
      endReason: m.end_reason,
      whiteEloBefore: m.white_elo_before,
      blackEloBefore: m.black_elo_before,
      whiteEloDelta: m.white_elo_delta,
      blackEloDelta: m.black_elo_delta,
      createdAt: m.created_at,
      startedAt: m.started_at,
      finishedAt: m.finished_at,
      serverNow: Date.now()
    };
    if (includeMoves) {
      out.moves = getMovesStmt.all(m.id).map(r => ({
        moveNumber: r.move_number,
        turn: r.turn,
        move: safeJsonParse(r.move_json, null),
        boardBefore: safeJsonParse(r.board_before_json, null),
        boardAfter: safeJsonParse(r.board_after_json, null),
        notation: r.notation,
        createdAt: r.created_at
      }));
    }
    return out;
  }

  function broadcastMatch(matchId, event = 'match:state', extra = {}) {
    const m = getMatchByIdStmt.get(matchId);
    if (!m) return;
    const payload = {
      type: event,
      match: serializeMatch(m, event === 'match:sync' || event === 'match:finished'),
      ...extra
    };
    if (m.white_id) sendToUser(m.white_id, payload);
    if (m.black_id && m.black_id !== m.white_id) sendToUser(m.black_id, payload);
    if (m.host_id && m.host_id !== m.white_id && m.host_id !== m.black_id) {
      sendToUser(m.host_id, payload);
    }
  }

  /**
   * Authoritatively finalize a match and apply ELO updates if and only if Ranked.
   */
  function finalizeMatch(matchId, winner, endReason, now = Date.now()) {
    const m = getMatchByIdStmt.get(matchId);
    if (!m || m.status === 'finished' || m.status === 'cancelled') return null;

    let whiteRem = m.white_rem_ms;
    let blackRem = m.black_rem_ms;
    if (m.status === 'active' && m.last_clock_at) {
      const elapsed = Math.max(0, now - m.last_clock_at);
      if (m.turn === 1) whiteRem = Math.max(0, whiteRem - elapsed);
      else blackRem = Math.max(0, blackRem - elapsed);
    }
    if (endReason === 'time') {
      if (winner === -1) whiteRem = 0;
      if (winner === 1) blackRem = 0;
    }

    let whiteDelta = 0;
    let blackDelta = 0;
    if (m.mode === 'ranked' && m.white_id && m.black_id) {
      const wu = getUserById.get(m.white_id);
      const bu = getUserById.get(m.black_id);
      if (wu && bu && !wu.is_guest && !bu.is_guest) {
        const res = computeElo(wu.elo, bu.elo, winner, 32);
        whiteDelta = res.whiteDelta;
        blackDelta = res.blackDelta;

        db.prepare(
          'UPDATE users SET elo = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ?'
        ).run(
          res.whiteNew,
          winner === 1 ? 1 : 0,
          winner === -1 ? 1 : 0,
          winner === 0 ? 1 : 0,
          wu.id
        );
        db.prepare(
          'UPDATE users SET elo = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ?'
        ).run(
          res.blackNew,
          winner === -1 ? 1 : 0,
          winner === 1 ? 1 : 0,
          winner === 0 ? 1 : 0,
          bu.id
        );
      }
    }

    db.prepare(`
      UPDATE matches
      SET status = 'finished',
          winner = ?,
          end_reason = ?,
          white_rem_ms = ?,
          black_rem_ms = ?,
          white_elo_delta = ?,
          black_elo_delta = ?,
          finished_at = ?,
          last_clock_at = ?
      WHERE id = ? AND status IN ('waiting', 'active')
    `).run(winner, endReason, Math.round(whiteRem), Math.round(blackRem), whiteDelta, blackDelta, now, now, matchId);

    broadcastMatch(matchId, 'match:finished');
    seenEvents.delete(matchId);
    return getMatchByIdStmt.get(matchId);
  }

  function chargeAndCheckTimeout(m, now = Date.now()) {
    if (!m || m.status !== 'active') return false;
    const clocks = getLiveClocks(m, now);
    if (m.turn === 1 && clocks.rawWhite <= 0) {
      finalizeMatch(m.id, -1, 'time', now);
      return true;
    }
    if (m.turn === -1 && clocks.rawBlack <= 0) {
      finalizeMatch(m.id, 1, 'time', now);
      return true;
    }
    return false;
  }

  function assignColors(hostId, hostUser, guestId, guestUser, colorPref) {
    let hostIsWhite;
    if (colorPref === 'white') hostIsWhite = true;
    else if (colorPref === 'black') hostIsWhite = false;
    else hostIsWhite = crypto.randomInt(0, 2) === 0;
    return hostIsWhite
      ? { whiteId: hostId, whiteName: hostUser.username, blackId: guestId, blackName: guestUser.username }
      : { whiteId: guestId, whiteName: guestUser.username, blackId: hostId, blackName: hostUser.username };
  }

  function applyAuthoritativeMove(user, msg) {
    const { matchId, moveNumber, move, clientEventId } = msg || {};
    if (!matchId || typeof matchId !== 'string') {
      return { ok: false, code: 'INVALID_MATCH', error: 'Invalid match ID' };
    }
    const m = getMatchByIdStmt.get(matchId);
    if (!m) return { ok: false, code: 'MATCH_NOT_FOUND', error: 'Match not found' };
    if (m.status !== 'active') {
      return { ok: false, code: 'MATCH_NOT_ACTIVE', error: 'Match is not active', match: serializeMatch(m, true) };
    }

    const now = Date.now();
    // Charge and check timeout BEFORE accepting move
    if (chargeAndCheckTimeout(m, now)) {
      return { ok: false, code: 'TIME_UP', error: 'Time expired', match: serializeMatch(getMatchByIdStmt.get(matchId), true) };
    }

    // Verify player belongs to match and owns the turn
    const playerSide = m.white_id === user.id ? 1 : (m.black_id === user.id ? -1 : 0);
    if (!playerSide) {
      return { ok: false, code: 'NOT_PLAYER', error: 'Not a participant in this match' };
    }

    // Deduplicate event IDs
    if (clientEventId && typeof clientEventId === 'string') {
      let evSet = seenEvents.get(matchId);
      if (!evSet) {
        evSet = new Set();
        seenEvents.set(matchId, evSet);
      }
      if (evSet.has(clientEventId)) {
        return { ok: false, code: 'DUPLICATE_MOVE', error: 'Move already processed', match: serializeMatch(m, true) };
      }
    }

    // Verify move number strictly matches expected next move number (prevents stale/double moves)
    if (typeof moveNumber !== 'number' || moveNumber !== m.move_number) {
      return { ok: false, code: 'STALE_MOVE_NUMBER', error: 'Move number mismatch', match: serializeMatch(m, true) };
    }
    if (playerSide !== m.turn) {
      return { ok: false, code: 'NOT_YOUR_TURN', error: 'Not your turn' };
    }

    const boardBefore = safeJsonParse(m.board_json, null);
    if (!boardBefore) return { ok: false, code: 'BOARD_ERROR', error: 'Invalid board state' };

    const legal = Engine.findLegalMove(boardBefore, m.turn, move);
    if (!legal) {
      return { ok: false, code: 'INVALID_MOVE', error: 'Illegal move' };
    }

    // Independent Conservation Guard check
    const guardRes = Engine.guardMove(boardBefore, legal);
    if (!guardRes.ok) {
      console.error('[ServerConservationGuard]', guardRes);
      return { ok: false, code: 'GUARD_ERROR', error: 'Board integrity error' };
    }

    const moverPiece = boardBefore[legal.from[0]][legal.from[1]];
    const wasMan = Math.abs(moverPiece) === 1;
    const didCapture = legal.captures && legal.captures.length > 0;
    const boardAfter = Engine.applyMove(boardBefore, legal);
    const nextTurn = -m.turn;
    const nextNoProgress = (didCapture || wasMan) ? 0 : (m.no_progress + 1);
    const reps = safeJsonParse(m.reps_json, {});
    const nextKey = Engine.posKey(boardAfter, nextTurn);
    reps[nextKey] = (reps[nextKey] || 0) + 1;
    const newMoveNumber = m.move_number + 1;

    // Charge active clock right before swapping turn
    let whiteRem = m.white_rem_ms;
    let blackRem = m.black_rem_ms;
    if (m.last_clock_at) {
      const elapsed = Math.max(0, now - m.last_clock_at);
      if (m.turn === 1) whiteRem = Math.max(0, whiteRem - elapsed);
      else blackRem = Math.max(0, blackRem - elapsed);
    }

    const notation = Engine.formatMoveNotation(legal);

    db.prepare(`
      INSERT INTO match_moves (match_id, move_number, turn, move_json, board_before_json, board_after_json, notation, client_event_id, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      matchId,
      newMoveNumber,
      m.turn,
      JSON.stringify(legal),
      JSON.stringify(boardBefore),
      JSON.stringify(boardAfter),
      notation,
      clientEventId || null,
      now
    );

    db.prepare(`
      UPDATE matches
      SET board_json = ?,
          reps_json = ?,
          no_progress = ?,
          turn = ?,
          move_number = ?,
          white_rem_ms = ?,
          black_rem_ms = ?,
          last_clock_at = ?
      WHERE id = ?
    `).run(
      JSON.stringify(boardAfter),
      JSON.stringify(reps),
      nextNoProgress,
      nextTurn,
      newMoveNumber,
      Math.round(whiteRem),
      Math.round(blackRem),
      now,
      matchId
    );

    if (clientEventId && typeof clientEventId === 'string') {
      seenEvents.get(matchId)?.add(clientEventId);
    }

    // Check natural terminal condition (takes priority over timeout once legal move completed!)
    const term = Engine.checkTerminal(boardAfter, nextTurn, reps, nextNoProgress);
    const movePayload = {
      moveNumber: newMoveNumber,
      turn: m.turn,
      move: legal,
      boardBefore,
      boardAfter,
      notation,
      createdAt: now
    };

    if (term.gameOver) {
      finalizeMatch(matchId, term.winner, term.reason, now);
      return { ok: true, match: serializeMatch(getMatchByIdStmt.get(matchId), true), lastMove: movePayload };
    }

    broadcastMatch(matchId, 'match:move', { lastMove: movePayload });
    return { ok: true, match: serializeMatch(getMatchByIdStmt.get(matchId), false), lastMove: movePayload };
  }

  function tryPairRankedQueue() {
    if (rankedQueue.size < 2) return;
    const entries = Array.from(rankedQueue.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    const used = new Set();
    const now = Date.now();

    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      if (used.has(a.userId)) continue;
      const waitSec = (now - a.joinedAt) / 1000;
      const maxDiff = Math.min(1000, 150 + waitSec * 30);

      let bestJ = -1;
      let bestDiff = Infinity;
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j];
        if (used.has(b.userId)) continue;
        const diff = Math.abs(a.elo - b.elo);
        if (diff <= maxDiff && diff < bestDiff) {
          bestDiff = diff;
          bestJ = j;
        }
      }

      if (bestJ !== -1) {
        const b = entries[bestJ];
        used.add(a.userId);
        used.add(b.userId);
        rankedQueue.delete(a.userId);
        rankedQueue.delete(b.userId);

        // Guard against either player already having an active match
        if (getUserActiveMatch(a.userId) || getUserActiveMatch(b.userId)) continue;

        const ua = getUserById.get(a.userId);
        const ub = getUserById.get(b.userId);
        if (!ua || !ub || ua.is_guest || ub.is_guest) continue;

        const colors = assignColors(ua.id, ua, ub.id, ub, 'random');
        const wu = colors.whiteId === ua.id ? ua : ub;
        const bu = colors.blackId === ua.id ? ua : ub;
        const matchId = 'm_' + crypto.randomUUID();
        const b0 = Engine.initialBoard();
        const reps = { [Engine.posKey(b0, 1)]: 1 };

        db.prepare(`
          INSERT INTO matches (
            id, mode, room_code, host_id, host_color_pref, settings_locked,
            white_id, black_id, white_name, black_name,
            time_limit_ms, white_rem_ms, black_rem_ms, turn,
            board_json, reps_json, no_progress, move_number,
            status, white_elo_before, black_elo_before, created_at, started_at, last_clock_at
          ) VALUES (?, 'ranked', NULL, NULL, 'random', 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, 'active', ?, ?, ?, ?, ?)
        `).run(
          matchId, wu.id, bu.id, wu.username, bu.username,
          RANKED_TIME_MS, RANKED_TIME_MS, RANKED_TIME_MS,
          JSON.stringify(b0), JSON.stringify(reps),
          wu.elo, bu.elo, now, now, now
        );

        broadcastMatch(matchId, 'match:started');
      }
    }
  }

  function tryPairCasualQueue() {
    if (casualQueue.size < 2) return;
    const entries = Array.from(casualQueue.values()).sort((a, b) => a.joinedAt - b.joinedAt);
    const used = new Set();
    const now = Date.now();

    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      if (used.has(a.userId)) continue;
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j];
        if (used.has(b.userId)) continue;
        used.add(a.userId);
        used.add(b.userId);
        casualQueue.delete(a.userId);
        casualQueue.delete(b.userId);

        if (getUserActiveMatch(a.userId) || getUserActiveMatch(b.userId)) break;
        const ua = getUserById.get(a.userId);
        const ub = getUserById.get(b.userId);
        if (!ua || !ub) break;

        const colors = assignColors(ua.id, ua, ub.id, ub, 'random');
        const wu = colors.whiteId === ua.id ? ua : ub;
        const bu = colors.blackId === ua.id ? ua : ub;
        const limitMs = (a.timeMinutes || CASUAL_DEFAULT_TIME_MIN) * 60_000;
        const matchId = 'm_' + crypto.randomUUID();
        const b0 = Engine.initialBoard();
        const reps = { [Engine.posKey(b0, 1)]: 1 };

        db.prepare(`
          INSERT INTO matches (
            id, mode, room_code, host_id, host_color_pref, settings_locked,
            white_id, black_id, white_name, black_name,
            time_limit_ms, white_rem_ms, black_rem_ms, turn,
            board_json, reps_json, no_progress, move_number,
            status, white_elo_before, black_elo_before, white_elo_delta, black_elo_delta,
            created_at, started_at, last_clock_at
          ) VALUES (?, 'casual_match', NULL, NULL, 'random', 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, 'active', NULL, NULL, 0, 0, ?, ?, ?)
        `).run(
          matchId, wu.id, bu.id, wu.username, bu.username,
          limitMs, limitMs, limitMs,
          JSON.stringify(b0), JSON.stringify(reps),
          now, now, now
        );

        broadcastMatch(matchId, 'match:started');
        break;
      }
    }
  }

  function joinOpenPublicRoomForUser(user) {
    if (!user) return null;
    if (getUserActiveMatch(user.id)) return null;
    const waitingRooms = db.prepare(
      "SELECT * FROM matches WHERE mode = 'casual' AND status = 'waiting' AND host_id != ? ORDER BY created_at ASC"
    ).all(user.id);

    for (const m of waitingRooms) {
      const host = getUserById.get(m.host_id);
      if (!host) continue;
      const colors = assignColors(host.id, host, user.id, user, m.host_color_pref);
      const now = Date.now();
      const info = db.prepare(`
        UPDATE matches
        SET settings_locked = 1,
            white_id = ?,
            black_id = ?,
            white_name = ?,
            black_name = ?,
            status = 'active',
            started_at = ?,
            last_clock_at = ?
        WHERE id = ? AND status = 'waiting'
      `).run(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id);

      if (info.changes === 1) {
        rankedQueue.delete(user.id);
        casualQueue.delete(user.id);
        roomSeekers.delete(user.id);
        broadcastMatch(m.id, 'match:started');
        return serializeMatch(getMatchByIdStmt.get(m.id), true);
      }
    }
    return null;
  }

  function tryPairRoomSeekers() {
    if (roomSeekers.size === 0) return;
    for (const uid of Array.from(roomSeekers.keys())) {
      const u = getUserById.get(uid);
      if (!u || !isUserOnline(uid)) {
        roomSeekers.delete(uid);
        continue;
      }
      const matched = joinOpenPublicRoomForUser(u);
      if (matched) {
        sendToUser(uid, { type: 'room:search_status', status: 'matched' });
      }
    }
  }

  // Single authoritative server clock ticker (250ms)
  const clockInterval = setInterval(() => {
    const now = Date.now();
    const actives = db.prepare("SELECT * FROM matches WHERE status = 'active'").all();
    for (const m of actives) {
      chargeAndCheckTimeout(m, now);
    }
    tryPairRankedQueue();
    tryPairCasualQueue();
    tryPairRoomSeekers();
  }, 250);

  // ---- Express REST Router ----
  const router = express.Router();
  router.use(express.json({ limit: '64kb' }));

  // Health
  router.get('/health', (_req, res) => {
    res.json({ ok: true, version: Engine.APP_VERSION, time: Date.now() });
  });

  // Register (username + password ONLY; returns Recovery Code ONCE)
  router.post('/auth/register', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter(`reg:${ip}`)) {
      return res.status(429).json({ error: 'Too many attempts. Please wait a moment.' });
    }
    const { username, password, deviceLabel } = req.body || {};
    if (!isValidUsername(username)) {
      return res.status(400).json({ error: 'Username must be 3-20 letters, numbers, or underscores.' });
    }
    if (!isValidPassword(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const cleanName = username.trim();
    const lower = cleanName.toLowerCase();
    if (getUserAuthByLower.get(lower)) {
      return res.status(409).json({ error: 'Unable to create account with that username.' });
    }

    try {
      const pwHash = await hashPassword(password);
      const recoveryCode = generateRecoveryCode();
      const recoveryHash = sha256(normalizeRecoveryCode(recoveryCode));
      const now = Date.now();
      const info = db.prepare(
        'INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, wins, losses, draws, created_at, last_seen) VALUES (?, ?, ?, ?, 0, 1200, 0, 0, 0, ?, ?)'
      ).run(cleanName, lower, pwHash, recoveryHash, now, now);
      const userId = Number(info.lastInsertRowid);
      const token = createSession(userId, deviceLabel || 'web');
      setSessionCookie(req, res, token);
      res.status(201).json({
        token,
        user: publicUser(getUserById.get(userId)),
        recoveryCode // Shown ONCE to user
      });
    } catch {
      res.status(409).json({ error: 'Unable to create account with that username.' });
    }
  });

  // Login (rate-limited, generic error message)
  router.post('/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    const { username, password, deviceLabel } = req.body || {};
    const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!authLimiter(`login:${ip}:${lower}`) || !authLimiter(`login:${ip}`)) {
      return res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
    }
    const user = lower ? getUserAuthByLower.get(lower) : null;
    const valid = user && !user.is_guest && await verifyPassword(password || '', user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    const token = createSession(user.id, deviceLabel || 'web');
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), user.id);
    const active = getUserActiveMatch(user.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: publicUser(getUserById.get(user.id)),
      activeMatch: active ? serializeMatch(active, true) : null
    });
  });

  // Guest session (NO ELO / NO leaderboard)
  router.post('/auth/guest', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter(`guest:${ip}`)) {
      return res.status(429).json({ error: 'Too many requests.' });
    }
    let name = generateGuestUsername();
    for (let i = 0; i < 8; i++) {
      if (!getUserAuthByLower.get(name.toLowerCase())) break;
      name = generateGuestUsername();
    }
    const now = Date.now();
    const randomPwHash = await hashPassword(crypto.randomBytes(24).toString('hex'));
    const info = db.prepare(
      'INSERT INTO users (username, username_lower, password_hash, recovery_hash, is_guest, elo, wins, losses, draws, created_at, last_seen) VALUES (?, ?, ?, NULL, 1, 0, 0, 0, 0, ?, ?)'
    ).run(name, name.toLowerCase(), randomPwHash, now, now);
    const userId = Number(info.lastInsertRowid);
    const token = createSession(userId, (req.body && req.body.deviceLabel) || 'guest');
    setSessionCookie(req, res, token);
    res.status(201).json({
      token,
      user: publicUser(getUserById.get(userId))
    });
  });

  // Logout
  router.post('/auth/logout', requireAuth, (req, res) => {
    db.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?').run(req.tokenHash);
    rankedQueue.delete(req.user.id);
    casualQueue.delete(req.user.id);
    roomSeekers.delete(req.user.id);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  // Me
  router.get('/auth/me', requireAuth, (req, res) => {
    const active = getUserActiveMatch(req.user.id);
    res.json({
      user: publicUser(req.user),
      activeMatch: active ? serializeMatch(active, true) : null,
      inQueue: rankedQueue.has(req.user.id),
      inCasualQueue: casualQueue.has(req.user.id),
      seekingRoom: roomSeekers.has(req.user.id)
    });
  });

  // Change password (invalidates all old sessions!)
  router.post('/auth/change-password', requireAuth, async (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot change passwords.' });
    const { currentPassword, newPassword, deviceLabel } = req.body || {};
    if (!isValidPassword(newPassword)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const full = getUserAuthByLower.get(req.user.username_lower);
    const ok = await verifyPassword(currentPassword || '', full.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials.' });

    const newHash = await hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').run(req.user.id);
    // Notify any old connected sockets for this user
    sendToUser(req.user.id, { type: 'session:revoked', code: 'SESSION_REVOKED' });
    const newToken = createSession(req.user.id, deviceLabel || 'web');
    setSessionCookie(req, res, newToken);
    res.json({ ok: true, token: newToken });
  });

  // Recovery Step 1: verify username + recovery code, issue 5-min confirm token + new recovery code
  router.post('/auth/recover', async (req, res) => {
    const ip = req.ip || 'unknown';
    const { username, recoveryCode, newPassword } = req.body || {};
    const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!recoverLimiter(`rec:${ip}`) || !recoverLimiter(`rec:${lower}`)) {
      return res.status(429).json({ error: 'Too many recovery attempts. Please wait.' });
    }
    if (!isValidPassword(newPassword)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    const user = lower ? getUserAuthByLower.get(lower) : null;
    const providedHash = sha256(normalizeRecoveryCode(recoveryCode || ''));
    if (!user || user.is_guest || !user.recovery_hash || !safeEqualHex(providedHash, user.recovery_hash)) {
      return res.status(401).json({ error: 'Invalid recovery details.' });
    }

    const confirmToken = generateSessionToken();
    const newRecoveryCode = generateRecoveryCode();
    const newPasswordHash = await hashPassword(newPassword);
    const newRecoveryHash = sha256(normalizeRecoveryCode(newRecoveryCode));
    const expiresAt = Date.now() + RECOVERY_CONFIRM_TTL_MS;

    db.prepare(`
      INSERT INTO recovery_pending (user_id, confirm_token_hash, new_password_hash, new_recovery_hash, expires_at)
      VALUES (?, ?, ?, ?, ?)
      ON CONFLICT(user_id) DO UPDATE SET
        confirm_token_hash = excluded.confirm_token_hash,
        new_password_hash = excluded.new_password_hash,
        new_recovery_hash = excluded.new_recovery_hash,
        expires_at = excluded.expires_at
    `).run(user.id, sha256(confirmToken), newPasswordHash, newRecoveryHash, expiresAt);

    res.json({
      confirmToken,
      newRecoveryCode, // Shown ONCE; user must confirm saving it before old code/sessions are invalidated
      expiresAt
    });
  });

  // Recovery Step 2: atomically rotate recovery code & password, revoke all old sessions
  router.post('/auth/recover/confirm', (req, res) => {
    const { username, confirmToken, deviceLabel } = req.body || {};
    const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
    const user = lower ? getUserAuthByLower.get(lower) : null;
    if (!user || !confirmToken) {
      return res.status(401).json({ error: 'Invalid confirmation token.' });
    }
    const pend = db.prepare('SELECT * FROM recovery_pending WHERE user_id = ?').get(user.id);
    if (!pend || pend.expires_at < Date.now() || !safeEqualHex(sha256(confirmToken), pend.confirm_token_hash)) {
      return res.status(401).json({ error: 'Recovery confirmation expired or invalid.' });
    }

    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('UPDATE users SET password_hash = ?, recovery_hash = ? WHERE id = ?')
        .run(pend.new_password_hash, pend.new_recovery_hash, user.id);
      db.prepare('DELETE FROM recovery_pending WHERE user_id = ?').run(user.id);
      db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').run(user.id);
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }

    sendToUser(user.id, { type: 'session:revoked', code: 'SESSION_REVOKED' });
    const token = createSession(user.id, deviceLabel || 'web');
    setSessionCookie(req, res, token);
    res.json({
      ok: true,
      token,
      user: publicUser(getUserById.get(user.id))
    });
  });

  // Leaderboard (Top 100 registered accounts ONLY — zero fake players)
  router.get('/leaderboard', (req, res) => {
    const rawLimit = Number(req.query && req.query.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(100, rawLimit) : 100;
    const rows = db.prepare(
      'SELECT id, username, is_guest, elo, wins, losses, draws FROM users WHERE is_guest = 0 ORDER BY elo DESC, wins DESC, created_at ASC LIMIT ?'
    ).all(limit);
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_guest = 0').get();
    const leaderboard = rows.map((r, i) => ({
      id: r.id,
      rank: i + 1,
      username: r.username,
      elo: r.elo,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      online: isUserOnline(r.id)
    }));

    let myRank = null;
    const tok = extractToken(req);
    if (tok) {
      const s = resolveSession(tok);
      if (s.ok && s.user && !s.user.is_guest) {
        const u = s.user;
        const rk = getGlobalRank(u.id);
        myRank = {
          id: u.id,
          rank: rk,
          username: u.username,
          elo: u.elo,
          wins: u.wins,
          losses: u.losses,
          draws: u.draws,
          online: isUserOnline(u.id),
          inTop100: leaderboard.some(item => item.id === u.id)
        };
      }
    }

    res.json({
      leaderboard,
      totalPlayers: totalRow ? totalRow.cnt : leaderboard.length,
      myRank
    });
  });

  // Player Profile
  router.get('/profile/:username', (req, res) => {
    const lower = String(req.params.username || '').trim().toLowerCase();
    const u = getUserAuthByLower.get(lower);
    if (!u || u.is_guest) return res.status(404).json({ error: 'Player not found.' });
    const recent = db.prepare(`
      SELECT id, mode, white_name, black_name, winner, end_reason, white_id, black_id, white_elo_delta, black_elo_delta, finished_at
      FROM matches
      WHERE status = 'finished' AND (white_id = ? OR black_id = ?)
      ORDER BY finished_at DESC LIMIT 20
    `).all(u.id, u.id);
    res.json({ profile: publicUser(u), recentMatches: recent });
  });

  // History for current user
  router.get('/history', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT id, mode, white_id, black_id, white_name, black_name, winner, end_reason, white_elo_delta, black_elo_delta, move_number, finished_at
      FROM matches
      WHERE status = 'finished' AND (white_id = ? OR black_id = ?)
      ORDER BY finished_at DESC LIMIT 30
    `).all(req.user.id, req.user.id);
    res.json({ matches: rows });
  });

  // ---- Friends API ----
  router.get('/friends', requireAuth, (req, res) => {
    const accepted = db.prepare(`
      SELECT u.id, u.username, u.is_guest, u.elo, u.wins, u.losses, u.draws
      FROM friends f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ? AND f.status = 'accepted'
      ORDER BY u.username_lower ASC
    `).all(req.user.id).map(publicUser);

    const incoming = db.prepare(`
      SELECT u.id, u.username, u.elo, f.created_at
      FROM friends f
      JOIN users u ON u.id = f.user_id
      WHERE f.friend_id = ? AND f.status = 'pending' AND f.requester_id = f.user_id
    `).all(req.user.id);

    const outgoing = db.prepare(`
      SELECT u.id, u.username, u.elo, f.created_at
      FROM friends f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ? AND f.status = 'pending' AND f.requester_id = f.user_id
    `).all(req.user.id);

    res.json({ friends: accepted, incoming, outgoing });
  });

  router.get('/friends/search', requireAuth, (req, res) => {
    const q = String(req.query.q || '').trim().toLowerCase();
    if (q.length < 2) return res.json({ users: [] });
    const rows = db.prepare(`
      SELECT id, username, is_guest, elo, wins, losses, draws
      FROM users
      WHERE is_guest = 0 AND id != ? AND username_lower LIKE ?
      ORDER BY username_lower ASC LIMIT 15
    `).all(req.user.id, `%${q}%`);
    const relStmt = db.prepare(
      'SELECT user_id, friend_id, status FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'
    );
    const users = rows.map(r => {
      const pu = publicUser(r);
      const rel = relStmt.get(req.user.id, r.id, r.id, req.user.id);
      if (!rel) pu.relation = 'none';
      else if (rel.status === 'accepted') pu.relation = 'friends';
      else if (rel.user_id === req.user.id) pu.relation = 'pending_out';
      else pu.relation = 'pending_in';
      return pu;
    });
    res.json({ users });
  });

  router.post('/friends/request', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot use friends.' });
    const lower = String((req.body && req.body.username) || '').trim().toLowerCase();
    const target = getUserAuthByLower.get(lower);
    if (!target || target.is_guest) return res.status(404).json({ error: 'Player not found.' });
    if (target.id === req.user.id) return res.status(400).json({ error: 'Cannot add yourself.' });

    const existing = db.prepare(
      'SELECT * FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'
    ).get(req.user.id, target.id, target.id, req.user.id);
    if (existing) {
      return res.status(409).json({ error: existing.status === 'accepted' ? 'Already friends.' : 'Friend request already exists.' });
    }

    const now = Date.now();
    db.prepare(
      "INSERT INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'pending', ?, ?)"
    ).run(req.user.id, target.id, req.user.id, now);
    sendToUser(target.id, { type: 'friend:request', from: { id: req.user.id, username: req.user.username } });
    res.status(201).json({ ok: true });
  });

  router.post('/friends/respond', requireAuth, (req, res) => {
    const { fromUserId, accept } = req.body || {};
    const uid = Number(fromUserId);
    const reqRow = db.prepare(
      "SELECT * FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'pending'"
    ).get(uid, req.user.id);
    if (!reqRow) return res.status(404).json({ error: 'Request not found.' });

    if (accept) {
      const now = Date.now();
      db.exec('BEGIN IMMEDIATE;');
      try {
        db.prepare("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?").run(uid, req.user.id);
        db.prepare(
          "INSERT OR IGNORE INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'accepted', ?, ?)"
        ).run(req.user.id, uid, uid, now);
        db.exec('COMMIT;');
      } catch (e) {
        db.exec('ROLLBACK;');
        throw e;
      }
      sendToUser(uid, { type: 'friend:accepted', user: publicUser(req.user) });
    } else {
      db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?').run(uid, req.user.id);
    }
    res.json({ ok: true });
  });

  router.post('/friends/remove', requireAuth, (req, res) => {
    const uid = Number((req.body && req.body.friendId) || 0);
    db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)')
      .run(req.user.id, uid, uid, req.user.id);
    res.json({ ok: true });
  });

  // ---- Rooms (Casual & Friend) ----
  router.post('/rooms/create', requireAuth, (req, res) => {
    const { mode = 'casual', timeMinutes = 10, colorPref = 'random' } = req.body || {};
    if (mode !== 'casual' && mode !== 'friend') {
      return res.status(400).json({ error: 'Room mode must be casual or friend.' });
    }
    const mins = Number(timeMinutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 180) {
      return res.status(400).json({ error: 'Time must be an integer between 1 and 180 minutes.' });
    }
    if (!['white', 'black', 'random'].includes(colorPref)) {
      return res.status(400).json({ error: 'Invalid color preference.' });
    }
    const active = getUserActiveMatch(req.user.id);
    if (active) {
      return res.status(409).json({ error: 'Account already has an active online match.', code: 'ACTIVE_MATCH_EXISTS', match: serializeMatch(active, true) });
    }
    rankedQueue.delete(req.user.id);
    casualQueue.delete(req.user.id);
    roomSeekers.delete(req.user.id);

    const matchId = 'm_' + crypto.randomUUID();
    const roomCode = generateRoomCode();
    const limitMs = mins * 60_000;
    const b0 = Engine.initialBoard();
    const reps = { [Engine.posKey(b0, 1)]: 1 };
    const now = Date.now();

    db.prepare(`
      INSERT INTO matches (
        id, mode, room_code, host_id, host_color_pref, settings_locked,
        white_id, black_id, white_name, black_name,
        time_limit_ms, white_rem_ms, black_rem_ms, turn,
        board_json, reps_json, no_progress, move_number,
        status, created_at
      ) VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?, ?, ?, 1, ?, ?, 0, 0, 'waiting', ?)
    `).run(matchId, mode, roomCode, req.user.id, colorPref, limitMs, limitMs, limitMs, JSON.stringify(b0), JSON.stringify(reps), now);

    // If a player is already waiting for a public Casual Room, pair them automatically!
    if (mode === 'casual') {
      tryPairRoomSeekers();
    }

    res.status(201).json({ match: serializeMatch(getMatchByIdStmt.get(matchId), false) });
  });

  // List count of public waiting Casual Rooms
  router.get('/rooms', requireAuth, (req, res) => {
    const row = db.prepare(
      "SELECT COUNT(*) AS cnt FROM matches WHERE mode = 'casual' AND status = 'waiting' AND host_id != ?"
    ).get(req.user.id);
    res.json({ openCasualRooms: row ? row.cnt : 0 });
  });

  // Auto-join ANY open public Casual Room without requiring a room code!
  router.post('/rooms/auto-join', requireAuth, (req, res) => {
    const active = getUserActiveMatch(req.user.id);
    if (active) {
      return res.status(409).json({
        error: 'Account already has an active online match.',
        code: 'ACTIVE_MATCH_EXISTS',
        match: serializeMatch(active, true)
      });
    }
    const matched = joinOpenPublicRoomForUser(req.user);
    if (matched) {
      return res.json({ status: 'matched', match: matched });
    }
    roomSeekers.set(req.user.id, { userId: req.user.id, joinedAt: Date.now() });
    return res.json({ status: 'searching', match: null });
  });

  router.post('/rooms/auto-join/cancel', requireAuth, (req, res) => {
    roomSeekers.delete(req.user.id);
    res.json({ ok: true });
  });

  router.get('/rooms/:code', requireAuth, (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const m = getMatchByCodeStmt.get(code);
    if (!m) return res.status(404).json({ error: 'Room not found.' });
    const host = m.host_id ? getUserById.get(m.host_id) : null;
    res.json({
      room: {
        id: m.id,
        mode: m.mode,
        roomCode: m.room_code,
        hostName: host ? host.username : '',
        timeMinutes: Math.round(m.time_limit_ms / 60_000),
        colorPref: m.host_color_pref,
        settingsLocked: !!m.settings_locked,
        status: m.status
      }
    });
  });

  router.patch('/rooms/:code/settings', requireAuth, (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const m = getMatchByCodeStmt.get(code);
    if (!m) return res.status(404).json({ error: 'Room not found.' });
    if (m.host_id !== req.user.id) return res.status(403).json({ error: 'Only host can change settings.' });
    if (m.settings_locked || m.status !== 'waiting') {
      return res.status(409).json({ error: 'Room settings are locked once opponent has joined.' });
    }
    const mins = Number(req.body?.timeMinutes);
    const colorPref = req.body?.colorPref;
    if (!Number.isInteger(mins) || mins < 1 || mins > 180) {
      return res.status(400).json({ error: 'Invalid time.' });
    }
    if (!['white', 'black', 'random'].includes(colorPref)) {
      return res.status(400).json({ error: 'Invalid color.' });
    }
    const limitMs = mins * 60_000;
    db.prepare('UPDATE matches SET time_limit_ms = ?, white_rem_ms = ?, black_rem_ms = ?, host_color_pref = ? WHERE id = ?')
      .run(limitMs, limitMs, limitMs, colorPref, m.id);
    res.json({ match: serializeMatch(getMatchByIdStmt.get(m.id), false) });
  });

  router.post('/rooms/:code/join', requireAuth, (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const m = getMatchByCodeStmt.get(code);
    if (!m) return res.status(404).json({ error: 'Room not found.' });
    if (m.status !== 'waiting') return res.status(409).json({ error: 'Room is no longer waiting for a player.' });
    if (m.host_id === req.user.id) return res.status(400).json({ error: 'Cannot join your own room.' });

    const active = getUserActiveMatch(req.user.id);
    if (active) {
      return res.status(409).json({ error: 'Account already has an active online match.', code: 'ACTIVE_MATCH_EXISTS' });
    }
    rankedQueue.delete(req.user.id);

    const host = getUserById.get(m.host_id);
    const colors = assignColors(host.id, host, req.user.id, req.user, m.host_color_pref);
    const now = Date.now();
    db.prepare(`
      UPDATE matches
      SET settings_locked = 1,
          white_id = ?,
          black_id = ?,
          white_name = ?,
          black_name = ?,
          status = 'active',
          started_at = ?,
          last_clock_at = ?
      WHERE id = ? AND status = 'waiting'
    `).run(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id);

    db.prepare("UPDATE invites SET status = 'accepted' WHERE match_id = ? AND to_id = ?").run(m.id, req.user.id);
    broadcastMatch(m.id, 'match:started');
    res.json({ match: serializeMatch(getMatchByIdStmt.get(m.id), true) });
  });

  router.post('/rooms/:code/cancel', requireAuth, (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const m = getMatchByCodeStmt.get(code);
    if (!m) return res.status(404).json({ error: 'Room not found.' });
    if (m.host_id !== req.user.id || m.status !== 'waiting') {
      return res.status(403).json({ error: 'Cannot cancel this room.' });
    }
    db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ?").run(m.id);
    res.json({ ok: true });
  });

  // ---- Friend Invites (Play with Friend ONLY — no ELO) ----
  router.get('/invites', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT i.*, u.username AS from_username
      FROM invites i
      JOIN users u ON u.id = i.from_id
      WHERE i.to_id = ? AND i.status = 'pending'
      ORDER BY i.created_at DESC
    `).all(req.user.id);
    res.json({ invites: rows });
  });

  router.post('/invites/send', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot send friend invites.' });
    const { friendId, timeMinutes = 10, colorPref = 'random' } = req.body || {};
    const targetId = Number(friendId);
    const friendRel = db.prepare(
      "SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'accepted'"
    ).get(req.user.id, targetId);
    if (!friendRel) return res.status(403).json({ error: 'Can only invite accepted friends.' });

    const mins = Number(timeMinutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 180) return res.status(400).json({ error: 'Invalid time.' });
    if (!['white', 'black', 'random'].includes(colorPref)) return res.status(400).json({ error: 'Invalid color.' });

    if (getUserActiveMatch(req.user.id)) {
      return res.status(409).json({ error: 'You already have an active match.' });
    }

    const matchId = 'm_' + crypto.randomUUID();
    const roomCode = generateRoomCode();
    const limitMs = mins * 60_000;
    const b0 = Engine.initialBoard();
    const reps = { [Engine.posKey(b0, 1)]: 1 };
    const now = Date.now();
    db.prepare(`
      INSERT INTO matches (
        id, mode, room_code, host_id, host_color_pref, settings_locked,
        time_limit_ms, white_rem_ms, black_rem_ms, turn,
        board_json, reps_json, no_progress, move_number, status, created_at
      ) VALUES (?, 'friend', ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, 0, 0, 'waiting', ?)
    `).run(matchId, roomCode, req.user.id, colorPref, limitMs, limitMs, limitMs, JSON.stringify(b0), JSON.stringify(reps), now);

    const inviteId = 'inv_' + crypto.randomUUID();
    db.prepare(`
      INSERT INTO invites (id, from_id, to_id, match_id, room_code, time_minutes, color_pref, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?)
    `).run(inviteId, req.user.id, targetId, matchId, roomCode, mins, colorPref, now);

    sendToUser(targetId, {
      type: 'invite:received',
      invite: { id: inviteId, fromId: req.user.id, fromUsername: req.user.username, roomCode, timeMinutes: mins, colorPref }
    });
    res.status(201).json({ inviteId, match: serializeMatch(getMatchByIdStmt.get(matchId), false) });
  });

  router.post('/invites/respond', requireAuth, (req, res) => {
    const { inviteId, accept } = req.body || {};
    const inv = db.prepare("SELECT * FROM invites WHERE id = ? AND to_id = ? AND status = 'pending'").get(inviteId, req.user.id);
    if (!inv) return res.status(404).json({ error: 'Invite not found.' });
    if (!accept) {
      db.prepare("UPDATE invites SET status = 'declined' WHERE id = ?").run(inviteId);
      db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").run(inv.match_id);
      sendToUser(inv.from_id, { type: 'invite:declined', inviteId });
      return res.json({ ok: true });
    }
    const m = getMatchByIdStmt.get(inv.match_id);
    if (!m || m.status !== 'waiting') return res.status(409).json({ error: 'Invite expired.' });
    if (getUserActiveMatch(req.user.id)) return res.status(409).json({ error: 'You already have an active match.' });

    const host = getUserById.get(m.host_id);
    const colors = assignColors(host.id, host, req.user.id, req.user, m.host_color_pref);
    const now = Date.now();
    db.prepare("UPDATE invites SET status = 'accepted' WHERE id = ?").run(inviteId);
    db.prepare(`
      UPDATE matches
      SET settings_locked = 1, white_id = ?, black_id = ?, white_name = ?, black_name = ?,
          status = 'active', started_at = ?, last_clock_at = ?
      WHERE id = ?
    `).run(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id);
    broadcastMatch(m.id, 'match:started');
    res.json({ match: serializeMatch(getMatchByIdStmt.get(m.id), true) });
  });

  // ---- Active Match & Match Fetch ----
  router.get('/matches/active', requireAuth, (req, res) => {
    const active = getUserActiveMatch(req.user.id);
    res.json({ match: active ? serializeMatch(active, true) : null });
  });

  router.get('/matches/:id', requireAuth, (req, res) => {
    const m = getMatchByIdStmt.get(req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    if (m.white_id !== req.user.id && m.black_id !== req.user.id && m.host_id !== req.user.id && m.status !== 'finished') {
      return res.status(403).json({ error: 'Access denied.' });
    }
    res.json({ match: serializeMatch(m, true) });
  });

  // ---- WebSocket Server (/ws) ----
  const wss = new WebSocketServer({ server: httpServer, path: '/ws' });

  wss.on('connection', (ws, req) => {
    let authedUser = null;
    let authedTokenHash = null;

    const send = (obj) => {
      if (ws.readyState === 1) {
        try { ws.send(JSON.stringify(obj)); } catch { /* ignore */ }
      }
    };

    const cookieToken = parseCookies(req && req.headers && req.headers.cookie).cr_session || '';

    ws.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return send({ type: 'error', code: 'BAD_JSON', error: 'Malformed message' });
      }

      if (msg.type === 'ping') {
        return send({ type: 'pong', serverNow: Date.now() });
      }

      if (msg.type === 'auth') {
        const s = resolveSession(msg.token || cookieToken);
        if (!s.ok) {
          return send({ type: 'auth:error', code: s.code, error: 'Invalid or revoked session' });
        }
        authedUser = s.user;
        authedTokenHash = s.tokenHash;
        let set = userSockets.get(authedUser.id);
        if (!set) {
          set = new Set();
          userSockets.set(authedUser.id, set);
        }
        const wasOffline = set.size === 0;
        set.add(ws);

        if (wasOffline) {
          broadcastToFriends(authedUser.id, {
            type: 'friend:presence',
            userId: authedUser.id,
            online: true
          });
        }

        const active = getUserActiveMatch(authedUser.id);
        if (active) {
          disconnectedAt.delete(`${active.id}:${authedUser.id}`);
        }
        return send({
          type: 'auth:ok',
          user: publicUser(authedUser),
          activeMatch: active ? serializeMatch(active, true) : null,
          inQueue: rankedQueue.has(authedUser.id),
          inCasualQueue: casualQueue.has(authedUser.id),
          seekingRoom: roomSeekers.has(authedUser.id),
          serverNow: Date.now()
        });
      }

      if (!authedUser) {
        return send({ type: 'error', code: 'UNAUTHENTICATED', error: 'Authenticate first' });
      }

      // Re-check session validity on every sensitive action (distinguish SESSION_REVOKED from INVALID_MOVE!)
      const sess = db.prepare('SELECT revoked, expires_at FROM sessions WHERE token_hash = ?').get(authedTokenHash);
      if (!sess || sess.revoked || sess.expires_at < Date.now()) {
        return send({ type: 'session:revoked', code: 'SESSION_REVOKED', error: 'Session revoked' });
      }

      if (msg.type === 'queue:join') {
        if (authedUser.is_guest) {
          return send({ type: 'queue:error', code: 'GUEST_FORBIDDEN', error: 'Ranked requires a registered account.' });
        }
        const active = getUserActiveMatch(authedUser.id);
        if (active) {
          return send({ type: 'queue:error', code: 'ACTIVE_MATCH_EXISTS', error: 'Already in an active match.', match: serializeMatch(active, true) });
        }
        casualQueue.delete(authedUser.id);
        roomSeekers.delete(authedUser.id);
        if (rankedQueue.has(authedUser.id)) {
          return send({ type: 'queue:status', status: 'queued' });
        }
        const fresh = getUserById.get(authedUser.id);
        rankedQueue.set(authedUser.id, {
          userId: fresh.id,
          elo: fresh.elo,
          username: fresh.username,
          joinedAt: Date.now()
        });
        send({ type: 'queue:status', status: 'queued' });
        tryPairRankedQueue();
        return;
      }

      if (msg.type === 'queue:leave') {
        rankedQueue.delete(authedUser.id);
        return send({ type: 'queue:status', status: 'idle' });
      }

      if (msg.type === 'casual_queue:join') {
        const active = getUserActiveMatch(authedUser.id);
        if (active) {
          return send({ type: 'casual_queue:error', code: 'ACTIVE_MATCH_EXISTS', error: 'Already in an active match.', match: serializeMatch(active, true) });
        }
        rankedQueue.delete(authedUser.id);
        roomSeekers.delete(authedUser.id);
        // Casual Match always uses fixed, identical, fair system default settings
        casualQueue.set(authedUser.id, {
          userId: authedUser.id,
          username: authedUser.username,
          timeMinutes: CASUAL_DEFAULT_TIME_MIN,
          joinedAt: Date.now()
        });
        send({ type: 'casual_queue:status', status: 'queued' });
        tryPairCasualQueue();
        return;
      }

      if (msg.type === 'casual_queue:leave') {
        casualQueue.delete(authedUser.id);
        return send({ type: 'casual_queue:status', status: 'idle' });
      }

      if (msg.type === 'room:seek_cancel') {
        roomSeekers.delete(authedUser.id);
        return send({ type: 'room:search_status', status: 'idle' });
      }

      if (msg.type === 'match:sync') {
        const m = getMatchByIdStmt.get(msg.matchId);
        if (!m || (m.white_id !== authedUser.id && m.black_id !== authedUser.id && m.host_id !== authedUser.id)) {
          return send({ type: 'error', code: 'MATCH_NOT_FOUND', error: 'Match not found' });
        }
        return send({ type: 'match:sync', match: serializeMatch(m, true) });
      }

      if (msg.type === 'match:move') {
        const result = applyAuthoritativeMove(authedUser, msg);
        if (!result.ok) {
          return send({ type: 'move:rejected', code: result.code, error: result.error, match: result.match });
        }
        return send({ type: 'move:accepted', moveNumber: result.lastMove.moveNumber });
      }

      if (msg.type === 'match:resign') {
        const m = getMatchByIdStmt.get(msg.matchId);
        if (!m || m.status !== 'active') return;
        const playerSide = m.white_id === authedUser.id ? 1 : (m.black_id === authedUser.id ? -1 : 0);
        if (!playerSide) return;
        finalizeMatch(m.id, -playerSide, 'resign', Date.now());
      }
    });

    ws.on('close', () => {
      if (!authedUser) return;
      const set = userSockets.get(authedUser.id);
      if (set) {
        set.delete(ws);
        if (set.size === 0) {
          userSockets.delete(authedUser.id);
          rankedQueue.delete(authedUser.id);
          casualQueue.delete(authedUser.id);
          roomSeekers.delete(authedUser.id);
          broadcastToFriends(authedUser.id, {
            type: 'friend:presence',
            userId: authedUser.id,
            online: false
          });
          const active = getUserActiveMatch(authedUser.id);
          if (active && active.status === 'active') {
            disconnectedAt.set(`${active.id}:${authedUser.id}`, Date.now());
            const oppId = active.white_id === authedUser.id ? active.black_id : active.white_id;
            if (oppId) {
              sendToUser(oppId, {
                type: 'match:opponent_disconnected',
                matchId: active.id,
                reconnectWindowMs: RECONNECT_WINDOW_MS
              });
            }
          }
        }
      }
    });
  });

  function close() {
    clearInterval(clockInterval);
    wss.close();
    db.close();
  }

  return { router, wss, db, close };
}
