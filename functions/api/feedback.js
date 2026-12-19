// POST /api/feedback {q, passage_id, vote: "up"|"down", chunk?, score?}: a "was this helpful?" vote. No identifier and no geography is stored.
import { validateFeedback, readJsonCapped, isJsonRequest } from "../_lib/validate.js";
import { makeLimiter, visitorKey } from "../_lib/ratelimit.js";

const limiter = makeLimiter({ capacity: 30, refillPerSec: 0.5 });
const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });

export async function onRequest({ request, env }) {
  if (request.method !== "POST") { return new Response("method not allowed", { status: 405, headers: { allow: "POST" } }); }
  if (!limiter.take(await visitorKey(request))) { return new Response("slow down", { status: 429 }); }
  if (!isJsonRequest(request)) { return json(415, { ok: false, error: "content-type must be application/json" }); }
  const body = await readJsonCapped(request);
  if (body.tooLarge) { return new Response(null, { status: 204 }); } // ignored on purpose
  if (body.invalid) { return json(400, { ok: false, error: "invalid json" }); }
  const v = validateFeedback(body.value);
  if (!v.ok) { return json(400, { ok: false, error: v.error }); }
  if (!env.DB) { return json(503, { ok: false, error: "database not configured" }); }
  const r = v.row;
  await env.DB.prepare("INSERT INTO feedback (ts, q, passage_id, vote, chunk, score) VALUES (?, ?, ?, ?, ?, ?)").bind(r.ts, r.q, r.passage_id, r.vote, r.chunk, r.score).run();
  return new Response(null, { status: 204 });
}
