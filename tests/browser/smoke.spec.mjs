// Browser smoke suite (Chromium, disposable context, loopback server, synthetic data, FREE tier only: the licence is never bypassed).
import { test, expect, startFresh, openApp, clearDialogs, goTab, tabIds, stored, profileKey, mainText, addExpenseUi, addIncomeUi, BAD_TEXT } from "./support.mjs";

test("TC-BRW-001 first run: the terms must be accepted, then assessment and onboarding can be skipped, and the app opens on the overview", async ({ browser, server }) => {
  const a = await openApp(browser, server); const { page } = a;
  const ok = page.locator("[data-ok]"); await page.waitForSelector('[name="agree"]');
  await expect(page.locator(".popup-back.open h2, .popup-back.open h3").first()).toHaveText(/Before you start/);
  await expect(ok).toBeDisabled();
  await page.check('[name="agree"]'); await expect(ok).toBeEnabled(); await ok.click();
  // MC-UX-01 §18: a new installation is first offered the interfaces and how to begin; "Skip for now" keeps Classic and the previous first-run flow
  const gs = page.locator(".popup-back.open").last(); await expect(gs).toContainText(/Getting started/);
  await gs.locator("[data-ux-skip]").click();
  await expect(page.locator(".popup-back.open").last()).toContainText(/Financial Assessment/);
  await clearDialogs(page);
  await expect(page.locator("#tabs [data-tab]").first()).toBeVisible();
  expect(await tabIds(page)).toEqual(["overview", "optcenter", "income", "expenses", "emergency", "portfolio", "networth", "savings", "reports"]);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-002 navigation: each default page opens, shows content, no invalid numbers, no console errors", async ({ browser, server }) => {
  const a = await startFresh(browser, server); const { page } = a;
  for (const t of await tabIds(page)) { await goTab(page, t); await clearDialogs(page, 3); const txt = await mainText(page); expect(txt.length, t).toBeGreaterThan(40); expect(txt, t).not.toMatch(BAD_TEXT); }
  expect(a.errors).toEqual([]); expect([...a.external]).toEqual(["api.nbp.pl"]); await a.context.close();
});

test("TC-BRW-003 an expense entered through the UI is saved and survives a reload", async ({ browser, server }) => {
  const a = await startFresh(browser, server); const { page } = a;
  await addExpenseUi(page, { amount: "123,45", description: "SYNTH-GROCERIES" });
  await expect(page.locator("main")).toContainText("SYNTH-GROCERIES");
  const key = await profileKey(page), blob = JSON.parse(await stored(page, key));
  expect(blob.Expenses.map(e => [e.Description, e.Amount])).toEqual([["SYNTH-GROCERIES", 123.45]]);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3); await goTab(page, "expenses");
  await expect(page.locator("main")).toContainText("SYNTH-GROCERIES"); expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-004 an income source entered through the UI is saved and survives a reload", async ({ browser, server }) => {
  const a = await startFresh(browser, server); const { page } = a;
  await addIncomeUi(page, { name: "SYNTH-SALARY", amount: "5000" });
  const key = await profileKey(page), blob = JSON.parse(await stored(page, key));
  expect(blob.Incomes.map(i => [i.Name, i.Amount])).toEqual([["SYNTH-SALARY", 5000]]);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3); await goTab(page, "income");
  await expect(page.locator("main")).toContainText("SYNTH-SALARY"); expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-005 overview after entering income and an expense shows valid figures", async ({ browser, server }) => {
  const a = await startFresh(browser, server); const { page } = a;
  await addIncomeUi(page, { name: "SYNTH-SALARY", amount: "5000" }); await addExpenseUi(page, { amount: "1000", description: "SYNTH-RENT" });
  await goTab(page, "overview"); const t = await mainText(page); expect(t).not.toMatch(BAD_TEXT); expect(t).toMatch(/5[\s ]?000/); expect(a.errors).toEqual([]); await a.context.close();
});

