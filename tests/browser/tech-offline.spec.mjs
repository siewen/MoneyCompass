// MC-TECH-01 (SW-001, SW-002, SW-003, SW-005, SW-007, SW-008, SW-009) in a real Chromium: the real service worker, real Cache Storage, the loopback test
// server with failure injection, disposable contexts. The update rehearsal installs the PREVIOUS production worker first
// (tests/fixtures/sw/sw-previous-v391-d5aecdc.js = docs/app/sw.js of commit d5aecdc, byte for byte) and then lets the browser find the new one, so the
// old → new path is the browser's own update mechanism, not a model. NOT covered: browsers other than Chromium; a real hosting provider (GitHub Pages)
// with its own HTTP caching; an update across more than one version. Synthetic data only.
import { test, expect, openApp, clearDialogs } from "./support.mjs";
import { readFileSync } from "node:fs";

const SW_SRC = readFileSync(new URL("../../docs/app/sw.js", import.meta.url), "utf8");
const CACHE = /const CACHE = "([^"]+)"/.exec(SW_SRC)[1], OLD = "moneycompass-v391";
const PRECACHE = [...(/const FILES = (\[[\s\S]*?\]);/.exec(SW_SRC)[1].matchAll(/"([^"]+)"/g))].map(m => m[1]);
const PATHS = PRECACHE.map(f => new URL(f, "http://x/app/").pathname);
test.beforeEach(async ({ server }) => { await server.reset(); });

const controlled = page => page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 });
async function warm(browser, server) {
  const a = await openApp(browser, server, { sw: "allow" }); const { page } = a;
  await page.waitForSelector('[name="agree"]'); await clearDialogs(page); await controlled(page);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3); return a;
}
const cacheNames = page => page.evaluate(() => caches.keys());
const cachePaths = (page, name = CACHE) => page.evaluate(async c => (await (await caches.open(c)).keys()).map(r => new URL(r.url).pathname), name);
const offline = page => page.evaluate(async () => (await import("/app/js/main.js")).Offline);
/** Polls an (async) condition in the page until it is true; fails after ms. */
async function waitFor(page, fn, arg, ms = 20000) { const end = Date.now() + ms; while (Date.now() < end) { if (await page.evaluate(fn, arg) === true) return; await page.waitForTimeout(200); } throw new Error("condition not reached: " + fn); }

for (const [id, label, rule] of [
  ["TC-SWB-011", "SW-009 a core file that cannot be downloaded (503)", { match: "/app/js/export-dialog.js", status: 503 }],
  ["TC-SWB-012", "SW-001/SW-008 a core script answered with an HTML page (200, text/html)", { match: "/app/js/export-dialog.js", status: 200, type: "text/html; charset=utf-8", body: "<!doctype html><title>portal</title>" }],
]) {
  test(`${id} ${label}: the first installation is not activated, no partial cache stays, the page is told, the app works online`, async ({ browser, server }) => {
    await server.ctl("rule", rule);
    const a = await openApp(browser, server, { sw: "allow" }), { page } = a; await page.waitForSelector('[name="agree"]'); await clearDialogs(page);
    await waitFor(page, async () => (await import("/app/js/main.js")).Offline.state === "failed");
    await page.waitForTimeout(500);
    const r = await page.evaluate(async () => { const regs = await navigator.serviceWorker.getRegistrations(); return { active: regs.filter(x => x.active).length, controller: !!navigator.serviceWorker.controller }; });
    expect(r).toEqual({ active: 0, controller: false });
    expect((await cacheNames(page)).filter(n => n.startsWith("moneycompass-")), "no cache of the failed version").toEqual([]);
    const o = await offline(page); expect(o.reason).toContain("js/export-dialog.js");
    expect(await page.locator("#tabs [data-tab]").count()).toBeGreaterThan(0);
    await a.context.close();
  });
}

test("TC-SWB-013 SW-002 offline after a warm visit: scripts, styles, the manifest and the stored rates.json come back with their own types (never the app page)", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  await page.evaluate(() => fetch("/app/rates.json?t=1").then(r => r.text()));
  await context.setOffline(true);
  const r = await page.evaluate(async () => { const out = {}; for (const p of ["/app/js/charts.js", "/app/js/export-dialog.js", "/app/app.css", "/app/manifest.webmanifest", "/app/rates.json?t=2", "/app/js/taxes.js?v=99"]) {
    const x = await fetch(p); out[p] = [x.status, (x.headers.get("content-type") || "").split(";")[0], x.headers.get("x-mc-offline"), (await x.text()).trimStart().slice(0, 15).toLowerCase().startsWith("<!doctype")]; } return out; });
  expect(r["/app/js/charts.js"]).toEqual([200, "text/javascript", null, false]);
  expect(r["/app/js/export-dialog.js"]).toEqual([200, "text/javascript", null, false]);
  expect(r["/app/app.css"]).toEqual([200, "text/css", null, false]);
  expect(r["/app/manifest.webmanifest"]).toEqual([200, "application/manifest+json", null, false]);
  expect(r["/app/rates.json?t=2"]).toEqual([200, "application/json", "1", false]);
  expect(r["/app/js/taxes.js?v=99"][0]).toBe(200);
  await context.close();
});

