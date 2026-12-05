// Data-safety scenarios in a real browser (disposable context, synthetic data, free tier). Expected results state the CORRECT behaviour;
// the baseline defects are registered in tests/known-failures.json.
// MC-DATA-01 adaptation: the profiles are stored in IndexedDB. stored(page, "mc-p:<id>") reads the authoritative record (support.mjs); damage is
// written into that record with setStoredText(); the recovery copies are IndexedDB records. What each test asserts is unchanged.
import { test, expect, startFresh, openApp, clearDialogs, goTab, stored, profileKey, mainText, addExpenseUi, plainBackup, BAD_TEXT, setStoredText, recoveryRecords } from "./support.mjs";

async function withExpense(browser, server) {
  const a = await startFresh(browser, server); await addExpenseUi(a.page, { amount: "77", description: "SYNTH-PRECIOUS" });
  const key = await profileKey(a.page); return { ...a, key };
}

test("TC-BRW-010 DATA-001 an unreadable stored profile is not overwritten by the application's start-up writes", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  const good = await stored(page, a.key), damaged = await setStoredText(page, a.key.slice(5), good.slice(0, good.length - 40));
  await page.reload(); await page.waitForTimeout(3500);
  const after = await stored(page, a.key);
  expect(after === damaged, "DATA-001: the damaged profile bytes were replaced (" + (after || "").length + " vs " + damaged.length + " characters)").toBe(true);
  await a.context.close();
});

test("TC-BRW-011 DATA-002 a damaged profile index does not hide the stored profile", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  await page.evaluate(() => localStorage.setItem("mc-index", "{not json"));
  await page.reload(); await page.waitForTimeout(2500); await clearDialogs(page, 4);
  const found = await page.evaluate(async () => { const c = await import("/app/js/core.js"); return c.State.data.Expenses.map(e => e.Description); });
  expect(found, "DATA-002: stored expenses not reachable after the index was damaged: " + JSON.stringify(found)).toContain("SYNTH-PRECIOUS");
  await a.context.close();
});

test("TC-BRW-012 a stored profile with wrong value types starts without script errors or invalid numbers", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  { const d = JSON.parse(await stored(page, a.key)); d.Expenses = [{ Id: "x", Date: "2026-11-01T00:00:00", Amount: "oops", Category: 7, Description: null }]; d.Incomes = "nonsense"; await setStoredText(page, a.key.slice(5), JSON.stringify(d)); }
  a.errors.length = 0; await page.reload(); await page.waitForTimeout(2500); await clearDialogs(page, 4);
  for (const t of ["overview", "expenses", "income"]) { await goTab(page, t); await clearDialogs(page, 2); expect(await mainText(page), t).not.toMatch(BAD_TEXT); }
  expect(a.errors, "DATA-010: script errors with wrong-typed stored values").toEqual([]); await a.context.close();
});

test("TC-BRW-013 multiple profiles in storage: an unrelated profile's record is untouched by the app's start-up and saves", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  const other = await page.evaluate(async () => { const c = await import("/app/js/core.js"), db = await import("/app/js/db.js"); const A = c.State.id; await c.createProfile("OTHER"); const B = c.State.id; c.State.data.Expenses.push({ Id: "o1", Date: "2026-12-01T00:00:00", Amount: 9, Category: "Food", Description: "SYNTH-OTHER", Essential: false }); await c.save(); await c.switchTo(A); const r = await db.getOne("profiles", B); return { B, raw: r.value.text }; });
  await page.reload(); await page.waitForTimeout(2000); await clearDialogs(page, 3); await addExpenseUi(page, { amount: "5", description: "SYNTH-MORE" });
  expect(await stored(page, "mc-p:" + other.B)).toBe(other.raw); await a.context.close();
});

test("TC-BRW-014 DATA-005 a free user can save an external profile file (essential backup is not paywalled)", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  await page.click("[data-act=me]"); await page.waitForTimeout(400);
  await page.getByText(/^My Profile$/).first().click(); await page.waitForTimeout(700);
  const dl = page.waitForEvent("download", { timeout: 4000 }).catch(() => null);
  await page.locator('[data-action="save-file"]').click(); await plainBackup(page); const d = await dl;
  expect(d !== null, "DATA-005: no profile file was produced for a free user (a Pro prompt was shown instead)").toBe(true);
  await a.context.close();
});

test("TC-BRW-015 DATA-006 two tabs: a sequential edit made in one tab is picked up by the other", async ({ browser, server }) => {
  const a = await startFresh(browser, server), p1 = a.page, p2 = await a.context.newPage();
  await p2.goto(server.url + "/app/"); await p2.waitForSelector("#tabs [data-tab]"); await clearDialogs(p2, 3);
  await addExpenseUi(p1, { amount: "11", description: "SYNTH-TAB1" }); await p2.waitForTimeout(1200);
  const seen = await p2.evaluate(async () => (await import("/app/js/core.js")).State.data.Expenses.map(e => e.Description));
  expect(seen).toContain("SYNTH-TAB1"); await a.context.close();
});

