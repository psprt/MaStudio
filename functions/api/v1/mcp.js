/**
 * Remote Streamable HTTP MCP Endpoint: /api/v1/mcp
 * Connect ANY web/cloud/CLI MCP client with a single URL:
 *   https://mastudio.pages.dev/api/v1/mcp
 * Zero self-fetch: dispatches directly to v1/docs, v1/docs/[id], and v1/schema handlers.
 */
import { apiJson, apiOptionsResponse, checkApiAuth } from '../_lib/doc-compiler.js';
import { MCP_TOOLS, MCP_PROMPTS, renderMcpPrompt, extractRoomId, SUPPORTED_PROTOCOL_VERSIONS } from '../_lib/mcp-core.js';
import { onRequestGet as schemaGet } from './schema.js';
import { onRequestPost as docsPost } from './docs.js';
import { onRequestGet as docGet, onRequestPatch as docPatch } from './docs/[id].js';

function rpcResult(id, result) {
  return apiJson({ jsonrpc: '2.0', id, result }, 200);
}

function rpcError(id, code, message) {
  return apiJson({ jsonrpc: '2.0', id, error: { code, message } }, 200);
}

async function callInternalJson(handler, ctx) {
  const res = await handler(ctx);
  const text = await res.text();
  let json = {};
  try { json = JSON.parse(text); } catch (_) { json = { raw: text }; }
  return { status: res.status, ok: res.ok, json };
}

export async function onRequestOptions() {
  return apiOptionsResponse();
}

export async function onRequestGet({ request, env }) {
  const origin = new URL(request.url).origin;
  return apiJson({
    ok: true,
    name: 'mastudio-mcp',
    version: '1.2.0',
    transport: 'streamable-http',
    endpoint: `${origin}/api/v1/mcp`,
    protocolVersions: SUPPORTED_PROTOCOL_VERSIONS,
    authRequired: Boolean(env && env.MASTUDIO_API_KEY),
    tools: MCP_TOOLS.map(t => t.name),
    prompts: MCP_PROMPTS.map(p => p.name)
  }, 200);
}

