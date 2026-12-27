import { jsonResponse } from '../_lib/auth.js';

export async function onRequestGet({ env }) {
  const cloud = Boolean(env && env.DB);
  return jsonResponse({ ok: true, cloud, mode: 'room_code' }, 200);
}