// MC-DATA-01 Rev2 adaptation: automatic merging was removed (independent review). "No edit is lost" is now asserted as: one tab's version is
// stored exactly, and the other tab's edit is kept as an unresolved conflict copy while that tab reports the conflict - never silently combined.
test("TC-BRW-016 DATA-006 two tabs editing at the same moment: no edit is lost", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => {   // two same-origin app instances on one JS thread = deterministic simultaneous edits
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const mk = () => new Promise(res => { const f = document.createElement("iframe"); f.style.cssText = "width:800px;height:600px;position:fixed;left:-9999px"; f.src = "/app/"; f.onload = () => res(f); document.body.appendChild(f); });
    const f1 = await mk(), f2 = await mk(); await sleep(2500);
    const c1 = await f1.contentWindow.eval('import("/app/js/core.js")'), c2 = await f2.contentWindow.eval('import("/app/js/core.js")');
    const e = (id, d) => ({ Id: id, Date: "2026-11-09T00:00:00", Amount: 1, Category: "Food", Description: d, Essential: false });
    c1.State.data.Expenses.push(e("X", "TAB1-X")); c1.save(); c2.State.data.Expenses.push(e("Y", "TAB2-Y")); c2.save(); await sleep(1000);
    const db = await import("/app/js/db.js"), rec = await db.getOne("profiles", c1.State.id), copies = (await db.getEntries("recovery")).value.map(([, v]) => v);
    return { stored: JSON.parse(rec.value.text).Expenses.map(x => x.Description), kept: copies.filter(c => c.reason === "conflict" && c.status === "unresolved").flatMap(c => JSON.parse(c.text).Expenses.map(x => x.Description)), states: [c1.saveStatus(), c2.saveStatus()] };
  });
  const all = r.stored.concat(r.kept);
  expect(all.includes("TAB1-X") && all.includes("TAB2-Y"), "DATA-006: an edit was lost: " + JSON.stringify(r)).toBe(true);
  expect(r.stored.includes("TAB1-X") !== r.stored.includes("TAB2-Y"), "exactly one tab's version is stored, never a silent combination: " + JSON.stringify(r)).toBe(true);
  expect(r.states.slice().sort(), "the other tab reports the conflict").toEqual(["conflict", "saved"]); await a.context.close();
});

test("TC-BRW-017 DATA-006 a change to an unrelated storage key in another tab does not discard unsaved in-memory edits", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => {
    const sleep = ms => new Promise(r => setTimeout(r, ms));
    const mk = () => new Promise(res => { const f = document.createElement("iframe"); f.style.cssText = "width:800px;height:600px;position:fixed;left:-9999px"; f.src = "/app/"; f.onload = () => res(f); document.body.appendChild(f); });
    const f1 = await mk(), f2 = await mk(); await sleep(2500);
    const c1 = await f1.contentWindow.eval('import("/app/js/core.js")');
    c1.State.data.Expenses.push({ Id: "U", Date: "2026-11-11T00:00:00", Amount: 3, Category: "Food", Description: "UNSAVED", Essential: false });
    f2.contentWindow.localStorage.setItem("mc-bell-seen", "[]"); await sleep(800);
    return c1.State.data.Expenses.some(x => x.Id === "U");
  });
  expect(r, "DATA-006: an unrelated key change in another tab reloaded the profile and discarded the unsaved edit").toBe(true); await a.context.close();
});

test("TC-BRW-019 DATA-016 restoring a profile file keeps a recoverable copy of the data it replaces", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;                       // current data holds SYNTH-PRECIOUS
  const r = await page.evaluate(async () => {
    const core = await import("/app/js/core.js"), crypt = await import("/app/js/crypt.js"), dlg = await import("/app/js/dialogs.js");
    const incoming = core.newData(); incoming.Expenses = [{ Id: "f1", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "SYNTH-FROM-FILE", Essential: false }];
    const text = await crypt.backupFileText(incoming), orig = HTMLInputElement.prototype.click;
    HTMLInputElement.prototype.click = function () { if (this.type === "file") { const dt = new DataTransfer(); dt.items.add(new File([text], "SYNTH.mcbak")); Object.defineProperty(this, "files", { value: dt.files, configurable: true }); setTimeout(() => this.dispatchEvent(new Event("change", { bubbles: true })), 30); return; } return orig.call(this); };
    const done = dlg.loadProfileFile(); await new Promise(r => setTimeout(r, 1200));
    const ok = [...document.querySelectorAll(".popup-back.open button")].find(b => /^replace this profile$/i.test(b.innerText.trim())); ok?.click();
    const loaded = await Promise.race([done, new Promise(r => setTimeout(() => r("pending"), 4000))]); HTMLInputElement.prototype.click = orig;
    return { loaded, now: core.State.data.Expenses.map(e => e.Description) };
  });
  r.dump = (await recoveryRecords(page)).map(c => c.text || "").join("\n");
  expect(r.loaded, "restore did not complete: " + r.loaded).toBe(true); expect(r.now).toEqual(["SYNTH-FROM-FILE"]);
  expect(r.dump.includes("SYNTH-PRECIOUS"), "DATA-016: after restoring a file, nothing in storage still holds the data that was replaced").toBe(true); await a.context.close();
});
