// MC-DATA-01 browser tests (Chromium, disposable contexts, loopback server, synthetic data only): the IndexedDB store with REAL tabs of one browser
// context (they share IndexedDB, localStorage and BroadcastChannel as two windows of one browser profile do), the migration from the legacy localStorage
// layout, an upgrade blocked by an older tab, a browser without usable storage, a failed save, and the file password kept for the session only.
import { test, expect, startFresh, openApp, clearDialogs, stored, storedText, recoveryRecords, currentId, BAD_TEXT } from "./support.mjs";
import { readFileSync } from "node:fs";

const exp = (id, d, amount = 5) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: d, Essential: false });
const core = (page, fn, arg) => page.evaluate(async ([f, a]) => { const c = await import("/app/js/core.js"); return (0, eval)(f)(c, a); }, [fn.toString(), arg]);
async function secondTab(a, server) {
  const p2 = await a.context.newPage(); const errors = [];
  p2.on("pageerror", e => errors.push(e.message));
  await p2.goto(server.url + "/app/"); await p2.waitForSelector("#tabs [data-tab]"); await clearDialogs(p2, 3);
  return { page: p2, errors };
}
const legacyProfile = (name, ...expenses) => JSON.stringify({ Incomes: [], Expenses: expenses, Holdings: [], Offers: [], Loans: [], Goals: [], Received: [], Settings: { ProfileName: name, Language: "en", TermsAccepted: "2026-11-01" } });

// MC-DATA-01 Rev2 adaptation: automatic merging was removed. TC-BRW-090 asserted that both entries were combined; it now asserts the same
// guarantee (nothing lost, nothing overwritten silently) through a conflict that keeps the later tab's version.
test("TC-BRW-090 DATA-006 two real tabs add different entries at the same moment: one is stored, the other becomes a conflict, nothing is lost", async ({ browser, server }) => {
  const a = await startFresh(browser, server), t2 = await secondTab(a, server);
  await core(a.page, async c => { c.State.data.Expenses.push({ Id: "base", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "SYNTH-BASE", Essential: false }); await c.save(); });
  await expect.poll(() => core(t2.page, c => c.State.data.Expenses.map(e => e.Id))).toContain("base");      // the other tab picked it up
  // O-13: two page.evaluate calls in Promise.all do not run at the same moment. When tab 2 had already reloaded tab 1's saved revision, its save was a
  // legitimate sequential write on the latest revision (both entries stored, no conflict) - not the concurrent case this test is about. Two barriers
  // make the changes concurrent. Barrier 1: both tabs add their entry in memory against the same stored revision, neither saves yet (an unsaved change
  // holds off the automatic reload, so both stay on that revision).
  await core(a.page, c => { c.State.data.Expenses.push({ Id: "t1", Date: "2026-11-02T00:00:00", Amount: 2, Category: "Food", Description: "SYNTH-TAB1", Essential: false }); });
  await core(t2.page, c => { c.State.data.Expenses.push({ Id: "t2", Date: "2026-11-03T00:00:00", Amount: 3, Category: "Food", Description: "SYNTH-TAB2", Essential: false }); });
  const prepared = await Promise.all([a.page, t2.page].map(p => core(p, c => [c.State.data.Expenses.map(e => e.Id).sort(), c.hasUnsavedChanges()])));
  expect(prepared, "both tabs prepared their change against the same stored version [base], neither has saved").toEqual([[["base", "t1"], true], [["base", "t2"], true]]);
  // Barrier 2: both save at once. The assertions below are unchanged.
  await Promise.all([core(a.page, c => c.save()), core(t2.page, c => c.save())]);
  const id = await currentId(a.page);
  const storedIds = JSON.parse(await storedText(a.page, id)).Expenses.map(e => e.Id).sort();
  expect([["base", "t1"], ["base", "t2"]], "exactly one tab's version is stored, never a combination").toContainEqual(storedIds);
  const later = storedIds.includes("t1") ? "t2" : "t1", laterPage = later === "t1" ? a.page : t2.page;
  expect(await core(laterPage, c => c.saveStatus())).toBe("conflict");
  expect((await recoveryRecords(a.page)).some(r => r.reason === "conflict" && r.status === "unresolved" && JSON.parse(r.text).Expenses.some(e => e.Id === later)), "the other tab's entry is kept").toBe(true);
  expect(a.errors.concat(t2.errors)).toEqual([]); await a.context.close();
});

