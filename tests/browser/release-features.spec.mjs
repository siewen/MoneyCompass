// MC-RELEASE-01 in a real Chromium page: search, reminders, calendar export, empty reports, page width, keyboard, backup password, forms, setup steps, names, menu and
// emergency fund wording, in the four interfaces. Synthetic data, disposable contexts. Pro pages use an in-memory synthetic entitlement (nothing is stored and the
// licence check is not what is tested here; TC-BRW-018 stays blocked).
import { test, expect, openApp, clearDialogs, mainText, stored, profileKey, pickCategory, plainBackup, BAD_TEXT } from "./support.mjs";
import { readFileSync } from "node:fs";

const MODES = ["classic", "modern", "workspace", "simple"];
const go = async (page, r) => { await page.evaluate(async r => (await import("/app/js/app.js")).App.go(r), r); await page.waitForTimeout(300); };
const rebuild = page => page.evaluate(async () => (await import("/app/js/app.js")).App.rebuild());
const top = page => page.locator(".popup-back.open").last();
const windows = page => page.locator(".popup-back.open").count();
const saved = async page => JSON.parse(await stored(page, await profileKey(page)));
/** A small profile dated relative to today: rent in four months, a salary, a deposit that ends in 5 days, a promotion that ends in 9 days, a monthly payment. */
const SEED = page => page.evaluate(async () => {
  const c = await import("/app/js/core.js"), d = c.State.data, t = c.today(), day = (k, n) => { const m = c.addMonths(c.monthStart(t), -k); return c.isoDate(new Date(m.getFullYear(), m.getMonth(), n)); };
  for (const k of [3, 2, 1, 0]) d.Expenses.push({ Id: "r" + k, Date: day(k, 1), Amount: 2400, Category: "Housing / rent", Description: "SYNTH flat " + k, Essential: true });
  for (const k of [3, 2, 1]) d.Expenses.push({ Id: "f" + k, Date: day(k, 12), Amount: 620, Category: "Food & groceries", Description: "SYNTH market", Essential: true });
  d.Incomes.push({ Id: "i1", Name: "SYNTH salary", Type: "Salary", Amount: 8000, Currency: "PLN", Frequency: "Monthly", Date: day(4, 10), Active: true });
  d.Recurring.push({ Id: "p1", Name: "SYNTH internet", Kind: "expense", Category: "Internet & phone", Amount: 79, Frequency: "Monthly", Date: c.isoDate(c.addDays(t, 3)), EndDate: null, Active: true });
  d.Holdings.push({ Id: "h1", Name: "SYNTH deposit", Place: "SYNTH bank", Amount: 10000, Currency: "PLN", RatePercent: 5, Safe: true, MaturityDate: c.isoDate(c.addDays(t, 5)) },
    { Id: "h2", Name: "SYNTH promo", Place: "SYNTH bank", Amount: 12000, Currency: "PLN", RatePercent: 4, Safe: true, PromoEnd: c.isoDate(c.addDays(t, 9)) });
  if (!(await c.save())) throw new Error("not saved");
});
async function open(browser, server, mode, { data = true, pro = null, storage = {}, ...opts } = {}) {
  const a = await openApp(browser, server, { seed: { "mc-terms": "2026-11-01", "mc-ui-mode": mode, ...storage }, ...opts }), { page } = a;
  await page.emulateMedia({ reducedMotion: "reduce" }); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page);
  if (data) await SEED(page);
  if (pro) await page.evaluate(async m => { const c = await import("/app/js/core.js"); c.license.current = { name: "SYNTH TEST", pro: true }; c.State.data.Settings.Modules = m; }, pro);
  if (data || pro) { await rebuild(page); await page.waitForTimeout(300); await clearDialogs(page); }
  return a;
}

