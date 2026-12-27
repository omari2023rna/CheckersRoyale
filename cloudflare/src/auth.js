/**
 * Checkers Royale 2.0 — Cloudflare Workers Web Crypto Auth Module
 * Pure Web Standards (crypto.subtle + crypto.getRandomValues) — zero Node-only deps.
 * Runs identically in Cloudflare Workers Free Tier and Node.js 22+.
 */

export const USERNAME_RE = /^[a-zA-Z0-9_]{3,20}$/;
export const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
export const RECOVERY_CONFIRM_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const PBKDF2_ITERATIONS = 100_000; // Cloudflare Workers Web Crypto max supported iterations

const enc = new TextEncoder();
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function bytesToHex(bytes) {
  let out = '';
  for (let i = 0; i < bytes.length; i++) {
    out += bytes[i].toString(16).padStart(2, '0');
  }
  return out;
}

function hexToBytes(hex) {
  if (typeof hex !== 'string' || hex.length % 2 !== 0) return null;
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    const b = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
    if (!Number.isFinite(b)) return null;
    out[i] = b;
  }
  return out;
}

function bytesToBase64Url(bytes) {
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function randomBytes(n) {
  const arr = new Uint8Array(n);
  crypto.getRandomValues(arr);
  return arr;
}

function randomInt(min, maxExclusive) {
  const range = maxExclusive - min;
  if (range <= 0) return min;
  const buf = new Uint32Array(1);
  const limit = Math.floor(0x1_0000_0000 / range) * range;
  let val;
  do {
    crypto.getRandomValues(buf);
    val = buf[0];
  } while (val >= limit);
  return min + (val % range);
}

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

export async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(value)));
  return bytesToHex(new Uint8Array(digest));
}

export function safeEqualHex(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  const ba = hexToBytes(a);
  const bb = hexToBytes(b);
  if (!ba || !bb || ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i++) {
    diff |= ba[i] ^ bb[i];
  }
  return diff === 0;
}

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const keyMat = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS },
    keyMat,
    256
  );
  return `pbkdf2-sha256$${PBKDF2_ITERATIONS}$${bytesToHex(salt)}$${bytesToHex(new Uint8Array(bits))}`;
}

export async function verifyPassword(password, storedHash) {
  if (typeof password !== 'string' || typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 4 || parts[0] !== 'pbkdf2-sha256') return false;
  const iters = Number(parts[1]);
  if (!Number.isInteger(iters) || iters < 10_000 || iters > 100_000) return false;
  const salt = hexToBytes(parts[2]);
  const expectedHex = parts[3];
  if (!salt || !expectedHex || salt.length < 8) return false;
  const keyMat = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: iters },
    keyMat,
    expectedHex.length * 4
  );
  return safeEqualHex(bytesToHex(new Uint8Array(bits)), expectedHex);
}

export function generateSessionToken() {
  return bytesToBase64Url(randomBytes(32));
}

export function generateRecoveryCode() {
  const bytes = randomBytes(16);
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
  const bytes = randomBytes(6);
  let out = '';
  for (let i = 0; i < 6; i++) {
    out += CODE_CHARS[bytes[i] % CODE_CHARS.length];
  }
  return out;
}

export function generateGuestUsername() {
  const num = randomInt(1000, 10000);
  const tail = CODE_CHARS[randomInt(0, CODE_CHARS.length)];
  return `Guest_${num}${tail}`;
}

export function randomCoinFlip() {
  return randomInt(0, 2) === 0;
}

/**
 * Sliding-window in-memory rate limiter (scoped to isolate/DO instance).
 * For multi-POP strict limiting, LobbyHubDO can also apply centralized checks.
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
    if (arr.length >= maxHits) return false;
    arr.push(now);
    if (buckets.size > 2000) {
      for (const [k, v] of buckets) {
        if (!v.length || now - v[v.length - 1] > windowMs) buckets.delete(k);
      }
    }
    return true;
  };
}
