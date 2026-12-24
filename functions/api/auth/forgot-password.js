import { jsonResponse, readJsonBody, isValidEmail, randomHex, sha256Hex } from '../_lib/auth.js';
import { checkRateLimit, generateSixDigitCode, sendTransactionalEmail } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const rl = await checkRateLimit(env, request, 'forgot_pw', { maxRequests: 6, windowMs: 15 * 60 * 1000, blockMs: 10 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many requests, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }
  const body = await readJsonBody(request);
  const email = String((body && body.email) || '').trim().toLowerCase();
  if (!isValidEmail(email)) return jsonResponse({ error: 'Invalid email address' }, 400);

  const user = await env.DB.prepare('SELECT id, email FROM users WHERE email = ?').bind(email).first();
  if (!user) {
    // Always return neutral response to prevent account enumeration
    return jsonResponse({ ok: true, sent: Boolean(env.RESEND_API_KEY || env.EMAIL_WEBHOOK_URL) });
  }

  const code = generateSixDigitCode();
  const codeHash = await sha256Hex(`reset_password:${email}:${code}`);
  const now = Date.now();
  const expiresAt = now + 15 * 60 * 1000;

  await env.DB.prepare(
    `INSERT INTO auth_tokens (id, user_id, email, purpose, code_hash, expires_at, created_at)
     VALUES (?, ?, ?, 'reset_password', ?, ?, ?)`
  ).bind(randomHex(10), user.id, email, codeHash, expiresAt, now).run();

  const mail = await sendTransactionalEmail(env, {
    to: email,
    subject: 'MaStudio 密码重置验证码 / Password Reset Code',
    text: `Your MaStudio password reset code is: ${code} (valid for 15 minutes).`,
    html: `<div style="font-family:system-ui,sans-serif;max-width:460px;padding:24px;border:1px solid #e5e7eb;border-radius:12px;">
      <h2 style="margin:0 0 12px;font-size:18px;">MaStudio 密码重置</h2>
      <p style="color:#475569;font-size:14px;">请在 15 分钟内输入以下 6 位验证码完成密码重置：</p>
      <div style="font-size:28px;font-weight:700;letter-spacing:6px;padding:12px 16px;background:#f1f5f9;border-radius:8px;text-align:center;margin:16px 0;">${code}</div>
      <p style="color:#94a3b8;font-size:12px;">如非本人操作，请忽略此邮件。</p>
    </div>`
  });

  if (!mail.sent && mail.reason === 'unconfigured') {
    return jsonResponse({
      error: 'Email delivery service is not configured on the server yet (bind RESEND_API_KEY in Cloudflare Pages).'
    }, 503);
  }
  return jsonResponse({ ok: true, sent: mail.sent });
}
