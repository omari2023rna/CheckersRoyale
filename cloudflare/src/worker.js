/**
 * Checkers Royale 2.0 — Cloudflare Workers Main Entry Point
 * 100% Free-Tier compatible architecture:
 *   - Cloudflare Workers (HTTP REST API + HTTPS termination)
 *   - Cloudflare D1 (permanent SQLite database)
 *   - SQLite-backed Durable Object (LobbyHubDO) for WSS WebSockets, presence, queues & Alarms
 */

import Engine from '../../shared/engine.js';
import Countries from '../../shared/countries.js';
import {
  RECOVERY_CONFIRM_TTL_MS,
  SESSION_TTL_MS,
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
  ratingForExperience
} from './glicko2.js';
import {
  ALLOWED_LANGS,
  normalizeDeviceType,
  displayNameOf,
  getUserById,
  getUserAuthByLower,
  getMatchById,
  getMatchByCode,
  getUserActiveMatch,
  getGlobalRank,
  createSession,
  resolveSession
} from './db.js';
import {
  INVITE_TTL_MS,
  COUNTRY_CHANGE_COOLDOWN_MS,
  publicUser,
  assignColors,
  serializeMatch,
  finalizeMatchD1,
  expireStaleInvitesD1,
  joinOpenPublicRoomD1
} from './core.js';

export { LobbyHubDO } from './hubDO.js';

const MAX_BODY_BYTES = 64 * 1024;
const authLimiter = createRateLimiter(60_000, 15);
const recoverLimiter = createRateLimiter(60_000, 6);
const searchLimiter = createRateLimiter(60_000, 40);
const feedbackLimiter = createRateLimiter(60_000, 10);

function getHubStub(env) {
  const id = env.LOBBY_HUB.idFromName('global');
  return env.LOBBY_HUB.get(id);
}

