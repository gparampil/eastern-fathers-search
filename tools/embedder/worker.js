// Local-only embedding helper for fsearch/embed.py. POST /embed {texts:[...], dimensions?} -> {embeddings:[...], tokens}
// Texts arrive already prefixed (see embedding.json). Bound to localhost by `wrangler dev`; never deployed.
import cfg from "../../embedding.json" with { type: "json" };  // one source of truth for model and dimensions
const MODEL = cfg.model;
const MAX_BODY = 400000;

const json = (status, obj) => new Response(JSON.stringify(obj), { status, headers: { "content-type": "application/json" } });

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname !== "/embed" || request.method !== "POST") { return json(404, { error: "POST /embed only" }); }
    const raw = await request.text();
    if (raw.length > MAX_BODY) { return json(413, { error: "body too large" }); }
    let body;
    try { body = JSON.parse(raw); } catch (e) { return json(400, { error: "invalid json" }); }
    const texts = body && body.texts;
    if (!Array.isArray(texts) || !texts.length || !texts.every((t) => typeof t === "string" && t.length)) {
      return json(400, { error: "texts must be a non-empty array of non-empty strings" });
    }
    // Production size by default. The free-tier study may ask for a smaller Matryoshka size (see fsearch/embed.py --dims);
    // anything else is refused so a typo cannot silently cache vectors of the wrong size.
    const ALLOWED = [128, 256, 512, 768];
    const dimensions = body.dimensions === undefined ? cfg.dimensions : body.dimensions;
    if (!ALLOWED.includes(dimensions)) { return json(400, { error: "dimensions must be one of " + ALLOWED.join(", ") }); }
    try {
      const res = await env.AI.run(MODEL, { input: texts, dimensions });
      const data = (res && res.data) || [];
      return json(200, { embeddings: data.map((d) => d.embedding), tokens: (res && res.usage && (res.usage.total_tokens ?? res.usage.prompt_tokens)) ?? null, usage: res && res.usage });
    } catch (e) {
      return json(502, { error: String(e && e.message || e) });
    }
  }
};