test("TC-BRW-100 Rev2 two real tabs: a currency conversion in one and an expense typed in the old currency in the other are never combined", async ({ browser, server }) => {
  const a = await startFresh(browser, server);
  await core(a.page, async c => { c.State.data.Settings.EurToPln = 4; c.State.data.Expenses.push({ Id: "base", Date: "2026-11-01T00:00:00", Amount: 400, Category: "Food", Description: "SYNTH-BASE", Essential: false }); await c.save(); });
  const t2 = await secondTab(a, server);
  expect(await core(t2.page, c => c.State.data.Settings.Currency)).toBe("PLN");
  await core(t2.page, c => { c.State.data.Expenses.push({ Id: "pln", Date: "2026-11-02T00:00:00", Amount: 100, Category: "Food", Description: "SYNTH-PLN", Essential: false }); });   // tab B: typed in PLN, not saved yet
  expect(await core(a.page, async c => { const e = await c.convertProfile(c.State.data, "EUR"); return e === null && await c.save(); })).toBe(true);   // tab A converts to EUR and saves
  expect(await core(t2.page, c => c.save()), "tab B's save must not report success").toBe(false);
  const id = await currentId(a.page), s = JSON.parse(await storedText(a.page, id));
  expect(s.Settings.Currency).toBe("EUR");
  expect(s.Expenses.map(e => [e.Id, e.Amount]), "the PLN expense must not land in the EUR profile").toEqual([["base", 100]]);
  const kept = (await recoveryRecords(a.page)).find(r => r.reason === "conflict" && r.status === "unresolved"); expect(kept).toBeTruthy();
  const k = JSON.parse(kept.text);
  expect([k.Settings.Currency, k.Expenses.map(e => [e.Id, e.Amount])]).toEqual(["PLN", [["base", 400], ["pln", 100]]]);
  const box = t2.page.locator(".popup-back.open").filter({ hasText: "Two versions of this profile" }); await expect(box).toBeVisible();
  await expect(box).toContainText("never combined automatically");
  expect(a.errors.concat(t2.errors)).toEqual([]); await a.context.close();
});

test("TC-BRW-091 DATA-006 two real tabs change the same entry: nothing is overwritten silently; the conflict window lets the user keep their version", async ({ browser, server }) => {
  const a = await startFresh(browser, server);
  await core(a.page, async c => { c.State.data.Expenses.push({ Id: "x", Date: "2026-11-01T00:00:00", Amount: 10, Category: "Food", Description: "SYNTH-SHARED", Essential: false }); await c.save(); });
  const t2 = await secondTab(a, server);
  // tab 2 changes the entry in memory; before it saves, tab 1 stores a different change to the same entry
  const r = await t2.page.evaluate(async () => {
    const c = await import("/app/js/core.js"), db = await import("/app/js/db.js");
    c.State.data.Expenses[0].Amount = 222;
    // the other tab's write, done directly in the store at this moment (deterministic timing; the store is the one both tabs use)
    await db.run(["profiles"], "readwrite", t => { const s = t.objectStore("profiles"), g = s.get(c.State.id); g.onsuccess = () => { const d = JSON.parse(g.result.text); d.Expenses[0].Amount = 111; s.put({ ...g.result, rev: g.result.rev + 1, text: JSON.stringify(d) }, c.State.id); }; });
    return { saved: await c.save(), status: c.saveStatus() };
  });
  expect(r).toEqual({ saved: false, status: "conflict" });
  const id = await currentId(t2.page);
  expect(JSON.parse(await storedText(t2.page, id)).Expenses[0].Amount, "the stored version must not be overwritten").toBe(111);
  expect((await recoveryRecords(t2.page)).some(c => c.reason === "conflict" && JSON.parse(c.text).Expenses[0].Amount === 222), "the tab's version is kept").toBe(true);
  const box = t2.page.locator(".popup-back.open").filter({ hasText: "Two versions of this profile" }); await expect(box).toBeVisible();
  await expect(t2.page.locator("#tb-save")).toHaveAttribute("data-state", "conflict");
  await box.getByRole("button", { name: "Keep my version" }).click();
  await expect.poll(async () => JSON.parse(await storedText(t2.page, id)).Expenses[0].Amount).toBe(222);
  expect((await recoveryRecords(t2.page)).some(c => c.reason === "conflict-replaced" && JSON.parse(c.text).Expenses[0].Amount === 111), "the replaced version is kept").toBe(true);
  await expect(t2.page.locator("#tb-save")).toHaveAttribute("data-state", "saved");
  await a.context.close();
});

