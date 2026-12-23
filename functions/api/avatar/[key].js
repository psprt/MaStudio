export async function onRequestGet({ env, params }) {
  if (!env || !env.AVATARS) {
    return new Response('Avatar storage not configured', { status: 404 });
  }
  const key = String((params && params.key) || '');
  if (!/^[a-zA-Z0-9._-]{4,96}$/.test(key)) {
    return new Response('Invalid avatar key', { status: 400 });
  }
  const obj = await env.AVATARS.get(key);
  if (!obj) return new Response('Not found', { status: 404 });
  const contentType = (obj.httpMetadata && obj.httpMetadata.contentType) || 'image/webp';
  return new Response(obj.body, {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Cache-Control': 'public, max-age=86400',
      'X-Content-Type-Options': 'nosniff'
    }
  });
}