let v6 = 0;
for (const lang of ["en", "pl"]) for (const theme of ["dark", "hell"]) {
  const sfx = "abcd"[v6++];   // unique identifier per variant: TC-BRW-006a … 006d
  test(`TC-BRW-006${sfx} language ${lang} and theme ${theme}: every default page renders without errors; the theme and language are applied`, async ({ browser, server }) => {
    const a = await startFresh(browser, server, { lang, theme }); const { page } = a;
    expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe(theme);
    const labels = await page.evaluate(() => [...document.querySelectorAll("#tabs [data-tab]")].map(b => b.innerText.trim().replace(/\s+/g, " ")));
    const L = { en: ["Overview", "Income", "Expenses"], pl: ["Przegląd", "Przychody", "Wydatki"] }[lang];
    if (lang === "en") for (const w of L) expect(labels.join("|")).toContain(w); else expect(labels.join("|")).not.toContain("Overview");
    for (const t of await tabIds(page)) { await goTab(page, t); await clearDialogs(page, 3); expect(await mainText(page), t).not.toMatch(BAD_TEXT); }
    const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor), lum = bg.match(/\d+/g).slice(0, 3).reduce((s, x) => s + +x, 0) / 3;
    if (theme === "hell") expect(lum).toBeGreaterThan(150); else expect(lum).toBeLessThan(90);
    expect(a.errors).toEqual([]); await a.context.close();
  });
}

let v7 = 0;
for (const [name, viewport] of [["small desktop 1024x700", { width: 1024, height: 700 }], ["mobile 390x844", { width: 390, height: 844 }]]) {
  const id7 = "TC-BRW-007" + "ab"[v7++];
  test(`${id7} ${name}: first run, navigation and overview fit the viewport without page-level horizontal scrolling`, async ({ browser, server }) => {
    const a = await startFresh(browser, server, { viewport }); const { page } = a; const wide = [];
    for (const t of await tabIds(page)) { await goTab(page, t); await clearDialogs(page, 3); const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth); if (o > 1) wide.push(t + "+" + o); }
    expect(wide, "pages wider than the viewport: " + wide.join(", ")).toEqual([]); expect(a.errors).toEqual([]); await a.context.close();
  });
}

test("TC-BRW-008 profile switching (core API, because creating a second profile in the UI is Pro): each profile keeps its own data across switches and reload", async ({ browser, server }) => {
  const a = await startFresh(browser, server); const { page } = a;
  await addExpenseUi(page, { amount: "10", description: "SYNTH-A" });
  const ids = await page.evaluate(async () => {
    // MC-DATA-01 adaptation: the profile functions are asynchronous (they finish when the storage transaction has completed) and are awaited
    const c = await import("/app/js/core.js"); const A = c.State.id; await c.createProfile("PROFILE-B"); const B = c.State.id;
    c.State.data.Expenses.push({ Id: "b1", Date: "2026-12-01T00:00:00", Amount: 20, Category: "Food", Description: "SYNTH-B", Essential: false }); await c.save(); await c.switchTo(A); return [A, B];
  });
  const read = (id) => page.evaluate(async i => { const c = await import("/app/js/core.js"); await c.switchTo(i); return c.State.data.Expenses.map(e => e.Description); }, id);
  expect(await read(ids[0])).toEqual(["SYNTH-A"]); expect(await read(ids[1])).toEqual(["SYNTH-B"]); expect(await read(ids[0])).toEqual(["SYNTH-A"]);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  expect(await read(ids[1])).toEqual(["SYNTH-B"]); expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-009 XSS-style text in a description is shown as text and never executed", async ({ browser, server }) => {
  const a = await startFresh(browser, server); const { page } = a;
  await addExpenseUi(page, { amount: "5", description: '<img src=x onerror="window.__xss=1">SYNTH' });
  await goTab(page, "expenses"); await page.waitForTimeout(400);
  expect(await page.evaluate(() => window.__xss)).toBeUndefined(); expect(await page.locator("main img[src='x']").count()).toBe(0); await a.context.close();
});
