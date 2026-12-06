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
  const env = makeEnv({ fetchImpl: async () => ok("x") }); for (const n of ["moneycompass-v1", cacheName(), "other-app", "moneycompass-notes"]) await env.caches.open(n);
  await env.activate(); assert.deepEqual([...env.stores.keys()].sort(), [cacheName(), "other-app", "moneycompass-notes"].sort(), "another cache whose name only starts like MoneyCompass's stays (PRIV-03)"); assert.equal(env.claimed, true);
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

// ---------------------------------------------------------------- MC-TECH-01 (SW-001, SW-002, SW-003, SW-005, SW-007, SW-008, SW-009)
const typed = (body, type, status = 200) => new Response(body, { status, headers: { "content-type": type } });
const byType = async u => { const p = new URL(typeof u === "string" ? u : u.url).pathname; return p.endsWith(".css") ? typed("css", "text/css") : p.endsWith(".png") ? typed("png", "image/png") : p.endsWith(".svg") ? typed("<svg/>", "image/svg+xml")
  : p.endsWith(".json") || p.endsWith(".webmanifest") ? typed("{}", "application/json") : p.endsWith(".js") ? typed("js:" + p, "text/javascript") : typed("<html>app " + p + "</html>", "text/html"); };
const settle = () => new Promise(r => setTimeout(r, 5));
const offline = async () => { throw new TypeError("offline"); };

test("TC-SW-013 SW-001 offline: CSS, JSON, images and unknown files are never answered with the app page; navigations are", async () => {
  const env = makeEnv({ fetchImpl: byType }); await env.install(); env.fetch = offline;
  for (const u of ["/app/missing.css", "/app/data/x.json", "/app/icons/none.png", "/app/js/nope.js"]) {
    const res = await env.fetchEvent(u).response; assert.equal(res.status, 503, u); assert.ok(!(await res.text()).includes("<html"), u + " answered with the app page");
  }
  const nav = await env.event("fetch", { request: Object.defineProperty(new Request(ORIGIN + "/app/?demo=1"), "mode", { value: "navigate" }) }).response;
  assert.equal(nav.status, 200); assert.match(await nav.text(), /<html>app \/app\/<\/html>/, "a navigation gets the cached app page");
  const css = await env.fetchEvent("/app/app.css?v=3").response; assert.equal(await css.text(), "css", "a precached file asked with a query is the same file");
});

test("TC-SW-014 SW-009 a failed installation of an app file activates nothing: the partial cache is removed and the pages are told", async () => {
  const env = makeEnv({ fetchImpl: async u => String(u).endsWith("/js/charts.js") ? typed("down", "text/plain", 503) : byType(u) });
  await assert.rejects(env.install(), /was not installed: js\/charts\.js/);
  assert.equal(env.stores.has(cacheName()), false, "no incomplete cache is left");
  assert.equal(env.skipped, false, "an incomplete version never takes over");
  assert.deepEqual(JSON.parse(JSON.stringify(env.posted.map(m => [m.type, m.files]))), [["mc-sw-install-failed", ["js/charts.js"]]]);
  // an answer of the wrong type for an app file counts as a failure too (e.g. an HTML error page with status 200 for a module)
  const env2 = makeEnv({ fetchImpl: async u => String(u).endsWith("/js/core.js") ? typed("<html>portal</html>", "text/html") : byType(u) });
  await assert.rejects(env2.install()); assert.equal(env2.stores.has(cacheName()), false);
  // one retry: a single transient failure does not stop the installation
  let n = 0; const env3 = makeEnv({ fetchImpl: async u => String(u).endsWith("/js/db.js") && n++ === 0 ? (() => { throw new TypeError("blip"); })() : byType(u) });
  await env3.install(); assert.equal(env3.stores.get(cacheName()).size >= 60, true);
});

test("TC-SW-015 SW-003 an update waits while an older version runs; 'Update now' takes over only when no other MoneyCompass page is open", async () => {
  const first = makeEnv({ fetchImpl: byType }); await first.install(); assert.equal(first.skipped, true, "the first installation takes over at once");
  const upd = makeEnv({ fetchImpl: byType, active: true, pages: 2 }); await upd.install();
  assert.equal(upd.skipped, false, "with a running version the new one waits");
  await upd.message({ type: "mc-activate" });
  assert.equal(upd.skipped, false, "two pages open: not taken over"); assert.deepEqual(JSON.parse(JSON.stringify(upd.posted.map(m => [m.type, m.pages]))), [["mc-update-blocked", 2]]);
  upd.pages = 1; await upd.message({ type: "mc-activate" }); assert.equal(upd.skipped, true, "the only page asked: the new version takes over");
  await upd.message({ type: "something-else" });
});

