import crypto from 'node:crypto';
import express from 'express';
import { WebSocketServer } from 'ws';
import Engine from '../shared/engine.js';
import Countries from '../shared/countries.js';
import { openDatabase, backupDatabase } from './db.js';
import {
  SESSION_TTL_MS,
  RECOVERY_CONFIRM_TTL_MS,
  isValidUsername,
  normalizeDisplayName,
  isValidDisplayName,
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
  createRateLimiter
} from './auth.js';
import {
  DEFAULT_RD,
  DEFAULT_VOLATILITY,
  MIN_RATING,
  isValidExperienceLevel,
  ratingForExperience,
  computeGlicko2Match
} from './glicko2.js';

const RECONNECT_WINDOW_MS = 60_000;
const RANKED_TIME_MS = 10 * 60 * 1000; // Fixed 10 minutes per player in Ranked
const CASUAL_DEFAULT_TIME_MIN = 10; // Fixed fair default time (10 min per player) for direct Casual Match matchmaking
const INVITE_TTL_MS = 120_000; // 2 minutes authoritative invite expiration
const COUNTRY_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000; // 30 days server-side country change cooldown
const BACKUP_INTERVAL_MS = 24 * 60 * 60 * 1000; // Daily automatic SQLite backup
const ALLOWED_DEVICE_TYPES = new Set(['phone', 'tablet', 'desktop']);

