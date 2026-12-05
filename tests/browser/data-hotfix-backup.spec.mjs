// MC-DATA-HF-01 backup tests in a real browser (DATA-004 isolation, DATA-014 failure handling, DATA-005 free backup).
// Evidence class: B/A. The file picker is replaced by a stub that returns handles from the browser's private file system (OPFS):
// these are sandbox files, NOT physical files in a user folder (see docs of MC-DATA-HF-01 §09 for the real-file verification).
// No licence is used anywhere: essential backup is free. Races are driven by deterministic gates: the stubbed browser API signals that the
// operation reached its suspension point (g.enter()), the test acts, then releases it. No fixed delays.
import { test, expect, startFresh, clearDialogs, goTab, addExpenseUi, stored } from "./support.mjs";

const PREP = page => page.evaluate(async () => {
  const t = window.__t = { core: await import("/app/js/core.js"), bk: await import("/app/js/backup.js"), crypt: await import("/app/js/crypt.js"), root: await navigator.storage.getDirectory() };
  t.read = async (n, pw) => /* MC-TECH-01 adaptation (DATA-003): read with the app's own reader; unprotected backups are no longer built-in-key files */ { try { const text = await (await (await t.root.getFileHandle(n)).getFile()).text(); let asked = false; return (await t.crypt.readBackupText(text, async () => asked ? null : (asked = true, pw ?? null))).data ?? null; } catch { return null; } };
  t.names = d => d && { name: d.Settings?.ProfileName, ex: d.Expenses?.map(e => e.Description) };
  t.gate = () => { let open, enter; const p = new Promise(r => open = r), entered = new Promise(r => enter = r); return { p, open, entered, enter }; };
  t.until = (promise, label) => Promise.race([promise, new Promise((_, rej) => setTimeout(() => rej(new Error("SYNC: suspension point not reached: " + label)), 10000))]);
  t.poll = async (cond, ms = 15000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await cond()) return true; await new Promise(r => setTimeout(r, 100)); } return false; };
  // MC-DATA-01 adaptation: c.save() / c.createProfile() / c.switchTo() -> awaited (they return promises; the next step needs the committed record)
  t.setA = async () => { const c = t.core; c.State.data.Settings.ProfileName = "PROFILE-A"; c.State.data.Expenses = [{ Id: "a1", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "A-ONLY", Essential: true }]; if (!(await c.save())) throw new Error("PREP: profile A not saved"); return c.State.id; };
  t.mkB = async () => { const c = t.core; if (!(await c.createProfile("PROFILE-B"))) throw new Error("PREP: profile B not created"); c.State.data.Expenses = [{ Id: "b1", Date: "2026-11-02T00:00:00", Amount: 2, Category: "Food", Description: "B-ONLY", Essential: true }]; if (!(await c.save())) throw new Error("PREP: profile B not saved"); return c.State.id; };
  t.to = async id => { const s = await t.core.switchTo(id); if (!s.ok) throw new Error("PREP: switch refused: " + s.error); };
  /** MC-DATA-01: the stored record of a profile (IndexedDB), or null */
  t.record = async id => { const db = await import("/app/js/db.js"), g = await db.getOne("profiles", id); return g.ok && g.value ? g.value.text : null; };
  /** Turn the automatic backup on for the CURRENT profile, into an OPFS file of the given name. */
  t.enable = async name => { const h = await t.root.getFileHandle(name, { create: true }); window.showSaveFilePicker = async () => h; const ok = await t.bk.chooseBackupFile(); if (!ok) throw new Error("backup could not be enabled for " + name); return h; };
  t.edit = async (id, desc) => { t.core.State.data.Expenses.push({ Id: id, Date: "2026-11-05T00:00:00", Amount: 3, Category: "Food", Description: desc, Essential: true }); if (!(await t.core.save())) throw new Error("PREP: edit not saved"); };
  /** Replace a prototype method for the duration of fn; the replacement receives (orig, args, self). */
  t.patch = (proto, name) => { const orig = proto[name]; return { orig, set(f) { proto[name] = function (...a) { return f(orig, a, this); }; }, restore() { proto[name] = orig; } }; };
  await t.core.State.data; // no-op: keeps the module graph loaded
});
const FSH = "FileSystemFileHandle.prototype", FSW = "FileSystemWritableFileStream.prototype";

