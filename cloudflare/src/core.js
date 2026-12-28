/**
 * Checkers Royale 2.0 — Shared Cloudflare Authoritative Match & User Core
 * Used by both Worker REST routes (worker.js) and LobbyHubDO (hubDO.js).
 * All writes use parameterized D1 queries & atomic db.batch() transactions.
 */

import Engine from '../../shared/engine.js';
import Countries from '../../shared/countries.js';
import { randomCoinFlip } from './auth.js';
import {
  DEFAULT_RD,
  DEFAULT_VOLATILITY,
  MIN_RATING,
  computeGlicko2Match
} from './glicko2.js';
import {
  displayNameOf,
  safeJsonParse,
  getUserById,
  getMatchById,
  getMatchMoves,
  getUserActiveMatch,
  getGlobalRank,
  getLatestDeviceType,
  getLiveClocks
} from './db.js';

export const RECONNECT_WINDOW_MS = 60_000;
export const RANKED_TIME_MS = 10 * 60 * 1000;
export const CASUAL_DEFAULT_TIME_MIN = 10;
export const INVITE_TTL_MS = 120_000;
export const COUNTRY_CHANGE_COOLDOWN_MS = 30 * 24 * 60 * 60 * 1000;

export async function publicUser(db, u, viewerId = null, onlineSet = null) {
  if (!u) return null;
  const isSelf = !!(viewerId && u.id === viewerId);
  const rawOnline = onlineSet ? onlineSet.has(u.id) : false;
  const visibleOnline = isSelf ? rawOnline : (u.show_online_status === 0 ? false : rawOnline);
  const rank = (u.is_guest || u.needs_placement) ? null : await getGlobalRank(db, u);
  let selfFields = {};
  if (isSelf) {
    const now = Date.now();
    const changedAt = (typeof u.country_changed_at === 'number' && Number.isFinite(u.country_changed_at)) ? u.country_changed_at : null;
    const nextAt = changedAt ? (changedAt + COUNTRY_CHANGE_COOLDOWN_MS) : null;
    const remainingMs = (nextAt && nextAt > now) ? (nextAt - now) : 0;
    selfFields = {
      showOnlineStatus: u.show_online_status !== 0,
      allowFriendRequests: u.allow_friend_requests !== 0,
      createdAt: u.created_at || null,
      preferredLang: u.preferred_lang || 'en',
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
    ...selfFields,
    wins: u.wins,
    losses: u.losses,
    draws: u.draws,
    country: Countries.normalizeCode(u.country_code),
    rank,
    online: visibleOnline
  };
}

export function assignColors(hostId, hostUser, guestId, guestUser, colorPref) {
  let hostIsWhite;
  if (colorPref === 'white') hostIsWhite = true;
  else if (colorPref === 'black') hostIsWhite = false;
  else hostIsWhite = randomCoinFlip();
  return hostIsWhite
    ? { whiteId: hostId, whiteName: hostUser.username, blackId: guestId, blackName: guestUser.username }
    : { whiteId: guestId, whiteName: guestUser.username, blackId: hostId, blackName: hostUser.username };
}

export async function serializeMatch(db, m, includeMoves = false, presence = null) {
  if (!m) return null;
  const now = Date.now();
  const clocks = getLiveClocks(m, now);
  const wu = m.white_id ? await getUserById(db, m.white_id) : null;
  const bu = m.black_id ? await getUserById(db, m.black_id) : null;
  const whiteDisplayName = wu ? displayNameOf(wu) : m.white_name;
  const blackDisplayName = bu ? displayNameOf(bu) : m.black_name;
  const whiteUsername = wu && !wu.is_guest ? wu.username : null;
  const blackUsername = bu && !bu.is_guest ? bu.username : null;
  const whiteCountry = wu ? Countries.normalizeCode(wu.country_code) : null;
  const blackCountry = bu ? Countries.normalizeCode(bu.country_code) : null;

  const onlineSet = presence && presence.onlineSet ? presence.onlineSet : null;
  const deviceMap = presence && presence.deviceMap ? presence.deviceMap : null;
  const disconnectSet = presence && presence.disconnectSet ? presence.disconnectSet : null;

  const whiteDeviceType = m.white_id
    ? ((deviceMap && deviceMap.get(m.white_id)) || await getLatestDeviceType(db, m.white_id))
    : null;
  const blackDeviceType = m.black_id
    ? ((deviceMap && deviceMap.get(m.black_id)) || await getLatestDeviceType(db, m.black_id))
    : null;

  const whiteConnected = m.white_id
    ? (onlineSet ? onlineSet.has(m.white_id) : true) && !(disconnectSet && disconnectSet.has(`${m.id}:${m.white_id}`))
    : false;
  const blackConnected = m.black_id
    ? (onlineSet ? onlineSet.has(m.black_id) : true) && !(disconnectSet && disconnectSet.has(`${m.id}:${m.black_id}`))
    : false;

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
    whiteElo: wu && !wu.is_guest ? wu.elo : null,
    blackElo: bu && !bu.is_guest ? bu.elo : null,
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
    whiteEloBefore: wu && !wu.is_guest ? m.white_elo_before : null,
    blackEloBefore: bu && !bu.is_guest ? m.black_elo_before : null,
    whiteEloAfter: wu && !wu.is_guest ? m.white_elo_after : null,
    blackEloAfter: bu && !bu.is_guest ? m.black_elo_after : null,
    whiteEloDelta: wu && !wu.is_guest ? m.white_elo_delta : 0,
    blackEloDelta: bu && !bu.is_guest ? m.black_elo_delta : 0,
    ratingApplied: !!m.rating_applied,
    createdAt: m.created_at,
    startedAt: m.started_at,
    finishedAt: m.finished_at,
    serverNow: now
  };
  if (includeMoves) {
    out.moves = await getMatchMoves(db, m.id);
  }
  return out;
}

