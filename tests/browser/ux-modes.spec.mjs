// MC-UX-01 in a real Chromium page: the four interface modes over one application (synthetic data, disposable contexts, no licence used or bypassed).
import { test, expect, openApp, startFresh, clearDialogs, goTab, tabIds, pickCategory, stored, profileKey, mainText, BAD_TEXT } from "./support.mjs";

const MODES = ["classic", "modern", "workspace", "simple"];
const uiOf = page => page.evaluate(() => document.documentElement.dataset.ui);
const routeOf = page => page.evaluate(() => document.documentElement.dataset.page);
const go = (page, r) => page.evaluate(async r => (await import("/app/js/app.js")).App.go(r), r);
const profileText = async page => stored(page, await profileKey(page));
/** Synthetic records: three months of salary, expenses and a savings account (no real data). */
const SEED = page => page.evaluate(async () => {
  const core = await import("/app/js/core.js"), d = core.State.data;
  const day = (k, n) => { const m = core.addMonths(core.monthStart(core.today()), -k); return core.isoDate(new Date(m.getFullYear(), m.getMonth(), n)); };
  d.Incomes.push({ Id: "i1", Name: "SYNTH salary", Type: "Salary", Amount: 6000, Frequency: "Monthly", Date: day(3, 10), Active: true, Currency: "PLN" });
  for (const k of [1, 2, 3]) d.Expenses.push({ Id: "r" + k, Date: day(k, 3), Amount: 1800, Category: "Housing / rent", Description: "SYNTH rent " + k, Essential: true },
    { Id: "f" + k, Date: day(k, 12), Amount: 700 + k * 10, Category: "Food & groceries", Description: "SYNTH groceries " + k, Essential: true },
    { Id: "n" + k, Date: day(k, 20), Amount: 240 + k, Category: "Hobbies & leisure", Description: "SYNTH cinema " + k, Essential: false });   // non-essential too (UMUT-06)
  d.Holdings.push({ Id: "h1", Name: "SYNTH savings", Amount: 9000, Safe: true, Currency: "PLN", RatePercent: 2 });
  if (!(await core.save())) throw new Error("SEED: not saved");
});
/** An existing installation (terms accepted earlier, no mode chosen) with synthetic records, optionally in a mode. */
async function existing(browser, server, mode = null, opts = {}) {
  const seed = { "mc-terms": "2026-11-01", ...(mode ? { "mc-ui-mode": mode } : {}) };
  const a = await openApp(browser, server, { ...opts, seed });
  await a.page.waitForSelector("#tabs [data-tab]"); await clearDialogs(a.page);
  await SEED(a.page); await a.page.evaluate(async () => (await import("/app/js/app.js")).App.rebuild());
  return a;
}
/** Opens Settings; in the new modes it shows the given category first (one category at a time, §38). */
async function settings(page, cat = "interface") {
  await page.locator(".tab-settings").click();
  const pop = page.locator(".popup-back.open").last(); await expect(pop.locator(".st-ui")).toBeAttached();
  const tab = pop.locator(`[data-ux-cat="${cat}"]`); if (await tab.count()) await tab.click();
  return pop;
}
/** Switch through the Settings UI (the Interface card). */
async function switchTo(page, mode) {
  const pop = await settings(page);
  await pop.locator(`[data-ui-pick="${mode}"]`).click();
  await expect.poll(() => uiOf(page)).toBe(mode);
  await page.keyboard.press("Escape"); await page.waitForTimeout(250);
}
const num = t => +String(t).replace(/[^\d,−-]/g, "").replace(",", ".").replace("−", "-");

