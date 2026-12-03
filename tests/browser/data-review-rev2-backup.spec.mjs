// MC-DATA-HF-01 Rev2 (independent review corrections MC-HF-R05, MC-HF-R06 and the additional safety review), in a real browser.
// Same method as data-hotfix-backup.spec.mjs: the file picker is a stub that hands out file handles of the browser's private file system (OPFS),
// races are driven by deterministic gates (no fixed delays), and nothing here uses a licence. The IndexedDB store of file handles is made to fail by
// wrapping the browser's own API in the test page (the application is not touched). Native pickers / real folders are NOT covered (AC-27 stays PARTIAL).
// MC-DATA-01 adaptation: the profiles now live in the same IndexedDB database as the file handles, and the connection stays open; so "the store of file
// handles does not answer" is simulated by refusing transactions on the "handles" store (IDBDatabase.transaction) instead of failing IDBFactory.open,
// which would now take the whole profile storage down (a different scenario, covered by the storage tests). The profile operations are awaited (async API).
import { test, expect, startFresh, clearDialogs, stored } from "./support.mjs";

const PREP = page => page.evaluate(async () => {
  const t = window.__t = { core: await import("/app/js/core.js"), bk: await import("/app/js/backup.js"), crypt: await import("/app/js/crypt.js"), root: await navigator.storage.getDirectory() };
  t.read = async (n, pw, dir = t.root) => /* MC-TECH-01 adaptation (DATA-003): read with the app's own reader; unprotected backups are no longer built-in-key files */ { try { const text = await (await (await dir.getFileHandle(n)).getFile()).text(); let asked = false; return (await t.crypt.readBackupText(text, async () => asked ? null : (asked = true, pw ?? null))).data ?? null; } catch { return null; } };
  t.text = async (n, dir = t.root) => (await (await dir.getFileHandle(n)).getFile()).text();
  t.names = d => d && { name: d.Settings?.ProfileName, ex: d.Expenses?.map(e => e.Description) };
  t.gate = () => { let open, enter; const p = new Promise(r => open = r), entered = new Promise(r => enter = r); return { p, open, entered, enter }; };
  t.until = (promise, label) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("SYNC: suspension point not reached: " + label)), 10000))]);
  t.poll = async (cond, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await cond()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  // MC-DATA-01 adaptation: c.save() / c.createProfile() -> awaited (they return promises; the next step needs the committed record)
  t.setA = async () => { const c = t.core; c.State.data.Settings.ProfileName = "PROFILE-A"; c.State.data.Expenses = [{ Id: "a1", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "A-ONLY", Essential: true }]; if (!(await c.save())) throw new Error("PREP: profile A not saved"); return c.State.id; };
  t.mkB = async () => { const c = t.core; if (!(await c.createProfile("PROFILE-B"))) throw new Error("PREP: profile B not created"); c.State.data.Expenses = [{ Id: "b1", Date: "2026-11-02T00:00:00", Amount: 2, Category: "Food", Description: "B-ONLY", Essential: true }]; if (!(await c.save())) throw new Error("PREP: profile B not saved"); return c.State.id; };
  t.to = async id => { const s = await t.core.switchTo(id); if (!s.ok) throw new Error("PREP: switch refused: " + s.error); };
  t.enable = async (name, dir = t.root) => { const h = await dir.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; const ok = await t.bk.chooseBackupFile(); if (!ok) throw new Error("backup could not be enabled for " + name); return h; };
  /** choose a file for the CURRENT profile; the picker stub returns `h` */
  t.choose = async h => { window.showSaveFilePicker = async () => h; return t.bk.chooseBackupFile(); };
  t.editQuiet = (id, desc) => t.core.State.data.Expenses.push({ Id: id, Date: "2026-11-05T00:00:00", Amount: 3, Category: "Food", Description: desc, Essential: true });
  t.patch = (proto, name) => { const orig = proto[name]; return { orig, set(f) { proto[name] = function (...a) { return f(orig, a, this); }; }, restore() { proto[name] = orig; } }; };
  t.meta = id => JSON.parse(localStorage.getItem("mc-backup:" + id) || "null");
  // The browser's IndexedDB wrapped so that a test can make the store of file handles fail: every look-up (idb.fail), or only the storing of a handle (idb.failPut).
  // MC-DATA-01 adaptation: IDBFactory.open failure -> refused transactions on the "handles" store; put failure -> only puts into "handles" (profile saves keep working, as before)
  t.idb = { fail: false, failPut: false };
  const tx = IDBDatabase.prototype.transaction, put = IDBObjectStore.prototype.put;
  IDBDatabase.prototype.transaction = function (stores, ...a) { if ((t.idb.fail || sessionStorage.getItem("__idbfail")) && [].concat(stores).includes("handles")) throw new DOMException("simulated IndexedDB failure", "UnknownError"); return tx.call(this, stores, ...a); };
  IDBObjectStore.prototype.put = function (...a) { if (t.idb.failPut && this.name === "handles") throw new DOMException("simulated IndexedDB write failure", "DataError"); return put.apply(this, a); };
  // MC-DATA-01 adaptation: a second connection at version 1 -> the application's own database module (the database is at version 2 now)
  const raw = async (id, fn) => { const db = await import("/app/js/db.js"), r = await db.run(["handles"], "readwrite", x => { const q = fn(x.objectStore("handles"), id); return () => q.result; }); if (!r.ok) throw r.error || new Error("handles store: " + r.reason); return r.value; };
  t.handleName = async id => { const h = await raw(id, (s, k) => s.get(k)); return h ? h.name : null; };
  t.putHandle = (id, h) => raw(id, (s, k) => s.put(h, k));
  // localStorage that refuses to store keys with a given prefix (t.lsFail)
  t.lsFail = null; const setItem = Storage.prototype.setItem;
  Storage.prototype.setItem = function (k, v) { if (t.lsFail && String(k).startsWith(t.lsFail)) throw new DOMException("simulated quota", "QuotaExceededError"); return setItem.call(this, k, v); };
});
const FSH = "FileSystemFileHandle.prototype", FSW = "FileSystemWritableFileStream.prototype";

