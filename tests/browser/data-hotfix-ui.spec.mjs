// MC-DATA-HF-01 user-interface tests: essential backup for a free user (DATA-005) and the recovery screens (DATA-001/002/016), English and Polish,
// desktop and phone width. Everything is synthetic, no licence is used. Screenshots go to tests/.artifacts/hf-evidence/ (evidence of the message texts).
// The file chooser is the real browser file chooser (Playwright answers it); the backup file picker is a stub onto the browser's private file
// system (class A/B evidence, see the physical-verification document).
// MC-DATA-01 adaptation: the profiles and the recovery copies are stored in IndexedDB. stored(page, "mc-p:<id>") reads the profile record, damage is written
// into it with setStoredText(), recoveryRecords() lists the recovery copies, the core API is asynchronous (awaited). What each test asserts is unchanged.
import { test, expect, startFresh, clearDialogs, addExpenseUi, plainBackup, profileKey, stored, setStoredText, recoveryRecords, currentId } from "./support.mjs";
import { mkdirSync, readFileSync } from "node:fs";

const SHOTS = "tests/.artifacts/hf-evidence"; mkdirSync(SHOTS, { recursive: true });
/** screenshot once the dialog's fade-in has finished (evidence must show the finished screen) */
const shot = async (page, path) => { await page.waitForTimeout(700); await page.screenshot({ path }); };
/** the "MoneyCompass Pro" prompt box itself (not a window that merely mentions Pro) */
const proPrompt = page => page.locator(".popup-back.open").filter({ has: page.locator("h2", { hasText: /^MoneyCompass Pro$/ }) });
const withExpense = async (browser, server, opts) => { const a = await startFresh(browser, server, opts);
  if (opts?.lang === "pl") await a.page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "p1", Date: "2026-11-01T00:00:00", Amount: 77, Category: "Food", Description: "SYNTH-PRECIOUS", Essential: false }); if (!(await c.save())) throw new Error("not saved"); });   // the add-expense dialog is English-only in the test helper
  else await addExpenseUi(a.page, { amount: "77", description: "SYNTH-PRECIOUS" });
  return { ...a, key: await profileKey(a.page) }; };
const openSettings = async page => { await page.evaluate(async () => (await import("/app/js/dialogs.js")).openOptions()); await page.waitForSelector('[data-action="make-backup"]'); await page.evaluate(() => { document.querySelector("#st-adv").open = true; }); };   // the password and automatic-backup buttons are in the "Advanced Settings" section
/** A backup file with different synthetic content (unprotected, as every free user's file; MC-TECH-01: no built-in key any more). */
const fileWith = (page, desc) => page.evaluate(async d => { const core = await import("/app/js/core.js"), crypt = await import("/app/js/crypt.js"); const x = core.newData(); x.Settings.ProfileName = "FROM-FILE";
  x.Expenses = [{ Id: "f1", Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: d, Essential: false }]; return await crypt.backupFileText(x); }, desc);
const expensesNow = page => page.evaluate(async () => (await import("/app/js/core.js")).State.data.Expenses.map(e => e.Description));
const decryptText = (page, text) => /* MC-TECH-01 adaptation (DATA-003): read with the app's own reader; unprotected backups are no longer built-in-key files */ page.evaluate(async t => (await (await import("/app/js/crypt.js")).readBackupText(t, async () => null)).data ?? null, text);

// ---------------------------------------------------------------- DATA-005: essential backup for a free user

test("TC-BRW-040 DATA-005 a free user can save a recoverable backup file from Settings (no Pro prompt) and the file holds the current data", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a; await openSettings(page);
  const dl = page.waitForEvent("download", { timeout: 8000 });
  await page.locator('[data-action="make-backup"]').click(); await plainBackup(page); const d = await dl;
  const text = readFileSync(await d.path(), "utf8"); const data = await decryptText(page, text);
  expect(data.Expenses.map(e => e.Description)).toContain("SYNTH-PRECIOUS");
  expect(await proPrompt(page).count(), "a Pro prompt was shown").toBe(0);
  await a.context.close();
});

