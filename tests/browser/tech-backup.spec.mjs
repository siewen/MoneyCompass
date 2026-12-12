// MC-TECH-01 (DATA-003, DATA-009, §8, §11, §12, §13) in a real Chromium page. SANDBOX verification: the folder picker is a stub that hands out folders of
// the browser's private file system (OPFS) – the real File System Access implementation of Chromium, not a model – so every write, read-back, listing and
// removal below is performed by the browser. NOT covered: the native folder picker and real disk folders (the owner declined that check; it stays a
// release obligation), and browsers other than Chromium. No licence is used or bypassed; every profile is synthetic; contexts are disposable.
import { test, expect, startFresh, clearDialogs } from "./support.mjs";

const PREP = page => page.evaluate(async () => {
  const t = window.__t = { core: await import("/app/js/core.js"), bk: await import("/app/js/backup.js"), crypt: await import("/app/js/crypt.js"), root: await navigator.storage.getDirectory() };
  t.dir = name => t.root.getDirectoryHandle(name, { create: true });
  t.names = async dir => { const out = []; for await (const [n] of dir.entries()) out.push(n); return out.sort(); };
  t.gens = async dir => (await t.names(dir)).filter(n => n.startsWith("MoneyCompass-backup-"));
  t.text = async (dir, n) => (await (await dir.getFileHandle(n)).getFile()).text();
  t.open = async (dir, n, pw) => { let asked = false; return t.crypt.readBackupText(await t.text(dir, n), async () => asked ? null : (asked = true, pw ?? null)); };
  t.descs = r => r?.data?.Expenses?.map(e => e.Description) ?? null;
  t.add = async desc => { t.core.State.data.Expenses.push({ Id: desc, Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: desc, Essential: true }); if (!(await t.core.save())) throw new Error("PREP: not saved"); };
  t.folder = async dir => { window.showDirectoryPicker = async () => dir; if (!(await t.bk.chooseBackupFolder())) throw new Error("PREP: folder backup not enabled"); };
  t.once = () => t.bk.resumeBackup();                                     // one backup now (the same job the scheduler runs a few seconds after a save)
  t.patch = (proto, name) => { const orig = proto[name]; return { set(f) { proto[name] = function (...a) { return f(orig, a, this); }; }, restore() { proto[name] = orig; } }; };
  t.gate = () => { let open, enter; const p = new Promise(r => open = r), entered = new Promise(r => enter = r); return { p, open, entered, enter }; };
  await t.bk.startBackup(() => {});
});
async function fresh(browser, server, opts) { const a = await startFresh(browser, server, opts); await PREP(a.page); return a; }

test("TC-BRW-130 DATA-009 the first backup into a folder is one verified generation: recognisable name, marked unprotected without a file password", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t; await t.add("G-1"); const dir = await t.dir("bk"); await t.folder(dir);
    const g = await t.gens(dir), o = await t.open(dir, g[0]), m = JSON.parse(await t.text(dir, g[0])).MoneyCompassBackup;
    return { g, descs: t.descs(o), format: o.format, m, info: t.bk.backupInfo(), line: t.bk.backupLine(), meta: JSON.parse(localStorage.getItem("mc-backup:" + t.core.State.id)) }; });
  expect(r.g).toHaveLength(1); expect(r.g[0]).toMatch(/^MoneyCompass-backup-[0-9a-z]{1,12}-\d{8}T\d{9}Z-[0-9a-f]{16}\.mcbak$/);
  expect(r.descs).toEqual(["G-1"]); expect(r.format).toBe("v2-none");
  expect(r.m).toMatchObject({ format: 2, protection: "none", kind: "generation" }); expect(r.g[0]).toContain(r.m.gen);
  expect(r.info).toMatchObject({ status: "on", mode: "folder", keep: 7, last: r.g[0], protected: false });
  expect(r.line).toContain("folder bk"); expect(r.line).toContain("keeps the last 7 backups"); expect(r.line).toContain("not password-protected");
  expect(r.meta).toMatchObject({ file: "bk", mode: "folder", n: 1 });
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-131 DATA-009 several generations: the newest 7 are kept, the oldest are removed only after a newer one was written; the number is configurable", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("E-0"); await t.folder(dir); const seen = [];
    for (let i = 1; i <= 9; i++) { await t.add("E-" + i); if (await t.once() !== true) throw new Error("backup " + i + " failed"); seen.push((await t.gens(dir)).length); }
    const g = await t.gens(dir), newest = await t.open(dir, g[g.length - 1]), oldest = await t.open(dir, g[0]);
    const allValid = (await Promise.all(g.map(n => t.open(dir, n)))).every(o => !!o.data);
    t.bk.setKeep(3); await t.add("E-10"); await t.once(); const after = await t.gens(dir);
    return { seen, count: g.length, newest: t.descs(newest).length, oldest: t.descs(oldest).length, allValid, after: after.length, keep: t.bk.backupInfo().keep,
      lastIsNewest: (await t.open(dir, after[after.length - 1])).data.Expenses.length, refused: [t.bk.setKeep(1), t.bk.setKeep(31), t.bk.setKeep("x")] }; });
  expect(r.seen).toEqual([2, 3, 4, 5, 6, 7, 7, 7, 7]);                       // 1 at setup + one per backup, never more than 7
  expect(r.count).toBe(7); expect(r.newest).toBe(10); expect(r.oldest).toBe(4); expect(r.allValid).toBe(true);
  expect(r.after).toBe(3); expect(r.keep).toBe(3); expect(r.lastIsNewest).toBe(11); expect(r.refused).toEqual([false, false, false]);
  await a.context.close();
});

