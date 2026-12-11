// Everything under /admin (the dashboard page, its script and the API) needs a valid Cloudflare Access token.
import { requireAccess } from "../_lib/access.js";

export async function onRequest({ request, env, next }) {
  const denied = await requireAccess(request, env);
  if (denied) { return denied; }
  const res = await next();
  const out = new Response(res.body, res);
  out.headers.set("cache-control", "no-store");
  out.headers.set("x-robots-tag", "noindex, nofollow");
  return out;
}
