// MC-RELEASE-01 (brief 53): one representative synthetic profile, in the four interfaces, at a fixed date (4 December 2026).
// EVERY EXPECTED NUMBER IS WORKED OUT BY HAND in the comments below, from the entries; none is read from the application. So the test shows both that the
// interfaces agree with each other and that the figures are right. No licence is used: the Pro modules are switched on with an in-memory synthetic entitlement
// (nothing is stored, the licence check is not part of these tests; TC-BRW-018 stays blocked).
import { test, expect, openApp, clearDialogs, mainText, setStoredText, stored, profileKey, BAD_TEXT } from "./support.mjs";
import { unzip } from "../helpers/unzip.mjs"; import { readFileSync } from "node:fs";

const MODES = ["classic", "modern", "workspace", "simple"];
const go = async (page, r) => { await page.evaluate(async r => (await import("/app/js/app.js")).App.go(r), r); await page.waitForTimeout(250); };
const squeeze = t => t.replace(/[\u00a0\u202f\u2009]/g, " ");
const rebuild = page => page.evaluate(async () => (await import("/app/js/app.js")).App.rebuild());
/** Entries. Rent 2 000 on the 1st of every month, also a regular payment (must not count twice). Everyday costs per month, without the rent:
 *  September 410 + 300 + 100 = 810 · October 430 + 650 = 1 080 · November 420 + 140 = 560 → 2 450 in three complete months = 816.67 a month.
 *  December (4 days) has 2 090 and does not enter any average. A gym that starts on 10 January, a loan of 800 on the 16th, a deposit that ends on 9 December, 1 000 EUR at 4.00. */
const PROFILE = async page => { await page.evaluate(async () => {
  const c = await import("/app/js/core.js"), d = c.State.data, day = (m, n, y = 2026) => `${y}-${String(m).padStart(2, "0")}-${String(n).padStart(2, "0")}T00:00:00`;
  const E = (m, n, Amount, Category, Description, Essential = true) => d.Expenses.push({ Id: `e${m}-${n}`, Date: day(m, n), Amount, Category, Description, Essential });
  for (const m of [9, 10, 11, 12]) E(m, 1, 2000, "Housing / rent", "SYNTH rent");
  E(9, 9, 410, "Food & groceries", "SYNTH market"); E(9, 17, 300, "Car & fuel", "SYNTH fuel"); E(9, 24, 100, "Hobbies & leisure", "SYNTH cinema", false);
  E(10, 12, 430, "Food & groceries", "SYNTH market"); E(10, 20, 650, "Health", "SYNTH dentist");
  E(11, 8, 420, "Food & groceries", "SYNTH market"); E(11, 26, 140, "Hobbies & leisure", "SYNTH cinema", false); E(12, 3, 90, "Food & groceries", "SYNTH market");
  d.Incomes.push({ Id: "i1", Name: "SYNTH salary", Type: "Salary", Amount: 8000, Currency: "PLN", Frequency: "Monthly", Date: day(1, 10), Active: true });
  d.Recurring.push({ Id: "r1", Name: "SYNTH rent", Kind: "expense", Category: "Housing / rent", Amount: 2000, Frequency: "Monthly", Date: day(9, 1), EndDate: null, Active: true },
    { Id: "r2", Name: "SYNTH gym", Kind: "expense", Category: "Hobbies & leisure", Amount: 150, Frequency: "Monthly", Date: day(1, 10, 2027), StartDate: day(1, 10, 2027), EndDate: null, Active: true });
  d.Loans.push({ Id: "l1", Name: "SYNTH car loan", Kind: "car", Original: 32000, Remaining: 20000, MonthlyPayment: 800, RatePercent: 7, NextPayment: day(12, 16), EndDate: day(2, 16, 2029) });
  d.Holdings.push({ Id: "h1", Name: "SYNTH savings", Place: "SYNTH bank", Amount: 10000, Currency: "PLN", RatePercent: 4, Safe: true },
    { Id: "h2", Name: "SYNTH deposit", Place: "SYNTH bank", Amount: 5000, Currency: "PLN", RatePercent: 5, Safe: true, MaturityDate: day(12, 9) }, { Id: "h3", Name: "SYNTH euro", Place: "SYNTH bank", Amount: 1000, Currency: "EUR", RatePercent: 0, Safe: false });
  d.Budgets.push({ Category: "Food & groceries", MonthlyLimit: 500 });
  Object.assign(d.Settings, { ProfileName: "SYNTH profile", MonthlyEssentials: 3000, EmergencyMonths: 3, BufferPercent: 0, YearlyCosts: 0, Modules: ["loans", "budget", "calendar"] });
  if (!(await c.save())) throw new Error("not saved");
  c.license.current = { name: "SYNTH TEST", pro: true };
}); await rebuild(page); await page.waitForTimeout(300); await clearDialogs(page); };
async function open(browser, server, mode, opts = {}) {
  const a = await openApp(browser, server, { seed: { "mc-terms": "2026-11-01", "mc-ui-mode": mode }, goto: false, ...opts });
  await a.page.emulateMedia({ reducedMotion: "reduce" });   // the tiles count up otherwise
  await a.page.clock.setFixedTime(new Date(2026, 11, 4, 12)); await a.page.goto(server.url + "/app/");
  await a.page.waitForSelector("#tabs [data-tab]"); await clearDialogs(a.page); await PROFILE(a.page); return a;
}
const num = t => { const m = squeeze(String(t)).match(/[-−]?\d[\d ]*(,\d+)?/); return m ? +m[0].replace(/ /g, "").replace("−", "-").replace(",", ".") : NaN; };
/** The four main figures of the Overview, as shown. Classic and Modern show whole złoty, the others two decimals. */
async function headline(page, m) {
  await go(page, "overview"); await page.waitForTimeout(1200);
  if (m === "classic" || m === "modern") { const k = await page.evaluate(() => [...document.querySelectorAll(".ov-kpis.ovkp .kpi b")].map(x => x.textContent)); return k.slice(0, 4); }
  return (await page.locator(".ux-kpis").first().locator(".ux-kpi").allInnerTexts()).map(x => x.split("\n").filter(Boolean)[1]).slice(0, m === "simple" ? 3 : 4);
}
const REPORT = async (page, period) => { await page.evaluate(async p => { const r = await import("/app/js/reports.js"); r.setReportOptions({ skip: [], ...p }); }, typeof period === "string" ? { period } : period); await go(page, "reports"); await page.waitForTimeout(250); return squeeze(await mainText(page)); };