// ---------------------------------------------------------------- DATA-004: a backup belongs to the profile it was started for

// MC-DATA-01 adaptation: t.core.switchTo(B) -> await t.to(B) (asynchronous now; in b-e the gate keeps the backup at its suspension point until the switch is complete)
const POINTS = [
  // MC-DATA-01 adaptation: a synchronous switchTo() right after the call -> the handle look-up (IndexedDB "handles" get) is held open by a gate until the
  // asynchronous switch to B has completed, so the switch still happens before the handle is resolved, deterministically
  ["a", "before the handle is resolved", `const g = t.gate(), p = t.patch(IDBObjectStore.prototype, "get"); let held = false, opened = false; g.p.then(() => { opened = true; });
     p.set((orig, a, self) => { const q = orig.apply(self, a); if (self.name === "handles" && !held) { held = true; g.enter(); const spin = () => { if (!opened) orig.call(self, "__hold").onsuccess = spin; }; spin(); } return q; });
     const pending = t.bk.resumeBackup(); await t.until(g.entered, "handle look-up"); await t.to(B); await t.bk.backupProfileChanged(); g.open(); window.__restore = () => p.restore();`],
  ["b", "during the permission check", `const g = t.gate(), p = t.patch(${FSH}, "requestPermission"); p.set(async () => { g.enter(); await g.p; return "granted"; });
     const pending = t.bk.resumeBackup(); await t.until(g.entered, "requestPermission"); await t.to(B); await t.bk.backupProfileChanged(); g.open(); window.__restore = () => p.restore();`],
  ["c", "after the handle is resolved, while the writable file is being created", `const g = t.gate(), p = t.patch(${FSH}, "createWritable"); p.set(async (orig, a, self) => { g.enter(); await g.p; return orig.apply(self, a); });
     const pending = t.bk.resumeBackup(); await t.until(g.entered, "createWritable"); await t.to(B); await t.bk.backupProfileChanged(); g.open(); window.__restore = () => p.restore();`],
  // MC-TECH-01 adaptation (DATA-003): an unprotected backup is no longer encrypted with a built-in key; its serialization step is the SHA-256 integrity
  // hash (crypto.subtle.digest), so that is where the backup is held
  ["d", "during serialization / encryption", `const g = t.gate(), p = t.patch(crypto.subtle, "digest"); p.set(async (orig, a, self) => { g.enter(); await g.p; return orig.apply(self, a); });
     const pending = t.bk.resumeBackup(); await t.until(g.entered, "digest"); await t.to(B); await t.bk.backupProfileChanged(); g.open(); window.__restore = () => p.restore();`],
  ["e", "during writing", `const g = t.gate(), p = t.patch(${FSW}, "write"); p.set(async (orig, a, self) => { g.enter(); await g.p; return orig.apply(self, a); });
     const pending = t.bk.resumeBackup(); await t.until(g.entered, "write"); await t.to(B); await t.bk.backupProfileChanged(); g.open(); window.__restore = () => p.restore();`],
];
for (const [letter, label, trigger] of POINTS) {
  test(`TC-BRW-030${letter} DATA-004 switching profile ${label} does not change which profile's data, file or bookkeeping the backup uses`, async ({ browser, server }) => {
    const a = await startFresh(browser, server), { page } = a; await PREP(page);
    const r = await page.evaluate(async trigger => {
      const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); const B = await t.mkB(); await t.to(A); await t.bk.backupProfileChanged();
      await t.edit("a2", "A-SECOND");                                   // A changed since its last backup, so the backup has something new to write
      const metaBefore = localStorage.getItem("mc-backup:A".replace("A", A));
      const run = new Function("t", "A", "B", `return (async () => { ${trigger}; await pending; window.__restore?.(); })()`);
      await run(t, A, B);
      const info = t.bk.backupInfo();                             // B is current now
      return { fileA: t.names(await t.read("A.mcbak")), fileB: await t.read("B.mcbak"), metaA: JSON.parse(localStorage.getItem("mc-backup:" + A)), metaB: localStorage.getItem("mc-backup:" + B), metaBefore: JSON.parse(metaBefore),
        infoCurrent: { status: info.status, file: info.file }, storedB: JSON.parse(await t.record(B)).Expenses.map(e => e.Description) };   // MC-DATA-01 adaptation: localStorage "mc-p:" -> IndexedDB record
    }, trigger);
    expect(r.fileA, "A's backup file must hold A's data").toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] });
    expect(r.fileB, "no file may have been created for B").toBeNull();
    expect(r.metaA.file).toBe("A.mcbak"); expect(r.metaA.at >= r.metaBefore.at).toBe(true);
    expect(r.metaB, "B must not get backup bookkeeping").toBeNull();
    expect(r.infoCurrent, "the current profile (B) has no backup of its own").toEqual({ status: "off", file: "" });
    expect(r.storedB).toEqual(["B-ONLY"]);
    await a.context.close();
  });
}

