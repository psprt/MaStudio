import {
  parseCookies, randomHex, pbkdf2Hash, createSession, buildSessionCookie, isHttpsRequest
} from '../../../_lib/auth.js';

const STATE_COOKIE = 'ms_oauth_state';

function clearStateCookie(request) {
  const parts = [`${STATE_COOKIE}=`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=0'];
  if (isHttpsRequest(request)) parts.push('Secure');
  return parts.join('; ');
}

function redirectErr(origin, request, code, provider) {
  const headers = new Headers({ Location: `${origin}/?oauth_err=${encodeURIComponent(code)}&provider=${encodeURIComponent(provider || '')}` });
  headers.append('Set-Cookie', clearStateCookie(request));
  return new Response(null, { status: 302, headers });
}

function decodeJwtPayload(token) {
  try {
    const part = String(token || '').split('.')[1];
    if (!part) return null;
    const norm = part.replace(/-/g, '+').replace(/_/g, '/');
    const pad = norm + '='.repeat((4 - (norm.length % 4)) % 4);
    return JSON.parse(atob(pad));
  } catch (_) {
    return null;
  }
}

function sanitizeBaseUsername(raw, provider) {
  const cleaned = String(raw || '')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[^\w\u4e00-\u9fff.-]/g, '')
    .slice(0, 18);
  return cleaned.length >= 2 ? cleaned : `${provider}_user`;
}

async function allocateUniqueUsername(env, base) {
  const taken = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE LIMIT 1').bind(base).first();
  if (!taken) return base;
  for (let i = 0; i < 6; i++) {
    const cand = `${base.slice(0, 19)}_${randomHex(2)}`;
    const dup = await env.DB.prepare('SELECT id FROM users WHERE username = ? COLLATE NOCASE LIMIT 1').bind(cand).first();
    if (!dup) return cand;
  }
  return `u_${randomHex(4)}`;
}

