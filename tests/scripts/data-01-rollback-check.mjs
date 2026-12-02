// MC-DATA-01 rollback and old/new coexistence check in a real browser (Chromium, one disposable context, loopback only, synthetic data).
// The SAME origin (127.0.0.1:<port>) serves, in turn: the previous release 7faed55 ("old"), this branch ("new"), the old one again (a rollback),
// and the new one again (re-deployment). Browser storage persists across the swaps because the context and the origin stay the same.
// Usage: node tests/scripts/data-01-rollback-check.mjs <old-docs-dir> [out.json]     (old-docs-dir: `git archive 7faed55 docs` extracted)
// Exit code 0 when every expectation holds.
import { chromium } from "@playwright/test";
import { writeFileSync } from "node:fs";
import { startServer, DEFAULT_ROOT } from "../helpers/test-server.mjs";

const [, , OLD_ROOT, OUT] = process.argv;
if (!OLD_ROOT) { console.error("usage: data-01-rollback-check.mjs <old-docs-dir> [out.json]"); process.exit(2); }
const exp = (id, d) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: 5, Category: "Food", Description: d, Essential: true });
let server = await startServer({ root: OLD_ROOT }); const port = +new URL(server.url).port;
const serve = async root => { await server.close(); server = await startServer({ root, port }); };
const browser = await chromium.launch(), context = await browser.newContext({ serviceWorkers: "block" });
await context.route(u => new URL(u).hostname !== "127.0.0.1", r => r.fulfill({ status: 204, body: "" }));
await context.addInitScript(() => { if (!localStorage.getItem("mc-terms")) { localStorage.setItem("mc-terms", "2026-11-01"); localStorage.setItem("mc-lang", "en"); } });
const page = await context.newPage(), errors = [];
page.on("pageerror", e => errors.push(e.message)); page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });
const open = async () => { await page.goto(server.url + "/app/"); await page.waitForSelector("#tabs [data-tab]", { timeout: 20000 }); await page.waitForTimeout(800); };
const steps = [], check = (step, what, ok, detail) => { steps.push({ step, what, ok: !!ok, detail }); console.log(ok ? "OK  " : "FAIL", step, "-", what, detail !== undefined ? JSON.stringify(detail).slice(0, 160) : ""); };

try {
  // 1. the previous release, before this branch was ever opened: data in localStorage
  await open();
  const s1 = await page.evaluate(async e => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push(e); c.save(); return { id: c.State.id, ls: localStorage.getItem("mc-p:" + c.State.id) }; }, exp("o1", "SYNTH-OLD-1"));
  check(1, "old version stores in localStorage", s1.ls && s1.ls.includes("SYNTH-OLD-1"));
  const id = s1.id;

  // 2. this branch: migrates, then saves a change into IndexedDB only
  await serve(DEFAULT_ROOT); await open();
  const s2 = await page.evaluate(async ([pid, e]) => {
    const c = await import("/app/js/core.js"), db = await import("/app/js/db.js");
    const before = c.State.data.Expenses.map(x => x.Description);
    c.State.data.Expenses.push(e); const saved = await c.save();
    const mig = (await db.getOne("meta", "schema")).value?.migration;
    return { id: c.State.id, before, saved, state: mig?.state, legacy: localStorage.getItem("mc-p:" + pid) };
  }, [id, exp("n1", "SYNTH-NEW-1")]);
  check(2, "migration completed and opened the same profile", s2.state === "complete" && s2.id === id, s2.state);
  check(2, "migrated data shown", s2.before.includes("SYNTH-OLD-1"), s2.before);
  check(2, "new change saved", s2.saved === true);
  check(2, "legacy record untouched by the new version", s2.legacy === s1.ls);

  // 3. ROLLBACK to the previous release on the same origin
  await serve(OLD_ROOT); await open();
  const s3 = await page.evaluate(async e => {
    const c = await import("/app/js/core.js");
    const shown = c.State.data.Expenses.map(x => x.Description);
    const v1 = await new Promise(res => { const r = indexedDB.open("moneycompass", 1); r.onsuccess = () => { r.result.close(); res("opened"); }; r.onerror = () => res(r.error?.name || "error"); r.onblocked = () => res("blocked"); });
    c.State.data.Expenses.push(e); c.save();                     // the old version writes the legacy record again
    return { shown, v1, ls: localStorage.getItem("mc-p:" + c.State.id) };
  }, exp("o2", "SYNTH-OLD-2"));
  check(3, "rollback shows the data as it was at the migration (pre-migration data recoverable)", s3.shown.includes("SYNTH-OLD-1") && !s3.shown.includes("SYNTH-NEW-1"), s3.shown);
  check(3, "the old version cannot open the upgraded database at version 1 (its backup link store fails, no downgrade)", s3.v1 === "VersionError", s3.v1);
  check(3, "the old version writes only its legacy record", s3.ls.includes("SYNTH-OLD-2"));

  // 4. RE-DEPLOY this branch: post-migration data intact, the old version's change detected and kept, never applied silently
  await serve(DEFAULT_ROOT); await open();
  const s4 = await page.evaluate(async pid => {
    const c = await import("/app/js/core.js"), db = await import("/app/js/db.js");
    const rec = (await db.getEntries("recovery")).value.map(([, v]) => v);
    return { shown: c.State.data.Expenses.map(x => x.Description), copies: rec.filter(r => r.reason === "legacy-changed").map(r => ({ id: r.profileId, status: r.status, hasOld2: r.text.includes("SYNTH-OLD-2") })), ls: localStorage.getItem("mc-p:" + pid) };
  }, id);
  const toast = await page.locator("#toast", { hasText: /older version of MoneyCompass/i }).textContent({ timeout: 8000 }).catch(() => page.locator("#toast").textContent().catch(() => ""));
  check(4, "post-migration data intact after the round trip", s4.shown.includes("SYNTH-NEW-1") && !s4.shown.includes("SYNTH-OLD-2"), s4.shown);
  check(4, "the old version's change is kept as an unresolved recovery copy", s4.copies.some(c => c.id === id && c.status === "unresolved" && c.hasOld2), s4.copies);
  check(4, "the user is told", /older version of MoneyCompass changed data/i.test(toast || ""), toast);
  check(4, "the new version still never writes the legacy record", s4.ls === s3.ls);
  check(0, "no uncaught script errors or console errors in any of the four page loads", errors.length === 0, errors);
} catch (e) { check(-1, "exception", false, String(e?.stack || e)); }
finally { await context.close(); await browser.close(); await server.close(); }
const ok = steps.every(s => s.ok);
if (OUT) writeFileSync(OUT, JSON.stringify({ at: new Date().toISOString(), oldRelease: "7faed55", ok, steps }, null, 1) + "\n");
console.log(ok ? "ROLLBACK CHECK PASSED" : "ROLLBACK CHECK FAILED"); process.exit(ok ? 0 : 1);
