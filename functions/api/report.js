// POST /api/report {passage_id, reason, note?, q?, topic?, chunk?}: a problem report on one passage. No identifier and no geography is stored.
import { validateReport, readJsonCapped, isJsonRequest } from "../_lib/validate.js";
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
  const v = validateReport(body.value);
  if (!v.ok) { return json(400, { ok: false, error: v.error }); }
  if (!env.DB) { return json(503, { ok: false, error: "database not configured" }); }
  const r = v.row;
  await env.DB.prepare("INSERT INTO reports (ts, passage_id, reason, note, q, topic, chunk, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)")
    .bind(r.ts, r.passage_id, r.reason, r.note, r.q, r.topic, r.chunk, r.status).run();
  return json(201, { ok: true });
}