test("TC-BRW-092 migration in a real browser: legacy records are copied exactly, kept unchanged, and the user is told", async ({ browser, server }) => {
  const text = legacyProfile("SYNTH-LEGACY", exp("l1", "SYNTH-OLD-1", 12.34), exp("l2", "SYNTH-OLD-2"));
  const seed = { "mc-index": JSON.stringify({ current: "legacy1", ids: ["legacy1"] }), "mc-p:legacy1": text, "mc-terms": "2026-11-01" };
  const a = await openApp(browser, server, { seed }), { page } = a;
  await page.waitForSelector("#tabs [data-tab]");
  await expect(page.locator("#toast").filter({ hasText: "safer storage" }).first()).toBeVisible({ timeout: 8000 });
  expect(await currentId(page)).toBe("legacy1");
  // the byte-exact copy is verified by the migration itself before it switches (and asserted in Node, TC-MIG-002/014); once the profile is open the app's
  // ordinary save adds the default fields, so here the record of the completed, verified migration and the user's entries are compared
  const m = await page.evaluate(async () => { const db = await import("/app/js/db.js"), s = await db.getOne("meta", "schema"), p = await db.getOne("profiles", "legacy1"); return { mig: s.value.migration, rev: p.value.rev }; });
  expect([m.mig.state, m.mig.count, m.mig.verified]).toEqual(["complete", 1, 1]);
  expect(m.rev, "the migrated record (revision 1) was opened and then saved normally").toBeGreaterThanOrEqual(1);
  const old = JSON.parse(text), now = JSON.parse(await stored(page, "mc-p:legacy1"));
  expect(now.Expenses, "every legacy entry is kept exactly").toEqual(old.Expenses);
  expect(now.Settings.ProfileName).toBe("SYNTH-LEGACY");
  expect(await page.evaluate(() => localStorage.getItem("mc-p:legacy1")), "the legacy record must stay unchanged").toBe(text);
  expect(await core(page, c => c.State.data.Expenses.map(e => e.Description))).toEqual(["SYNTH-OLD-1", "SYNTH-OLD-2"]);
  await core(page, async c => { c.State.data.Expenses.push({ Id: "n1", Date: "2026-11-05T00:00:00", Amount: 1, Category: "Food", Description: "SYNTH-NEW", Essential: false }); await c.save(); });
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  expect(await core(page, c => c.State.data.Expenses.map(e => e.Description))).toContain("SYNTH-NEW");
  expect(await page.evaluate(() => localStorage.getItem("mc-p:legacy1")), "the legacy record is never written again (rollback source)").toBe(text);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-093 an older version's tab keeps the database open: the new tab says so instead of showing an empty profile, and continues once it is closed", async ({ browser, server }) => {
  const seed = { "mc-index": JSON.stringify({ current: "p1", ids: ["p1"] }), "mc-p:p1": legacyProfile("SYNTH-BLOCK", exp("b1", "SYNTH-KEPT")), "mc-terms": "2026-11-01" };
  const a = await openApp(browser, server, { seed, goto: false });
  const old = await a.context.newPage();                                    // stands for an older MoneyCompass: version 1 of the database, never closes it
  await old.goto(server.url + "/index.html");
  await old.evaluate(() => new Promise(res => { const r = indexedDB.open("moneycompass", 1); r.onupgradeneeded = () => r.result.createObjectStore("handles"); r.onsuccess = () => { window.__old = r.result; res(); }; }));
  const page = a.page; await page.goto(server.url + "/app/");
  const block = page.locator(".storage-block"); await expect(block).toContainText("older version", { timeout: 10000 });
  expect(await page.locator("main").innerText()).not.toMatch(BAD_TEXT);
  expect(await core(page, c => [c.State.storage.state, c.saveStatus(), c.State.id])).toEqual(["blocked", "unavailable", ""]);
  await old.close();                                                         // the old tab goes away
  await expect(block).toHaveCount(0, { timeout: 15000 });
  await expect.poll(() => core(page, c => c.State.data.Expenses.map(e => e.Description)), { timeout: 10000 }).toEqual(["SYNTH-KEPT"]);
  await a.context.close();
});

