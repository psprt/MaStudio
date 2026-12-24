import { jsonResponse, getAuthenticatedUser } from '../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ incoming: [], outgoing: [] }, 200);

  const inRes = await env.DB.prepare(
    `SELECT id, room_id, room_title, mode, inviter_username, invitee_username, permission, note, status, created_at
     FROM collab_invites WHERE invitee_username = ? COLLATE NOCASE AND status = 'pending' ORDER BY created_at DESC LIMIT 30`
  ).bind(auth.user.username).all();

  const outRes = await env.DB.prepare(
    `SELECT id, room_id, room_title, mode, inviter_username, invitee_username, permission, note, status, created_at
     FROM collab_invites WHERE inviter_id = ? ORDER BY created_at DESC LIMIT 30`
  ).bind(auth.user.id).all();

  const mapRow = (r) => ({
    id: r.id,
    roomId: r.room_id,
    roomTitle: r.room_title,
    mode: r.mode,
    inviterUsername: r.inviter_username,
    inviteeUsername: r.invitee_username,
    permission: r.permission,
    note: r.note,
    status: r.status,
    createdAt: r.created_at
  });

  return jsonResponse({
    incoming: ((inRes && inRes.results) || []).map(mapRow),
    outgoing: ((outRes && outRes.results) || []).map(mapRow)
  }, 200);
}