function normalizeDeviceType(val) {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return ALLOWED_DEVICE_TYPES.has(s) ? s : 'desktop';
}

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
  const searchLimiter = createRateLimiter(60_000, 40);
  const feedbackLimiter = createRateLimiter(60_000, 10);

  // Live WebSocket presence: userId -> Set<WebSocket>
  const userSockets = new Map();
  // Disconnect timestamps: `${matchId}:${userId}` -> timestamp
  const disconnectedAt = new Map();
  // Live device type per user (from latest authenticated WS / session): userId -> 'phone'|'tablet'|'desktop'
  const userDeviceType = new Map();
  // Ranked queue: userId -> { userId, elo, username, joinedAt }
  const rankedQueue = new Map();
  // Separate Casual Match queue (no ELO, open to registered + guests): userId -> { userId, username, timeMinutes, joinedAt }
  const casualQueue = new Map();
  // Players waiting for any public Casual Room to open (auto-join without room code)
  const roomSeekers = new Map();
  // Seen clientEventIds for idempotent move rejection: matchId -> Set<string>
  const seenEvents = new Map();

  // ---- Prepared DB helpers ----
  const getUserById = db.prepare(
    'SELECT id, username, display_name, username_lower, is_guest, elo, rating_rd, rating_vol, experience_level, experience_set_at, needs_placement, show_in_suggestions, show_online_status, allow_friend_requests, wins, losses, draws, country_code, country_changed_at, created_at, last_seen FROM users WHERE id = ?'
  );
  const getUserAuthByLower = db.prepare('SELECT * FROM users WHERE username_lower = ?');
  const getSessionStmt = db.prepare('SELECT * FROM sessions WHERE token_hash = ?');
  const getMatchByIdStmt = db.prepare('SELECT * FROM matches WHERE id = ?');
  const getMatchByCodeStmt = db.prepare('SELECT * FROM matches WHERE room_code = ?');
  const getMovesStmt = db.prepare('SELECT move_number, turn, move_json, board_before_json, board_after_json, notation, created_at FROM match_moves WHERE match_id = ? ORDER BY move_number ASC');

  function getGlobalRank(userId) {
    const u = getUserById.get(userId);
    if (!u || u.is_guest || u.needs_placement) return null;
    const row = db.prepare(
      'SELECT COUNT(*) + 1 AS rank FROM users WHERE is_guest = 0 AND needs_placement = 0 AND (elo > ? OR (elo = ? AND wins > ?) OR (elo = ? AND wins = ? AND created_at < ?))'
    ).get(u.elo, u.elo, u.wins, u.elo, u.wins, u.created_at);
    return row ? row.rank : 1;
  }

  function isVisibleOnline(u, viewerId = null) {
    if (!u) return false;
    if (viewerId && u.id === viewerId) return isUserOnline(u.id);
    if (u.show_online_status === 0) return false;
    return isUserOnline(u.id);
  }

  function displayNameOf(u) {
    if (!u) return '';
    const dn = typeof u.display_name === 'string' ? u.display_name.trim() : '';
    return dn || u.username || '';
  }

  function publicUser(u, viewerId = null) {
    if (!u) return null;
    const isSelf = !!(viewerId && u.id === viewerId);
    let selfCooldown = {};
    if (isSelf) {
      const now = Date.now();
      const changedAt = (typeof u.country_changed_at === 'number' && Number.isFinite(u.country_changed_at)) ? u.country_changed_at : null;
      const nextAt = changedAt ? (changedAt + COUNTRY_CHANGE_COOLDOWN_MS) : null;
      const remainingMs = (nextAt && nextAt > now) ? (nextAt - now) : 0;
      selfCooldown = {
        showOnlineStatus: u.show_online_status !== 0,
        allowFriendRequests: u.allow_friend_requests !== 0,
        createdAt: u.created_at || null,
        countryChangedAt: changedAt,
        nextCountryChangeAt: nextAt,
        countryChangeRemainingMs: remainingMs,
        canChangeCountry: remainingMs === 0,
        serverNow: now
      };
    }
    return {
      id: u.id,
      username: u.username,
      displayName: displayNameOf(u),
      isGuest: !!u.is_guest,
      elo: u.is_guest ? null : u.elo,
      needsPlacement: !!u.needs_placement && !u.is_guest,
      showInSuggestions: true,
      ...selfCooldown,
      wins: u.wins,
      losses: u.losses,
      draws: u.draws,
      country: Countries.normalizeCode(u.country_code),
      rank: (u.is_guest || u.needs_placement) ? null : getGlobalRank(u.id),
      online: isVisibleOnline(u, viewerId)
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

  function createSession(userId, deviceLabel = 'web', deviceType = 'desktop') {
    const token = generateSessionToken();
    const now = Date.now();
    const dt = normalizeDeviceType(deviceType);
    db.prepare(
      'INSERT INTO sessions (token_hash, user_id, device_label, device_type, created_at, expires_at, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)'
    ).run(sha256(token), userId, String(deviceLabel).slice(0, 60), dt, now, now + SESSION_TTL_MS);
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
    const secure = isSecureReq(req);
    const parts = [
      `cr_session=${encodeURIComponent(token)}`,
      'HttpOnly',
      secure ? 'SameSite=None' : 'SameSite=Lax',
      'Path=/',
      `Max-Age=${maxAgeSec}`
    ];
    if (secure) {
      parts.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function clearSessionCookie(req, res) {
    const secure = isSecureReq(req);
    const parts = [
      'cr_session=',
      'HttpOnly',
      secure ? 'SameSite=None' : 'SameSite=Lax',
      'Path=/',
      'Max-Age=0'
    ];
    if (secure) {
      parts.push('Secure', 'Partitioned');
    }
    res.setHeader('Set-Cookie', parts.join('; '));
  }

  function extractTokenWithSource(req) {
    const h = req.headers.authorization || '';
    if (h.startsWith('Bearer ')) return { token: h.slice(7).trim(), source: 'bearer' };
    const cookies = parseCookies(req.headers.cookie);
    return { token: cookies.cr_session || '', source: 'cookie' };
  }

  function extractToken(req) {
    return extractTokenWithSource(req).token;
  }

  function verifyCookieCsrf(req) {
    if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
    if (req.headers['x-requested-with'] === 'CheckersRoyale') return true;
    const origin = req.headers.origin;
    if (!origin) return true;
    try {
      const originHost = new URL(origin).host.toLowerCase();
      const expectedHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim().toLowerCase();
      return !!expectedHost && originHost === expectedHost;
    } catch {
      return false;
    }
  }

  function requireAuth(req, res, next) {
    const { token, source } = extractTokenWithSource(req);
    if (source === 'cookie' && token && !verifyCookieCsrf(req)) {
      return res.status(403).json({ error: 'Cross-origin request denied.', code: 'CSRF_DENIED' });
    }
    const s = resolveSession(token);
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

  function getLatestDeviceType(userId) {
    if (!userId) return 'desktop';
    const row = db.prepare(
      'SELECT device_type FROM sessions WHERE user_id = ? AND revoked = 0 ORDER BY created_at DESC LIMIT 1'
    ).get(userId);
    return normalizeDeviceType(row && row.device_type);
  }

  function serializeMatch(m, includeMoves = false) {
    if (!m) return null;
    const clocks = getLiveClocks(m);
    const wu = m.white_id ? getUserById.get(m.white_id) : null;
    const bu = m.black_id ? getUserById.get(m.black_id) : null;
    const whiteDisplayName = wu ? displayNameOf(wu) : m.white_name;
    const blackDisplayName = bu ? displayNameOf(bu) : m.black_name;
    const whiteUsername = wu && !wu.is_guest ? wu.username : null;
    const blackUsername = bu && !bu.is_guest ? bu.username : null;
    const whiteCountry = wu ? Countries.normalizeCode(wu.country_code) : null;
    const blackCountry = bu ? Countries.normalizeCode(bu.country_code) : null;
    const whiteDeviceType = m.white_id ? (userDeviceType.get(m.white_id) || getLatestDeviceType(m.white_id)) : null;
    const blackDeviceType = m.black_id ? (userDeviceType.get(m.black_id) || getLatestDeviceType(m.black_id)) : null;
    const whiteConnected = m.white_id ? isUserOnline(m.white_id) && !disconnectedAt.has(`${m.id}:${m.white_id}`) : false;
    const blackConnected = m.black_id ? isUserOnline(m.black_id) && !disconnectedAt.has(`${m.id}:${m.black_id}`) : false;
    const out = {
      id: m.id,
      mode: m.mode,
      roomCode: m.room_code,
      hostId: m.host_id,
      hostColorPref: m.host_color_pref,
      settingsLocked: !!m.settings_locked,
      whiteId: m.white_id,
      blackId: m.black_id,
      whiteName: whiteDisplayName,
      blackName: blackDisplayName,
      whiteDisplayName,
      blackDisplayName,
      whiteUsername,
      blackUsername,
      whiteCountry,
      blackCountry,
      whiteDeviceType,
      blackDeviceType,
      whiteConnected,
      blackConnected,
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
      whiteEloAfter: m.white_elo_after,
      blackEloAfter: m.black_elo_after,
      whiteEloDelta: m.white_elo_delta,
      blackEloDelta: m.black_elo_delta,
      ratingApplied: !!m.rating_applied,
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
   * Authoritatively finalize a match and apply Glicko-2 rating updates ONCE,
   * strictly inside an atomic DB transaction, if and only if Ranked Match.
   */
  function finalizeMatch(matchId, winner, endReason, now = Date.now()) {
    let finalized = false;
    db.exec('BEGIN IMMEDIATE;');
    try {
      const m = getMatchByIdStmt.get(matchId);
      if (!m || m.status === 'finished' || m.status === 'cancelled') {
        db.exec('COMMIT;');
        return null;
      }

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

      let whiteBefore = m.white_elo_before;
      let blackBefore = m.black_elo_before;
      let whiteAfter = null;
      let blackAfter = null;
      let whiteDelta = 0;
      let blackDelta = 0;
      let ratingApplied = 0;

      if (m.mode === 'ranked' && m.white_id && m.black_id && !m.rating_applied) {
        const wu = getUserById.get(m.white_id);
        const bu = getUserById.get(m.black_id);
        if (wu && bu && !wu.is_guest && !bu.is_guest) {
          const gRes = computeGlicko2Match(
            {
              rating: Math.max(MIN_RATING, wu.elo),
              rd: Number.isFinite(wu.rating_rd) ? wu.rating_rd : DEFAULT_RD,
              volatility: Number.isFinite(wu.rating_vol) ? wu.rating_vol : DEFAULT_VOLATILITY
            },
            {
              rating: Math.max(MIN_RATING, bu.elo),
              rd: Number.isFinite(bu.rating_rd) ? bu.rating_rd : DEFAULT_RD,
              volatility: Number.isFinite(bu.rating_vol) ? bu.rating_vol : DEFAULT_VOLATILITY
            },
            winner
          );

          whiteBefore = gRes.white.ratingBefore;
          blackBefore = gRes.black.ratingBefore;
          whiteAfter = gRes.white.ratingAfter;
          blackAfter = gRes.black.ratingAfter;
          whiteDelta = gRes.white.delta;
          blackDelta = gRes.black.delta;
          ratingApplied = 1;

          db.prepare(
            'UPDATE users SET elo = ?, rating_rd = ?, rating_vol = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ?'
          ).run(
            whiteAfter,
            gRes.white.rdAfter,
            gRes.white.volatilityAfter,
            winner === 1 ? 1 : 0,
            winner === -1 ? 1 : 0,
            winner === 0 ? 1 : 0,
            wu.id
          );
          db.prepare(
            'UPDATE users SET elo = ?, rating_rd = ?, rating_vol = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ?'
          ).run(
            blackAfter,
            gRes.black.rdAfter,
            gRes.black.volatilityAfter,
            winner === -1 ? 1 : 0,
            winner === 1 ? 1 : 0,
            winner === 0 ? 1 : 0,
            bu.id
          );

          const wResultStr = winner === 1 ? 'win' : (winner === -1 ? 'loss' : 'draw');
          const bResultStr = winner === -1 ? 'win' : (winner === 1 ? 'loss' : 'draw');
          const insHist = db.prepare(`
            INSERT OR IGNORE INTO rating_history (
              match_id, user_id, elo_before, elo_after, elo_delta,
              rd_before, rd_after, vol_before, vol_after,
              opponent_id, opponent_elo_before, result, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);
          insHist.run(
            matchId, wu.id, whiteBefore, whiteAfter, whiteDelta,
            gRes.white.rdBefore, gRes.white.rdAfter, gRes.white.volatilityBefore, gRes.white.volatilityAfter,
            bu.id, blackBefore, wResultStr, now
          );
          insHist.run(
            matchId, bu.id, blackBefore, blackAfter, blackDelta,
            gRes.black.rdBefore, gRes.black.rdAfter, gRes.black.volatilityBefore, gRes.black.volatilityAfter,
            wu.id, whiteBefore, bResultStr, now
          );
        }
      }

      const upd = db.prepare(`
        UPDATE matches
        SET status = 'finished',
            winner = ?,
            end_reason = ?,
            white_rem_ms = ?,
            black_rem_ms = ?,
            white_elo_before = ?,
            black_elo_before = ?,
            white_elo_after = ?,
            black_elo_after = ?,
            white_elo_delta = ?,
            black_elo_delta = ?,
            rating_applied = ?,
            finished_at = ?,
            last_clock_at = ?
        WHERE id = ? AND status IN ('waiting', 'active')
      `).run(
        winner, endReason,
        Math.round(whiteRem), Math.round(blackRem),
        whiteBefore, blackBefore,
        whiteAfter, blackAfter,
        whiteDelta, blackDelta,
        ratingApplied,
        now, now, matchId
      );

      finalized = upd.changes === 1;
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }

    if (!finalized) return null;
    for (const key of Array.from(disconnectedAt.keys())) {
      if (key.startsWith(`${matchId}:`)) disconnectedAt.delete(key);
    }
    broadcastMatch(matchId, 'match:finished');
    seenEvents.delete(matchId);
    return getMatchByIdStmt.get(matchId);
  }

  function expireStaleInvites(now = Date.now()) {
    const stale = db.prepare(
      "SELECT id, from_id, to_id, match_id FROM invites WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?"
    ).all(now);
    if (!stale.length) return;
    for (const inv of stale) {
      db.prepare("UPDATE invites SET status = 'expired' WHERE id = ? AND status = 'pending'").run(inv.id);
      db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").run(inv.match_id);
      sendToUser(inv.from_id, { type: 'invite:expired', inviteId: inv.id, toId: inv.to_id });
      sendToUser(inv.to_id, { type: 'invite:expired', inviteId: inv.id, fromId: inv.from_id });
    }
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

    db.exec('BEGIN IMMEDIATE;');
    try {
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

      const updRes = db.prepare(`
        UPDATE matches
        SET board_json = ?,
            reps_json = ?,
            no_progress = ?,
            turn = ?,
            move_number = ?,
            white_rem_ms = ?,
            black_rem_ms = ?,
            last_clock_at = ?
        WHERE id = ? AND status = 'active' AND move_number = ?
      `).run(
        JSON.stringify(boardAfter),
        JSON.stringify(reps),
        nextNoProgress,
        nextTurn,
        newMoveNumber,
        Math.round(whiteRem),
        Math.round(blackRem),
        now,
        matchId,
        m.move_number
      );
      if (updRes.changes !== 1) {
        db.exec('ROLLBACK;');
        return { ok: false, code: 'STALE_MOVE_NUMBER', error: 'Move number mismatch', match: serializeMatch(getMatchByIdStmt.get(matchId), true) };
      }
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }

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

  function checkDisconnectForfeits(now = Date.now()) {
    if (disconnectedAt.size === 0) return;
    for (const [key, since] of Array.from(disconnectedAt.entries())) {
      if (now - since < RECONNECT_WINDOW_MS) continue;
      const sep = key.lastIndexOf(':');
      if (sep <= 0) {
        disconnectedAt.delete(key);
        continue;
      }
      const matchId = key.slice(0, sep);
      const uid = Number(key.slice(sep + 1));
      const m = getMatchByIdStmt.get(matchId);
      if (!m || m.status !== 'active') {
        disconnectedAt.delete(key);
        continue;
      }
      const side = m.white_id === uid ? 1 : (m.black_id === uid ? -1 : 0);
      if (!side) {
        disconnectedAt.delete(key);
        continue;
      }
      disconnectedAt.delete(key);
      finalizeMatch(matchId, -side, 'disconnect', now);
    }
  }

  // Startup & daily automated atomic SQLite backups (no-op for :memory:)
  if (opts.dbPath !== ':memory:' && !opts.disableBackup) {
    try { backupDatabase(db, opts.dbPath); } catch (e) { console.error('[Backup]', e); }
  }
  const backupInterval = (opts.dbPath !== ':memory:' && !opts.disableBackup)
    ? setInterval(() => {
      try { backupDatabase(db, opts.dbPath); } catch (e) { console.error('[Backup]', e); }
    }, BACKUP_INTERVAL_MS)
    : null;
  if (backupInterval && typeof backupInterval.unref === 'function') backupInterval.unref();

  // Single authoritative server clock ticker (250ms)
  const clockInterval = setInterval(() => {
    const now = Date.now();
    const actives = db.prepare("SELECT * FROM matches WHERE status = 'active'").all();
    for (const m of actives) {
      chargeAndCheckTimeout(m, now);
    }
    checkDisconnectForfeits(now);
    tryPairRankedQueue();
    tryPairCasualQueue();
    tryPairRoomSeekers();
    expireStaleInvites(now);
  }, 250);

  // ---- Express REST Router ----
  const router = express.Router();
  router.use(express.json({ limit: '64kb' }));

  // Health
  router.get('/health', (_req, res) => {
    res.json({ ok: true, version: Engine.APP_VERSION, registrationFlow: 'placement-then-country', time: Date.now() });
  });

  // Register (username + password ONLY; returns Recovery Code ONCE)
  router.post('/auth/register', async (req, res) => {
    const ip = req.ip || 'unknown';
    if (!authLimiter(`reg:${ip}`)) {
      return res.status(429).json({ error: 'Too many attempts. Please wait a moment.' });
    }
    const { username, password, deviceLabel, deviceType, country } = req.body || {};
    if (!isValidUsername(username)) {
      return res.status(400).json({ error: 'Username must be 3-20 letters, numbers, or underscores.' });
    }
    if (!isValidPassword(password)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    let countryCode = null;
    if (country !== undefined && country !== null && String(country).trim() !== '') {
      countryCode = Countries.normalizeCode(country);
      if (!countryCode) {
        return res.status(400).json({ error: 'Invalid country code.', code: 'INVALID_COUNTRY' });
      }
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
        'INSERT INTO users (username, display_name, username_lower, password_hash, recovery_hash, is_guest, elo, rating_rd, rating_vol, needs_placement, show_in_suggestions, country_code, country_changed_at, wins, losses, draws, created_at, last_seen) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1, 1, ?, NULL, 0, 0, 0, ?, ?)'
      ).run(cleanName, cleanName, lower, pwHash, recoveryHash, MIN_RATING, DEFAULT_RD, DEFAULT_VOLATILITY, countryCode, now, now);
      const userId = Number(info.lastInsertRowid);
      const token = createSession(userId, deviceLabel || 'web', deviceType);
      setSessionCookie(req, res, token);
      res.status(201).json({
        token,
        user: publicUser(getUserById.get(userId), userId),
        recoveryCode, // Shown ONCE to user
        needsPlacement: true
      });
    } catch {
      res.status(409).json({ error: 'Unable to create account with that username.' });
    }
  });

  // One-time Onboarding Experience Placement (sets internal initial rating strictly server-side)
  router.post('/auth/placement', requireAuth, (req, res) => {
    if (req.user.is_guest) {
      return res.status(403).json({ error: 'Guests do not have competitive ratings.' });
    }
    const { experienceLevel } = req.body || {};
    if (!isValidExperienceLevel(experienceLevel)) {
      return res.status(400).json({ error: 'Invalid experience selection.', code: 'INVALID_EXPERIENCE' });
    }
    const initialRating = ratingForExperience(experienceLevel);
    const now = Date.now();
    const upd = db.prepare(`
      UPDATE users
      SET elo = ?,
          rating_rd = ?,
          rating_vol = ?,
          experience_level = ?,
          experience_set_at = ?,
          needs_placement = 0
      WHERE id = ? AND is_guest = 0 AND needs_placement = 1 AND experience_level IS NULL
    `).run(initialRating, DEFAULT_RD, DEFAULT_VOLATILITY, experienceLevel, now, req.user.id);

    if (upd.changes !== 1) {
      return res.status(409).json({ error: 'Experience level has already been set for this account.', code: 'PLACEMENT_ALREADY_SET' });
    }
    res.json({ ok: true, user: publicUser(getUserById.get(req.user.id), req.user.id) });
  });

  // Privacy settings (suggestions, online visibility, friend requests) — enforced server-side
  router.patch('/auth/privacy', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot change privacy settings.' });
    const body = req.body || {};
    const updates = [];
    const params = [];
    let onlineStatusChanged = false;
    let newOnlineSetting = null;

    if (typeof body.showOnlineStatus === 'boolean') {
      updates.push('show_online_status = ?');
      params.push(body.showOnlineStatus ? 1 : 0);
      onlineStatusChanged = true;
      newOnlineSetting = body.showOnlineStatus;
    }
    if (typeof body.allowFriendRequests === 'boolean') {
      updates.push('allow_friend_requests = ?');
      params.push(body.allowFriendRequests ? 1 : 0);
    }
    if (!updates.length) return res.status(400).json({ error: 'Invalid privacy setting.' });

    params.push(req.user.id);
    db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).run(...params);
    if (onlineStatusChanged) {
      broadcastToFriends(req.user.id, {
        type: 'friend:presence',
        userId: req.user.id,
        online: newOnlineSetting ? isUserOnline(req.user.id) : false
      });
    }
    res.json({ ok: true, user: publicUser(getUserById.get(req.user.id), req.user.id) });
  });

  // Real active sessions list for current registered user (never exposes tokens, hashes, or IP)
  router.get('/auth/sessions', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests do not have saved sessions.' });
    const now = Date.now();
    const rows = db.prepare(
      'SELECT token_hash, device_label, device_type, created_at, expires_at FROM sessions WHERE user_id = ? AND revoked = 0 AND expires_at > ? ORDER BY created_at DESC'
    ).all(req.user.id, now);
    const sessions = rows.map(r => ({
      id: sha256('sess-view:' + r.token_hash).slice(0, 12),
      deviceLabel: r.device_label || 'web',
      deviceType: normalizeDeviceType(r.device_type),
      createdAt: r.created_at,
      expiresAt: r.expires_at,
      isCurrent: r.token_hash === req.tokenHash
    }));
    res.json({ sessions });
  });

  // Revoke all other active sessions belonging to current user (keeps current session intact)
  router.post('/auth/sessions/revoke-others', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests do not have saved sessions.' });
    const info = db.prepare(
      'UPDATE sessions SET revoked = 1 WHERE user_id = ? AND token_hash != ? AND revoked = 0'
    ).run(req.user.id, req.tokenHash);
    const set = userSockets.get(req.user.id);
    if (set) {
      for (const sock of Array.from(set)) {
        if (sock.crTokenHash && sock.crTokenHash !== req.tokenHash) {
          try { sock.send(JSON.stringify({ type: 'session:revoked', code: 'SESSION_REVOKED' })); } catch { /* ignore */ }
          try { sock.close(); } catch { /* ignore */ }
        }
      }
    }
    res.json({ ok: true, revokedCount: info.changes });
  });

  // Login (rate-limited, generic error message)
  router.post('/auth/login', async (req, res) => {
    const ip = req.ip || 'unknown';
    const { username, password, deviceLabel, deviceType } = req.body || {};
    const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
    if (!authLimiter(`login:${ip}:${lower}`) || !authLimiter(`login:${ip}`)) {
      return res.status(429).json({ error: 'Too many login attempts. Please try again later.' });
    }
    const user = lower ? getUserAuthByLower.get(lower) : null;
    const valid = user && !user.is_guest && await verifyPassword(password || '', user.password_hash);
    if (!valid) {
      return res.status(401).json({ error: 'Invalid credentials.' });
    }
    const token = createSession(user.id, deviceLabel || 'web', deviceType);
    db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').run(Date.now(), user.id);
    const active = getUserActiveMatch(user.id);
    setSessionCookie(req, res, token);
    res.json({
      token,
      user: publicUser(getUserById.get(user.id), user.id),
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
      'INSERT INTO users (username, display_name, username_lower, password_hash, recovery_hash, is_guest, elo, wins, losses, draws, created_at, last_seen) VALUES (?, ?, ?, ?, NULL, 1, 0, 0, 0, 0, ?, ?)'
    ).run(name, name, name.toLowerCase(), randomPwHash, now, now);
    const userId = Number(info.lastInsertRowid);
    const token = createSession(userId, (req.body && req.body.deviceLabel) || 'guest', req.body && req.body.deviceType);
    setSessionCookie(req, res, token);
    res.status(201).json({
      token,
      user: publicUser(getUserById.get(userId), userId)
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
      user: publicUser(req.user, req.user.id),
      activeMatch: active ? serializeMatch(active, true) : null,
      inQueue: rankedQueue.has(req.user.id),
      inCasualQueue: casualQueue.has(req.user.id),
      seekingRoom: roomSeekers.has(req.user.id)
    });
  });

  // Change password (invalidates all old sessions!)
  router.post('/auth/change-password', requireAuth, async (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot change passwords.' });
    const { currentPassword, newPassword, confirmPassword, deviceLabel, deviceType } = req.body || {};
    if (!isValidPassword(newPassword)) {
      return res.status(400).json({ error: 'Password must be at least 8 characters.' });
    }
    if (confirmPassword !== undefined && confirmPassword !== newPassword) {
      return res.status(400).json({ error: 'New passwords do not match.' });
    }
    const full = getUserAuthByLower.get(req.user.username_lower);
    const ok = await verifyPassword(currentPassword || '', full.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials.' });

    const newHash = await hashPassword(newPassword);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(newHash, req.user.id);
    db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').run(req.user.id);
    // Notify any old connected sockets for this user
    sendToUser(req.user.id, { type: 'session:revoked', code: 'SESSION_REVOKED' });
    const newToken = createSession(req.user.id, deviceLabel || 'web', deviceType);
    setSessionCookie(req, res, newToken);
    res.json({ ok: true, token: newToken });
  });

  // Securely regenerate Recovery Code (requires current password; rotates recovery_hash atomically and returns new code ONCE)
  router.post('/auth/recovery/regenerate', requireAuth, async (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests do not have recovery codes.' });
    const ip = req.ip || 'unknown';
    if (!authLimiter(`regrec:${ip}:${req.user.id}`)) {
      return res.status(429).json({ error: 'Too many requests. Please try again later.' });
    }
    const { currentPassword } = req.body || {};
    const full = getUserAuthByLower.get(req.user.username_lower);
    const ok = await verifyPassword(currentPassword || '', full.password_hash);
    if (!ok) return res.status(401).json({ error: 'Invalid credentials.' });
    const newCode = generateRecoveryCode();
    const newHash = sha256(normalizeRecoveryCode(newCode));
    db.prepare('UPDATE users SET recovery_hash = ? WHERE id = ? AND is_guest = 0').run(newHash, req.user.id);
    db.prepare('DELETE FROM recovery_pending WHERE user_id = ?').run(req.user.id);
    res.json({ ok: true, recoveryCode: newCode });
  });

  // Real persisted Translation Feedback endpoint (validated, rate-limited, safe parameterized SQL)
  const ALLOWED_FEEDBACK_LANGS = new Set(['en', 'ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']);
  router.post('/feedback/translation', (req, res) => {
    const ip = req.ip || 'unknown';
    if (!feedbackLimiter(`tf:${ip}`)) {
      return res.status(429).json({ error: 'Too many feedback submissions. Please wait a moment.' });
    }
    const body = req.body || {};
    const rawLang = typeof body.lang === 'string' ? body.lang.trim() : '';
    if (!ALLOWED_FEEDBACK_LANGS.has(rawLang)) {
      return res.status(400).json({ error: 'Invalid language.' });
    }
    const lang = rawLang;
    const targetText = typeof body.targetText === 'string' ? body.targetText.replace(/\s+/g, ' ').trim() : '';
    const description = typeof body.description === 'string' ? body.description.replace(/\s+/g, ' ').trim() : '';
    if (!targetText || targetText.length > 300 || /[\x00-\x1F\x7F]/.test(targetText)) {
      return res.status(400).json({ error: 'Please enter the text that has a translation issue (1-300 characters).' });
    }
    if (description.length < 3 || description.length > 1000 || /[\x00-\x1F\x7F]/.test(description)) {
      return res.status(400).json({ error: 'Please describe the translation issue (3-1000 characters).' });
    }
    const tok = extractToken(req);
    const sess = tok ? resolveSession(tok) : { ok: false };
    const uid = sess.ok && sess.user && !sess.user.is_guest ? sess.user.id : null;
    const info = db.prepare(
      'INSERT INTO translation_feedback (user_id, lang, target_text, description, created_at) VALUES (?, ?, ?, ?, ?)'
    ).run(uid, lang, targetText, description, Date.now());
    res.status(201).json({ ok: true, id: Number(info.lastInsertRowid) });
  });

  // Change Display Name ONLY (never modifies immutable @username, username_lower, password, sessions, friends, rating, or matches)
  router.patch('/auth/display-name', requireAuth, (req, res) => {
    if (req.user.is_guest) {
      return res.status(403).json({ error: 'Guests cannot change display name.' });
    }
    const raw = req.body && req.body.displayName;
    if (!isValidDisplayName(raw)) {
      return res.status(400).json({ error: 'Display name must be 1-30 characters without HTML or control characters.' });
    }
    const clean = normalizeDisplayName(raw);
    db.prepare('UPDATE users SET display_name = ? WHERE id = ? AND is_guest = 0').run(clean, req.user.id);
    broadcastToFriends(req.user.id, { type: 'friends:updated' });
    res.json({ ok: true, user: publicUser(getUserById.get(req.user.id), req.user.id) });
  });

  // Manual Country update (mandatory non-empty; server-enforced atomic 30-day cooldown)
  router.patch('/auth/country', requireAuth, (req, res) => {
    if (req.user.is_guest) {
      return res.status(403).json({ error: 'Guests cannot set a country.' });
    }
    const raw = req.body && req.body.country;
    if (raw === undefined || raw === null || String(raw).trim() === '') {
      return res.status(400).json({ error: 'Country cannot be empty.', code: 'COUNTRY_REQUIRED' });
    }
    const code = Countries.normalizeCode(raw);
    if (!code) {
      return res.status(400).json({ error: 'Invalid country code.', code: 'INVALID_COUNTRY' });
    }
    try {
      const now = Date.now();
      const cutoff = now - COUNTRY_CHANGE_COOLDOWN_MS;
      const upd = db.prepare(`
        UPDATE users
        SET country_code = ?,
            country_changed_at = CASE WHEN country_code IS NULL THEN NULL ELSE ? END
        WHERE id = ? AND is_guest = 0
          AND (country_code IS NULL OR country_changed_at IS NULL OR country_changed_at <= ?)
          AND (country_code IS NULL OR country_code != ?)
      `).run(code, now, req.user.id, cutoff, code);

      if (upd.changes !== 1) {
        const cur = getUserById.get(req.user.id);
        if (!cur) return res.status(404).json({ error: 'Account not found.' });
        if (Countries.normalizeCode(cur.country_code) === code) {
          return res.status(400).json({ error: 'This is already your current country.', code: 'COUNTRY_UNCHANGED' });
        }
        const changedAt = (typeof cur.country_changed_at === 'number' && Number.isFinite(cur.country_changed_at)) ? cur.country_changed_at : null;
        if (changedAt && changedAt + COUNTRY_CHANGE_COOLDOWN_MS > now) {
          const nextAt = changedAt + COUNTRY_CHANGE_COOLDOWN_MS;
          return res.status(429).json({
            error: 'Country can only be changed once every 30 days.',
            code: 'COUNTRY_COOLDOWN',
            countryChangedAt: changedAt,
            nextCountryChangeAt: nextAt,
            remainingMs: Math.max(0, nextAt - now),
            serverNow: now
          });
        }
        return res.status(500).json({ error: 'Failed to update country.', code: 'COUNTRY_UPDATE_FAILED' });
      }
      broadcastToFriends(req.user.id, { type: 'friends:updated' });
      res.json({ ok: true, user: publicUser(getUserById.get(req.user.id), req.user.id) });
    } catch {
      res.status(500).json({ error: 'Failed to update country.', code: 'COUNTRY_UPDATE_FAILED' });
    }
  });

  // Permanent self-service Account Deletion (strictly authenticated, atomic, anonymizes match integrity)
  router.delete('/auth/account', requireAuth, (req, res) => {
    if (req.user.is_guest) {
      return res.status(403).json({ error: 'Guests do not have a registered account to delete.' });
    }
    const uid = req.user.id; // Always derived strictly from verified session token (never client body/query)

    // Snapshot friend IDs before deleting relationships so we can refresh their screens
    const friendRows = db.prepare(
      'SELECT DISTINCT CASE WHEN user_id = ? THEN friend_id ELSE user_id END AS fid FROM friends WHERE user_id = ? OR friend_id = ?'
    ).all(uid, uid, uid);
    const friendIds = friendRows.map(r => r.fid).filter(id => id && id !== uid);

    // If user currently has an active online match, cleanly finalize it as opponent win before deleting user
    // finalizeMatch() already broadcasts the serialized match:finished event to participants.
    const activeMatch = getUserActiveMatch(uid);
    if (activeMatch && activeMatch.status === 'active') {
      const winnerSide = activeMatch.white_id === uid ? -1 : 1;
      finalizeMatch(activeMatch.id, winnerSide, 'resign');
    }

    let deletedChanges = 0;
    db.exec('BEGIN IMMEDIATE;');
    try {
      // Cancel waiting rooms hosted by this user & clear pending invites linked to them
      db.prepare("UPDATE matches SET status = 'cancelled' WHERE host_id = ? AND status = 'waiting'").run(uid);
      db.prepare('DELETE FROM invites WHERE from_id = ? OR to_id = ?').run(uid, uid);

      // Preserve completed match records for opponents while removing deleted user's identity
      db.prepare("UPDATE matches SET white_id = NULL, white_name = 'Deleted User' WHERE white_id = ?").run(uid);
      db.prepare("UPDATE matches SET black_id = NULL, black_name = 'Deleted User' WHERE black_id = ?").run(uid);
      db.prepare('UPDATE matches SET host_id = NULL WHERE host_id = ?').run(uid);

      // Delete personal, rating, social, recovery, and session data
      db.prepare('DELETE FROM rating_history WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM friends WHERE user_id = ? OR friend_id = ?').run(uid, uid);
      db.prepare('DELETE FROM blocks WHERE user_id = ? OR blocked_id = ?').run(uid, uid);
      db.prepare('DELETE FROM recovery_pending WHERE user_id = ?').run(uid);
      db.prepare('UPDATE translation_feedback SET user_id = NULL WHERE user_id = ?').run(uid);
      db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);

      const delUser = db.prepare('DELETE FROM users WHERE id = ? AND is_guest = 0').run(uid);
      deletedChanges = delUser.changes;
      db.exec('COMMIT;');
    } catch (err) {
      db.exec('ROLLBACK;');
      throw err;
    }

    if (deletedChanges !== 1) {
      return res.status(404).json({ error: 'Account not found.' });
    }

    // Clear in-memory queues, seekers & active sockets
    rankedQueue.delete(uid);
    casualQueue.delete(uid);
    roomSeekers.delete(uid);
    const sockets = userSockets.get(uid);
    if (sockets) {
      for (const ws of sockets) {
        try { ws.send(JSON.stringify({ type: 'session:revoked', code: 'ACCOUNT_DELETED' })); } catch (_e) {}
        try { ws.close(); } catch (_e) {}
      }
      userSockets.delete(uid);
    }

    // Refresh friends' UIs
    for (const fid of friendIds) {
      sendToUser(fid, { type: 'friends:updated' });
    }

    clearSessionCookie(req, res);
    res.json({ ok: true, message: 'Your account has been permanently deleted.' });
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
    const { username, confirmToken, deviceLabel, deviceType } = req.body || {};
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
    const token = createSession(user.id, deviceLabel || 'web', deviceType);
    setSessionCookie(req, res, token);
    res.json({
      ok: true,
      token,
      user: publicUser(getUserById.get(user.id), user.id)
    });
  });

  // Leaderboard (Top 100 registered placed accounts ONLY — zero fake players)
  router.get('/leaderboard', (req, res) => {
    const rawLimit = Number(req.query && req.query.limit);
    const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(100, rawLimit) : 100;
    const rows = db.prepare(
      'SELECT id, username, display_name, is_guest, elo, wins, losses, draws, country_code, show_online_status FROM users WHERE is_guest = 0 AND needs_placement = 0 ORDER BY elo DESC, wins DESC, created_at ASC LIMIT ?'
    ).all(limit);
    const totalRow = db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_guest = 0 AND needs_placement = 0').get();

    let viewerId = null;
    let viewerUser = null;
    const tok = extractToken(req);
    if (tok) {
      const s = resolveSession(tok);
      if (s.ok && s.user) {
        viewerId = s.user.id;
        viewerUser = s.user;
      }
    }

    const leaderboard = rows.map((r, i) => ({
      id: r.id,
      rank: i + 1,
      username: r.username,
      displayName: displayNameOf(r),
      country: Countries.normalizeCode(r.country_code),
      elo: r.elo,
      wins: r.wins,
      losses: r.losses,
      draws: r.draws,
      online: isVisibleOnline(r, viewerId)
    }));

    let myRank = null;
    if (viewerUser && !viewerUser.is_guest && !viewerUser.needs_placement) {
      const u = viewerUser;
      const rk = getGlobalRank(u.id);
      myRank = {
        id: u.id,
        rank: rk,
        username: u.username,
        displayName: displayNameOf(u),
        country: Countries.normalizeCode(u.country_code),
        elo: u.elo,
        wins: u.wins,
        losses: u.losses,
        draws: u.draws,
        online: isVisibleOnline(u, viewerId),
        inTop100: leaderboard.some(item => item.id === u.id)
      };
    }

    res.json({
      leaderboard,
      totalPlayers: totalRow ? totalRow.cnt : leaderboard.length,
      myRank
    });
  });

  // Rating History for current user (immutable Glicko-2 audit log)
  router.get('/rating-history', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT match_id, elo_before, elo_after, elo_delta, rd_before, rd_after, vol_before, vol_after, opponent_id, opponent_elo_before, result, created_at
      FROM rating_history
      WHERE user_id = ?
      ORDER BY created_at DESC LIMIT 50
    `).all(req.user.id);
    res.json({ history: rows });
  });

  // Player Profile
  router.get('/profile/:username', (req, res) => {
    const lower = String(req.params.username || '').trim().toLowerCase();
    const u = getUserAuthByLower.get(lower);
    if (!u || u.is_guest) return res.status(404).json({ error: 'Player not found.' });
    const recent = db.prepare(`
      SELECT m.id, m.mode, m.white_name, m.black_name, m.winner, m.end_reason, m.white_id, m.black_id,
             m.white_elo_before, m.white_elo_after, m.black_elo_before, m.black_elo_after,
             m.white_elo_delta, m.black_elo_delta, m.finished_at,
             COALESCE(NULLIF(TRIM(wu.display_name), ''), wu.username, m.white_name) AS white_display_name,
             CASE WHEN wu.id IS NOT NULL AND wu.is_guest = 0 THEN wu.username ELSE NULL END AS white_username,
             wu.country_code AS white_country,
             COALESCE(NULLIF(TRIM(bu.display_name), ''), bu.username, m.black_name) AS black_display_name,
             CASE WHEN bu.id IS NOT NULL AND bu.is_guest = 0 THEN bu.username ELSE NULL END AS black_username,
             bu.country_code AS black_country
      FROM matches m
      LEFT JOIN users wu ON wu.id = m.white_id
      LEFT JOIN users bu ON bu.id = m.black_id
      WHERE m.status = 'finished' AND (m.white_id = ? OR m.black_id = ?)
      ORDER BY m.finished_at DESC LIMIT 20
    `).all(u.id, u.id);
    const tok = extractToken(req);
    const viewer = tok ? resolveSession(tok) : { ok: false };
    const viewerId = viewer.ok && viewer.user ? viewer.user.id : null;
    const pub = publicUser(u, viewerId);
    const wins = Number(pub.wins) || 0;
    const losses = Number(pub.losses) || 0;
    const draws = Number(pub.draws) || 0;
    const totalMatches = wins + losses + draws;
    const winRate = totalMatches > 0 ? Math.round((wins / totalMatches) * 100) : 0;
    const isSelf = !!(viewerId && viewerId === u.id);
    let isFriend = false;
    let pendingInvite = null;
    if (viewerId && !isSelf) {
      const fRow = db.prepare(`SELECT status FROM friends WHERE user_id = ? AND friend_id = ?`).get(viewerId, u.id);
      isFriend = !!(fRow && fRow.status === 'accepted');
      if (isFriend) {
        expireStaleInvites();
        const outInv = db.prepare(`SELECT id, expires_at FROM invites WHERE from_id = ? AND to_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`).get(viewerId, u.id);
        if (outInv) {
          pendingInvite = { id: outInv.id, direction: 'out', expiresAt: outInv.expires_at };
        } else {
          const inInv = db.prepare(`SELECT id, expires_at FROM invites WHERE from_id = ? AND to_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1`).get(u.id, viewerId);
          if (inInv) pendingInvite = { id: inInv.id, direction: 'in', expiresAt: inInv.expires_at };
        }
      }
    }
    res.json({
      profile: { ...pub, totalMatches, winRate, isSelf, isFriend, pendingInvite },
      recentMatches: recent
    });
  });

  // History for current user
  router.get('/history', requireAuth, (req, res) => {
    const rows = db.prepare(`
      SELECT m.id, m.mode, m.white_id, m.black_id, m.white_name, m.black_name, m.winner, m.end_reason,
             m.white_elo_before, m.white_elo_after, m.black_elo_before, m.black_elo_after,
             m.white_elo_delta, m.black_elo_delta, m.move_number, m.finished_at,
             COALESCE(NULLIF(TRIM(wu.display_name), ''), wu.username, m.white_name) AS white_display_name,
             CASE WHEN wu.id IS NOT NULL AND wu.is_guest = 0 THEN wu.username ELSE NULL END AS white_username,
             wu.country_code AS white_country,
             COALESCE(NULLIF(TRIM(bu.display_name), ''), bu.username, m.black_name) AS black_display_name,
             CASE WHEN bu.id IS NOT NULL AND bu.is_guest = 0 THEN bu.username ELSE NULL END AS black_username,
             bu.country_code AS black_country
      FROM matches m
      LEFT JOIN users wu ON wu.id = m.white_id
      LEFT JOIN users bu ON bu.id = m.black_id
      WHERE m.status = 'finished' AND (m.white_id = ? OR m.black_id = ?)
      ORDER BY m.finished_at DESC LIMIT 30
    `).all(req.user.id, req.user.id);
    res.json({ matches: rows });
  });

  // ---- Friends API ----
  router.get('/friends', requireAuth, (req, res) => {
    expireStaleInvites();
    const accepted = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.is_guest, u.elo, u.needs_placement, u.show_in_suggestions, u.show_online_status, u.allow_friend_requests, u.country_code, u.wins, u.losses, u.draws
      FROM friends f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ? AND f.status = 'accepted'
      ORDER BY u.username_lower ASC
    `).all(req.user.id).map(u => publicUser(u, req.user.id));

    const incoming = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.elo, u.country_code, f.created_at
      FROM friends f
      JOIN users u ON u.id = f.user_id
      WHERE f.friend_id = ? AND f.status = 'pending' AND f.requester_id = f.user_id
    `).all(req.user.id).map(u => ({ ...u, displayName: displayNameOf(u), country: Countries.normalizeCode(u.country_code) }));

    const outgoing = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.elo, u.country_code, f.created_at
      FROM friends f
      JOIN users u ON u.id = f.friend_id
      WHERE f.user_id = ? AND f.status = 'pending' AND f.requester_id = f.user_id
    `).all(req.user.id).map(u => ({ ...u, displayName: displayNameOf(u), country: Countries.normalizeCode(u.country_code) }));

    const outgoingInvites = db.prepare(`
      SELECT id, to_id, match_id, room_code, time_minutes, color_pref, status, expires_at, created_at
      FROM invites
      WHERE from_id = ? AND status = 'pending'
      ORDER BY created_at DESC
    `).all(req.user.id);

    const incomingInvites = db.prepare(`
      SELECT i.id, i.from_id, u.username AS from_username, u.country_code AS from_country,
             COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS from_display_name,
             i.match_id, i.room_code, i.time_minutes, i.color_pref, i.status, i.expires_at, i.created_at
      FROM invites i
      JOIN users u ON u.id = i.from_id
      WHERE i.to_id = ? AND i.status = 'pending'
      ORDER BY i.created_at DESC
    `).all(req.user.id);

    res.json({ friends: accepted, incoming, outgoing, outgoingInvites, incomingInvites });
  });

  // Friends-of-Friends suggestions ONLY (zero random users, zero duplicates, strict privacy/block/relation checks)
  router.get('/friends/suggestions', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.json({ suggestions: [] });
    const rows = db.prepare(`
      SELECT
        c.id,
        c.username,
        c.display_name,
        c.is_guest,
        c.elo,
        c.needs_placement,
        c.show_in_suggestions,
        c.country_code,
        c.wins,
        c.losses,
        c.draws,
        COUNT(DISTINCT b.id) AS mutual_count,
        MIN(COALESCE(NULLIF(TRIM(b.display_name), ''), b.username)) AS mutual_friend_name
      FROM friends f1
      JOIN users b ON b.id = f1.friend_id AND b.is_guest = 0
      JOIN friends f2 ON f2.user_id = b.id AND f2.status = 'accepted'
      JOIN users c ON c.id = f2.friend_id
      WHERE f1.user_id = ?
        AND f1.status = 'accepted'
        AND c.id != ?
        AND c.is_guest = 0
        AND NOT EXISTS (
          SELECT 1 FROM friends rel
          WHERE (rel.user_id = ? AND rel.friend_id = c.id)
             OR (rel.user_id = c.id AND rel.friend_id = ?)
        )
        AND NOT EXISTS (
          SELECT 1 FROM blocks bl
          WHERE (bl.user_id = ? AND bl.blocked_id = c.id)
             OR (bl.user_id = c.id AND bl.blocked_id = ?)
        )
      GROUP BY c.id
      ORDER BY mutual_count DESC, c.username_lower ASC
      LIMIT 25
    `).all(req.user.id, req.user.id, req.user.id, req.user.id, req.user.id, req.user.id);

    const suggestions = rows.map(r => {
      const pu = publicUser(r);
      pu.mutualCount = Number(r.mutual_count) || 1;
      pu.mutualFriendName = r.mutual_friend_name || '';
      return pu;
    });
    res.json({ suggestions });
  });

  router.get('/friends/search', requireAuth, (req, res) => {
    if (!searchLimiter(`srch:${req.user.id}`)) {
      return res.status(429).json({ error: 'Too many search requests. Please wait a moment.' });
    }
    const rawQ = String(req.query.q || '').trim().replace(/^@+/, '').toLowerCase();
    if (rawQ.length < 2) return res.json({ users: [] });
    const rows = db.prepare(`
      SELECT u.id, u.username, u.display_name, u.is_guest, u.elo, u.needs_placement, u.show_in_suggestions, u.country_code, u.wins, u.losses, u.draws
      FROM users u
      WHERE u.is_guest = 0
        AND u.id != ?
        AND u.username_lower LIKE ?
        AND NOT EXISTS (
          SELECT 1 FROM blocks bl
          WHERE (bl.user_id = ? AND bl.blocked_id = u.id)
             OR (bl.user_id = u.id AND bl.blocked_id = ?)
        )
      ORDER BY u.username_lower ASC LIMIT 15
    `).all(req.user.id, `%${rawQ}%`, req.user.id, req.user.id);
    const relStmt = db.prepare(
      'SELECT user_id, friend_id, status, requester_id FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'
    );
    const users = rows.map(r => {
      const pu = publicUser(r);
      const rel = relStmt.get(req.user.id, r.id, r.id, req.user.id);
      if (!rel) pu.relation = 'none';
      else if (rel.status === 'accepted') pu.relation = 'friends';
      else if (rel.requester_id === req.user.id || rel.user_id === req.user.id) pu.relation = 'pending_out';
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

    const blocked = db.prepare(
      'SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)'
    ).get(req.user.id, target.id, target.id, req.user.id);
    if (blocked) return res.status(403).json({ error: 'Cannot send friend request to this user.' });

    let outcome = 'pending';
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE;');
    try {
      const existing = db.prepare(
        'SELECT * FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)'
      ).get(req.user.id, target.id, target.id, req.user.id);

      if (existing) {
        if (existing.status === 'accepted') {
          db.exec('COMMIT;');
          return res.status(409).json({ error: 'Already friends.' });
        }
        // Opposite pending request exists -> unify atomically into mutual friendship!
        if (existing.user_id === target.id && existing.friend_id === req.user.id) {
          db.prepare("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?")
            .run(target.id, req.user.id);
          db.prepare(
            "INSERT OR IGNORE INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'accepted', ?, ?)"
          ).run(req.user.id, target.id, target.id, now);
          outcome = 'accepted';
        } else {
          db.exec('COMMIT;');
          return res.status(409).json({ error: 'Friend request already exists.' });
        }
      } else {
        // Respect target's Allow Friend Requests privacy setting server-side
        if (target.allow_friend_requests === 0) {
          db.exec('COMMIT;');
          return res.status(403).json({ error: 'This player is not accepting friend requests.', code: 'FRIEND_REQUESTS_DISABLED' });
        }
        db.prepare(
          "INSERT INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'pending', ?, ?)"
        ).run(req.user.id, target.id, req.user.id, now);
      }
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }

    if (outcome === 'accepted') {
      sendToUser(target.id, { type: 'friend:accepted', user: publicUser(req.user) });
      sendToUser(target.id, { type: 'friends:updated' });
      sendToUser(req.user.id, { type: 'friends:updated' });
      return res.status(200).json({ ok: true, status: 'accepted', mutualAccepted: true });
    }

    sendToUser(target.id, {
      type: 'friend:request',
      from: { id: req.user.id, username: req.user.username, displayName: displayNameOf(req.user) }
    });
    sendToUser(target.id, { type: 'friends:updated' });
    sendToUser(req.user.id, { type: 'friends:updated' });
    res.status(201).json({ ok: true, status: 'pending' });
  });

  router.post('/friends/respond', requireAuth, (req, res) => {
    const { fromUserId, accept } = req.body || {};
    const uid = Number(fromUserId);
    let found = false;

    db.exec('BEGIN IMMEDIATE;');
    try {
      const reqRow = db.prepare(
        "SELECT * FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'pending'"
      ).get(uid, req.user.id);
      if (reqRow) {
        found = true;
        if (accept) {
          const now = Date.now();
          db.prepare("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?").run(uid, req.user.id);
          db.prepare(
            "INSERT OR IGNORE INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'accepted', ?, ?)"
          ).run(req.user.id, uid, uid, now);
        } else {
          db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?').run(uid, req.user.id);
        }
      }
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }

    if (!found) return res.status(404).json({ error: 'Request not found.' });

    if (accept) {
      sendToUser(uid, { type: 'friend:accepted', user: publicUser(req.user) });
    } else {
      sendToUser(uid, { type: 'friend:declined', userId: req.user.id });
    }
    sendToUser(uid, { type: 'friends:updated' });
    sendToUser(req.user.id, { type: 'friends:updated' });
    res.json({ ok: true, accepted: !!accept });
  });

  router.post('/friends/remove', requireAuth, (req, res) => {
    const uid = Number((req.body && req.body.friendId) || 0);
    db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)')
      .run(req.user.id, uid, uid, req.user.id);
    sendToUser(uid, { type: 'friends:updated' });
    sendToUser(req.user.id, { type: 'friends:updated' });
    res.json({ ok: true });
  });

  router.post('/friends/block', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot block users.' });
    const uid = Number((req.body && req.body.userId) || 0);
    if (!uid || uid === req.user.id) return res.status(400).json({ error: 'Invalid user.' });
    const now = Date.now();
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)').run(req.user.id, uid, now);
      db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)')
        .run(req.user.id, uid, uid, req.user.id);
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }
    sendToUser(uid, { type: 'friends:updated' });
    sendToUser(req.user.id, { type: 'friends:updated' });
    res.json({ ok: true });
  });

  router.post('/friends/unblock', requireAuth, (req, res) => {
    const uid = Number((req.body && req.body.userId) || 0);
    db.prepare('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?').run(req.user.id, uid);
    sendToUser(req.user.id, { type: 'friends:updated' });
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

  router.post('/rooms/:code/regenerate-code', requireAuth, (req, res) => {
    const code = String(req.params.code || '').trim().toUpperCase();
    const m = getMatchByCodeStmt.get(code);
    if (!m) return res.status(404).json({ error: 'Room not found.' });
    if (m.host_id !== req.user.id || m.status !== 'waiting') {
      return res.status(403).json({ error: 'Only host can regenerate the code for a waiting room.' });
    }
    let nextCode = generateRoomCode();
    for (let i = 0; i < 12; i++) {
      if (nextCode !== code && !getMatchByCodeStmt.get(nextCode)) break;
      nextCode = generateRoomCode();
    }
    db.exec('BEGIN IMMEDIATE;');
    try {
      db.prepare("UPDATE matches SET room_code = ? WHERE id = ? AND status = 'waiting'").run(nextCode, m.id);
      db.prepare("UPDATE invites SET room_code = ? WHERE match_id = ? AND status = 'pending'").run(nextCode, m.id);
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }
    res.json({ roomCode: nextCode, match: serializeMatch(getMatchByIdStmt.get(m.id), false) });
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

  // ---- Friend Invites (Play with Friends ONLY — no ELO) ----
  router.get('/invites', requireAuth, (req, res) => {
    expireStaleInvites();
    const incoming = db.prepare(`
      SELECT i.*, u.username AS from_username,
             COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS from_display_name
      FROM invites i
      JOIN users u ON u.id = i.from_id
      WHERE i.to_id = ? AND i.status = 'pending'
      ORDER BY i.created_at DESC
    `).all(req.user.id);
    const outgoing = db.prepare(`
      SELECT i.*, u.username AS to_username,
             COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS to_display_name
      FROM invites i
      JOIN users u ON u.id = i.to_id
      WHERE i.from_id = ? AND i.status = 'pending'
      ORDER BY i.created_at DESC
    `).all(req.user.id);
    res.json({ invites: incoming, incoming, outgoing });
  });

  router.post('/invites/send', requireAuth, (req, res) => {
    if (req.user.is_guest) return res.status(403).json({ error: 'Guests cannot send friend invites.' });
    expireStaleInvites();
    const { friendId, timeMinutes = 10, colorPref = 'random' } = req.body || {};
    const targetId = Number(friendId);
    const friendRel = db.prepare(
      "SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'accepted'"
    ).get(req.user.id, targetId);
    if (!friendRel) return res.status(403).json({ error: 'Can only invite accepted friends.' });

    if (!isUserOnline(targetId)) {
      return res.status(409).json({ error: 'Friend is currently offline.', code: 'FRIEND_OFFLINE' });
    }

    const mins = Number(timeMinutes);
    if (!Number.isInteger(mins) || mins < 1 || mins > 180) return res.status(400).json({ error: 'Invalid time.' });
    if (!['white', 'black', 'random'].includes(colorPref)) return res.status(400).json({ error: 'Invalid color.' });

    const existingInv = db.prepare(
      "SELECT id FROM invites WHERE from_id = ? AND to_id = ? AND status = 'pending'"
    ).get(req.user.id, targetId);
    if (existingInv) {
      return res.status(409).json({ error: 'An invitation is already pending for this friend.', code: 'INVITE_PENDING' });
    }

    if (getUserActiveMatch(req.user.id)) {
      return res.status(409).json({ error: 'You already have an active match.' });
    }

    const matchId = 'm_' + crypto.randomUUID();
    const roomCode = generateRoomCode();
    const limitMs = mins * 60_000;
    const b0 = Engine.initialBoard();
    const reps = { [Engine.posKey(b0, 1)]: 1 };
    const now = Date.now();
    const expiresAt = now + INVITE_TTL_MS;

    db.prepare(`
      INSERT INTO matches (
        id, mode, room_code, host_id, host_color_pref, settings_locked,
        time_limit_ms, white_rem_ms, black_rem_ms, turn,
        board_json, reps_json, no_progress, move_number, status, created_at
      ) VALUES (?, 'friend', ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, 0, 0, 'waiting', ?)
    `).run(matchId, roomCode, req.user.id, colorPref, limitMs, limitMs, limitMs, JSON.stringify(b0), JSON.stringify(reps), now);

    const inviteId = 'inv_' + crypto.randomUUID();
    db.prepare(`
      INSERT INTO invites (id, from_id, to_id, match_id, room_code, time_minutes, color_pref, status, expires_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
    `).run(inviteId, req.user.id, targetId, matchId, roomCode, mins, colorPref, expiresAt, now);

    sendToUser(targetId, {
      type: 'invite:received',
      invite: {
        id: inviteId,
        fromId: req.user.id,
        fromUsername: req.user.username,
        fromDisplayName: displayNameOf(req.user),
        roomCode,
        timeMinutes: mins,
        colorPref,
        expiresAt
      }
    });
    res.status(201).json({ inviteId, toId: targetId, expiresAt, status: 'pending', match: serializeMatch(getMatchByIdStmt.get(matchId), false) });
  });

  router.post('/invites/cancel', requireAuth, (req, res) => {
    const { inviteId } = req.body || {};
    const inv = db.prepare("SELECT * FROM invites WHERE id = ? AND from_id = ? AND status = 'pending'").get(inviteId, req.user.id);
    if (!inv) return res.status(404).json({ error: 'Invite not found.' });
    db.prepare("UPDATE invites SET status = 'expired' WHERE id = ?").run(inviteId);
    db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").run(inv.match_id);
    sendToUser(inv.to_id, { type: 'invite:expired', inviteId, fromId: req.user.id });
    res.json({ ok: true });
  });

  router.post('/invites/respond', requireAuth, (req, res) => {
    expireStaleInvites();
    const { inviteId, accept } = req.body || {};
    const inv = db.prepare("SELECT * FROM invites WHERE id = ? AND to_id = ? AND status = 'pending'").get(inviteId, req.user.id);
    if (!inv) return res.status(404).json({ error: 'Invite not found or expired.' });

    if (!accept) {
      db.prepare("UPDATE invites SET status = 'declined' WHERE id = ?").run(inviteId);
      db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").run(inv.match_id);
      sendToUser(inv.from_id, {
        type: 'invite:declined',
        inviteId,
        byUsername: req.user.username,
        byDisplayName: displayNameOf(req.user),
        toId: req.user.id
      });
      return res.json({ ok: true });
    }

    const now = Date.now();
    if (inv.expires_at && inv.expires_at <= now) {
      db.prepare("UPDATE invites SET status = 'expired' WHERE id = ?").run(inviteId);
      db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").run(inv.match_id);
      return res.status(409).json({ error: 'Invite expired.' });
    }

    let matchOut = null;
    let errResp = null;
    db.exec('BEGIN IMMEDIATE;');
    try {
      const m = getMatchByIdStmt.get(inv.match_id);
      if (!m || m.status !== 'waiting') {
        errResp = { status: 409, error: 'Invite expired.' };
      } else if (getUserActiveMatch(req.user.id)) {
        errResp = { status: 409, error: 'You already have an active match.' };
      } else {
        const host = getUserById.get(m.host_id);
        const colors = assignColors(host.id, host, req.user.id, req.user, m.host_color_pref);
        db.prepare("UPDATE invites SET status = 'accepted' WHERE id = ?").run(inviteId);
        db.prepare(`
          UPDATE matches
          SET settings_locked = 1, white_id = ?, black_id = ?, white_name = ?, black_name = ?,
              status = 'active', started_at = ?, last_clock_at = ?
          WHERE id = ? AND status = 'waiting'
        `).run(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id);
        matchOut = serializeMatch(getMatchByIdStmt.get(m.id), true);
      }
      db.exec('COMMIT;');
    } catch (e) {
      db.exec('ROLLBACK;');
      throw e;
    }

    if (errResp) return res.status(errResp.status).json({ error: errResp.error });
    broadcastMatch(matchOut.id, 'match:started');
    res.json({ match: matchOut });
  });

  // ---- Active Match & Match Fetch ----
  router.get('/matches/active', requireAuth, (req, res) => {
    const active = getUserActiveMatch(req.user.id);
    res.json({ match: active ? serializeMatch(active, true) : null });
  });

  router.get('/matches/:id', requireAuth, (req, res) => {
    const m = getMatchByIdStmt.get(req.params.id);
    if (!m) return res.status(404).json({ error: 'Match not found.' });
    if (m.white_id !== req.user.id && m.black_id !== req.user.id && m.host_id !== req.user.id) {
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
        return send({
          type: 'pong',
          clientTs: typeof msg.clientTs === 'number' ? msg.clientTs : null,
          serverNow: Date.now()
        });
      }

      if (msg.type === 'auth') {
        const s = resolveSession(msg.token || cookieToken);
        if (!s.ok) {
          return send({ type: 'auth:error', code: s.code, error: 'Invalid or revoked session' });
        }
        authedUser = s.user;
        authedTokenHash = s.tokenHash;
        ws.crTokenHash = authedTokenHash;
        const devType = normalizeDeviceType(msg.deviceType || getLatestDeviceType(authedUser.id));
        ws.crDeviceType = devType;
        userDeviceType.set(authedUser.id, devType);
        let set = userSockets.get(authedUser.id);
        if (!set) {
          set = new Set();
          userSockets.set(authedUser.id, set);
        }
        const wasOffline = set.size === 0;
        set.add(ws);

        if (wasOffline && authedUser.show_online_status !== 0) {
          broadcastToFriends(authedUser.id, {
            type: 'friend:presence',
            userId: authedUser.id,
            online: true
          });
        }

        const active = getUserActiveMatch(authedUser.id);
        if (active) {
          const hadDisconnect = disconnectedAt.delete(`${active.id}:${authedUser.id}`);
          if (hadDisconnect && active.status === 'active') {
            const oppId = active.white_id === authedUser.id ? active.black_id : active.white_id;
            if (oppId) {
              sendToUser(oppId, {
                type: 'match:opponent_reconnected',
                matchId: active.id,
                userId: authedUser.id,
                deviceType: devType
              });
            }
          }
        }
        return send({
          type: 'auth:ok',
          user: publicUser(authedUser, authedUser.id),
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
        const fresh = getUserById.get(authedUser.id);
        if (!fresh || fresh.needs_placement) {
          return send({ type: 'queue:error', code: 'PLACEMENT_REQUIRED', error: 'Complete experience selection first.' });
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
          userDeviceType.delete(authedUser.id);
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
    if (backupInterval) clearInterval(backupInterval);
    wss.close();
    db.close();
  }

  return { router, wss, db, close };
}
