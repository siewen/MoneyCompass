// Automatic-backup logic in a real browser. IMPORTANT LIMITATION: the File System Access picker is replaced by a stub that returns handles from the
// browser's private file system (OPFS). These are sandbox files, NOT physical files in a user folder; results do not prove behaviour with real external
// drives, cloud folders or OS permission prompts. Since MC-DATA-HF-01 (DATA-005) automatic backup is free, so the scheduling path (backupSoon) is exercised WITHOUT any licence.
import { test, expect, startFresh } from "./support.mjs";
// MC-DATA-01 adaptation: the profile functions are asynchronous (they finish when the storage transaction completed). setA/mkB await save/createProfile and
// throw when they fail; every switchTo/save is awaited, so each step starts after the previous one is committed (the old synchronous calls guaranteed that).
// In TC-BRW-021/022 the switch is completed while the backup is held at its suspension point (permission prompt / file chooser). Assertions unchanged.

const PREP = async page => page.evaluate(async () => {
  window.__t = { core: await import("/app/js/core.js"), bk: await import("/app/js/backup.js"), crypt: await import("/app/js/crypt.js"), root: await navigator.storage.getDirectory() };
  const t = window.__t;
  t.read = async n => /* MC-TECH-01 adaptation (DATA-003): read with the app's own reader; unprotected backups are no longer built-in-key files */ { try { const f = await (await t.root.getFileHandle(n)).getFile(); return (await t.crypt.readBackupText(await f.text(), async () => null)).data ?? null; } catch { return null; } };
  t.gate = () => { let open, enter; const p = new Promise(r => open = r), entered = new Promise(r => enter = r); return { p, open, entered, enter }; };
  // explicit synchronisation: resolves only when the awaited operation has REACHED its suspension point; fails loudly (not silently) if it never does
  t.poll = async (cond, ms) => { const end = Date.now() + ms; while (Date.now() < end) { if (await cond()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  t.until = (promise, label) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("SYNC: suspension point not reached: " + label)), 10000))]);
  t.setA = async () => { const c = t.core; c.State.data.Settings.ProfileName = "PROFILE-A"; c.State.data.Expenses = [{ Id: "a1", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "A-ONLY", Essential: true }]; if (!(await c.save())) throw new Error("setA: not saved"); return c.State.id; };
  t.mkB = async () => { const c = t.core; if (!(await c.createProfile("PROFILE-B"))) throw new Error("mkB: not created"); c.State.data.Expenses = [{ Id: "b1", Date: "2026-11-02T00:00:00", Amount: 2, Category: "Food", Description: "B-ONLY", Essential: true }]; if (!(await c.save())) throw new Error("mkB: not saved"); return c.State.id; };
});

test("TC-BRW-020 backup file round trip (sandbox OPFS file): choosing a file writes the current profile and the file decrypts to the same data", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => { const t = window.__t; (await t.setA()); const h = await t.root.getFileHandle("A.mcbak", { create: true }); window.showSaveFilePicker = async () => h;
    const ok = await t.bk.chooseBackupFile(); const d = await t.read("A.mcbak"); return { ok, status: t.bk.backupInfo().status, name: d?.Settings?.ProfileName, ex: d?.Expenses?.map(e => e.Description) }; });
  expect(r).toEqual({ ok: true, status: "on", name: "PROFILE-A", ex: ["A-ONLY"] }); await a.context.close();
});

test("TC-BRW-021 DATA-004 a profile switch while the permission prompt is pending does not write the other profile's data into the first profile's file", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => { const t = window.__t, A = (await t.setA()); const h = await t.root.getFileHandle("A.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await t.bk.chooseBackupFile();
    const B = (await t.mkB()); await t.core.switchTo(A); await t.bk.backupProfileChanged();
    const g = t.gate(), orig = FileSystemFileHandle.prototype.requestPermission; FileSystemFileHandle.prototype.requestPermission = async function () { g.enter(); await g.p; return "granted"; };   // signals arrival, then suspends until released: no timers
    const pending = t.bk.resumeBackup(); await t.until(g.entered, "resumeBackup is suspended inside requestPermission");
    await t.core.switchTo(B); await t.bk.backupProfileChanged(); g.open(); await pending; FileSystemFileHandle.prototype.requestPermission = orig;
    const d = await t.read("A.mcbak"); return { name: d?.Settings?.ProfileName, ex: d?.Expenses?.map(e => e.Description) }; });
  expect(r.name === "PROFILE-A", "DATA-004: profile A's backup file now contains profile " + r.name + " data " + JSON.stringify(r.ex)).toBe(true); await a.context.close();
});