test("TC-BRW-200 existing installation without a choice keeps Classic: the classic menu, no mode panels, no first-start dialog", async ({ browser, server }) => {
  const a = await existing(browser, server), { page } = a;
  expect(await uiOf(page)).toBe("classic");
  expect(await tabIds(page)).toEqual(["overview", "optcenter", "income", "expenses", "emergency", "portfolio", "networth", "savings", "reports"]);
  for (const r of await tabIds(page)) { await go(page, r); await page.waitForTimeout(200); expect(await page.locator("#page .ux-panel, #page .ux-more, #page .ux-subnav").count(), r).toBe(0); }
  expect(await page.locator(".ux-start").count()).toBe(0);
  expect(await page.evaluate(() => localStorage.getItem("mc-ui-mode"))).toBeNull();
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-201 new installation: after the terms the interfaces are offered with Simple suggested; the choice and 'empty profile' are kept after reload; Skip keeps Classic", async ({ browser, server }) => {
  const a = await openApp(browser, server), { page } = a;
  await page.locator('[name="agree"]').check(); await page.locator(".popup-back.open [data-ok]").click();
  const gs = page.locator(".ux-start"); await expect(gs).toBeVisible();
  await expect(gs.locator('[data-ux-mode="simple"]')).toHaveAttribute("aria-checked", "true");
  await expect(gs.locator('[data-ux-mode="simple"]')).toContainText("Suggested");
  await gs.locator('[data-ux-mode="workspace"]').click();
  await expect(gs.locator('[data-ux-mode="workspace"]')).toHaveAttribute("aria-checked", "true");
  await gs.locator('[data-ux-start="empty"]').click();
  await expect.poll(() => uiOf(page)).toBe("workspace");
  await page.waitForTimeout(600);
  expect(await page.locator(".popup-back.open").count(), "no guide forced after 'empty profile'").toBe(0);
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await page.waitForTimeout(800);
  expect(await uiOf(page)).toBe("workspace");
  expect(await page.locator(".ux-start").count(), "offered once").toBe(0);
  expect(a.errors).toEqual([]); await a.context.close();
  // Skip: nothing chosen, Classic stays
  const b = await startFresh(browser, server);
  expect(await uiOf(b.page)).toBe("classic");
  expect(await b.page.evaluate(() => localStorage.getItem("mc-ui-mode"))).toBeNull();
  expect(b.errors).toEqual([]); await b.context.close();
});

