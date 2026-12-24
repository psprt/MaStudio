import { randomHex, isHttpsRequest } from '../../_lib/auth.js';

const STATE_COOKIE = 'ms_oauth_state';

function makeStateCookie(state, request) {
  const parts = [`${STATE_COOKIE}=${encodeURIComponent(state)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', 'Max-Age=600'];
  if (isHttpsRequest(request)) parts.push('Secure');
  return parts.join('; ');
}

export async function onRequestGet({ request, env, params }) {
  const provider = String((params && params.provider) || '').toLowerCase();
  const url = new URL(request.url);
  const origin = url.origin;
  const redirectUri = `${origin}/api/auth/oauth/${provider}/callback`;
  const state = randomHex(16);

  if (provider === 'google') {
    if (!env.GOOGLE_CLIENT_ID || !env.GOOGLE_CLIENT_SECRET) {
      return Response.redirect(`${origin}/?oauth_err=unconfigured&provider=google`, 302);
    }
    const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    authUrl.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('scope', 'openid email profile');
    authUrl.searchParams.set('state', state);
    return new Response(null, { status: 302, headers: { Location: authUrl.toString(), 'Set-Cookie': makeStateCookie(state, request) } });
  }

  if (provider === 'github') {
    if (!env.GITHUB_CLIENT_ID || !env.GITHUB_CLIENT_SECRET) {
      return Response.redirect(`${origin}/?oauth_err=unconfigured&provider=github`, 302);
    }
    const authUrl = new URL('https://github.com/login/oauth/authorize');
    authUrl.searchParams.set('client_id', env.GITHUB_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('scope', 'read:user user:email');
    authUrl.searchParams.set('state', state);
    return new Response(null, { status: 302, headers: { Location: authUrl.toString(), 'Set-Cookie': makeStateCookie(state, request) } });
  }

  if (provider === 'microsoft') {
    if (!env.MICROSOFT_CLIENT_ID || !env.MICROSOFT_CLIENT_SECRET) {
      return Response.redirect(`${origin}/?oauth_err=unconfigured&provider=microsoft`, 302);
    }
    const authUrl = new URL('https://login.microsoftonline.com/common/oauth2/v2.0/authorize');
    authUrl.searchParams.set('client_id', env.MICROSOFT_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('response_mode', 'query');
    authUrl.searchParams.set('scope', 'openid email profile User.Read');
    authUrl.searchParams.set('state', state);
    return new Response(null, { status: 302, headers: { Location: authUrl.toString(), 'Set-Cookie': makeStateCookie(state, request) } });
  }

  if (provider === 'apple') {
    if (!env.APPLE_CLIENT_ID || !env.APPLE_CLIENT_SECRET) {
      return Response.redirect(`${origin}/?oauth_err=unconfigured&provider=apple`, 302);
    }
    const authUrl = new URL('https://appleid.apple.com/auth/authorize');
    authUrl.searchParams.set('client_id', env.APPLE_CLIENT_ID);
    authUrl.searchParams.set('redirect_uri', redirectUri);
    authUrl.searchParams.set('response_type', 'code');
    authUrl.searchParams.set('response_mode', 'form_post');
    authUrl.searchParams.set('scope', 'name email');
    authUrl.searchParams.set('state', state);
    return new Response(null, { status: 302, headers: { Location: authUrl.toString(), 'Set-Cookie': makeStateCookie(state, request) } });
  }

  return Response.redirect(`${origin}/?oauth_err=invalid_provider`, 302);
}
