// MoneyCompass offline support (MC-TECH-01). Your own data is never here: it stays in the browser's storage (IndexedDB), never in Cache Storage.
//  * ONE version at a time: every file of the app is downloaded together into CACHE when this worker installs, and pages are served from that
//    cache only, so the modules of two releases are never mixed in one page (SW-003). A file the browser asks for with a query (?v=90) is the same file.
//  * Installation is all-or-nothing for the app's own files: when one of them cannot be downloaded (after one retry), this version is NOT installed,
//    its partial cache is removed, the version that is running stays, and the open pages are told (SW-009, SW-005). Optional files (icons, logos)
//    are cached when they are available and never block an installation.
//  * A new version installs next to the running one and WAITS: it takes over only when no page uses the old one any more, or when the user chooses
//    "Update now" in the app and no other MoneyCompass tab is open (the page asks with the message "mc-activate"). Nothing is forced into a running page.
//  * Offline or on a server error: navigations get the app page of this version; every other request gets its own cached copy or an error, NEVER the
//    app page in its place (SW-001). A server error, a missing answer or an answer of the wrong type never replaces a cached copy (SW-008).
//  * Only the files listed below and rates.json are ever stored. rates.json is fetched from the network first and cached under ONE key; an answer
//    from the cache carries X-MC-Offline, so the app never presents it as new (SW-004, SW-010).
const CACHE = "moneycompass-v427";
const BUILD = "sha256:9907416807c8da35fc75f7a4ca26eaf5452759225b490a0955172d2edc14d50a";
const FILES = ["./", "index.html", "app.css", "hell.css", "manifest.webmanifest", "js/main.js", "js/tax-rates.js", "js/score-info.js", "js/glossary.js", "js/lang-new.js", "js/card-links.js", "js/page-hints.js", "js/tour.js", "js/lang-advisors.js", "js/version.js", "js/privacy.js", "js/core.js", "js/db.js", "js/app.js", "js/ui.js", "js/charts.js",
  "js/csv.js", "js/rates.js", "js/offers.js", "js/pages-main.js", "js/pages-pro.js", "js/dialogs.js", "js/guide.js", "js/news.js", "js/calendar.js", "js/search.js", "js/office.js", "js/ics.js", "js/calendar-export.js", "js/lang-table.js", "js/lang-extra.js",
  "js/advice.js", "js/assessment.js", "js/engine/index.js", "js/engine/state.js", "js/engine/snapshot.js", "js/engine/registry.js", "js/engine/advisors.js", "js/engine/tax-advisor.js", "js/engine/collect.js", "js/engine/wealth-math.js", "js/engine/wealth-advisor.js", "js/engine/invest-advisor.js", "js/engine/goal-advisor.js", "js/networth.js", "js/demo.js", "js/optcenter.js", "js/debts.js", "js/lock.js", "js/crypt.js", "js/savings-check.js", "js/backup.js", "js/import.js", "js/reports.js", "js/investments.js", "js/invest-import.js",
  "js/about-help.js", "js/alive.js", "js/dash.js", "js/export-dialog.js", "js/nw.js", "js/ov-charts.js", "js/page-head.js", "js/taxes.js", "ux.css", "js/ux/modes.js", "js/ux/views.js", "js/ux/picker.js", "js/ux/settings.js",
  "icons/icon-192.png", "icons/icon-512.png", "icons/maskable-192.png", "icons/maskable-512.png", "icons/apple-touch-icon.png", "../logo.svg", "brand.svg"];
// Pictures only: when one of them cannot be downloaded the app still works completely, so it does not stop an installation
const OPTIONAL = new Set(["icons/icon-192.png", "icons/icon-512.png", "icons/maskable-192.png", "icons/maskable-512.png", "icons/apple-touch-icon.png", "../logo.svg", "brand.svg"]);

const at = f => new URL(f, location.href);
const PRECACHED = new Set(FILES.map(f => at(f).pathname));
const PAGE = at("./").pathname;
/** Is this answer really the file that was asked for (and not an error page, a portal page or the app page standing in for it)? */
function typeOk(path, res) {
  const t = (res.headers.get("content-type") || "").toLowerCase();
  if (path.endsWith("/") || path.endsWith(".html")) return true;            // the app page itself (a 200 answer; its type is not what goes wrong)
  if (t.includes("text/html")) return false;
  if (/\.(png|svg|ico|jpe?g|webp|gif)$/.test(path)) return t.startsWith("image/");
  return true;
}
const good = (path, res) => !!res && res.ok && res.status === 200 && typeOk(path, res);
/** One file of the app into cache c: true when a good copy was stored (one retry after a failure). */
async function precacheOne(c, f) {
  const u = at(f);
  for (let attempt = 0; attempt < 2; attempt++) {
    try { const res = await fetch(u.href, { cache: "reload" }); if (good(u.pathname, res)) { await c.put(u.href, res); return true; } } catch { /* network error: try once more */ }
  }
  return false;
}
async function tell(msg) {
  try { for (const w of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) w.postMessage(msg); } catch { /* no pages to tell */ }
}