// ---------------------------------------------------------------- MC-HF-R05: a failed look-up of the backup settings is not "no backup"

test("TC-BRW-050 MC-HF-R05 a failed IndexedDB look-up when switching profile keeps the backup settings and the last-success time, reports the failure, allows a retry that works", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); const before = t.meta(A); await t.mkB(); await t.to(A);
    t.idb.fail = true; await t.bk.backupProfileChanged();                   // the switch reads the settings of A; the store does not answer
    const failed = { info: t.bk.backupInfo(), meta: t.meta(A), handle: null };
    const retry = await t.bk.resumeBackup(); const during = t.bk.backupInfo();   // a retry while the store still fails: reported, nothing erased
    t.idb.fail = false; t.editQuiet("a2", "A-SECOND");
    const retryOk = await t.bk.resumeBackup(); const after = t.bk.backupInfo();
    return { before, failed, retry, during, retryOk, after, metaAfter: t.meta(A), handle: await t.handleName(A), file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.failed.info.status, "the backup must not be reported as off or on").toBe("error");
  expect(r.failed.info.failure).toBe("handlestore");
  expect(r.failed.meta, "the settings must not be erased").toMatchObject({ file: "A.mcbak", at: r.before.at });
  expect(r.retry).toBe(false); expect(r.during.status).toBe("error"); expect(r.during.file).toBe("A.mcbak"); expect(r.during.at).toBe(r.before.at);
  expect(r.retryOk).toBe(true); expect(r.after.status).toBe("on"); expect(r.after.failure).toBe("");
  expect(r.handle).toBe("A.mcbak"); expect(r.file.ex).toEqual(["A-ONLY", "A-SECOND"]);
  expect(r.metaAfter.at >= r.before.at).toBe(true);
  await a.context.close();
});

