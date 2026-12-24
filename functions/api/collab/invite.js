import { jsonResponse, readJsonBody, getAuthenticatedUser, isValidUsername, randomHex } from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Please sign in to send collaboration invites' }, 401);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const roomId = String(body.roomId || '').trim();
  const inviteeUsername = String(body.inviteeUsername || '').trim();
  const permission = body.permission === 'view' ? 'view' : 'edit';
  const note = String(body.note || '').trim().slice(0, 200);

  if (!roomId) return jsonResponse({ error: 'Missing room ID' }, 400);
  if (!isValidUsername(inviteeUsername)) return jsonResponse({ error: 'Invalid username' }, 400);
  if (inviteeUsername.toLowerCase() === String(auth.user.username || '').toLowerCase()) {
    return jsonResponse({ error: 'You cannot invite yourself' }, 400);
  }

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return jsonResponse({ error: 'Collaboration session not found' }, 404);
  if (room.owner_id && room.owner_id !== auth.user.id) {
    return jsonResponse({ error: 'Only the host can send invites' }, 403);
  }

  const inviteId = 'inv_' + randomHex(8);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO collab_invites (id, room_id, room_title, mode, inviter_id, inviter_username, invitee_username, permission, note, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).bind(inviteId, room.id, room.title, room.mode, auth.user.id, auth.user.username, inviteeUsername, permission, note, now).run();

  const origin = new URL(request.url).origin;
  const joinUrl = `${origin}/?room=${room.id}`;

  return jsonResponse({
    invite: {
      id: inviteId,
      roomId: room.id,
      roomTitle: room.title,
      mode: room.mode,
      inviterUsername: auth.user.username,
      inviteeUsername,
      permission,
      note,
      status: 'pending',
      createdAt: now
    },
    joinUrl
  }, 201);
}