test("TC-BRW-041 DATA-005 / DATA-016 a free user restores a backup file through the real file chooser; the replaced data stays recoverable", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a; const text = await fileWith(page, "SYNTH-FROM-FILE"); await openSettings(page);
  const chooser = page.waitForEvent("filechooser", { timeout: 8000 });
  await page.locator('[data-action="restore-backup"]').click(); (await chooser).setFiles({ name: "free.mcbak", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  const box = page.locator(".popup-back.open").filter({ hasText: /Load this profile/ }); await expect(box).toBeVisible();
  await expect(box).toContainText("safety copy");                                    // the user is told BEFORE anything is replaced
  await shot(page, `${SHOTS}/restore-confirmation-en.png`);
  await box.getByRole("button", { name: "Replace this profile" }).click();
  await expect.poll(() => expensesNow(page)).toEqual(["SYNTH-FROM-FILE"]);
  const copies = await page.evaluate(async () => (await (await import("/app/js/core.js")).recoveryCopies()).map(c => c.kind));   // MC-DATA-01 adaptation: recoveryCopies() is async
  expect(copies).toContain("replaced");
  const dump = (await recoveryRecords(page)).map(c => c.text || "").join("\n");   // MC-DATA-01 adaptation: localStorage "mc-recovery:*" -> IndexedDB recovery records
  expect(dump.includes("SYNTH-PRECIOUS"), "the replaced data must be kept in the recovery copy").toBe(true);
  await a.context.close();
});

// MC-TECH-01 Rev2 adaptation (R02, owner decision of Rev2 superseding "file password = Pro"): the file password is free, so a free user gets the password
// box, not the Pro prompt; the PIN and extra profiles keep their Pro gate (unchanged assertions). The free password itself is verified in TC-BRW-160…162.
test("TC-BRW-042 DATA-005 unrelated Pro features stay Pro: PIN and extra profiles still show the Pro prompt for a free user (the file password is free since Rev2)", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a; const prompt = () => proPrompt(page);
  await openSettings(page); await page.locator('[data-action="file-pw"]').click();
  const pwBox = page.locator(".popup-back.open").filter({ has: page.locator('[name="pw2"]') }).last(); await expect(pwBox).toBeVisible(); expect(await prompt().count(), "no Pro prompt for the file password").toBe(0);
  await pwBox.locator("[data-close]").last().click(); await expect(pwBox).toHaveCount(0);
  await page.evaluate(async () => (await import("/app/js/dialogs.js")).openProfile()); await page.waitForSelector('[data-action="pin"]');
  await page.locator('[data-action="pin"]').click(); await expect(prompt()).toBeVisible(); await page.getByRole("button", { name: "Not now" }).click(); await expect(prompt()).toHaveCount(0);
  await a.context.close();
});

test("TC-BRW-042b DATA-005 a free user may restore into the current profile but 'Add as a new profile' (a second profile) still needs Pro", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a; const text = await fileWith(page, "SYNTH-SECOND"); await openSettings(page);
  const chooser = page.waitForEvent("filechooser", { timeout: 8000 }); await page.locator('[data-action="restore-backup"]').click();
  (await chooser).setFiles({ name: "x.mcbak", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  await page.locator(".popup-back.open").filter({ hasText: /Load this profile/ }).getByRole("button", { name: "Add as a new profile" }).click();
  await expect(proPrompt(page)).toBeVisible();
  expect(await expensesNow(page)).toEqual(["SYNTH-PRECIOUS"]);                         // nothing was changed
  await a.context.close();
});

test("TC-BRW-043 DATA-005 a free user turns on the automatic backup in Settings and later edits are backed up by the scheduler (no licence)", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  // MC-TECH-01 adaptation (DATA-009): in Chromium the button sets up a backup FOLDER (generations); the stub hands out a folder of the private file system
  await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle("free-dir", { create: true }); window.showDirectoryPicker = async () => dir; });
  await openSettings(page); await page.locator('[data-action="bk-on"]').click(); await plainBackup(page);
  await expect.poll(() => page.evaluate(async () => (await import("/app/js/backup.js")).backupInfo().status)).toBe("on");
  await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "l1", Date: "2026-11-02T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-LATER", Essential: false }); await c.save(); });   // a normal save (MC-DATA-01 adaptation: awaited), as the app does after every edit
  const ok = await page.evaluate(async () => { const crypt = await import("/app/js/crypt.js"), dir = await (await navigator.storage.getDirectory()).getDirectoryHandle("free-dir"); const end = Date.now() + 20000;
    const newest = async () => { const names = []; for await (const [n] of dir.entries()) if (/^MoneyCompass-backup-/.test(n)) names.push(n); names.sort(); return names.length ? (await (await dir.getFileHandle(names[names.length - 1])).getFile()).text() : null; };
    while (Date.now() < end) { try { const d = (await crypt.readBackupText(await newest(), async () => null)).data; if (d?.Expenses?.some(e => e.Description === "SYNTH-LATER")) return true; } catch { /* not yet */ } await new Promise(r => setTimeout(r, 300)); } return false; });
  expect(ok, "the scheduled backup never wrote the new entry").toBe(true);
  expect(await page.evaluate(async () => (await import("/app/js/backup.js")).backupLine())).toContain("Automatic backup: on");
  await a.context.close();
});

