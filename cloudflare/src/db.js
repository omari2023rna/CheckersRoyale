/**
 * Checkers Royale 2.0 — Cloudflare D1 Query Helpers
 * All queries strictly use parameterized bindings (?1, ?2, ...) via D1 prepared statements.
 * Optimized for D1 Free Tier:
 *   - Uses indexed seeks for leaderboard, friends, invites, sessions, and active matches.
 *   - Throttles last_seen updates to once every 5 minutes to protect the 100k writes/day quota.
 */

import { sha256, generateSessionToken, SESSION_TTL_MS } from './auth.js';

export const ALLOWED_DEVICE_TYPES = new Set(['phone', 'tablet', 'desktop']);
export const ALLOWED_LANGS = new Set(['en', 'ar', 'es', 'fr', 'de', 'pt', 'ru', 'zh', 'ja', 'ko']);
const LAST_SEEN_THROTTLE_MS = 5 * 60_000;

export function normalizeDeviceType(val) {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return ALLOWED_DEVICE_TYPES.has(s) ? s : 'desktop';
}

export function normalizeLang(val) {
  const s = typeof val === 'string' ? val.trim().toLowerCase() : '';
  return ALLOWED_LANGS.has(s) ? s : 'en';
}

export function displayNameOf(u) {
  if (!u) return '';
  const dn = typeof u.display_name === 'string' ? u.display_name.trim() : '';
  return dn || u.username || '';
}

export function safeJsonParse(str, fallback) {
  try {
    return JSON.parse(str);
  } catch {
    return fallback;
  }
}

export const USER_PUBLIC_COLS =
  'id, username, display_name, username_lower, is_guest, elo, rating_rd, rating_vol, ' +
  'experience_level, experience_set_at, needs_placement, show_in_suggestions, show_online_status, ' +
  'allow_friend_requests, wins, losses, draws, country_code, country_changed_at, preferred_lang, created_at, last_seen';

export async function getUserById(db, id) {
  if (!id) return null;
  return await db.prepare(`SELECT ${USER_PUBLIC_COLS} FROM users WHERE id = ?`).bind(id).first();
}

export async function getUserAuthByLower(db, lower) {
  if (!lower) return null;
  return await db.prepare('SELECT * FROM users WHERE username_lower = ?').bind(lower).first();
}

export async function getMatchById(db, matchId) {
  if (!matchId) return null;
  return await db.prepare('SELECT * FROM matches WHERE id = ?').bind(matchId).first();
}

export async function getMatchByCode(db, code) {
  if (!code) return null;
  return await db.prepare('SELECT * FROM matches WHERE room_code = ?').bind(code).first();
}

export async function getMatchMoves(db, matchId) {
  const res = await db
    .prepare('SELECT move_number, turn, move_json, board_before_json, board_after_json, notation, created_at FROM match_moves WHERE match_id = ? ORDER BY move_number ASC')
    .bind(matchId)
    .all();
  return (res.results || []).map(r => ({
    moveNumber: r.move_number,
    turn: r.turn,
    move: safeJsonParse(r.move_json, null),
    boardBefore: safeJsonParse(r.board_before_json, null),
    boardAfter: safeJsonParse(r.board_after_json, null),
    notation: r.notation,
    createdAt: r.created_at
  }));
}

export async function getUserActiveMatch(db, userId) {
  return await db
    .prepare(
      "SELECT * FROM matches WHERE status IN ('waiting', 'active') AND (white_id = ? OR black_id = ? OR host_id = ?) ORDER BY created_at DESC LIMIT 1"
    )
    .bind(userId, userId, userId)
    .first();
}

export async function getGlobalRank(db, user) {
  if (!user || user.is_guest || user.needs_placement) return null;
  const row = await db
    .prepare(
      'SELECT COUNT(*) + 1 AS rank FROM users WHERE is_guest = 0 AND needs_placement = 0 AND (elo > ? OR (elo = ? AND wins > ?) OR (elo = ? AND wins = ? AND created_at < ?))'
    )
    .bind(user.elo, user.elo, user.wins, user.elo, user.wins, user.created_at)
    .first();
  return row ? Number(row.rank) : 1;
}

export async function createSession(db, userId, deviceLabel = 'web', deviceType = 'desktop') {
  const token = generateSessionToken();
  const tokenHash = await sha256(token);
  const now = Date.now();
  const dt = normalizeDeviceType(deviceType);
  await db
    .prepare(
      'INSERT INTO sessions (token_hash, user_id, device_label, device_type, created_at, expires_at, revoked) VALUES (?, ?, ?, ?, ?, ?, 0)'
    )
    .bind(tokenHash, userId, String(deviceLabel || 'web').slice(0, 60), dt, now, now + SESSION_TTL_MS)
    .run();
  return { token, tokenHash };
}

export async function resolveSession(db, token, touchLastSeen = true) {
  if (typeof token !== 'string' || token.length < 16) {
    return { ok: false, code: 'MISSING_SESSION' };
  }
  const tokenHash = await sha256(token);
  const row = await db.prepare('SELECT * FROM sessions WHERE token_hash = ?').bind(tokenHash).first();
  if (!row) return { ok: false, code: 'SESSION_INVALID' };
  if (row.revoked) return { ok: false, code: 'SESSION_REVOKED' };
  const now = Date.now();
  if (row.expires_at < now) return { ok: false, code: 'SESSION_EXPIRED' };
  const user = await getUserById(db, row.user_id);
  if (!user) return { ok: false, code: 'SESSION_INVALID' };
  // Free-tier write optimization: update last_seen at most once every 5 minutes
  if (touchLastSeen && now - (user.last_seen || 0) > LAST_SEEN_THROTTLE_MS) {
    await db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').bind(now, user.id).run();
    user.last_seen = now;
  }
  return { ok: true, user, tokenHash, deviceType: normalizeDeviceType(row.device_type) };
}

export async function getLatestDeviceType(db, userId) {
  if (!userId) return 'desktop';
  const row = await db
    .prepare('SELECT device_type FROM sessions WHERE user_id = ? AND revoked = 0 ORDER BY created_at DESC LIMIT 1')
    .bind(userId)
    .first();
  return normalizeDeviceType(row && row.device_type);
}

export async function getAcceptedFriendIds(db, userId) {
  const res = await db
    .prepare("SELECT friend_id FROM friends WHERE user_id = ? AND status = 'accepted'")
    .bind(userId)
    .all();
  return (res.results || []).map(r => r.friend_id);
}

export function getLiveClocks(m, now = Date.now()) {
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