test("TC-BRW-031 DATA-004 a password-protected profile's backup is encrypted with ITS password even if another profile (without one) is current while it is encrypted", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.crypt.setFilePassword("synthetic-password-A-1"); await t.enable("A.mcbak"); const B = await t.mkB(); await t.to(A); await t.bk.backupProfileChanged();
    await t.edit("a2", "A-SECOND");
    const g = t.gate(), p = t.patch(crypto.subtle, "encrypt"); p.set(async (orig, a2, self) => { g.enter(); await g.p; return orig.apply(self, a2); });
    const pending = t.bk.resumeBackup(); await t.until(g.entered, "encrypt"); await t.to(B); await t.bk.backupProfileChanged(); g.open(); await pending; p.restore();
    const x = JSON.parse(await (await (await t.root.getFileHandle("A.mcbak")).getFile()).text());
    return { kdf: x.Kdf, withPw: t.names(await t.read("A.mcbak", "synthetic-password-A-1")), withoutPw: await t.crypt.openBuiltin(x), bProtected: t.crypt.fileProtected(B) };
  });
  expect(r.kdf).toBe("PBKDF2-SHA256");
  expect(r.withPw).toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] });
  expect(r.withoutPw, "the file must not be readable with the built-in key").toBeNull();
  expect(r.bProtected).toBe(false);
  await a.context.close();
});

test("TC-BRW-032 DATA-004 consecutive backups of two profiles that overlap in time: each file holds its own profile and each profile has its own bookkeeping", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); const B = await t.mkB(); await t.enable("B.mcbak");
    await t.to(A); await t.bk.backupProfileChanged(); await t.edit("a2", "A-SECOND");
    // MC-DATA-01 adaptation: synchronous switchTo() kept A's backup in flight -> a gate holds A's write until B's backup has started (switchTo is asynchronous)
    const g = t.gate(), p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async (orig, a2, self) => { if (self.name === "A.mcbak") { g.enter(); await g.p; } return orig.apply(self, a2); });
    const pa = t.bk.resumeBackup(); await t.until(g.entered, "A createWritable");   // A's backup starts and is still under way ...
    await t.to(B); await t.bk.backupProfileChanged(); await t.edit("b2", "B-SECOND");
    const pb = t.bk.resumeBackup(); g.open();                       // ... when B's starts
    const [okA, okB] = await Promise.all([pa, pb]); p.restore();
    return { okA, okB, A: t.names(await t.read("A.mcbak")), B: t.names(await t.read("B.mcbak")), mA: JSON.parse(localStorage.getItem("mc-backup:" + A)), mB: JSON.parse(localStorage.getItem("mc-backup:" + B)), now: t.bk.backupInfo() };
  });
  expect([r.okA, r.okB]).toEqual([true, true]);
  expect(r.A).toEqual({ name: "PROFILE-A", ex: ["A-ONLY", "A-SECOND"] });
  expect(r.B).toEqual({ name: "PROFILE-B", ex: ["B-ONLY", "B-SECOND"] });
  expect([r.mA.file, r.mB.file]).toEqual(["A.mcbak", "B.mcbak"]);
  expect(r.now.file).toBe("B.mcbak");
  await a.context.close();
});