for (const [i, m] of MODES.entries()) test(`TC-BRW-240${"abcd"[i]} FR-01 FR-02 FR-04 FR-09 FR-20 the synthetic profile in ${m}: Overview, Expenses, Budget, Emergency Fund, Calendar, savings, net worth and report show the figures worked out by hand`, async ({ browser, server }) => {
  test.setTimeout(180000);
  const a = await open(browser, server, m), { page } = a, has = async (r, ...list) => { await go(page, r); await page.waitForTimeout(900); const t = squeeze(await mainText(page)); for (const x of list) expect(t, `${m}/${r}`).toContain(x); expect(t.match(BAD_TEXT), `${m}/${r}`).toBeNull(); return t; };
  // Average spending: (2 810 + 3 080 + 2 560) / 3 = 2 816.67, plus the loan instalment of 800 = 3 616.67. Left over: 8 000 − 3 616.67 = 4 383.33 = 55 %.
  const h = (await headline(page, m)).map(num), want = [8000, 3616.67, 4383.33, 55];
  h.forEach((v, j) => expect(Math.abs(v - want[j]), `${m} overview figure ${j}: ${v}`).toBeLessThan(m === "classic" || m === "modern" ? 0.51 : 0.006));
  // Budget: 90 of 500 in December, and no projection on the 4th
  await has("budget", "90,00 zł", "500,00 zł");
  // Emergency fund: 10 000 + 5 000 marked as safe (the euros are not), target 3 × 3 000
  await has("emergency", "15 000,00 zł", "9 000,00 zł");
  // Savings 10 000 + 5 000 + 1 000 × 4.00 = 19 000; net worth 19 000 − 20 000 = −1 000
  await has("portfolio", "19 000,00 zł", "SYNTH deposit"); await has("networth", "-1 000,00 zł");
  // Calendar, 3 months from 4 December to 28 February: salary 3 × 8 000; loan 3 × 800 + rent (January, February) 2 × 2 000 + gym (from 10 January) 2 × 150 = 6 700;
  // usual spending 816.67 × (28/31 of December + 2 months) = 2 370.97; net 24 000 − 6 700 − 2 370.97 = 14 929.03
  await has("calendar", "24 000,00 zł", "6 700,00 zł", "2 370,97 zł", "+14 929,03 zł", "816,67 zł"); await expect(page.locator('[data-forecast="full"]').first()).toBeVisible();
  // Report of the last 3 months (1 October – 4 December): recorded 3 × 2 000 + 430 + 650 + 420 + 140 + 90 = 7 730; instalments of 16 October and 16 November 1 600;
  // salary of 10 October and 10 November 16 000 (that of 10 December is still to come)
  const rep = await REPORT(page, "last3"), t3 = rep.includes("01.10.2026 – 04.12.2026") ? rep : "";
  expect(t3, "the period is the one that was chosen").not.toBe(""); for (const x of ["7 730,00 zł", "1 600,00 zł", "9 330,00 zł", "16 000,00 zł", "6 670,00 zł"]) expect(rep, m).toContain(x);
  // November alone: 2 000 + 420 + 140 = 2 560 recorded, 800 planned → 3 360; 8 000 − 3 360 = 4 640
  const nov = await REPORT(page, "lastMonth"); for (const x of ["01.11.2026 – 30.11.2026", "2 560,00 zł", "3 360,00 zł", "4 640,00 zł"]) expect(nov, m).toContain(x);
  // A period before the first entry is empty, not zero
  const old = await REPORT(page, { period: "custom", from: "2020-01-01", to: "2020-03-31" }); await expect(page.locator('[data-report-state="empty-period"]')).toBeVisible(); expect(old).not.toMatch(/Strong|Excellent|Healthy/);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-241 FR-17 FR-20 Expenses: no month-end projection on 4 December; the essential costs per category add up", async ({ browser, server }) => {
  const a = await open(browser, server, "classic"), { page } = a; await go(page, "expenses"); await page.waitForTimeout(600);
  await expect(page.locator("[data-ex-projection]")).toHaveAttribute("data-ex-projection", "none"); await expect(page.locator("[data-ex-projection]")).toHaveText("–");   // was 2 090 / 4 × 31 = 16 197.50 zł
  // Essential: rent 2 000, loan 800, food (410 + 430 + 420) / 3 = 420, dentist 650 / 3 = 216.67, fuel 300 / 3 = 100 → 3 536.67
  await go(page, "emergency"); await page.waitForTimeout(600); const t = squeeze(await mainText(page)); for (const x of ["3 536,67 zł", "2 000,00 zł", "800,00 zł", "420,00 zł", "216,67 zł", "100,00 zł"]) expect(t).toContain(x);
  // On 20 December, with food on 4 days (90 + 110 + 120 + 80 = 400), the projection counts the rent once: 2 000 + 400 + 400 / 20 × 11 = 2 620
  await page.clock.setFixedTime(new Date(2026, 11, 20, 12));
  await page.evaluate(async () => { const c = await import("/app/js/core.js"); for (const [n, x] of [[8, 110], [13, 120], [19, 80]]) c.State.data.Expenses.push({ Id: "d" + n, Date: `2026-12-${String(n).padStart(2, "0")}T00:00:00`, Amount: x, Category: "Food & groceries", Description: "SYNTH market", Essential: true }); await c.save(); });
  await go(page, "expenses"); await page.waitForTimeout(600); expect(squeeze(await page.locator('[data-ex-projection="yes"]').innerText())).toBe("2 620,00 zł");
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-242 FR-03 an unreadable stored amount: spending is unknown in every interface, reports that contain it say so, reports that do not stay exact, the text is kept", async ({ browser, server }) => {
  test.setTimeout(240000);
  const a = await open(browser, server, "classic"), { page } = a;
  await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.find(e => e.Id === "e10-20").Amount = "65O,00"; if (!(await c.save())) throw new Error("not saved"); });   // the letter O
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page);
  await page.evaluate(async () => { const c = await import("/app/js/core.js"); c.license.current = { name: "SYNTH TEST", pro: true }; });
  for (const m of MODES) {
    await page.evaluate(m => localStorage.setItem("mc-ui-mode", m), m); await rebuild(page); await page.waitForTimeout(300); await clearDialogs(page);
    const h = await headline(page, m); expect(num(h[0]), m).toBe(8000); for (const v of h.slice(1, 3)) expect(v, `${m}: spending and the rest are unknown`).toMatch(/^[–—]/);
    for (const r of ["expenses", "budget", "emergency", "calendar", "networth"]) { await go(page, r); await page.waitForTimeout(250); expect((await mainText(page)).match(BAD_TEXT), `${m}/${r}`).toBeNull(); }
    await go(page, "calendar"); await expect(page.locator('[data-forecast="scheduled-only"]').first(), "no forecast with an unknown average").toBeVisible();
    await REPORT(page, "last3"); await expect(page.locator('[data-report-state="incomplete"]')).toContainText("SYNTH dentist");
    const nov = await REPORT(page, "lastMonth"); await expect(page.locator("[data-report-state]")).toHaveCount(0); for (const x of ["2 560,00 zł", "3 360,00 zł", "4 640,00 zł"]) expect(nov, m).toContain(x);
  }
  const kept = JSON.parse(await stored(page, await profileKey(page))).Expenses.find(e => e.Id === "e10-20");   // saved several times by now: the amount has no number, the original text is kept next to it
  expect(kept.Amount, "never turned into a number").toBeNull(); expect(JSON.stringify(kept)).toContain("65O,00");
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-243 FR-07 the Excel and Word files of the report hold the same figures as the screen and are made without the internet", async ({ browser, server }) => {
  const a = await open(browser, server, "modern", { sw: "allow" }), { page } = a; await page.waitForFunction(() => navigator.serviceWorker.controller, null, { timeout: 20000 }); await REPORT(page, "last3"); await page.waitForTimeout(400);
  await a.context.setOffline(true); const req = []; page.on("request", r => { if (!/^(blob|data):/.test(r.url())) req.push(r.url()); });
  for (const f of ["xlsx", "doc"]) {
    const [dl] = await Promise.all([page.waitForEvent("download"), page.locator(`.rp-fmt [data-f="${f}"]`).click()]), files = unzip(readFileSync(await dl.path()));
    const all = squeeze(Object.entries(files).filter(([n]) => /\.xml$/.test(n)).map(([, b]) => b.toString()).join("\n"));
    for (const x of f === "xlsx" ? [">9330<", ">16000<", ">6670<", ">1600<"] : ["9 330,00 zł", "16 000,00 zł", "6 670,00 zł"]) expect(all, f + " " + x).toContain(x);
  }
  expect(req.filter(u => !u.startsWith(server.url)), "nothing is fetched from outside").toEqual([]); expect(a.errors.filter(e => !/ERR_INTERNET_DISCONNECTED|Failed to load/.test(e))).toEqual([]); await a.context.close();
});

