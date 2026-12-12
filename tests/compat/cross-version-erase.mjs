// MC-PRIVACY-01 final deletion safety: cross-version compatibility test with the ACTUAL application files of two builds (not Build 318 code
// pretending to be older). Dedicated, reproducible, not part of the normal suite (it extracts two commits with git archive).
//
//   node tests/compat/cross-version-erase.mjs [--old <rev>] [--new <rev>|WORKTREE] [--out <file.json>]
//
// Defaults: --old 2c8a5a1 (main = Build 317 as published), --new WORKTREE (the Build 318 candidate in this checkout).
// The files are served at /MoneyCompass/ on 127.0.0.1 (the GitHub Pages path); "deploying" switches the served files from old to new.
// Disposable Chromium contexts (sandbox on), synthetic data only, external hosts answered locally (nothing reaches the internet).
//
// Scenarios
//   S0 normal update path (service worker on): a Build 317 tab is open; after the deployment a second tab still gets Build 317 (the service worker
//      serves one version) and "Update now" is refused while the other tab is open. Build 318 cannot start next to it this way.
//   S1 no service worker (a browser without one, or the worker not running): after the deployment a new tab runs Build 318 while the Build 317 tab is
//      still open WITH A PENDING UNSAVED CHANGE. Complete deletion is requested in Build 318; then the old tab saves, and finally reloads.
//   S2 service worker bypassed for one tab (a hard reload): the Build 317 tab is controlled by its worker; the other tab bypasses it and runs Build
//      318. Complete deletion is requested; then the old tab makes a NEW change and saves, and finally reloads.
// Each scenario records: the build of each tab, what the deletion dialog offers and says, every message shown, the stored records before and after
// (profiles, recovery copies, MoneyCompass keys), whether synthetic records came back, and whether unrelated data of the site (another app's local
// storage key, IndexedDB database and cache) survived.
import { execFileSync } from "node:child_process";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, extname, normalize, relative, isAbsolute, dirname } from "node:path";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import http from "node:http";

const REPO = fileURLToPath(new URL("../../", import.meta.url));
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
const OLD = arg("--old", "2c8a5a1"), NEW = arg("--new", "WORKTREE"), OUT = arg("--out", "");
const { chromium } = await import(pathToFileURL(join(REPO, "node_modules/@playwright/test/index.mjs")).href);

// ---------- the two builds, as committed ----------
const work = mkdtempSync(join(tmpdir(), "mc-xv-"));
const extract = rev => { const d = join(work, rev.replace(/\W/g, "_")); mkdirSync(d); const tar = join(work, rev.replace(/\W/g, "_") + ".tar");
  execFileSync("git", ["-C", REPO, "archive", "--format=tar", "-o", tar, rev, "docs"]); execFileSync("tar", ["-xf", "../" + rev.replace(/\W/g, "_") + ".tar"], { cwd: d }); return join(d, "docs"); };
const ROOTS = { old: extract(OLD), new: NEW === "WORKTREE" ? join(REPO, "docs") : extract(NEW) };
const revOf = r => r === "WORKTREE" ? "WORKTREE@" + execFileSync("git", ["-C", REPO, "rev-parse", "--short", "HEAD"]).toString().trim() + (execFileSync("git", ["-C", REPO, "status", "--porcelain", "docs"]).toString().trim() ? "+changes" : "")
  : execFileSync("git", ["-C", REPO, "rev-parse", "--short", r]).toString().trim();

// ---------- the site: /MoneyCompass/ = the deployed build ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json" };
let deployed = "old";
const srv = http.createServer(async (req, res) => {
  const u = new URL(req.url, "http://127.0.0.1"), send = (c, b, t = "text/plain") => { res.writeHead(c, { "content-type": t, "cache-control": "no-cache" }); res.end(b); };
  if (!u.pathname.startsWith("/MoneyCompass/")) return send(404, "not found");
  const root = ROOTS[deployed]; let p = decodeURIComponent(u.pathname.slice("/MoneyCompass".length)); if (p.endsWith("/")) p += "index.html";
  const file = normalize(join(root, p)), rel = relative(root, file); if (rel.startsWith("..") || isAbsolute(rel)) return send(403, "forbidden");
  try { if (!(await stat(file)).isFile()) throw 0; send(200, await readFile(file), TYPES[extname(file)] || "application/octet-stream"); } catch { send(404, "not found"); }
});
await new Promise(r => srv.listen(0, "127.0.0.1", r));
const SITE = "http://127.0.0.1:" + srv.address().port, APP = SITE + "/MoneyCompass/app/", JS = "/MoneyCompass/app/js/";
const browser = await chromium.launch({ chromiumSandbox: true });

