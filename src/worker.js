// Worker entry: a thin router over the handler modules in functions/ (kept from the Pages layout).
// It builds a Pages-like context ({request, env, params, waitUntil, next, data}) for each handler.
// Static files come from env.ASSETS. Worker-built responses carry the security headers that
// site/_headers applies to static files (that file does not cover responses built by code).
import { onRequest as eventHandler } from "../functions/api/event.js";
import { onRequest as requestHandler } from "../functions/api/request.js";
import { onRequest as semanticHandler } from "../functions/api/semantic.js";
import { onRequest as adminMiddleware } from "../functions/admin/_middleware.js";
import { onRequest as statsHandler } from "../functions/admin/api/stats.js";
import { onRequest as requestStatusHandler } from "../functions/admin/api/request-status.js";

const API = { "/api/event": eventHandler, "/api/request": requestHandler, "/api/semantic": semanticHandler };
const ADMIN_API = { "/admin/api/stats": statsHandler, "/admin/api/request-status": requestStatusHandler };

// Mirror of site/_headers: "/*" block for every response, "/admin/*" block for the admin area.
const SECURITY_HEADERS = { "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin" };
const ADMIN_HEADERS = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow" };

function withHeaders(res, extra) {
  const out = new Response(res.body, res);
  for (const [k, v] of Object.entries(extra)) { out.headers.set(k, v); }
  return out;
}

const notFound = () => new Response(JSON.stringify({ ok: false, error: "not found" }),
  { status: 404, headers: { "content-type": "application/json", "cache-control": "no-store" } });

function context(request, env, ctx, next) {
  return { request, env, params: {}, waitUntil: (p) => ctx && ctx.waitUntil && ctx.waitUntil(p), passThroughOnException() {}, next, data: {} };
}

const isAdmin = (path) => path === "/admin" || path.startsWith("/admin/");

export async function route(request, env, ctx) {
  const path = new URL(request.url).pathname.replace(/\/{2,}/g, "/");

  if (path.startsWith("/api/")) {
    const handler = API[path];
    if (!handler) { return withHeaders(notFound(), SECURITY_HEADERS); }
    return withHeaders(await handler(context(request, env, ctx, async () => notFound())), SECURITY_HEADERS);
  }

  if (isAdmin(path)) {
    // Never serve admin static files (or anything else under /admin) without passing the Access middleware.
    const next = async () => {
      const handler = ADMIN_API[path.replace(/\/+$/, "")];
      if (handler) { return handler(context(request, env, ctx, async () => notFound())); }
      if (path.startsWith("/admin/api/")) { return notFound(); }
      return env.ASSETS.fetch(request);
    };
    const res = await adminMiddleware(context(request, env, ctx, next));
    return withHeaders(res, { ...SECURITY_HEADERS, ...ADMIN_HEADERS });
  }

  return env.ASSETS.fetch(request);
}

export default {
  fetch(request, env, ctx) { return route(request, env, ctx); }
};