/**
 * Authoritatively finalize a match and apply Glicko-2 updates ONCE inside an atomic D1 batch.
 */
export async function finalizeMatchD1(db, matchId, winner, endReason, now = Date.now()) {
  const m = await getMatchById(db, matchId);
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

  let whiteBefore = m.white_elo_before;
  let blackBefore = m.black_elo_before;
  let whiteAfter = null;
  let blackAfter = null;
  let whiteDelta = 0;
  let blackDelta = 0;
  let ratingApplied = 0;

  const stmts = [];

  if (m.mode === 'ranked' && m.white_id && m.black_id && !m.rating_applied) {
    const wu = await getUserById(db, m.white_id);
    const bu = await getUserById(db, m.black_id);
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

      stmts.push(
        db.prepare(
          'UPDATE users SET elo = ?, rating_rd = ?, rating_vol = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ? AND EXISTS (SELECT 1 FROM matches WHERE id = ? AND status IN (\'waiting\', \'active\') AND rating_applied = 0)'
        ).bind(
          whiteAfter, gRes.white.rdAfter, gRes.white.volatilityAfter,
          winner === 1 ? 1 : 0, winner === -1 ? 1 : 0, winner === 0 ? 1 : 0,
          wu.id, matchId
        ),
        db.prepare(
          'UPDATE users SET elo = ?, rating_rd = ?, rating_vol = ?, wins = wins + ?, losses = losses + ?, draws = draws + ? WHERE id = ? AND EXISTS (SELECT 1 FROM matches WHERE id = ? AND status IN (\'waiting\', \'active\') AND rating_applied = 0)'
        ).bind(
          blackAfter, gRes.black.rdAfter, gRes.black.volatilityAfter,
          winner === -1 ? 1 : 0, winner === 1 ? 1 : 0, winner === 0 ? 1 : 0,
          bu.id, matchId
        ),
        db.prepare(`
          INSERT OR IGNORE INTO rating_history (
            match_id, user_id, elo_before, elo_after, elo_delta,
            rd_before, rd_after, vol_before, vol_after,
            opponent_id, opponent_elo_before, result, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          matchId, wu.id, whiteBefore, whiteAfter, whiteDelta,
          gRes.white.rdBefore, gRes.white.rdAfter, gRes.white.volatilityBefore, gRes.white.volatilityAfter,
          bu.id, blackBefore, winner === 1 ? 'win' : (winner === -1 ? 'loss' : 'draw'), now
        ),
        db.prepare(`
          INSERT OR IGNORE INTO rating_history (
            match_id, user_id, elo_before, elo_after, elo_delta,
            rd_before, rd_after, vol_before, vol_after,
            opponent_id, opponent_elo_before, result, created_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).bind(
          matchId, bu.id, blackBefore, blackAfter, blackDelta,
          gRes.black.rdBefore, gRes.black.rdAfter, gRes.black.volatilityBefore, gRes.black.volatilityAfter,
          wu.id, whiteBefore, winner === -1 ? 'win' : (winner === 1 ? 'loss' : 'draw'), now
        )
      );
    }
  }

  stmts.push(
    db.prepare(`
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
    `).bind(
      winner, endReason,
      Math.round(whiteRem), Math.round(blackRem),
      whiteBefore, blackBefore,
      whiteAfter, blackAfter,
      whiteDelta, blackDelta,
      ratingApplied,
      now, now, matchId
    )
  );

  // NOTE: Rating UPDATEs check EXISTS(... status IN ('waiting','active') AND rating_applied = 0)
  // before the final UPDATE marks the match finished, inside a single atomic D1 batch.
  const results = await db.batch(stmts);
  const updRes = results[results.length - 1];
  const changes = (updRes && updRes.meta && typeof updRes.meta.changes === 'number') ? updRes.meta.changes : 0;
  if (changes !== 1) return null;
  return await getMatchById(db, matchId);
}

