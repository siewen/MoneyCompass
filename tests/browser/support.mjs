// Shared helpers for the Playwright specs. Every app instance runs in a fresh, disposable browser context against the loopback test server.
// External requests (the app calls api.nbp.pl and, on demand, public CDNs) are answered locally; any host other than the NBP API is recorded.
import { test as base, expect } from "@playwright/test";
import { startServer } from "../helpers/test-server.mjs";
export { expect };

export const NBP = JSON.stringify({ table: "A", currency: "x", code: "x", rates: [{ no: "1", effectiveDate: "2026-12-01", mid: 4.0 }] });
export const test = base.extend({
  server: [async ({}, use) => { const s = await startServer(); await use(s); await s.close(); }, { scope: "worker" }],
});
export const licenceKey = () => process.env.MC_TEST_LICENCE_KEY || "";

/** A fresh disposable context + page. opts: lang, theme, viewport, sw ("allow"|"block"), seed (extra localStorage entries set once). */
export async function openApp(browser, server, opts = {}) {
  const { lang = "en", theme = "dark", viewport = { width: 1366, height: 768 }, sw = "block", seed = {}, path = "/app/", goto = true } = opts;
  const context = await browser.newContext({ viewport, serviceWorkers: sw, locale: lang === "pl" ? "pl-PL" : "en-US" });
  const external = new Set();
  await context.route(u => new URL(u).hostname !== "127.0.0.1", r => {
    const u = new URL(r.request().url()); external.add(u.host);
    r.fulfill(u.host === "api.nbp.pl" ? { status: 200, contentType: "application/json", body: NBP } : { status: 204, body: "" });
  });
  await context.addInitScript(([l, t, s]) => { if (!localStorage.getItem("mc-lang")) localStorage.setItem("mc-lang", l); if (!localStorage.getItem("mc-theme")) localStorage.setItem("mc-theme", t);
    for (const [k, v] of Object.entries(s)) if (localStorage.getItem(k) === null) localStorage.setItem(k, v); }, [lang, theme, seed]);
  const page = await context.newPage(), errors = [];
  page.on("pageerror", e => errors.push("pageerror: " + e.message));
  page.on("console", m => { if (m.type() === "error") errors.push("console: " + m.text()); });
  if (goto) await page.goto(server.url + path);
  return { context, page, errors, external };
}
const CLOSERS = /^(close|skip|later|zamknij|pomiń|później|✕)/i;
/** Accept the terms and dismiss every first-run / set-up dialog the way a user would (checkbox, Continue, Skip, Close, Later). */
export async function clearDialogs(page, max = 12) {
  for (let i = 0; i < max; i++) {
    await page.waitForTimeout(450);
    const pop = page.locator(".popup-back.open").last();
    if (!(await pop.count())) return i;
    const agree = pop.locator('[name="agree"]');
    if (await agree.count()) { await agree.check(); await pop.locator("[data-ok]").click(); continue; }
    const btns = pop.locator("button"), n = await btns.count(); let done = false;
    for (let j = 0; j < n && !done; j++) { const t = ((await btns.nth(j).innerText()) || "").trim(); if (CLOSERS.test(t)) { await btns.nth(j).click(); done = true; } }
    if (!done) await page.keyboard.press("Escape");
  }
  return max;
}
export const startFresh = async (browser, server, opts) => { const a = await openApp(browser, server, opts); await a.page.waitForSelector('[name="agree"]'); await clearDialogs(a.page); await a.page.waitForSelector("#tabs [data-tab]"); return a; };
export const goTab = async (page, tab) => { await page.click(`#tabs [data-tab="${tab}"]`); await page.waitForTimeout(700); };
export const tabIds = page => page.evaluate(() => [...document.querySelectorAll("#tabs [data-tab]")].map(b => b.dataset.tab));
export const stored = (page, key) => page.evaluate(k => localStorage.getItem(k), key);
export const profileKey = page => page.evaluate(() => { const i = JSON.parse(localStorage.getItem("mc-index") || "{}"); return "mc-p:" + (i.current || i.Current || ""); });
export const mainText = page => page.innerText("main");
export const BAD_TEXT = /\b(NaN|undefined|Infinity|\[object Object\])\b/;
/** Record an expense through the Expenses page UI. */
export async function addExpenseUi(page, { amount, description }) {
  await goTab(page, "expenses");
  const setup = page.getByRole("button", { name: "Add an expense" }); if (await setup.count()) await setup.click(); else await page.getByRole("button", { name: /Add Expense/ }).first().click();
  const pop = page.locator(".popup-back.open").last();
  await pop.locator('[name="amount"]').fill(amount); await pop.locator('[name="description"]').fill(description);
  await pop.getByRole("button", { name: /Add expense/ }).click(); await page.waitForTimeout(500);
}
export async function addIncomeUi(page, { name, amount }) {
  await goTab(page, "income");
  const setup = page.getByRole("button", { name: "Add an income source" }); if (await setup.count()) await setup.click(); else await page.getByRole("button", { name: /Add Income Source/ }).first().click();
  const pop = page.locator(".popup-back.open").last();
  await pop.locator('[name="name"]').fill(name); await pop.locator('[name="amount"]').fill(amount);
  await pop.getByRole("button", { name: /Save Income/ }).click(); await page.waitForTimeout(600);
}