// ---------- helpers ----------
const MARK = "SYNTH-XV";
async function context(sw) {
  const ctx = await browser.newContext({ serviceWorkers: sw ? "allow" : "block", locale: "en-US", viewport: { width: 1280, height: 800 } });
  await ctx.route(u => new URL(u).hostname !== "127.0.0.1", r => r.fulfill({ status: 204, body: "" }));
  return ctx;
}
function watch(page, name, log) {
  page.on("pageerror", e => log.errors.push(name + ": " + e.message));
  // "leave the page?" (unsaved changes): the user leaves, as when reloading anyway; any other browser dialog is dismissed
  page.on("dialog", d => { log.messages.push(name + " (browser " + d.type() + " dialog)" + (d.message() ? ": " + d.message() : "")); (d.type() === "beforeunload" ? d.accept() : d.dismiss()).catch(() => {}); });
}
const build = page => page.evaluate(async js => (await import(js + "version.js")).WEB_BUILD, JS);
const calm = async page => { for (let i = 0; i < 10; i++) { await page.waitForTimeout(350); const pop = page.locator(".popup-back.open").last(); if (!(await pop.count())) return;
  const agree = pop.locator('[name="agree"]'); if (await agree.count()) { await agree.check(); await pop.locator("[data-ok]").click(); continue; } await page.keyboard.press("Escape"); } };