test("TC-BRW-051 MC-HF-R05 a failed IndexedDB look-up at start-up keeps the settings; the status says so; once the store answers the backup works again", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page, context } = a; await PREP(page);
  const A = await page.evaluate(async () => { const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); return A; });
  const before = await page.evaluate(A => JSON.parse(localStorage.getItem("mc-backup:" + A)), A);
  // MC-DATA-01 adaptation: IDBFactory.open fails at start-up -> transactions on the "handles" store fail at start-up (the profiles share the database now)
  await context.addInitScript(() => { const tx = IDBDatabase.prototype.transaction; IDBDatabase.prototype.transaction = function (stores, ...x) { if (sessionStorage.getItem("__idbfail") && [].concat(stores).includes("handles")) throw new DOMException("simulated IndexedDB failure", "UnknownError"); return tx.call(this, stores, ...x); }; });
  await page.evaluate(() => sessionStorage.setItem("__idbfail", "1"));
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page); await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, up = await t.poll(() => t.bk.backupInfo().status === "error", 8000);
    const info = t.bk.backupInfo(), meta = JSON.parse(localStorage.getItem("mc-backup:" + t.core.State.id));
    sessionStorage.removeItem("__idbfail"); t.editQuiet("a2", "A-SECOND");
    const ok = await t.bk.resumeBackup();
    return { up, info, meta, ok, after: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.up, "the failed look-up must show up as an error status").toBe(true);
  expect(r.info.failure).toBe("handlestore"); expect(r.meta).toMatchObject({ file: "A.mcbak", at: before.at });
  expect(r.ok).toBe(true); expect(r.after.status).toBe("on"); expect(r.file.ex).toEqual(["A-ONLY", "A-SECOND"]);
  await a.context.close();
});

test("TC-BRW-052 MC-HF-R05 a scheduled backup that meets a failed look-up reports it, keeps the settings and retries", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); const before = t.meta(A);
    t.idb.fail = true; t.editQuiet("a2", "A-SECOND"); await t.core.save();       // the save schedules the backup a few seconds later
    const reached = await t.poll(() => t.bk.backupInfo().status === "error", 12000);
    const info = t.bk.backupInfo(), meta = t.meta(A);
    t.idb.fail = false; const ok = await t.bk.resumeBackup();
    return { reached, info, meta, before, ok, after: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.reached, "the scheduled attempt must report the failure").toBe(true);
  expect(r.info.failure).toBe("handlestore"); expect(r.info.failures).toBeGreaterThanOrEqual(1);
  expect(r.meta).toMatchObject({ file: "A.mcbak", at: r.before.at });
  expect(r.ok).toBe(true); expect(r.after.status).toBe("on"); expect(r.file.ex).toEqual(["A-ONLY", "A-SECOND"]);
  await a.context.close();
});

test("TC-BRW-053 MC-HF-R05 reconfiguring while the store fails (look-up, or storing the new handle) changes nothing: the old file and settings stay in force", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); const before = t.meta(A);
    const nh = await t.root.getFileHandle("NEW.mcbak", { create: true });
    t.idb.fail = true; const failedLookup = await t.choose(nh); t.idb.fail = false;
    const afterLookup = { meta: t.meta(A), handle: await t.handleName(A), status: t.bk.backupInfo().status, newFile: await t.read("NEW.mcbak") };
    t.idb.failPut = true; const failedPut = await t.choose(nh); t.idb.failPut = false;
    const afterPut = { meta: t.meta(A), handle: await t.handleName(A), info: t.bk.backupInfo() };
    t.editQuiet("a2", "A-SECOND"); const resumed = await t.bk.resumeBackup();
    return { before, failedLookup, afterLookup, failedPut, afterPut, resumed, oldFile: t.names(await t.read("A.mcbak")), newFile: await t.read("NEW.mcbak") };
  });
  expect(r.failedLookup).toBe(false);
  expect(r.afterLookup.meta).toMatchObject({ file: "A.mcbak", at: r.before.at }); expect(r.afterLookup.handle).toBe("A.mcbak"); expect(r.afterLookup.newFile, "nothing may be written to the new file").toBeNull();
  expect(r.failedPut).toBe(false);
  expect(r.afterPut.meta.file, "the settings must still name the file the stored handle belongs to").toBe("A.mcbak"); expect(r.afterPut.handle).toBe("A.mcbak");
  expect(r.afterPut.info.status).toBe("error"); expect(r.afterPut.info.failure).toBe("handlestore");
  expect(r.resumed).toBe(true); expect(r.oldFile.ex).toEqual(["A-ONLY", "A-SECOND"]);
  await a.context.close();
});

