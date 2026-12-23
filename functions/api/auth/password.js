import {
  jsonResponse, readJsonBody, getAuthenticatedUser,
  pbkdf2Hash, timingSafeEqualHex, randomHex
} from '../_lib/auth.js';

export async function onRequestPut({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const currentPassword = String(body.currentPassword || '');
  const newPassword = String(body.newPassword || '');
  if (newPassword.length < 6) return jsonResponse({ error: 'New password must be at least 6 characters' }, 400);

  const checkHash = await pbkdf2Hash(currentPassword, auth.user.pw_salt);
  if (!timingSafeEqualHex(checkHash, auth.user.pw_hash)) {
    return jsonResponse({ error: 'Current password is incorrect' }, 401);
  }

  const newSalt = randomHex(16);
  const newHash = await pbkdf2Hash(newPassword, newSalt);
  await env.DB.prepare(
    'UPDATE users SET pw_salt = ?, pw_hash = ?, updated_at = ? WHERE id = ?'
  ).bind(newSalt, newHash, Date.now(), auth.user.id).run();

  // Revoke all other sessions for security
  await env.DB.prepare(
    'DELETE FROM sessions WHERE user_id = ? AND token_hash != ?'
  ).bind(auth.user.id, auth.tokenHash).run();

  return jsonResponse({ ok: true }, 200);
}