test("TC-BRW-202 switching between all modes through Settings changes no stored record, keeps the theme and language, keeps the page where it exists, and survives a restart", async ({ browser, server }) => {
  const a = await existing(browser, server), { page } = a;
  await page.waitForTimeout(800);
  const before = await profileText(page), theme = await page.evaluate(() => localStorage.getItem("mc-theme"));
  await go(page, "income");
  const path = [["classic", "modern"], ["modern", "workspace"], ["workspace", "simple"], ["simple", "classic"], ["classic", "workspace"], ["workspace", "modern"], ["modern", "simple"], ["simple", "workspace"], ["workspace", "classic"], ["classic", "simple"]];
  for (const [from, to] of path) {
    expect(await uiOf(page)).toBe(from);
    await switchTo(page, to);
    expect(await routeOf(page), `${from}→${to}: same page`).toBe("income");
    expect(await profileText(page), `${from}→${to}: stored profile unchanged`).toBe(before);
    expect(await page.evaluate(() => localStorage.getItem("mc-theme"))).toBe(theme);
  }
  // a page that only exists in the new modes: back to the Overview in Classic
  await go(page, "transactions"); expect(await routeOf(page)).toBe("transactions");
  await switchTo(page, "classic"); expect(await routeOf(page)).toBe("overview");
  // theme is independent: light theme keeps the mode
  await switchTo(page, "workspace");
  const pop = await settings(page, "appearance"); await pop.locator('[data-theme-pick="hell"]').click(); await page.keyboard.press("Escape");
  expect(await page.evaluate(() => document.documentElement.dataset.theme)).toBe("hell"); expect(await uiOf(page)).toBe("workspace");
  // restart: a new page of the same browser profile
  const p2 = await a.context.newPage(); await p2.goto(server.url + "/app/"); await p2.waitForSelector("#tabs [data-tab]");
  expect(await uiOf(p2)).toBe("workspace"); expect(await p2.evaluate(() => document.documentElement.dataset.theme)).toBe("hell");
  expect(await profileText(p2)).toBe(before);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-203 the same figures in every mode: income, expenses, money left over and savings rate equal the Classic Overview; the report page shows the same content", async ({ browser, server }) => {
  test.setTimeout(240000);
  const vals = {}, reports = {};
  for (const m of MODES) {
    const a = await existing(browser, server, m), { page } = a;
    await go(page, "overview"); await page.waitForTimeout(300);
    if (m === "classic" || m === "modern") {
      const k = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".ov-kpis.ovkp .kpi")].map(x => [x.querySelector(".kpi-l").textContent, x.querySelector("b").textContent])));
      // a deficit is labelled "Monthly Deficit" / "Negative Savings Rate" in Classic; a label may carry an info button (matched by its start)
      vals[m] = [["Income per Month"], ["Spending per Month"], ["Remaining Money", "Monthly Deficit"], ["Savings Rate", "Negative Savings Rate"]].map(ls => { const l = Object.keys(k).find(x => ls.some(y => x.trim().startsWith(y))); expect(l, m + ": " + ls[0]).toBeTruthy(); return num(k[l]); });
    } else {
      const k = await page.locator(".ux-kpis").first().locator(".ux-kpi").allInnerTexts();
      vals[m] = k.slice(0, m === "simple" ? 3 : 4).map(x => num(x.split("\n")[1]));
    }
    await go(page, "reports"); await page.waitForTimeout(300);
    reports[m] = await page.evaluate(() => { const c = document.getElementById("page").cloneNode(true); c.querySelectorAll(".ux-panel, .ux-subnav").forEach(x => x.remove()); return c.innerText; });
    expect(a.errors).toEqual([]); await a.context.close();
  }
  const near = (x, y) => Math.abs(x - y) <= 1;   // Classic tiles show whole złoty, the new summaries two decimals
  for (const m of ["modern", "workspace", "simple"]) vals[m].forEach((v, i) => expect(near(v, vals.classic[i]), `${m} figure ${i}: ${v} vs ${vals.classic[i]}`).toBe(true));
  for (const m of ["modern", "workspace", "simple"]) expect(reports[m], m).toBe(reports.classic);
});