test("TC-BRW-054 MC-HF-R05 a backup that was written but whose bookkeeping could not be stored is reported as a success with the true time; a setup whose settings cannot be stored is undone", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA();
    // (1) first set-up, the settings cannot be stored: nothing may be left half-configured
    const h = await t.root.getFileHandle("A.mcbak", { create: true });
    t.lsFail = "mc-backup:"; const first = await t.choose(h); const half = { handle: await t.handleName(A), meta: t.meta(A), status: t.bk.backupInfo().status }; t.lsFail = null;
    const second = await t.choose(h); const on = { info: t.bk.backupInfo(), meta: t.meta(A) };
    // (2) a later backup: the file is written, the bookkeeping is refused
    t.editQuiet("a2", "A-SECOND"); t.lsFail = "mc-backup:";
    await new Promise(r => setTimeout(r, 1100));                                       // a later time stamp
    const ok = await t.bk.resumeBackup(); const info = t.bk.backupInfo(); t.lsFail = null;
    return { first, half, second, on, ok, info, metaAt: t.meta(A).at, file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.first).toBe(false); expect(r.half.handle, "a link to a file that no settings name must not be left behind").toBeNull(); expect(r.half.meta).toBeNull(); expect(r.half.status).toBe("error");
  expect(r.second).toBe(true); expect(r.on.info.status).toBe("on"); expect(r.on.meta.file).toBe("A.mcbak");
  expect(r.ok).toBe(true); expect(r.info.status).toBe("on"); expect(r.file.ex).toEqual(["A-ONLY", "A-SECOND"]);
  expect(r.info.at > r.metaAt, "the reported last backup is the real one, not the stale stored time").toBe(true);
  await a.context.close();
});

// ---------------------------------------------------------------- MC-HF-R06: two profiles never share a backup file

const TWO = `const t = window.__t, A = await t.setA(); const B = await t.mkB(); await t.to(A);`;
const toast = page => page.locator("#toast");

test("TC-BRW-055 MC-HF-R06 profile B cannot select the file profile A backs up to: refused with a message, nothing written, A keeps working, B can pick another file", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); const B = await t.mkB(); await t.to(A); await t.bk.backupProfileChanged();
    const hx = await t.enable("X.mcbak"); const fileA = t.names(await t.read("X.mcbak"));
    await t.to(B); await t.bk.backupProfileChanged();
    const same = await t.root.getFileHandle("X.mcbak");                                  // a second handle on the very same file
    const okB = await t.choose(same); const afterB = { info: t.bk.backupInfo(), meta: t.meta(B), handle: await t.handleName(B), file: t.names(await t.read("X.mcbak")) };
    const msg = document.getElementById("toast")?.textContent || "";
    const okB2 = await t.enable("B.mcbak").then(() => true, () => false);
    t.editQuiet("b2", "B-SECOND"); const resumedB = await t.bk.resumeBackup();
    await t.to(A); await t.bk.backupProfileChanged(); t.editQuiet("a2", "A-SECOND"); const resumedA = await t.bk.resumeBackup();
    return { fileA, okB, afterB, msg, okB2, resumedB, resumedA, x: t.names(await t.read("X.mcbak")), b: t.names(await t.read("B.mcbak")) };
  });
  expect(r.fileA).toEqual({ name: "PROFILE-A", ex: ["A-ONLY"] });
  expect(r.okB).toBe(false); expect(r.afterB.info.status).toBe("off"); expect(r.afterB.meta).toBeNull(); expect(r.afterB.handle).toBeNull();
  expect(r.afterB.file, "B must not have written into A's file").toEqual({ name: "PROFILE-A", ex: ["A-ONLY"] });
  expect(r.msg).toContain("already the backup file of the profile"); expect(r.msg).toContain("PROFILE-A");
  expect(r.okB2).toBe(true); expect(r.resumedB).toBe(true); expect(r.resumedA).toBe(true);
  expect(r.x).toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] }); expect(r.b).toEqual({ name: "PROFILE-B", ex: ["B-ONLY", "B-SECOND"] });
  await a.context.close();
});

