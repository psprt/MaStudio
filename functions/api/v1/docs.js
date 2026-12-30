import { readJsonBody, getClientIdentity, randomHex, isValidDeviceCode, normalizeCode } from '../_lib/auth.js';
import { checkRateLimit } from '../_lib/security.js';
import { apiJson, apiOptionsResponse, checkApiAuth, buildDocumentPayload, VALID_DOC_MODES } from '../_lib/doc-compiler.js';

const VALID_ACCESS = new Set(['view', 'edit', 'invite_only']);
const MAX_PAYLOAD_BYTES = 2500000;

export async function onRequestOptions() {
  return apiOptionsResponse();
}

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  return apiJson({
    ok: true,
    apiVersion: '1.1',
    modes: ['notebook', 'calc', 'canvas', 'studio'],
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

function hasModeContent(mode, body) {
  if (mode === 'calc') {
    return (Array.isArray(body.cells) && body.cells.length > 0) ||
      (Array.isArray(body.expressions) && body.expressions.length > 0) ||
      (typeof body.markdown === 'string' && body.markdown.trim().length > 0);
  }
  if (mode === 'canvas') {
    return (Array.isArray(body.elements) && body.elements.length > 0) ||
      (Array.isArray(body.nodes) && body.nodes.length > 0);
  }
  if (mode === 'studio') {
    return Boolean(
      (body.notebook && (typeof body.notebook === 'object' || typeof body.notebook === 'string')) ||
      (body.calc && typeof body.calc === 'object') ||
      (body.canvas && typeof body.canvas === 'object') ||
      (typeof body.markdown === 'string' && body.markdown.trim().length > 0)
    );
  }
  return Boolean(body.markdown || (Array.isArray(body.blocks) && body.blocks.length > 0));
}

function detectMode(body) {
  const rawMode = body.mode ? String(body.mode).toLowerCase() : 'auto';
  if (rawMode !== 'auto') return rawMode;
  const hasNb = Boolean(body.notebook || (Array.isArray(body.blocks) && body.blocks.length > 0) || (typeof body.markdown === 'string' && body.markdown.trim()));
  const hasCalc = Boolean(body.calc || (Array.isArray(body.cells) && body.cells.length > 0) || (Array.isArray(body.expressions) && body.expressions.length > 0));
  const hasCanvas = Boolean(body.canvas || (Array.isArray(body.elements) && body.elements.length > 0) || (Array.isArray(body.nodes) && body.nodes.length > 0));
  if (body.autoStudio || ((hasNb && hasCalc) || (hasNb && hasCanvas) || (hasCalc && hasCanvas))) return 'studio';
  if (hasCanvas && !hasNb && !hasCalc) return 'canvas';
  if (hasCalc && !hasNb && !hasCanvas) return 'calc';
  return 'notebook';
}

export async function onRequestPost({ request, env }) {
  const auth = checkApiAuth(request, env);
  if (!auth.ok) return apiJson({ error: auth.error }, 401);

  const reqUrl = new URL(request.url);
  const ct = String(request.headers.get('content-type') || '').toLowerCase();
  let body = null;
  if (ct.includes('text/markdown') || ct.includes('text/plain')) {
    const rawText = await request.text();
    if (!rawText || !rawText.trim()) return apiJson({ error: 'Empty markdown/text body' }, 400);
    const qMode = reqUrl.searchParams.get('mode') || (reqUrl.searchParams.get('autoStudio') === 'true' ? 'studio' : 'auto');
    body = {
      markdown: rawText,
      mode: qMode,
      title: reqUrl.searchParams.get('title') || undefined,
      inviteCode: reqUrl.searchParams.get('inviteCode') || undefined,
      lang: reqUrl.searchParams.get('lang') || undefined,
      accessMode: reqUrl.searchParams.get('accessMode') || undefined,
      dryRun: reqUrl.searchParams.get('dryRun') === 'true',
      autoStudio: reqUrl.searchParams.get('autoStudio') === 'true' || qMode === 'studio'
    };
  } else {
    body = await readJsonBody(request);
  }
  if (!body) return apiJson({ error: 'Invalid JSON body' }, 400);

  const mode = body.mode ? (String(body.mode).toLowerCase() === 'auto' ? detectMode(body) : String(body.mode).toLowerCase()) : detectMode(body);
  if (!VALID_DOC_MODES.has(mode)) {
    return apiJson({ error: 'Invalid mode. Expected one of: auto, notebook, calc, canvas, studio.' }, 400);
  }

  if (!hasModeContent(mode, body)) {
    const hints = {
      notebook: 'Provide "markdown" (string) or "blocks" (non-empty array).',
      calc: 'Provide "cells", "expressions", or "markdown".',
      canvas: 'Provide "elements" or auto-layout "nodes" (+ optional "edges").',
      studio: 'Provide at least one of "notebook", "calc", "canvas", or "markdown".'
    };
    return apiJson({ error: hints[mode] }, 400);
  }

  const compiled = buildDocumentPayload({ ...body, mode });
  const payloadJson = JSON.stringify(compiled.payload);
  if (payloadJson.length > MAX_PAYLOAD_BYTES) {
    return apiJson({ error: 'Compiled document too large (max 2.5 MB)' }, 413);
  }

  if (body.dryRun) {
    return apiJson({
      ok: true,
      dryRun: true,
      mode: compiled.mode,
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
  const title = compiled.title || `MaStudio ${compiled.mode}`;
  const now = Date.now();

  await env.DB.prepare(
    `INSERT INTO collab_rooms (id, owner_client_id, owner_nickname, title, mode, access_mode, payload_json, version, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, 1, ?, ?)`
  ).bind(roomId, ownerClientId, ownerNick, title, compiled.mode, accessMode, payloadJson, now, now).run();

  let invited = null;
  const warnings = Array.isArray(compiled.warnings) ? compiled.warnings.slice() : [];
  if (body.inviteCode) {
    const code = normalizeCode(body.inviteCode);
    if (isValidDeviceCode(code)) {
      const invitePerm = body.invitePermission === 'view' ? 'view' : 'edit';
      const inviteId = 'inv_' + randomHex(6);
      const note = String(body.inviteNote || `Generated via MaStudio AI API (${compiled.mode})`).trim().slice(0, 120);
      await env.DB.prepare(
        `INSERT INTO collab_invites (id, room_id, room_title, mode, inviter_client_id, inviter_nickname, invitee_code, permission, note, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`
      ).bind(inviteId, roomId, title, compiled.mode, ownerClientId, ownerNick, code, invitePerm, note, now).run();
      invited = { id: inviteId, code, permission: invitePerm };
    } else {
      warnings.push({ code: 'invalid_invite_code', message: `inviteCode "${String(body.inviteCode)}" ignored (expected format e.g. XXXX-XXXX).` });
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
      mode: compiled.mode,
      accessMode,
      version: 1,
      createdAt: now,
      updatedAt: now,
      ...(accessMode === 'invite_only' && !identity.clientId ? { ownerClientId } : {})
    },
    url,
    shareUrl,
    apiUrl,
    stats: compiled.stats,
    warnings,
    invited
  }, 201);
}
