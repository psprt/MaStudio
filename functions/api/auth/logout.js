import { jsonResponse, parseCookies, SESSION_COOKIE, sha256Hex, clearSessionCookie } from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (env && env.DB) {
    const cookies = parseCookies(request);
    const rawToken = cookies[SESSION_COOKIE];
    if (rawToken) {
      const tokenHash = await sha256Hex(rawToken);
      await env.DB.prepare('DELETE FROM sessions WHERE token_hash = ?').bind(tokenHash).run();
    }
  }
  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
}
