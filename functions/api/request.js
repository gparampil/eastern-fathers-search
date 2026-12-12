// POST /api/request {text, source}: a topic or source request. No identifier is stored.
import { validateRequest, readJsonCapped, isJsonRequest, geoFromRequest } from "../_lib/validate.js";
import { makeLimiter, visitorKey } from "../_lib/ratelimit.js";

const limiter = makeLimiter({ capacity: 5, refillPerSec: 1 / 12 });
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function onRequest({ request, env }) {
  if (request.method !== "POST") { return new Response("method not allowed", { status: 405, headers: { allow: "POST" } }); }
  if (!limiter.take(await visitorKey(request))) { return json(429, { ok: false, error: "slow down" }); }
  if (!isJsonRequest(request)) { return json(415, { ok: false, error: "content-type must be application/json" }); }
  const body = await readJsonCapped(request);
  if (body.tooLarge) { return json(413, { ok: false, error: "too large" }); }
  if (body.invalid) { return json(400, { ok: false, error: "invalid json" }); }
  const v = validateRequest(body.value);
  if (!v.ok) { return json(400, { ok: false, error: v.error }); }
  if (!env.DB) { return json(503, { ok: false, error: "database not configured" }); }
  const r = v.row, g = geoFromRequest(request);
  await env.DB.prepare("INSERT INTO requests (ts, text, source, status, country, region, city) VALUES (?, ?, ?, ?, ?, ?, ?)")
    .bind(r.ts, r.text, r.source, r.status, g.country, g.region, g.city).run();
  return json(201, { ok: true });
}
