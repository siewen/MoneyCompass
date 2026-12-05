// MC-TECH-01 Rev2 in a real Chromium page (synthetic data, disposable contexts, no licence used or bypassed).
//  R01 (L-12): stored amounts that cannot be read are unknown on every page (no "NaN", no complete-looking totals, no assessment or score), the user is
//              told on every page, and the correction (also to a genuine 0) works through the dialog and is kept only once saved; forms do not turn "?"
//              into 0.
//  R02: a Free profile sets a file password and makes, restores and automatically writes password-protected backups (see TC-BRW-160…).
import { test, expect, startFresh, goTab, tabIds, stored, profileKey, mainText, BAD_TEXT, clearDialogs } from "./support.mjs";
import { readFileSync } from "node:fs";

const SEED = page => page.evaluate(async () => {
  const core = await import("/app/js/core.js"), d = core.State.data;
  const day = (k, n) => { const m = core.addMonths(core.monthStart(core.today()), -k); return core.isoDate(new Date(m.getFullYear(), m.getMonth(), n)); };
  const exp = (Id, Amount, n) => ({ Id, Date: day(1, n), Amount, Category: "Food", Description: "SYNTH " + Id, Essential: true });
  d.Expenses.push(exp("e1", 600, 2), exp("e2", 400, 28), exp("ex", "12,5x", 20));
  d.Received.push({ Id: "s1", Date: day(1, 1), Amount: 5000, Kind: "salary", Description: "SYNTH salary" });
  d.Incomes.push({ Id: "i1", Name: "SYNTH job", Amount: "abc", Frequency: "Monthly", Date: "2026-01-10T00:00:00", Active: true, Currency: "PLN" });
  d.Holdings.push({ Id: "h1", Name: "SYNTH account", Amount: "n/a", Safe: true, Currency: "PLN" }, { Id: "h2", Name: "SYNTH cash", Amount: 300, Safe: true, Currency: "PLN" });
  d.Settings.MonthlyEssentials = "?!";
  if (!(await core.save())) throw new Error("SEED: not saved");
});
async function reopen(page) {
  await page.reload(); await page.waitForSelector("#tabs");
  const go = page.getByRole("button", { name: /Continue with my data/ }); await go.waitFor({ timeout: 8000 }).catch(() => {});
  if (await go.count()) await go.click();
  await clearDialogs(page);
}
async function seeded(browser, server) {
  const a = await startFresh(browser, server); await SEED(a.page); await reopen(a.page);
  return a;
}
const parsed = async page => JSON.parse(await stored(page, await profileKey(page)));

