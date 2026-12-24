import { jsonResponse, readJsonBody, getAuthenticatedUser } from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const inviteId = String(body.inviteId || '').trim();
  const action = body.action === 'decline' ? 'declined' : 'accepted';
  if (!inviteId) return jsonResponse({ error: 'Missing inviteId' }, 400);

  const inv = await env.DB.prepare('SELECT * FROM collab_invites WHERE id = ? LIMIT 1').bind(inviteId).first();
  if (!inv) return jsonResponse({ error: 'Invite not found' }, 404);
  if (String(inv.invitee_username || '').toLowerCase() !== String(auth.user.username || '').toLowerCase()) {
    return jsonResponse({ error: 'This invite belongs to another user' }, 403);
  }

  await env.DB.prepare('UPDATE collab_invites SET status = ? WHERE id = ?').bind(action, inviteId).run();
  if (action === 'declined') return jsonResponse({ ok: true, status: 'declined' }, 200);

  const room = await env.DB.prepare('SELECT id, mode, access_mode, title, is_active FROM collab_rooms WHERE id = ? LIMIT 1').bind(inv.room_id).first();
  if (!room || !room.is_active) {
    return jsonResponse({ error: 'Session has ended' }, 404);
  }

  return jsonResponse({
    ok: true,
    status: 'accepted',
    roomId: room.id,
    mode: room.mode,
    accessMode: room.access_mode,
    permission: inv.permission
  }, 200);
}
