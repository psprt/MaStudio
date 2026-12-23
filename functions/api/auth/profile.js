import {
  jsonResponse, readJsonBody, getAuthenticatedUser, sanitizeUser,
  isValidUsername, isValidEmail, decodeDataUrlImage
} from '../_lib/auth.js';

export async function onRequestPut({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ error: 'Unauthorized' }, 401);

  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const cur = auth.user;
  let displayName = cur.display_name;
  let username = cur.username;
  let email = cur.email;
  let role = cur.role;
  let bio = cur.bio;
  let avatarJson = cur.avatar_json;
  let avatarR2Key = cur.avatar_r2_key;
  let prefsJson = cur.prefs_json;

  if (body.displayName !== undefined) {
    const nm = String(body.displayName || '').trim().slice(0, 40);
    if (!nm) return jsonResponse({ error: 'Display name cannot be empty' }, 400);
    displayName = nm;
  }
  if (body.username !== undefined) {
    const un = String(body.username || '').trim().toLowerCase();
    if (!isValidUsername(un)) return jsonResponse({ error: 'Invalid username' }, 400);
    if (un !== cur.username) {
      const taken = await env.DB.prepare('SELECT id FROM users WHERE username = ? AND id != ?').bind(un, cur.id).first();
      if (taken) return jsonResponse({ error: 'Username already taken' }, 409);
    }
    username = un;
  }
  if (body.email !== undefined) {
    const em = String(body.email || '').trim().toLowerCase();
    if (!isValidEmail(em)) return jsonResponse({ error: 'Invalid email address' }, 400);
    if (em !== cur.email) {
      const taken = await env.DB.prepare('SELECT id FROM users WHERE email = ? AND id != ?').bind(em, cur.id).first();
      if (taken) return jsonResponse({ error: 'Email already in use' }, 409);
    }
    email = em;
  }
  if (body.role !== undefined) role = String(body.role || 'math').slice(0, 32);
  if (body.bio !== undefined) bio = String(body.bio || '').slice(0, 200);
  if (body.prefs && typeof body.prefs === 'object') {
    prefsJson = JSON.stringify(body.prefs);
  }
  if (body.avatar && typeof body.avatar === 'object') {
    const av = { ...body.avatar };
    if (av.type === 'custom' && typeof av.dataUrl === 'string' && av.dataUrl.startsWith('data:image/')) {
      const decoded = decodeDataUrlImage(av.dataUrl);
      if (!decoded) return jsonResponse({ error: 'Invalid or oversized avatar image' }, 400);
      if (env.AVATARS) {
        const key = `${cur.id}-${Date.now()}.${decoded.ext}`;
        await env.AVATARS.put(key, decoded.bytes, { httpMetadata: { contentType: decoded.mime } });
        if (avatarR2Key && avatarR2Key !== key) {
          try { await env.AVATARS.delete(avatarR2Key); } catch (_) {}
        }
        avatarR2Key = key;
        avatarJson = JSON.stringify({ type: 'custom', dataUrl: `/api/avatar/${key}`, paletteId: av.paletteId || 'mint', initials: av.initials || '' });
      } else {
        avatarJson = JSON.stringify(av);
      }
    } else {
      if (av.type !== 'custom' && avatarR2Key && env.AVATARS) {
        try { await env.AVATARS.delete(avatarR2Key); } catch (_) {}
        avatarR2Key = null;
      }
      avatarJson = JSON.stringify(av);
    }
  }

  const now = Date.now();
  await env.DB.prepare(
    `UPDATE users SET display_name = ?, username = ?, email = ?, role = ?, bio = ?, avatar_json = ?, avatar_r2_key = ?, prefs_json = ?, updated_at = ? WHERE id = ?`
  ).bind(displayName, username, email, role, bio, avatarJson, avatarR2Key, prefsJson, now, cur.id).run();

  const updated = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(cur.id).first();
  return jsonResponse({ user: sanitizeUser(updated) }, 200);
}