async function handleOAuthCallback(request, env, params, bodyForm = null) {
  const provider = String((params && params.provider) || '').toLowerCase();
  const url = new URL(request.url);
  const origin = url.origin;
  const redirectUri = `${origin}/api/auth/oauth/${provider}/callback`;

  if (!env || !env.DB) return redirectErr(origin, request, 'no_db', provider);

  const code = bodyForm ? String(bodyForm.get('code') || '') : (url.searchParams.get('code') || '');
  const state = bodyForm ? String(bodyForm.get('state') || '') : (url.searchParams.get('state') || '');
  const cookies = parseCookies(request);
  const expectedState = cookies[STATE_COOKIE] || '';
  if (!code || !state || !expectedState || state !== expectedState) {
    return redirectErr(origin, request, 'invalid_state', provider);
  }

  let providerUserId = '';
  let displayName = '';

  try {
    if (provider === 'google') {
      const tokResp = await fetch('https://oauth2.googleapis.com/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          code,
          client_id: env.GOOGLE_CLIENT_ID || '',
          client_secret: env.GOOGLE_CLIENT_SECRET || '',
          redirect_uri: redirectUri,
          grant_type: 'authorization_code'
        })
      });
      const tokData = await tokResp.json();
      if (!tokData || !tokData.access_token) return redirectErr(origin, request, 'token_failed', provider);
      const uResp = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
        headers: { Authorization: `Bearer ${tokData.access_token}` }
      });
      const uData = await uResp.json();
      providerUserId = String((uData && uData.sub) || '');
      displayName = String((uData && (uData.name || uData.given_name)) || '');
    } else if (provider === 'apple') {
      const tokResp = await fetch('https://appleid.apple.com/auth/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code,
          redirect_uri: redirectUri,
          client_id: env.APPLE_CLIENT_ID || '',
          client_secret: env.APPLE_CLIENT_SECRET || ''
        })
      });
      const tokData = await tokResp.json();
      const claims = decodeJwtPayload(tokData && tokData.id_token);
      if (!claims || !claims.sub) return redirectErr(origin, request, 'token_failed', provider);
      providerUserId = String(claims.sub);
      const rawUser = bodyForm ? bodyForm.get('user') : null;
      if (rawUser) {
        try {
          const parsed = JSON.parse(String(rawUser));
          const n = parsed && parsed.name;
          if (n) displayName = `${n.firstName || ''}${n.lastName || ''}`;
        } catch (_) {}
      }
      if (!displayName) displayName = `apple_${providerUserId.slice(-6)}`;
    } else if (provider === 'microsoft') {
      const tokResp = await fetch('https://login.microsoftonline.com/common/oauth2/v2.0/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: env.MICROSOFT_CLIENT_ID || '',
          client_secret: env.MICROSOFT_CLIENT_SECRET || '',
          code,
          redirect_uri: redirectUri,
          grant_type: 'authorization_code',
          scope: 'openid profile User.Read'
        })
      });
      const tokData = await tokResp.json();
      if (!tokData || (!tokData.id_token && !tokData.access_token)) return redirectErr(origin, request, 'token_failed', provider);
      const claims = decodeJwtPayload(tokData.id_token);
      providerUserId = String((claims && (claims.oid || claims.sub)) || '');
      displayName = String((claims && claims.name) || '');
      if ((!providerUserId || !displayName) && tokData.access_token) {
        const gResp = await fetch('https://graph.microsoft.com/v1.0/me', {
          headers: { Authorization: `Bearer ${tokData.access_token}` }
        });
        const gData = await gResp.json();
        if (!providerUserId) providerUserId = String((gData && gData.id) || '');
        if (!displayName) displayName = String((gData && (gData.displayName || gData.givenName)) || '');
      }
    } else if (provider === 'github') {
      const tokResp = await fetch('https://github.com/login/oauth/access_token', {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_id: env.GITHUB_CLIENT_ID || '',
          client_secret: env.GITHUB_CLIENT_SECRET || '',
          code,
          redirect_uri: redirectUri
        })
      });
      const tokData = await tokResp.json();
      if (!tokData || !tokData.access_token) return redirectErr(origin, request, 'token_failed', provider);
      const uResp = await fetch('https://api.github.com/user', {
        headers: { Authorization: `Bearer ${tokData.access_token}`, 'User-Agent': 'MaStudio-Auth' }
      });
      const uData = await uResp.json();
      providerUserId = String((uData && uData.id) || '');
      displayName = String((uData && (uData.login || uData.name)) || '');
    } else {
      return redirectErr(origin, request, 'invalid_provider', provider);
    }
  } catch (_) {
    return redirectErr(origin, request, 'exchange_error', provider);
  }

  if (!providerUserId) {
    return redirectErr(origin, request, 'missing_id', provider);
  }

  const now = Date.now();
  const linked = await env.DB.prepare(
    'SELECT user_id FROM oauth_accounts WHERE provider = ? AND provider_user_id = ?'
  ).bind(provider, providerUserId).first();

  let userId = linked ? linked.user_id : null;
  if (!userId) {
    userId = 'u_' + randomHex(10);
    const username = await allocateUniqueUsername(env, sanitizeBaseUsername(displayName, provider));
    const salt = randomHex(16);
    const pwHash = await pbkdf2Hash(randomHex(24), salt);
    const avatarObj = { type: 'preset', presetId: 'sprout', paletteId: 'mint', initials: username.slice(0, 2).toUpperCase() };
    await env.DB.prepare(
      `INSERT INTO users (id, username, role, bio, avatar_json, prefs_json, pw_salt, pw_hash, created_at, updated_at)
       VALUES (?, ?, 'math', '', ?, '{"defaultMode":"last"}', ?, ?, ?, ?)`
    ).bind(userId, username, JSON.stringify(avatarObj), salt, pwHash, now, now).run();
    await env.DB.prepare(
      `INSERT OR IGNORE INTO oauth_accounts (provider, provider_user_id, user_id, created_at)
       VALUES (?, ?, ?, ?)`
    ).bind(provider, providerUserId, userId, now).run();
  }

  const { rawToken } = await createSession(env, userId, true);
  const headers = new Headers({ Location: `${origin}/?oauth=ok&provider=${encodeURIComponent(provider)}` });
  headers.append('Set-Cookie', clearStateCookie(request));
  headers.append('Set-Cookie', buildSessionCookie(rawToken, request, true));
  return new Response(null, { status: 302, headers });
}

export async function onRequestGet({ request, env, params }) {
  return handleOAuthCallback(request, env, params, null);
}

export async function onRequestPost({ request, env, params }) {
  const form = await request.formData().catch(() => null);
  return handleOAuthCallback(request, env, params, form);
}