test("TC-BRW-044 DATA-005 the backup reminder is shown to a free user who has entries and no backup, and its button starts the backup", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a;
  await page.evaluate(async () => { const core = await import("/app/js/core.js"); for (let i = 0; i < 10; i++) core.State.data.Expenses.push({ Id: "r" + i, Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: "R" + i, Essential: false }); await core.save();   // MC-DATA-01 adaptation: awaited
    const root = await navigator.storage.getDirectory(), h = await root.getFileHandle("rem.mcbak", { create: true }); window.__h = h; });
  await page.reload(); await clearDialogs(page, 4);
  // MC-TECH-01 adaptation (DATA-009): the reminder's button sets up a backup folder in Chromium; the stub hands out a folder of the private file system
  await page.evaluate(async () => { const root = await navigator.storage.getDirectory(), dir = await root.getDirectoryHandle("rem-dir", { create: true }); window.showDirectoryPicker = async () => dir; });
  const bar = page.locator("#backup-bar"); await expect(bar).toBeVisible(); await expect(bar).toContainText("Protect your data");
  await shot(page, `${SHOTS}/backup-reminder-en.png`);
  await bar.getByRole("button", { name: "Choose where to keep it" }).click(); await plainBackup(page); await expect(bar).toBeHidden();
  expect(await page.evaluate(async () => (await import("/app/js/backup.js")).backupInfo().status)).toBe("on");
  await a.context.close();
});

test("TC-BRW-045 DATA-014 the failure message names the last successful backup, in English and in Polish", async ({ browser, server }) => {
  for (const lang of ["en", "pl"]) {
    const a = await withExpense(browser, server, { lang }), { page } = a;
    await page.evaluate(async () => { const bk = await import("/app/js/backup.js"), root = await navigator.storage.getDirectory(), h = await root.getFileHandle("f.mcbak", { create: true }); window.showSaveFilePicker = async () => h; await bk.startBackup(() => {});
      await bk.chooseBackupFile(); const o = FileSystemWritableFileStream.prototype.close; FileSystemWritableFileStream.prototype.close = async function () { await this.abort(); throw new Error("down"); }; window.__o = o; await bk.resumeBackup(); });
    const bar = page.locator("#backup-bar");
    await page.evaluate(async () => { const m = await import("/app/js/backup.js"); m.drawBackupBar(() => {}); }); await expect(bar).toBeVisible();
    await expect(bar).toContainText(lang === "en" ? "Your last successful backup" : "Ostatnia udana kopia"); await expect(bar.getByRole("button", { name: lang === "en" ? "Try again" : "Spróbuj ponownie" })).toBeVisible();
    await shot(page, `${SHOTS}/backup-failed-${lang}.png`); await a.context.close();
  }
});

// ---------------------------------------------------------------- DATA-001 / 002 / 016: the recovery screens

