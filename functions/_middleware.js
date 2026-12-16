const ALLOWED_APP_ORIGINS = new Set(["https://localhost", "http://localhost", "capacitor://localhost", "ionic://localhost"]);

export async function onRequest({ request, next }) {
  const origin = request.headers.get("Origin");
  const sameOrigin = origin && origin === new URL(request.url).origin;
  const allowed = origin && (sameOrigin || ALLOWED_APP_ORIGINS.has(origin));
  const headers = new Headers({
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin"
  });
  if (allowed) headers.set("Access-Control-Allow-Origin", origin);
  if (request.method === "OPTIONS") return new Response(null, { status: 204, headers });
  const response = await next();
  if (!allowed) return response;
  const merged = new Headers(response.headers);
  for (const [key, value] of headers) merged.set(key, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers: merged });
}
