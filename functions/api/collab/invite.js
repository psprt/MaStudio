import { jsonResponse, readJsonBody, getAuthenticatedUser, isValidEmail, randomHex } from '../_lib/auth.js';

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Please sign in to send collaboration invites' }, 401);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const roomId = String(body.roomId || '').trim();
  const inviteeEmail = String(body.inviteeEmail || '').trim().toLowerCase();
  const permission = body.permission === 'view' ? 'view' : 'edit';
  const note = String(body.note || '').trim().slice(0, 200);

  if (!roomId) return jsonResponse({ error: 'Missing room ID' }, 400);
  if (!isValidEmail(inviteeEmail)) return jsonResponse({ error: 'Invalid invitee email address' }, 400);

  const room = await env.DB.prepare('SELECT * FROM collab_rooms WHERE id = ? LIMIT 1').bind(roomId).first();
  if (!room || !room.is_active) return jsonResponse({ error: 'Collaboration session not found' }, 404);
  if (room.owner_id && room.owner_id !== auth.user.id) {
    return jsonResponse({ error: 'Only the host can send invites' }, 403);
  }

  const inviteId = 'inv_' + randomHex(8);
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO collab_invites (id, room_id, room_title, mode, inviter_id, inviter_email, invitee_email, permission, note, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
  ).bind(inviteId, room.id, room.title, room.mode, auth.user.id, auth.user.email, inviteeEmail, permission, note, now).run();

  const origin = new URL(request.url).origin;
  const joinUrl = `${origin}/?room=${room.id}`;

  // Optional real email delivery when RESEND_API_KEY secret is configured in Cloudflare Pages
  let emailDispatched = false;
  if (env.RESEND_API_KEY) {
    try {
      const fromAddr = env.RESEND_FROM || 'MaStudio <onboarding@resend.dev>';
      const permText = permission === 'edit' ? 'collaborate (edit)' : 'view (read-only)';
      const emailResp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: fromAddr,
          to: [inviteeEmail],
          subject: `${auth.user.email} invited you to collaborate on MaStudio`,
          html: `<div style="font-family:system-ui,sans-serif;line-height:1.6;">
            <h3>MaStudio Collaboration Invite</h3>
            <p><strong>${auth.user.email}</strong> invited you to <strong>${permText}</strong> on <em>${room.title}</em> (${room.mode}).</p>
            ${note ? `<p style="padding:8px 12px;background:#f4f4f5;border-radius:8px;">${note}</p>` : ''}
            <p><a href="${joinUrl}" style="display:inline-block;padding:10px 18px;background:#0ea5e9;color:#fff;text-decoration:none;border-radius:8px;font-weight:600;">Open Collaboration Session</a></p>
          </div>`
        })
      });
      emailDispatched = emailResp.ok;
    } catch (_) {
      emailDispatched = false;
    }
  }

  return jsonResponse({
    invite: {
      id: inviteId,
      roomId: room.id,
      roomTitle: room.title,
      mode: room.mode,
      inviterEmail: auth.user.email,
      inviteeEmail,
      permission,
      note,
      status: 'pending',
      createdAt: now
    },
    joinUrl,
    emailDispatched
  }, 201);
}