test("TC-BRW-022 DATA-004 a file chosen while profile A is current is not registered for, or filled with the data of, profile B", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => { const t = window.__t, A = (await t.setA()); const B = (await t.mkB()); await t.core.switchTo(A);
    const h = await t.root.getFileHandle("PICK.mcbak", { create: true }), g = t.gate(); window.showSaveFilePicker = async () => { g.enter(); await g.p; return h; };
    const pending = t.bk.chooseBackupFile(); await t.until(g.entered, "chooseBackupFile is suspended inside showSaveFilePicker"); await t.core.switchTo(B); g.open(); await pending;
    const d = await t.read("PICK.mcbak"); return { name: d?.Settings?.ProfileName, metaA: localStorage.getItem("mc-backup:" + A), metaB: localStorage.getItem("mc-backup:" + B) }; });
  const ok = (r.name === "PROFILE-A" || r.name === undefined) && !r.metaB;
  expect(ok, "DATA-004: file chosen for profile A holds " + r.name + " data; backup registered for B=" + !!r.metaB + ", for A=" + !!r.metaA).toBe(true); await a.context.close();
});

test("TC-BRW-023 a failed write is reported (status error, false result) and does not damage the previous good file", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => { const t = window.__t; (await t.setA()); const h = await t.root.getFileHandle("A.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await t.bk.chooseBackupFile();
    t.core.State.data.Expenses.push({ Id: "a2", Date: "2026-11-03T00:00:00", Amount: 3, Category: "Food", Description: "A-EDIT", Essential: true });
    const origClose = FileSystemWritableFileStream.prototype.close; FileSystemWritableFileStream.prototype.close = async function () { await this.abort(); throw new Error("simulated interrupted write"); };
    const ok = await t.bk.resumeBackup(); FileSystemWritableFileStream.prototype.close = origClose;
    const d = await t.read("A.mcbak"); return { ok, status: t.bk.backupInfo().status, ex: d?.Expenses?.map(e => e.Description) }; });
  expect(r).toEqual({ ok: false, status: "error", ex: ["A-ONLY"] }); await a.context.close();
});

test("TC-BRW-024 recovery: after an error the user can choose a file again and the backup is on with the latest data", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => { const t = window.__t; (await t.setA()); const h = await t.root.getFileHandle("A.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await t.bk.chooseBackupFile();
    const o = FileSystemWritableFileStream.prototype.close; FileSystemWritableFileStream.prototype.close = async function () { await this.abort(); throw new Error("x"); }; await t.bk.resumeBackup(); FileSystemWritableFileStream.prototype.close = o;
    const err = t.bk.backupInfo().status; t.core.State.data.Expenses.push({ Id: "a2", Date: "2026-11-03T00:00:00", Amount: 3, Category: "Food", Description: "A-EDIT", Essential: true });
    const ok = await t.bk.chooseBackupFile(); const d = await t.read("A.mcbak"); return { err, ok, status: t.bk.backupInfo().status, ex: d?.Expenses?.map(e => e.Description) }; });
  expect(r).toEqual({ err: "error", ok: true, status: "on", ex: ["A-ONLY", "A-EDIT"] }); await a.context.close();
});

test("TC-BRW-025 DATA-014 after one failed automatic backup, later edits are still backed up (free user, no licence)", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => { const t = window.__t; (await t.setA()); const h = await t.root.getFileHandle("A.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await t.bk.startBackup(() => {}); await t.bk.chooseBackupFile();
    const o = FileSystemWritableFileStream.prototype.close; let fail = true; FileSystemWritableFileStream.prototype.close = async function () { if (fail) { await this.abort(); throw new Error("x"); } return o.call(this); };
    t.core.State.data.Expenses.push({ Id: "a2", Date: "2026-11-03T00:00:00", Amount: 3, Category: "Food", Description: "A-2", Essential: true }); await t.core.save(); await t.poll(() => t.bk.backupInfo().status === "error", 15000); fail = false;
    t.core.State.data.Expenses.push({ Id: "a3", Date: "2026-11-04T00:00:00", Amount: 4, Category: "Food", Description: "A-3", Essential: true }); await t.core.save(); await t.poll(async () => (await t.read("A.mcbak"))?.Expenses?.some(e => e.Description === "A-3"), 15000);   // bounded wait for the condition, not a fixed sleep
    const d = await t.read("A.mcbak"); FileSystemWritableFileStream.prototype.close = o; return d?.Expenses?.map(e => e.Description); });
  expect(r, "DATA-014: backup file holds " + JSON.stringify(r)).toContain("A-3"); await a.context.close();
});
