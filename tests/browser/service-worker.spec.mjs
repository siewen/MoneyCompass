// Service worker and offline behaviour in a real browser (Chromium, loopback server with failure injection, disposable context).
// Mixed-version deployment (SW-003) is NOT covered: it needs a controlled two-version deployment; see the limitation in the test report.
import { test, expect, openApp, clearDialogs, goTab, mainText, BAD_TEXT } from "./support.mjs";
import { readFileSync } from "node:fs";

const PRECACHE = JSON.parse(JSON.stringify([...(/const FILES = (\[[\s\S]*?\]);/.exec(readFileSync(new URL("../../docs/app/sw.js", import.meta.url), "utf8"))[1].matchAll(/"([^"]+)"/g))].map(m => m[1])));
const CACHE = /const CACHE = "([^"]+)"/.exec(readFileSync(new URL("../../docs/app/sw.js", import.meta.url), "utf8"))[1];
test.beforeEach(async ({ server }) => { await server.reset(); });

/** Online first visit; wait until the worker controls the page; one controlled reload so the runtime cache is warm. */
async function warm(browser, server, opts = {}) {
  const a = await openApp(browser, server, { sw: "allow", ...opts }); const { page } = a;
  await page.waitForSelector('[name="agree"]'); await clearDialogs(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 });
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3); return a;
}
const cacheKeys = page => page.evaluate(async c => (await (await caches.open(c)).keys()).map(r => new URL(r.url).pathname), CACHE);

test("TC-SWB-001 the worker registers, activates, controls the page, and precaches every listed file", async ({ browser, server }) => {
  const a = await openApp(browser, server, { sw: "allow" }); const { page } = a; await page.waitForSelector('[name="agree"]');
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 });
  const regs = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length); expect(regs).toBe(1);
  const keys = await cacheKeys(page), want = PRECACHE.filter(f => f !== "./" && !f.startsWith("..")).map(f => "/app/" + f.replace(/^\.\//, ""));
  const missing = want.filter(w => !keys.includes(w)); expect(missing).toEqual([]); await a.context.close();
});

test("TC-SWB-002 offline start after a warm visit: the app renders from the cache and the stored data is shown", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  await page.evaluate(() => { localStorage.setItem("mc-offline-probe", "1"); }); await context.setOffline(true); await page.reload();
  await page.waitForSelector("#tabs [data-tab]", { timeout: 15000 }); await clearDialogs(page, 3); await goTab(page, "expenses");
  expect((await mainText(page)).length).toBeGreaterThan(40); expect(await mainText(page)).not.toMatch(BAD_TEXT); await context.close();
});

test("TC-SWB-003 SW-002 every lazily loaded module is available offline after a normal online session", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a; await context.setOffline(true);
  const bad = await page.evaluate(async () => { const out = []; for (const m of ["taxes", "tax-rates", "page-head", "about-help", "alive", "dash", "export-dialog", "nw", "ov-charts"]) { try { await import("/app/js/" + m + ".js?offline-probe"); } catch (e) { out.push(m); } } return out; });
  expect(bad, "SW-002: modules unavailable offline: " + bad.join(", ")).toEqual([]); await context.close();
});

test("TC-SWB-004 SW-001 offline, a request for a file that does not exist is not answered with the index.html page and status 200", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a; await context.setOffline(true);
  const r = await page.evaluate(async () => { const x = await fetch("/app/js/nope.js"); return { status: x.status, type: x.headers.get("content-type") }; });
  expect(!(r.status === 200 && /html/.test(r.type || "")), "SW-001: HTTP " + r.status + " " + r.type + " for a missing script").toBe(true); await context.close();
});

test("TC-SWB-005 SW-008 a temporary server error (503) on one module does not stop the app starting while a cached copy exists", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  await server.ctl("rule", { match: "/app/js/charts.js", status: 503 }); await page.reload(); await page.waitForTimeout(3500);
  const ok = await page.locator("#tabs [data-tab]").count(); expect(ok > 0, "SW-008: the application did not start (503 on charts.js, cached copy ignored)").toBe(true); await context.close();
});