test("TC-BRW-094 a browser without usable storage: a clear message, no dashboard behind it, no script errors (English and Polish)", async ({ browser, server }) => {
  for (const [lang, title] of [["en", "Your data is not available right now"], ["pl", "Twoje dane są teraz niedostępne"]]) {
    const a = await openApp(browser, server, { lang, goto: false, seed: { "mc-terms": "2026-11-01" } });
    await a.context.addInitScript(() => { Object.defineProperty(window, "indexedDB", { get() { throw new DOMException("disabled", "SecurityError"); }, configurable: true }); });
    await a.page.goto(server.url + "/app/");
    const block = a.page.locator(".storage-block"); await expect(block).toContainText(title, { timeout: 10000 });
    expect(await a.page.locator(".grid, .card:not(.storage-block)").count(), "no page content is shown behind the message").toBe(0);
    await expect(a.page.locator("#tb-save")).toHaveAttribute("data-state", "unavailable");
    expect(a.errors.filter(e => !/SecurityError|disabled/.test(e))).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-101 Rev2 the browser never answers the database open: an explanation instead of an endless 'Opening', no dashboard, no writes; a late answer continues safely", async ({ browser, server }) => {
  test.setTimeout(90000);
  const a = await startFresh(browser, server), { page } = a;
  await core(page, async c => { c.State.data.Expenses.push({ Id: "late", Date: "2026-11-01T00:00:00", Amount: 7, Category: "Food", Description: "SYNTH-LATE", Essential: false }); await c.save(); });
  const id = await currentId(page), before = await storedText(page, id);
  // from the next page load on, indexedDB.open of MoneyCompass gets no answer until window.__releaseOpen() (the known WebKit defect, simulated)
  await a.context.addInitScript(() => {
    const realOpen = IDBFactory.prototype.open; let hang = true; const pending = [];
    IDBFactory.prototype.open = function (name, v) {
      if (!hang || name !== "moneycompass") return realOpen.call(this, name, v);
      const fake = {}; pending.push({ self: this, name, v, fake }); return fake;
    };
    window.__releaseOpen = () => { hang = false; for (const p of pending) { const r = realOpen.call(p.self, p.name, p.v);
      for (const ev of ["upgradeneeded", "success", "error", "blocked"]) r["on" + ev] = e => { p.fake.result = r.result; p.fake.error = r.error; p.fake["on" + ev]?.(e); }; } };
  });
  await page.reload();
  await page.waitForTimeout(2000);
  expect(await page.locator("#tabs [data-tab]").count(), "while the open is pending, no dashboard is built").toBe(0);
  const block = page.locator(".storage-block"); await expect(block).toContainText("has not opened MoneyCompass's storage yet", { timeout: 25000 });
  expect(await page.locator(".grid, .card:not(.storage-block)").count(), "no page content is shown behind the message").toBe(0);
  await expect(page.locator("#tb-save")).toHaveAttribute("data-state", "unavailable");
  expect(await core(page, async c => { c.State.data.Expenses.push({ Id: "x", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "SYNTH-X", Essential: false }); return c.save(); }), "saving is refused").toBe(false);
  await page.evaluate(() => window.__releaseOpen());                       // the browser answers late
  await page.waitForSelector("#tabs [data-tab]", { timeout: 15000 });
  expect(await core(page, c => [c.State.id, c.State.data.Expenses.map(e => e.Id)])).toEqual([id, ["late"]]);
  expect(await storedText(page, id), "nothing was written while the storage was not open").toBe(before);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-095 DATA-007 a save the browser refuses is reported at once, the data stays on screen, and it is stored once the browser accepts it again", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  await page.evaluate(() => { const put = IDBObjectStore.prototype.put; window.__put = put; IDBObjectStore.prototype.put = function (v, k) { if (this.name === "profiles") throw new DOMException("quota (simulated)", "QuotaExceededError"); return put.call(this, v, k); }; });
  const ok = await core(page, async c => { c.State.data.Expenses.push({ Id: "q1", Date: "2026-11-01T00:00:00", Amount: 9, Category: "Food", Description: "SYNTH-QUOTA", Essential: false }); return c.save(); });
  expect(ok).toBe(false);
  await expect(page.locator("#tb-save")).toHaveAttribute("data-state", "failed");
  await expect(page.locator("#toast").filter({ hasText: "Not saved" }).first()).toBeVisible();
  expect(await core(page, c => c.State.data.Expenses.map(e => e.Id))).toContain("q1");
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.__put; });
  const id = await currentId(page);
  await expect.poll(async () => (await storedText(page, id) || "").includes("SYNTH-QUOTA"), { timeout: 12000 }).toBe(true);   // the automatic retry
  await expect(page.locator("#tb-save")).toHaveAttribute("data-state", "saved");
  await a.context.close();
});

