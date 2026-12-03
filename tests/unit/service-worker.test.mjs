// Service worker (docs/app/sw.js): static precache analysis and decision-logic tests on a modelled Cache Storage.
// Real browser registration/offline behaviour is covered in tests/browser/service-worker.spec.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join, posix, relative } from "node:path";
import { makeEnv, cacheName, precacheList, ORIGIN } from "../helpers/sw-harness.mjs";

const APP = fileURLToPath(new URL("../../docs/app/", import.meta.url));
const ok = body => new Response(body, { status: 200, headers: { "content-type": "text/plain" } });
const normPre = list => new Set(list.filter(f => f.endsWith(".js") && !f.startsWith("..")).map(f => posix.normalize(f)));
// Every module reachable from js/main.js through static and dynamic imports.
function reachable() {
  const seen = new Set(), todo = ["js/main.js"];
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f)) continue; seen.add(f);
    const src = readFileSync(join(APP, f), "utf8"), dir = posix.dirname(f);
    for (const m of src.matchAll(/(?:\bfrom\s*|\bimport\s*\(\s*|^\s*import\s+)["'](\.[^"']+\.js)["']/gm)) todo.push(posix.normalize(posix.join(dir, m[1])));
  }
  return seen;
}

test("TC-SW-001 every precache entry exists in the deployed folder (a missing file would abort the whole installation)", () => {
  const missing = precacheList().filter(f => f !== "./" && !existsSync(join(APP, f))); assert.deepEqual(missing, []);
});

test("TC-SW-002 SW-002 every module reachable from main.js is in the precache list", () => {
  const pre = normPre(precacheList()), missing = [...reachable()].filter(f => !pre.has(f)).sort();
  assert.deepEqual(missing, [], "SW-002: " + missing.length + " modules not precached: " + missing.join(", "));
});

test("TC-SW-003 the cache name follows the moneycompass-v<N> convention that the activate step relies on", () => assert.match(cacheName(), /^moneycompass-v\d+$/));

test("TC-SW-004 online: the network response is returned and a copy is cached", async () => {
  const env = makeEnv({ fetchImpl: async () => ok("fresh") }); const ev = env.fetchEvent("/app/js/core.js"); const res = await ev.response;
  assert.equal(await res.text(), "fresh"); await new Promise(r => setTimeout(r, 5)); assert.equal(env.stores.get(cacheName()).size, 1);
});

test("TC-SW-005 offline: a previously cached file is served from the cache", async () => {
  const env = makeEnv({ fetchImpl: async () => ok("fresh") }); await env.fetchEvent("/app/js/core.js").response; await new Promise(r => setTimeout(r, 5));
  env.fetch = async () => { throw new TypeError("offline"); }; const res = await env.fetchEvent("/app/js/core.js").response; assert.equal(await res.text(), "fresh");
});

test("TC-SW-006 cross-origin and non-GET requests are not intercepted", () => {
  const env = makeEnv({ fetchImpl: async () => ok("x") });
  assert.equal(env.fetchEvent("https://api.nbp.pl/api/x").response, undefined);
  assert.equal(env.fetchEvent("/app/rates.json", { method: "POST", body: "x" }).response, undefined);
});

test("TC-SW-007 activate deletes only older moneycompass-* caches and takes control", async () => {
  const env = makeEnv({ fetchImpl: async () => ok("x") }); for (const n of ["moneycompass-v1", cacheName(), "other-app"]) await env.caches.open(n);
  await env.activate(); assert.deepEqual([...env.stores.keys()].sort(), [cacheName(), "other-app"].sort()); assert.equal(env.claimed, true);
});

test("TC-SW-008 SW-001 offline, a missing JavaScript module is not answered with the index.html page and status 200", async () => {
  const env = makeEnv({ fetchImpl: async () => ok("<html>shell</html>") }); await env.fetchEvent("/app/index.html").response; await new Promise(r => setTimeout(r, 5));
  env.fetch = async () => { throw new TypeError("offline"); };
  const res = await env.fetchEvent("/app/js/nope.js", { headers: { accept: "*/*" } }).response;
  assert.ok(!(res && res.status === 200 && (await res.text()).includes("shell")), "SW-001: index.html served as 200 for a script request");
});

test("TC-SW-009 SW-008 a server error (5xx) for a module falls back to the cached copy that is available", async () => {
  const env = makeEnv({ fetchImpl: async () => ok("good module") }); await env.fetchEvent("/app/js/charts.js").response; await new Promise(r => setTimeout(r, 5));
  env.fetch = async () => new Response("unavailable", { status: 503 });
  const res = await env.fetchEvent("/app/js/charts.js").response; assert.equal(res.status, 200, "SW-008: status " + res.status + ", cached copy ignored");
});

test("TC-SW-010 SW-004 repeated rates.json refreshes with different query strings do not accumulate cache entries", async () => {
  const env = makeEnv({ fetchImpl: async () => ok("{}") });
  for (let i = 1; i <= 4; i++) { await env.fetchEvent("/app/rates.json?t=" + i).response; await new Promise(r => setTimeout(r, 5)); }
  const n = [...env.stores.get(cacheName()).keys()].filter(k => k.includes("rates.json")).length; assert.equal(n, 1, "SW-004: " + n + " rates.json entries");
});

test("TC-SW-011 SW-009 one unavailable precache file does not abort the installation of the others", async () => {
  const env = makeEnv({ fetchImpl: async u => String(u).includes("apple-touch-icon") ? new Response("", { status: 503 }) : ok("x") });
  await assert.doesNotReject(env.install(), "SW-009: installation rejected");
});

test("TC-SW-012 offline, rates.json is answered with the NEWEST cached copy and marked X-MC-Offline (MC-RATES-01, SW-010)", async () => {
  const env = makeEnv({ fetchImpl: async () => ok('{"v":1}') });
  await env.fetchEvent("/app/rates.json?t=1").response; await new Promise(r => setTimeout(r, 5));
  env.fetch = async () => ok('{"v":2}'); await env.fetchEvent("/app/rates.json?t=2").response; await new Promise(r => setTimeout(r, 5));
  env.fetch = async () => { throw new TypeError("offline"); };
  const res = await env.fetchEvent("/app/rates.json?t=3").response;
  assert.equal(await res.text(), '{"v":2}'); assert.equal(res.headers.get("X-MC-Offline"), "1");
  env.fetch = async () => ok('{"v":3}'); const on = await env.fetchEvent("/app/rates.json?t=4").response; assert.equal(on.headers.get("X-MC-Offline"), null, "an online answer is never marked offline");
});