test("TC-BRW-056 MC-HF-R06 two different files with the same file NAME (different folders) are different files: both profiles back up, each into its own", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); const B = await t.mkB(); await t.to(A); await t.bk.backupProfileChanged();
    await t.enable("same.mcbak");
    const dir = await t.root.getDirectoryHandle("other-folder", { create: true }); await t.to(B); await t.bk.backupProfileChanged();
    const hb = await dir.getFileHandle("same.mcbak", { create: true }); const okB = await t.choose(hb);
    t.editQuiet("b2", "B-SECOND"); const rb = await t.bk.resumeBackup(); await t.to(A); await t.bk.backupProfileChanged(); t.editQuiet("a2", "A-SECOND"); const ra = await t.bk.resumeBackup();
    return { okB, rb, ra, fileA: t.names(await t.read("same.mcbak")), fileB: t.names(await t.read("same.mcbak", undefined, dir)) };
  });
  expect(r.okB, "a different physical file with the same name must be accepted").toBe(true); expect(r.rb).toBe(true); expect(r.ra).toBe(true);
  expect(r.fileA).toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] }); expect(r.fileB).toEqual({ name: "PROFILE-B", ex: ["B-ONLY", "B-SECOND"] });
  await a.context.close();
});

test("TC-BRW-057 MC-HF-R06 a setup that already shares one file (older version) is never written to by either profile until one of them chooses another file", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); const B = await t.mkB(); await t.to(A);
    const h1 = await t.root.getFileHandle("SHARED.mcbak", { create: true }), h2 = await t.root.getFileHandle("SHARED.mcbak");
    const w = await h1.createWritable(); await w.write("MARKER-FROM-BEFORE"); await w.close();
    for (const [id, h] of [[A, h1], [B, h2]]) { await t.putHandle(id, h); localStorage.setItem("mc-backup:" + id, JSON.stringify({ file: "SHARED.mcbak", at: "2026-11-01T10:00:00" })); }
    await t.bk.backupProfileChanged(); t.editQuiet("a2", "A-SECOND");
    const aOk = await t.bk.resumeBackup(); const aInfo = t.bk.backupInfo(); const a1 = await t.text("SHARED.mcbak");
    await t.to(B); await t.bk.backupProfileChanged(); t.editQuiet("b2", "B-SECOND");
    const bOk = await t.bk.resumeBackup(); const bInfo = t.bk.backupInfo(); const b1 = await t.text("SHARED.mcbak");
    const bNew = await t.enable("B-OWN.mcbak");                                    // B moves to its own file
    await t.to(A); await t.bk.backupProfileChanged();
    const aOk2 = await t.bk.resumeBackup();
    return { aOk, aInfo, a1, bOk, bInfo, b1, aOk2, shared: t.names(await t.read("SHARED.mcbak")), bOwn: t.names(await t.read("B-OWN.mcbak")), metaA: t.meta(A) };
  });
  expect(r.aOk).toBe(false); expect(r.aInfo.status).toBe("error"); expect(r.aInfo.failure).toBe("shared"); expect(r.a1, "the shared file must be untouched").toBe("MARKER-FROM-BEFORE");
  expect(r.bOk).toBe(false); expect(r.bInfo.failure).toBe("shared"); expect(r.b1).toBe("MARKER-FROM-BEFORE");
  expect(r.aOk2, "once B has its own file, A may use the file").toBe(true);
  expect(r.shared).toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] }); expect(r.bOwn).toEqual({ name: "PROFILE-B", ex: ["B-ONLY", "B-SECOND"] });
  expect(r.metaA.at > "2026-11-01T10:00:00").toBe(true);
  await a.context.close();
});

test("TC-BRW-058 MC-HF-R06 when the file comparison itself fails, a file with the same name is refused (it might be the same file) and a file with another name is accepted", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); const B = await t.mkB(); await t.to(A); await t.bk.backupProfileChanged();
    await t.enable("A.mcbak"); await t.to(B); await t.bk.backupProfileChanged();
    const dir = await t.root.getDirectoryHandle("elsewhere", { create: true }), sameName = await dir.getFileHandle("A.mcbak", { create: true }), other = await t.root.getFileHandle("B.mcbak", { create: true });
    const p = t.patch(FileSystemFileHandle.prototype, "isSameEntry"); p.set(async () => { throw new DOMException("cannot compare", "InvalidStateError"); });
    const refused = await t.choose(sameName); const msg = document.getElementById("toast")?.textContent || ""; const afterRefused = { meta: t.meta(B), handle: await t.handleName(B) };
    const accepted = await t.choose(other); p.restore();
    return { refused, msg, afterRefused, accepted, meta: t.meta(B) };
  });
  expect(r.refused).toBe(false); expect(r.msg).toContain("could not check whether this file is already the backup file"); expect(r.afterRefused).toEqual({ meta: null, handle: null });
  expect(r.accepted).toBe(true); expect(r.meta.file).toBe("B.mcbak");
  await a.context.close();
});

