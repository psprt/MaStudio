import { readJsonBody, getClientIdentity, normalizeCode, isValidDeviceCode } from '../../_lib/auth.js';
import {
  apiJson,
  apiOptionsResponse,
  checkApiAuth,
  decompileDocumentToSemantic,
  applyDocumentPatch
} from '../../_lib/doc-compiler.js';

const MAX_PAYLOAD_BYTES = 2500000;

async function resolveDocPermission(env, room, identity, apiKeyMode, urlCode = '') {
  if (apiKeyMode === 'api_key') return 'owner';
  if (identity.clientId && room.owner_client_id && room.owner_client_id === identity.clientId) return 'owner';
  if (room.access_mode === 'view') return 'view';
  if (room.access_mode === 'edit') return 'edit';
  const code = identity.clientCode || (isValidDeviceCode(normalizeCode(urlCode)) ? normalizeCode(urlCode) : '');
  if (code) {
    const inv = await env.DB.prepare(
      `SELECT permission, status FROM collab_invites
       WHERE room_id = ? AND invitee_code = ? COLLATE NOCASE AND status != 'declined'
       ORDER BY created_at DESC LIMIT 1`
    ).bind(room.id, code).first();
    if (inv) return inv.permission === 'edit' ? 'edit' : 'view';
  }
  return null;
}

async function touchAiParticipant(env, roomId, identity, perm) {
  const cid = identity.clientId || 'ai_api_client';
  const label = identity.nickname !== 'guest' ? identity.nickname : 'AI Author';
  const now = Date.now();
  try {
    const exists = await env.DB.prepare(
      'SELECT client_id FROM collab_participants WHERE room_id = ? AND client_id = ?'
    ).bind(roomId, cid).first();
    if (exists) {
      await env.DB.prepare(
        'UPDATE collab_participants SET user_username = ?, permission = ?, last_seen = ? WHERE room_id = ? AND client_id = ?'
      ).bind(label, perm, now, roomId, cid).run();
    } else {
      await env.DB.prepare(
        'INSERT INTO collab_participants (room_id, client_id, user_username, avatar_json, permission, last_seen) VALUES (?, ?, ?, ?, ?, ?)'
      ).bind(roomId, cid, label, '{}', perm, now).run();
    }
  } catch (_) {}
}

export async function onRequestOptions() {
  return apiOptionsResponse();
}

export async function onRequestGet({ request, env, params }) {
  if (!env || !env.DB) return apiJson({ error: 'Cloud database not configured' }, 503);
  const auth = checkApiAuth(request, env);
  if (!auth.ok) return apiJson({ error: auth.error }, 401);

  const roomId = String((params && params.id) || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(roomId)) return apiJson({ error: 'Invalid room ID' }, 400);

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return apiJson({ error: 'Document not found or ended' }, 404);

  const url = new URL(request.url);
  const identity = getClientIdentity(request);
  const perm = await resolveDocPermission(env, room, identity, auth.mode, url.searchParams.get('code') || '');
  if (!perm) return apiJson({ error: 'Invite-only document: supply an invited X-Client-Code or ?code=' }, 403);

  let parsed = null;
  try { parsed = JSON.parse(room.payload_json); } catch (_) { parsed = null; }
  const semantic = decompileDocumentToSemantic(parsed, room.mode);
  const origin = url.origin;
  const openUrl = `${origin}/?${room.access_mode === 'view' ? 'share' : 'room'}=${room.id}`;

  const doc = {
    id: room.id,
    title: room.title || semantic.title || '',
    mode: room.mode,
    accessMode: room.access_mode,
    version: room.version,
    updatedAt: room.updated_at
  };
  if (semantic.columns !== undefined) doc.columns = semantic.columns;

  const { mode: _ignored, title: _t, columns: _c, stats, ...rest } = semantic;
  return apiJson({
    ok: true,
    doc,
    permission: perm,
    ...rest,
    stats,
    url: openUrl
  }, 200);
}

export async function onRequestPatch({ request, env, params }) {
  if (!env || !env.DB) return apiJson({ error: 'Cloud database not configured' }, 503);
  const auth = checkApiAuth(request, env);
  if (!auth.ok) return apiJson({ error: auth.error }, 401);

  const roomId = String((params && params.id) || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(roomId)) return apiJson({ error: 'Invalid room ID' }, 400);

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return apiJson({ error: 'Document not found or ended' }, 404);

  const body = await readJsonBody(request);
  if (!body) return apiJson({ error: 'Invalid JSON body' }, 400);

  const url = new URL(request.url);
  const identity = getClientIdentity(request, body);
  const perm = await resolveDocPermission(env, room, identity, auth.mode, url.searchParams.get('code') || '');
  if (!perm) return apiJson({ error: 'Access denied' }, 403);
  if (perm === 'view') return apiJson({ error: 'Read-only document cannot be modified' }, 403);

  const ifMatchRaw = request.headers.get('If-Match');
  const expectedVersion = body.baseVersion !== undefined
    ? Number(body.baseVersion)
    : (ifMatchRaw ? Number(ifMatchRaw.replace(/["W/]/g, '')) : NaN);
  if (Number.isFinite(expectedVersion) && expectedVersion > 0 && expectedVersion !== Number(room.version)) {
    return apiJson({
      error: 'Version conflict',
      currentVersion: Number(room.version)
    }, 409);
  }

  let existingPayload = null;
  try { existingPayload = JSON.parse(room.payload_json); } catch (_) { existingPayload = null; }

  const patched = applyDocumentPatch(existingPayload, room.mode, body);
  if (patched.error) return apiJson({ error: patched.error }, patched.status || 400);

  const payloadJson = JSON.stringify(patched.payload);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    return apiJson({ error: 'Updated document too large (max 2.5 MB)' }, 413);
  }

  const nextVersion = (Number(room.version) || 0) + 1;
  const nextTitle = patched.title || (body.title !== undefined ? String(body.title).trim().slice(0, 80) : '') || room.title;
  const now = Date.now();

  await env.DB.prepare(
    'UPDATE collab_rooms SET payload_json = ?, title = ?, version = ?, updated_at = ? WHERE id = ?'
  ).bind(payloadJson, nextTitle, nextVersion, now, roomId).run();

  await touchAiParticipant(env, roomId, identity, perm);

  const origin = url.origin;
  return apiJson({
    ok: true,
    doc: {
      id: roomId,
      title: nextTitle,
      mode: room.mode,
      accessMode: room.access_mode,
      version: nextVersion,
      updatedAt: now
    },
    stats: patched.stats,
    warnings: patched.warnings,
    url: `${origin}/?${room.access_mode === 'view' ? 'share' : 'room'}=${roomId}`
  }, 200);
}
