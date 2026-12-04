// MC-RELEASE-01 update rehearsal (§54) and rollback rehearsal (§56) in a real browser: one disposable context, loopback only, synthetic data, service workers on.
// The SAME origin serves, in turn: the published version f33968a (3.0, build 314), the candidate, f33968a again (a rollback of the files) and the candidate again.
// The browser's own update of the service worker is used, not a model. Not covered: a real hosting provider with its own HTTP caching (GitHub Pages), a genuine
// licence, a backup folder chosen through the native dialog.
// Usage: node tests/scripts/release-update-check.mjs <old-docs-dir> [out.json] [candidate-docs-dir] [channel]
//        old-docs-dir: `git archive f33968a docs` extracted; candidate: default the repository's docs; channel: e.g. msedge.     Exit code 0 when everything holds.
import { chromium } from "@playwright/test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startServer, DEFAULT_ROOT } from "../helpers/test-server.mjs";
const [, , OLD, OUT, NEW = DEFAULT_ROOT, CHANNEL] = process.argv;
if (!OLD) { console.error("usage: release-update-check.mjs <old-docs-dir> [out.json] [candidate-docs-dir] [channel]"); process.exit(2); }
const info = dir => ({ build: +/WEB_BUILD = (\d+)/.exec(readFileSync(join(dir, "app/js/version.js"), "utf8"))[1], cache: /const CACHE = "([^"]+)"/.exec(readFileSync(join(dir, "app/sw.js"), "utf8"))[1] });
const A = info(OLD), B = info(NEW);
let server = await startServer({ root: OLD }); const port = +new URL(server.url).port, serve = async root => { await server.close(); server = await startServer({ root, port }); };
const browser = await chromium.launch(CHANNEL ? { channel: CHANNEL } : {}), context = await browser.newContext({ serviceWorkers: "allow", viewport: { width: 1366, height: 768 }, locale: "en-US" });
await context.route(u => new URL(u).hostname !== "127.0.0.1", r => r.fulfill({ status: 204, body: "" }));
const page = await context.newPage(), errors = []; page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error" && !/Failed to load resource|ERR_INTERNET|ERR_CONNECTION/.test(m.text())) errors.push(m.text()); });
const steps = [], check = (step, what, ok, detail) => { steps.push({ step, what, ok: !!ok, detail }); console.log(ok ? "OK  " : "FAIL", step, "-", what, detail !== undefined ? JSON.stringify(detail).slice(0, 220) : ""); };
const closeWindows = async () => { for (let i = 0; i < 12; i++) { await page.waitForTimeout(350); const p = page.locator(".popup-back.open").last(); if (!(await p.count())) return; const g = p.locator('[name="agree"]'); if (await g.count()) { await g.check(); await p.locator("[data-ok]").click(); } else await page.keyboard.press("Escape"); } };
const ready = async () => { await page.waitForSelector("#tabs [data-tab], [name=agree]", { timeout: 20000 }); await closeWindows(); await page.waitForSelector("#tabs [data-tab]"); };
const state = () => page.evaluate(async () => ({ build: (await import("/app/js/version.js")).WEB_BUILD, caches: (await caches.keys()).filter(n => n.startsWith("moneycompass-")).sort(), controlled: !!navigator.serviceWorker.controller }));
/** Reload like a user would, and choose "Update now" when the app offers it, until this version runs and only its cache is left. */
async function until(v, max = 6) { let asked = 0; for (let n = 1; n <= max; n++) { await page.reload(); await ready(); await page.waitForTimeout(2500);
    const up = page.locator("#update-bar [data-up]"); if (await up.count() && await up.isVisible()) { asked++; await Promise.all([page.waitForEvent("load"), up.click()]); await ready(); await page.waitForTimeout(1500); } const s = await state(); if (s.build === v.build && s.caches.join() === v.cache) return { reloads: n, updateNow: asked, ...s }; } return { reloads: -1, updateNow: asked, ...(await state()) }; }
const COLL = ["Incomes", "Expenses", "Holdings", "Offers", "Loans", "Goals", "Received", "Transfers", "Categories", "Budgets", "Recurring", "Investments"];
const snapshot = () => page.evaluate(async keys => { const { State } = await import("/app/js/core.js"); return { id: State.id, data: JSON.parse(JSON.stringify(Object.fromEntries(keys.map(k => [k, State.data[k] || []])))), settings: JSON.parse(JSON.stringify(State.data.Settings)) }; }, COLL);
/** Every stored value of the old data is still there with the same value (the new version may add fields). */
const lost = (a, b, path = "") => a !== null && typeof a === "object" ? Object.keys(a).flatMap(k => b === null || typeof b !== "object" || !(k in b) ? [path + k] : lost(a[k], b[k], path + k + ".")) : Object.is(a, b) ? [] : [`${path} ${JSON.stringify(a)} -> ${JSON.stringify(b)}`];