// ---------------------------------------------------------------- additional safety review: pending jobs, passwords

test("TC-BRW-059 MC-HF-R05 turning the backup off cancels a backup that is under way: no write after the switch-off, no bookkeeping, no link", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); t.editQuiet("a2", "A-SECOND");
    const g = t.gate(), p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async (orig, a2, self) => { g.enter(); await g.p; return orig.apply(self, a2); });
    const pending = t.bk.resumeBackup(); await t.until(g.entered, "createWritable");
    await t.bk.stopBackup();                                                           // the user turns the backup off while the job waits to create the file
    g.open(); const result = await pending; p.restore();
    return { result, info: t.bk.backupInfo(), meta: t.meta(A), handle: await t.handleName(A), file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.result).toBe(false); expect(r.info.status).toBe("off"); expect(r.meta, "the bookkeeping must not come back after the switch-off").toBeNull(); expect(r.handle).toBeNull();
  expect(r.file, "the file must not be written after the switch-off").toEqual({ name: "PROFILE-A", ex: ["A-ONLY"] });
  await a.context.close();
});

test("TC-BRW-060 additional a file password set while a backup is under way: the file is written again with the new protection", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); t.editQuiet("a2", "A-SECOND");
    // MC-TECH-01 adaptation (DATA-003): an unprotected backup is no longer encrypted with a built-in key; the job is held at its integrity hash
    // (crypto.subtle.digest), the step where it has chosen "unprotected", instead of at encryption
    const g = t.gate(), p = t.patch(crypto.subtle, "digest"); p.set(async (orig, a2, self) => { g.enter(); await g.p; return orig.apply(self, a2); });
    const pending = t.bk.resumeBackup(); await t.until(g.entered, "digest");            // the job has chosen "unprotected" and is hashing the file
    p.restore(); await t.crypt.setFilePassword("synthetic-password-A-1");                // the user protects the files with a password meanwhile
    g.open(); await pending;
    const rewritten = await t.poll(async () => JSON.parse(await t.text("A.mcbak")).Kdf === "PBKDF2-SHA256", 12000);
    const x = JSON.parse(await t.text("A.mcbak"));
    return { rewritten, kdf: x.Kdf, withPw: t.names(await t.read("A.mcbak", "synthetic-password-A-1")), builtin: await t.crypt.openBuiltin(x).catch(() => null) };
  });
  expect(r.rewritten, "a file written under the old protection must be written again").toBe(true);
  expect(r.kdf).toBe("PBKDF2-SHA256"); expect(r.withPw).toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] }); expect(r.builtin).toBeNull();
  await a.context.close();
});

// ---------------------------------------------------------------- the recovery screens never present an empty profile as the real one

/** A profile whose record can neither be read nor written at start-up (the screen shows an empty profile), then the browser answers again and the user changes something. */
// MC-DATA-01 adaptation: localStorage.getItem/setItem of "mc-p:<id>" throwing during core.loadCurrent() -> IndexedDB refusing to read the profile record
// (and to write any profile) during core.startStorage(), the new start-up path. The list of profiles can still be read, as the index could before.
const blindStart = (page) => page.evaluate(async () => {
  const core = await import("/app/js/core.js"), db = await import("/app/js/db.js"); const id = core.State.id, key = "mc-p:" + id;
  const rec = await db.getOne("profiles", id), before = rec.ok && rec.value ? rec.value.text : null;
  const tx = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function (stores, mode, ...x) { const s = [].concat(stores); if (s.includes("profiles") && (s.length === 1 || mode === "readwrite")) throw new DOMException("simulated", "SecurityError"); return tx.call(this, stores, mode, ...x); };
  try { await core.startStorage(); } finally { IDBDatabase.prototype.transaction = tx; }
  core.State.data.Settings.Currency = "EUR"; const saved = await core.save();
  return { before, saved, key, kind: core.State.recovery?.kind || "" };
});