test("TC-BRW-132 DATA-009 a failed write and an interrupted write leave no partial generation and delete nothing older", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("F-1"); await t.folder(dir); t.bk.setKeep(2); await t.add("F-2"); await t.once();
    const before = await t.gens(dir), texts = await Promise.all(before.map(n => t.text(dir, n)));
    // 1) the browser refuses to open the file for writing
    const cw = t.patch(FileSystemFileHandle.prototype, "createWritable"); cw.set(async () => { throw new DOMException("simulated disk full", "QuotaExceededError"); });
    await t.add("F-3"); const r1 = await t.once(); cw.restore();
    const after1 = await t.gens(dir), info1 = t.bk.backupInfo();
    // 2) the write breaks off in the middle (the stream is aborted)
    const wr = t.patch(FileSystemWritableFileStream.prototype, "write"); wr.set(async (orig, args, self) => { await orig.call(self, args[0].slice(0, 50)); throw new DOMException("simulated interruption", "AbortError"); });
    const r2 = await t.once(); wr.restore();
    const after2 = await t.gens(dir), same = (await Promise.all(after2.map(n => t.text(dir, n)))).every((x, i) => x === texts[i]);
    const r3 = await t.once(), after3 = await t.gens(dir);
    return { before, r1, after1, info1, r2, after2, same, r3, after3: after3.length, newest: t.descs(await t.open(dir, after3[after3.length - 1])) }; });
  expect(r.r1).toBe(false); expect(r.after1).toEqual(r.before); expect(r.info1.status).toBe("error"); expect(r.info1.failure).toBe("write");
  expect(r.r2).toBe(false); expect(r.after2).toEqual(r.before); expect(r.same).toBe(true);
  expect(r.r3).toBe(true); expect(r.after3).toBe(2); expect(r.newest).toEqual(["F-1", "F-2", "F-3"]);
  await a.context.close();
});

test("TC-BRW-133 DATA-009 a generation that does not read back exactly as written is removed, reported, and nothing older is deleted", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("V-1"); await t.folder(dir); t.bk.setKeep(2); await t.add("V-2"); await t.once();
    const before = await t.gens(dir);
    const gf = t.patch(FileSystemFileHandle.prototype, "getFile");
    gf.set(async (orig, args, self) => { const f = await orig.apply(self, args); return before.includes(self.name) ? f : new File([(await f.text()).replace("V-", "X-")], f.name); });
    await t.add("V-3"); const res = await t.once(); gf.restore();
    return { before, res, after: await t.gens(dir), info: t.bk.backupInfo(), bar: (t.bk.drawBackupBar(() => {}), document.getElementById("backup-bar")?.innerText || "") }; });
  expect(r.res).toBe(false); expect(r.after).toEqual(r.before);
  expect(r.info.status).toBe("error"); expect(r.info.failure).toBe("verify");
  expect(r.bar).toContain("could not be checked after it was written");
  await a.context.close();
});