test("TC-SWB-006 SW-009 one unavailable precache file does not prevent the worker from installing", async ({ browser, server }) => {
  await server.ctl("rule", { match: "/app/icons/apple-touch-icon.png", status: 503 });
  const a = await openApp(browser, server, { sw: "allow" }), { page } = a; await page.waitForSelector('[name="agree"]'); await page.waitForTimeout(5000);
  const regs = await page.evaluate(async () => { const r = await navigator.serviceWorker.getRegistrations(); return r.filter(x => x.active).length; });
  expect(regs, "SW-009: no active service worker after one precache URL answered 503").toBe(1); await a.context.close();
});

test("TC-SWB-007 SW-004 repeated rates refreshes do not create one cache entry per refresh", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  await page.evaluate(async () => { const { Rates } = await import("/app/js/rates.js"); const c = await import("/app/js/core.js"); c.State.data.Settings.OnlineRates = true; for (let i = 0; i < 4; i++) { await Rates.refresh(true); await new Promise(r => setTimeout(r, 300)); } });
  const n = (await cacheKeys(page)).filter(k => k.includes("rates.json")).length; expect(n, "SW-004: " + n + " rates.json cache entries").toBeLessThanOrEqual(1); await context.close();
});

test("TC-SWB-008 SW-010 offline, the newest cached rates.json is served", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  await server.ctl("swap", { path: "/app/rates.json", file: "rates/swap-older.json" }); await page.evaluate(() => fetch("/app/rates.json?t=1").then(r => r.text())); await page.waitForTimeout(300);
  await server.ctl("swap", { path: "/app/rates.json", file: "rates/swap-newer.json" }); await page.evaluate(() => fetch("/app/rates.json?t=2").then(r => r.text())); await page.waitForTimeout(300);
  await context.setOffline(true); const usd = await page.evaluate(async () => (await (await fetch("/app/rates.json?t=3")).json()).Usd);
  expect(usd, "SW-010: offline rates.json has Usd=" + usd + " (the older copy)").toBe(4.11); await context.close();
});

// Rev: MC-RATES-01 — schema-2 dataset (frozen copy of the 2026-12-03 live run) and a fixed clock, so the offers stay "current" whatever day the test runs.
test("TC-SWB-009 the verification date shown for offers is the offers' own verification time, preserved across a refresh and offline (Rev: MC-RATES-01)", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a, VERIFIED = "2026-12-03T09:16:06.201Z", CLOCK = Date.parse("2026-12-03T12:00:00.000Z");
  await server.ctl("swap", { path: "/app/rates.json", file: "rates/live-dataset-2026-12-03.json" });
  const r = await page.evaluate(async clock => { const { Rates } = await import("/app/js/rates.js"); const c = await import("/app/js/core.js"); c.State.data.Settings.OnlineRates = true; Rates.now = () => clock; await Rates.refresh(true); return Rates.checked; }, CLOCK);
  expect(r).toBe(VERIFIED); await page.waitForTimeout(300); await context.setOffline(true); await page.reload(); await page.waitForSelector("#tabs [data-tab]", { timeout: 15000 });
  const after = await page.evaluate(async clock => { const { Rates } = await import("/app/js/rates.js"); Rates.now = () => clock; return Rates.checked; }, CLOCK);
  expect(after).toBe(VERIFIED); await context.close();
});

test("TC-SWB-010 SW-007 going offline right after the first visit (before any controlled reload), the app still starts or explains why not", async ({ browser, server }) => {
  const a = await openApp(browser, server, { sw: "allow" }), { page, context } = a; await page.waitForSelector('[name="agree"]'); await clearDialogs(page);
  await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 15000 }); await context.setOffline(true); await page.reload(); await page.waitForTimeout(4000);
  const started = (await page.locator("#tabs [data-tab]").count()) > 0, txt = await page.evaluate(() => document.body.innerText.trim());
  expect(started || txt.length > 40, "SW-007: offline reload after the first visit shows " + JSON.stringify(txt.slice(0, 60))).toBe(true); await context.close();
});
