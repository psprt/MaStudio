/* Shared auth, crypto (PBKDF2-HMAC-SHA256) & session helpers for Cloudflare Pages Functions */

export const SESSION_COOKIE = 'ms_session';
export const PBKDF2_ITERATIONS = 100000;
const SESSION_TTL_REMEMBER_MS = 30 * 24 * 60 * 60 * 1000; // 30 days
const SESSION_TTL_SHORT_MS = 24 * 60 * 60 * 1000; // 24 hours

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

export function isValidUsername(u) {
  if (typeof u !== 'string') return false;
  const s = u.trim();
  return s.length >= 1 && s.length <= 32;
}

export function isValidEmail(e) {
  return typeof e === 'string' && e.length <= 160 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
}

export function toHex(bytes) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const clean = String(hex || '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

export function timingSafeEqualHex(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (sa.length !== sb.length || sa.length === 0) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) {
    diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  }
  return diff === 0;
}

export function randomHex(byteLen = 16) {
  const arr = new Uint8Array(byteLen);
  crypto.getRandomValues(arr);
  return toHex(arr);
}

export async function sha256Hex(text) {
  const data = new TextEncoder().encode(String(text));
  const digest = await crypto.subtle.digest('SHA-256', data);
  return toHex(new Uint8Array(digest));
}

export async function pbkdf2Hash(password, saltHex) {
  const keyMat = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(String(password)),
    'PBKDF2',
    false,
    ['deriveBits']
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: fromHex(saltHex),
      iterations: PBKDF2_ITERATIONS
    },
    keyMat,
    256
  );
  return toHex(new Uint8Array(bits));
}

export function parseCookies(request) {
  const hdr = request.headers.get('Cookie') || '';
  const map = {};
  for (const part of hdr.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const k = part.slice(0, idx).trim();
    const v = part.slice(idx + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

export function isHttpsRequest(request) {
  try {
    return new URL(request.url).protocol === 'https:';
  } catch (_) {
    return true;
  }
}

export function buildSessionCookie(token, request, remember = true) {
  const parts = [
    `${SESSION_COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax'
  ];
  if (isHttpsRequest(request)) parts.push('Secure');
  if (remember) parts.push(`Max-Age=${Math.floor(SESSION_TTL_REMEMBER_MS / 1000)}`);
  return parts.join('; ');
}

export function clearSessionCookie(request) {
  const parts = [
    `${SESSION_COOKIE}=`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    'Max-Age=0'
  ];
  if (isHttpsRequest(request)) parts.push('Secure');
  return parts.join('; ');
}

export function sanitizeUser(row) {
  if (!row) return null;
  let avatar = { type: 'preset', presetId: 'sprout', paletteId: 'mint', initials: 'M' };
  let prefs = { defaultMode: 'last' };
  try { avatar = JSON.parse(row.avatar_json || '{}') || avatar; } catch (_) {}
  try { prefs = JSON.parse(row.prefs_json || '{}') || prefs; } catch (_) {}
  return {
    id: row.id,
    email: row.email,
    emailVerified: Boolean(row.email_verified),
    role: row.role || 'math',
    bio: row.bio || '',
    avatar,
    prefs,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

export async function createSession(env, userId, remember = true) {
  const rawToken = randomHex(32);
  const tokenHash = await sha256Hex(rawToken);
  const now = Date.now();
  const expiresAt = now + (remember ? SESSION_TTL_REMEMBER_MS : SESSION_TTL_SHORT_MS);
  await env.DB.prepare(
    'INSERT INTO sessions (token_hash, user_id, remember, created_at, expires_at) VALUES (?, ?, ?, ?, ?)'
  ).bind(tokenHash, userId, remember ? 1 : 0, now, expiresAt).run();
  return { rawToken, tokenHash, expiresAt };
}

export async function getAuthenticatedUser(env, request) {
  if (!env || !env.DB) return null;
  const cookies = parseCookies(request);
  const rawToken = cookies[SESSION_COOKIE];
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = await sha256Hex(rawToken);
  const sess = await env.DB.prepare(
    'SELECT token_hash, user_id, expires_at FROM sessions WHERE token_hash = ?'
  ).bind(tokenHash).first();
  if (!sess) return null;
  if (sess.expires_at < Date.now()) {
    await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    return null;
  }
  const user = await env.DB.prepare(
    'SELECT * FROM users WHERE id = ?'
  ).bind(sess.user_id).first();
  if (!user) return null;
  return { user, tokenHash };
}

export async function readJsonBody(request) {
  try {
    return await request.json();
  } catch (_) {
    return null;
  }
}

export function decodeDataUrlImage(dataUrl) {
  const m = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/.exec(String(dataUrl || ''));
  if (!m) return null;
  const mime = m[1];
  const ext = mime === 'image/png' ? 'png' : (mime === 'image/webp' ? 'webp' : 'jpg');
  const binStr = atob(m[2]);
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
  if (bytes.byteLength > 2 * 1024 * 1024) return null;
  return { mime, ext, bytes };
}
