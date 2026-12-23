import { jsonResponse, readJsonBody, getAuthenticatedUser } from '../../_lib/auth.js';

const ACTIVE_WINDOW_MS = 25000;
const MAX_PAYLOAD_BYTES = 1500000;
const VALID_ACCESS = new Set(['view', 'edit', 'invite_only']);

async function resolvePermission(env, room, auth) {
  if (auth && room.owner_id && room.owner_id === auth.user.id) return 'owner';
  if (room.access_mode === 'view') return 'view';
  if (room.access_mode === 'edit') return 'edit';
  // invite_only: check collab_invites for the caller's email
  if (auth && auth.user && auth.user.email) {
    const inv = await env.DB.prepare(
      `SELECT permission, status FROM collab_invites
       WHERE room_id = ? AND invitee_email = ? AND status != 'declined'
       ORDER BY created_at DESC LIMIT 1`
    ).bind(room.id, auth.user.email.toLowerCase()).first();
    if (inv) return inv.permission === 'edit' ? 'edit' : 'view';
  }
  return null;
}

async function listActiveParticipants(env, roomId) {
  const cutoff = Date.now() - ACTIVE_WINDOW_MS;
  await env.DB.prepare('DELETE FROM collab_participants WHERE room_id = ? AND last_seen < ?').bind(roomId, cutoff - 60000).run().catch(() => {});
  const res = await env.DB.prepare(
    `SELECT client_id, user_email, avatar_json, permission, last_seen
     FROM collab_participants WHERE room_id = ? AND last_seen >= ? ORDER BY last_seen DESC LIMIT 20`
  ).bind(roomId, cutoff).all();
  return ((res && res.results) || []).map(p => {
    let avatar = null;
    try { avatar = JSON.parse(p.avatar_json || 'null'); } catch (_) {}
    return {
      clientId: p.client_id,
      email: p.user_email,
      avatar,
      permission: p.permission,
      lastSeen: p.last_seen
    };
  });
}

async function touchParticipant(env, roomId, clientId, auth, perm) {
  if (!clientId || typeof clientId !== 'string' || clientId.length > 64) return;
  const email = auth ? auth.user.email : 'guest';
  const avatarJson = auth ? (auth.user.avatar_json || '{}') : '{}';
  const now = Date.now();
  const exists = await env.DB.prepare(
    'SELECT client_id FROM collab_participants WHERE room_id = ? AND client_id = ?'
  ).bind(roomId, clientId).first();
  if (exists) {
    await env.DB.prepare(
      'UPDATE collab_participants SET user_email = ?, avatar_json = ?, permission = ?, last_seen = ? WHERE room_id = ? AND client_id = ?'
    ).bind(email, avatarJson, perm, now, roomId, clientId).run();
  } else {
    await env.DB.prepare(
      'INSERT INTO collab_participants (room_id, client_id, user_email, avatar_json, permission, last_seen) VALUES (?, ?, ?, ?, ?, ?)'
    ).bind(roomId, clientId, email, avatarJson, perm, now).run();
  }
}

export async function onRequestGet({ request, env, params }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const roomId = String((params && params.id) || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(roomId)) return jsonResponse({ error: 'Invalid room ID' }, 400);

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return jsonResponse({ error: 'Session not found or ended' }, 404);

  const auth = await getAuthenticatedUser(env, request);
  const perm = await resolvePermission(env, room, auth);
  if (!perm) return jsonResponse({ error: 'Invite-only session: please sign in with an invited email' }, 403);

  const clientId = request.headers.get('X-Client-Id') || '';
  if (clientId) await touchParticipant(env, roomId, clientId, auth, perm).catch(() => {});

  const url = new URL(request.url);
  const sinceVersion = Number(url.searchParams.get('sinceVersion'));
  const unchanged = Number.isFinite(sinceVersion) && sinceVersion > 0 && sinceVersion === room.version;

  let payload = undefined;
  if (!unchanged) {
    try { payload = JSON.parse(room.payload_json); } catch (_) { payload = null; }
  }
  const participants = await listActiveParticipants(env, roomId);

  return jsonResponse({
    room: {
      id: room.id,
      title: room.title,
      mode: room.mode,
      accessMode: room.access_mode,
      ownerEmail: room.owner_email,
      version: room.version,
      isActive: Boolean(room.is_active),
      updatedAt: room.updated_at
    },
    permission: perm,
    unchanged,
    ...(unchanged ? {} : { payload }),
    participants
  }, 200);
}