try {
  // 1. the published version with a filled profile, installed for offline use
  await page.goto(server.url + "/app/"); await ready();
  const old = await page.evaluate(async () => {
    const c = await import("/app/js/core.js"), k = await import("/app/js/crypt.js"), d = c.State.data, day = s => s + "T00:00:00";
    Object.assign(d.Settings, { DisplayName: "SYNTH Old", Name: "SYNTH Old", MonthlyEssentials: 3100, YearlyCosts: 1200, EmergencyMonths: 4, Language: "pl", LastProfileSaved: "2026-11-20T10:00:00", Modules: ["loans", "budget", "calendar"] });
    d.Incomes.push({ Id: "oi", Name: "SYNTH salary", Type: "Salary", Amount: 6000, Currency: "PLN", Frequency: "Monthly", Date: day("2026-07-10"), Active: true });
    for (const [i, m] of ["09", "10", "11"].entries()) d.Expenses.push({ Id: "oe" + i, Date: day(`2026-${m}-03`), Amount: 2400, Category: "Housing / rent", Description: "SYNTH flat " + m, Essential: true }, { Id: "of" + i, Date: day(`2026-${m}-19`), Amount: 612.35 + i, Category: "Food & groceries", Description: "SYNTH ząb ł", Essential: true });
    d.Holdings.push({ Id: "oh", Name: "SYNTH deposit", Place: "Bank", Amount: 15000, Currency: "PLN", RatePercent: 4.5, Safe: true, PromoEnd: day("2027-01-15"), RateAfter: 1 });
    d.Loans.push({ Id: "ol", Name: "SYNTH loan", Remaining: 8000, MonthlyPayment: 400, InterestPercent: 7, NextPayment: day("2026-12-15") });
    d.Recurring.push({ Id: "or", Name: "SYNTH phone", Kind: "expense", Category: "Internet & phone", Amount: 45, Frequency: "Monthly", Date: day("2026-08-31"), EndDate: null, Active: true });
    d.Goals.push({ Id: "og", Name: "SYNTH goal", Target: 5000, Saved: 700, Date: day("2027-08-01") }); d.Received.push({ Id: "ox", Date: day("2026-11-05"), Kind: "income", Amount: 250, Description: "SYNTH refund" });
    c.save(); localStorage.setItem("mc-theme", "hell"); localStorage.setItem("mc-lang", "pl");
    const file = await k.backupFileText(d); await k.setFilePassword("synthetic-old-pass"); const locked = await k.backupFileText(d), key = localStorage.getItem("mc-filekey:" + c.State.id);
    return { file, locked, key, id: c.State.id, raw: localStorage.getItem("mc-p:" + c.State.id) };
  });
  check(1, "the published version stored the profile", old.raw?.includes("SYNTH flat 09"));
  const s1 = await until(A); check(1, "the published version is installed (its service worker and cache)", s1.reloads > 0 && s1.controlled, s1);
  const before = await snapshot(); const modeBefore = await page.evaluate(() => localStorage.getItem("mc-ui-mode"));

  // 2. the candidate on the same address
  await serve(NEW); const s2 = await until(B); check(2, `the candidate (build ${B.build}) takes over by a reload and "Update now"; only its cache is left`, s2.reloads > 0 && s2.controlled, s2);
  const after = await snapshot(); const miss = lost(before.data, after.data), missSet = lost(before.settings, after.settings);
  check(2, "same profile, every stored record and value is unchanged", after.id === before.id && !miss.length, miss.length ? miss : COLL.map(k => k + ":" + after.data[k].length).join(" "));
  check(2, "every setting is unchanged (name, emergency fund, modules, date of the last backup)", !missSet.length, missSet);
  const ui = await page.evaluate(async () => ({ mode: document.documentElement.dataset.ui || "classic", stored: localStorage.getItem("mc-ui-mode"), lang: localStorage.getItem("mc-lang"), theme: localStorage.getItem("mc-theme"), nav: document.querySelector('#tabs [data-tab="expenses"]')?.textContent.trim() }));
  check(2, "an existing user stays in Classic, Polish and the light theme", ui.mode === "classic" && ui.lang === "pl" && ui.theme === "hell" && /Wydatki/.test(ui.nav || ""), { ...ui, modeBefore });
  const bk = await page.evaluate(async id => ({ key: localStorage.getItem("mc-filekey:" + id), on: (await import("/app/js/crypt.js")).fileProtected() }), old.id);
  check(2, "the backup password is still set (protected backups go on)", !!old.key && bk.on === true, { on: bk.on, sameRecord: bk.key === old.key });
  const pages = {}; for (const r of ["overview", "income", "expenses", "emergency", "portfolio", "networth", "offers"]) { await page.evaluate(async x => (await import("/app/js/app.js")).App.go(x), r); await page.waitForTimeout(500); const t = await page.innerText("main"); pages[r] = t.length > 150 && !/\b(NaN|undefined|Infinity|\[object Object\])\b/.test(t); }
  check(2, "every page shows the old profile without the new fields", Object.values(pages).every(Boolean), pages);

  // 3. new fields, backups
  const n3 = await page.evaluate(async o => {
    const c = await import("/app/js/core.js"), k = await import("/app/js/crypt.js"), d = c.State.data;
    d.Recurring[0].StartDate = "2026-08-31T00:00:00"; d.Holdings[0].MaturityDate = "2027-02-20T00:00:00"; d.Holdings[0].MaturityRemind = 7; d.Expenses.push({ Id: "n1", Date: "2026-12-04T00:00:00", Amount: 19.99, Category: "Food & groceries", Description: "SYNTH new", Essential: true });
    const saved = await c.save(), count = x => x && [x.Expenses.length, x.Holdings[0].Amount, x.Recurring[0].Name];
    const openPlain = (await k.readBackupText(o.file, async () => null)).data, openLocked = (await k.readBackupText(o.locked, async () => "synthetic-old-pass")).data;
    const own = await k.backupFileText(d, undefined, { kind: "manual" }), back = (await k.readBackupText(own, async () => "synthetic-old-pass")).data;
    return { saved, plain: count(openPlain), locked: count(openLocked), back: [back.Expenses.length, back.Recurring[0].StartDate, back.Holdings[0].MaturityDate, back.Holdings[0].MaturityRemind] };
  }, { file: old.file, locked: old.locked });
  check(3, "backup files of the published version still open, without and with a password", n3.plain?.join() === "6,15000,SYNTH phone" && n3.locked?.join() === "6,15000,SYNTH phone", [n3.plain, n3.locked]);
  check(3, "a backup made after the update holds the new fields", n3.saved === true && n3.back.join() === "7,2026-08-31T00:00:00,2027-02-20T00:00:00,7", n3.back);
  const restored = await page.evaluate(async o => { const c = await import("/app/js/core.js"), k = await import("/app/js/crypt.js"), data = (await k.readBackupText(o.file, async () => null)).data, keep = c.State.id, made = await c.createProfile("SYNTH restored", data); return { made, other: c.State.id !== keep, n: c.State.data.Expenses.length, flat: c.State.data.Expenses[0].Description, keep, back: (await c.switchTo(keep)).ok }; }, { file: old.file }).catch(e => ({ error: String(e).slice(0, 200) }));
  check(3, "the old backup can be restored as another profile", restored.made === true && restored.other && restored.n === 6 && restored.flat === "SYNTH flat 09" && restored.back === true, restored);

  // 4. offline start
  await page.waitForTimeout(500); await context.setOffline(true); await page.reload(); await ready(); const s4 = await state(), off = await snapshot();
  check(4, "the candidate starts without a network and shows the stored data with the new fields", s4.build === B.build && off.id === old.id && off.data.Expenses.length === 7 && off.data.Holdings[0].MaturityDate === "2027-02-20T00:00:00", { build: s4.build, n: off.data.Expenses.length });
  const offSaved = await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "n2", Date: "2026-12-04T00:00:00", Amount: 5, Category: "Food & groceries", Description: "SYNTH offline", Essential: true }); return c.save(); });
  await page.reload(); await ready(); check(4, "an entry made offline is stored", offSaved === true && (await snapshot()).data.Expenses.length === 8); await context.setOffline(false);

  // 5. rollback of the files only
  await serve(OLD); const s5 = await until(A, 8), roll = await snapshot();
  check(5, "after a rollback of the files the published version runs again", s5.reloads > 0, s5);
  check(5, "it shows the data as it was before the update (it cannot read the new storage): entries made since are not shown", roll.data.Expenses.length === 6, { shown: roll.data.Expenses.length, entriesOfTheCandidate: 8 });
  // 6. forward again
  await serve(NEW); const s6 = await until(B, 8), fwd = await snapshot();
  check(6, "going forward again: everything entered with the candidate is back, with the new fields", s6.reloads > 0 && fwd.data.Expenses.length === 8 && fwd.data.Recurring[0].StartDate === "2026-08-31T00:00:00" && fwd.data.Holdings[0].MaturityDate === "2027-02-20T00:00:00", { ...s6, n: fwd.data.Expenses.length });
  check(0, "no script or console error in any load", !errors.length, errors);
} catch (e) { check(-1, "exception", false, String(e?.stack || e).slice(0, 900)); }
finally { await context.close(); await browser.close(); await server.close(); }
const ok = steps.every(s => s.ok);
if (OUT) writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), old: { commit: "f33968a", ...A }, candidate: B, channel: CHANNEL || "chromium", ok, steps }, null, 1) + "\n");
console.log(ok ? "UPDATE AND ROLLBACK REHEARSAL PASSED" : "UPDATE AND ROLLBACK REHEARSAL FAILED"); process.exit(ok ? 0 : 1);
