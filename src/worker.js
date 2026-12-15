// Worker entry: the default export only. The routing, headers and retention code is in ./lib.js (see the note there).
import { route, cleanup } from "./lib.js";

export default {
  fetch(request, env, ctx) { return route(request, env, ctx); },
  scheduled(event, env, ctx) {
    const job = cleanup(env);
    if (ctx && ctx.waitUntil) { ctx.waitUntil(job); }
    return job;
  }
};