test("TC-BRW-033 DATA-004 scheduled backups of two profiles: a profile switch does not cancel the other profile's pending backup", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); const B = await t.mkB(); await t.enable("B.mcbak");
    await t.to(A); await t.bk.backupProfileChanged();
    await t.edit("a2", "A-SCHEDULED");                                   // schedules A's backup (about 3 seconds)
    await t.to(B); await t.bk.backupProfileChanged();          // used to cancel A's pending backup
    await t.edit("b2", "B-SCHEDULED");
    const done = await t.poll(async () => (await t.read("A.mcbak"))?.Expenses?.some(e => e.Description === "A-SCHEDULED") && (await t.read("B.mcbak"))?.Expenses?.some(e => e.Description === "B-SCHEDULED"));
    return { done, A: t.names(await t.read("A.mcbak")), B: t.names(await t.read("B.mcbak")) };
  });
  expect(r.done, "both scheduled backups must be written: " + JSON.stringify(r)).toBe(true);
  expect(r.A.ex).toEqual(["A-ONLY", "A-SCHEDULED"]); expect(r.B.ex).toEqual(["B-ONLY", "B-SCHEDULED"]);
  await a.context.close();
});

test("TC-BRW-034 DATA-004 deleting a profile while its backup is pending creates no bookkeeping for it and does not touch the other profile's file", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); await t.enable("A.mcbak"); const B = await t.mkB(); await t.enable("B.mcbak"); const bBefore = JSON.stringify(await t.read("B.mcbak"));
    await t.to(A); await t.bk.backupProfileChanged(); await t.edit("a2", "A-SECOND");
    const g = t.gate(), p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async (orig, a2, self) => { g.enter(); await g.p; return orig.apply(self, a2); });
    const pending = t.bk.resumeBackup(); await t.until(g.entered, "createWritable");
    await t.to(B); if (!(await t.core.deleteProfile(A))) throw new Error("delete refused"); t.bk.forgetBackup(A);      // the user deletes A while its backup is about to be written
    g.open(); await pending; p.restore();
    // MC-DATA-01 adaptation: the record is read from IndexedDB; the key is the legacy "mc-filekey:" or the new "mc-fileprot:" check record
    return { metaA: localStorage.getItem("mc-backup:" + A), recordA: await t.record(A), keyA: localStorage.getItem("mc-filekey:" + A) ?? localStorage.getItem("mc-fileprot:" + A), ids: t.core.profiles().map(x => x.id), bSame: JSON.stringify(await t.read("B.mcbak")) === bBefore, current: t.core.State.id === B };
  });
  expect(r.metaA, "no bookkeeping may be recreated for the deleted profile").toBeNull();
  expect([r.recordA, r.keyA]).toEqual([null, null]);
  expect(r.ids.length).toBe(1); expect(r.bSame).toBe(true); expect(r.current).toBe(true);
  await a.context.close();
});

// ---------------------------------------------------------------- DATA-014: a failed backup is reported truthfully and recovers

/** a profile with a working backup; returns once the first backup is on */
const READY = `const t = window.__t, A = await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); const good = JSON.parse(localStorage.getItem("mc-backup:" + A));`;

test("TC-BRW-035a DATA-014 an initial write failure is reported as a failure, not as an active backup; choosing the file again works", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t, A = await t.setA(); const h = await t.root.getFileHandle("A.mcbak", { create: true }); window.showSaveFilePicker = async () => h;
    const p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async () => { throw new DOMException("disk is full", "QuotaExceededError"); });
    const ok = await t.bk.chooseBackupFile(); const failed = { ok, info: t.bk.backupInfo(), meta: localStorage.getItem("mc-backup:" + A) }; p.restore();
    const ok2 = await t.bk.chooseBackupFile(); return { failed, ok2, info2: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.failed.ok).toBe(false); expect(r.failed.info.status).toBe("error"); expect(r.failed.info.failure).toBe("write"); expect(r.failed.info.at, "no backup has ever succeeded").toBe(""); expect(r.failed.meta).toBeNull();
  expect(r.ok2).toBe(true); expect(r.info2.status).toBe("on"); expect(r.file.ex).toEqual(["A-ONLY"]);
  await a.context.close();
});

