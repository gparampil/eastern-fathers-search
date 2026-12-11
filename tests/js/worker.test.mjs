import test from "node:test";
import assert from "node:assert/strict";
import { route } from "../../src/worker.js";

const assetCalls = [];
function makeEnv(extra = {}) {
  const inserts = [];
  return {
    inserts,
    ASSETS: { fetch: async (req) => { assetCalls.push(new URL(req.url).pathname); return new Response("<html>asset</html>", { headers: { "content-type": "text/html" } }); } },
    DB: { prepare: (sql) => ({ bind: (...args) => ({ run: async () => { inserts.push({ sql, args }); return { meta: { changes: 1 } }; } }) }) },
    ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "",
    ...extra
  };
}
const post = (path, body, ip) => new Request("https://site.test" + path, { method: "POST", body: JSON.stringify(body), headers: { "content-type": "application/json", "cf-connecting-ip": ip || "1.1.1.1" } });
const call = (req, env = makeEnv()) => route(req, env, { waitUntil() {} });
const hasSecHeaders = (res) => { assert.equal(res.headers.get("x-content-type-options"), "nosniff"); assert.equal(res.headers.get("referrer-policy"), "strict-origin-when-cross-origin"); };

test("POST /api/event valid returns 204 and inserts a row", async () => {
  const env = makeEnv();
  const res = await call(post("/api/event", { kind: "search", q: "fasting", results: 3, page: "/" }, "2.2.2.2"), env);
  assert.equal(res.status, 204);
  assert.equal(env.inserts.length, 1);
  hasSecHeaders(res);
});

test("GET /api/event and /api/request return 405 with security headers", async () => {
  for (const p of ["/api/event", "/api/request"]) {
    const res = await call(new Request("https://site.test" + p));
    assert.equal(res.status, 405);
    assert.equal(res.headers.get("allow"), "POST");
    hasSecHeaders(res);
  }
});

test("POST /api/request returns 201 and stores status new", async () => {
  const env = makeEnv();
  const res = await call(post("/api/request", { text: "a topic on icons", source: "box" }, "3.3.3.3"), env);
  assert.equal(res.status, 201);
  assert.equal(env.inserts[0].args[3], "new");
  hasSecHeaders(res);
});

test("/api/request rate limit answers 429 on the sixth rapid request", async () => {
  const env = makeEnv();
  const codes = [];
  for (let i = 0; i < 7; i++) { codes.push((await call(post("/api/request", { text: "topic " + i, source: "box" }, "4.4.4.4"), env)).status); }
  assert.equal(codes[0], 201);
  assert.ok(codes.includes(429), codes.join());
});

test("unknown /api path is a 404 JSON answer", async () => {
  const res = await call(new Request("https://site.test/api/nope"));
  assert.equal(res.status, 404);
  assert.match(res.headers.get("content-type"), /json/);
  hasSecHeaders(res);
});

test("admin paths answer 503 when Access is not configured and never reach the assets", async () => {
  assetCalls.length = 0;
  for (const p of ["/admin", "/admin/", "/admin/index.html", "/admin/admin.js", "/admin/api/stats", "/admin/api/request-status", "/admin//admin.js", "/admin/nope"]) {
    const res = await call(new Request("https://site.test" + p));
    assert.equal(res.status, 503, p);
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("x-robots-tag"), "noindex, nofollow");
    hasSecHeaders(res);
  }
  assert.deepEqual(assetCalls, []);
});

test("admin with Access configured but no token is refused, assets untouched", async () => {
  assetCalls.length = 0;
  const env = makeEnv({ ACCESS_TEAM_DOMAIN: "team.cloudflareaccess.com", ACCESS_AUD: "aud" });
  const res = await call(new Request("https://site.test/admin/admin.js"), env);
  assert.ok(res.status === 401 || res.status === 403, String(res.status));
  assert.deepEqual(assetCalls, []);
});

test("everything else is served from the static assets", async () => {
  assetCalls.length = 0;
  for (const p of ["/", "/topics/fasting.html", "/data/index.json", "/robots.txt"]) {
    const res = await call(new Request("https://site.test" + p));
    assert.equal(res.status, 200);
    assert.equal(await res.text(), "<html>asset</html>");
  }
  assert.deepEqual(assetCalls, ["/", "/topics/fasting.html", "/data/index.json", "/robots.txt"]);
});