export async function expireStaleInvitesD1(db, now = Date.now()) {
  const res = await db
    .prepare("SELECT id, from_id, to_id, match_id FROM invites WHERE status = 'pending' AND expires_at IS NOT NULL AND expires_at <= ?")
    .bind(now)
    .all();
  const stale = res.results || [];
  if (!stale.length) return [];
  const stmts = [];
  for (const inv of stale) {
    stmts.push(db.prepare("UPDATE invites SET status = 'expired' WHERE id = ? AND status = 'pending'").bind(inv.id));
    stmts.push(db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").bind(inv.match_id));
  }
  await db.batch(stmts);
  return stale;
}

export async function joinOpenPublicRoomD1(db, user, presence = null) {
  if (!user) return null;
  if (await getUserActiveMatch(db, user.id)) return null;
  const res = await db
    .prepare("SELECT * FROM matches WHERE mode = 'casual' AND status = 'waiting' AND host_id != ? ORDER BY created_at ASC LIMIT 10")
    .bind(user.id)
    .all();
  const waitingRooms = res.results || [];
  for (const m of waitingRooms) {
    const host = await getUserById(db, m.host_id);
    if (!host) continue;
    const colors = assignColors(host.id, host, user.id, user, m.host_color_pref);
    const now = Date.now();
    const upd = await db
      .prepare(`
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
      `)
      .bind(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id)
      .run();
    const changes = upd && upd.meta && typeof upd.meta.changes === 'number' ? upd.meta.changes : 0;
    if (changes === 1) {
      const started = await getMatchById(db, m.id);
      return { raw: started, match: await serializeMatch(db, started, true, presence) };
    }
  }
  return null;
}

/**
 * Validate and atomically persist a player's move in D1.
 */
export async function applyAuthoritativeMoveD1(db, user, msg, presence = null, checkEventSeen = null, markEventSeen = null) {
  const { matchId, moveNumber, move, clientEventId } = msg || {};
  if (!matchId || typeof matchId !== 'string') {
    return { ok: false, code: 'INVALID_MATCH', error: 'Invalid match ID' };
  }
  const m = await getMatchById(db, matchId);
  if (!m) return { ok: false, code: 'MATCH_NOT_FOUND', error: 'Match not found' };
  if (m.status !== 'active') {
    return { ok: false, code: 'MATCH_NOT_ACTIVE', error: 'Match is not active', match: await serializeMatch(db, m, true, presence) };
  }

  const now = Date.now();
  const clocks = getLiveClocks(m, now);
  if (m.turn === 1 && clocks.rawWhite <= 0) {
    const fin = await finalizeMatchD1(db, m.id, -1, 'time', now);
    return { ok: false, code: 'TIME_UP', error: 'Time expired', finalized: fin, match: await serializeMatch(db, fin || m, true, presence) };
  }
  if (m.turn === -1 && clocks.rawBlack <= 0) {
    const fin = await finalizeMatchD1(db, m.id, 1, 'time', now);
    return { ok: false, code: 'TIME_UP', error: 'Time expired', finalized: fin, match: await serializeMatch(db, fin || m, true, presence) };
  }

  const playerSide = m.white_id === user.id ? 1 : (m.black_id === user.id ? -1 : 0);
  if (!playerSide) {
    return { ok: false, code: 'NOT_PLAYER', error: 'Not a participant in this match' };
  }

  if (clientEventId && typeof clientEventId === 'string' && checkEventSeen && checkEventSeen(matchId, clientEventId)) {
    return { ok: false, code: 'DUPLICATE_MOVE', error: 'Move already processed', match: await serializeMatch(db, m, true, presence) };
  }

  if (typeof moveNumber !== 'number' || moveNumber !== m.move_number) {
    return { ok: false, code: 'STALE_MOVE_NUMBER', error: 'Move number mismatch', match: await serializeMatch(db, m, true, presence) };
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

  const guardRes = Engine.guardMove(boardBefore, legal);
  if (!guardRes.ok) {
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

  let whiteRem = m.white_rem_ms;
  let blackRem = m.black_rem_ms;
  if (m.last_clock_at) {
    const elapsed = Math.max(0, now - m.last_clock_at);
    if (m.turn === 1) whiteRem = Math.max(0, whiteRem - elapsed);
    else blackRem = Math.max(0, blackRem - elapsed);
  }
  const notation = Engine.formatMoveNotation(legal);

  const batchRes = await db.batch([
    db.prepare(`
      INSERT INTO match_moves (match_id, move_number, turn, move_json, board_before_json, board_after_json, notation, client_event_id, created_at)
      SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?
      WHERE EXISTS (SELECT 1 FROM matches WHERE id = ? AND status = 'active' AND move_number = ?)
    `).bind(
      matchId, newMoveNumber, m.turn,
      JSON.stringify(legal), JSON.stringify(boardBefore), JSON.stringify(boardAfter),
      notation, clientEventId || null, now,
      matchId, m.move_number
    ),
    db.prepare(`
      UPDATE matches
      SET board_json = ?, reps_json = ?, no_progress = ?, turn = ?, move_number = ?,
          white_rem_ms = ?, black_rem_ms = ?, last_clock_at = ?
      WHERE id = ? AND status = 'active' AND move_number = ?
    `).bind(
      JSON.stringify(boardAfter), JSON.stringify(reps), nextNoProgress, nextTurn, newMoveNumber,
      Math.round(whiteRem), Math.round(blackRem), now,
      matchId, m.move_number
    )
  ]);

  const updChanges = batchRes[1] && batchRes[1].meta ? batchRes[1].meta.changes : 0;
  if (updChanges !== 1) {
    return { ok: false, code: 'STALE_MOVE_NUMBER', error: 'Move number mismatch', match: await serializeMatch(db, await getMatchById(db, matchId), true, presence) };
  }

  if (clientEventId && typeof clientEventId === 'string' && markEventSeen) {
    markEventSeen(matchId, clientEventId);
  }

  const movePayload = {
    moveNumber: newMoveNumber,
    turn: m.turn,
    move: legal,
    boardBefore,
    boardAfter,
    notation,
    createdAt: now
  };

  const term = Engine.checkTerminal(boardAfter, nextTurn, reps, nextNoProgress);
  if (term.gameOver) {
    const fin = await finalizeMatchD1(db, matchId, term.winner, term.reason, now);
    return {
      ok: true,
      finalized: fin,
      rawMatch: fin || await getMatchById(db, matchId),
      match: await serializeMatch(db, fin || await getMatchById(db, matchId), true, presence),
      lastMove: movePayload
    };
  }

  const updated = await getMatchById(db, matchId);
  return {
    ok: true,
    finalized: null,
    rawMatch: updated,
    match: await serializeMatch(db, updated, false, presence),
    lastMove: movePayload
  };
}
