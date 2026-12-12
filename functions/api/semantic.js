// GET /api/semantic?q=...: nearest passages by meaning. Embeds the query with Workers AI, asks
// Vectorize for the nearest passage vectors, returns their ids and scores. No text is generated.
// The query is sent to Workers AI (zero data retention) and is not stored by this function.
import { EMBEDDING, clean, queryText } from "../_lib/embedding.js";
import { isSensitive } from "../_lib/redact.js";
import { makeLimiter, visitorKey } from "../_lib/ratelimit.js";

export const TOP_K = 100; // the most Vectorize returns without values or metadata
// Quality over quantity: matches scoring below this cosine similarity are dropped before replying. env.SEMANTIC_MIN_SCORE overrides it.
// Calibrated 2026-12-12 on the live 768-dim pilot index: off-topic queries (car engine, stock tips, cake recipe, smartphone
// battery, football) top out at 0.619; the 10 gold queries score >= 0.678 at rank 10. Must be recalibrated when the index switches to 128 dims.
export const MIN_SCORE = 0.64;
export const TIMEOUT_MS = 5000; // env.SEMANTIC_TIMEOUT_MS overrides it (local dev through remote bindings can be slower)
// Its own bucket, larger than the event one: a search can fire a few calls in a burst, but each costs neurons.
const limiter = makeLimiter({ capacity: 30, refillPerSec: 0.25 });
const json = (status, obj, extra = {}) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json", "cache-control": "no-store", ...extra } });

function withTimeout(promise, ms) {
  let timer;
  const timeout = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("timeout")), ms); });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function onRequest({ request, env }) {
  if (request.method !== "GET") { return json(405, { ok: false, error: "method not allowed" }, { allow: "GET" }); }
  if (!limiter.take(await visitorKey(request))) { return json(429, { ok: false, error: "slow down" }, { "retry-after": "10" }); }
  const q = clean(new URL(request.url).searchParams.get("q") || "");
  if (Array.from(q).length < EMBEDDING.min_query_chars || Array.from(q).length > EMBEDDING.max_query_chars) {
    return json(400, { ok: false, error: "q must be " + EMBEDDING.min_query_chars + " to " + EMBEDDING.max_query_chars + " characters" });
  }
  // Same screen as the analytics redaction: an email, long number, phone number or web address is not sent on.
  if (isSensitive(q)) { return json(400, { ok: false, error: "query not accepted" }); }
  if (!env.AI || !env.VECTORIZE) { return json(503, { ok: false, error: "semantic search not configured" }); }
  const t0 = performance.now(), t = { ai: null, vec: null };
  const ms = (x) => (Math.round(x * 10) / 10).toString();
  // Server-Timing carries durations only (never the query). Stages that did not finish are left out.
  const timing = () => ["ai", "vec"].filter((k) => t[k] !== null).map((k) => k + ";dur=" + ms(t[k])).concat("total;dur=" + ms(performance.now() - t0)).join(", ");
  try {
    const limit = Number(env.SEMANTIC_TIMEOUT_MS) > 0 ? Number(env.SEMANTIC_TIMEOUT_MS) : TIMEOUT_MS;
    const out = await withTimeout((async () => {
      const a0 = performance.now();
      const emb = await env.AI.run(EMBEDDING.model, { input: [queryText(q)], dimensions: EMBEDDING.dimensions });
      t.ai = performance.now() - a0;
      const vec = emb && emb.data && emb.data[0] && emb.data[0].embedding;
      if (!Array.isArray(vec) || vec.length !== EMBEDDING.dimensions) { throw new Error("bad embedding"); }
      const v0 = performance.now();
      const res = await env.VECTORIZE.query(vec, { topK: TOP_K, returnValues: false, returnMetadata: "none" });
      t.vec = performance.now() - v0;
      return res;
    })(), limit);
    const envFloor = env.SEMANTIC_MIN_SCORE === undefined || env.SEMANTIC_MIN_SCORE === null || env.SEMANTIC_MIN_SCORE === "" ? NaN : Number(env.SEMANTIC_MIN_SCORE);
    const floor = Number.isFinite(envFloor) ? envFloor : MIN_SCORE;
    const matches = ((out && out.matches) || []).filter((m) => m.score >= floor); // none left: empty lists, still 200
    return json(200, { ids: matches.map((m) => m.id), scores: matches.map((m) => Math.round(m.score * 10000) / 10000) }, { "server-timing": timing() });
  } catch (e) {
    console.error("semantic search failed: " + (e && e.message)); // the message only, never the query
    return json(503, { ok: false, error: "semantic search unavailable" }, { "server-timing": timing() });
  }
}