test("TC-SWB-014 SW-008 online server errors and wrong answers never replace a cached file: a 500 and an HTML page for a script leave the cached copy in use and unchanged", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  const read = p => page.evaluate(async ([c, p]) => (await (await (await caches.open(c)).match(p)).text()), [CACHE, p]);
  const before = { js: await read("/app/js/charts.js"), css: await read("/app/app.css") };
  await server.ctl("rule", { match: "/app/js/charts.js", status: 500 });
  await server.ctl("rule", { match: "/app/app.css", status: 200, type: "text/html; charset=utf-8", body: "<!doctype html><title>portal</title>" });
  const r = await page.evaluate(async () => { const a = await fetch("/app/js/charts.js?x=1"), b = await fetch("/app/app.css?x=1"); return [a.status, (await a.text()).length > 100, b.status, (b.headers.get("content-type") || "").split(";")[0]]; });
  expect(r).toEqual([200, true, 200, "text/css"]);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  expect(await read("/app/js/charts.js")).toBe(before.js); expect(await read("/app/app.css")).toBe(before.css);
  await context.close();
});

test("TC-SWB-015 SW-001 / privacy: only the app's own files (and rates.json) are ever cached; unknown files, tests, tools and reports are not; no profile data is in Cache Storage", async ({ browser, server }) => {
  const a = await warm(browser, server), { page, context } = a;
  await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "p1", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "SYNTH-PRIVATE-MARKER", Essential: true }); await c.save();
    for (const p of ["/app/js/nope.js", "/tests/run-gate.mjs", "/tools/sw-stamp.mjs", "/app/report.md", "/app/rates.json?t=5"]) { try { await (await fetch(p)).text(); } catch { /* fine */ } } });
  const keys = await cachePaths(page), allowed = new Set([...PATHS, "/app/rates.json"]);
  expect(keys.filter(k => !allowed.has(k)), "unexpected cache entries").toEqual([]);
  const marker = await page.evaluate(async () => { for (const n of await caches.keys()) for (const r of await (await caches.open(n)).keys()) if ((await (await (await caches.open(n)).match(r)).text()).includes("SYNTH-PRIVATE-MARKER")) return r.url; return null; });
  expect(marker, "profile data in Cache Storage").toBeNull();
  await context.close();
});

/** The previous production worker (d5aecdc, moneycompass-v391) controls a page that has a synthetic entry; then the new sw.js is served. */
async function oldVersion(browser, server) {
  await server.ctl("swap", { path: "/app/sw.js", file: "sw/sw-previous-v391-d5aecdc.js" });
  const a = await openApp(browser, server, { sw: "allow" }), { page } = a; await page.waitForSelector('[name="agree"]'); await clearDialogs(page); await controlled(page);
  await waitFor(page, c => caches.has(c), OLD);
  await page.evaluate(async () => { await (await caches.open("other-app-cache")).put("/other/thing.txt", new Response("not ours"));   // another app's cache on the same site
    const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "u1", Date: "2026-11-01T00:00:00", Amount: 12.34, Category: "Food", Description: "SYNTH-BEFORE-UPDATE", Essential: true });
    if (!(await c.save())) throw new Error("PREP: not saved"); });
  await server.reset();                                                 // from now on the new version is on the server
  return a;
}
const findUpdate = page => page.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); await reg.update(); });
const entries = page => page.evaluate(async () => (await import("/app/js/core.js")).State.data.Expenses.map(e => [e.Description, e.Amount]));

