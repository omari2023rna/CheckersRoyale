/**
 * Checkers Royale 2.0 — SQLite-Backed Durable Object (LobbyHubDO)
 * Designed strictly for the Cloudflare Workers Free Tier:
 *   - WebSocket Hibernation API (zero idle compute billing while players think)
 *   - Event-driven Alarms (replaces 250ms setInterval; zero idle polling)
 *   - Embedded DO SQLite persists queues, disconnect timers, and move dedup across hibernation
 *   - Permanent game/user/rating/social data lives in Cloudflare D1 (env.DB)
 */

import Engine from '../../shared/engine.js';
import {
  resolveSession,
  normalizeDeviceType,
  getUserById,
  getMatchById,
  getUserActiveMatch,
  getLatestDeviceType,
  getAcceptedFriendIds,
  getLiveClocks
} from './db.js';
import {
  RECONNECT_WINDOW_MS,
  RANKED_TIME_MS,
  CASUAL_DEFAULT_TIME_MIN,
  publicUser,
  assignColors,
  serializeMatch,
  finalizeMatchD1,
  expireStaleInvitesD1,
  joinOpenPublicRoomD1,
  applyAuthoritativeMoveD1
} from './core.js';

function jsonRes(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json' }
  });
}

function parseCookies(header) {
  const out = {};
  if (!header || typeof header !== 'string') return out;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) {
      try { out[k] = decodeURIComponent(v); } catch { out[k] = v; }
    }
  }
  return out;
}

export class LobbyHubDO {
  constructor(ctx, env) {
    this.ctx = ctx;
    this.env = env;
    this.sql = ctx.storage.sql;
    this._initSql();
    // Free WebSocket auto-response for raw "ping" frames without waking DO
    if (typeof ctx.setWebSocketAutoResponse === 'function' && typeof WebSocketRequestResponsePair === 'function') {
      try {
        ctx.setWebSocketAutoResponse(new WebSocketRequestResponsePair('ping', 'pong'));
      } catch { /* ignore in test stubs */ }
    }
  }