test("TC-BRW-134 §12 permission revoked and missing destination: paused or reported, the last successful backup is named, nothing is deleted", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("P-1"); await t.folder(dir); const at = t.bk.backupInfo().at;
    const q = t.patch(FileSystemDirectoryHandle.prototype, "queryPermission"), rq = t.patch(FileSystemDirectoryHandle.prototype, "requestPermission");
    q.set(async () => "prompt"); rq.set(async () => "denied");
    await t.bk.backupProfileChanged(); const paused = t.bk.backupInfo(); const res = await t.once(); const still = t.bk.backupInfo();
    q.restore(); rq.restore(); await t.bk.backupProfileChanged(); const back = t.bk.backupInfo();
    // the folder disappears (moved or deleted, drive unplugged)
    const n = (await t.gens(dir)).length; await t.root.removeEntry("bk", { recursive: true });
    await t.add("P-2"); const gone = await t.once(); const err = t.bk.backupInfo();
    return { at, paused, res, still, back, n, gone, err, line: t.bk.backupLine() }; });
  expect(r.paused.status).toBe("paused"); expect(r.res).toBe(false); expect(r.still.status).toBe("paused"); expect(r.back.status).toBe("on");
  expect(r.n).toBe(1); expect(r.gone).toBe(false); expect(r.err.status).toBe("error"); expect(r.err.failure).toBe("unavailable"); expect(r.err.at).toBe(r.at);
  expect(r.line).toContain("last successful backup");
  await a.context.close();
});

test("TC-BRW-135 §12 concurrency: two windows of one profile back up at the same time; the folder ends with the newest generations, all valid", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("C-0"); await t.folder(dir); t.bk.setKeep(3); });
  const p2 = await a.context.newPage(); await p2.goto(server.url + "/app/"); await p2.waitForSelector("#tabs [data-tab]"); await clearDialogs(p2, 4); await PREP(p2);
  const burst = pg => pg.evaluate(async () => { const t = window.__t; const out = []; for (let i = 0; i < 4; i++) out.push(t.once()); return Promise.all(out); });
  const [x, y] = await Promise.all([burst(page), burst(p2)]);
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"), g = await t.gens(dir); return { g: g.length, valid: (await Promise.all(g.map(n => t.open(dir, n)))).every(o => !!o.data), other: (await t.names(dir)).length - g.length }; });
  expect([...x, ...y].every(v => v === true)).toBe(true);
  expect(r.g).toBe(3); expect(r.valid).toBe(true); expect(r.other).toBe(0);
  await a.context.close();
});

test("TC-BRW-136 §12 shared destination: two profiles in one folder keep their own generations; unrelated and unrecognisable files are never touched", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("shared");
    const put = async (n, text) => { const w = await (await dir.getFileHandle(n, { create: true })).createWritable(); await w.write(text); await w.close(); };
    const A = t.core.State.id, tagA = t.crypt.profileTag(A);
    const foreign = { "notes.txt": "my own notes", "MoneyCompass-profile-2026.mcbak": "{}", [`MoneyCompass-backup-${tagA}-20200101T000000000Z-0123456789abcdef.mcbak`]: "{\"not\":\"a backup\"}",
      "MoneyCompass-backup-zzzzzz-20200101T000000000Z-fedcba9876543210.mcbak": "{}", [`MoneyCompass-backup-${tagA}-20200101T000000000Z-0123456789abcdeg.mcbak`]: "x" };
    for (const [n, x] of Object.entries(foreign)) await put(n, x);
    await t.add("A-1"); await t.folder(dir); t.bk.setKeep(2);
    await t.core.createProfile("PROFILE-B"); const B = t.core.State.id; await t.add("B-1"); await t.folder(dir); t.bk.setKeep(2);
    for (let i = 0; i < 3; i++) { await t.add("B-x" + i); await t.once(); }
    await t.core.switchTo(A); await t.bk.backupProfileChanged(); for (let i = 0; i < 3; i++) { await t.add("A-x" + i); await t.once(); }
    const all = await t.names(dir), tagB = t.crypt.profileTag(B);
    const intact = (await Promise.all(Object.entries(foreign).map(async ([n, x]) => all.includes(n) && await t.text(dir, n) === x))).every(Boolean);
    const genA = (await t.gens(dir)).filter(n => n.includes("-" + tagA + "-") && !Object.keys(foreign).includes(n)), genB = (await t.gens(dir)).filter(n => n.includes("-" + tagB + "-"));
    return { intact, genA: genA.length, genB: genB.length, newestA: t.descs(await t.open(dir, genA.sort().at(-1))), newestB: t.descs(await t.open(dir, genB.sort().at(-1))) }; });
  expect(r.intact).toBe(true); expect(r.genA).toBe(2); expect(r.genB).toBe(2);
  expect(r.newestA).toEqual(["A-1", "A-x0", "A-x1", "A-x2"]); expect(r.newestB).toEqual(["B-1", "B-x0", "B-x1", "B-x2"]);
  await a.context.close();
});

