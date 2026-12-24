/* D1 Rate Limiter, Cloudflare Turnstile & Transactional Email helpers */

import { sha256Hex } from './auth.js';

export function getClientIp(request) {
  return (
    request.headers.get('CF-Connecting-IP') ||
    (request.headers.get('X-Forwarded-For') || '').split(',')[0].trim() ||
    'unknown'
  );
}

/**
 * Per-IP + action D1 rate limiter.
 * Fails open gracefully if the rate_limits table has not been migrated yet.
 */
export async function checkRateLimit(env, request, action, opts = {}) {
  if (!env || !env.DB) return { ok: true, retryAfterSec: 0 };
  const maxRequests = opts.maxRequests || 12;
  const windowMs = opts.windowMs || 10 * 60 * 1000;
  const blockMs = opts.blockMs || 5 * 60 * 1000;
  const now = Date.now();
  const ipHash = (await sha256Hex(getClientIp(request))).slice(0, 24);
  const key = `${action}:${ipHash}`;

  try {
    const row = await env.DB.prepare(
      'SELECT count, window_start, blocked_until FROM rate_limits WHERE key = ?'
    ).bind(key).first();

    if (row && Number(row.blocked_until) > now) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((Number(row.blocked_until) - now) / 1000)) };
    }

    if (!row || now - Number(row.window_start) >= windowMs) {
      await env.DB.prepare(
        `INSERT INTO rate_limits (key, count, window_start, blocked_until)
         VALUES (?, 1, ?, 0)
         ON CONFLICT(key) DO UPDATE SET count = 1, window_start = excluded.window_start, blocked_until = 0`
      ).bind(key, now).run();
      return { ok: true, retryAfterSec: 0 };
    }

    const nextCount = Number(row.count) + 1;
    if (nextCount > maxRequests) {
      const blockedUntil = now + blockMs;
      await env.DB.prepare(
        'UPDATE rate_limits SET count = ?, blocked_until = ? WHERE key = ?'
      ).bind(nextCount, blockedUntil, key).run();
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil(blockMs / 1000)) };
    }

    await env.DB.prepare(
      'UPDATE rate_limits SET count = ? WHERE key = ?'
    ).bind(nextCount, key).run();
    return { ok: true, retryAfterSec: 0 };
  } catch (_) {
    return { ok: true, retryAfterSec: 0 };
  }
}

export async function verifyTurnstile(env, request, token) {
  const secret = env && env.TURNSTILE_SECRET_KEY;
  if (!secret) return { ok: true, skipped: true };
  const clean = String(token || '').trim();
  if (!clean) return { ok: false, error: 'Please complete the verification challenge' };
  try {
    const form = new FormData();
    form.append('secret', secret);
    form.append('response', clean);
    const ip = getClientIp(request);
    if (ip && ip !== 'unknown') form.append('remoteip', ip);
    const resp = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
      method: 'POST',
      body: form
    });
    const data = await resp.json();
    if (data && data.success) return { ok: true };
    return { ok: false, error: 'Verification failed, please try again' };
  } catch (_) {
    return { ok: false, error: 'Verification service unavailable' };
  }
}

export function generateSixDigitCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  return String(100000 + (buf[0] % 900000));
}

export async function sendTransactionalEmail(env, { to, subject, html, text }) {
  if (!env) return { sent: false, reason: 'no_env' };
  const from = env.EMAIL_FROM || 'MaStudio <onboarding@resend.dev>';
  if (env.RESEND_API_KEY) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ from, to: [to], subject, html, text })
      });
      return { sent: resp.ok, status: resp.status };
    } catch (e) {
      return { sent: false, reason: String(e && e.message ? e.message : e) };
    }
  }
  if (env.EMAIL_WEBHOOK_URL) {
    try {
      const resp = await fetch(env.EMAIL_WEBHOOK_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ from, to, subject, html, text })
      });
      return { sent: resp.ok, status: resp.status };
    } catch (e) {
      return { sent: false, reason: String(e && e.message ? e.message : e) };
    }
  }
  return { sent: false, reason: 'unconfigured' };
}