test("TC-BRW-096 DATA-008 the file password is kept for the session only: after a reload no key is stored and saving a protected file asks for the password", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  expect(await page.evaluate(async () => (await import("/app/js/crypt.js")).setFilePassword("synthetic-pw-12345"))).toBe(true);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  const st = await page.evaluate(async () => { const c = await import("/app/js/crypt.js"); return { needs: c.needsFilePassword(), values: Object.keys(localStorage).map(k => k + "=" + localStorage.getItem(k)) }; });
  expect(st.needs).toBe(true);
  expect(st.values.filter(v => /"key"\s*:/.test(v)), "no stored value may hold a key").toEqual([]);
  // review-6: cancelling the password prompt writes no file AND records no "saved" time (the backup reminder must not be silenced)
  const lastSaved = () => page.evaluate(async () => (await import("/app/js/core.js")).State.data.Settings.LastProfileSaved);
  const before = await lastSaved();
  const cancelled = page.evaluate(async () => (await import("/app/js/dialogs.js")).saveProfileFile());
  const box = page.locator(".popup-back.open").filter({ hasText: "Password for profile files" }); await expect(box).toBeVisible();
  await box.locator("[data-close]").last().click();
  expect(await cancelled).toBe(false); expect(await lastSaved(), "a cancelled save is not recorded as saved").toBe(before);
  const saving = page.evaluate(async () => (await import("/app/js/dialogs.js")).saveProfileFile());
  await expect(box).toBeVisible();
  const dl = page.waitForEvent("download", { timeout: 8000 });
  await box.locator('[name="pw"]').fill("synthetic-pw-12345"); await box.locator("[data-ok]").click();
  const d = await dl; expect(await saving).toBe(true);
  const text = readFileSync(await d.path(), "utf8");
  expect(JSON.parse(text).Kdf).toBe("PBKDF2-SHA256");
  await a.context.close();
});

