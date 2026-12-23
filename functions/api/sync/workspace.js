import { jsonResponse, readJsonBody, getAuthenticatedUser } from '../_lib/auth.js';

const VALID_MODES = new Set(['calc', 'notebook', 'canvas']);
const MAX_PAYLOAD_BYTES = 1500000; // ~1.5 MB per mode

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  const res = await env.DB.prepare(
    'SELECT mode, payload_json, updated_at, version FROM workspaces WHERE user_id = ?'
  ).bind(auth.user.id).all();

  const workspaces = {};
  for (const row of (res && res.results) || []) {
    try {
      workspaces[row.mode] = {
        data: JSON.parse(row.payload_json),
        updatedAt: row.updated_at,
        version: row.version
      };
    } catch (_) {}
  }
  return jsonResponse({ workspaces }, 200);
}

export async function onRequestPut({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const mode = String(body.mode || '');
  if (!VALID_MODES.has(mode)) return jsonResponse({ error: 'Invalid workspace mode' }, 400);

  const payloadJson = JSON.stringify(body.data ?? null);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    return jsonResponse({ error: 'Workspace payload too large (max 1.5 MB)' }, 413);
  }

  const now = Date.now();
  const existing = await env.DB.prepare(
    'SELECT version FROM workspaces WHERE user_id = ? AND mode = ?'
  ).bind(auth.user.id, mode).first();

  if (existing) {
    const nextVer = (existing.version || 0) + 1;
    await env.DB.prepare(
      'UPDATE workspaces SET payload_json = ?, updated_at = ?, version = ? WHERE user_id = ? AND mode = ?'
    ).bind(payloadJson, now, nextVer, auth.user.id, mode).run();
    return jsonResponse({ ok: true, mode, updatedAt: now, version: nextVer }, 200);
  }

  await env.DB.prepare(
    'INSERT INTO workspaces (user_id, mode, payload_json, updated_at, version) VALUES (?, ?, ?, ?, 1)'
  ).bind(auth.user.id, mode, payloadJson, now).run();
  return jsonResponse({ ok: true, mode, updatedAt: now, version: 1 }, 200);
}
