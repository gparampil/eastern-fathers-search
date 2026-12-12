// POST /api/event: one analytics event from the browser. No identifier is stored.
import { validateEvent, readJsonCapped, isJsonRequest, geoFromRequest } from "../_lib/validate.js";
import { makeLimiter, visitorKey } from "../_lib/ratelimit.js";

const limiter = makeLimiter({ capacity: 40, refillPerSec: 0.5 });
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function onRequest({ request, env }) {
  if (request.method !== "POST") { return new Response("method not allowed", { status: 405, headers: { allow: "POST" } }); }
  if (!limiter.take(await visitorKey(request))) { return new Response("slow down", { status: 429 }); }
  if (!isJsonRequest(request)) { return json(415, { ok: false, error: "content-type must be application/json" }); }
  const body = await readJsonCapped(request);
  if (body.tooLarge) { return new Response(null, { status: 204 }); } // ignored on purpose
  if (body.invalid) { return json(400, { ok: false, error: "invalid json" }); }
  const v = validateEvent(body.value);
  if (!v.ok) { return json(400, { ok: false, error: v.error }); }
  if (!env.DB) { return json(503, { ok: false, error: "database not configured" }); }
  const r = v.row, g = geoFromRequest(request);
  await env.DB.prepare("INSERT INTO events (ts, kind, q, results, zero, passage_id, filter_type, filter_value, page, country, region, city) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(r.ts, r.kind, r.q, r.results, r.zero, r.passage_id, r.filter_type, r.filter_value, r.page, g.country, g.region, g.city).run();
  return new Response(null, { status: 204 });
}