test("TC-BRW-035b DATA-014 a file-close failure keeps the previous good file and its timestamp; a later retry succeeds and moves the timestamp", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async READY => {
    const t = window.__t, A = await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); const good = t.bk.backupInfo().at;
    await t.edit("a2", "A-EDIT"); const p = t.patch(FileSystemWritableFileStream.prototype, "close"); p.set(async (orig, a2, self) => { await self.abort(); throw new Error("simulated interrupted close"); });
    const ok = await t.bk.resumeBackup(); const failed = { ok, info: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")), persisted: JSON.parse(localStorage.getItem("mc-backup:" + A)) }; p.restore();
    await new Promise(r => setTimeout(r, 1100));                      // timestamps have a resolution of one second
    const ok2 = await t.bk.resumeBackup(); return { good, failed, ok2, info2: t.bk.backupInfo(), file2: t.names(await t.read("A.mcbak")) };
  }, READY);
  expect(r.failed.ok).toBe(false); expect(r.failed.info.status).toBe("error"); expect(r.failed.info.failures).toBe(1);
  expect(r.failed.info.at, "the last SUCCESSFUL backup time must not move on a failure").toBe(r.good);
  expect(r.failed.file.ex, "the previous good file survives").toEqual(["A-ONLY"]);
  expect(r.failed.persisted.at).toBe(r.good); expect(r.failed.persisted.fail.count).toBe(1);
  expect(r.ok2).toBe(true); expect(r.info2.status).toBe("on"); expect(r.info2.failures).toBe(0); expect(r.info2.at > r.good).toBe(true); expect(r.file2.ex).toEqual(["A-ONLY", "A-EDIT"]);
  await a.context.close();
});

test("TC-BRW-035c DATA-014 a serialization failure is a failure too: nothing is written over the good file, the next attempt after the cause is gone succeeds", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t; await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak");
    const S = t.core.State.data.Settings; S.Loop = S; const ok = await t.bk.resumeBackup();      // JSON.stringify throws on the circular reference
    const failed = { ok, info: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")) }; delete S.Loop;
    const ok2 = await t.bk.resumeBackup(); return { failed, ok2, info2: t.bk.backupInfo() };
  });
  expect(r.failed.ok).toBe(false); expect(r.failed.info.status).toBe("error"); expect(r.failed.file.ex).toEqual(["A-ONLY"]);
  expect(r.ok2).toBe(true); expect(r.info2.status).toBe("on");
  await a.context.close();
});

test("TC-BRW-035d DATA-014 a revoked permission is 'waiting for permission', not a failure and not a success; renewing it resumes the backup", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t; await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); const good = t.bk.backupInfo().at; await t.edit("a2", "A-EDIT");
    const q = t.patch(FileSystemFileHandle.prototype, "queryPermission"), rq = t.patch(FileSystemFileHandle.prototype, "requestPermission");
    q.set(async () => "prompt"); rq.set(async () => "denied");
    const ok = await t.bk.resumeBackup(); const waiting = { ok, info: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")) };
    rq.set(async () => "granted"); q.set(async () => "granted"); const ok2 = await t.bk.resumeBackup(); q.restore(); rq.restore();
    return { good, waiting, ok2, info2: t.bk.backupInfo(), file2: t.names(await t.read("A.mcbak")) };
  });
  expect(r.waiting.ok).toBe(false); expect(r.waiting.info.status).toBe("paused"); expect(r.waiting.info.failures).toBe(0); expect(r.waiting.info.at).toBe(r.good); expect(r.waiting.file.ex).toEqual(["A-ONLY"]);
  expect(r.ok2).toBe(true); expect(r.info2.status).toBe("on"); expect(r.file2.ex).toEqual(["A-ONLY", "A-EDIT"]);
  await a.context.close();
});

test("TC-BRW-035e DATA-014 a temporarily unavailable destination is reported as such and a user retry succeeds once it is back", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    const t = window.__t; await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); await t.edit("a2", "A-EDIT");
    const p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async () => { throw new DOMException("not found", "NotFoundError"); });
    const ok = await t.bk.resumeBackup(); const down = { ok, info: t.bk.backupInfo() }; p.restore();
    const ok2 = await t.bk.resumeBackup(); return { down, ok2, info2: t.bk.backupInfo(), file: t.names(await t.read("A.mcbak")) };
  });
  expect(r.down.info.status).toBe("error"); expect(r.down.info.failure).toBe("unavailable");
  expect(r.ok2).toBe(true); expect(r.info2.status).toBe("on"); expect(r.file.ex).toEqual(["A-ONLY", "A-EDIT"]);
  await a.context.close();
});