test("TC-BRW-097 DATA-009 an emptied profile does not overwrite a backup file that holds entries; choosing the file again is the explicit way to do it", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => {
    const core = await import("/app/js/core.js"), bk = await import("/app/js/backup.js"), crypt = await import("/app/js/crypt.js"), root = await navigator.storage.getDirectory();
    const read = async n => /* MC-TECH-01 adaptation (DATA-003): read with the app's own reader; unprotected backups are no longer built-in-key files */ { const text = await (await (await root.getFileHandle(n)).getFile()).text(); return (await crypt.readBackupText(text, async () => null)).data?.Expenses?.map(e => e.Description); };
    const h = await root.getFileHandle("E.mcbak", { create: true }); window.showSaveFilePicker = async () => h;
    core.State.data.Expenses.push({ Id: "e1", Date: "2026-11-01T00:00:00", Amount: 4, Category: "Food", Description: "SYNTH-KEEP", Essential: true }); await core.save();
    const on = await bk.chooseBackupFile(), first = await read("E.mcbak");
    core.State.data.Expenses = []; await core.save();
    const again = await bk.resumeBackup(), info = bk.backupInfo(), afterEmpty = await read("E.mcbak");
    const chosen = await bk.chooseBackupFile(), afterChoose = await read("E.mcbak");
    return { on, first, again, status: info.status, why: info.why, afterEmpty, chosen, afterChoose };
  });
  expect(r).toEqual({ on: true, first: ["SYNTH-KEEP"], again: false, status: "paused", why: "empty", afterEmpty: ["SYNTH-KEEP"], chosen: true, afterChoose: [] });
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-098 DATA-013 the app asks the browser to keep its storage (persistent storage); a refusal is harmless", async ({ browser, server }) => {
  const a = await openApp(browser, server, { goto: false });
  await a.context.addInitScript(() => { window.__persist = 0; if (navigator.storage) { navigator.storage.persist = async () => { window.__persist++; return false; }; navigator.storage.persisted = async () => false; } });
  await a.page.goto(server.url + "/app/"); await a.page.waitForSelector('[name="agree"]'); await clearDialogs(a.page); await a.page.waitForSelector("#tabs [data-tab]");
  await expect.poll(() => a.page.evaluate(() => window.__persist)).toBeGreaterThan(0);
  expect(a.errors).toEqual([]); await a.context.close();
});

for (const [sfx, locks] of [["a", true], ["b", false]]) {
  test(`TC-BRW-099${sfx} two real tabs set up the SAME backup file for two profiles at the same moment (${locks ? "with" : "without"} Web Locks): at most one profile gets it, never both silently`, async ({ browser, server }) => {
    const a = await startFresh(browser, server), t2 = await secondTab(a, server);
    await core(t2.page, async c => { await c.createProfile("SYNTH-B"); });
    const prep = (p, noLocks) => p.evaluate(async nl => {
      if (nl) Object.defineProperty(navigator, "locks", { value: undefined, configurable: true });
      const root = await navigator.storage.getDirectory(); window.showSaveFilePicker = async () => root.getFileHandle("S.mcbak", { create: true });
    }, noLocks);
    await prep(a.page, !locks); await prep(t2.page, !locks);
    const go = p => p.evaluate(async () => (await import("/app/js/backup.js")).chooseBackupFile());
    const results = await Promise.all([go(a.page), go(t2.page)]);
    const linked = await a.page.evaluate(async () => { const db = await import("/app/js/db.js"), r = await db.getEntries("handles"); return r.value.filter(([, h]) => h && h.name === "S.mcbak").map(([k]) => k); });
    expect(results.filter(Boolean).length, "never both").toBeLessThanOrEqual(1);
    if (locks) expect(results.filter(Boolean).length, "with Web Locks the first one wins").toBe(1);
    expect(linked.length, "the file is linked to exactly the profiles that were told the backup is on").toBe(results.filter(Boolean).length);
    await a.context.close();
  });
}