test("TC-BRW-244 FR-08 FR-09 the new dates survive a manual backup, a password-protected backup, loading them as another profile, and a restart; a backup without them still opens", async ({ browser, server }) => {
  const a = await open(browser, server, "classic"), { page } = a;
  const r = await page.evaluate(async () => {
    const c = await import("/app/js/core.js"), k = await import("/app/js/crypt.js"), d = c.State.data; d.Holdings[1].MaturityRemind = 3; await c.save();
    const pick = x => ({ start: x.Recurring.find(r => r.Id === "r2").StartDate, end: x.Holdings.find(h => h.Id === "h2").MaturityDate, remind: x.Holdings.find(h => h.Id === "h2").MaturityRemind });
    const plain = await k.backupFileText(d), fromPlain = (await k.readBackupText(plain, async () => null)).data;
    await k.setFilePassword("synthetic-release-pass"); const locked = await k.backupFileText(d, undefined, { kind: "manual" }), fromLocked = (await k.readBackupText(locked, async () => "synthetic-release-pass")).data;
    const old = JSON.parse(JSON.stringify(d)); delete old.Recurring.find(r => r.Id === "r2").StartDate; for (const h of old.Holdings) { delete h.MaturityDate; delete h.MaturityRemind; } const n = c.normalise(old);
    return { a: pick(c.normalise(fromPlain)), b: pick(c.normalise(fromLocked)), leak: /SYNTH|2027-01-10/.test(locked), old: { n: n.Recurring.length, start: n.Recurring[1].StartDate ?? null, end: n.Holdings[1].MaturityDate ?? null, amount: n.Holdings[1].Amount } };
  });
  const want = { start: "2027-01-10T00:00:00", end: "2026-12-09T00:00:00", remind: 3 }; expect(r.a).toEqual(want); expect(r.b).toEqual(want); expect(r.leak, "nothing readable in the protected file").toBe(false);
  expect(r.old).toEqual({ n: 2, start: null, end: null, amount: 5000 });
  await page.reload(); await page.waitForSelector("#tabs [data-tab]");
  const d = JSON.parse(await stored(page, await profileKey(page))); expect([d.Recurring[1].StartDate, d.Holdings[1].MaturityDate, d.Holdings[1].MaturityRemind]).toEqual([want.start, want.end, 3]);
  expect(a.errors).toEqual([]); await a.context.close();
});
