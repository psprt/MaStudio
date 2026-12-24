import { jsonResponse } from '../_lib/auth.js';

export async function onRequestGet({ env }) {
  return jsonResponse({
    cloudEnabled: Boolean(env && env.DB),
    r2Enabled: Boolean(env && env.AVATARS),
    provider: 'cloudflare-d1',
    turnstileSiteKey: (env && env.TURNSTILE_SITE_KEY) ? String(env.TURNSTILE_SITE_KEY) : '',
    emailDeliveryEnabled: Boolean(env && (env.RESEND_API_KEY || env.EMAIL_WEBHOOK_URL)),
    oauth: {
      google: Boolean(env && env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET),
      github: Boolean(env && env.GITHUB_CLIENT_ID && env.GITHUB_CLIENT_SECRET),
      microsoft: Boolean(env && env.MICROSOFT_CLIENT_ID && env.MICROSOFT_CLIENT_SECRET),
      apple: Boolean(env && env.APPLE_CLIENT_ID && env.APPLE_CLIENT_SECRET)
    }
  });
}