test("TC-BRW-150 R01/L-12 unknown amounts: every page shows '–' instead of NaN or complete-looking totals, the Overview gives no assessment or score, every page offers the correction", async ({ browser, server }) => {
  const a = await seeded(browser, server), { page } = a;
  const seen = {};
  for (const tab of await tabIds(page)) {
    await goTab(page, tab);
    const text = await mainText(page);
    seen[tab] = { bad: (text.match(BAD_TEXT) || [])[0] || "", bar: await page.locator("#amounts-bar").isVisible() };
  }
  for (const [tab, s] of Object.entries(seen)) { expect(s.bad, tab).toBe(""); expect(s.bar, tab).toBe(true); }
  await goTab(page, "overview");
  await expect(page.locator("#amounts-bar")).toContainText("4 stored amount(s) of this profile could not be read");
  await expect(page.locator(".oa-badge")).toContainText("Incomplete data");
  await expect(page.locator(".oa-score")).toContainText("Not available");
  const kpis = await page.locator(".ov-kpis.ovkp .kpi").allInnerTexts();
  expect(kpis.find(k => /Income per Month/i.test(k))).toMatch(/[0-9]/);   // independent: from the readable received salary, not the unknown income source
  expect(kpis.find(k => /Spending per Month/i.test(k))).toContain("–");
  expect(kpis.find(k => /Remaining Money|Monthly Deficit/i.test(k))).toContain("–");
  expect(kpis.find(k => /Savings Rate/i.test(k))).toContain("–");
  const s = await parsed(page);
  // viewing the pages saved nothing: the stored originals are untouched (a later save writes null next to the original, TC-STO-118) – never 0
  expect(s.Expenses.find(e => e.Id === "ex").Amount).toBe("12,5x"); expect(s.Settings.MonthlyEssentials).toBe("?!");
  expect(Object.values(s.Settings.SavingsHistory || {}).every(v => v === 0)).toBe(true);   // only the empty profile of before the seed; no partial total (300) from unknown amounts
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-151 R01/L-12 the correction dialog: a genuine 0 and other amounts, kept only once saved, still corrected after a reload", async ({ browser, server }) => {
  const a = await seeded(browser, server), { page } = a;
  await page.click("[data-fix-amounts]");
  const pop = page.locator(".popup-back.open").last();
  await expect(pop.locator('[name^="fix"]')).toHaveCount(4);
  const labels = await pop.locator("label.field span").allInnerTexts();
  expect(labels.join("\n")).toContain("stored: 12,5x"); expect(labels.join("\n")).toContain("stored: abc");
  // O-16: the dialog focuses its first field 60 ms after opening (ui.js); fill only after that, or a late focus takes a later field's text (as TC-BRW-161)
  await expect(pop.locator('[name="fix0"]')).toBeFocused();
  // fields are listed Incomes, Expenses, Holdings, Settings
  await pop.locator('[name="fix0"]').fill("5000"); await pop.locator('[name="fix1"]').fill("0");
  await pop.locator('[name="fix2"]').fill("1200"); await pop.locator('[name="fix3"]').fill("2500");
  await pop.locator('[data-fx="save"]').click();
  // poll the stored profile instead of a fixed wait (the save is asynchronous; a loaded machine is slower)
  await expect.poll(async () => JSON.stringify(await parsed(page)).includes('"Unreadable"'), { timeout: 20000 }).toBe(false);
  await expect(page.locator("#amounts-bar")).toBeHidden({ timeout: 20000 });
  const s = await parsed(page);
  expect(JSON.stringify(s)).not.toContain('"Unreadable"');
  expect(s.Expenses.find(e => e.Id === "ex").Amount).toBe(0);
  expect(s.Incomes[0].Amount).toBe(5000); expect(s.Holdings.find(h => h.Id === "h1").Amount).toBe(1200); expect(s.Settings.MonthlyEssentials).toBe(2500);
  await reopen(page);
  await expect(page.locator("#amounts-bar")).toBeHidden();
  await expect(page.locator(".oa-badge")).not.toContainText("Incomplete data");
  const kpi = (await page.locator(".ov-kpis.ovkp .kpi").allInnerTexts()).find(k => /Remaining Money/i.test(k));
  expect(kpi).toMatch(/\d/);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-152 R01/L-12 forms: an unknown amount shows '?', cannot be saved as it is, and another field's change does not turn it into 0", async ({ browser, server }) => {
  const a = await seeded(browser, server), { page } = a;
  await goTab(page, "expenses");
  await page.click('[data-action="ex-hist"]'); await page.waitForTimeout(500);
  await page.locator('.popup-back.open [data-edit="ex"]').click();
  const pop = page.locator(".popup-back.open").last();
  await expect(pop.locator('[name="amount"]')).toHaveValue("?");
  await pop.locator('[name="description"]').fill("SYNTH changed");
  await pop.locator("[data-save]").click(); await page.waitForTimeout(500);
  let s = await parsed(page);
  const ex = s.Expenses.find(e => e.Id === "ex");   // nothing was saved: still exactly the stored original (or, after another save, null next to it)
  expect(ex.Description).toBe("SYNTH ex"); expect(ex.Amount === "12,5x" || (ex.Amount === null && ex.Unreadable?.Amount === "12,5x")).toBe(true);
  await pop.locator('[name="amount"]').fill("0,5"); await pop.locator("[data-save]").click();
  await expect.poll(async () => (await parsed(page)).Expenses.find(e => e.Id === "ex").Amount, { timeout: 20000 }).toBe(0.5);
  s = await parsed(page);
  expect(s.Expenses.find(e => e.Id === "ex")).toMatchObject({ Amount: 0.5, Description: "SYNTH changed" });
  expect(s.Expenses.find(e => e.Id === "ex").Unreadable).toBeUndefined();
  // Emergency fund: changing the number of months must not save the unknown essential costs as 0
  await page.keyboard.press("Escape"); await page.keyboard.press("Escape"); await page.waitForTimeout(400);
  await goTab(page, "emergency");
  await page.locator('[data-action="em-manage"]').first().click();
  const em = page.locator(".popup-back.open").last();
  await expect(em.locator('#em [name="monthly"]')).toHaveValue("?");
  await em.locator('#em [name="months"]').selectOption("6");
  await expect.poll(async () => (await parsed(page)).Settings.EmergencyMonths, { timeout: 20000 }).toBe(6);
  s = await parsed(page);
  expect(s.Settings).toMatchObject({ EmergencyMonths: 6, MonthlyEssentials: null, Unreadable: { MonthlyEssentials: "?!" } });
  expect(a.errors).toEqual([]); await a.context.close();
});

