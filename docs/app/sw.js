// MoneyCompass offline support: the newest version when online, the saved copy when offline.
// Your own data is never here – it stays in the browser's storage.
const CACHE = "moneycompass-v388";
const FILES = ["./", "index.html", "app.css", "hell.css", "manifest.webmanifest", "js/main.js", "js/tax-rates.js", "js/score-info.js", "js/glossary.js", "js/lang-new.js", "js/card-links.js", "js/page-hints.js", "js/tour.js", "js/lang-advisors.js", "js/version.js", "js/core.js", "js/db.js", "js/app.js", "js/ui.js", "js/charts.js",
  "js/csv.js", "js/rates.js", "js/offers.js", "js/pages-main.js", "js/pages-pro.js", "js/dialogs.js", "js/guide.js", "js/news.js", "js/calendar.js", "js/lang-table.js", "js/lang-extra.js",
  "js/advice.js", "js/assessment.js", "js/engine/index.js", "js/engine/state.js", "js/engine/snapshot.js", "js/engine/registry.js", "js/engine/advisors.js", "js/engine/tax-advisor.js", "js/engine/collect.js", "js/engine/wealth-math.js", "js/engine/wealth-advisor.js", "js/engine/invest-advisor.js", "js/engine/goal-advisor.js", "js/networth.js", "js/demo.js", "js/optcenter.js", "js/debts.js", "js/lock.js", "js/crypt.js", "js/savings-check.js", "js/backup.js", "js/import.js", "js/reports.js", "js/investments.js", "js/invest-import.js",
  "icons/icon-192.png", "icons/apple-touch-icon.png", "../logo.svg", "brand.svg"];

self.addEventListener("install", e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith("moneycompass-") && k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener("fetch", e => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;   // NBP, Excel library: straight to the internet
  // MC-RATES-01: rates.json is fetched with a changing ?t= query; it is cached under ONE key without the query, so the newest copy
  // replaces the older one (SW-004, SW-010), and an offline answer carries X-MC-Offline so the app never presents it as new.
  const rates = url.pathname.endsWith("rates.json"), key = rates ? url.origin + url.pathname : e.request;
  e.respondWith(
    // Always ask GitHub for the newest file (no old copies), the saved copy only when offline
    fetch(e.request.url, { cache: "no-cache" }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)); }
      return res;
    }).catch(() => caches.match(key).then(r => r && rates ? r.blob().then(b => new Response(b, { status: r.status, headers: { "Content-Type": "application/json", "X-MC-Offline": "1" } })) : r || caches.match("index.html")))
  );
});