test("TC-BRW-204 unsaved entries: switching the interface asks first; 'Stay here' keeps the mode and the typed text", async ({ browser, server }) => {
  const a = await existing(browser, server, "workspace"), { page } = a;
  await go(page, "portfolio"); await page.waitForTimeout(300);
  const inp = page.locator("#page #hold input[type=text], #page #hold input:not([type])").first();
  await inp.fill("SYNTH typed account name");
  // through the profile-menu picker (closing Settings redraws the page in every mode, Classic included, so it is not used here)
  await page.locator(".me-row").click(); await page.locator('[data-m="interface"]').click();
  const pk = page.locator(".ux-picker"); await pk.locator('[data-ux-mode="simple"]').click(); await pk.locator("[data-ux-apply]").click();
  const ask = page.locator(".popup-back.open").last(); await expect(ask).toContainText("Unsaved entries");
  await ask.getByRole("button", { name: "Stay here" }).click(); await page.waitForTimeout(300);
  expect(await uiOf(page)).toBe("workspace");
  await pk.locator("[data-close]").last().click(); await page.waitForTimeout(250);
  await expect(inp).toHaveValue("SYNTH typed account name");
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-205 everyday workflows in the new modes use the existing dialogs: add and change an expense, add an income source, search and filter transactions", async ({ browser, server }) => {
  test.setTimeout(240000);
  for (const m of ["modern", "workspace", "simple"]) {
    const a = await existing(browser, server, m), { page } = a;
    await go(page, m === "modern" ? "expenses" : "overview"); await page.waitForTimeout(250);
    await page.locator('[data-ux-act="add-expense"]').first().click();
    const pop = page.locator(".popup-back.open").last();
    await expect(pop.locator('[name="amount"]')).toBeFocused({ timeout: 5000 });
    await pop.locator('[name="amount"]').fill("123,45"); await pop.locator('[name="description"]').fill("SYNTH " + m + " expense"); await pickCategory(pop);
    await pop.getByRole("button", { name: /Add expense/ }).click(); await page.waitForTimeout(500);
    const d = JSON.parse(await profileText(page));
    expect(d.Expenses.find(e => e.Description === "SYNTH " + m + " expense")?.Amount, m).toBe(123.45);
    if (m !== "modern") {
      await go(page, "transactions"); await page.waitForTimeout(250);
      await page.locator('[data-ux-f="q"]').fill("SYNTH " + m);
      await expect(page.locator(".ux-table tbody tr")).toHaveCount(1);
      await page.locator("[data-ux-edit]").first().click();
      await expect(page.locator(".popup-back.open").last()).toContainText("Edit Expense");
      await page.keyboard.press("Escape"); await page.waitForTimeout(250);
      await page.locator('[data-ux-f="q"]').fill("");
      await page.locator('[data-ux-f="cat"]').selectOption("Housing / rent");
      const rent = JSON.parse(await profileText(page)).Expenses.filter(e => e.Category === "Housing / rent").length;
      expect(rent).toBeGreaterThanOrEqual(3);
      await expect(page.locator(".ux-table tbody tr")).toHaveCount(rent);
    }
    await go(page, "income"); await page.waitForTimeout(250);
    await page.locator('[data-ux-act="add-income"]').first().click();
    const ip = page.locator(".popup-back.open").last(); await expect(ip.locator("#income-form")).toBeVisible(); await page.waitForTimeout(250);
    await ip.locator('[name="name"]').fill("SYNTH " + m + " side job"); await ip.locator('[name="amount"]').fill("500");
    await ip.getByRole("button", { name: /Save Income/ }).click(); await page.waitForTimeout(600);
    expect(JSON.parse(await profileText(page)).Incomes.some(i => i.Name === "SYNTH " + m + " side job"), m).toBe(true);
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-206 Free entitlements are the same in every mode: no Pro module page is offered or reachable, imports stay Pro, the PIN stays Pro", async ({ browser, server }) => {
  test.setTimeout(240000);
  for (const m of MODES) {
    const a = await existing(browser, server, m), { page } = a;
    const shown = await tabIds(page);
    for (const r of ["loans", "budget", "calendar", "taxes", "investments"]) {
      expect(shown, m).not.toContain(r);
      await go(page, r); expect(await routeOf(page), `${m}: ${r} not reachable`).toBe("overview");
    }
    await expect(page.locator('.topbar [data-act="import"]')).toContainText("🔒");
    await page.locator(".me-row").click(); await page.locator('[data-m="profile"]').click();
    const prof = page.locator(".popup-back.open").last(); await prof.locator('[data-action="pin"]').click();
    await expect(page.locator(".popup-back.open").last()).toContainText("MoneyCompass Pro");
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-207 unknown stored amounts (L-12) stay unknown in the new modes: '–' and 'Data incomplete', never 0 or NaN", async ({ browser, server }) => {
  test.setTimeout(240000);
  const a = await existing(browser, server, "workspace"), { page } = a;
  await page.evaluate(async () => { const core = await import("/app/js/core.js"), d = core.State.data; d.Expenses.push({ Id: "ex", Date: d.Expenses[0].Date, Amount: "12,5x", Category: "Food & groceries", Description: "SYNTH unreadable", Essential: true }); if (!(await core.save())) throw new Error("not saved"); });
  await page.reload(); await page.waitForSelector("#tabs"); const c = page.getByRole("button", { name: /Continue with my data/ }); await c.waitFor({ timeout: 6000 }).catch(() => {}); if (await c.count()) await c.click(); await clearDialogs(page);
  for (const m of ["classic", "workspace", "simple", "modern"]) {   // Classic included: its expense category change column had shown NaN % for an unknown amount (corrected in MC-UX-01)
    await page.evaluate(m => { localStorage.setItem("mc-ui-mode", m); }, m); await page.evaluate(async () => (await import("/app/js/app.js")).App.rebuild());
    for (const r of await page.evaluate(() => [...new Set([...document.querySelectorAll("#tabs [data-tab]")].map(b => b.dataset.tab))])) {
      await go(page, r); await page.waitForTimeout(150);
      expect((await mainText(page)).match(BAD_TEXT), `${m}/${r}`).toBeNull();
    }
    await go(page, "overview"); await page.waitForTimeout(200);
    if (m !== "modern" && m !== "classic") {
      await expect(page.locator("#page .ux-note.bad")).toContainText("Data incomplete");
      const k = await page.locator(".ux-kpis").first().locator(".ux-kpi").allInnerTexts();
      expect(k[1], m + " expenses").toContain("–"); expect(k[2], m + " left over").toContain("–");
    }
  }
  await page.evaluate(() => localStorage.setItem("mc-ui-mode", "workspace")); await page.evaluate(async () => (await import("/app/js/app.js")).App.rebuild());
  await go(page, "transactions"); await page.locator('[data-ux-f="q"]').fill("SYNTH unreadable");
  await expect(page.locator(".ux-table tbody tr td.num")).toHaveText("−–");
  expect(JSON.parse(await profileText(page)).Expenses.find(e => e.Id === "ex").Amount).toBe("12,5x");
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-208 security and backup status say what is true: no 'always secure', no 'all protection active' while things are off, no fabricated sign-in or verified identity", async ({ browser, server }) => {
  for (const m of ["classic", "workspace"]) {
    const a = await existing(browser, server, m === "classic" ? null : m), { page } = a;
    await expect(page.locator(".side-card")).not.toContainText(/always secure/i);
    const pop = await settings(page);
    await expect(pop.locator(".st-sys")).not.toContainText("all protection features are active");
    await expect(pop.locator(".st-sys")).toContainText("Not everything is on");
    await expect(pop.locator(".nw-sum")).toContainText("Off");
    await expect(pop).not.toContainText(/Biometric unlock\s*✓?\s*Enabled/);
    await page.keyboard.press("Escape"); await page.waitForTimeout(250);
    await page.locator(".me-row").click(); await page.locator('[data-m="profile"]').click();
    const prof = page.locator(".popup-back.open").last();
    await expect(prof).not.toContainText("Last Sign-In"); await expect(prof).not.toContainText("Verified Account");
    await expect(prof).toContainText("Data in this browser is not encrypted");
    if (m === "workspace") await expect(page.locator(".tb-bk")).toContainText("Backup: Off");
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-209 Polish: menus, groups and the mode picker are in Polish in every new mode", async ({ browser, server }) => {
  for (const [m, words] of [["workspace", ["Zarządzanie pieniędzmi", "Transakcje", "Wnioski finansowe"]], ["simple", ["Start", "Moje pieniądze", "Oszczędności i cele"]], ["modern", ["Oferty banków"]]]) {
    const a = await existing(browser, server, m, { lang: "pl" }), { page } = a;
    const nav = await page.locator("#tabs").textContent();   // group headings are upper-cased by CSS
    for (const w of words) expect(nav, m).toContain(w);
    const pop = await settings(page); await expect(pop.locator(".st-ui")).toContainText("Tryb interfejsu"); await expect(pop.locator(".st-ui")).toContainText("Obszar roboczy");
    await page.keyboard.press("Escape");
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

for (const [id, m] of [["TC-BRW-210", "modern"], ["TC-BRW-213", "workspace"], ["TC-BRW-214", "simple"]]) test(`${id} responsive (${m}): no page-level horizontal overflow and the main action is visible from 1920 px to a 390 px phone`, async ({ browser, server }) => {
  test.setTimeout(240000);
  const sizes = [[1920, 1080], [1366, 768], [1024, 768], [768, 1024], [390, 844]];
  const problems = [];
  for (const [w, h] of sizes) {
    const a = await existing(browser, server, m, { viewport: { width: w, height: h } }), { page } = a;
    for (const r of ["overview", "transactions", "income", "expenses", "portfolio", "emergency"]) {
      if (m === "modern" && r === "transactions") continue;
      await go(page, r); await page.waitForTimeout(150);
      const o = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 1) problems.push(`${m} ${w}x${h} ${r}: overflow ${o}px`);
      if ((m !== "modern" && ["overview", "income", "expenses"].includes(r)) || (m === "modern" && ["income", "expenses"].includes(r))) {
        const b = page.locator("#page .ux-btn.main").first(); await b.scrollIntoViewIfNeeded();
        if (!(await b.isVisible())) problems.push(`${m} ${w}x${h} ${r}: main action not visible`);
      }
    }
    expect(a.errors).toEqual([]); await a.context.close();
  }
  expect(problems).toEqual([]);
});

test("TC-BRW-211 the picker: profile menu → Interface mode, arrow keys move the choice, Escape closes without changing anything; all eight mode/theme combinations draw without errors", async ({ browser, server }) => {
  test.setTimeout(240000);
  const a = await existing(browser, server), { page } = a;
  await page.locator(".me-row").click(); await page.locator('[data-m="interface"]').click();
  const pk = page.locator(".ux-picker"); await expect(pk).toBeVisible();
  await expect(pk.locator('[data-ux-mode="classic"]')).toBeFocused();
  await page.keyboard.press("ArrowRight"); await expect(pk.locator('[data-ux-mode="modern"]')).toHaveAttribute("aria-checked", "true");
  await page.keyboard.press("Escape"); await page.waitForTimeout(250);
  expect(await uiOf(page)).toBe("classic");
  expect(a.errors).toEqual([]); await a.context.close();
  for (const m of MODES) for (const theme of ["dark", "hell"]) {
    const b = await existing(browser, server, m === "classic" ? null : m, { theme });
    expect(await b.page.evaluate(() => [document.documentElement.dataset.ui, document.documentElement.dataset.theme])).toEqual([m, theme]);
    for (const r of await tabIds(b.page)) { await go(b.page, r); await b.page.waitForTimeout(120); expect((await mainText(b.page)).match(BAD_TEXT), `${m}/${theme}/${r}`).toBeNull(); }
    expect(b.errors, `${m}/${theme}`).toEqual([]); await b.context.close();
  }
});

test("TC-BRW-212 Settings in the new modes: categories, one shown at a time, every existing control present exactly once and still working; Classic keeps its Settings; Profile links to the categories", async ({ browser, server }) => {
  test.setTimeout(180000);
  const controls = async pop => pop.evaluate(el => [...el.querySelectorAll("select[name], input[name], [data-action], [data-theme-pick], [data-ui-pick]")]
    .map(x => x.getAttribute("name") || x.dataset.action || "theme:" + (x.dataset.themePick || "") + "ui:" + (x.dataset.uiPick || "")).filter(n => n !== "adv-open").sort());
  const c = await existing(browser, server), cp = await settings(c.page);
  expect(await cp.locator(".ux-set").count(), "Classic: no category view").toBe(0);
  const classic = await controls(cp);
  await c.context.close();
  for (const m of ["modern", "workspace", "simple"]) {
    const a = await existing(browser, server, m), { page } = a;
    const pop = await settings(page, "general");
    const tabs = pop.locator("[data-ux-cat]"); await expect(tabs).toHaveCount(10);
    expect(await pop.locator("[data-ux-pane]:not([hidden])").count(), m + ": one category at a time").toBe(1);
    expect(await controls(pop), m + ": the same controls as Classic, none duplicated or lost").toEqual(classic);
    await expect(pop.locator('[data-ux-pane="general"] select[name="language"]')).toBeVisible();
    await expect(pop.locator('[data-ux-pane="general"] .ux-set-scope')).toContainText("Applies to:");
    // keyboard: the category list is a tablist
    await tabs.first().focus(); await page.keyboard.press("ArrowDown");
    await expect(pop.locator('[data-ux-cat="appearance"]')).toHaveAttribute("aria-selected", "true");
    await expect(pop.locator('[data-ux-pane="appearance"] [data-theme-pick="hell"]')).toBeVisible();
    // an existing control still works from its category and is stored in the profile as before
    await pop.locator('[data-ux-cat="general"]').click();
    const ask = pop.locator('input[name="askstart"]'), was = await ask.isChecked();
    await ask.click(); await page.waitForTimeout(400);
    expect(!!JSON.parse(await profileText(page)).Settings.AskOnStart, m).toBe(!was);
    // a Pro setting stays Pro: automatic lock asks for the licence in Free and is not changed
    await pop.locator('[data-ux-cat="security"]').click();
    await pop.locator('select[name="autolock"]').selectOption("5");
    const gate = page.locator(".popup-back.open").last(); await expect(gate).toContainText("MoneyCompass Pro");
    await page.keyboard.press("Escape"); await page.waitForTimeout(400);
    expect(+(JSON.parse(await profileText(page)).Settings.AutoLockMinutes || 0), m).toBe(0);
    await pop.locator('[data-ux-cat="licence"]').click();
    await expect(pop.locator('[data-ux-pane="licence"]')).toContainText("Free version");
    await page.keyboard.press("Escape"); await page.waitForTimeout(400);
    // Profile summarises and links to Settings
    await page.locator(".me-row").click(); await page.locator('[data-m="profile"]').click();
    const prof = page.locator(".popup-back.open").last(); await prof.locator('[data-ux-set="backup"]').click(); await page.waitForTimeout(300);
    const pop2 = page.locator(".popup-back.open").last();
    await expect(pop2.locator('[data-ux-cat="backup"]')).toHaveAttribute("aria-selected", "true");
    await expect(pop2.locator('[data-ux-pane="backup"]')).toBeVisible();
    expect(a.errors).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-215 Settings is the last entry at the bottom of the menu in every mode, as in Classic (owner, 2026-12-04)", async ({ browser, server }) => {
  test.setTimeout(240000);
  for (const m of MODES) for (const vp of [{ width: 1366, height: 860 }, { width: 1920, height: 1080 }]) {
    const a = await existing(browser, server, m, { viewport: vp }), { page } = a;
    const g = await page.evaluate(() => {
      const nav = document.getElementById("tabs").getBoundingClientRect(), s = document.querySelector("#tabs .tab-settings").getBoundingClientRect();
      const tabs = [...document.querySelectorAll("#tabs [data-tab]")].map(e => e.getBoundingClientRect()).filter(r => r.height > 0);
      return { navBottom: nav.bottom, sTop: s.top, sBottom: s.bottom, lastTab: Math.max(...tabs.map(r => r.bottom)), h: innerHeight };
    });
    expect(g.sTop, `${m} ${vp.width}: Settings comes after every page entry`).toBeGreaterThan(g.lastTab);
    expect(g.navBottom - g.sBottom, `${m} ${vp.width}: Settings sits at the bottom of the menu (${JSON.stringify(g)})`).toBeLessThanOrEqual(24);
    expect(g.sBottom, `${m} ${vp.width}: Settings is in the lower part of the window`).toBeGreaterThan(g.h * 0.75);
    expect(a.errors).toEqual([]); await a.context.close();
  }
});