// ---------------------------------------------------------------- R02: password protection is free (no licence is loaded in these contexts)
const proBox = page => page.locator(".popup-back.open").filter({ has: page.locator("h2", { hasText: /^MoneyCompass Pro$/ }) });
const settings = async page => { if (await page.locator('[data-action="make-backup"]').count()) return; await page.evaluate(async () => (await import("/app/js/dialogs.js")).openOptions()); await page.waitForSelector('[data-action="make-backup"]');
  await page.evaluate(() => { const d = document.querySelector("#st-adv"); if (d) d.open = true; }); };
const PW = "synthetic-free-pw-r02-ui";
async function freeWithPassword(browser, server) {
  const a = await startFresh(browser, server), { page } = a;
  expect(await page.evaluate(async () => { const c = await import("/app/js/core.js"); return { pro: c.license.isPro, lic: c.license.current }; })).toEqual({ pro: false, lic: null });
  await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "r1", Date: "2026-11-01T00:00:00", Amount: 31, Category: "Food", Description: "SYNTH-R02-SECRET", Essential: true }); await c.save(); });
  await settings(page);
  const btn = page.locator('[data-action="file-pw"]');
  await expect(btn).toHaveText(/Protect with a password…/); expect(await btn.innerText()).not.toContain("🔒");
  await btn.click();
  const box = page.locator(".popup-back.open").filter({ has: page.locator('[name="pw2"]') }).last(); await expect(box).toBeVisible();
  expect(await proBox(page).count(), "no Pro prompt for the file password").toBe(0);
  await expect(box.locator('[name="pw"]')).toBeFocused();   // the box focuses its first field after 50 ms: fill only after that, or a late focus takes the second fill
  await box.locator('[name="pw"]').fill(PW); await box.locator('[name="pw2"]').fill(PW); await box.locator("[data-ok]").click();
  await expect(box).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => (await import("/app/js/crypt.js")).fileProtected()), { timeout: 10000 }).toBe(true);   // the key derivation (600 000 rounds) runs after the box closes
  await expect(page.locator("#toast")).toContainText("Profile files are now protected.");
  return a;
}