test("TC-BRW-137 §12 a profile deleted while its backup is being written: nothing is recreated for it and no generation is pruned afterwards", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("D-1"); await t.folder(dir); const A = t.core.State.id;
    await t.core.createProfile("KEEP-B"); const B = t.core.State.id; await t.core.switchTo(A); await t.bk.backupProfileChanged();
    const g = t.gate(), cw = t.patch(FileSystemFileHandle.prototype, "createWritable"); cw.set(async (orig, args, self) => { g.enter(); await g.p; return orig.apply(self, args); });
    await t.add("D-2"); const pending = t.once(); await g.entered;
    await t.core.switchTo(B); await t.core.deleteProfile(A); g.open(); cw.restore(); const res = await pending;
    return { res, meta: localStorage.getItem("mc-backup:" + A), files: (await t.gens(dir)).length }; });
  expect(r.res).toBe(false); expect(r.meta).toBeNull(); expect(r.files).toBeGreaterThanOrEqual(1);
  await a.context.close();
});

test("TC-BRW-138 §11 moving from the older one-file setup to a folder: the old file is never moved, renamed, changed or deleted", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t; await t.add("L-1");
    const h = await t.root.getFileHandle("legacy.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await t.bk.chooseBackupFile();
    const lineFile = t.bk.backupLine(), modeFile = t.bk.backupInfo().mode, before = await (await h.getFile()).text();
    const dir = await t.dir("newdir"); await t.folder(dir); await t.add("L-2"); await t.once();
    return { lineFile, modeFile, mode: t.bk.backupInfo().mode, same: (await (await h.getFile()).text()) === before, rootFiles: await t.names(t.root), gens: (await t.gens(dir)).length }; });
  expect(r.modeFile).toBe("file"); expect(r.lineFile).toContain("one file, replaced after every change");
  expect(r.mode).toBe("folder"); expect(r.same).toBe(true); expect(r.rootFiles).toContain("legacy.mcbak"); expect(r.gens).toBe(2);
  await a.context.close();
});

test("TC-BRW-139 §8 protection: a protected generation is never pruned in favour of unprotected ones; a password change protects new generations with the new password", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("S-1"); await t.folder(dir); t.bk.setKeep(2);
    await t.crypt.setFilePassword("synthetic-pw-one-1"); await t.add("S-2"); await t.once();
    const protectedName = (await t.gens(dir)).at(-1), prot = JSON.parse(await t.text(dir, protectedName)).MoneyCompassBackup.protection;
    t.crypt.removeFilePassword(); for (let i = 3; i <= 6; i++) { await t.add("S-" + i); await t.once(); }
    const kept = (await t.gens(dir)).includes(protectedName), plain = (await Promise.all((await t.gens(dir)).map(async n => JSON.parse(await t.text(dir, n)).MoneyCompassBackup.protection))).filter(p => p === "none").length;
    const oldWithOld = t.descs(await t.open(dir, protectedName, "synthetic-pw-one-1"));
    // a NEW protected generation is newest now: older generations (protected or not) are pruned down to the configured number, the newest first kept
    await t.crypt.setFilePassword("synthetic-pw-two-2"); await t.add("S-7"); await t.once(); const newest = (await t.gens(dir)).at(-1);
    const newWithNew = t.descs(await t.open(dir, newest, "synthetic-pw-two-2")), newWithOld = (await t.open(dir, newest, "synthetic-pw-one-1")).data ?? null;
    return { prot, kept, plain, oldWithOld, newWithNew: newWithNew?.length, newWithOld, files: (await t.gens(dir)).length, oldGone: !(await t.gens(dir)).includes(protectedName) }; });
  expect(r.prot).toBe("password"); expect(r.kept).toBe(true); expect(r.plain).toBe(2);
  expect(r.oldWithOld).toEqual(["S-1", "S-2"]); expect(r.newWithNew).toBe(7); expect(r.newWithOld).toBeNull();
  expect(r.files, "a protected newest generation prunes down to the configured number").toBe(2); expect(r.oldGone).toBe(true);
  await a.context.close();
});

