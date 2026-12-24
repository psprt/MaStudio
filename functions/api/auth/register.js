import {
  jsonResponse, readJsonBody, isValidEmail,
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

  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!isValidEmail(email)) return jsonResponse({ error: 'Invalid email address' }, 400);
  if (password.length < 6) return jsonResponse({ error: 'Password must be at least 6 characters' }, 400);

  const existing = await env.DB.prepare(
    'SELECT id FROM users WHERE email = ? LIMIT 1'
  ).bind(email).first();
  if (existing) {
    return jsonResponse({ error: 'Email is already registered' }, 409);
  }

  const salt = randomHex(16);
  const pwHash = await pbkdf2Hash(password, salt);
  const now = Date.now();
  const userId = 'u_' + randomHex(10);
  const emailPrefix = email.split('@')[0] || 'M';
  const avatarObj = (body.avatar && typeof body.avatar === 'object' && body.avatar.type === 'preset')
    ? body.avatar
    : { type: 'preset', presetId: 'sprout', paletteId: 'mint', initials: emailPrefix.slice(0, 2).toUpperCase() };

  // Keep internal username column populated with email local-part for existing D1 NOT NULL compatibility
  await env.DB.prepare(
    `INSERT INTO users (id, username, email, role, bio, avatar_json, prefs_json, pw_salt, pw_hash, created_at, updated_at)
     VALUES (?, ?, ?, 'math', '', ?, '{"defaultMode":"last"}', ?, ?, ?, ?)`
  ).bind(userId, emailPrefix, email, JSON.stringify(avatarObj), salt, pwHash, now, now).run();

  const { rawToken } = await createSession(env, userId, true);
  const userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();

  return jsonResponse(
    { user: sanitizeUser(userRow) },
    201,
    { 'Set-Cookie': buildSessionCookie(rawToken, request, true) }
  );
}
