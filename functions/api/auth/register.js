import {
  jsonResponse, readJsonBody, isValidUsername, isValidEmail,
  randomHex, pbkdf2Hash, createSession, buildSessionCookie, sanitizeUser
} from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const displayName = String(body.displayName || body.username || '').trim().slice(0, 40);
  const username = String(body.username || '').trim().toLowerCase();
  const email = String(body.email || '').trim().toLowerCase();
  const password = String(body.password || '');

  if (!displayName) return jsonResponse({ error: 'Display name is required' }, 400);
  if (!isValidUsername(username)) return jsonResponse({ error: 'Invalid username (3-24 chars: a-z, 0-9, _ . -)' }, 400);
  if (!isValidEmail(email)) return jsonResponse({ error: 'Invalid email address' }, 400);
  if (password.length < 6) return jsonResponse({ error: 'Password must be at least 6 characters' }, 400);

  const existing = await env.DB.prepare(
    'SELECT username, email FROM users WHERE username = ? OR email = ? LIMIT 1'
  ).bind(username, email).first();
  if (existing) {
    if (String(existing.username).toLowerCase() === username) {
      return jsonResponse({ error: 'Username is already taken' }, 409);
    }
    return jsonResponse({ error: 'Email is already registered' }, 409);
  }

  const salt = randomHex(16);
  const pwHash = await pbkdf2Hash(password, salt);
  const now = Date.now();
  const userId = 'u_' + randomHex(10);
  const avatarObj = (body.avatar && typeof body.avatar === 'object' && body.avatar.type === 'preset')
    ? body.avatar
    : { type: 'preset', presetId: 'sprout', paletteId: 'mint', initials: displayName.slice(0, 2).toUpperCase() };

  await env.DB.prepare(
    `INSERT INTO users (id, username, email, display_name, role, bio, avatar_json, prefs_json, pw_salt, pw_hash, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'math', '', ?, '{"defaultMode":"last"}', ?, ?, ?, ?)`
  ).bind(userId, username, email, displayName, JSON.stringify(avatarObj), salt, pwHash, now, now).run();

  const { rawToken } = await createSession(env, userId, true);
  const userRow = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(userId).first();

  return jsonResponse(
    { user: sanitizeUser(userRow) },
    201,
    { 'Set-Cookie': buildSessionCookie(rawToken, request, true) }
  );
}