test("TC-BRW-140 §8 older one-file setup: a password-protected backup file is never overwritten by an unprotected one; the backup pauses and says why", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t; await t.add("W-1"); await t.crypt.setFilePassword("synthetic-pw-file-1");
    const h = await t.root.getFileHandle("one.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await t.bk.chooseBackupFile();
    const before = await (await h.getFile()).text(), kdf = JSON.parse(before).Kdf;
    t.crypt.removeFilePassword(); await t.add("W-2"); const res = await t.once(); const info = t.bk.backupInfo(); t.bk.drawBackupBar(() => {});
    const bar = document.getElementById("backup-bar")?.innerText || "", same = (await (await h.getFile()).text()) === before;
    await t.crypt.setFilePassword("synthetic-pw-file-2"); const res2 = await t.once();
    return { kdf, res, info, bar, same, res2, now: JSON.parse(await (await h.getFile()).text()).MoneyCompassBackup.protection, line: t.bk.backupLine() }; });
  expect(r.kdf).toBe("PBKDF2-SHA256"); expect(r.res).toBe(false); expect(r.info.status).toBe("paused"); expect(r.info.why).toBe("downgrade");
  expect(r.same).toBe(true); expect(r.bar).toContain("did not overwrite it with an unprotected copy");
  expect(r.res2).toBe(true); expect(r.now).toBe("password");
  await a.context.close();
});

test("TC-BRW-141 §12 restore: unprotected, protected and earlier-version files open; a corrupted generation is refused; the restored records are stored", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  await server.ctl("swap", { path: "/app/legacy-builtin.mcbak", file: "legacy-backup-builtin.mcbak" });
  await server.ctl("swap", { path: "/app/legacy-password.mcbak", file: "legacy-backup-password.mcbak" });
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("R-1"); await t.folder(dir);
    const g = (await t.gens(dir))[0], text = await t.text(dir, g);
    const corrupted = await t.crypt.readBackupText(text.replace('"R-1"', '"R-9"'), async () => null);
    const plain = await t.crypt.readBackupText(text, async () => null);
    const legacyB = await t.crypt.readBackupText(await (await fetch("/app/legacy-builtin.mcbak")).text(), async () => null);
    const legacyP = await t.crypt.readBackupText(await (await fetch("/app/legacy-password.mcbak")).text(), async () => "synthetic-fixture-pw-1");
    await t.crypt.setFilePassword("synthetic-pw-r-1"); await t.once(); const pn = (await t.gens(dir)).at(-1), prot = await t.open(dir, pn, "synthetic-pw-r-1");
    t.core.State.data.Expenses = []; await t.core.save();
    const rep = await t.core.replaceData(plain.data);
    return { corrupted, plainF: plain.format, legacyB: legacyB.format, legacyP: [legacyP.format, legacyP.data?.Incomes?.map(i => i.Id)], prot: [prot.format, t.descs(prot)], rep: rep.ok, now: t.core.State.data.Expenses.map(e => e.Description) }; });
  expect(r.corrupted).toEqual({ error: "damaged" }); expect(r.plainF).toBe("v2-none"); expect(r.legacyB).toBe("legacy-builtin");
  expect(r.legacyP).toEqual(["legacy-password", ["li1"]]); expect(r.prot).toEqual(["v2-password", ["R-1"]]);
  expect(r.rep).toBe(true); expect(r.now).toEqual(["R-1"]);
  await server.reset(); await a.context.close();
});

test("TC-BRW-142 §8 damaged backup settings are reported (not taken as 'off'); choosing the folder again repairs them", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("M-1"); await t.folder(dir); const id = t.core.State.id;
    localStorage.setItem("mc-backup:" + id, "{broken"); await t.bk.backupProfileChanged(); const info = t.bk.backupInfo(); t.bk.drawBackupBar(() => {});
    const bar = document.getElementById("backup-bar")?.innerText || "", files = (await t.gens(dir)).length, line = t.bk.backupLine();
    await t.folder(dir); return { info, bar, line, files, after: t.bk.backupInfo().status, meta: JSON.parse(localStorage.getItem("mc-backup:" + id)).mode }; });
  expect(r.info.status).toBe("error"); expect(r.info.failure).toBe("meta"); expect(r.bar).toContain("cannot be read"); expect(r.line).toContain("cannot be read");
  expect(r.files).toBe(1); expect(r.after).toBe("on"); expect(r.meta).toBe("folder");
  await a.context.close();
});

