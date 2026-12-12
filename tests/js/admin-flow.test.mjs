// Authenticated admin requests through the Worker: content-type check and CSP per response kind.
import test from "node:test";
import assert from "node:assert/strict";
import { route, SITE_CSP, ADMIN_CSP, API_CSP } from "../../src/worker.js";
import { resetCertCache } from "../../functions/_lib/access.js";

const DOMAIN = "team.cloudflareaccess.com", AUD = "aud-tag-1";
const b64 = (b) => Buffer.from(b).toString("base64url");
const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1" };
async function token() {
  const h = b64(JSON.stringify({ alg: "RS256", kid: "k1" })), p = b64(JSON.stringify({ aud: [AUD], iss: "https://" + DOMAIN, exp: Math.floor(Date.now() / 1000) + 300 }));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", kp.privateKey, new TextEncoder().encode(h + "." + p));
  return h + "." + p + "." + b64(Buffer.from(sig));
}
const realFetch = globalThis.fetch;
test.before(() => { globalThis.fetch = async () => new Response(JSON.stringify({ keys: [jwk] })); resetCertCache(); });
test.after(() => { globalThis.fetch = realFetch; });

const updates = [];
const env = {
  ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD,
  ASSETS: { fetch: async (req) => new Response(new URL(req.url).pathname.endsWith(".js") ? "//js" : "<html></html>", { headers: { "content-type": new URL(req.url).pathname.endsWith(".js") ? "text/javascript" : "text/html" } }) },
  DB: { prepare: (sql) => ({ bind: (...a) => ({ run: async () => { updates.push({ sql, a }); return { meta: { changes: 1 } }; } }) }) }
};
const call = (req) => route(req, env, { waitUntil() {} });
const authed = async (path, init = {}) => new Request("https://site.test" + path, { ...init, headers: { "Cf-Access-Jwt-Assertion": await token(), ...(init.headers || {}) } });

test("admin request-status: 415 for a wrong content-type, 200 for JSON with a charset", async () => {
  for (const ct of ["text/plain", "application/x-www-form-urlencoded", null]) {
    const res = await call(await authed("/admin/api/request-status", { method: "POST", body: JSON.stringify({ id: 1, status: "done" }), headers: ct ? { "content-type": ct } : {} }));
    assert.equal(res.status, 415, String(ct));
  }
  assert.equal(updates.length, 0);
  const ok = await call(await authed("/admin/api/request-status", { method: "POST", body: JSON.stringify({ id: 1, status: "done" }), headers: { "content-type": "Application/JSON; charset=UTF-8" } }));
  assert.equal(ok.status, 200);
  assert.equal(updates.length, 1);
});

test("admin HTML and scripts get the admin site CSP; admin JSON gets the strict one", async () => {
  const html = await call(await authed("/admin/"));
  assert.equal(html.headers.get("content-security-policy"), ADMIN_CSP);
  const js = await call(await authed("/admin/admin.js"));
  assert.equal(js.headers.get("content-security-policy"), ADMIN_CSP);
  const j = await call(await authed("/admin/api/nope"));
  assert.equal(j.headers.get("content-security-policy"), API_CSP);
  assert.equal(html.headers.get("x-frame-options"), "DENY");
  assert.ok(ADMIN_CSP.startsWith(SITE_CSP.split("style-src")[0]));
  assert.ok(!ADMIN_CSP.includes("script-src 'self' 'unsafe"));
});