export async function onRequestPut({ request, env, params }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const roomId = String((params && params.id) || '').trim();
  if (!/^[a-zA-Z0-9_-]{6,32}$/.test(roomId)) return jsonResponse({ error: 'Invalid room ID' }, 400);

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return jsonResponse({ error: 'Session not found or ended' }, 404);

  const auth = await getAuthenticatedUser(env, request);
  const perm = await resolvePermission(env, room, auth);
  if (!perm) return jsonResponse({ error: 'Access denied' }, 403);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const clientId = request.headers.get('X-Client-Id') || body.clientId || '';
  if (clientId) await touchParticipant(env, roomId, clientId, auth, perm).catch(() => {});

  const now = Date.now();
  let nextAccess = room.access_mode;
  let nextTitle = room.title;
  let nextActive = room.is_active;

  if (body.accessMode !== undefined || body.title !== undefined || body.isActive !== undefined) {
    if (perm !== 'owner') return jsonResponse({ error: 'Only the host can change session settings' }, 403);
    if (body.accessMode !== undefined && VALID_ACCESS.has(body.accessMode)) nextAccess = body.accessMode;
    if (body.title !== undefined) nextTitle = String(body.title).trim().slice(0, 80) || room.title;
    if (body.isActive !== undefined) nextActive = body.isActive ? 1 : 0;
  }

  let nextVersion = room.version;
  if (body.payload !== undefined) {
    if (perm === 'view') return jsonResponse({ error: 'Read-only preview cannot be edited' }, 403);
    const payloadJson = JSON.stringify(body.payload);
    if (payloadJson.length > MAX_PAYLOAD_BYTES) {
      return jsonResponse({ error: 'Payload too large (max 1.5 MB)' }, 413);
    }
    nextVersion = (room.version || 0) + 1;
    await env.DB.prepare(
      'UPDATE collab_rooms SET payload_json = ?, version = ?, access_mode = ?, title = ?, is_active = ?, updated_at = ? WHERE id = ?'
    ).bind(payloadJson, nextVersion, nextAccess, nextTitle, nextActive, now, roomId).run();
  } else {
    await env.DB.prepare(
      'UPDATE collab_rooms SET access_mode = ?, title = ?, is_active = ?, updated_at = ? WHERE id = ?'
    ).bind(nextAccess, nextTitle, nextActive, now, roomId).run();
  }

  const participants = await listActiveParticipants(env, roomId);
  return jsonResponse({ ok: true, version: nextVersion, accessMode: nextAccess, updatedAt: now, participants }, 200);
}

export async function onRequestDelete({ request, env, params }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const roomId = String((params && params.id) || '').trim();
  const room = await env.DB.prepare('SELECT id, owner_id FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room) return jsonResponse({ ok: true }, 200);

  const auth = await getAuthenticatedUser(env, request);
  if (!auth || !room.owner_id || room.owner_id !== auth.user.id) {
    return jsonResponse({ error: 'Only the host can close this session' }, 403);
  }

  await env.DB.prepare('DELETE FROM collab_participants WHERE room_id = ?').bind(roomId).run();
  await env.DB.prepare('DELETE FROM collab_invites WHERE room_id = ?').bind(roomId).run();
  await env.DB.prepare('DELETE FROM collab_rooms WHERE id = ?').bind(roomId).run();
  return jsonResponse({ ok: true }, 200);
}
