import { jsonResponse, getAuthenticatedUser, sanitizeUser } from '../_lib/auth.js';

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ user: null, cloudEnabled: false }, 200);
  const auth = await getAuthenticatedUser(env, request);
  if (!auth) return jsonResponse({ user: null }, 200);
  return jsonResponse({ user: sanitizeUser(auth.user) }, 200);
}
