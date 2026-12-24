import {
  jsonResponse, readJsonBody, pbkdf2Hash, timingSafeEqualHex,
  createSession, buildSessionCookie, sanitizeUser
} from '../_lib/auth.js';
import { checkRateLimit, verifyTurnstile } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const rl = await checkRateLimit(env, request, 'login', { maxRequests: 20, windowMs: 10 * 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many sign-in attempts, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }
  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  if (env.TURNSTILE_SECRET_KEY && body.turnstileToken) {
    const ts = await verifyTurnstile(env, request, body.turnstileToken);
    if (!ts.ok) return jsonResponse({ error: ts.error || 'Verification failed' }, 400);
  }

  const username = String(body.username || body.identifier || '').trim();
  const password = String(body.password || '');
  const remember = body.remember !== false;

  if (!username || !password) return jsonResponse({ error: 'Username and password are required' }, 400);

  const user = await env.DB.prepare(
    'SELECT * FROM users WHERE username = ? COLLATE NOCASE LIMIT 1'
  ).bind(username).first();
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
