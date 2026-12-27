import { jsonResponse, readJsonBody, getClientIdentity, normalizeCode, isValidDeviceCode, randomHex } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/security.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const rl = await checkRateLimit(env, request, 'send_invite', { maxRequests: 30, windowMs: 10 * 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many invites sent, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const identity = getClientIdentity(request, body);
  if (!identity.clientId) return jsonResponse({ error: 'Missing client identifier' }, 400);

  const roomId = String(body.roomId || '').trim();
  const inviteeCode = normalizeCode(body.inviteeCode || body.inviteeUsername || '');
  const permission = body.permission === 'view' ? 'view' : 'edit';
  const note = String(body.note || '').trim().slice(0, 200);

  if (!roomId) return jsonResponse({ error: 'Missing room ID' }, 400);
  if (!isValidDeviceCode(inviteeCode)) return jsonResponse({ error: 'Invalid Collab Code (4-12 letters/digits)' }, 400);
  if (identity.clientCode && inviteeCode === identity.clientCode) {
    return jsonResponse({ error: 'You cannot invite your own Collab Code' }, 400);
  }

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return jsonResponse({ error: 'Collaboration session not found' }, 404);
  if (room.owner_client_id && room.owner_client_id !== identity.clientId) {
    return jsonResponse({ error: 'Only the host can send invites' }, 403);
  }

  const inviterLabel = identity.nickname !== 'guest'
    ? identity.nickname
    : (identity.clientCode || 'guest');
  const inviteId = 'inv_' + randomHex(8);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO collab_invites (id, room_id, room_title, mode, inviter_client_id, inviter_nickname, invitee_code, permission, note, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).bind(inviteId, room.id, room.title, room.mode, identity.clientId, inviterLabel, inviteeCode, permission, note, now).run();

  const origin = new URL(request.url).origin;
  const joinUrl = `${origin}/?room=${room.id}`;

  return jsonResponse({
    invite: {
      id: inviteId,
      roomId: room.id,
      roomTitle: room.title,
      mode: room.mode,
      inviterUsername: inviterLabel,
      inviteeCode,
      permission,
      note,
      status: 'pending',
      createdAt: now
    },
    joinUrl
  }, 201);
}
