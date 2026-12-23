import {
  jsonResponse, readJsonBody, pbkdf2Hash, timingSafeEqualHex,
  createSession, buildSessionCookie, sanitizeUser
} from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const identifier = String(body.identifier || '').trim().toLowerCase();
  const password = String(body.password || '');
  const remember = body.remember !== false;

  if (!identifier || !password) return jsonResponse({ error: 'Account and password are required' }, 400);

  const user = await env.DB.prepare(
    'SELECT * FROM users WHERE email = ? OR username = ? LIMIT 1'
  ).bind(identifier, identifier).first();
  if (!user) return jsonResponse({ error: 'Account not found or incorrect password' }, 401);

  const checkHash = await pbkdf2Hash(password, user.pw_salt);
  if (!timingSafeEqualHex(checkHash, user.pw_hash)) {
    return jsonResponse({ error: 'Account not found or incorrect password' }, 401);
  }

  const { rawToken } = await createSession(env, user.id, remember);
  return jsonResponse(
    { user: sanitizeUser(user) },
    200,
    { 'Set-Cookie': buildSessionCookie(rawToken, request, remember) }
  );
}