test("TC-BRW-160 R02 a Free user (no licence) sets the file password in Settings, saves a backup that is genuinely encrypted, and restores it in another browser with the password", async ({ browser, server }) => {
  const a = await freeWithPassword(browser, server), { page } = a;
  await settings(page);
  // after the password is set, Settings closes and opens again: the closing window is still in the page for 180 ms, so the button of the open window is clicked
  const dl = page.waitForEvent("download", { timeout: 8000 }); await page.locator('.popup-back.open [data-action="make-backup"]').click();
  const text = readFileSync(await (await dl).path(), "utf8"), x = JSON.parse(text);
  expect(x.MoneyCompassBackup).toMatchObject({ format: 2, protection: "password" }); expect(x.Kdf).toBe("PBKDF2-SHA256"); expect(x.Rounds).toBe(600000);
  expect(text).not.toContain("SYNTH-R02-SECRET");
  expect(await proBox(page).count()).toBe(0);
  expect(a.errors).toEqual([]); await a.context.close();
  // another disposable browser, also Free: restore with the password through the real file chooser
  const b = await startFresh(browser, server), p2 = b.page;
  await settings(p2);
  const chooser = p2.waitForEvent("filechooser", { timeout: 8000 }); await p2.locator('[data-action="restore-backup"]').click();
  (await chooser).setFiles({ name: "free-protected.mcbak", mimeType: "application/octet-stream", buffer: Buffer.from(text) });
  const ask = p2.locator(".popup-back.open").filter({ has: p2.locator('[name="pw"]') }).last(); await expect(ask).toBeVisible();
  await expect(ask.locator('[name="pw"]')).toBeFocused(); await ask.locator('[name="pw"]').fill("wrong-password-r02"); await ask.locator("[data-ok]").click();
  const again = p2.locator(".popup-back.open").filter({ has: p2.locator('[name="pw"]') }).last(); await expect(again).toBeVisible();   // wrong password: asked again, nothing restored
  await expect(again.locator('[name="pw"]')).toBeFocused(); await again.locator('[name="pw"]').fill(PW); await again.locator("[data-ok]").click();
  const conf = p2.locator(".popup-back.open").filter({ hasText: /Load this profile/ }); await expect(conf).toBeVisible();
  await conf.getByRole("button", { name: "Replace this profile" }).click();
  await expect.poll(() => p2.evaluate(async () => (await import("/app/js/core.js")).State.data.Expenses.map(e => e.Description))).toEqual(["SYNTH-R02-SECRET"]);
  expect(await proBox(p2).count()).toBe(0);
  await b.context.close();
});

const BK = page => page.evaluate(async () => {
  const t = window.__t = { core: await import("/app/js/core.js"), bk: await import("/app/js/backup.js"), crypt: await import("/app/js/crypt.js"), root: await navigator.storage.getDirectory() };
  t.dir = name => t.root.getDirectoryHandle(name, { create: true });
  t.gens = async dir => { const out = []; for await (const [n] of dir.entries()) if (n.startsWith("MoneyCompass-backup-")) out.push(n); return out.sort(); };
  t.text = async (dir, n) => (await (await dir.getFileHandle(n)).getFile()).text();
  t.add = async desc => { t.core.State.data.Expenses.push({ Id: desc, Date: "2026-11-01T00:00:00", Amount: 1, Category: "Food", Description: desc, Essential: true }); if (!(await t.core.save())) throw new Error("not saved"); };
  t.folder = async dir => { window.showDirectoryPicker = async () => dir; if (!(await t.bk.chooseBackupFolder())) throw new Error("folder backup not enabled"); };
  t.once = () => t.bk.resumeBackup();
  await t.bk.startBackup(() => {});
});

test("TC-BRW-161 R02 a Free user's automatic backup generations are password-protected; after a restart the backup pauses until the password is entered in Settings, then continues protected", async ({ browser, server }) => {
  const a = await freeWithPassword(browser, server), { page } = a;
  await BK(page);
  const r1 = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("free-bk"); await t.folder(dir); await t.add("G-2"); await t.once();
    const g = await t.gens(dir), ms = await Promise.all(g.map(async n => JSON.parse(await t.text(dir, n)).MoneyCompassBackup.protection));
    return { n: g.length, ms, plain: (await Promise.all(g.map(n => t.text(dir, n)))).some(x => x.includes("SYNTH-R02-SECRET")), info: t.bk.backupInfo() }; });
  expect(r1.n).toBe(2); expect(r1.ms).toEqual(["password", "password"]); expect(r1.plain).toBe(false); expect(r1.info).toMatchObject({ status: "on", protected: true, keep: 7 });
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 4); await BK(page);
  const r2 = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("free-bk"), n0 = (await t.gens(dir)).length; await t.add("G-3"); await t.once(); return { info: t.bk.backupInfo(), n0, n1: (await t.gens(dir)).length }; });
  expect(r2.info).toMatchObject({ status: "paused", why: "password" }); expect(r2.n1).toBe(r2.n0);   // nothing written without the password (no unprotected fallback)
  await settings(page);
  await page.locator('[data-action="file-pw-unlock"]').click();
  const ask = page.locator(".popup-back.open").filter({ has: page.locator('[name="pw"]') }).last(); await expect(ask).toBeVisible();
  expect(await proBox(page).count()).toBe(0);
  await expect(ask.locator('[name="pw"]')).toBeFocused(); await ask.locator('[name="pw"]').fill(PW); await ask.locator("[data-ok]").click();
  const r3 = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("free-bk"); const end = Date.now() + 15000; let g = await t.gens(dir);
    while (Date.now() < end && g.length < 3) { await t.once(); await new Promise(r => setTimeout(r, 300)); g = await t.gens(dir); }
    const last = JSON.parse(await t.text(dir, g.at(-1))); return { n: g.length, prot: last.MoneyCompassBackup.protection, status: t.bk.backupInfo().status,
      descs: (await t.crypt.decryptFile(last, "synthetic-free-pw-r02-ui"))?.Expenses?.map(e => e.Description) }; });
  expect(r3.n).toBe(3); expect(r3.prot).toBe("password"); expect(r3.status).toBe("on"); expect(r3.descs).toEqual(["SYNTH-R02-SECRET", "G-2", "G-3"]);
  expect(a.errors).toEqual([]); await a.context.close();
});

