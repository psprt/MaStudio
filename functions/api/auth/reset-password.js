import { jsonResponse, readJsonBody, isValidEmail, randomHex, sha256Hex, pbkdf2Hash } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const rl = await checkRateLimit(env, request, 'reset_pw', { maxRequests: 10, windowMs: 15 * 60 * 1000, blockMs: 10 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many attempts, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }
  const body = await readJsonBody(request);
  const email = String((body && body.email) || '').trim().toLowerCase();
  const code = String((body && body.code) || '').trim();
  const newPassword = String((body && body.newPassword) || '');

  if (!isValidEmail(email)) return jsonResponse({ error: 'Invalid email address' }, 400);
  if (!/^\d{6}$/.test(code)) return jsonResponse({ error: 'Code must be 6 digits' }, 400);
  if (newPassword.length < 6) return jsonResponse({ error: 'Password must be at least 6 characters' }, 400);

  const now = Date.now();
  const codeHash = await sha256Hex(`reset_password:${email}:${code}`);
  const tok = await env.DB.prepare(
    `SELECT id, user_id FROM auth_tokens
     WHERE email = ? AND purpose = 'reset_password' AND code_hash = ? AND used_at IS NULL AND expires_at > ?
     ORDER BY created_at DESC LIMIT 1`
  ).bind(email, codeHash, now).first();

  if (!tok) return jsonResponse({ error: 'Invalid or expired verification code' }, 400);

  const saltHex = randomHex(16);
  const hashHex = await pbkdf2Hash(newPassword, saltHex);

  await env.DB.batch([
    env.DB.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').bind(now, tok.id),
    env.DB.prepare('UPDATE users SET pw_salt = ?, pw_hash = ?, updated_at = ? WHERE email = ?').bind(saltHex, hashHex, now, email),
    env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(tok.user_id)
  ]);

  return jsonResponse({ ok: true });
}
