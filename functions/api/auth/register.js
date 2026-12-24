import {
  jsonResponse, readJsonBody, isValidUsername,
  randomHex, pbkdf2Hash, createSession, buildSessionCookie, sanitizeUser
} from '../_lib/auth.js';
import { checkRateLimit, verifyTurnstile } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const rl = await checkRateLimit(env, request, 'register', { maxRequests: 10, windowMs: 15 * 60 * 1000, blockMs: 10 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many registration attempts, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }
  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const ts = await verifyTurnstile(env, request, body.turnstileToken);
  if (!ts.ok) return jsonResponse({ error: ts.error || 'Verification failed' }, 400);

  const username = String(body.username || '').trim();
  const password = String(body.password || '');

  if (!isValidUsername(username)) {
    return jsonResponse({ error: 'Username must be 2–24 characters (letters, digits, CJK, . _ -)' }, 400);
  }
  if (password.length < 6) return jsonResponse({ error: 'Password must be at least 6 characters' }, 400);

  const existing = await env.DB.prepare(
    'SELECT id FROM users WHERE username = ? COLLATE NOCASE LIMIT 1'
  ).bind(username).first();
  if (existing) {
    return jsonResponse({ error: 'Username is already taken' }, 409);
  }

  const salt = randomHex(16);
  const pwHash = await pbkdf2Hash(password, salt);
  const now = Date.now();
  const userId = 'u_' + randomHex(10);
  const avatarObj = (body.avatar && typeof body.avatar === 'object' && body.avatar.type === 'preset')
    ? body.avatar
    : { type: 'preset', presetId: 'sprout', paletteId: 'mint', initials: username.slice(0, 2).toUpperCase() };

  await env.DB.prepare(
    `INSERT INTO users (id, username, role, bio, avatar_json, prefs_json, pw_salt, pw_hash, created_at, updated_at)
     VALUES (?, ?, 'math', '', ?, '{"defaultMode":"last"}', ?, ?, ?, ?)`
  ).bind(userId, username, JSON.stringify(avatarObj), salt, pwHash, now, now).run();

  const { rawToken } = await createSession(env, userId, true);
  const userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();

  return jsonResponse(
    { user: sanitizeUser(userRow) },
    201,
    { 'Set-Cookie': buildSessionCookie(rawToken, request, true) }
  );
}