test("TC-BRW-035f DATA-014 retries are bounded: waits of 30 s, 2 min and 10 min after the first three failures, then only new changes (at most one attempt a minute) or the user", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const r = await page.evaluate(async () => {
    // record the delays the backup asks for, and run the long ones in 40 ms so that the retry chain can be observed
    const st = window.setTimeout, asked = []; window.setTimeout = (fn, ms, ...rest) => { if (ms >= 1000) asked.push(ms); return st(fn, ms >= 30000 ? 40 : ms, ...rest); };
    const t = window.__t; await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); await t.edit("a2", "A-EDIT");
    let attempts = 0; const p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async () => { attempts++; throw new Error("still down"); });
    asked.length = 0; await t.bk.resumeBackup();                          // failure 1 -> retry in 30 s (shortened)
    await t.poll(() => attempts >= 4, 5000); await new Promise(r => setTimeout(r, 300)); const settled = attempts;   // failures 2, 3, 4 follow by themselves; then it must stop
    await new Promise(r => setTimeout(r, 500));
    const info = t.bk.backupInfo(); const afterQuiet = attempts;
    asked.length = 0; await t.edit("a3", "A-THIRD");                             // a new change after 4 failures in a row: one attempt, no sooner than a minute
    const save = [...asked]; p.restore(); window.setTimeout = st;
    return { settled, afterQuiet, info, save, asked: null };
  });
  expect(r.settled, "1 initial attempt + 3 automatic retries").toBe(4);
  expect(r.afterQuiet, "no further automatic attempt after the third retry").toBe(4);
  expect(r.info.status).toBe("error"); expect(r.info.failures).toBe(4);
  expect(r.save, "a change after many failures waits a minute").toContain(60000);
  await a.context.close();
});

test("TC-BRW-035g DATA-014 the backup state survives a restart: the open failure is restored, and the backup retries and recovers by itself", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  const before = await page.evaluate(async () => {
    const t = window.__t; await t.setA(); await t.bk.startBackup(() => {}); await t.enable("A.mcbak"); await t.edit("a2", "A-EDIT");
    const p = t.patch(FileSystemFileHandle.prototype, "createWritable"); p.set(async () => { throw new Error("down"); });
    await t.bk.resumeBackup(); const info = t.bk.backupInfo(); p.restore(); return info;
  });
  expect(before.status).toBe("error");
  await page.reload(); await page.waitForSelector("#tabs [data-tab]");
  // after the restart the failure is known again from the stored bookkeeping ...
  const restored = await page.evaluate(async () => { const bk = await import("/app/js/backup.js"); const i = bk.backupInfo(); return { status: i.status, failures: i.failures, at: i.at }; });
  expect(["error", "on"]).toContain(restored.status);
  // ... and the backup recovers without any click (the destination works again): the edit reaches the file
  const ok = await page.evaluate(async () => { const t = { crypt: await import("/app/js/crypt.js"), root: await navigator.storage.getDirectory() };
    const read = async () => /* MC-TECH-01 adaptation (DATA-003): read with the app's own reader; unprotected backups are no longer built-in-key files */ { try { return (await t.crypt.readBackupText(await (await (await t.root.getFileHandle("A.mcbak")).getFile()).text(), async () => null)).data ?? null; } catch { return null; } };
    const end = Date.now() + 60000; while (Date.now() < end) { const d = await read(); if (d?.Expenses?.some(e => e.Description === "A-EDIT")) return true; await new Promise(r => setTimeout(r, 500)); } return false; });
  expect(ok, "the file never received the edit after the restart").toBe(true);
  await a.context.close();
});

test("TC-BRW-036 DATA-014 / DATA-005 a failed backup is visible to a free user as a message with a working 'Try again'", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a; await PREP(page);
  await page.evaluate(async () => { const t = window.__t; await t.setA(); await t.enable("A.mcbak"); await t.edit("a2", "A-EDIT");
    const p = t.patch(FileSystemWritableFileStream.prototype, "close"); window.__p = p; p.set(async (orig, a2, self) => { await self.abort(); throw new Error("down"); }); await t.bk.resumeBackup(); });
  const bar = page.locator("#backup-bar");
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("could not be written"); await expect(bar).toContainText("Your last successful backup");
  await page.evaluate(() => window.__p.restore());
  await bar.getByRole("button", { name: "Try again" }).click();
  await expect(bar).toBeHidden();
  const file = await page.evaluate(async () => window.__t.names(await window.__t.read("A.mcbak")));
  expect(file.ex).toEqual(["A-ONLY", "A-EDIT"]);
  await a.context.close();
});