// MC-DATA-01 adaptation: the current profile from "mc-index" and localStorage.setItem -> currentId() and setStoredText() on the IndexedDB record
const DAMAGE = async page => { const id = await currentId(page), k = "mc-p:" + id, g = await stored(page, k), d = await setStoredText(page, id, g.slice(0, g.length - 40)); return { k, d }; };
for (const [lang, L] of [["en", { bar: /could not be read/, title: "Recover your data", file: "Restore from a backup file…", empty: "Start with an empty profile…", replace: "Restore into this profile", save: "Save the unreadable data to a file" }],
  ["pl", { bar: /Nie udało się odczytać/, title: "Odzyskaj swoje dane", file: "Przywróć z pliku kopii…", empty: "Zacznij od pustego profilu…", replace: "Przywróć do tego profilu", save: "Zapisz nieczytelne dane do pliku" }]]) {
  test(`TC-BRW-046${lang === "en" ? "a" : "b"} DATA-001/016 unreadable profile (${lang}): not overwritten, plain-language recovery screen, restore from a file keeps the unreadable data`, async ({ browser, server }) => {
    const a = await withExpense(browser, server, { lang }), { page } = a; const text = await fileWith(page, "SYNTH-FROM-FILE"); const { k, d } = await DAMAGE(page);
    await page.reload(); await page.waitForSelector("#backup-bar:not([hidden])", { timeout: 15000 }); await clearDialogs(page, 3);
    expect(await stored(page, k), "the damaged bytes were overwritten at start-up").toBe(d);
    const bar = page.locator("#backup-bar"); await expect(bar).toContainText(L.bar); await shot(page, `${SHOTS}/unreadable-bar-${lang}.png`);
    await bar.locator('[data-bk="go"]').click();
    const box = page.locator(".popup-back.open").filter({ hasText: L.title }); await expect(box).toBeVisible();
    for (const t of [L.file, L.empty, L.save]) await expect(box.getByRole("button", { name: t })).toBeVisible();
    await shot(page, `${SHOTS}/recovery-screen-${lang}.png`);
    expect(await stored(page, k), "opening the recovery screen changed the stored data").toBe(d);
    const chooser = page.waitForEvent("filechooser", { timeout: 8000 }); await box.getByRole("button", { name: L.file }).click();
    (await chooser).setFiles({ name: "r.mcbak", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
    const confirm = page.locator(".popup-back.open").filter({ has: page.getByRole("button", { name: L.replace }) }); await expect(confirm).toBeVisible();
    await expect(confirm, "the confirmation text must be in the interface language").toContainText(lang === "en" ? "It contains" : "Zawiera");
    await shot(page, `${SHOTS}/restore-into-unreadable-${lang}.png`);
    await confirm.getByRole("button", { name: L.replace }).click();
    await expect.poll(() => expensesNow(page)).toEqual(["SYNTH-FROM-FILE"]);
    const kept = (await recoveryRecords(page)).some(r => r.text === d);   // MC-DATA-01 adaptation: IndexedDB recovery records
    expect(kept, "the unreadable data must stay as a recovery copy").toBe(true);
    await a.context.close();
  });
}

test("TC-BRW-047 DATA-001/016 the recovery screen is usable on a phone-sized screen (no horizontal scrolling, every button reachable)", async ({ browser, server }) => {
  const a = await withExpense(browser, server, { viewport: { width: 375, height: 700 } }), { page } = a; await DAMAGE(page);
  await page.reload(); await page.waitForSelector("#backup-bar:not([hidden])", { timeout: 15000 }); await clearDialogs(page, 3);
  await shot(page, `${SHOTS}/unreadable-bar-phone.png`);
  await page.locator('#backup-bar [data-bk="go"]').click(); const box = page.locator(".popup-back.open").filter({ hasText: "Recover your data" }); await expect(box).toBeVisible();
  const m = await page.evaluate(() => { const p = [...document.querySelectorAll(".popup-back.open")].pop().firstElementChild.getBoundingClientRect(); return { sw: document.documentElement.scrollWidth, iw: innerWidth, left: p.left, right: p.right }; });
  expect(m.sw, "page scrolls sideways").toBeLessThanOrEqual(m.iw + 1); expect(m.left).toBeGreaterThanOrEqual(-1); expect(m.right).toBeLessThanOrEqual(m.iw + 1);
  for (const n of ["Restore from a backup file…", "Start with an empty profile…"]) { const b = box.getByRole("button", { name: n }); await b.scrollIntoViewIfNeeded(); await expect(b).toBeVisible(); const r = await b.boundingBox(); expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(376); }
  await shot(page, `${SHOTS}/recovery-screen-phone.png`); await a.context.close();
});

test("TC-BRW-048 DATA-001 'Start with an empty profile' needs an explicit confirmation and keeps the unreadable data as a recovery copy", async ({ browser, server }) => {
  const a = await withExpense(browser, server), { page } = a; const { k, d } = await DAMAGE(page);
  await page.reload(); await page.waitForSelector("#backup-bar:not([hidden])", { timeout: 15000 }); await clearDialogs(page, 3);
  await page.locator('#backup-bar [data-bk="go"]').click(); const box = page.locator(".popup-back.open").filter({ hasText: "Recover your data" });
  await box.getByRole("button", { name: "Start with an empty profile…" }).click();
  const ask = page.locator(".popup-back.open").filter({ hasText: "Start with an empty profile?" }); await expect(ask).toBeVisible();
  await shot(page, `${SHOTS}/start-empty-confirmation-en.png`);
  await ask.getByRole("button", { name: "Cancel" }).click();
  expect(await stored(page, k), "cancelling changed the data").toBe(d);
  await box.getByRole("button", { name: "Start with an empty profile…" }).click(); await page.locator(".popup-back.open").filter({ hasText: "Start with an empty profile?" }).getByRole("button", { name: "Start empty" }).click();
  await expect.poll(() => expensesNow(page)).toEqual([]);
  const kept = (await recoveryRecords(page)).some(r => r.text === d); expect(kept).toBe(true);   // MC-DATA-01 adaptation: IndexedDB recovery records
  await a.context.close();
});

// MC-DATA-01 adaptation: "mc-index" damaged in a running app -> a browser that still holds the LEGACY layout with a damaged "mc-index" (seeded before the
// first start), which the migration must rebuild; "mc-index rebuilt" -> the active profile is set; the index text is kept as an IndexedDB recovery record.
const LEGACY_PROFILE = JSON.stringify({ Settings: { ProfileName: "LEGACY", Currency: "PLN", Language: "en" }, Expenses: [{ Id: "p1", Date: "2026-11-01T00:00:00", Amount: 77, Category: "Food", Description: "SYNTH-PRECIOUS", Essential: false }] });
test("TC-BRW-049 DATA-002 a damaged profile list is rebuilt from the stored profiles without deleting anything, and the user is told", async ({ browser, server }) => {
  const a = await startFresh(browser, server, { seed: { "mc-index": "{not json", "mc-p:p1": LEGACY_PROFILE } }), { page } = a;
  expect(await expensesNow(page)).toContain("SYNTH-PRECIOUS");
  // the app saves the profile at its first start (monthly history, rates, terms date), so the record is not compared byte for byte with the seed: the
  // migration's own read-back check (meta "schema": complete, 1 record verified) covers the byte-identical copy, and every seeded value must still be there
  const schema = await page.evaluate(async () => (await (await import("/app/js/db.js")).getOne("meta", "schema")).value);
  expect(schema.migration).toMatchObject({ state: "complete", verified: 1 });
  expect(JSON.parse(await stored(page, "mc-p:p1")), "nothing of the stored profile may be deleted").toMatchObject(JSON.parse(LEGACY_PROFILE));
  expect(await page.evaluate(() => [localStorage.getItem("mc-index"), localStorage.getItem("mc-p:p1")]), "the legacy records are not changed or deleted").toEqual(["{not json", LEGACY_PROFILE]);
  expect(await currentId(page), "the active profile must be set").toBeTruthy();
  const copies = await recoveryRecords(page);
  expect(copies.some(c => c.reason === "damaged-index" && c.text === "{not json"), "the damaged index text is kept as a recovery copy").toBe(true);
  await a.context.close();
});
