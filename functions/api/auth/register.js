import {
  jsonResponse, readJsonBody, isValidUsername, isValidEmail,
  randomHex, pbkdf2Hash, createSession, buildSessionCookie, sanitizeUser
} from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const username = String(body.username || body.displayName || '').trim().slice(0, 32);
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!isValidUsername(username)) return jsonResponse({ error: 'Username is required (1-32 chars)' }, 400);
  if (!isValidEmail(email)) return jsonResponse({ error: 'Invalid email address' }, 400);
  if (password.length < 6) return jsonResponse({ error: 'Password must be at least 6 characters' }, 400);

  // Only email must be unique; duplicate usernames are intentionally allowed.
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
  const avatarObj = (body.avatar && typeof body.avatar === 'object' && body.avatar.type === 'preset')
    ? body.avatar
    : { type: 'preset', presetId: 'sprout', paletteId: 'mint', initials: username.slice(0, 2).toUpperCase() };

  await env.DB.prepare(
    `INSERT INTO users (id, username, email, role, bio, avatar_json, prefs_json, pw_salt, pw_hash, created_at, updated_at)
     VALUES (?, ?, ?, 'math', '', ?, '{"defaultMode":"last"}', ?, ?, ?, ?)`
  ).bind(userId, username, email, JSON.stringify(avatarObj), salt, pwHash, now, now).run();

  const { rawToken } = await createSession(env, userId, true);
  const userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();

  return jsonResponse(
    { user: sanitizeUser(userRow) },
    201,
    { 'Set-Cookie': buildSessionCookie(rawToken, request, true) }
  );
}