const ready = async page => { await page.waitForSelector("#tabs [data-tab], .ux-nav, #page", { timeout: 30000 }); await calm(page); await page.waitForTimeout(600); };
const texts = page => page.evaluate(() => [...document.querySelectorAll("#toast, .toast, .popup-back.open .box, .popup-back.open .alert, #update-bar")].map(e => e.innerText.trim()).filter(Boolean));
/** Everything stored for MoneyCompass and the unrelated data of the site, read raw (no MoneyCompass code involved). */
const snapshot = page => page.evaluate(async mark => {
  const out = { profiles: [], recovery: [], metaKeys: [], mcKeys: [], other: {} };
  const db = await new Promise((res, rej) => { const r = indexedDB.open("moneycompass"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const all = n => new Promise(res => { if (!db.objectStoreNames.contains(n)) return res([]); const t = db.transaction(n), s = t.objectStore(n), k = s.getAllKeys(), v = s.getAll(); t.oncomplete = () => res(k.result.map((key, i) => [key, v.result[i]])); });
  for (const [id, p] of await all("profiles")) { let name = ""; try { name = JSON.parse(p.text).Settings.ProfileName || ""; } catch {} out.profiles.push({ id, rev: p.rev, name, synthetic: p.text.includes(mark), text: p.text }); }
  for (const [rid, c] of await all("recovery")) out.recovery.push({ rid, profileId: c.profileId, reason: c.reason, status: c.status, synthetic: String(c.text || "").includes(mark) });
  out.metaKeys = (await all("meta")).map(([k]) => k); db.close();
  for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("mc-")) out.mcKeys.push(k); }
  out.mcKeys.sort();
  out.other.localStorage = localStorage.getItem("otherapp:keep");
  out.other.cache = (await caches.keys()).includes("otherapp-cache");
  out.other.indexedDB = await new Promise(res => { const r = indexedDB.open("otherapp-db"); r.onsuccess = () => { const d = r.result; if (!d.objectStoreNames.contains("s")) { d.close(); return res(null); } const g = d.transaction("s").objectStore("s").get("k"); g.onsuccess = () => { d.close(); res(g.result ?? null); }; }; r.onerror = () => res(null); });
  return out;
}, MARK);
const unrelated = page => page.evaluate(async () => {
  localStorage.setItem("otherapp:keep", "1"); await (await caches.open("otherapp-cache")).put("/otherapp/x", new Response("x"));
  await new Promise(res => { const r = indexedDB.open("otherapp-db", 1); r.onupgradeneeded = () => r.result.createObjectStore("s"); r.onsuccess = () => { const d = r.result, t = d.transaction("s", "readwrite"); t.objectStore("s").put("kept", "k"); t.oncomplete = () => { d.close(); res(); }; }; });
});
/** Build 317: a synthetic profile with entries, a second profile, everything saved through the app's own code. */
const populate = page => page.evaluate(async ({ js, mark }) => {
  const c = await import(js + "core.js"), d = c.State.data;
  d.Settings.ProfileName = mark + " main";
  d.Expenses.push({ Id: "xv1", Date: "2026-11-03T00:00:00", Amount: 432.1, Category: "Food & groceries", Description: mark + " groceries", Essential: true });
  d.Holdings.push({ Id: "xv2", Name: mark + " savings", Amount: 12345, Safe: true, Currency: "PLN" });
  if (!(await c.save())) throw new Error("not saved");
  const first = c.State.id; if (!(await c.createProfile(mark + " second"))) throw new Error("create");
  c.State.data.Expenses.push({ Id: "xv3", Date: "2026-11-04T00:00:00", Amount: 9.99, Category: "Food & groceries", Description: mark + " second", Essential: true });
  if (!(await c.save())) throw new Error("not saved 2"); await c.switchTo(first); return first;
}, { js: JS, mark: MARK });
/** A change in the old tab that is NOT saved yet (as while an entry is being edited). */
const pendingChange = page => page.evaluate(async ({ js, mark }) => { const c = await import(js + "core.js");
  c.State.data.Expenses.push({ Id: "xv-pending", Date: "2026-11-05T00:00:00", Amount: 77.7, Category: "Food & groceries", Description: mark + " pending", Essential: false }); }, { js: JS, mark: MARK });
const newChange = page => page.evaluate(async ({ js, mark }) => { const c = await import(js + "core.js");
  c.State.data.Expenses.push({ Id: "xv-new", Date: "2026-11-06T00:00:00", Amount: 5.5, Category: "Food & groceries", Description: mark + " new", Essential: false }); }, { js: JS, mark: MARK });
const saveOld = page => page.evaluate(async js => { const c = await import(js + "core.js"); const ok = await c.save(); await new Promise(r => setTimeout(r, 400));
  return { saved: ok, storage: c.State.storage.state, conflict: !!c.State.conflict, conflictReason: c.State.conflict?.conflicts || null }; }, JS);
/** Ask for complete deletion in the new tab through its own interface, exactly as a user would (when it is offered at all). */
async function requestErase(page, log) {
  const r = { offered: null, dialogAlert: null, goEnabled: null, clicked: false, after: [] };
  await page.locator(".tab-settings").first().click();
  const pop = page.locator(".popup-back.open").last(); await pop.locator(".st-ui").waitFor({ state: "attached" });
  const tab = pop.locator('[data-ux-cat="data"]'); if (await tab.count()) await tab.click();
  const card = pop.locator("[data-privacy]"); await card.waitFor(); await card.locator('[data-pv="delete"]').click();
  const pick = page.locator(".pv-win").last(); await pick.waitFor();
  const all = pick.locator('[data-x="all"]'); r.offered = await all.count() > 0 ? await all.isEnabled() : false;
  r.pickText = (await pick.innerText()).split("\n").filter(l => /all MoneyCompass data|everything|not available/i.test(l));
  if (!r.offered) return r;
  await all.click();
  const w = page.locator(".pv-win").last(); await w.locator("[data-go]").waitFor();
  const alert = w.locator(".alert"); r.dialogAlert = (await alert.count()) ? (await alert.first().innerText()).trim() : null;
  await w.locator('input[name="sure"]').check(); await w.locator('input[name="word"]').fill("DELETE");
  r.goEnabled = await w.locator("[data-go]").isEnabled();
  if (r.goEnabled) { await w.locator("[data-go]").click(); r.clicked = true; await page.waitForTimeout(500); r.after = await texts(page); log.messages.push(...r.after.map(t => "new tab: " + t)); }
  return r;
}
const result = { test: "MC-PRIVACY-01 cross-version deletion safety", old: { rev: revOf(OLD) }, new: { rev: revOf(NEW) }, started: new Date().toISOString(), browser: "Chromium " + browser.version() + " (Playwright, sandbox on)", scenarios: {} };

// ---------- S0: the normal update path ----------
{
  deployed = "old"; const log = { errors: [], messages: [] }, ctx = await context(true), s = { log };
  const a = await ctx.newPage(); watch(a, "old tab", log);
  await a.goto(APP); await a.evaluate(() => { localStorage.setItem("mc-lang", "en"); localStorage.setItem("mc-terms", "2026-11-01"); });
  await a.evaluate(() => navigator.serviceWorker.ready); await a.reload(); await ready(a);
  s.oldTabBuild = await build(a); s.oldTabControlled = await a.evaluate(() => !!navigator.serviceWorker.controller); await populate(a);
  deployed = "new";
  const b = await ctx.newPage(); watch(b, "second tab", log); await b.goto(APP); await ready(b);
  s.secondTabBuild = await build(b);
  s.update = await b.evaluate(async () => { const reg = await navigator.serviceWorker.getRegistration(); await reg.update().catch(() => {});
    for (let i = 0; i < 60 && !reg.waiting; i++) await new Promise(r => setTimeout(r, 250));
    if (!reg.waiting) return { waiting: false };
    const answer = new Promise(res => { navigator.serviceWorker.addEventListener("message", e => { if (e.data?.type === "mc-update-blocked") res({ blocked: true, pages: e.data.pages }); }); setTimeout(() => res({ blocked: false }), 5000); });
    reg.waiting.postMessage({ type: "mc-activate" }); return { waiting: true, ...(await answer) }; });
  s.secondTabBuildAfterUpdateNow = await build(b); s.oldTabBuildAfter = await build(a);
  s.verdict = s.oldTabBuild === 317 && s.secondTabBuild === 317 && s.update.waiting && s.update.blocked ? "PASS: Build 318 does not start next to an open Build 317 tab on the normal update path" : "SEE DATA";
  result.scenarios.S0_normalUpdatePath = s; await ctx.close();
}

// ---------- S1 / S2: the new build runs next to an open old tab ----------
/** What the new tab changed in the stored profiles just by starting (the revision check of the old tab sees it as "changed in another window"). */
function startWrite(a, b) {
  const out = [];
  for (const p of b.profiles) { const o = a.profiles.find(x => x.id === p.id); if (!o || o.rev === p.rev) continue;
    const x = JSON.parse(o.text), y = JSON.parse(p.text), keys = [];
    for (const k of new Set([...Object.keys(x), ...Object.keys(y)])) if (JSON.stringify(x[k]) !== JSON.stringify(y[k])) {
      if (k === "Settings") for (const j of new Set([...Object.keys(x.Settings || {}), ...Object.keys(y.Settings || {})])) { if (JSON.stringify(x.Settings?.[j]) !== JSON.stringify(y.Settings?.[j])) keys.push("Settings." + j + ": " + JSON.stringify(x.Settings?.[j]) + " -> " + JSON.stringify(y.Settings?.[j])); }
      else keys.push(k); }
    out.push({ profile: p.name, rev: o.rev + " -> " + p.rev, changed: keys }); }
  return out;
}
const strip = x => { for (const p of x?.profiles || []) delete p.text; return x; };
async function mixed(name, { sw, pending }) {
  deployed = "old"; const log = { errors: [], messages: [] }, ctx = await context(sw), s = { log };
  const a = await ctx.newPage(); watch(a, "old tab", log);
  await a.goto(APP); await a.evaluate(() => { localStorage.setItem("mc-lang", "en"); localStorage.setItem("mc-terms", "2026-11-01"); });
  if (sw) await a.evaluate(() => navigator.serviceWorker.ready);
  await a.reload(); await ready(a); await unrelated(a);
  s.oldTabBuild = await build(a); await populate(a);
  if (pending) await pendingChange(a);
  s.beforeNewTab = await snapshot(a);
  deployed = "new";
  const b = await ctx.newPage(); watch(b, "new tab", log);
  if (sw) { const cdp = await ctx.newCDPSession(b); await cdp.send("Network.enable"); await cdp.send("Network.setBypassServiceWorker", { bypass: true }); }
  await b.goto(APP); await ready(b);
  s.newTabBuild = await build(b);
  s.before = await snapshot(b);
  s.newTabStartWrite = startWrite(s.beforeNewTab, s.before);
  s.erase = await requestErase(b, log);
  await b.waitForTimeout(1500);                                         // the new tab reloads itself after a deletion
  s.afterErase = await snapshot(b);
  s.oldTabMessagesAfterErase = await texts(a);
  if (!pending) await newChange(a);
  s.oldTabSave = await saveOld(a);
  s.oldTabMessagesAfterSave = await texts(a); log.messages.push(...s.oldTabMessagesAfterSave.map(t => "old tab: " + t));
  s.afterOldSave = await snapshot(b);
  await a.reload(); await ready(a); s.oldTabBuildAfterReload = await build(a); await a.waitForTimeout(500);
  s.afterOldReload = await snapshot(b);
  s.oldTabAfterReload = await a.evaluate(async js => { const c = await import(js + "core.js"); return { storage: c.State.storage.state, profiles: c.profiles().map(p => p.name), copies: c.State.copyCount }; }, JS);
  const synth = x => ({ profiles: x.profiles.filter(p => p.synthetic).length, recovery: x.recovery.filter(r => r.synthetic).length });
  const deleted = s.erase.clicked && synth(s.afterErase).profiles === 0 && synth(s.afterErase).recovery === 0;
  const recreated = deleted && (synth(s.afterOldSave).profiles + synth(s.afterOldSave).recovery + synth(s.afterOldReload).profiles + synth(s.afterOldReload).recovery) > 0;
  const success = s.erase.after.some(t => /was deleted/i.test(t));
  s.findings = {
    deletionOffered: s.erase.offered, deletionPerformed: deleted, successMessageShown: success,
    syntheticRecordsBefore: synth(s.before), syntheticRecordsAfterErase: synth(s.afterErase), syntheticRecordsAfterOldSave: synth(s.afterOldSave), syntheticRecordsAfterOldReload: synth(s.afterOldReload),
    deletedRecordsRecreated: recreated,
    falseSuccess: success && recreated,
    dataUnchangedWhenNotDeleted: !deleted ? synth(s.afterOldSave).profiles >= synth(s.before).profiles : null,
    unrelatedDataKept: s.afterOldReload.other.localStorage === "1" && s.afterOldReload.other.cache === true && s.afterOldReload.other.indexedDB === "kept",
  };
  s.verdict = s.findings.deletedRecordsRecreated ? "FAIL: records deleted by the new build were written back by the old tab" + (success ? " after a success message" : "")
    : !s.findings.deletionOffered || !s.erase.goEnabled ? (s.findings.dataUnchangedWhenNotDeleted && s.findings.unrelatedDataKept && !success ? "PASS: complete deletion not available; nothing deleted, no success message, the old tab keeps working, unrelated data kept" : "SEE DATA")
    : "SEE DATA";
  for (const k of ["beforeNewTab", "before", "afterErase", "afterOldSave", "afterOldReload"]) strip(s[k]);
  result.scenarios[name] = s; await ctx.close();
}
await mixed("S1_noServiceWorker_pendingChange", { sw: false, pending: true });
await mixed("S2_hardReloadBypass_newChangeAfterErase", { sw: true, pending: false });

result.finished = new Date().toISOString();
result.summary = Object.fromEntries(Object.entries(result.scenarios).map(([k, v]) => [k, v.verdict]));
await browser.close(); srv.close(); rmSync(work, { recursive: true, force: true });
const json = JSON.stringify(result, null, 2);
if (OUT) { mkdirSync(dirname(OUT), { recursive: true }); writeFileSync(OUT, json); }
console.log(JSON.stringify(result.summary, null, 2));
const failed = Object.values(result.summary).some(v => !v.startsWith("PASS"));
process.exitCode = failed ? 1 : 0;
