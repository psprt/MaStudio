import { jsonResponse, getAuthenticatedUser, clearSessionCookie } from '../_lib/auth.js';

export async function onRequestDelete({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  if (auth.user.avatar_r2_key && env.AVATARS) {
    try { await env.AVATARS.delete(auth.user.avatar_r2_key); } catch (_) {}
  }

  await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(auth.user.id).run();
  await env.DB.prepare('DELETE FROM workspaces WHERE user_id = ?').bind(auth.user.id).run();
  await env.DB.prepare('DELETE FROM users WHERE id = ?').bind(auth.user.id).run();

  return jsonResponse({ ok: true }, 200, { 'Set-Cookie': clearSessionCookie(request) });
}