export async function onRequestPost({ request, env }) {
  const auth = checkApiAuth(request, env);
  if (!auth.ok) return apiJson({ error: auth.error }, 401);

  let msg = null;
  try { msg = await request.json(); } catch (_) { return rpcError(null, -32700, 'Invalid JSON'); }
  if (!msg || typeof msg !== 'object') return rpcError(null, -32600, 'Invalid JSON-RPC request');

  const { id, method, params = {} } = msg;
  const origin = new URL(request.url).origin;
  const fwdHeaders = new Headers({ 'Content-Type': 'application/json' });
  const authHdr = request.headers.get('Authorization');
  if (authHdr) fwdHeaders.set('Authorization', authHdr);
  const clientCode = request.headers.get('X-Client-Code');
  if (clientCode) fwdHeaders.set('X-Client-Code', clientCode);

  if (method === 'initialize') {
    const reqProto = params.protocolVersion;
    const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(reqProto) ? reqProto : SUPPORTED_PROTOCOL_VERSIONS[0];
    return rpcResult(id, {
      protocolVersion,
      capabilities: { tools: {}, resources: {}, prompts: {} },
      serverInfo: { name: 'mastudio-mcp', version: '1.2.0' }
    });
  }
  if (method === 'notifications/initialized' || method === 'initialized') {
    return new Response(null, { status: 202 });
  }
  if (method === 'ping') {
    return rpcResult(id, {});
  }
  if (method === 'tools/list') {
    return rpcResult(id, { tools: MCP_TOOLS });
  }
  if (method === 'resources/list') {
    return rpcResult(id, {
      resources: [
        { uri: 'mastudio://schema', name: 'MaStudio API v1.1 Schema', mimeType: 'application/json' },
        { uri: 'mastudio://llms.txt', name: 'MaStudio AI Guide', mimeType: 'text/plain' }
      ]
    });
  }
  if (method === 'resources/read') {
    const uri = params.uri;
    if (uri === 'mastudio://schema') {
      const r = await callInternalJson(schemaGet, { request: new Request(`${origin}/api/v1/schema`), env });
      return rpcResult(id, { contents: [{ uri, mimeType: 'application/json', text: JSON.stringify(r.json, null, 2) }] });
    }
    if (uri === 'mastudio://llms.txt') {
      return rpcResult(id, {
        contents: [{
          uri,
          mimeType: 'text/plain',
          text: `MaStudio Remote MCP: ${origin}/api/v1/mcp\nQuickest call: mastudio_publish({ markdown, mode: "auto", autoStudio: true })\nREST API: POST ${origin}/api/v1/docs (accepts JSON or raw text/markdown)`
        }]
      });
    }
    return rpcError(id, -32002, `Unknown resource: ${uri}`);
  }
  if (method === 'prompts/list') {
    return rpcResult(id, { prompts: MCP_PROMPTS });
  }
  if (method === 'prompts/get') {
    const pname = params.name;
    if (!MCP_PROMPTS.some(p => p.name === pname)) return rpcError(id, -32602, `Unknown prompt: ${pname}`);
    return rpcResult(id, renderMcpPrompt(pname, params.arguments || {}));
  }
  if (method === 'tools/call') {
    const name = params.name;
    const args = params.arguments && typeof params.arguments === 'object' ? params.arguments : {};
    try {
      let data = null;
      if (name === 'mastudio_get_guide') {
        const r = await callInternalJson(schemaGet, { request: new Request(`${origin}/api/v1/schema`), env });
        data = { mcpEndpoint: `${origin}/api/v1/mcp`, apiCreate: `${origin}/api/v1/docs`, schema: r.json };
      } else if (name === 'mastudio_publish' || name === 'mastudio_create_notebook' || name === 'mastudio_create_calc' || name === 'mastudio_create_canvas' || name === 'mastudio_create_studio') {
        const modeMap = {
          mastudio_create_notebook: 'notebook',
          mastudio_create_calc: 'calc',
          mastudio_create_canvas: 'canvas',
          mastudio_create_studio: 'studio'
        };
        const payload = { ...args };
        if (name === 'mastudio_publish') {
          if (!payload.markdown && payload.content) payload.markdown = payload.content;
          if (!payload.mode) payload.mode = 'auto';
          if (payload.autoStudio === undefined && typeof payload.markdown === 'string' && /```(?:calc|canvas|sliders)\b/i.test(payload.markdown)) {
            payload.autoStudio = true;
          }
        } else {
          payload.mode = modeMap[name];
        }
        const r = await callInternalJson(docsPost, {
          request: new Request(`${origin}/api/v1/docs`, { method: 'POST', headers: fwdHeaders, body: JSON.stringify(payload) }),
          env
        });
        if (!r.ok) return rpcResult(id, { isError: true, content: [{ type: 'text', text: JSON.stringify(r.json) }] });
        data = r.json;
        if (data.dryRun && !args.includePreview && data.previewPayload) {
          const { previewPayload, ...rest } = data;
          data = rest;
        }
      } else if (name === 'mastudio_read_doc') {
        const roomId = extractRoomId(args.roomId);
        const hdrs = new Headers(fwdHeaders);
        if (args.code) hdrs.set('X-Client-Code', String(args.code));
        const r = await callInternalJson(docGet, {
          request: new Request(`${origin}/api/v1/docs/${encodeURIComponent(roomId)}`, { method: 'GET', headers: hdrs }),
          params: { id: roomId },
          env
        });
        if (!r.ok) return rpcResult(id, { isError: true, content: [{ type: 'text', text: JSON.stringify(r.json) }] });
        data = r.json;
      } else if (name === 'mastudio_patch_doc' || name === 'mastudio_append') {
        const roomId = extractRoomId(args.roomId);
        const hdrs = new Headers(fwdHeaders);
        if (args.code) hdrs.set('X-Client-Code', String(args.code));
        const body = name === 'mastudio_append'
          ? {
              appendMarkdown: args.markdown,
              appendCells: args.cells || args.expressions,
              nodes: args.nodes,
              edges: args.edges,
              layout: args.layout,
              appendElements: args.elements
            }
          : { ...args };
        delete body.roomId; delete body.code;
        let r = await callInternalJson(docPatch, {
          request: new Request(`${origin}/api/v1/docs/${encodeURIComponent(roomId)}`, { method: 'PATCH', headers: hdrs, body: JSON.stringify(body) }),
          params: { id: roomId },
          env
        });
        if (r.status === 409 && name === 'mastudio_append' && r.json && r.json.currentVersion) {
          body.baseVersion = r.json.currentVersion;
          r = await callInternalJson(docPatch, {
            request: new Request(`${origin}/api/v1/docs/${encodeURIComponent(roomId)}`, { method: 'PATCH', headers: hdrs, body: JSON.stringify(body) }),
            params: { id: roomId },
            env
          });
        }
        if (!r.ok) return rpcResult(id, { isError: true, content: [{ type: 'text', text: JSON.stringify(r.json) }] });
        data = r.json;
      } else {
        return rpcError(id, -32601, `Unknown tool: ${name}`);
      }
      return rpcResult(id, { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }] });
    } catch (err) {
      return rpcResult(id, { isError: true, content: [{ type: 'text', text: String(err && err.message ? err.message : err) }] });
    }
  }
  return rpcError(id, -32601, `Method not found: ${method}`);
}