test("TC-SWB-016 SW-003/SW-005 old → new update rehearsal: the new version installs and WAITS, the old one keeps running, 'Update now' switches once, data and other caches stay", async ({ browser, server }) => {
  const a = await oldVersion(browser, server), { page } = a;
  await findUpdate(page);
  await waitFor(page, async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  const mid = await page.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); return { waiting: !!reg.waiting, active: reg.active?.state, names: await caches.keys() }; });
  expect(mid.waiting).toBe(true); expect(mid.active).toBe("activated");
  expect(mid.names).toEqual(expect.arrayContaining([OLD, CACHE, "other-app-cache"]));
  const bar = page.locator("#update-bar"); await expect(bar).toBeVisible(); await expect(bar).toContainText("A new version of MoneyCompass is ready");
  await Promise.all([page.waitForEvent("load", { timeout: 20000 }), bar.locator("[data-up]").click()]);
  await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  const after = await page.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); return { waiting: !!reg.waiting, names: await caches.keys(), other: await (await (await caches.open("other-app-cache")).match("/other/thing.txt"))?.text() }; });
  expect(after.waiting).toBe(false);
  expect(after.names).toContain(CACHE); expect(after.names).not.toContain(OLD); expect(after.names).toContain("other-app-cache"); expect(after.other).toBe("not ours");
  expect(await entries(page)).toEqual([["SYNTH-BEFORE-UPDATE", 12.34]]);
  // the new version serves its own files: one file of the app that the old version never stored is now available offline
  await a.context.setOffline(true);
  expect(await page.evaluate(async () => (await fetch("/app/js/export-dialog.js")).status)).toBe(200);
  await a.context.close();
});

test("TC-SWB-017 SW-003 two open tabs: 'Update now' is refused with an explanation while another MoneyCompass tab runs the old version; after it is closed the update proceeds", async ({ browser, server }) => {
  const a = await oldVersion(browser, server), { page, context } = a;
  const other = await context.newPage(); await other.goto(server.url + "/app/"); await other.waitForSelector("#tabs [data-tab]");
  await findUpdate(page);
  await waitFor(page, async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  const bar = page.locator("#update-bar"); await expect(bar).toContainText("A new version of MoneyCompass is ready");
  await bar.locator("[data-up]").click();
  await expect(bar).toContainText("Close the other MoneyCompass tabs or windows first", { timeout: 10000 });
  expect(await page.evaluate(async () => !!(await navigator.serviceWorker.getRegistration()).waiting)).toBe(true);
  expect(await page.evaluate(() => caches.keys())).toContain(OLD);
  await other.close();
  await Promise.all([page.waitForEvent("load", { timeout: 20000 }), bar.locator("[data-up]").click()]);
  await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  expect(await page.evaluate(() => caches.keys())).not.toContain(OLD);
  expect(await entries(page)).toEqual([["SYNTH-BEFORE-UPDATE", 12.34]]);
  await context.close();
});

test("TC-SWB-019 SW-003 'Update now' while a change is still being stored: the switch waits for the save, the change is there after the update", async ({ browser, server }) => {
  const a = await oldVersion(browser, server), { page } = a;
  await findUpdate(page);
  await waitFor(page, async () => !!(await navigator.serviceWorker.getRegistration()).waiting);
  const bar = page.locator("#update-bar"); await expect(bar).toContainText("A new version of MoneyCompass is ready");
  // the next write of the profile is kept open for 1.5 s (the transaction stays busy with harmless reads), as on a slow disk
  await page.evaluate(async () => { const P = IDBObjectStore.prototype, put = P.put; let held = false;
    P.put = function (...x) { const q = put.apply(this, x); if (this.name === "profiles" && !held) { held = true; const st = this, end = Date.now() + 1500; const spin = () => { if (Date.now() < end) st.get("__hold").onsuccess = spin; }; spin(); } return q; };
    const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "u2", Date: "2026-11-02T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-SAVED-DURING-UPDATE", Essential: true }); c.save(); });
  await Promise.all([page.waitForEvent("load", { timeout: 20000 }), bar.locator("[data-up]").click()]);
  await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  expect(await page.evaluate(() => caches.keys())).not.toContain(OLD);
  expect(await entries(page)).toEqual([["SYNTH-BEFORE-UPDATE", 12.34], ["SYNTH-SAVED-DURING-UPDATE", 5]]);
  await a.context.close();
});

test("TC-SWB-018 SW-009 a new version that cannot be downloaded completely is not installed: the old version keeps running with its cache, the page is told, the data stays", async ({ browser, server }) => {
  const a = await oldVersion(browser, server), { page } = a;
  await server.ctl("rule", { match: "/app/js/export-dialog.js", status: 503 });
  await findUpdate(page).catch(() => { /* update() rejects when the installation fails */ });
  await waitFor(page, async () => (await import("/app/js/main.js")).Offline.state === "install-failed");
  await page.waitForTimeout(500);
  const r = await page.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); return { waiting: !!reg.waiting, installing: !!reg.installing, active: reg.active?.state, controller: !!navigator.serviceWorker.controller, names: await caches.keys() }; });
  expect(r).toMatchObject({ waiting: false, installing: false, active: "activated", controller: true });
  expect(r.names).toContain(OLD); expect(r.names).not.toContain(CACHE);
  await expect(page.locator("#update-bar")).toBeHidden();
  expect(await entries(page)).toEqual([["SYNTH-BEFORE-UPDATE", 12.34]]);
  await server.reset(); await a.context.close();
});