  _initSql() {
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS ranked_queue (
        user_id INTEGER PRIMARY KEY,
        elo INTEGER NOT NULL,
        username TEXT NOT NULL,
        joined_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS casual_queue (
        user_id INTEGER PRIMARY KEY,
        username TEXT NOT NULL,
        time_minutes INTEGER NOT NULL,
        joined_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS room_seekers (
        user_id INTEGER PRIMARY KEY,
        joined_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS disconnects (
        key TEXT PRIMARY KEY,
        match_id TEXT NOT NULL,
        user_id INTEGER NOT NULL,
        since_ms INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS seen_events (
        match_id TEXT NOT NULL,
        event_id TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (match_id, event_id)
      );
      CREATE TABLE IF NOT EXISTS draw_offers (match_id TEXT PRIMARY KEY, from_id INTEGER NOT NULL, to_id INTEGER NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL);
    `);
  }

  _getAttachment(ws) {
    try {
      return ws.deserializeAttachment() || {};
    } catch {
      return {};
    }
  }

  _setAttachment(ws, data) {
    try {
      ws.serializeAttachment(data);
    } catch { /* ignore */ }
  }

  _getSockets() {
    try {
      return this.ctx.getWebSockets() || [];
    } catch {
      return [];
    }
  }

  _buildPresence() {
    const onlineSet = new Set();
    const deviceMap = new Map();
    for (const ws of this._getSockets()) {
      const att = this._getAttachment(ws);
      if (att && att.userId) {
        onlineSet.add(att.userId);
        if (att.deviceType) deviceMap.set(att.userId, att.deviceType);
      }
    }
    const disconnectSet = new Set();
    for (const row of this.sql.exec('SELECT key FROM disconnects').toArray()) {
      disconnectSet.add(row.key);
    }
    return { onlineSet, deviceMap, disconnectSet };
  }

  _isUserOnline(userId) {
    for (const ws of this._getSockets()) {
      const att = this._getAttachment(ws);
      if (att && att.userId === userId) return true;
    }
    return false;
  }

  _send(ws, payload) {
    try {
      ws.send(typeof payload === 'string' ? payload : JSON.stringify(payload));
    } catch { /* ignore closed socket */ }
  }

  _sendToUser(userId, payload) {
    const data = JSON.stringify(payload);
    for (const ws of this._getSockets()) {
      const att = this._getAttachment(ws);
      if (att && att.userId === userId) {
        try { ws.send(data); } catch { /* ignore */ }
      }
    }
  }

  async _broadcastToFriends(userId, payload) {
    const fids = await getAcceptedFriendIds(this.env.DB, userId);
    const data = JSON.stringify(payload);
    const fidSet = new Set(fids);
    for (const ws of this._getSockets()) {
      const att = this._getAttachment(ws);
      if (att && fidSet.has(att.userId)) {
        try { ws.send(data); } catch { /* ignore */ }
      }
    }
  }

  async _broadcastMatch(matchId, event = 'match:state', extra = {}) {
    const m = await getMatchById(this.env.DB, matchId);
    if (!m) return;
    const presence = this._buildPresence();
    const serialized = await serializeMatch(
      this.env.DB,
      m,
      event === 'match:sync' || event === 'match:finished',
      presence
    );
    if (event === 'match:finished') this.sql.exec("UPDATE draw_offers SET status = 'closed' WHERE match_id = ? AND status = 'pending'", matchId);
    const payload = { type: event, match: serialized, ...extra };
    const targets = new Set();
    if (m.white_id) targets.add(m.white_id);
    if (m.black_id) targets.add(m.black_id);
    if (m.host_id) targets.add(m.host_id);
    const data = JSON.stringify(payload);
    for (const ws of this._getSockets()) {
      const att = this._getAttachment(ws);
      if (att && targets.has(att.userId)) {
        try { ws.send(data); } catch { /* ignore */ }
      }
    }
  }

  _isEventSeen(matchId, eventId) {
    const rows = this.sql
      .exec('SELECT 1 FROM seen_events WHERE match_id = ? AND event_id = ?', matchId, eventId)
      .toArray();
    return rows.length > 0;
  }

  _markEventSeen(matchId, eventId) {
    this.sql.exec(
      'INSERT OR IGNORE INTO seen_events (match_id, event_id, created_at) VALUES (?, ?, ?)',
      matchId, eventId, Date.now()
    );
  }

  _clearMatchRuntimeState(matchId) {
    this.sql.exec('DELETE FROM disconnects WHERE match_id = ?', matchId);
    this.sql.exec('DELETE FROM seen_events WHERE match_id = ?', matchId);
  }

  _queueStateFor(userId) {
    const inQueue = this.sql.exec('SELECT 1 FROM ranked_queue WHERE user_id = ?', userId).toArray().length > 0;
    const inCasualQueue = this.sql.exec('SELECT 1 FROM casual_queue WHERE user_id = ?', userId).toArray().length > 0;
    const seekingRoom = this.sql.exec('SELECT 1 FROM room_seekers WHERE user_id = ?', userId).toArray().length > 0;
    return { inQueue, inCasualQueue, seekingRoom };
  }

  _clearUserQueues(userId) {
    this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', userId);
    this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', userId);
    this.sql.exec('DELETE FROM room_seekers WHERE user_id = ?', userId);
  }

  async _tryPairRankedQueue() {
    const entries = this.sql.exec('SELECT user_id, elo, username, joined_at FROM ranked_queue ORDER BY joined_at ASC').toArray();
    if (entries.length < 2) return;
    const used = new Set();
    const now = Date.now();
    let pairedAny = false;

    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      if (used.has(a.user_id)) continue;
      if (!this._isUserOnline(a.user_id)) {
        this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', a.user_id);
        continue;
      }
      const waitSec = (now - a.joined_at) / 1000;
      const maxDiff = Math.min(1000, 150 + waitSec * 30);

      let bestJ = -1;
      let bestDiff = Infinity;
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j];
        if (used.has(b.user_id)) continue;
        if (!this._isUserOnline(b.user_id)) {
          this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', b.user_id);
          continue;
        }
        const diff = Math.abs(a.elo - b.elo);
        if (diff <= maxDiff && diff < bestDiff) {
          bestDiff = diff;
          bestJ = j;
        }
      }

      if (bestJ !== -1) {
        const b = entries[bestJ];
        used.add(a.user_id);
        used.add(b.user_id);
        this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', a.user_id);
        this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', b.user_id);

        if (await getUserActiveMatch(this.env.DB, a.user_id) || await getUserActiveMatch(this.env.DB, b.user_id)) {
          continue;
        }
        const ua = await getUserById(this.env.DB, a.user_id);
        const ub = await getUserById(this.env.DB, b.user_id);
        if (!ua || !ub || ua.is_guest || ub.is_guest) continue;

        const colors = assignColors(ua.id, ua, ub.id, ub, 'random');
        const wu = colors.whiteId === ua.id ? ua : ub;
        const bu = colors.blackId === ua.id ? ua : ub;
        const matchId = 'm_' + crypto.randomUUID();
        const b0 = Engine.initialBoard();
        const reps = { [Engine.posKey(b0, 1)]: 1 };

        await this.env.DB.prepare(`
          INSERT INTO matches (
            id, mode, room_code, host_id, host_color_pref, settings_locked,
            white_id, black_id, white_name, black_name,
            time_limit_ms, white_rem_ms, black_rem_ms, turn,
            board_json, reps_json, no_progress, move_number,
            status, white_elo_before, black_elo_before, created_at, started_at, last_clock_at
          ) VALUES (?, 'ranked', NULL, NULL, 'random', 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, 'active', ?, ?, ?, ?, ?)
        `).bind(
          matchId, wu.id, bu.id, wu.username, bu.username,
          RANKED_TIME_MS, RANKED_TIME_MS, RANKED_TIME_MS,
          JSON.stringify(b0), JSON.stringify(reps),
          wu.elo, bu.elo, now, now, now
        ).run();

        await this._broadcastMatch(matchId, 'match:started');
        pairedAny = true;
      }
    }
    if (pairedAny) await this._scheduleNextAlarm();
  }

  async _tryPairCasualQueue() {
    const entries = this.sql.exec('SELECT user_id, username, time_minutes, joined_at FROM casual_queue ORDER BY joined_at ASC').toArray();
    if (entries.length < 2) return;
    const used = new Set();
    const now = Date.now();
    let pairedAny = false;

    for (let i = 0; i < entries.length; i++) {
      const a = entries[i];
      if (used.has(a.user_id)) continue;
      if (!this._isUserOnline(a.user_id)) {
        this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', a.user_id);
        continue;
      }
      for (let j = i + 1; j < entries.length; j++) {
        const b = entries[j];
        if (used.has(b.user_id)) continue;
        if (!this._isUserOnline(b.user_id)) {
          this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', b.user_id);
          continue;
        }
        used.add(a.user_id);
        used.add(b.user_id);
        this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', a.user_id);
        this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', b.user_id);

        if (await getUserActiveMatch(this.env.DB, a.user_id) || await getUserActiveMatch(this.env.DB, b.user_id)) break;
        const ua = await getUserById(this.env.DB, a.user_id);
        const ub = await getUserById(this.env.DB, b.user_id);
        if (!ua || !ub) break;

        const colors = assignColors(ua.id, ua, ub.id, ub, 'random');
        const wu = colors.whiteId === ua.id ? ua : ub;
        const bu = colors.blackId === ua.id ? ua : ub;
        const limitMs = (a.time_minutes || CASUAL_DEFAULT_TIME_MIN) * 60_000;
        const matchId = 'm_' + crypto.randomUUID();
        const b0 = Engine.initialBoard();
        const reps = { [Engine.posKey(b0, 1)]: 1 };

        await this.env.DB.prepare(`
          INSERT INTO matches (
            id, mode, room_code, host_id, host_color_pref, settings_locked,
            white_id, black_id, white_name, black_name,
            time_limit_ms, white_rem_ms, black_rem_ms, turn,
            board_json, reps_json, no_progress, move_number,
            status, white_elo_before, black_elo_before, white_elo_delta, black_elo_delta,
            created_at, started_at, last_clock_at
          ) VALUES (?, 'casual_match', NULL, NULL, 'random', 1, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 0, 0, 'active', NULL, NULL, 0, 0, ?, ?, ?)
        `).bind(
          matchId, wu.id, bu.id, wu.username, bu.username,
          limitMs, limitMs, limitMs,
          JSON.stringify(b0), JSON.stringify(reps),
          now, now, now
        ).run();

        await this._broadcastMatch(matchId, 'match:started');
        pairedAny = true;
        break;
      }
    }
    if (pairedAny) await this._scheduleNextAlarm();
  }

  async _tryPairRoomSeekers() {
    const rows = this.sql.exec('SELECT user_id FROM room_seekers ORDER BY joined_at ASC').toArray();
    if (!rows.length) return;
    const presence = this._buildPresence();
    let pairedAny = false;
    for (const r of rows) {
      const uid = r.user_id;
      const u = await getUserById(this.env.DB, uid);
      if (!u || !this._isUserOnline(uid)) {
        this.sql.exec('DELETE FROM room_seekers WHERE user_id = ?', uid);
        continue;
      }
      const matched = await joinOpenPublicRoomD1(this.env.DB, u, presence);
      if (matched && matched.raw) {
        this._clearUserQueues(uid);
        await this._broadcastMatch(matched.raw.id, 'match:started');
        this._sendToUser(uid, { type: 'room:search_status', status: 'matched' });
        pairedAny = true;
      }
    }
    if (pairedAny) await this._scheduleNextAlarm();
  }

  async _expireStaleInvites() {
    const stale = await expireStaleInvitesD1(this.env.DB, Date.now());
    for (const inv of stale) {
      this._sendToUser(inv.from_id, { type: 'invite:expired', inviteId: inv.id, toId: inv.to_id });
      this._sendToUser(inv.to_id, { type: 'invite:expired', inviteId: inv.id, fromId: inv.from_id });
    }
    return stale.length;
  }

  /**
   * Event-driven Alarm scheduler: sets ONE alarm for the earliest deadline among:
   *   - Active match clock timeout
   *   - Disconnected player 60s forfeit deadline
   *   - Pending friend invite expiration
   *   - Ranked queue widening retry (every 5s while >=2 players wait)
   * When idle, NO alarm is scheduled (zero wasted Free Tier requests!).
   */
  async _scheduleNextAlarm() {
    const now = Date.now();
    let earliest = Infinity;

    // 1. Active match clock deadlines
    const activeRes = await this.env.DB
      .prepare("SELECT turn, white_rem_ms, black_rem_ms, last_clock_at FROM matches WHERE status = 'active'")
      .all();
    for (const m of (activeRes.results || [])) {
      if (!m.last_clock_at) continue;
      const rem = m.turn === 1 ? m.white_rem_ms : m.black_rem_ms;
      const deadline = m.last_clock_at + Math.max(0, rem) + 50;
      if (deadline < earliest) earliest = deadline;
    }

    // 2. Disconnect forfeit deadlines
    for (const d of this.sql.exec('SELECT since_ms FROM disconnects').toArray()) {
      const deadline = d.since_ms + RECONNECT_WINDOW_MS + 50;
      if (deadline < earliest) earliest = deadline;
    }

    // 3. Pending invite expirations
    const invRow = await this.env.DB
      .prepare("SELECT MIN(expires_at) AS min_exp FROM invites WHERE status = 'pending' AND expires_at IS NOT NULL")
      .first();
    if (invRow && invRow.min_exp) {
      const deadline = Number(invRow.min_exp) + 50;
      if (deadline < earliest) earliest = deadline;
    }

    // 4. Ranked queue widening retry (only if >= 2 waiting players)
    const rqCount = this.sql.exec('SELECT COUNT(*) AS c FROM ranked_queue').toArray()[0]?.c || 0;
    if (rqCount >= 2) {
      const retryAt = now + 5_000;
      if (retryAt < earliest) earliest = retryAt;
    }

    if (Number.isFinite(earliest)) {
      const target = Math.max(now + 250, earliest);
      await this.ctx.storage.setAlarm(target);
    } else if (typeof this.ctx.storage.deleteAlarm === 'function') {
      await this.ctx.storage.deleteAlarm();
    }
  }

  async alarm() {
    const now = Date.now();

    // 1. Check active match timeouts
    const activeRes = await this.env.DB
      .prepare("SELECT * FROM matches WHERE status = 'active'")
      .all();
    for (const m of (activeRes.results || [])) {
      const clocks = getLiveClocks(m, now);
      if (m.turn === 1 && clocks.rawWhite <= 0) {
        const fin = await finalizeMatchD1(this.env.DB, m.id, -1, 'time', now);
        if (fin) {
          this._clearMatchRuntimeState(m.id);
          await this._broadcastMatch(m.id, 'match:finished');
        }
      } else if (m.turn === -1 && clocks.rawBlack <= 0) {
        const fin = await finalizeMatchD1(this.env.DB, m.id, 1, 'time', now);
        if (fin) {
          this._clearMatchRuntimeState(m.id);
          await this._broadcastMatch(m.id, 'match:finished');
        }
      }
    }

    // 2. Check disconnect forfeits
    for (const d of this.sql.exec('SELECT key, match_id, user_id, since_ms FROM disconnects').toArray()) {
      if (now - d.since_ms < RECONNECT_WINDOW_MS) continue;
      this.sql.exec('DELETE FROM disconnects WHERE key = ?', d.key);
      if (this._isUserOnline(d.user_id)) continue;
      const m = await getMatchById(this.env.DB, d.match_id);
      if (!m || m.status !== 'active') continue;
      const side = m.white_id === d.user_id ? 1 : (m.black_id === d.user_id ? -1 : 0);
      if (!side) continue;
      const fin = await finalizeMatchD1(this.env.DB, m.id, -side, 'disconnect', now);
      if (fin) {
        this._clearMatchRuntimeState(m.id);
        await this._broadcastMatch(m.id, 'match:finished');
      }
    }

    // 3. Expire stale invites & retry matchmaking queues
    await this._expireStaleInvites();
    await this._tryPairRankedQueue();
    await this._tryPairCasualQueue();
    await this._tryPairRoomSeekers();

    // 4. Reschedule strictly if future deadlines remain
    await this._scheduleNextAlarm();
  }

  async fetch(request) {
    const url = new URL(request.url);
    const path = url.pathname;

    // Public WebSocket upgrade endpoint (forwarded by worker.js)
    if (path === '/ws' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      const cookieToken = parseCookies(request.headers.get('Cookie')).cr_session || '';
      this.ctx.acceptWebSocket(server, ['conn']);
      this._setAttachment(server, { userId: null, tokenHash: null, deviceType: 'desktop', cookieToken });
      return new Response(null, { status: 101, webSocket: client });
    }

    // Internal DO RPC endpoints (called only via env.LOBBY_HUB binding from worker.js)
    if (request.method === 'POST' && path.startsWith('/internal/')) {
      const body = await request.json().catch(() => ({}));

      if (path === '/internal/send') {
        if (body.userId) this._sendToUser(body.userId, body.payload);
        return jsonRes({ ok: true });
      }
      if (path === '/internal/send-many') {
        const ids = Array.isArray(body.userIds) ? body.userIds : [];
        const data = JSON.stringify(body.payload);
        const set = new Set(ids);
        for (const ws of this._getSockets()) {
          const att = this._getAttachment(ws);
          if (att && set.has(att.userId)) {
            try { ws.send(data); } catch { /* ignore */ }
          }
        }
        return jsonRes({ ok: true });
      }
      if (path === '/internal/broadcast-friends') {
        if (body.userId) await this._broadcastToFriends(body.userId, body.payload);
        return jsonRes({ ok: true });
      }
      if (path === '/internal/broadcast-match') {
        if (body.matchId) {
          await this._broadcastMatch(body.matchId, body.event || 'match:state', body.extra || {});
          if (body.event === 'match:finished') this._clearMatchRuntimeState(body.matchId);
          await this._scheduleNextAlarm();
        }
        return jsonRes({ ok: true });
      }
      if (path === '/internal/online') {
        const presence = this._buildPresence();
        const ids = Array.isArray(body.userIds) ? body.userIds : Array.from(presence.onlineSet);
        const onlineIds = ids.filter(id => presence.onlineSet.has(id));
        return jsonRes({ onlineIds });
      }
      if (path === '/internal/presence-snapshot') {
        const p = this._buildPresence();
        return jsonRes({
          onlineIds: Array.from(p.onlineSet),
          deviceTypes: Array.from(p.deviceMap.entries()),
          disconnects: Array.from(p.disconnectSet)
        });
      }
      if (path === '/internal/queue-state') {
        return jsonRes(this._queueStateFor(Number(body.userId || 0)));
      }
      if (path === '/internal/queue-clear') {
        const uid = Number(body.userId || 0);
        if (uid) {
          this._clearUserQueues(uid);
          if (body.closeSockets) {
            for (const ws of this._getSockets()) {
              const att = this._getAttachment(ws);
              if (att && att.userId === uid) {
                if (body.revokeCode) {
                  this._send(ws, { type: 'session:revoked', code: body.revokeCode });
                }
                try { ws.close(1000, body.revokeCode || 'closed'); } catch { /* ignore */ }
              }
            }
          }
        }
        return jsonRes({ ok: true });
      }
      if (path === '/internal/revoke-other-sessions') {
        const uid = Number(body.userId || 0);
        const keep = body.keepTokenHash || '';
        for (const ws of this._getSockets()) {
          const att = this._getAttachment(ws);
          if (att && att.userId === uid && att.tokenHash && att.tokenHash !== keep) {
            this._send(ws, { type: 'session:revoked', code: 'SESSION_REVOKED' });
            try { ws.close(1000, 'SESSION_REVOKED'); } catch { /* ignore */ }
          }
        }
        return jsonRes({ ok: true });
      }
      if (path === '/internal/seek-add') {
        const uid = Number(body.userId || 0);
        if (uid) {
          this.sql.exec('INSERT OR REPLACE INTO room_seekers (user_id, joined_at) VALUES (?, ?)', uid, Date.now());
          await this._tryPairRoomSeekers();
        }
        return jsonRes({ ok: true });
      }
      if (path === '/internal/seek-remove') {
        const uid = Number(body.userId || 0);
        if (uid) this.sql.exec('DELETE FROM room_seekers WHERE user_id = ?', uid);
        return jsonRes({ ok: true });
      }
      if (path === '/internal/pair-seekers') {
        await this._tryPairRoomSeekers();
        return jsonRes({ ok: true });
      }
      if (path === '/internal/expire-invites') {
        const count = await this._expireStaleInvites();
        await this._scheduleNextAlarm();
        return jsonRes({ ok: true, expired: count });
      }
      if (path === '/internal/schedule-alarm') {
        await this._scheduleNextAlarm();
        return jsonRes({ ok: true });
      }
    }

    return jsonRes({ error: 'Not found' }, 404);
  }

  async webSocketMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(typeof raw === 'string' ? raw : new TextDecoder().decode(raw));
    } catch {
      return this._send(ws, { type: 'error', code: 'BAD_JSON', error: 'Malformed message' });
    }

    if (msg.type === 'ping') {
      return this._send(ws, {
        type: 'pong',
        clientTs: typeof msg.clientTs === 'number' ? msg.clientTs : null,
        serverNow: Date.now()
      });
    }

    const att = this._getAttachment(ws);

    if (msg.type === 'auth') {
      const s = await resolveSession(this.env.DB, msg.token || att.cookieToken || '', true);
      if (!s.ok) {
        return this._send(ws, { type: 'auth:error', code: s.code, error: 'Invalid or revoked session' });
      }
      const user = s.user;
      const devType = normalizeDeviceType(msg.deviceType || await getLatestDeviceType(this.env.DB, user.id));
      const wasOffline = !this._isUserOnline(user.id);

      this._setAttachment(ws, {
        userId: user.id,
        tokenHash: s.tokenHash,
        deviceType: devType,
        username: user.username,
        isGuest: !!user.is_guest,
        cookieToken: ''
      });

      if (wasOffline && user.show_online_status !== 0) {
        await this._broadcastToFriends(user.id, {
          type: 'friend:presence',
          userId: user.id,
          online: true
        });
      }

      const active = await getUserActiveMatch(this.env.DB, user.id);
      if (active) {
        const key = `${active.id}:${user.id}`;
        const hadDisc = this.sql.exec('SELECT 1 FROM disconnects WHERE key = ?', key).toArray().length > 0;
        if (hadDisc) {
          this.sql.exec('DELETE FROM disconnects WHERE key = ?', key);
          if (active.status === 'active') {
            const oppId = active.white_id === user.id ? active.black_id : active.white_id;
            if (oppId) {
              this._sendToUser(oppId, {
                type: 'match:opponent_reconnected',
                matchId: active.id,
                userId: user.id,
                deviceType: devType
              });
            }
          }
        }
      }

      const presence = this._buildPresence();
      const qState = this._queueStateFor(user.id);
      this._send(ws, {
        type: 'auth:ok',
        user: await publicUser(this.env.DB, user, user.id, presence.onlineSet),
        activeMatch: active ? await serializeMatch(this.env.DB, active, true, presence) : null,
        inQueue: qState.inQueue,
        inCasualQueue: qState.inCasualQueue,
        seekingRoom: qState.seekingRoom,
        serverNow: Date.now()
      });
      if (active && active.status === 'active') {
        const pendingOffer = this.sql.exec("SELECT from_id, created_at FROM draw_offers WHERE match_id = ? AND to_id = ? AND status = 'pending'", active.id, user.id).toArray()[0];
        if (pendingOffer && Date.now() - pendingOffer.created_at < 60000) {
          const sender = await getUserById(this.env.DB, pendingOffer.from_id);
          this._send(ws, { type: 'match:draw_offer', matchId: active.id, fromName: sender ? sender.username : 'Opponent', expiresAt: pendingOffer.created_at + 60000 });
        }
      }
      return;
    }

    if (!att.userId || !att.tokenHash) {
      return this._send(ws, { type: 'error', code: 'UNAUTHENTICATED', error: 'Authenticate first' });
    }

    // Re-check session validity on every action
    const sess = await this.env.DB
      .prepare('SELECT revoked, expires_at FROM sessions WHERE token_hash = ?')
      .bind(att.tokenHash)
      .first();
    if (!sess || sess.revoked || sess.expires_at < Date.now()) {
      return this._send(ws, { type: 'session:revoked', code: 'SESSION_REVOKED', error: 'Session revoked' });
    }

    const user = await getUserById(this.env.DB, att.userId);
    if (!user) {
      return this._send(ws, { type: 'session:revoked', code: 'SESSION_REVOKED', error: 'Session revoked' });
    }

    if (msg.type === 'queue:join') {
      if (user.is_guest) {
        return this._send(ws, { type: 'queue:error', code: 'GUEST_FORBIDDEN', error: 'Ranked requires a registered account.' });
      }
      if (user.needs_placement) {
        return this._send(ws, { type: 'queue:error', code: 'PLACEMENT_REQUIRED', error: 'Complete experience selection first.' });
      }
      const active = await getUserActiveMatch(this.env.DB, user.id);
      if (active) {
        return this._send(ws, { type: 'queue:error', code: 'ACTIVE_MATCH_EXISTS', error: 'Already in an active match.', match: await serializeMatch(this.env.DB, active, true, this._buildPresence()) });
      }
      this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', user.id);
      this.sql.exec('DELETE FROM room_seekers WHERE user_id = ?', user.id);
      this.sql.exec(
        'INSERT OR IGNORE INTO ranked_queue (user_id, elo, username, joined_at) VALUES (?, ?, ?, ?)',
        user.id, user.elo, user.username, Date.now()
      );
      this._send(ws, { type: 'queue:status', status: 'queued' });
      await this._tryPairRankedQueue();
      await this._scheduleNextAlarm();
      return;
    }

    if (msg.type === 'queue:leave') {
      this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', user.id);
      return this._send(ws, { type: 'queue:status', status: 'idle' });
    }

    if (msg.type === 'casual_queue:join') {
      const active = await getUserActiveMatch(this.env.DB, user.id);
      if (active) {
        return this._send(ws, { type: 'casual_queue:error', code: 'ACTIVE_MATCH_EXISTS', error: 'Already in an active match.', match: await serializeMatch(this.env.DB, active, true, this._buildPresence()) });
      }
      this.sql.exec('DELETE FROM ranked_queue WHERE user_id = ?', user.id);
      this.sql.exec('DELETE FROM room_seekers WHERE user_id = ?', user.id);
      this.sql.exec(
        'INSERT OR REPLACE INTO casual_queue (user_id, username, time_minutes, joined_at) VALUES (?, ?, ?, ?)',
        user.id, user.username, CASUAL_DEFAULT_TIME_MIN, Date.now()
      );
      this._send(ws, { type: 'casual_queue:status', status: 'queued' });
      await this._tryPairCasualQueue();
      return;
    }

    if (msg.type === 'casual_queue:leave') {
      this.sql.exec('DELETE FROM casual_queue WHERE user_id = ?', user.id);
      return this._send(ws, { type: 'casual_queue:status', status: 'idle' });
    }

    if (msg.type === 'room:seek_cancel') {
      this.sql.exec('DELETE FROM room_seekers WHERE user_id = ?', user.id);
      return this._send(ws, { type: 'room:search_status', status: 'idle' });
    }

    if (msg.type === 'match:sync') {
      const m = await getMatchById(this.env.DB, msg.matchId);
      if (!m || (m.white_id !== user.id && m.black_id !== user.id && m.host_id !== user.id)) {
        return this._send(ws, { type: 'error', code: 'MATCH_NOT_FOUND', error: 'Match not found' });
      }
      const pendingOffer = this.sql.exec("SELECT from_id, created_at FROM draw_offers WHERE match_id = ? AND to_id = ? AND status = 'pending'", m.id, user.id).toArray()[0];
      const syncPayload = { type: 'match:sync', match: await serializeMatch(this.env.DB, m, true, this._buildPresence()) };
      this._send(ws, syncPayload);
      if (pendingOffer && Date.now() - pendingOffer.created_at < 60000) {
        const sender = await getUserById(this.env.DB, pendingOffer.from_id);
        this._send(ws, { type: 'match:draw_offer', matchId: m.id, fromName: sender ? sender.username : 'Opponent', expiresAt: pendingOffer.created_at + 60000 });
      }
      return;
    }

    if (msg.type === 'match:move') {
      const presence = this._buildPresence();
      const result = await applyAuthoritativeMoveD1(
        this.env.DB,
        user,
        msg,
        presence,
        (mid, eid) => this._isEventSeen(mid, eid),
        (mid, eid) => this._markEventSeen(mid, eid)
      );
      if (!result.ok) {
        if (result.finalized) {
          this._clearMatchRuntimeState(result.finalized.id);
          await this._broadcastMatch(result.finalized.id, 'match:finished');
        }
        return this._send(ws, { type: 'move:rejected', code: result.code, error: result.error, match: result.match });
      }
      if (result.finalized) {
        this._clearMatchRuntimeState(result.finalized.id);
        await this._broadcastMatch(result.finalized.id, 'match:finished');
      } else {
        await this._broadcastMatch(result.rawMatch.id, 'match:move', { lastMove: result.lastMove });
      }
      await this._scheduleNextAlarm();
      return this._send(ws, { type: 'move:accepted', moveNumber: result.lastMove.moveNumber });
    }

    if (msg.type === 'match:draw_offer') {
      const m = await getMatchById(this.env.DB, msg.matchId);
      if (!m || m.status !== 'active') return this._send(ws, { type: 'match:draw_error', error: 'Match is not active.' });
      const side = m.white_id === user.id ? 1 : (m.black_id === user.id ? -1 : 0);
      if (!side) return this._send(ws, { type: 'match:draw_error', error: 'Only match players can offer a draw.' });
      const opponentId = side === 1 ? m.black_id : m.white_id, now = Date.now();
      const old = this.sql.exec('SELECT status, created_at FROM draw_offers WHERE match_id = ?', m.id).toArray()[0];
      if (old && old.status === 'pending' && now - old.created_at < 60000) return this._send(ws, { type: 'match:draw_error', error: 'A draw offer is already pending.' });
      if (old && old.status !== 'pending' && now - old.created_at < 15000) return this._send(ws, { type: 'match:draw_error', error: 'Please wait before sending another draw offer.' });
      this.sql.exec("INSERT INTO draw_offers (match_id, from_id, to_id, status, created_at) VALUES (?, ?, ?, 'pending', ?) ON CONFLICT(match_id) DO UPDATE SET from_id = excluded.from_id, to_id = excluded.to_id, status = 'pending', created_at = excluded.created_at", m.id, user.id, opponentId, now);
      this._sendToUser(opponentId, { type: 'match:draw_offer', matchId: m.id, fromName: user.username, expiresAt: now + 60000 });
      return this._send(ws, { type: 'match:draw_offer_sent', matchId: m.id });
    }
    if (msg.type === 'match:draw_respond') {
      const m = await getMatchById(this.env.DB, msg.matchId);
      const offer = this.sql.exec("SELECT from_id, to_id, status, created_at FROM draw_offers WHERE match_id = ?", msg.matchId).toArray()[0];
      if (!m || m.status !== 'active' || !offer || offer.status !== 'pending' || offer.to_id !== user.id || Date.now() - offer.created_at >= 60000) return this._send(ws, { type: 'match:draw_error', error: 'This draw offer is no longer available.' });
      const accept = msg.accept === true;
      this.sql.exec("UPDATE draw_offers SET status = ? WHERE match_id = ? AND status = 'pending'", accept ? 'accepted' : 'declined', m.id);
      if (accept) {
        const fin = await finalizeMatchD1(this.env.DB, m.id, 0, 'agreement', Date.now());
        if (fin) { this._clearMatchRuntimeState(m.id); await this._broadcastMatch(m.id, 'match:finished'); await this._scheduleNextAlarm(); }
      } else this._sendToUser(offer.from_id, { type: 'match:draw_response', matchId: m.id, accepted: false });
      return this._send(ws, { type: 'match:draw_response', matchId: m.id, accepted: accept, self: true });
    }
    if (msg.type === 'match:resign') {
      const m = await getMatchById(this.env.DB, msg.matchId);
      if (!m || m.status !== 'active') return;
      const side = m.white_id === user.id ? 1 : (m.black_id === user.id ? -1 : 0);
      if (!side) return;
      const fin = await finalizeMatchD1(this.env.DB, m.id, -side, 'resign', Date.now());
      if (fin) {
        this._clearMatchRuntimeState(m.id);
        await this._broadcastMatch(m.id, 'match:finished');
        await this._scheduleNextAlarm();
      }
    }
  }

  async webSocketClose(ws) {
    await this._handleSocketGone(ws);
  }

  async webSocketError(ws) {
    await this._handleSocketGone(ws);
  }

  async _handleSocketGone(ws) {
    const att = this._getAttachment(ws);
    if (!att || !att.userId) return;
    // Clear attachment first so _isUserOnline doesn't count the closing socket
    this._setAttachment(ws, {});
    const uid = att.userId;

    // Check if another active socket still belongs to this user
    for (const other of this._getSockets()) {
      if (other === ws) continue;
      const oa = this._getAttachment(other);
      if (oa && oa.userId === uid) return;
    }

    this._clearUserQueues(uid);
    await this._broadcastToFriends(uid, {
      type: 'friend:presence',
      userId: uid,
      online: false
    });

    const active = await getUserActiveMatch(this.env.DB, uid);
    if (active && active.status === 'active') {
      const now = Date.now();
      this.sql.exec(
        'INSERT OR REPLACE INTO disconnects (key, match_id, user_id, since_ms) VALUES (?, ?, ?, ?)',
        `${active.id}:${uid}`, active.id, uid, now
      );
      const oppId = active.white_id === uid ? active.black_id : active.white_id;
      if (oppId) {
        this._sendToUser(oppId, {
          type: 'match:opponent_disconnected',
          matchId: active.id,
          reconnectWindowMs: RECONNECT_WINDOW_MS
        });
      }
      await this._scheduleNextAlarm();
    }
  }
}
