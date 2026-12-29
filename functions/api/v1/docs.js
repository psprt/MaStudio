import { readJsonBody, getClientIdentity, randomHex, isValidDeviceCode, normalizeCode } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/security.js';
import { apiJson, apiOptionsResponse, checkApiAuth, buildNotebookPayload } from '../_lib/doc-compiler.js';

const VALID_ACCESS = new Set(['view', 'edit', 'invite_only']);
const MAX_PAYLOAD_BYTES = 2500000;

export async function onRequestOptions() {
  return apiOptionsResponse();
}

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  return apiJson({
    ok: true,
    apiVersion: '1.0',
    cloud: Boolean(env && env.DB),
    authRequired: Boolean(env && env.MASTUDIO_API_KEY),
    schemaUrl: `${origin}/api/v1/schema`,
    llmsTxtUrl: `${origin}/llms.txt`,
    endpoints: {
      create: 'POST /api/v1/docs',
      read: 'GET /api/v1/docs/:roomId',
      patch: 'PATCH /api/v1/docs/:roomId'
    }
  }, 200);
}

export async function onRequestPost({ request, env }) {
  const auth = checkApiAuth(request, env);
  if (!auth.ok) return apiJson({ error: auth.error }, 401);

  const body = await readJsonBody(request);
  if (!body) return apiJson({ error: 'Invalid JSON body' }, 400);

  if (!body.markdown && (!Array.isArray(body.blocks) || body.blocks.length === 0)) {
    return apiJson({ error: 'Provide either "markdown" (string) or "blocks" (non-empty array).' }, 400);
  }

  const compiled = buildNotebookPayload(body);
  const payloadJson = JSON.stringify(compiled.payload);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    return apiJson({ error: 'Compiled document too large (max 2.5 MB)' }, 413);
  }

  if (body.dryRun) {
    return apiJson({
      ok: true,
      dryRun: true,
      stats: compiled.stats,
      warnings: compiled.warnings,
      previewPayload: compiled.payload
    }, 200);
  }

  if (!env || !env.DB) return apiJson({ error: 'Cloud database not configured' }, 503);

  const rl = await checkRateLimit(env, request, 'ai_create_doc', {
    maxRequests: 30,
    windowMs: 10 * 60 * 1000,
    blockMs: 5 * 60 * 1000
  });
  if (!rl.ok) {
    return apiJson({ error: 'Too many documents created, please retry later' }, 429, {
      'Retry-After': String(rl.retryAfterSec)
    });
  }

  const accessMode = VALID_ACCESS.has(body.accessMode) ? body.accessMode : 'edit';
  const identity = getClientIdentity(request, body);
  const ownerClientId = identity.clientId || `ai_${randomHex(6)}`;
  const ownerNick = identity.nickname !== 'guest' ? identity.nickname : 'AI Author';

  const roomId = randomHex(6);
  const title = compiled.payload.title;
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO collab_rooms (id, owner_client_id, owner_nickname, title, mode, access_mode, payload_json, version, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, 'notebook', ?, ?, 1, 1, ?, ?)`
  ).bind(roomId, ownerClientId, ownerNick, title, accessMode, payloadJson, now, now).run();

  let invited = null;
  if (body.inviteCode) {
    const code = normalizeCode(body.inviteCode);
    if (isValidDeviceCode(code)) {
      const invitePerm = body.invitePermission === 'view' ? 'view' : 'edit';
      const inviteId = 'inv_' + randomHex(6);
      const note = String(body.inviteNote || 'Generated via MaStudio AI API').trim().slice(0, 120);
      await env.DB.prepare(
        `INSERT INTO collab_invites (id, room_id, room_title, mode, inviter_client_id, inviter_nickname, invitee_code, permission, note, status, created_at)
         VALUES (?, ?, ?, 'notebook', ?, ?, ?, ?, ?, 'pending', ?)`
      ).bind(inviteId, roomId, title, ownerClientId, ownerNick, code, invitePerm, note, now).run();
      invited = { id: inviteId, code, permission: invitePerm };
    }
  }

  const origin = new URL(request.url).origin;
  const url = `${origin}/?${accessMode === 'view' ? 'share' : 'room'}=${roomId}`;
  const shareUrl = `${origin}/?share=${roomId}`;
  const apiUrl = `${origin}/api/v1/docs/${roomId}`;

  return apiJson({
    ok: true,
    doc: {
      id: roomId,
      title,
      mode: 'notebook',
      accessMode,
      version: 1,
      createdAt: now,
      updatedAt: now
    },
    url,
    shareUrl,
    apiUrl,
    stats: compiled.stats,
    warnings: compiled.warnings,
    invited
  }, 201);
}
