// Worker routing, response headers and retention. Lives here, not in src/worker.js, because `wrangler dev` rejects
// named exports other than the handler object in the Worker entry ("Incorrect type for map entry 'API_CSP'"), and the
// tests import these from here.
// The router builds a Pages-like context ({request, env, params, waitUntil, next, data}) for each handler in functions/.
// Static files come from env.ASSETS. Worker-built responses carry the security headers that
// site/_headers applies to static files (that file does not cover responses built by code).
import { onRequest as eventHandler } from "../functions/api/event.js";
import { onRequest as requestHandler } from "../functions/api/request.js";
import { onRequest as feedbackHandler } from "../functions/api/feedback.js";
import { onRequest as reportHandler } from "../functions/api/report.js";
import { onRequest as semanticHandler } from "../functions/api/semantic.js";
import { onRequest as rulesHandler } from "../functions/api/rules.js";
import { onRequest as adminMiddleware } from "../functions/admin/_middleware.js";
import { onRequest as statsHandler } from "../functions/admin/api/stats.js";
import { onRequest as requestStatusHandler } from "../functions/admin/api/request-status.js";
import { onRequest as feedbackAdminHandler } from "../functions/admin/api/feedback.js";
import { onRequest as reportStatusHandler } from "../functions/admin/api/report-status.js";
import { onRequest as digestHandler } from "../functions/admin/api/digest.js";
import { onRequest as adminRulesHandler } from "../functions/admin/api/rules.js";

const API = { "/api/event": eventHandler, "/api/request": requestHandler, "/api/semantic": semanticHandler,
  "/api/feedback": feedbackHandler, "/api/report": reportHandler, "/api/rules": rulesHandler };
const ADMIN_API = { "/admin/api/stats": statsHandler, "/admin/api/request-status": requestStatusHandler,
  "/admin/api/feedback": feedbackAdminHandler, "/admin/api/report-status": reportStatusHandler,
  "/admin/api/digest": digestHandler, "/admin/api/rules": adminRulesHandler };

// Mirror of site/_headers (see docs/headers-for-site.txt): "/*" block for every response, "/admin/*" block for the admin area.
// Responses the Worker builds itself (JSON, plain text) get a CSP that allows nothing; admin HTML and scripts served
// from ASSETS get the site policy.
export const SITE_CSP = "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'; upgrade-insecure-requests";
export const API_CSP = "default-src 'none'; frame-ancestors 'none'";
const BASE_HEADERS = {
  "x-content-type-options": "nosniff",
  "referrer-policy": "strict-origin-when-cross-origin",
  "x-frame-options": "DENY",
  "strict-transport-security": "max-age=31536000; includeSubDomains",
  "permissions-policy": "geolocation=(), camera=(), microphone=(), payment=(), usb=(), interest-cohort=()",
  "cross-origin-opener-policy": "same-origin"
};
const SECURITY_HEADERS = { ...BASE_HEADERS, "content-security-policy": API_CSP };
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
    const ct = (res.headers.get("content-type") || "").toLowerCase();
    const builtByCode = ct.startsWith("application/json") || ct.startsWith("text/plain") || !ct;
    return withHeaders(res, { ...SECURITY_HEADERS, ...(builtByCode ? {} : { "content-security-policy": SITE_CSP }), ...ADMIN_HEADERS });
  }

  return env.ASSETS.fetch(request);
}

// Retention (the rules table is editorial, holds no visitor data and is never touched here): events, helpfulness votes, and finished requests and problem reports (done, declined) are deleted after 12 months.
export const RETENTION_DAYS = 365;

/** Cutoff in the stored ts format (YYYY-MM-DDTHH:00Z), so a plain string comparison works. */
export function retentionCutoff(now = new Date(), days = RETENTION_DAYS) {
  return new Date(now.getTime() - days * 86400000).toISOString().slice(0, 13) + ":00Z";
}

export async function cleanup(env, now = new Date()) {
  if (!env.DB) { return { skipped: true }; }
  const cutoff = retentionCutoff(now);
  const ev = await env.DB.prepare("DELETE FROM events WHERE ts < ?").bind(cutoff).run();
  const rq = await env.DB.prepare("DELETE FROM requests WHERE status IN ('done', 'declined') AND ts < ?").bind(cutoff).run();
  const fb = await env.DB.prepare("DELETE FROM feedback WHERE ts < ?").bind(cutoff).run();
  const rp = await env.DB.prepare("DELETE FROM reports WHERE status IN ('done', 'declined') AND ts < ?").bind(cutoff).run();
  const n = (r) => (r.meta && r.meta.changes) || 0;
  return { cutoff, events: n(ev), requests: n(rq), feedback: n(fb), reports: n(rp) };
}