self.addEventListener("install", e => e.waitUntil((async () => {
  const c = await caches.open(CACHE), failed = [];
  await Promise.all(FILES.map(async f => { if (!(await precacheOne(c, f)) && !OPTIONAL.has(f)) failed.push(f); }));
  if (failed.length) {
    await caches.delete(CACHE);                                      // nothing of an incomplete version stays behind
    await tell({ type: "mc-sw-install-failed", cache: CACHE, files: failed });
    throw new Error("MoneyCompass " + CACHE + " was not installed: " + failed.join(", ") + " could not be downloaded");
  }
  if (!self.registration?.active) await self.skipWaiting();            // the first installation: there is no running version to wait for
})()));

self.addEventListener("activate", e => e.waitUntil((async () => {
  // only older MoneyCompass caches (moneycompass-v<N>) are removed: another app's caches on the same site, even one whose name starts the same, are never touched (MC-PRIVACY-01 PRIV-03)
  for (const k of await caches.keys()) if (/^moneycompass-v\d+$/.test(k) && k !== CACHE) await caches.delete(k);
  await self.clients.claim();
  await tell({ type: "mc-sw-activated", cache: CACHE });
})()));

// "Update now" in the app: the waiting version takes over only when that page is the only MoneyCompass page (other tabs would otherwise keep running
// the old version's modules while they are served the new one's)
self.addEventListener("message", e => {
  if (e.data?.type !== "mc-activate") return;
  e.waitUntil((async () => {
    // every MoneyCompass page counts, also those the running version controls (from a WAITING worker, matchAll() without includeUncontrolled
    // lists only the pages this worker controls, which are none), but only pages of this app (the scope), not other pages of the same site
    const pages = (await self.clients.matchAll({ type: "window", includeUncontrolled: true })).filter(c => String(c.url).startsWith(self.registration.scope));
    if (pages.length <= 1) await self.skipWaiting();
    else e.source?.postMessage({ type: "mc-update-blocked", pages: pages.length });
  })());
});

self.addEventListener("fetch", e => {
  const req = e.request, url = new URL(req.url);
  if (req.method !== "GET" || url.origin !== location.origin) return;   // NBP, Excel library: straight to the internet
  if (url.pathname.endsWith("/rates.json")) { e.respondWith(rates(req, url)); return; }
  const nav = req.mode === "navigate";
  // not a file of the app: fetched as usual and never stored; offline it is an error, never the app page
  if (!nav && !PRECACHED.has(url.pathname)) { e.respondWith(fetch(req).catch(() => failure(503, "MoneyCompass is offline."))); return; }
  e.respondWith(app(url, nav));
});

const failure = (status, text) => new Response(text, { status, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
/** A file of the app (or a navigation): this version's cached copy; the network only when the copy is missing (and then it is stored when good). */
async function app(url, nav) {
  const path = nav ? (PRECACHED.has(url.pathname) && url.pathname.endsWith(".html") ? url.pathname : PAGE) : url.pathname;
  const c = await caches.open(CACHE);
  const hit = await c.match(url.origin + path, { ignoreSearch: true });
  if (hit) return hit;
  let res;
  try { res = await fetch(url.href, { cache: "no-cache" }); }
  catch { return failure(503, "MoneyCompass is offline and this file of the app is not stored in this browser yet."); }
  if (good(path, res)) { const copy = res.clone(); await c.put(url.origin + path, copy).catch(() => {}); return res; }
  if (res.ok && !typeOk(path, res)) return failure(502, "The server answered with a file of the wrong type, so it was not used.");
  return res;                                                           // a server error is passed on as an error, never as the app page
}

/** rates.json: the newest file from the network; the cached copy (marked X-MC-Offline) when the network fails or answers with an error. */
async function rates(req, url) {
  const key = url.origin + url.pathname, c = await caches.open(CACHE);
  const offline = async fallback => {
    const r = await c.match(key);
    return r ? new Response(await r.blob(), { status: 200, headers: { "Content-Type": "application/json", "X-MC-Offline": "1" } }) : fallback;
  };
  let res;
  try { res = await fetch(req.url, { cache: "no-cache" }); }
  catch { return offline(failure(503, "MoneyCompass is offline and no bank-rate file is stored in this browser yet.")); }
  if (good(url.pathname, res)) { await c.put(key, res.clone()).catch(() => {}); return res; }
  return offline(res);
}
