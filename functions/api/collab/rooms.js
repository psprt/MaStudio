import { jsonResponse, readJsonBody, getClientIdentity, randomHex } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/security.js';

const VALID_MODES = new Set(['calc', 'notebook', 'canvas', 'studio']);
const VALID_ACCESS = new Set(['view', 'edit', 'invite_only']);
const MAX_PAYLOAD_BYTES = 2500000;

export async function onRequestGet({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const { clientId } = getClientIdentity(request);
  if (!clientId) return jsonResponse({ rooms: [] }, 200);

  const res = await env.DB.prepare(
    `SELECT id, owner_client_id, owner_nickname, title, mode, access_mode, version, is_active, created_at, updated_at
     FROM collab_rooms WHERE owner_client_id = ? ORDER BY updated_at DESC LIMIT 40`
  ).bind(clientId).all();

  const origin = new URL(request.url).origin;
  const rooms = ((res && res.results) || []).map(r => ({
    id: r.id,
    title: r.title,
    mode: r.mode,
    accessMode: r.access_mode,
    ownerUsername: r.owner_nickname,
    version: r.version,
    isActive: Boolean(r.is_active),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    url: `${origin}/?${r.access_mode === 'view' ? 'share' : 'room'}=${r.id}`
  }));
  return jsonResponse({ rooms }, 200);
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.DB) return jsonResponse({ error: 'Cloud database not configured' }, 503);
  const rl = await checkRateLimit(env, request, 'create_room', { maxRequests: 24, windowMs: 10 * 60 * 1000, blockMs: 5 * 60 * 1000 });
  if (!rl.ok) {
    return jsonResponse({ error: 'Too many rooms created, please retry later' }, 429, { 'Retry-After': String(rl.retryAfterSec) });
  }
  const body = await readJsonBody(request);
  if (!body) return jsonResponse({ error: 'Invalid JSON body' }, 400);

  const mode = String(body.mode || 'calc');
  const accessMode = String(body.accessMode || 'view');
  if (!VALID_MODES.has(mode)) return jsonResponse({ error: 'Invalid mode' }, 400);
  if (!VALID_ACCESS.has(accessMode)) return jsonResponse({ error: 'Invalid access mode' }, 400);

  const { clientId, nickname } = getClientIdentity(request, body);
  if (accessMode === 'invite_only' && !clientId) {
    return jsonResponse({ error: 'Missing client identifier' }, 400);
  }

  const payloadJson = JSON.stringify(body.payload ?? null);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    return jsonResponse({ error: 'Content too large (max 2.5 MB)' }, 413);
  }

  const roomId = randomHex(6);
  const title = String(body.title || `MaStudio ${mode}`).trim().slice(0, 80) || `MaStudio ${mode}`;
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO collab_rooms (id, owner_client_id, owner_nickname, title, mode, access_mode, payload_json, version, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
  ).bind(roomId, clientId || null, nickname, title, mode, accessMode, payloadJson, now, now).run();

  const origin = new URL(request.url).origin;
  const url = `${origin}/?${accessMode === 'view' ? 'share' : 'room'}=${roomId}`;

  return jsonResponse({
    room: {
      id: roomId,
      title,
      mode,
      accessMode,
      ownerUsername: nickname,
      isOwner: Boolean(clientId),
      version: 1,
      isActive: true,
      createdAt: now,
      updatedAt: now
    },
    url
  }, 201);
}