// ---------------------------------------------------------------- §14 retention: cases not already covered by TC-BRW-130…137
test("TC-BRW-162 §14 retention: limits 2 and 30 accepted, 1/31/'x' refused; per profile; an invalid stored value acts as 7 without being rewritten; an existing choice is kept", async ({ browser, server }) => {
  const a = await startFresh(browser, server), { page } = a;
  await BK(page);
  const r = await page.evaluate(async () => { const t = window.__t, dir = await t.dir("ret"), key = id => "mc-backup:" + id;
    const A = t.core.State.id; await t.add("A-0"); await t.folder(dir);
    const def = t.bk.backupInfo().keep;
    const limits = [t.bk.setKeep(2) && t.bk.backupInfo().keep, t.bk.setKeep(30) && t.bk.backupInfo().keep, t.bk.setKeep(1), t.bk.setKeep(31), t.bk.setKeep("x"), t.bk.backupInfo().keep];
    t.bk.setKeep(3);
    await t.core.createProfile("SYNTH-B"); const B = t.core.State.id; await t.add("B-0"); await t.folder(dir);
    const keepB = t.bk.backupInfo().keep;
    for (let i = 0; i < 5; i++) { await t.add("B-" + (i + 1)); await t.once(); }
    await t.core.switchTo(A); await t.bk.backupProfileChanged();
    for (let i = 0; i < 5; i++) { await t.add("A-" + (i + 1)); await t.once(); }
    const tagA = t.crypt.profileTag(A), tagB = t.crypt.profileTag(B), g = await t.gens(dir);
    const counts = { A: g.filter(n => n.includes("-" + tagA + "-")).length, B: g.filter(n => n.includes("-" + tagB + "-")).length, keepA: t.bk.backupInfo().keep };
    // an invalid stored value (from a damaged or hand-edited setting) acts as the default but is not rewritten behind the user's back
    const m = JSON.parse(localStorage.getItem(key(A))); localStorage.setItem(key(A), JSON.stringify({ ...m, keep: 99 }));
    const invalid = t.bk.backupInfo().keep; await t.add("A-6"); await t.once();
    const storedAfter = JSON.parse(localStorage.getItem(key(A))).keep, aCount = (await t.gens(dir)).filter(n => n.includes("-" + tagA + "-")).length;
    // an existing valid choice survives choosing the folder again
    t.bk.setKeep(12); await t.folder(dir); const kept = t.bk.backupInfo().keep;
    return { def, limits, keepB, counts, invalid, storedAfter, aCount, kept }; });
  expect(r.def).toBe(7);
  expect(r.limits).toEqual([2, 30, false, false, false, 30]);
  expect(r.keepB).toBe(7);                                   // a new profile starts at the default, not at profile A's 3
  expect(r.counts).toEqual({ A: 3, B: 6, keepA: 3 });        // A keeps 3; B (default 7) has its 6 and loses none to A's pruning
  expect(r.invalid).toBe(7); expect(r.storedAfter).toBe(99); expect(r.aCount).toBe(4);   // up to 7 kept under the default: 3 + 1 new, nothing pruned
  expect(r.kept).toBe(12);
  expect(a.errors).toEqual([]); await a.context.close();
});