async function hubCall(env, path, body = {}) {
  const stub = getHubStub(env);
  const res = await stub.fetch(new Request(`https://hub.internal${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }));
  return res.json().catch(() => ({}));
}

async function getPresenceSnapshot(env) {
  const snap = await hubCall(env, '/internal/presence-snapshot', {});
  return {
    onlineSet: new Set(snap.onlineIds || []),
    deviceMap: new Map(snap.deviceTypes || []),
    disconnectSet: new Set(snap.disconnects || [])
  };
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

function extractTokenWithSource(req) {
  const h = req.headers.get('Authorization') || '';
  if (h.startsWith('Bearer ')) return { token: h.slice(7).trim(), source: 'bearer' };
  const cookies = parseCookies(req.headers.get('Cookie'));
  return { token: cookies.cr_session || '', source: 'cookie' };
}

function isSecureReq(req) {
  try {
    const url = new URL(req.url);
    return url.protocol === 'https:' || req.headers.get('X-Forwarded-Proto') === 'https';
  } catch {
    return true;
  }
}

function buildSessionCookieHeader(req, token) {
  const secure = isSecureReq(req);
  const maxAgeSec = token ? Math.floor(SESSION_TTL_MS / 1000) : 0;
  const parts = [
    `cr_session=${token ? encodeURIComponent(token) : ''}`,
    'HttpOnly',
    secure ? 'SameSite=None' : 'SameSite=Lax',
    'Path=/',
    `Max-Age=${maxAgeSec}`
  ];
  if (secure) parts.push('Secure', 'Partitioned');
  return parts.join('; ');
}

function isNativeOrigin(origin) {
  return origin === 'null' || origin.startsWith('file://') || origin.startsWith('app://') || origin === 'capacitor://localhost';
}

function buildCorsHeaders(req, env) {
  const origin = req.headers.get('Origin') || '';
  const headers = new Headers();
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'same-origin');
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (!origin) return headers;

  const allowed = String(env.ALLOWED_ORIGINS || '')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

  if (allowed.includes(origin)) {
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Access-Control-Allow-Credentials', 'true');
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  } else if (String(env.ALLOW_NATIVE_CLIENTS || 'true') !== 'false' && isNativeOrigin(origin)) {
    // Native Android WebView / Electron file:// Bearer-only CORS (never sets Allow-Credentials)
    headers.set('Access-Control-Allow-Origin', origin);
    headers.set('Vary', 'Origin');
    headers.set('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-Requested-With');
    headers.set('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
  }
  return headers;
}

function verifyCookieCsrf(req) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return true;
  if (req.headers.get('X-Requested-With') === 'CheckersRoyale') return true;
  const origin = req.headers.get('Origin');
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host.toLowerCase();
    const expectedHost = String(req.headers.get('X-Forwarded-Host') || req.headers.get('Host') || '').split(',')[0].trim().toLowerCase();
    return !!expectedHost && originHost === expectedHost;
  } catch {
    return false;
  }
}

function json(req, env, data, status = 200, extraHeaders = null) {
  const headers = buildCorsHeaders(req, env);
  headers.set('Content-Type', 'application/json; charset=utf-8');
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      headers.set(k, v);
    }
  }
  return new Response(JSON.stringify(data), { status, headers });
}

async function readJsonBody(req) {
  const contentLen = Number(req.headers.get('Content-Length') || 0);
  if (contentLen > MAX_BODY_BYTES) {
    return { tooLarge: true, data: null };
  }
  const text = await req.text();
  if (text.length > MAX_BODY_BYTES) {
    return { tooLarge: true, data: null };
  }
  if (!text) return { tooLarge: false, data: {} };
  try {
    return { tooLarge: false, data: JSON.parse(text) };
  } catch {
    return { tooLarge: false, invalid: true, data: null };
  }
}

function getClientIp(req) {
  return req.headers.get('CF-Connecting-IP') || req.headers.get('X-Forwarded-For')?.split(',')[0].trim() || 'unknown';
}

function isVisibleOnline(u, viewerId, onlineSet) {
  if (!u || !onlineSet) return false;
  if (viewerId && u.id === viewerId) return onlineSet.has(u.id);
  if (u.show_online_status === 0) return false;
  return onlineSet.has(u.id);
}

async function requireAuth(req, env) {
  const { token, source } = extractTokenWithSource(req);
  if (source === 'cookie' && token && !verifyCookieCsrf(req)) {
    return { ok: false, res: json(req, env, { error: 'Cross-origin request denied.', code: 'CSRF_DENIED' }, 403) };
  }
  const s = await resolveSession(env.DB, token, true);
  if (!s.ok) {
    return { ok: false, res: json(req, env, { error: 'Authentication required', code: s.code }, 401) };
  }
  return { ok: true, user: s.user, tokenHash: s.tokenHash, deviceType: s.deviceType };
}

export async function handleRequest(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  const method = request.method.toUpperCase();
  const db = env.DB;

  // WebSocket Upgrade (/ws) -> forward straight to single SQLite-backed LobbyHubDO
  if (path === '/ws') {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') {
      return json(request, env, { error: 'Expected WebSocket upgrade' }, 426);
    }
    return getHubStub(env).fetch(request);
  }

  // CORS Preflight for /api/*
  if (method === 'OPTIONS' && path.startsWith('/api/')) {
    return new Response(null, { status: 204, headers: buildCorsHeaders(request, env) });
  }

  if (!path.startsWith('/api/')) {
    return json(request, env, { ok: true, service: 'Checkers Royale 2.0 Cloudflare Server', version: Engine.APP_VERSION }, 200);
  }

  try {
    // Health
    if (method === 'GET' && path === '/api/health') {
      return json(request, env, {
        ok: true,
        version: Engine.APP_VERSION,
        runtime: 'cloudflare-workers',
        env: env.APP_ENV || 'production',
        registrationFlow: 'placement-then-country',
        time: Date.now()
      });
    }

    // Parse body safely for mutations
    let body = {};
    if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(method)) {
      const parsed = await readJsonBody(request);
      if (parsed.tooLarge) return json(request, env, { error: 'Request body too large.' }, 413);
      if (parsed.invalid) return json(request, env, { error: 'Malformed JSON body.' }, 400);
      body = parsed.data || {};
    }

    const ip = getClientIp(request);

    // ---------------- AUTH ----------------
    if (method === 'POST' && path === '/api/auth/register') {
      if (!authLimiter(`reg:${ip}`)) {
        return json(request, env, { error: 'Too many attempts. Please wait a moment.' }, 429);
      }
      const { username, password, deviceLabel, deviceType, country, lang } = body;
      if (!isValidUsername(username)) {
        return json(request, env, { error: 'Username must be 3-20 letters, numbers, or underscores.' }, 400);
      }
      if (!isValidPassword(password)) {
        return json(request, env, { error: 'Password must be at least 8 characters.' }, 400);
      }
      let countryCode = null;
      if (country !== undefined && country !== null && String(country).trim() !== '') {
        countryCode = Countries.normalizeCode(country);
        if (!countryCode) {
          return json(request, env, { error: 'Invalid country code.', code: 'INVALID_COUNTRY' }, 400);
        }
      }
      const prefLang = ALLOWED_LANGS.has(lang) ? lang : 'en';
      const cleanName = username.trim();
      const lower = cleanName.toLowerCase();
      if (await getUserAuthByLower(db, lower)) {
        return json(request, env, { error: 'Unable to create account with that username.' }, 409);
      }
      try {
        const pwHash = await hashPassword(password);
        const recoveryCode = generateRecoveryCode();
        const recoveryHash = await sha256(normalizeRecoveryCode(recoveryCode));
        const now = Date.now();
        const ins = await db
          .prepare(
            'INSERT INTO users (username, display_name, username_lower, password_hash, recovery_hash, is_guest, elo, rating_rd, rating_vol, needs_placement, show_in_suggestions, country_code, country_changed_at, preferred_lang, wins, losses, draws, created_at, last_seen) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, 1, 1, ?, NULL, ?, 0, 0, 0, ?, ?)'
          )
          .bind(cleanName, cleanName, lower, pwHash, recoveryHash, MIN_RATING, DEFAULT_RD, DEFAULT_VOLATILITY, countryCode, prefLang, now, now)
          .run();
        const userId = Number(ins.meta.last_row_id);
        const { token } = await createSession(db, userId, deviceLabel || 'web', deviceType);
        const user = await getUserById(db, userId);
        return json(request, env, {
          token,
          user: await publicUser(db, user, userId, new Set()),
          recoveryCode,
          needsPlacement: true
        }, 201, { 'Set-Cookie': buildSessionCookieHeader(request, token) });
      } catch {
        return json(request, env, { error: 'Unable to create account with that username.' }, 409);
      }
    }

    if (method === 'POST' && path === '/api/auth/login') {
      const { username, password, deviceLabel, deviceType } = body;
      const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
      if (!authLimiter(`login:${ip}:${lower}`) || !authLimiter(`login:${ip}`)) {
        return json(request, env, { error: 'Too many login attempts. Please try again later.' }, 429);
      }
      const user = lower ? await getUserAuthByLower(db, lower) : null;
      const valid = user && !user.is_guest && await verifyPassword(password || '', user.password_hash);
      if (!valid) return json(request, env, { error: 'Invalid credentials.' }, 401);
      const { token } = await createSession(db, user.id, deviceLabel || 'web', deviceType);
      await db.prepare('UPDATE users SET last_seen = ? WHERE id = ?').bind(Date.now(), user.id).run();
      const presence = await getPresenceSnapshot(env);
      const active = await getUserActiveMatch(db, user.id);
      const fresh = await getUserById(db, user.id);
      return json(request, env, {
        token,
        user: await publicUser(db, fresh, user.id, presence.onlineSet),
        activeMatch: active ? await serializeMatch(db, active, true, presence) : null
      }, 200, { 'Set-Cookie': buildSessionCookieHeader(request, token) });
    }

    if (method === 'POST' && path === '/api/auth/guest') {
      if (!authLimiter(`guest:${ip}`)) {
        return json(request, env, { error: 'Too many requests.' }, 429);
      }
      let name = generateGuestUsername();
      for (let i = 0; i < 8; i++) {
        if (!await getUserAuthByLower(db, name.toLowerCase())) break;
        name = generateGuestUsername();
      }
      const now = Date.now();
      const randomPwHash = await hashPassword(generateSessionToken());
      const ins = await db
        .prepare(
          'INSERT INTO users (username, display_name, username_lower, password_hash, recovery_hash, is_guest, elo, wins, losses, draws, created_at, last_seen) VALUES (?, ?, ?, ?, NULL, 1, 0, 0, 0, 0, ?, ?)'
        )
        .bind(name, name, name.toLowerCase(), randomPwHash, now, now)
        .run();
      const userId = Number(ins.meta.last_row_id);
      const { token } = await createSession(db, userId, body.deviceLabel || 'guest', body.deviceType);
      const fresh = await getUserById(db, userId);
      return json(request, env, {
        token,
        user: await publicUser(db, fresh, userId, new Set())
      }, 201, { 'Set-Cookie': buildSessionCookieHeader(request, token) });
    }

    if (method === 'POST' && path === '/api/auth/logout') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      await db.prepare('UPDATE sessions SET revoked = 1 WHERE token_hash = ?').bind(auth.tokenHash).run();
      await hubCall(env, '/internal/queue-clear', { userId: auth.user.id, closeSockets: false });
      return json(request, env, { ok: true }, 200, { 'Set-Cookie': buildSessionCookieHeader(request, '') });
    }

    if (method === 'GET' && path === '/api/auth/me') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const presence = await getPresenceSnapshot(env);
      const active = await getUserActiveMatch(db, auth.user.id);
      const qState = await hubCall(env, '/internal/queue-state', { userId: auth.user.id });
      return json(request, env, {
        user: await publicUser(db, auth.user, auth.user.id, presence.onlineSet),
        activeMatch: active ? await serializeMatch(db, active, true, presence) : null,
        inQueue: !!qState.inQueue,
        inCasualQueue: !!qState.inCasualQueue,
        seekingRoom: !!qState.seekingRoom
      });
    }

    if (method === 'POST' && path === '/api/auth/placement') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests do not have competitive ratings.' }, 403);
      const { experienceLevel } = body;
      if (!isValidExperienceLevel(experienceLevel)) {
        return json(request, env, { error: 'Invalid experience selection.', code: 'INVALID_EXPERIENCE' }, 400);
      }
      const initialRating = ratingForExperience(experienceLevel);
      const upd = await db
        .prepare(`
          UPDATE users
          SET elo = ?, rating_rd = ?, rating_vol = ?, experience_level = ?, experience_set_at = ?, needs_placement = 0
          WHERE id = ? AND is_guest = 0 AND needs_placement = 1 AND experience_level IS NULL
        `)
        .bind(initialRating, DEFAULT_RD, DEFAULT_VOLATILITY, experienceLevel, Date.now(), auth.user.id)
        .run();
      if ((upd.meta?.changes || 0) !== 1) {
        return json(request, env, { error: 'Experience level has already been set for this account.', code: 'PLACEMENT_ALREADY_SET' }, 409);
      }
      const fresh = await getUserById(db, auth.user.id);
      return json(request, env, { ok: true, user: await publicUser(db, fresh, auth.user.id, new Set()) });
    }

    if (method === 'PATCH' && path === '/api/auth/privacy') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot change privacy settings.' }, 403);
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
      if (!updates.length) return json(request, env, { error: 'Invalid privacy setting.' }, 400);
      params.push(auth.user.id);
      await db.prepare(`UPDATE users SET ${updates.join(', ')} WHERE id = ?`).bind(...params).run();
      const presence = await getPresenceSnapshot(env);
      if (onlineStatusChanged) {
        await hubCall(env, '/internal/broadcast-friends', {
          userId: auth.user.id,
          payload: {
            type: 'friend:presence',
            userId: auth.user.id,
            online: newOnlineSetting ? presence.onlineSet.has(auth.user.id) : false
          }
        });
      }
      const fresh = await getUserById(db, auth.user.id);
      return json(request, env, { ok: true, user: await publicUser(db, fresh, auth.user.id, presence.onlineSet) });
    }

    if (method === 'PATCH' && path === '/api/auth/language') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (!ALLOWED_LANGS.has(body.lang)) return json(request, env, { error: 'Invalid language.' }, 400);
      await db.prepare('UPDATE users SET preferred_lang = ? WHERE id = ?').bind(body.lang, auth.user.id).run();
      const fresh = await getUserById(db, auth.user.id);
      return json(request, env, { ok: true, user: await publicUser(db, fresh, auth.user.id, new Set()) });
    }

    if (method === 'PATCH' && path === '/api/auth/display-name') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot change display name.' }, 403);
      if (!isValidDisplayName(body.displayName)) {
        return json(request, env, { error: 'Display name must be 1-30 characters without HTML or control characters.' }, 400);
      }
      const clean = normalizeDisplayName(body.displayName);
      await db.prepare('UPDATE users SET display_name = ? WHERE id = ? AND is_guest = 0').bind(clean, auth.user.id).run();
      await hubCall(env, '/internal/broadcast-friends', { userId: auth.user.id, payload: { type: 'friends:updated' } });
      const fresh = await getUserById(db, auth.user.id);
      return json(request, env, { ok: true, user: await publicUser(db, fresh, auth.user.id, new Set()) });
    }

    if (method === 'PATCH' && path === '/api/auth/country') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot set a country.' }, 403);
      const raw = body.country;
      if (raw === undefined || raw === null || String(raw).trim() === '') {
        return json(request, env, { error: 'Country cannot be empty.', code: 'COUNTRY_REQUIRED' }, 400);
      }
      const code = Countries.normalizeCode(raw);
      if (!code) {
        return json(request, env, { error: 'Invalid country code.', code: 'INVALID_COUNTRY' }, 400);
      }
      try {
        const now = Date.now();
        const cutoff = now - COUNTRY_CHANGE_COOLDOWN_MS;
        const upd = await db
          .prepare(`
            UPDATE users
            SET country_code = ?,
                country_changed_at = CASE WHEN country_code IS NULL THEN NULL ELSE ? END
            WHERE id = ? AND is_guest = 0
              AND (country_code IS NULL OR country_changed_at IS NULL OR country_changed_at <= ?)
              AND (country_code IS NULL OR country_code != ?)
          `)
          .bind(code, now, auth.user.id, cutoff, code)
          .run();
        const changes = upd && upd.meta && typeof upd.meta.changes === 'number' ? upd.meta.changes : 0;
        if (changes !== 1) {
          const cur = await getUserById(db, auth.user.id);
          if (!cur) return json(request, env, { error: 'Account not found.' }, 404);
          if (Countries.normalizeCode(cur.country_code) === code) {
            return json(request, env, { error: 'This is already your current country.', code: 'COUNTRY_UNCHANGED' }, 400);
          }
          const changedAt = (typeof cur.country_changed_at === 'number' && Number.isFinite(cur.country_changed_at)) ? cur.country_changed_at : null;
          if (changedAt && changedAt + COUNTRY_CHANGE_COOLDOWN_MS > now) {
            const nextAt = changedAt + COUNTRY_CHANGE_COOLDOWN_MS;
            return json(request, env, {
              error: 'Country can only be changed once every 30 days.',
              code: 'COUNTRY_COOLDOWN',
              countryChangedAt: changedAt,
              nextCountryChangeAt: nextAt,
              remainingMs: Math.max(0, nextAt - now),
              serverNow: now
            }, 429);
          }
          return json(request, env, { error: 'Failed to update country.', code: 'COUNTRY_UPDATE_FAILED' }, 500);
        }
        await hubCall(env, '/internal/broadcast-friends', { userId: auth.user.id, payload: { type: 'friends:updated' } });
        const fresh = await getUserById(db, auth.user.id);
        return json(request, env, { ok: true, user: await publicUser(db, fresh, auth.user.id, new Set()) });
      } catch {
        return json(request, env, { error: 'Failed to update country.', code: 'COUNTRY_UPDATE_FAILED' }, 500);
      }
    }

    if (method === 'GET' && path === '/api/auth/sessions') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests do not have saved sessions.' }, 403);
      const res = await db
        .prepare('SELECT token_hash, device_label, device_type, created_at, expires_at FROM sessions WHERE user_id = ? AND revoked = 0 AND expires_at > ? ORDER BY created_at DESC')
        .bind(auth.user.id, Date.now())
        .all();
      const sessions = [];
      for (const r of (res.results || [])) {
        sessions.push({
          id: (await sha256('sess-view:' + r.token_hash)).slice(0, 12),
          deviceLabel: r.device_label || 'web',
          deviceType: normalizeDeviceType(r.device_type),
          createdAt: r.created_at,
          expiresAt: r.expires_at,
          isCurrent: r.token_hash === auth.tokenHash
        });
      }
      return json(request, env, { sessions });
    }

    if (method === 'POST' && path === '/api/auth/sessions/revoke-others') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests do not have saved sessions.' }, 403);
      const info = await db
        .prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ? AND token_hash != ? AND revoked = 0')
        .bind(auth.user.id, auth.tokenHash)
        .run();
      await hubCall(env, '/internal/revoke-other-sessions', { userId: auth.user.id, keepTokenHash: auth.tokenHash });
      return json(request, env, { ok: true, revokedCount: info.meta?.changes || 0 });
    }

    if (method === 'POST' && path === '/api/auth/change-password') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot change passwords.' }, 403);
      const { currentPassword, newPassword, confirmPassword, deviceLabel, deviceType } = body;
      if (!isValidPassword(newPassword)) return json(request, env, { error: 'Password must be at least 8 characters.' }, 400);
      if (confirmPassword !== undefined && confirmPassword !== newPassword) {
        return json(request, env, { error: 'New passwords do not match.' }, 400);
      }
      const full = await getUserAuthByLower(db, auth.user.username_lower);
      if (!full || !await verifyPassword(currentPassword || '', full.password_hash)) {
        return json(request, env, { error: 'Invalid credentials.' }, 401);
      }
      const newHash = await hashPassword(newPassword);
      await db.batch([
        db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').bind(newHash, auth.user.id),
        db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').bind(auth.user.id)
      ]);
      await hubCall(env, '/internal/queue-clear', { userId: auth.user.id, closeSockets: true, revokeCode: 'SESSION_REVOKED' });
      const { token } = await createSession(db, auth.user.id, deviceLabel || 'web', deviceType);
      return json(request, env, { ok: true, token }, 200, { 'Set-Cookie': buildSessionCookieHeader(request, token) });
    }

    if (method === 'POST' && path === '/api/auth/recovery/regenerate') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests do not have recovery codes.' }, 403);
      if (!authLimiter(`regrec:${ip}:${auth.user.id}`)) {
        return json(request, env, { error: 'Too many requests. Please try again later.' }, 429);
      }
      const full = await getUserAuthByLower(db, auth.user.username_lower);
      if (!full || !await verifyPassword(body.currentPassword || '', full.password_hash)) {
        return json(request, env, { error: 'Invalid credentials.' }, 401);
      }
      const newCode = generateRecoveryCode();
      const newHash = await sha256(normalizeRecoveryCode(newCode));
      await db.batch([
        db.prepare('UPDATE users SET recovery_hash = ? WHERE id = ? AND is_guest = 0').bind(newHash, auth.user.id),
        db.prepare('DELETE FROM recovery_pending WHERE user_id = ?').bind(auth.user.id)
      ]);
      return json(request, env, { ok: true, recoveryCode: newCode });
    }

    if (method === 'POST' && path === '/api/auth/recover') {
      const { username, recoveryCode, newPassword } = body;
      const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
      if (!recoverLimiter(`rec:${ip}`) || !recoverLimiter(`rec:${lower}`)) {
        return json(request, env, { error: 'Too many recovery attempts. Please wait.' }, 429);
      }
      if (!isValidPassword(newPassword)) {
        return json(request, env, { error: 'Password must be at least 8 characters.' }, 400);
      }
      const user = lower ? await getUserAuthByLower(db, lower) : null;
      const providedHash = await sha256(normalizeRecoveryCode(recoveryCode || ''));
      if (!user || user.is_guest || !user.recovery_hash || !safeEqualHex(providedHash, user.recovery_hash)) {
        return json(request, env, { error: 'Invalid recovery details.' }, 401);
      }
      const confirmToken = generateSessionToken();
      const newRecoveryCode = generateRecoveryCode();
      const newPasswordHash = await hashPassword(newPassword);
      const newRecoveryHash = await sha256(normalizeRecoveryCode(newRecoveryCode));
      const confirmTokenHash = await sha256(confirmToken);
      const expiresAt = Date.now() + RECOVERY_CONFIRM_TTL_MS;
      await db
        .prepare(`
          INSERT INTO recovery_pending (user_id, confirm_token_hash, new_password_hash, new_recovery_hash, expires_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(user_id) DO UPDATE SET
            confirm_token_hash = excluded.confirm_token_hash,
            new_password_hash = excluded.new_password_hash,
            new_recovery_hash = excluded.new_recovery_hash,
            expires_at = excluded.expires_at
        `)
        .bind(user.id, confirmTokenHash, newPasswordHash, newRecoveryHash, expiresAt)
        .run();
      return json(request, env, { confirmToken, newRecoveryCode, expiresAt });
    }

    if (method === 'POST' && path === '/api/auth/recover/confirm') {
      const { username, confirmToken, deviceLabel, deviceType } = body;
      const lower = typeof username === 'string' ? username.trim().toLowerCase() : '';
      const user = lower ? await getUserAuthByLower(db, lower) : null;
      if (!user || !confirmToken) return json(request, env, { error: 'Invalid confirmation token.' }, 401);
      const pend = await db.prepare('SELECT * FROM recovery_pending WHERE user_id = ?').bind(user.id).first();
      const providedHash = await sha256(confirmToken);
      if (!pend || pend.expires_at < Date.now() || !safeEqualHex(providedHash, pend.confirm_token_hash)) {
        return json(request, env, { error: 'Recovery confirmation expired or invalid.' }, 401);
      }
      await db.batch([
        db.prepare('UPDATE users SET password_hash = ?, recovery_hash = ? WHERE id = ?').bind(pend.new_password_hash, pend.new_recovery_hash, user.id),
        db.prepare('DELETE FROM recovery_pending WHERE user_id = ?').bind(user.id),
        db.prepare('UPDATE sessions SET revoked = 1 WHERE user_id = ?').bind(user.id)
      ]);
      await hubCall(env, '/internal/queue-clear', { userId: user.id, closeSockets: true, revokeCode: 'SESSION_REVOKED' });
      const { token } = await createSession(db, user.id, deviceLabel || 'web', deviceType);
      const fresh = await getUserById(db, user.id);
      return json(request, env, {
        ok: true,
        token,
        user: await publicUser(db, fresh, user.id, new Set())
      }, 200, { 'Set-Cookie': buildSessionCookieHeader(request, token) });
    }

    if (method === 'DELETE' && path === '/api/auth/account') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests do not have a registered account to delete.' }, 403);
      const uid = auth.user.id;
      const frRes = await db
        .prepare('SELECT DISTINCT CASE WHEN user_id = ? THEN friend_id ELSE user_id END AS fid FROM friends WHERE user_id = ? OR friend_id = ?')
        .bind(uid, uid, uid)
        .all();
      const friendIds = (frRes.results || []).map(r => r.fid).filter(id => id && id !== uid);

      const active = await getUserActiveMatch(db, uid);
      if (active && active.status === 'active') {
        const winnerSide = active.white_id === uid ? -1 : 1;
        const fin = await finalizeMatchD1(db, active.id, winnerSide, 'resign', Date.now());
        if (fin) await hubCall(env, '/internal/broadcast-match', { matchId: active.id, event: 'match:finished' });
      }

      const batchRes = await db.batch([
        db.prepare("UPDATE matches SET status = 'cancelled' WHERE host_id = ? AND status = 'waiting'").bind(uid),
        db.prepare('DELETE FROM invites WHERE from_id = ? OR to_id = ?').bind(uid, uid),
        db.prepare("UPDATE matches SET white_id = NULL, white_name = 'Deleted User' WHERE white_id = ?").bind(uid),
        db.prepare("UPDATE matches SET black_id = NULL, black_name = 'Deleted User' WHERE black_id = ?").bind(uid),
        db.prepare('UPDATE matches SET host_id = NULL WHERE host_id = ?').bind(uid),
        db.prepare('DELETE FROM rating_history WHERE user_id = ?').bind(uid),
        db.prepare('DELETE FROM friends WHERE user_id = ? OR friend_id = ?').bind(uid, uid),
        db.prepare('DELETE FROM blocks WHERE user_id = ? OR blocked_id = ?').bind(uid, uid),
        db.prepare('DELETE FROM recovery_pending WHERE user_id = ?').bind(uid),
        db.prepare('UPDATE translation_feedback SET user_id = NULL WHERE user_id = ?').bind(uid),
        db.prepare('DELETE FROM sessions WHERE user_id = ?').bind(uid),
        db.prepare('DELETE FROM users WHERE id = ? AND is_guest = 0').bind(uid)
      ]);
      const delChanges = batchRes[batchRes.length - 1]?.meta?.changes || 0;
      if (delChanges !== 1) return json(request, env, { error: 'Account not found.' }, 404);

      await hubCall(env, '/internal/queue-clear', { userId: uid, closeSockets: true, revokeCode: 'ACCOUNT_DELETED' });
      if (friendIds.length) {
        await hubCall(env, '/internal/send-many', { userIds: friendIds, payload: { type: 'friends:updated' } });
      }
      return json(request, env, { ok: true, message: 'Your account has been permanently deleted.' }, 200, {
        'Set-Cookie': buildSessionCookieHeader(request, '')
      });
    }

    // ---------------- FEEDBACK (API kept for backwards compatibility) ----------------
    if (method === 'POST' && path === '/api/feedback/translation') {
      if (!feedbackLimiter(`tf:${ip}`)) {
        return json(request, env, { error: 'Too many feedback submissions. Please wait a moment.' }, 429);
      }
      const rawLang = typeof body.lang === 'string' ? body.lang.trim() : '';
      if (!ALLOWED_LANGS.has(rawLang)) return json(request, env, { error: 'Invalid language.' }, 400);
      const targetText = typeof body.targetText === 'string' ? body.targetText.replace(/\s+/g, ' ').trim() : '';
      const description = typeof body.description === 'string' ? body.description.replace(/\s+/g, ' ').trim() : '';
      if (!targetText || targetText.length > 300 || /[\x00-\x1F\x7F]/.test(targetText)) {
        return json(request, env, { error: 'Please enter the text that has a translation issue (1-300 characters).' }, 400);
      }
      if (description.length < 3 || description.length > 1000 || /[\x00-\x1F\x7F]/.test(description)) {
        return json(request, env, { error: 'Please describe the translation issue (3-1000 characters).' }, 400);
      }
      const { token } = extractTokenWithSource(request);
      const sess = token ? await resolveSession(db, token, false) : { ok: false };
      const uid = sess.ok && sess.user && !sess.user.is_guest ? sess.user.id : null;
      const ins = await db
        .prepare('INSERT INTO translation_feedback (user_id, lang, target_text, description, created_at) VALUES (?, ?, ?, ?, ?)')
        .bind(uid, rawLang, targetText, description, Date.now())
        .run();
      return json(request, env, { ok: true, id: Number(ins.meta.last_row_id) }, 201);
    }

    // ---------------- LEADERBOARD / PROFILE / HISTORY ----------------
    if (method === 'GET' && path === '/api/leaderboard') {
      const rawLimit = Number(url.searchParams.get('limit'));
      const limit = Number.isInteger(rawLimit) && rawLimit >= 1 ? Math.min(100, rawLimit) : 100;
      const rowsRes = await db
        .prepare('SELECT id, username, display_name, is_guest, elo, wins, losses, draws, country_code, show_online_status FROM users WHERE is_guest = 0 AND needs_placement = 0 ORDER BY elo DESC, wins DESC, created_at ASC LIMIT ?')
        .bind(limit)
        .all();
      const totalRow = await db.prepare('SELECT COUNT(*) AS cnt FROM users WHERE is_guest = 0 AND needs_placement = 0').first();
      const { token } = extractTokenWithSource(request);
      const sess = token ? await resolveSession(db, token, false) : { ok: false };
      const viewerId = sess.ok && sess.user ? sess.user.id : null;
      const viewerUser = sess.ok ? sess.user : null;
      const presence = await getPresenceSnapshot(env);

      const leaderboard = (rowsRes.results || []).map((r, i) => ({
        id: r.id,
        rank: i + 1,
        username: r.username,
        displayName: displayNameOf(r),
        country: Countries.normalizeCode(r.country_code),
        elo: r.elo,
        wins: r.wins,
        losses: r.losses,
        draws: r.draws,
        online: isVisibleOnline(r, viewerId, presence.onlineSet)
      }));

      let myRank = null;
      if (viewerUser && !viewerUser.is_guest && !viewerUser.needs_placement) {
        const rk = await getGlobalRank(db, viewerUser);
        myRank = {
          id: viewerUser.id,
          rank: rk,
          username: viewerUser.username,
          displayName: displayNameOf(viewerUser),
          country: Countries.normalizeCode(viewerUser.country_code),
          elo: viewerUser.elo,
          wins: viewerUser.wins,
          losses: viewerUser.losses,
          draws: viewerUser.draws,
          online: isVisibleOnline(viewerUser, viewerId, presence.onlineSet),
          inTop100: leaderboard.some(item => item.id === viewerUser.id)
        };
      }
      return json(request, env, { leaderboard, totalPlayers: totalRow ? Number(totalRow.cnt) : leaderboard.length, myRank });
    }

    if (method === 'GET' && path === '/api/rating-history') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const res = await db
        .prepare(`
          SELECT match_id, elo_before, elo_after, elo_delta, rd_before, rd_after, vol_before, vol_after, opponent_id, opponent_elo_before, result, created_at
          FROM rating_history WHERE user_id = ? ORDER BY created_at DESC LIMIT 50
        `)
        .bind(auth.user.id)
        .all();
      return json(request, env, { history: res.results || [] });
    }

    if (method === 'GET' && path.startsWith('/api/profile/')) {
      const lower = decodeURIComponent(path.slice('/api/profile/'.length)).trim().toLowerCase();
      const u = await getUserAuthByLower(db, lower);
      if (!u || u.is_guest) return json(request, env, { error: 'Player not found.' }, 404);
      const recentRes = await db
        .prepare(`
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
        `)
        .bind(u.id, u.id)
        .all();

      const { token } = extractTokenWithSource(request);
      const sess = token ? await resolveSession(db, token, false) : { ok: false };
      const viewerId = sess.ok && sess.user ? sess.user.id : null;
      const presence = await getPresenceSnapshot(env);
      const pub = await publicUser(db, u, viewerId, presence.onlineSet);
      const totalMatches = (Number(pub.wins) || 0) + (Number(pub.losses) || 0) + (Number(pub.draws) || 0);
      const winRate = totalMatches > 0 ? Math.round(((Number(pub.wins) || 0) / totalMatches) * 100) : 0;
      const isSelf = !!(viewerId && viewerId === u.id);
      let isFriend = false;
      let pendingInvite = null;
      if (viewerId && !isSelf) {
        const fRow = await db.prepare('SELECT status FROM friends WHERE user_id = ? AND friend_id = ?').bind(viewerId, u.id).first();
        isFriend = !!(fRow && fRow.status === 'accepted');
        if (isFriend) {
          await expireStaleInvitesD1(db, Date.now());
          const outInv = await db
            .prepare("SELECT id, expires_at FROM invites WHERE from_id = ? AND to_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
            .bind(viewerId, u.id)
            .first();
          if (outInv) {
            pendingInvite = { id: outInv.id, direction: 'out', expiresAt: outInv.expires_at };
          } else {
            const inInv = await db
              .prepare("SELECT id, expires_at FROM invites WHERE from_id = ? AND to_id = ? AND status = 'pending' ORDER BY created_at DESC LIMIT 1")
              .bind(u.id, viewerId)
              .first();
            if (inInv) pendingInvite = { id: inInv.id, direction: 'in', expiresAt: inInv.expires_at };
          }
        }
      }
      return json(request, env, {
        profile: { ...pub, totalMatches, winRate, isSelf, isFriend, pendingInvite },
        recentMatches: recentRes.results || []
      });
    }

    if (method === 'GET' && path === '/api/history') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const res = await db
        .prepare(`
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
        `)
        .bind(auth.user.id, auth.user.id)
        .all();
      return json(request, env, { matches: res.results || [] });
    }

    // ---------------- FRIENDS ----------------
    if (method === 'GET' && path === '/api/friends') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      await hubCall(env, '/internal/expire-invites', {});
      const presence = await getPresenceSnapshot(env);

      const accRes = await db
        .prepare(`
          SELECT u.id, u.username, u.display_name, u.is_guest, u.elo, u.needs_placement, u.show_in_suggestions, u.show_online_status, u.allow_friend_requests, u.country_code, u.wins, u.losses, u.draws, u.created_at
          FROM friends f
          JOIN users u ON u.id = f.friend_id
          WHERE f.user_id = ? AND f.status = 'accepted'
          ORDER BY u.username_lower ASC
        `)
        .bind(auth.user.id)
        .all();
      const friends = [];
      const seenFriendIds = new Set();
      for (const r of (accRes.results || [])) {
        if (seenFriendIds.has(r.id)) continue;
        seenFriendIds.add(r.id);
        friends.push(await publicUser(db, r, auth.user.id, presence.onlineSet));
      }

      const inRes = await db
        .prepare(`
          SELECT u.id, u.username, u.display_name, u.elo, u.country_code, f.created_at
          FROM friends f JOIN users u ON u.id = f.user_id
          WHERE f.friend_id = ? AND f.status = 'pending' AND f.requester_id = f.user_id
        `)
        .bind(auth.user.id)
        .all();
      const incoming = (inRes.results || []).map(u => ({ ...u, displayName: displayNameOf(u), country: Countries.normalizeCode(u.country_code) }));

      const outRes = await db
        .prepare(`
          SELECT u.id, u.username, u.display_name, u.elo, u.country_code, f.created_at
          FROM friends f JOIN users u ON u.id = f.friend_id
          WHERE f.user_id = ? AND f.status = 'pending' AND f.requester_id = f.user_id
        `)
        .bind(auth.user.id)
        .all();
      const outgoing = (outRes.results || []).map(u => ({ ...u, displayName: displayNameOf(u), country: Countries.normalizeCode(u.country_code) }));

      const outInvRes = await db
        .prepare("SELECT id, to_id, match_id, room_code, time_minutes, color_pref, status, expires_at, created_at FROM invites WHERE from_id = ? AND status = 'pending' ORDER BY created_at DESC")
        .bind(auth.user.id)
        .all();

      const inInvRes = await db
        .prepare(`
          SELECT i.id, i.from_id, u.username AS from_username, u.country_code AS from_country,
                 COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS from_display_name,
                 i.match_id, i.room_code, i.time_minutes, i.color_pref, i.status, i.expires_at, i.created_at
          FROM invites i JOIN users u ON u.id = i.from_id
          WHERE i.to_id = ? AND i.status = 'pending' ORDER BY i.created_at DESC
        `)
        .bind(auth.user.id)
        .all();

      return json(request, env, {
        friends,
        incoming,
        outgoing,
        outgoingInvites: outInvRes.results || [],
        incomingInvites: inInvRes.results || []
      });
    }

    if (method === 'GET' && path === '/api/friends/suggestions') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { suggestions: [] });
      const res = await db
        .prepare(`
          SELECT c.id, c.username, c.display_name, c.is_guest, c.elo, c.needs_placement, c.show_in_suggestions, c.country_code, c.wins, c.losses, c.draws, c.created_at,
                 COUNT(DISTINCT b.id) AS mutual_count,
                 MIN(COALESCE(NULLIF(TRIM(b.display_name), ''), b.username)) AS mutual_friend_name
          FROM friends f1
          JOIN users b ON b.id = f1.friend_id AND b.is_guest = 0
          JOIN friends f2 ON f2.user_id = b.id AND f2.status = 'accepted'
          JOIN users c ON c.id = f2.friend_id
          WHERE f1.user_id = ? AND f1.status = 'accepted' AND c.id != ? AND c.is_guest = 0
            AND NOT EXISTS (SELECT 1 FROM friends rel WHERE (rel.user_id = ? AND rel.friend_id = c.id) OR (rel.user_id = c.id AND rel.friend_id = ?))
            AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE (bl.user_id = ? AND bl.blocked_id = c.id) OR (bl.user_id = c.id AND bl.blocked_id = ?))
          GROUP BY c.id ORDER BY mutual_count DESC, c.username_lower ASC LIMIT 25
        `)
        .bind(auth.user.id, auth.user.id, auth.user.id, auth.user.id, auth.user.id, auth.user.id)
        .all();
      const suggestions = [];
      for (const r of (res.results || [])) {
        const pu = await publicUser(db, r);
        pu.mutualCount = Number(r.mutual_count) || 1;
        pu.mutualFriendName = r.mutual_friend_name || '';
        suggestions.push(pu);
      }
      return json(request, env, { suggestions });
    }

    if (method === 'GET' && path === '/api/friends/search') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (!searchLimiter(`srch:${auth.user.id}`)) {
        return json(request, env, { error: 'Too many search requests. Please wait a moment.' }, 429);
      }
      const rawQ = String(url.searchParams.get('q') || '').trim().replace(/^@+/, '').toLowerCase();
      if (rawQ.length < 2) return json(request, env, { users: [] });
      const res = await db
        .prepare(`
          SELECT u.id, u.username, u.display_name, u.is_guest, u.elo, u.needs_placement, u.show_in_suggestions, u.country_code, u.wins, u.losses, u.draws, u.created_at
          FROM users u
          WHERE u.is_guest = 0 AND u.id != ? AND u.username_lower LIKE ?
            AND NOT EXISTS (SELECT 1 FROM blocks bl WHERE (bl.user_id = ? AND bl.blocked_id = u.id) OR (bl.user_id = u.id AND bl.blocked_id = ?))
          ORDER BY u.username_lower ASC LIMIT 15
        `)
        .bind(auth.user.id, `%${rawQ}%`, auth.user.id, auth.user.id)
        .all();
      const users = [];
      for (const r of (res.results || [])) {
        const pu = await publicUser(db, r);
        const rel = await db
          .prepare('SELECT user_id, friend_id, status, requester_id FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)')
          .bind(auth.user.id, r.id, r.id, auth.user.id)
          .first();
        if (!rel) pu.relation = 'none';
        else if (rel.status === 'accepted') pu.relation = 'friends';
        else if (rel.requester_id === auth.user.id || rel.user_id === auth.user.id) pu.relation = 'pending_out';
        else pu.relation = 'pending_in';
        users.push(pu);
      }
      return json(request, env, { users });
    }

    if (method === 'POST' && path === '/api/friends/request') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot use friends.' }, 403);
      const lower = String(body.username || '').trim().replace(/^@+/, '').toLowerCase();
      const target = await getUserAuthByLower(db, lower);
      if (!target || target.is_guest) return json(request, env, { error: 'Player not found.' }, 404);
      if (target.id === auth.user.id) return json(request, env, { error: 'Cannot add yourself.' }, 400);

      const blocked = await db
        .prepare('SELECT 1 FROM blocks WHERE (user_id = ? AND blocked_id = ?) OR (user_id = ? AND blocked_id = ?)')
        .bind(auth.user.id, target.id, target.id, auth.user.id)
        .first();
      if (blocked) return json(request, env, { error: 'Cannot send friend request to this user.' }, 403);

      const existing = await db
        .prepare('SELECT * FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)')
        .bind(auth.user.id, target.id, target.id, auth.user.id)
        .first();
      const now = Date.now();
      if (existing) {
        if (existing.status === 'accepted') return json(request, env, { error: 'Already friends.' }, 409);
        if (existing.user_id === target.id && existing.friend_id === auth.user.id) {
          await db.batch([
            db.prepare("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?").bind(target.id, auth.user.id),
            db.prepare("INSERT OR IGNORE INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'accepted', ?, ?)").bind(auth.user.id, target.id, target.id, now)
          ]);
          const pubReq = await publicUser(db, auth.user);
          await hubCall(env, '/internal/send', { userId: target.id, payload: { type: 'friend:accepted', user: pubReq } });
          await hubCall(env, '/internal/send-many', { userIds: [target.id, auth.user.id], payload: { type: 'friends:updated' } });
          return json(request, env, { ok: true, status: 'accepted', mutualAccepted: true }, 200);
        }
        return json(request, env, { error: 'Friend request already exists.' }, 409);
      }

      if (target.allow_friend_requests === 0) {
        return json(request, env, { error: 'This player is not accepting friend requests.', code: 'FRIEND_REQUESTS_DISABLED' }, 403);
      }
      await db
        .prepare("INSERT INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'pending', ?, ?)")
        .bind(auth.user.id, target.id, auth.user.id, now)
        .run();
      await hubCall(env, '/internal/send', {
        userId: target.id,
        payload: { type: 'friend:request', from: { id: auth.user.id, username: auth.user.username, displayName: displayNameOf(auth.user) } }
      });
      await hubCall(env, '/internal/send-many', { userIds: [target.id, auth.user.id], payload: { type: 'friends:updated' } });
      return json(request, env, { ok: true, status: 'pending' }, 201);
    }

    if (method === 'POST' && path === '/api/friends/respond') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const uid = Number(body.fromUserId);
      const accept = !!body.accept;
      const reqRow = await db
        .prepare("SELECT * FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'pending'")
        .bind(uid, auth.user.id)
        .first();
      if (!reqRow) return json(request, env, { error: 'Request not found.' }, 404);

      if (accept) {
        const now = Date.now();
        await db.batch([
          db.prepare("UPDATE friends SET status = 'accepted' WHERE user_id = ? AND friend_id = ?").bind(uid, auth.user.id),
          db.prepare("INSERT OR IGNORE INTO friends (user_id, friend_id, status, requester_id, created_at) VALUES (?, ?, 'accepted', ?, ?)").bind(auth.user.id, uid, uid, now)
        ]);
        const pubMe = await publicUser(db, auth.user);
        await hubCall(env, '/internal/send', { userId: uid, payload: { type: 'friend:accepted', user: pubMe } });
      } else {
        await db.prepare('DELETE FROM friends WHERE user_id = ? AND friend_id = ?').bind(uid, auth.user.id).run();
        await hubCall(env, '/internal/send', { userId: uid, payload: { type: 'friend:declined', userId: auth.user.id } });
      }
      await hubCall(env, '/internal/send-many', { userIds: [uid, auth.user.id], payload: { type: 'friends:updated' } });
      return json(request, env, { ok: true, accepted: accept });
    }

    if (method === 'POST' && path === '/api/friends/remove') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const uid = Number(body.friendId || 0);
      await db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)').bind(auth.user.id, uid, uid, auth.user.id).run();
      await hubCall(env, '/internal/send-many', { userIds: [uid, auth.user.id], payload: { type: 'friends:updated' } });
      return json(request, env, { ok: true });
    }

    if (method === 'POST' && path === '/api/friends/block') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot block users.' }, 403);
      const uid = Number(body.userId || 0);
      if (!uid || uid === auth.user.id) return json(request, env, { error: 'Invalid user.' }, 400);
      await db.batch([
        db.prepare('INSERT OR IGNORE INTO blocks (user_id, blocked_id, created_at) VALUES (?, ?, ?)').bind(auth.user.id, uid, Date.now()),
        db.prepare('DELETE FROM friends WHERE (user_id = ? AND friend_id = ?) OR (user_id = ? AND friend_id = ?)').bind(auth.user.id, uid, uid, auth.user.id)
      ]);
      await hubCall(env, '/internal/send-many', { userIds: [uid, auth.user.id], payload: { type: 'friends:updated' } });
      return json(request, env, { ok: true });
    }

    if (method === 'POST' && path === '/api/friends/unblock') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const uid = Number(body.userId || 0);
      await db.prepare('DELETE FROM blocks WHERE user_id = ? AND blocked_id = ?').bind(auth.user.id, uid).run();
      await hubCall(env, '/internal/send', { userId: auth.user.id, payload: { type: 'friends:updated' } });
      return json(request, env, { ok: true });
    }

    // ---------------- ROOMS ----------------
    if (method === 'GET' && path === '/api/rooms') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const row = await db
        .prepare("SELECT COUNT(*) AS cnt FROM matches WHERE mode = 'casual' AND status = 'waiting' AND host_id != ?")
        .bind(auth.user.id)
        .first();
      return json(request, env, { openCasualRooms: row ? Number(row.cnt) : 0 });
    }

    if (method === 'POST' && path === '/api/rooms/create') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const { mode = 'casual', timeMinutes = 10, colorPref = 'random' } = body;
      if (mode !== 'casual' && mode !== 'friend') return json(request, env, { error: 'Room mode must be casual or friend.' }, 400);
      const mins = Number(timeMinutes);
      if (!Number.isInteger(mins) || mins < 1 || mins > 180) return json(request, env, { error: 'Time must be an integer between 1 and 180 minutes.' }, 400);
      if (!['white', 'black', 'random'].includes(colorPref)) return json(request, env, { error: 'Invalid color preference.' }, 400);
      const active = await getUserActiveMatch(db, auth.user.id);
      if (active) {
        return json(request, env, { error: 'Account already has an active online match.', code: 'ACTIVE_MATCH_EXISTS', match: await serializeMatch(db, active, true) }, 409);
      }
      await hubCall(env, '/internal/queue-clear', { userId: auth.user.id });

      const matchId = 'm_' + crypto.randomUUID();
      let roomCode = generateRoomCode();
      for (let i = 0; i < 8; i++) {
        if (!await getMatchByCode(db, roomCode)) break;
        roomCode = generateRoomCode();
      }
      const limitMs = mins * 60_000;
      const b0 = Engine.initialBoard();
      const reps = { [Engine.posKey(b0, 1)]: 1 };
      await db
        .prepare(`
          INSERT INTO matches (
            id, mode, room_code, host_id, host_color_pref, settings_locked,
            white_id, black_id, white_name, black_name,
            time_limit_ms, white_rem_ms, black_rem_ms, turn,
            board_json, reps_json, no_progress, move_number, status, created_at
          ) VALUES (?, ?, ?, ?, ?, 0, NULL, NULL, NULL, NULL, ?, ?, ?, 1, ?, ?, 0, 0, 'waiting', ?)
        `)
        .bind(matchId, mode, roomCode, auth.user.id, colorPref, limitMs, limitMs, limitMs, JSON.stringify(b0), JSON.stringify(reps), Date.now())
        .run();

      if (mode === 'casual') {
        await hubCall(env, '/internal/pair-seekers', {});
      }
      const created = await getMatchById(db, matchId);
      return json(request, env, { match: await serializeMatch(db, created, false) }, 201);
    }

    if (method === 'POST' && path === '/api/rooms/auto-join') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const active = await getUserActiveMatch(db, auth.user.id);
      if (active) {
        return json(request, env, { error: 'Account already has an active online match.', code: 'ACTIVE_MATCH_EXISTS', match: await serializeMatch(db, active, true) }, 409);
      }
      const presence = await getPresenceSnapshot(env);
      const matched = await joinOpenPublicRoomD1(db, auth.user, presence);
      if (matched) {
        await hubCall(env, '/internal/queue-clear', { userId: auth.user.id });
        await hubCall(env, '/internal/broadcast-match', { matchId: matched.raw.id, event: 'match:started' });
        return json(request, env, { status: 'matched', match: matched.match });
      }
      await hubCall(env, '/internal/seek-add', { userId: auth.user.id });
      return json(request, env, { status: 'searching', match: null });
    }

    if (method === 'POST' && path === '/api/rooms/auto-join/cancel') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      await hubCall(env, '/internal/seek-remove', { userId: auth.user.id });
      return json(request, env, { ok: true });
    }

    const roomMatch = path.match(/^\/api\/rooms\/([^/]+)(\/([a-z-]+))?$/);
    if (roomMatch) {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const code = decodeURIComponent(roomMatch[1]).trim().toUpperCase();
      const action = roomMatch[3] || '';
      const m = await getMatchByCode(db, code);
      if (!m) return json(request, env, { error: 'Room not found.' }, 404);

      if (method === 'GET' && !action) {
        const host = m.host_id ? await getUserById(db, m.host_id) : null;
        return json(request, env, {
          room: {
            id: m.id, mode: m.mode, roomCode: m.room_code,
            hostName: host ? host.username : '',
            timeMinutes: Math.round(m.time_limit_ms / 60_000),
            colorPref: m.host_color_pref,
            settingsLocked: !!m.settings_locked,
            status: m.status
          }
        });
      }
      if (method === 'PATCH' && action === 'settings') {
        if (m.host_id !== auth.user.id) return json(request, env, { error: 'Only host can change settings.' }, 403);
        if (m.settings_locked || m.status !== 'waiting') return json(request, env, { error: 'Room settings are locked once opponent has joined.' }, 409);
        const mins = Number(body.timeMinutes);
        const colorPref = body.colorPref;
        if (!Number.isInteger(mins) || mins < 1 || mins > 180) return json(request, env, { error: 'Invalid time.' }, 400);
        if (!['white', 'black', 'random'].includes(colorPref)) return json(request, env, { error: 'Invalid color.' }, 400);
        const limitMs = mins * 60_000;
        await db.prepare('UPDATE matches SET time_limit_ms = ?, white_rem_ms = ?, black_rem_ms = ?, host_color_pref = ? WHERE id = ?').bind(limitMs, limitMs, limitMs, colorPref, m.id).run();
        return json(request, env, { match: await serializeMatch(db, await getMatchById(db, m.id), false) });
      }
      if (method === 'POST' && action === 'join') {
        if (m.status !== 'waiting') return json(request, env, { error: 'Room is no longer waiting for a player.' }, 409);
        if (m.host_id === auth.user.id) return json(request, env, { error: 'Cannot join your own room.' }, 400);
        if (await getUserActiveMatch(db, auth.user.id)) return json(request, env, { error: 'Account already has an active online match.', code: 'ACTIVE_MATCH_EXISTS' }, 409);
        await hubCall(env, '/internal/queue-clear', { userId: auth.user.id });
        const host = await getUserById(db, m.host_id);
        const colors = assignColors(host.id, host, auth.user.id, auth.user, m.host_color_pref);
        const now = Date.now();
        const upd = await db
          .prepare("UPDATE matches SET settings_locked = 1, white_id = ?, black_id = ?, white_name = ?, black_name = ?, status = 'active', started_at = ?, last_clock_at = ? WHERE id = ? AND status = 'waiting'")
          .bind(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id)
          .run();
        if ((upd.meta?.changes || 0) !== 1) return json(request, env, { error: 'Room is no longer waiting for a player.' }, 409);
        await db.prepare("UPDATE invites SET status = 'accepted' WHERE match_id = ? AND to_id = ?").bind(m.id, auth.user.id).run();
        await hubCall(env, '/internal/broadcast-match', { matchId: m.id, event: 'match:started' });
        const presence = await getPresenceSnapshot(env);
        return json(request, env, { match: await serializeMatch(db, await getMatchById(db, m.id), true, presence) });
      }
      if (method === 'POST' && action === 'regenerate-code') {
        if (m.host_id !== auth.user.id || m.status !== 'waiting') {
          return json(request, env, { error: 'Only host can regenerate the code for a waiting room.' }, 403);
        }
        let nextCode = generateRoomCode();
        for (let i = 0; i < 12; i++) {
          if (nextCode !== code && !await getMatchByCode(db, nextCode)) break;
          nextCode = generateRoomCode();
        }
        await db.batch([
          db.prepare("UPDATE matches SET room_code = ? WHERE id = ? AND status = 'waiting'").bind(nextCode, m.id),
          db.prepare("UPDATE invites SET room_code = ? WHERE match_id = ? AND status = 'pending'").bind(nextCode, m.id)
        ]);
        return json(request, env, { roomCode: nextCode, match: await serializeMatch(db, await getMatchById(db, m.id), false) });
      }
      if (method === 'POST' && action === 'cancel') {
        if (m.host_id !== auth.user.id || m.status !== 'waiting') {
          return json(request, env, { error: 'Cannot cancel this room.' }, 403);
        }
        await db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ?").bind(m.id).run();
        return json(request, env, { ok: true });
      }
    }

    // ---------------- INVITES ----------------
    if (method === 'GET' && path === '/api/invites') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      await hubCall(env, '/internal/expire-invites', {});
      const inRes = await db
        .prepare(`
          SELECT i.*, u.username AS from_username, COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS from_display_name
          FROM invites i JOIN users u ON u.id = i.from_id WHERE i.to_id = ? AND i.status = 'pending' ORDER BY i.created_at DESC
        `)
        .bind(auth.user.id)
        .all();
      const outRes = await db
        .prepare(`
          SELECT i.*, u.username AS to_username, COALESCE(NULLIF(TRIM(u.display_name), ''), u.username) AS to_display_name
          FROM invites i JOIN users u ON u.id = i.to_id WHERE i.from_id = ? AND i.status = 'pending' ORDER BY i.created_at DESC
        `)
        .bind(auth.user.id)
        .all();
      return json(request, env, { invites: inRes.results || [], incoming: inRes.results || [], outgoing: outRes.results || [] });
    }

    if (method === 'POST' && path === '/api/invites/send') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      if (auth.user.is_guest) return json(request, env, { error: 'Guests cannot send friend invites.' }, 403);
      await hubCall(env, '/internal/expire-invites', {});
      const targetId = Number(body.friendId);
      const mins = Number(body.timeMinutes ?? 10);
      const colorPref = body.colorPref || 'random';
      const rel = await db.prepare("SELECT 1 FROM friends WHERE user_id = ? AND friend_id = ? AND status = 'accepted'").bind(auth.user.id, targetId).first();
      if (!rel) return json(request, env, { error: 'Can only invite accepted friends.' }, 403);
      const online = await hubCall(env, '/internal/online', { userIds: [targetId] });
      if (!online.onlineIds || !online.onlineIds.includes(targetId)) {
        return json(request, env, { error: 'Friend is currently offline.', code: 'FRIEND_OFFLINE' }, 409);
      }
      if (!Number.isInteger(mins) || mins < 1 || mins > 180) return json(request, env, { error: 'Invalid time.' }, 400);
      if (!['white', 'black', 'random'].includes(colorPref)) return json(request, env, { error: 'Invalid color.' }, 400);
      const existing = await db.prepare("SELECT id FROM invites WHERE from_id = ? AND to_id = ? AND status = 'pending'").bind(auth.user.id, targetId).first();
      if (existing) return json(request, env, { error: 'An invitation is already pending for this friend.', code: 'INVITE_PENDING' }, 409);
      if (await getUserActiveMatch(db, auth.user.id)) return json(request, env, { error: 'You already have an active match.' }, 409);

      const matchId = 'm_' + crypto.randomUUID();
      const roomCode = generateRoomCode();
      const inviteId = 'inv_' + crypto.randomUUID();
      const limitMs = mins * 60_000;
      const b0 = Engine.initialBoard();
      const reps = { [Engine.posKey(b0, 1)]: 1 };
      const now = Date.now();
      const expiresAt = now + INVITE_TTL_MS;

      await db.batch([
        db.prepare(`
          INSERT INTO matches (
            id, mode, room_code, host_id, host_color_pref, settings_locked,
            time_limit_ms, white_rem_ms, black_rem_ms, turn, board_json, reps_json, no_progress, move_number, status, created_at
          ) VALUES (?, 'friend', ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, 0, 0, 'waiting', ?)
        `).bind(matchId, roomCode, auth.user.id, colorPref, limitMs, limitMs, limitMs, JSON.stringify(b0), JSON.stringify(reps), now),
        db.prepare(`
          INSERT INTO invites (id, from_id, to_id, match_id, room_code, time_minutes, color_pref, status, expires_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)
        `).bind(inviteId, auth.user.id, targetId, matchId, roomCode, mins, colorPref, expiresAt, now)
      ]);

      await hubCall(env, '/internal/send', {
        userId: targetId,
        payload: {
          type: 'invite:received',
          invite: { id: inviteId, fromId: auth.user.id, fromUsername: auth.user.username, fromDisplayName: displayNameOf(auth.user), roomCode, timeMinutes: mins, colorPref, expiresAt }
        }
      });
      await hubCall(env, '/internal/schedule-alarm', {});
      return json(request, env, { inviteId, toId: targetId, expiresAt, status: 'pending', match: await serializeMatch(db, await getMatchById(db, matchId), false) }, 201);
    }

    if (method === 'POST' && path === '/api/invites/cancel') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const { inviteId } = body;
      const inv = await db.prepare("SELECT * FROM invites WHERE id = ? AND from_id = ? AND status = 'pending'").bind(inviteId, auth.user.id).first();
      if (!inv) return json(request, env, { error: 'Invite not found.' }, 404);
      await db.batch([
        db.prepare("UPDATE invites SET status = 'expired' WHERE id = ?").bind(inviteId),
        db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").bind(inv.match_id)
      ]);
      await hubCall(env, '/internal/send', { userId: inv.to_id, payload: { type: 'invite:expired', inviteId, fromId: auth.user.id } });
      return json(request, env, { ok: true });
    }

    if (method === 'POST' && path === '/api/invites/respond') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      await hubCall(env, '/internal/expire-invites', {});
      const { inviteId, accept } = body;
      const inv = await db.prepare("SELECT * FROM invites WHERE id = ? AND to_id = ? AND status = 'pending'").bind(inviteId, auth.user.id).first();
      if (!inv) return json(request, env, { error: 'Invite not found or expired.' }, 404);

      if (!accept) {
        await db.batch([
          db.prepare("UPDATE invites SET status = 'declined' WHERE id = ?").bind(inviteId),
          db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").bind(inv.match_id)
        ]);
        await hubCall(env, '/internal/send', {
          userId: inv.from_id,
          payload: { type: 'invite:declined', inviteId, byUsername: auth.user.username, byDisplayName: displayNameOf(auth.user), toId: auth.user.id }
        });
        return json(request, env, { ok: true });
      }

      const now = Date.now();
      if (inv.expires_at && inv.expires_at <= now) {
        await db.batch([
          db.prepare("UPDATE invites SET status = 'expired' WHERE id = ?").bind(inviteId),
          db.prepare("UPDATE matches SET status = 'cancelled' WHERE id = ? AND status = 'waiting'").bind(inv.match_id)
        ]);
        return json(request, env, { error: 'Invite expired.' }, 409);
      }
      const m = await getMatchById(db, inv.match_id);
      if (!m || m.status !== 'waiting') return json(request, env, { error: 'Invite expired.' }, 409);
      if (await getUserActiveMatch(db, auth.user.id)) return json(request, env, { error: 'You already have an active match.' }, 409);

      const host = await getUserById(db, m.host_id);
      const colors = assignColors(host.id, host, auth.user.id, auth.user, m.host_color_pref);
      const batchRes = await db.batch([
        db.prepare("UPDATE invites SET status = 'accepted' WHERE id = ? AND status = 'pending' AND EXISTS (SELECT 1 FROM matches WHERE id = ? AND status = 'waiting')").bind(inviteId, m.id),
        db.prepare("UPDATE matches SET settings_locked = 1, white_id = ?, black_id = ?, white_name = ?, black_name = ?, status = 'active', started_at = ?, last_clock_at = ? WHERE id = ? AND status = 'waiting'")
          .bind(colors.whiteId, colors.blackId, colors.whiteName, colors.blackName, now, now, m.id)
      ]);
      if ((batchRes[1]?.meta?.changes || 0) !== 1) {
        return json(request, env, { error: 'Invite expired.' }, 409);
      }
      await hubCall(env, '/internal/broadcast-match', { matchId: m.id, event: 'match:started' });
      const presence = await getPresenceSnapshot(env);
      return json(request, env, { match: await serializeMatch(db, await getMatchById(db, m.id), true, presence) });
    }

    // ---------------- MATCHES ----------------
    if (method === 'GET' && path === '/api/matches/active') {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const presence = await getPresenceSnapshot(env);
      const active = await getUserActiveMatch(db, auth.user.id);
      return json(request, env, { match: active ? await serializeMatch(db, active, true, presence) : null });
    }

    if (method === 'GET' && path.startsWith('/api/matches/')) {
      const auth = await requireAuth(request, env);
      if (!auth.ok) return auth.res;
      const id = decodeURIComponent(path.slice('/api/matches/'.length));
      const m = await getMatchById(db, id);
      if (!m) return json(request, env, { error: 'Match not found.' }, 404);
      if (m.white_id !== auth.user.id && m.black_id !== auth.user.id && m.host_id !== auth.user.id) {
        return json(request, env, { error: 'Access denied.' }, 403);
      }
      const presence = await getPresenceSnapshot(env);
      return json(request, env, { match: await serializeMatch(db, m, true, presence) });
    }

    return json(request, env, { error: 'Endpoint not found.' }, 404);
  } catch (err) {
    console.error('[WorkerError]', err && err.stack ? err.stack : err);
    return json(request, env, { error: 'Internal server error.' }, 500);
  }
}

export default {
  fetch: handleRequest
};
