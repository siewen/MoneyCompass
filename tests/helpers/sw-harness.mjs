// Loads the UNMODIFIED docs/app/sw.js in a Node vm with a modelled Cache Storage / fetch, and fires install/activate/fetch events at it.
// This verifies the worker's decision logic only; real registration, caching and offline start-up are verified in the browser tests.
import { readFileSync } from "node:fs";
import vm from "node:vm";
export const swSource = readFileSync(new URL("../../docs/app/sw.js", import.meta.url), "utf8");
export const ORIGIN = "http://localhost:8123";

export function makeEnv({ fetchImpl } = {}) {
  const stores = new Map();                                   // cache name -> Map(url -> Response)
  const norm = (u, ignoreSearch) => { const x = new URL(typeof u === "string" ? u : u.url, ORIGIN + "/app/"); return ignoreSearch ? x.origin + x.pathname : x.href; };
  const cacheObj = name => ({
    put: async (req, res) => { stores.get(name).set(norm(req), res); },
    addAll: async urls => { for (const u of urls) { const r = await env.fetch(new URL(u, ORIGIN + "/app/").href); if (!r.ok) throw new TypeError("addAll: bad response " + r.status + " " + u); stores.get(name).set(norm(u), r); } },
  });
  const caches = {
    open: async n => { if (!stores.has(n)) stores.set(n, new Map()); return cacheObj(n); },
    keys: async () => [...stores.keys()],
    delete: async n => stores.delete(n),
    match: async (req, opts = {}) => { for (const m of stores.values()) for (const [k, v] of m) if (opts.ignoreSearch ? norm(k, true) === norm(req, true) : k === norm(req)) return v.clone(); },
  };
  const listeners = {};
  const env = { stores, caches, listeners, fetch: fetchImpl, claimed: false, skipped: false };
  const self = { addEventListener: (t, f) => { listeners[t] = f; }, skipWaiting: async () => { env.skipped = true; }, clients: { claim: async () => { env.claimed = true; } } };
  const sandbox = { self, caches, fetch: (...a) => env.fetch(...a), location: new URL(ORIGIN + "/app/sw.js"), URL, Response, Request, Promise };
  vm.runInNewContext(swSource, sandbox);
  env.event = (type, extra = {}) => { const ev = { ...extra, waits: [], waitUntil(p) { this.waits.push(p); }, respondWith(p) { this.response = p; } }; listeners[type](ev); return ev; };
  env.install = async () => { const ev = env.event("install"); await Promise.all(ev.waits); };
  env.activate = async () => { const ev = env.event("activate"); await Promise.all(ev.waits); };
  env.fetchEvent = (url, init = {}) => env.event("fetch", { request: Object.assign(new Request(new URL(url, ORIGIN).href, init), {}) });
  return env;
}
export const cacheName = () => /const CACHE = "([^"]+)"/.exec(swSource)[1];
export const precacheList = () => { const m = /const FILES = (\[[\s\S]*?\]);/.exec(swSource); return Array.from(vm.runInNewContext(m[1])); };