// MC-DATA-01 adaptation: the box text /did not load/ ("stale") -> the text of the new "storage" recovery state, which is what a record the browser refused to
// read at start-up now produces (dialogs.js openRecovery). The buttons that must and must not be offered are unchanged.
for (const [lang, texts] of [["en", { text: /did not let MoneyCompass read its stored data/, reload: "Reload the page", keep: "Keep what is on the screen", empty: "Start with an empty profile" }], ["pl", { text: /nie pozwoliła MoneyCompass odczytać zapisanych danych/, reload: "Odśwież stronę", keep: "Zachowaj to, co jest na ekranie", empty: "Zacznij od pustego profilu" }]]) {
  test(`TC-BRW-061${lang === "en" ? "a" : "b"} MC-HF-R02 (${lang}) stored data that this window never loaded is not overwritten by the empty profile on screen, and the recovery window does not offer the empty profile as the real one`, async ({ browser, server }) => {
    const a = await startFresh(browser, server, { lang }), { page } = a;
    await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "p1", Date: "2026-11-01T00:00:00", Amount: 77, Category: "Food", Description: "SYNTH-PRECIOUS", Essential: true }); if (!(await c.save())) throw new Error("not saved"); });
    const r = await blindStart(page);
    expect(r.saved).toBe(false); expect(r.kind).toBe("storage");
    const box = page.locator(".popup-back.open").filter({ hasText: texts.text }); await expect(box).toBeVisible();
    await expect(box.getByRole("button", { name: texts.reload })).toBeVisible();
    await expect(box.getByRole("button", { name: new RegExp(texts.keep) }), "an empty screen must not be offered as the data to keep").toHaveCount(0);
    await expect(box.getByRole("button", { name: new RegExp(texts.empty) }), "starting empty must not be offered over data that exists").toHaveCount(0);
    expect(await stored(page, r.key), "the stored bytes").toBe(r.before);   // MC-DATA-01 adaptation: localStorage.getItem -> stored() (IndexedDB record)
    expect(r.before).toContain("SYNTH-PRECIOUS");
    await a.context.close();
  });
}

test("TC-BRW-062 MC-HF-R02 a save that was refused because the browser would not say what is stored shows a message, writes nothing and recovers when the browser answers", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => {
    // MC-DATA-01 adaptation: localStorage.getItem of the record throwing during save() -> the IndexedDB save transaction (which reads the stored record
    // before writing) refused by the browser; the stored text is read with db.getOne instead of localStorage
    const core = await import("/app/js/core.js"), db = await import("/app/js/db.js"); core.State.data.Expenses.push({ Id: "p1", Date: "2026-11-01T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-KEEP", Essential: true }); if (!(await core.save())) throw new Error("not saved");
    const id = core.State.id, text = async () => { const g = await db.getOne("profiles", id); return g.ok && g.value ? g.value.text : null; }, before = await text(), tx = IDBDatabase.prototype.transaction;
    IDBDatabase.prototype.transaction = function (stores, mode, ...x) { if ([].concat(stores).includes("profiles") && mode === "readwrite") throw new DOMException("simulated", "SecurityError"); return tx.call(this, stores, mode, ...x); };
    core.State.data.Expenses.push({ Id: "p2", Date: "2026-11-02T00:00:00", Amount: 6, Category: "Food", Description: "SYNTH-NEW", Essential: true });
    let refused; try { refused = await core.save(); } finally { IDBDatabase.prototype.transaction = tx; }
    const unchanged = (await text()) === before, failed = core.lastSaveFailed();
    return { refused, unchanged, failed, again: await core.save(), stored: (await text()).includes("SYNTH-NEW") };
  });
  expect(r.refused).toBe(false); expect(r.unchanged).toBe(true); expect(r.failed).toBe(true);
  // MC-DATA-01 adaptation: the message for a save the browser refused is now the "could not store your latest changes" text (main.js, mc-save-failed)
  await expect(toast(page)).toContainText("Not saved: the browser could not store your latest changes");
  expect(r.again).toBe(true); expect(r.stored).toBe(true);
  await a.context.close();
});
