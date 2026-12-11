import test from "node:test";
import assert from "node:assert/strict";
import { requireAccess, resetCertCache, sameOrigin } from "../../functions/_lib/access.js";

const DOMAIN = "team.cloudflareaccess.com", AUD = "aud-tag-1";
const b64 = (b) => Buffer.from(b).toString("base64url");
const kp = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = { ...(await crypto.subtle.exportKey("jwk", kp.publicKey)), kid: "k1" };

async function token(payload, { kid = "k1", key = kp.privateKey } = {}) {
  const h = b64(JSON.stringify({ alg: "RS256", kid })), p = b64(JSON.stringify(payload));
  const sig = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(h + "." + p));
  return h + "." + p + "." + b64(Buffer.from(sig));
}
const good = () => ({ aud: [AUD], iss: "https://" + DOMAIN, exp: Math.floor(Date.now() / 1000) + 300 });
let fetches = 0;
const fakeFetch = async (url) => { fetches++; assert.equal(url, "https://" + DOMAIN + "/cdn-cgi/access/certs"); return new Response(JSON.stringify({ keys: [jwk] })); };
const req = (t) => new Request("https://site.test/admin/api/stats", { headers: t ? { "Cf-Access-Jwt-Assertion": t } : {} });
const env = { ACCESS_TEAM_DOMAIN: DOMAIN, ACCESS_AUD: AUD };

test("unset env never falls open", async () => {
  resetCertCache();
  for (const e of [{}, { ACCESS_TEAM_DOMAIN: DOMAIN }, { ACCESS_AUD: AUD }, { ACCESS_TEAM_DOMAIN: "", ACCESS_AUD: "" }]) {
    const r = await requireAccess(req(await token(good())), e, fakeFetch);
    assert.equal(r.status, 503);
    assert.equal(await r.text(), "admin not configured");
  }
});

test("valid token passes; certs are cached", async () => {
  resetCertCache(); fetches = 0;
  assert.equal(await requireAccess(req(await token(good())), env, fakeFetch), null);
  assert.equal(await requireAccess(req(await token(good())), env, fakeFetch), null);
  assert.equal(fetches, 1);
});

test("rejections", async () => {
  resetCertCache();
  assert.equal((await requireAccess(req(null), env, fakeFetch)).status, 403);
  assert.equal((await requireAccess(req("a.b.c"), env, fakeFetch)).status, 403);
  assert.equal((await requireAccess(req(await token({ ...good(), aud: ["other"] })), env, fakeFetch)).status, 403);
  assert.equal((await requireAccess(req(await token({ ...good(), exp: 1 })), env, fakeFetch)).status, 403);
  assert.equal((await requireAccess(req(await token({ ...good(), iss: "https://evil.example" })), env, fakeFetch)).status, 403);
  const other = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
  assert.equal((await requireAccess(req(await token(good(), { key: other.privateKey })), env, fakeFetch)).status, 403);
  assert.equal((await requireAccess(req(await token(good(), { kid: "nope" })), env, fakeFetch)).status, 403);
});

test("same origin check", () => {
  const mk = (o) => new Request("https://site.test/admin/api/request-status", { method: "POST", headers: o ? { Origin: o } : {} });
  assert.ok(sameOrigin(mk(null)));
  assert.ok(sameOrigin(mk("https://site.test")));
  assert.ok(!sameOrigin(mk("https://evil.test")));
});
