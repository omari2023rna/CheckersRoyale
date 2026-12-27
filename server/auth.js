import crypto from 'node:crypto';
import { promisify } from 'node:util';

const scryptAsync = promisify(crypto.scrypt);

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const RECOVERY_CONFIRM_TTL_MS = 5 * 60 * 1000; // ~5 minutes

export function isValidUsername(name) {
  return typeof name === 'string' && USERNAME_RE.test(name.trim());
}

export function normalizeDisplayName(raw) {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\s+/g, ' ').trim();
}

export function isValidDisplayName(raw) {
  if (typeof raw !== 'string') return false;
  if (/[\x00-\x1F\x7F<>]/.test(raw)) return false;
  const clean = normalizeDisplayName(raw);
  return clean.length >= 1 && clean.length <= 30;
}

export function isValidPassword(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 128;
}

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = await scryptAsync(password, salt, 64);
  return `${salt}:${derived.toString('hex')}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  if (!salt || !keyHex) return false;
  const keyBuf = Buffer.from(keyHex, 'hex');
  const derived = await scryptAsync(password, salt, keyBuf.length);
  if (derived.length !== keyBuf.length) return false;
  return crypto.timingSafeEqual(derived, keyBuf);
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  return crypto.timingSafeEqual(Buffer.from(a, 'hex'), Buffer.from(b, 'hex'));
}

export function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function generateRecoveryCode() {
  const bytes = crypto.randomBytes(16);
  let out = '';
  for (let i = 0; i < 16; i++) {
    if (i > 0 && i % 4 === 0) out += '-';
    out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return out;
}

export function normalizeRecoveryCode(code) {
  if (typeof code !== 'string') return '';
  return code.toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function generateRoomCode() {
  const bytes = crypto.randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return out;
}

export function generateGuestUsername() {
  const num = crypto.randomInt(1000, 10000);
  const tail = CODE_CHARS[crypto.randomInt(0, CODE_CHARS.length)];
  return `Guest_${num}${tail}`;
}

/**
 * Simple sliding-window in-memory rate limiter for auth endpoints.
 */
export function createRateLimiter(windowMs = 60_000, maxHits = 12) {
  const buckets = new Map();
  return function check(key) {
    const now = Date.now();
    let arr = buckets.get(key);
    if (!arr) {
      arr = [];
      buckets.set(key, arr);
    }
    while (arr.length && now - arr[0] > windowMs) arr.shift();
    if (arr.length >= maxHits) {
      return false;
    }
    arr.push(now);
    if (buckets.size > 5000) {
      for (const [k, v] of buckets) {
        if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
      }
    }
    return true;
  };
}

/**
 * Standard Elo rating calculation for 8x8 Checkers.
 * Initial rating: 1200, K-factor: 32 (appropriate for competitive casual-to-club ladders).
 * winner: 1 = white wins, -1 = black wins, 0 = draw
 */
export function computeElo(whiteElo, blackElo, winner, kFactor = 32) {
  const expectedWhite = 1 / (1 + Math.pow(10, (blackElo - whiteElo) / 400));
  const expectedBlack = 1 - expectedWhite;
  const scoreWhite = winner === 1 ? 1 : (winner === -1 ? 0 : 0.5);
  const scoreBlack = 1 - scoreWhite;
  const whiteDelta = Math.round(kFactor * (scoreWhite - expectedWhite));
  const blackDelta = Math.round(kFactor * (scoreBlack - expectedBlack));
  return {
    whiteDelta,
    blackDelta,
    whiteNew: Math.max(100, whiteElo + whiteDelta),
    blackNew: Math.max(100, blackElo + blackDelta)
  };
}
