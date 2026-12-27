import { jsonResponse, getClientIdentity } from '../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const { clientId, clientCode } = getClientIdentity(request);

  let incoming = [];
  let outgoing = [];

  const mapRow = (r) => ({
    id: r.id,
    roomId: r.room_id,
    roomTitle: r.room_title,
    mode: r.mode,
    inviterUsername: r.inviter_nickname,
    inviteeCode: r.invitee_code,
    permission: r.permission,
    note: r.note,
    status: r.status,
    createdAt: r.created_at
  });

  if (clientCode) {
    const inRes = await env.DB.prepare(
      `SELECT id, room_id, room_title, mode, inviter_nickname, invitee_code, permission, note, status, created_at
       FROM collab_invites WHERE invitee_code = ? COLLATE NOCASE AND status = 'pending' ORDER BY created_at DESC LIMIT 30`
    ).bind(clientCode).all();
    incoming = ((inRes && inRes.results) || []).map(mapRow);
  }

  if (clientId) {
    const outRes = await env.DB.prepare(
      `SELECT id, room_id, room_title, mode, inviter_nickname, invitee_code, permission, note, status, created_at
       FROM collab_invites WHERE inviter_client_id = ? ORDER BY created_at DESC LIMIT 30`
    ).bind(clientId).all();
    outgoing = ((outRes && outRes.results) || []).map(mapRow);
  }

  return jsonResponse({ incoming, outgoing }, 200);
}
