import { jsonResponse } from '../_lib/auth.js';

export async function onRequestGet({ env }) {
  return jsonResponse({
    cloudEnabled: Boolean(env && env.DB),
    r2Enabled: Boolean(env && env.AVATARS),
    provider: 'cloudflare-d1'
  });
}