test("TC-BRW-143 §8 browser restart: a protected automatic backup pauses until the password is entered, then continues; an unprotected one simply continues", async ({ browser, server }) => {
  const a = await fresh(browser, server), { page } = a;
  await page.evaluate(async () => { const t = window.__t, dir = await t.dir("bk"); await t.add("B-1"); await t.folder(dir); await t.crypt.setFilePassword("synthetic-pw-restart-1"); await t.once(); });
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 4); await PREP(page);   // a new page: the session key is gone
  const r = await page.evaluate(async () => { const t = window.__t; const paused = t.bk.backupInfo(); t.bk.drawBackupBar(() => {}); const bar = document.getElementById("backup-bar")?.innerText || "";
    const dir = await t.dir("bk"), n0 = (await t.gens(dir)).length; await t.add("B-2"); await new Promise(r => setTimeout(r, 3800)); const n1 = (await t.gens(dir)).length;
    // n2 counts only COMPLETE generations (the app's own check by name and content): a name alone appears while the browser is still writing the file,
    // and reading it then fails at random (seen on GitHub's runner). Then wait for the writer's lock, so the write, its read-back and the clean-up are done.
    const id = t.core.State.id, done = async () => (await t.bk.generations(id, dir)).length;
    await t.crypt.unlockFilePassword("synthetic-pw-restart-1"); const end = Date.now() + 15000; let n2 = n1; while (Date.now() < end && n2 === n1) { await new Promise(r => setTimeout(r, 300)); n2 = await done(); }
    await navigator.locks.request("mc-backup-gen:" + t.crypt.profileTag(id), () => {}); n2 = (await t.gens(dir)).length;
    const newest = await t.open(dir, (await t.gens(dir)).at(-1), "synthetic-pw-restart-1");
    return { paused, bar, n0, n1, n2, newest: t.descs(newest), status: t.bk.backupInfo().status }; });
  expect(r.paused.status).toBe("paused"); expect(r.paused.why).toBe("password"); expect(r.bar).toContain("requires your password");
  expect(r.n1).toBe(r.n0); expect(r.n2).toBe(r.n0 + 1); expect(r.newest).toEqual(["B-1", "B-2"]); expect(r.status).toBe("on");
  await a.context.close();
});

test("TC-BRW-144 §13 recovery: records backed up in one disposable browser, that browser's data gone, restored in a fresh one and verified in its IndexedDB", async ({ browser, server }) => {
  const RECORDS = ["REC-SYNTH-1", "REC-SYNTH-2", "REC-SYNTH-3"];
  const a = await fresh(browser, server);
  const text = await a.page.evaluate(async recs => { const t = window.__t; for (const d of recs) await t.add(d); t.core.State.data.Settings.ProfileName = "SYNTH-RECOVERY"; await t.core.save();
    const dir = await t.dir("bk"); await t.folder(dir); return t.text(dir, (await t.gens(dir)).at(-1)); }, RECORDS);
  await a.context.close();                                                // every piece of that browser's data is gone with its disposable context
  const b = await fresh(browser, server), { page } = b;
  const empty = await page.evaluate(() => window.__t.core.State.data.Expenses.length);
  const res = await page.evaluate(async x => { const t = window.__t, r = await t.crypt.readBackupText(x, async () => null); return r.data ? (await t.core.replaceData(r.data)).ok : r; }, text);
  // independent check: the browser's IndexedDB read directly (not through the app's code)
  const persisted = await page.evaluate(() => new Promise((ok, bad) => { const q = indexedDB.open("moneycompass"); q.onerror = () => bad(q.error);
    q.onsuccess = () => { const db = q.result, g = db.transaction("profiles").objectStore("profiles").getAll(); g.onsuccess = () => { db.close(); ok(g.result.map(r => JSON.parse(r.text)).map(d => ({ name: d.Settings.ProfileName, ex: d.Expenses.map(e => e.Description) }))); }; }; }));
  expect(empty).toBe(0); expect(res).toBe(true);
  expect(persisted).toContainEqual({ name: "SYNTH-RECOVERY", ex: RECORDS });
  expect(b.errors).toEqual([]); await b.context.close();
});
