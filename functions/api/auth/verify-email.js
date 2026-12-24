import { jsonResponse, readJsonBody, getAuthenticatedUser, randomHex, sha256Hex } from '../_lib/auth.js';
import { checkRateLimit, generateSixDigitCode, sendTransactionalEmail } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  const rl = await checkRateLimit(env, request, 'verify_email', { maxRequests: 10, windowMs: 15 * 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many requests, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }

  const body = await readJsonBody(request);
  const action = String((body && body.action) || 'send');
  const email = auth.user.email.toLowerCase();
  const now = Date.now();

  if (action === 'confirm') {
    const code = String((body && body.code) || '').trim();
    if (!/^\d{6}$/.test(code)) return jsonResponse({ error: 'Code must be 6 digits' }, 400);
    const codeHash = await sha256Hex(`verify_email:${email}:${code}`);
    const tok = await env.DB.prepare(
      `SELECT id FROM auth_tokens
       WHERE email = ? AND purpose = 'verify_email' AND code_hash = ? AND used_at IS NULL AND expires_at > ?
       ORDER BY created_at DESC LIMIT 1`
    ).bind(email, codeHash, now).first();
    if (!tok) return jsonResponse({ error: 'Invalid or expired code' }, 400);
    await env.DB.batch([
      env.DB.prepare('UPDATE auth_tokens SET used_at = ? WHERE id = ?').bind(now, tok.id),
      env.DB.prepare('UPDATE users SET email_verified = 1 WHERE id = ?').bind(auth.user.id)
    ]);
    return jsonResponse({ ok: true, emailVerified: true });
  }

  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(`verify_email:${email}:${code}`);
  await env.DB.prepare(
    `INSERT INTO auth_tokens (id, user_id, email, purpose, code_hash, expires_at, created_at)
     VALUES (?, ?, ?, 'verify_email', ?, ?, ?)`
  ).bind(randomHex(10), auth.user.id, email, codeHash, now + 15 * 60 * 1000, now).run();

  const mail = await sendTransactionalEmail(env, {
    to: email,
    subject: 'MaStudio 邮箱验证 / Verify Your Email',
    text: `Your MaStudio email verification code is: ${code} (valid for 15 minutes).`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:460px;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
      <h2 style="margin:0 0 12px;font-size:18px;">验证你的 MaStudio 邮箱</h2>
      <p style="color:#475569;font-size:14px;">请在 15 分钟内输入以下 6 位验证码：</p>
      <div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:12px 16px;background:#f1f5f9;border-radius:8px;text-align:center;margin:16px 0;">${code}</div>
    </div>`
  });

  if (!mail.sent && mail.reason === 'unconfigured') {
    return jsonResponse({
      error: 'Email delivery service is not configured yet (bind RESEND_API_KEY in Cloudflare Pages).'
    }, 503);
  }
  return jsonResponse({ ok: true, sent: mail.sent });
}
