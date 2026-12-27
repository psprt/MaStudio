/* MaStudio Accountless Client Identity & JSON Helpers (Zero Login / Zero Cookies) */

const enc = new TextEncoder();

export function jsonResponse(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders
    }
  });
}

export async function readJsonBody(request, maxBytes = 3200000) {
  try {
    const raw = await request.text();
    if (!raw || raw.length > maxBytes) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_) {
    return null;
  }
}

export function randomHex(bytes = 6) {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr, b => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(input) {
  const digest = await crypto.subtle.digest('SHA-256', enc.encode(String(input)));
  return Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2, '0')).join('');
}

export function isValidClientId(id) {
  return typeof id === 'string' && /^[a-zA-Z0-9_-]{6,64}$/.test(id.trim());
}

export function isValidDeviceCode(code) {
  return typeof code === 'string' && /^[A-Z0-9]{4,12}$/i.test(code.trim());
}

export function normalizeCode(code) {
  return String(code || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function sanitizeNickname(name) {
  const s = String(name || '').trim().slice(0, 24);
  return s || 'guest';
}

export function getClientIdentity(request, body = null) {
  const rawCid = request.headers.get('X-Client-Id') || (body && body.clientId) || '';
  const rawCode = request.headers.get('X-Client-Code') || (body && body.clientCode) || '';
  const rawNick = request.headers.get('X-Client-Name') || (body && body.nickname) || '';
  let nickname = rawNick;
  try { nickname = decodeURIComponent(rawNick); } catch (_) {}
  const clientId = isValidClientId(rawCid) ? rawCid.trim() : '';
  const codeNorm = normalizeCode(rawCode);
  const clientCode = isValidDeviceCode(codeNorm) ? codeNorm : '';
  return {
    clientId,
    clientCode,
    nickname: sanitizeNickname(nickname)
  };
}
