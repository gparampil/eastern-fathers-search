// Query-side twin of fsearch/embedding.py. Settings come from embedding.json, the one source of truth.
// tests/js/embedding.test.mjs and tests/test_embedding.py check both sides build identical strings.
import cfg from "../../embedding.json" with { type: "json" };

export const EMBEDDING = cfg;
const WS = /[ \t\n\r\f\v ]+/g;

export function clean(text) { return text.replace(WS, " ").replace(/^ +| +$/g, ""); }

export function queryText(q) { return cfg.query_template.replace("{query}", () => clean(q)); }
export function docText(title, text) {
  const vals = { title: clean(title), text: clean(text) };
  return cfg.doc_template.replace(/\{(title|text)\}/g, (m, k) => vals[k]);
}