test("TC-BRW-220 FR-05 the search of the top bar finds recorded entries in every interface, opens them, and says what it did not search when nothing matches", async ({ browser, server }) => {
  test.setTimeout(180000);
  for (const m of MODES) {
    const a = await open(browser, server, m), { page } = a;
    await page.fill("#tb-search", "synth flat"); await page.press("#tb-search", "Enter");
    const b = page.locator(".search-box"); await expect(b.locator("[data-search-row]"), m).toHaveCount(4); await expect(b.locator("[data-search-count]")).toHaveText("4 entries found");
    await b.locator("input").fill("620"); await expect(b.locator("[data-search-row]"), "by amount").toHaveCount(3);
    await b.locator("input").fill("zzz-nothing"); await expect(b.locator("[data-search-none]")).toContainText("7 recorded entries");   // 4 rents + 3 markets
    await b.locator("input").fill("SYNTH market"); await b.locator("[data-hit]").first().click();
    await expect(top(page), m).toContainText("Edit Expense"); await top(page).locator('[name="amount"]').fill("621"); await top(page).getByRole("button", { name: /Save Changes/ }).click(); await page.waitForTimeout(400);
    expect((await saved(page)).Expenses.filter(e => e.Amount === 621).length, "changed from the results").toBe(1); await expect(b.locator("[data-search-results]")).toContainText("621,00");
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-221 FR-06 FR-08 reminders do not wait for the guide or the news: bell and note at the start, 'Don't remind me again' holds for that date only, a changed date reminds again", async ({ browser, server }) => {
  test.setTimeout(180000);
  for (const m of ["classic", "simple"]) {
    const a = await open(browser, server, m, { storage: { "mc-seen-build": "100" } }), { page } = a;
    expect(await page.evaluate(async () => !!(await import("/app/js/core.js")).State.data.Settings.GuideHidden), "the guide is not finished").toBe(false);
    await page.evaluate(() => { localStorage.removeItem("mc-reminded"); localStorage.setItem("mc-seen-build", "100"); });   // news pending: build 315 was not read yet
    await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await expect(top(page)).toBeVisible();
    for (let n = 0; n < 8 && await windows(page); n++) { await page.keyboard.press("Escape"); await page.waitForTimeout(400); }
    await expect(page.locator("#toast"), m + ": a note as soon as the start windows are closed").toContainText("2 reminders");
    await expect(page.locator("#bell-n")).toHaveText("2"); await page.click(".tb-bell"); await expect(page.locator(".bell-menu .bn-row[data-n]:not(.bn-news)")).toHaveCount(2); await expect(page.locator(".bell-menu .bn-row[data-n]:not(.bn-news)").first()).toContainText("SYNTH deposit");
    await page.locator(".bell-menu .bn-row[data-n]:not(.bn-news)").first().click(); await expect(top(page)).toContainText("The term of SYNTH deposit ends in 5 days"); await top(page).locator('[data-r="done"]').click(); await page.waitForTimeout(400);
    expect((await saved(page)).Holdings[0].MaturityDone).toBe((await saved(page)).Holdings[0].MaturityDate); await expect(page.locator("#bell-n"), "the number counts what was not seen yet").toHaveText("0");
    const rows = async () => { await page.click(".tb-bell"); const t = await page.locator(".bell-menu .bn-row[data-n]:not(.bn-news)").allInnerTexts(); await page.keyboard.press("Escape"); await page.waitForTimeout(200); return t.join(" | "); };
    const left = await rows(); expect(left, "the other reminder stays in the bell").toContain("SYNTH promo"); expect(left).not.toContain("SYNTH deposit");
    await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Holdings[0].MaturityDate = c.isoDate(c.addDays(c.today(), 4)); await c.save(); (await import("/app/js/app.js")).App.rebuild(); });
    await expect(page.locator("#bell-n"), "another date reminds again").toHaveText("1"); expect(await rows()).toContain("The term of SYNTH deposit ends in 4 days");
    await go(page, "portfolio"); await expect(page.locator("[data-maturity]").first()).toContainText("Term ends"); expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-222 FR-10 calendar export in every interface: a private file by default, nothing is sent by opening it, Google only after a question that shows what is sent", async ({ browser, server }) => {
  test.setTimeout(240000);
  for (const m of MODES) {
    const a = await open(browser, server, m, { pro: ["calendar"] }), { page } = a; await go(page, "calendar"); const out = []; a.context.on("request", r => { if (!r.url().startsWith(server.url) && !/^(blob|data):/.test(r.url())) out.push(r.url()); });
    await page.locator('[data-action="cal-export"]').click(); const b = page.locator(".cx-box"); await expect(b, m).toBeVisible(); for (const n of ["details", "amounts"]) await expect(b.locator(`[name="${n}"]`)).not.toBeChecked();
    const file = async () => { const [d] = await Promise.all([page.waitForEvent("download"), b.locator('[data-cx="file"]').click()]); expect(d.suggestedFilename()).toMatch(/\.ics$/); return readFileSync(await d.path(), "utf8").replace(/\r\n[ \t]/g, ""); };
    const priv = await file(); expect(priv).toMatch(/^BEGIN:VCALENDAR\r\n/); expect((priv.match(/BEGIN:VEVENT/g) || []).length).toBeGreaterThanOrEqual(3); expect(priv.replace(/^(UID|DTSTAMP|SEQUENCE|LAST-MODIFIED|CREATED|DTSTART|DTEND).*$/gm, ""), m).not.toMatch(/SYNTH|internet|79|8000|8 000|10 000/i);   // ids and times are random digits: 79 can be in them
    await b.locator('[name="details"]').check(); await b.locator('[name="amounts"]').check(); const full = await file(); expect(full).toContain("SYNTH internet"); expect(full).toContain("79\\,00");   // a comma is written as , in a calendar file
    await b.locator('[data-cx="google"]').click(); await expect(b.locator(".cx-note")).toContainText("one single date"); expect(await windows(page), "no question for several dates").toBe(1); await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await page.evaluate(async () => { const c = await import("/app/js/core.js"); (await import("/app/js/calendar-export.js")).openCalendarExport({ key: (await import("/app/js/calendar.js")).schedule(c.State.data).find(s => s.name.includes("SYNTH internet")).key, date: c.addDays(c.today(), 3) }); });
    await expect(b).toBeVisible(); await b.locator('[data-cx="google"]').click(); const link = page.locator("[data-cx-open]"); await expect(link).toBeVisible();
    const href = await link.getAttribute("href"); expect(href).toMatch(/^https:\/\/calendar\.google\.com\/calendar\//); expect(decodeURIComponent(href), "private by default").not.toMatch(/SYNTH|79/); await expect(link).toHaveAttribute("rel", /noopener/);
    expect(out, m + ": nothing left the page before the click").toEqual([]); expect(a.errors).toEqual([]); await a.context.close();
  }
  const f = await open(browser, server, "modern"); await f.page.evaluate(async () => { (await import("/app/js/calendar-export.js")).openCalendarExport({}); }); await expect(top(f.page)).toContainText("MoneyCompass Pro"); await expect(f.page.locator(".cx-box"), "Free: no other way in").toHaveCount(0); await f.context.close();
});

test("TC-BRW-223 FR-11 the report of an empty profile and of an empty period says so, names profile and period, offers the next steps, and gives no rating; a month with entries does", async ({ browser, server }) => {
  test.setTimeout(240000);
  for (const m of MODES) {
    const a = await open(browser, server, m, { data: false, pro: [] }), { page } = a; await go(page, "reports"); const box = page.locator('[data-report-state="empty-profile"]'); await expect(box, m).toBeVisible();
    await expect(box).toContainText("Profile: "); await expect(box).toContainText("Period: "); await expect(box.locator("[data-rep-act]")).toHaveCount(4); expect(await mainText(page)).not.toMatch(/Strong|Excellent|Healthy|Good position/);
    await box.locator('[data-rep-act="expense"]').click(); await expect(top(page)).toContainText("Add Expense"); await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await go(page, "reports"); await box.locator('[data-rep-act="income"]').click(); await expect(top(page).locator("#income-form")).toBeVisible(); await page.keyboard.press("Escape"); await page.waitForTimeout(300);
    await SEED(page); await page.evaluate(async () => (await import("/app/js/reports.js")).setReportOptions({ period: "custom", skip: [], from: "2019-01-01", to: "2019-01-31" })); await go(page, "reports"); await expect(page.locator('[data-report-state="empty-period"]'), m).toBeVisible();
    expect(await mainText(page)).not.toMatch(/Strong|Excellent|Healthy/); await page.locator('[data-period="lastMonth"]').click(); await expect(page.locator("[data-report-state]"), "entries: a normal report").toHaveCount(0);
    expect((await mainText(page)).match(BAD_TEXT)).toBeNull(); expect(a.errors).toEqual([]); await a.context.close();
  }
});

for (const [i, m] of MODES.entries()) test(`TC-BRW-224${"abcd"[i]} FR-12 FR-21 ${m}: no page is wider than the window from 390 to 1920 px in English and Polish, and Settings is always reachable at the bottom of the menu`, async ({ browser, server }) => {
  test.setTimeout(300000);
  const a = await open(browser, server, m, { pro: ["loans", "budget", "calendar", "taxes", "investments"] }), { page } = a, bad = [];
  for (const lang of ["en", "pl"]) {
    await page.evaluate(async l => (await import("/app/js/dialogs.js")).setLanguage(l), lang); await page.waitForTimeout(400);
    const routes = await page.evaluate(async () => (await import("/app/js/app.js")).App.tabList().map(t => t.route));
    for (const [w, h] of [[390, 844], [768, 1024], [820, 1180], [1024, 768], [1366, 768], [1920, 1080]]) {
      await page.setViewportSize({ width: w, height: h }); await page.waitForTimeout(200);
      for (const r of routes) { await page.evaluate(async x => (await import("/app/js/app.js")).App.go(x), r); await page.waitForTimeout(90); const over = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth); if (over > 0) bad.push(`${lang} ${w} ${r} +${over}`); }
      if (w >= 700) { const ok = await page.evaluate(() => { const e = document.querySelector(".tab-settings"), b = e.getBoundingClientRect(), t = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return b.top >= 0 && b.bottom <= innerHeight && e.contains(t); }); if (!ok) bad.push(`${lang} ${w}x${h} Settings is not visible`);
        const last = page.locator('#tabs [data-tab]').last(); await last.scrollIntoViewIfNeeded(); if (!(await last.isVisible())) bad.push(`${lang} ${w}x${h} last menu entry`); }
    }
  }
  expect(bad).toEqual([]); expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-225 FR-13 windows and the keyboard: the focus starts inside, Tab and Shift+Tab stay inside, the page behind is inert, Escape closes the top one only and gives the focus back", async ({ browser, server }) => {
  test.setTimeout(240000);
  for (const m of MODES) {
    const a = await open(browser, server, m), { page } = a, inTop = () => page.evaluate(() => [...document.querySelectorAll(".popup-back.open")].at(-1)?.contains(document.activeElement) ?? null);
    const opener = page.locator(".tab-settings"); await opener.focus(); await page.keyboard.press("Enter"); await expect(top(page)).toBeVisible(); await page.waitForTimeout(250); expect(await inTop(), m).toBe(true);
    for (const k of ["Tab", "Shift+Tab"]) for (let n = 0; n < 30; n++) { await page.keyboard.press(k); if (!(await inTop())) throw new Error(`${m}: ${k} ${n + 1} left the window`); }
    expect(await page.evaluate(() => { const e = document.querySelector("#tabs [data-tab]"); e.focus(); return document.activeElement === e; }), "the page behind cannot take the focus").toBe(false);
    if (m !== "classic") await top(page).locator('[data-ux-cat="backup"]').click(); const b = top(page).locator('[data-action="make-backup"]'); await b.focus(); await page.keyboard.press("Enter"); await expect(page.locator(".bkc-box")).toBeVisible(); await page.waitForTimeout(250); expect(await windows(page)).toBe(2); expect(await inTop()).toBe(true);
    await expect(page.locator(".bkc-box")).toHaveAttribute("aria-modal", "true"); await page.keyboard.press("Escape"); await page.waitForTimeout(350); expect(await windows(page), "only the top window closes").toBe(1); expect(await page.evaluate(() => document.activeElement?.dataset.action)).toBe("make-backup");
    await page.keyboard.press("Escape"); await page.waitForTimeout(350); expect(await windows(page)).toBe(0); expect(await page.evaluate(() => document.activeElement?.className), m).toContain("tab-settings"); expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-226 FR-14 the first backup asks once about a password: cancelled nothing is written, 'without' is remembered, with a password the file is encrypted (also when saved at once) and no password is stored", async ({ browser, server }) => {
  const a = await open(browser, server, "classic"), { page } = a; const dls = []; page.on("download", d => dls.push(d.suggestedFilename()));
  await page.locator(".tab-settings").click(); const make = page.locator('[data-action="make-backup"]'); await make.click(); await expect(page.locator(".bkc-box")).toContainText("Protect your backup with a password?"); await page.locator(".bkc-box [data-close]").click(); await page.waitForTimeout(500);
  expect(dls).toEqual([]); const s0 = (await saved(page)).Settings; expect(s0.LastProfileSaved ?? null, "not marked as saved").toBeNull(); expect(s0.PlainBackupChosen ?? false).toBe(false);
  const [d1] = await Promise.all([page.waitForEvent("download"), make.click().then(() => plainBackup(page))]); expect(readFileSync(await d1.path(), "utf8")).toContain("SYNTH market"); expect((await saved(page)).Settings.PlainBackupChosen).toBe(true);
  await Promise.all([page.waitForEvent("download"), make.click()]); await expect(page.locator(".bkc-box"), "not asked again").toHaveCount(0);
  // the key derivation is made slow, so that the backup is always started before it has ended (found in the final gate: the file was then unprotected)
  await page.evaluate(() => { const s = crypto.subtle, real = s.deriveKey.bind(s); s.deriveKey = async (...x) => { await new Promise(r => setTimeout(r, 1500)); return real(...x); }; });
  await page.locator('[data-action="protect-backups"]').click(); await expect(top(page).locator('[name="pw"]')).toBeFocused();   // the box focuses its first field after 50 ms: a late focus would take part of the typing (as in TC-BRW-160; found on GitHub)
  await top(page).locator('[name="pw"]').fill("synthetic-pass-226"); await top(page).locator('[name="pw2"]').fill("synthetic-pass-226"); await page.keyboard.press("Enter");
  const [d3] = await Promise.all([page.waitForEvent("download"), make.click()]); expect(d3.suggestedFilename()).toContain("protected"); const t = readFileSync(await d3.path(), "utf8"); expect(t).not.toMatch(/SYNTH|Expenses/);
  const everything = await page.evaluate(async () => { const db = await import("/app/js/db.js"), all = { ...localStorage }; for (const s of ["profiles", "meta", "recovery"]) { const r = await db.getEntries(s).catch(() => null); if (r?.ok) all[s] = r.value; } return JSON.stringify(all); });
  expect(everything).not.toContain("synthetic-pass-226"); expect(t).not.toContain("synthetic-pass-226"); expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-227 FR-16 a new expense starts without a category: it is not stored, the field is marked and focused; after a choice it is stored", async ({ browser, server }) => {
  for (const m of ["classic", "modern"]) {
    const a = await open(browser, server, m, { data: false }), { page } = a; await go(page, "expenses"); await page.locator('[data-setup="expenses"] .ph-act').first().click(); const f = top(page), cat = f.locator('[name="category"]');
    await expect(f.locator('[name="amount"]')).toBeFocused({ timeout: 5000 }); await expect(cat).toHaveValue(""); await f.locator('[name="amount"]').fill("12,50"); await f.locator('[data-action="add-expense"]').click(); await expect(page.locator("#toast")).toContainText("choose a category");
    await expect(cat).toBeFocused(); await expect(cat).toHaveAttribute("aria-invalid", "true"); expect((await saved(page))?.Expenses?.length ?? 0, m).toBe(0);
    await pickCategory(f, "Hobbies & leisure"); await f.locator('[data-action="add-expense"]').click(); await page.waitForTimeout(500); expect((await saved(page)).Expenses.map(e => [e.Category, e.Amount])).toEqual([["Hobbies & leisure", 12.5]]); expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-228 FR-18 C-6 empty pages show their first steps in the page: no window opens by itself, the step opens the form at once, the panel can be hidden for that page", async ({ browser, server }) => {
  test.setTimeout(180000);
  for (const m of MODES) {
    const a = await open(browser, server, m, { data: false }), { page } = a;
    for (const r of ["income", "expenses", "emergency", "portfolio", "networth"]) { await go(page, r); await page.waitForTimeout(700); expect(await windows(page), `${m}/${r}: no window by itself`).toBe(0); await expect(page.locator(`[data-setup="${r}"] .ph-act`).first(), `${m}/${r}`).toBeVisible(); }
    await go(page, "income"); await page.locator('[data-setup="income"] .ph-act').first().click(); const f = top(page); await expect(f.locator("#income-form")).toBeVisible(); expect(await windows(page), "one window, not a chain").toBe(1); await expect(f.locator('[name="name"]')).toBeFocused();
    await f.locator('[name="name"]').fill("SYNTH job"); await f.locator('[name="amount"]').fill("4200"); await f.locator('[data-action="save-income"]').click(); await page.waitForTimeout(500); expect((await saved(page)).Incomes.map(i => [i.Name, i.Amount])).toEqual([["SYNTH job", 4200]]); await expect(page.locator('[data-setup="income"]'), "gone when there is something").toHaveCount(0);
    await go(page, "portfolio"); await page.locator('[data-setup="portfolio"] [data-ph-hide]').click(); await go(page, "income"); await go(page, "portfolio"); await expect(page.locator('[data-setup="portfolio"]')).toHaveCount(0);
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-229 FR-15 a profile without a name is 'My profile', never a demo user; a name that was entered is used", async ({ browser, server }) => {
  for (const [lang, name] of [["en", "My profile"], ["pl", "Mój profil"]]) {
    const a = await open(browser, server, "classic", { data: false, lang }), { page } = a; await expect(page.locator(".me-text")).toContainText(name); expect(await page.locator("body").innerText()).not.toMatch(/Demo User/i);
    await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Settings.ProfileName = "SYNTH Anna"; await c.save(); }); await rebuild(page); await expect(page.locator(".me-text")).toContainText("SYNTH Anna"); expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-230 O-11 savings without an emergency fund target: no interface says that there is no emergency fund, none shows progress or a rating, each offers to set a target", async ({ browser, server }) => {
  test.setTimeout(180000);
  for (const m of MODES) {
    const a = await open(browser, server, m), { page } = a; await page.evaluate(async () => { const c = await import("/app/js/core.js"); Object.assign(c.State.data.Settings, { MonthlyEssentials: 0, YearlyCosts: 0 }); await c.save(); }); await rebuild(page); await page.waitForTimeout(300); await clearDialogs(page);
    for (const r of ["overview", "emergency"]) { await go(page, r); await page.waitForTimeout(500); const t = await mainText(page); expect(t, `${m}/${r}`).not.toMatch(/no emergency fund yet|Emergency fund complete|fund health rating/i); expect(t).toMatch(/22.000,00/); }   // 10 000 + 12 000
    await expect(page.locator('#page [data-em-state="savings"]').first(), m).toBeVisible(); await page.locator('#page').getByRole("button", { name: /Set a target/ }).first().click(); await expect(top(page)).toBeVisible(); expect(a.errors).toEqual([]); await a.context.close();
  }
});