test("TC-SW-016 SW-008 network error vs HTTP error: an error never replaces a cached copy; without a copy the error is passed on, never the app page", async () => {
  const env = makeEnv({ fetchImpl: byType }); await env.install();
  const before = await (await env.caches.open(cacheName())).match(ORIGIN + "/app/js/charts.js").then(r => r.text());
  env.fetch = async () => typed("err", "text/plain", 500);
  assert.equal(await (await env.fetchEvent("/app/js/charts.js").response).text(), before, "the cached copy is served");
  assert.equal(await (await (await env.caches.open(cacheName())).match(ORIGIN + "/app/js/charts.js")).text(), before, "and stays as it was");
  // a file of the app that is missing from the cache (e.g. removed by the browser): a 404/500 answer is passed on as it is, and nothing is stored
  const c = await env.caches.open(cacheName()); await c.delete(ORIGIN + "/app/js/news.js");
  const miss = await env.fetchEvent("/app/js/news.js").response; assert.equal(miss.status, 500);
  assert.equal(await c.match(ORIGIN + "/app/js/news.js"), undefined);
  env.fetch = async () => typed("<html>portal</html>", "text/html");
  const wrong = await env.fetchEvent("/app/js/news.js").response; assert.equal(wrong.status, 502, "an HTML page for a module is refused"); assert.equal(await c.match(ORIGIN + "/app/js/news.js"), undefined);
});

test("TC-SW-017 SW-008 rates.json: a server error or an answer of the wrong type serves the newest good copy marked X-MC-Offline (stale bank data is never shown as new)", async () => {
  const env = makeEnv({ fetchImpl: async () => typed('{"v":1}', "application/json") }); await env.fetchEvent("/app/rates.json?t=1").response; await settle();
  env.fetch = async () => typed("bad gateway", "text/plain", 502);
  let res = await env.fetchEvent("/app/rates.json?t=2").response; assert.equal(await res.text(), '{"v":1}'); assert.equal(res.headers.get("X-MC-Offline"), "1");
  env.fetch = async () => typed("<html>login</html>", "text/html");
  res = await env.fetchEvent("/app/rates.json?t=3").response; assert.equal(await res.text(), '{"v":1}'); assert.equal(res.headers.get("X-MC-Offline"), "1");
  const fresh = makeEnv({ fetchImpl: offline }); res = await fresh.fetchEvent("/app/rates.json").response; assert.equal(res.status, 503, "no copy yet: an error, not the app page");
});

test("TC-SW-018 no personal data and nothing outside the app in Cache Storage: only the precache list and rates.json are ever stored", async () => {
  const env = makeEnv({ fetchImpl: byType }); await env.install();
  for (const u of ["/app/tests/fixtures/x.json", "/tools/update-rates.mjs", "/app/report.html", "/app/js/core.js?x=1", "/app/rates.json?t=9", "/app/export.csv"]) { const r = env.fetchEvent(u).response; if (r) await r; }
  await settle();
  const keys = [...env.stores.get(cacheName()).keys()].map(k => new URL(k).pathname);
  const allowed = new Set([...precacheList().map(f => new URL(f, ORIGIN + "/app/sw.js").pathname), "/app/rates.json"]);
  assert.deepEqual(keys.filter(k => !allowed.has(k)), []);
  assert.ok(!precacheList().some(f => /(^|\/)(tests?|tools|reports?|audit)\//i.test(f)), "no tests, tools or reports in the precache list");
});

test("TC-SW-019 SW-002 the precache list holds every file the app page loads (styles, manifest, icons) and all of them exist", () => {
  const html = readFileSync(join(APP, "index.html"), "utf8"), pre = new Set(precacheList());
  const linked = [...html.matchAll(/(?:href|src)="([^"#?]+)/g)].map(m => m[1]).filter(f => !/^https?:/.test(f));
  assert.deepEqual(linked.filter(f => !pre.has(f)), []);
  const manifest = JSON.parse(readFileSync(join(APP, "manifest.webmanifest"), "utf8"));
  assert.deepEqual(manifest.icons.map(i => i.src.split("?")[0]).filter(f => !pre.has(f)), []);
});

test("TC-SW-020 SW-003 sw.js carries the hash of every precached file: a changed app file without a new worker version is caught (node tools/sw-stamp.mjs)", async () => {
  const { buildHash } = await import("../../tools/sw-stamp.mjs");
  const have = /const BUILD = "([^"]+)";/.exec(readFileSync(join(APP, "sw.js"), "utf8"))[1];
  assert.equal(have, buildHash(), "a precached file changed: run node tools/sw-stamp.mjs (it also moves the cache to a new version)");
});
