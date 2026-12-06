// MC-PRIVACY-01 (Build 318) in a real Chromium page: the "Privacy & Data" section in the four interfaces, the switches of the optional internet
// connections (checked on the network), the export of all data, deleting a profile and deleting all MoneyCompass data of the browser.
// Disposable browser contexts and synthetic data only; no licence is used (every function here is available in Free).
import { readFileSync } from "node:fs";
import { test, expect, openApp, clearDialogs, recoveryRecords } from "./support.mjs";

const MODES = ["classic", "modern", "workspace", "simple"];
const SEED = page => page.evaluate(async () => {
  const core = await import("/app/js/core.js"), d = core.State.data;
  d.Expenses.push({ Id: "pv1", Date: "2026-11-03T00:00:00", Amount: 321.5, Category: "Food & groceries", Description: "SYNTH-PRIVACY groceries", Essential: true });
  d.Investments.push({ Broker: "nexo", Name: "SYNTH crypto", Assets: [{ Coin: "BTC", Amount: 0.01, Cost: 1000 }], Value: 1000, Currency: "PLN" });
  if (!(await core.save())) throw new Error("SEED: not saved");
});
async function existing(browser, server, mode = null, opts = {}) {
  const a = await openApp(browser, server, { ...opts, seed: { "mc-terms": "2026-11-01", ...(mode ? { "mc-ui-mode": mode } : {}), ...(opts.seed || {}) } });
  await a.page.waitForSelector("#tabs [data-tab], .ux-nav, #page"); await clearDialogs(a.page); await SEED(a.page);
  return a;
}
/** Settings, showing the category "Privacy & Data" in the new modes (Classic shows every card). Returns the card. */
async function privacy(page) {
  await page.locator(".tab-settings").first().click();
  const pop = page.locator(".popup-back.open").last(); await expect(pop.locator(".st-ui")).toBeAttached();
  const tab = pop.locator('[data-ux-cat="data"]'); if (await tab.count()) await tab.click();
  const card = pop.locator("[data-privacy]"); await expect(card).toBeVisible(); return card;
}
/** The Investments page is a Pro module: its page code is drawn into a detached element, so the price requests of the module are observed without a licence. Returns its text. */
const drawInvestments = page => page.evaluate(async () => { const m = await import("/app/js/investments.js"), el = document.createElement("div"); document.body.append(el); m.Investments.render(el); await new Promise(r => setTimeout(r, 1200)); const t = el.innerText; el.remove(); return t; });
const settingsOf = page => page.evaluate(async () => { const s = (await import("/app/js/core.js")).State.data.Settings; return { rates: s.OnlineRates, prices: s.OnlinePrices }; });

test("TC-BRW-245 Privacy & Data is in Settings in all four interfaces, in English and Polish, without a licence: storage, encryption, connections, export, delete, policy", async ({ browser, server }) => {
  for (const mode of MODES) for (const lang of ["en", "pl"]) {
    const a = await existing(browser, server, mode, { lang }), { page } = a;
    const card = await privacy(page);
    await expect(card.locator("h3")).toHaveText(lang === "pl" ? "Prywatność i dane" : "Privacy & Data");
    await expect(card).toContainText(lang === "pl" ? "Brak (pamięć przeglądarki)" : "None (browser storage)");   // the browser storage is never called encrypted
    await expect(card.locator('[data-persist]')).not.toHaveText(/Checking|Sprawdzanie/);
    await expect(card.locator('input[name="online"]')).toBeChecked(); await expect(card.locator('input[name="online-prices"]'), "crypto prices are off without a recorded choice (PRIV-05)").not.toBeChecked();
    await card.locator(".pv-conn summary").click();
    await expect(card.locator("[data-conn]")).toHaveCount(5);
    for (const h of ["api.nbp.pl", "api.coingecko.com", "calendar.google.com", "siewen.github.io"]) await expect(card.locator(".pv-list")).toContainText(h);
    await expect(card.locator(`a[href="../privacy.html#${lang}"]`)).toHaveCount(1);
    await expect(card.locator('[data-pv="export"]')).toBeEnabled(); await expect(card.locator('[data-pv="delete"]')).toBeEnabled();
    expect(await card.innerText(), mode + "/" + lang).not.toMatch(/\b(GDPR compliant|fully encrypted|always secure|undefined|NaN)\b/i);
    expect(a.errors, mode + "/" + lang).toEqual([]); await a.context.close();
  }
});

test("TC-BRW-246 switched-off connections stay off after a reload and nothing is requested from NBP, CoinGecko or the rates file; the crypto value is marked as not updated", async ({ browser, server }) => {
  const a = await existing(browser, server, "classic"), { page } = a;
  // control: while switched on, both connections are really made (so their absence below means something); crypto prices are off until switched on (PRIV-05)
  const on = await privacy(page); await on.locator('input[name="online-prices"]').check(); await expect.poll(() => settingsOf(page)).toEqual({ rates: true, prices: true }); await page.keyboard.press("Escape");
  await drawInvestments(page); await expect.poll(() => [...a.external].filter(h => /nbp|coingecko/.test(h)).sort()).toEqual(["api.coingecko.com", "api.nbp.pl"]);
  const card = await privacy(page);
  await card.locator('input[name="online"]').uncheck(); await card.locator('input[name="online-prices"]').uncheck();
  await expect.poll(() => settingsOf(page)).toEqual({ rates: false, prices: false });
  await page.keyboard.press("Escape");
  // a new page of the same browser (the rates are fetched at most once an hour: a fresh context would hide nothing), with an empty request log
  await page.evaluate(() => localStorage.removeItem("mc-rates")); a.external.clear(); await server.reset();
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page);
  expect(await settingsOf(page)).toEqual({ rates: false, prices: false });
  const inv = await drawInvestments(page);
  expect([...a.external].filter(h => /nbp|coingecko/.test(h)), "no optional connection while switched off").toEqual([]);
  expect((await server.log()).filter(p => p.includes("rates.json")), "no rates file while switched off").toEqual([]);
  expect(inv, "the crypto value is marked: never silently current, never 0").toMatch(/Crypto prices (are not updated|are switched off)/);
  const card2 = await privacy(page); await expect(card2.locator('input[name="online"]')).not.toBeChecked(); await expect(card2.locator('input[name="online-prices"]')).not.toBeChecked();
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-247 Export my data: the JSON holds the stored entries and is announced as not encrypted; a backup and a report are offered separately", async ({ browser, server }) => {
  const a = await existing(browser, server, "workspace"), { page } = a;
  const card = await privacy(page); await card.locator('[data-pv="export"]').click();
  const win = page.locator(".pv-win").last();
  for (const k of ["backup", "json", "report"]) await expect(win.locator(`[data-x="${k}"]`)).toBeVisible();
  await expect(win).toContainText("does not contain everything that is stored");
  await win.locator('[data-x="json"]').click();
  const box = page.locator(".popup-back.open .box").last(); await expect(box).toContainText("NOT encrypted");
  const [d] = await Promise.all([page.waitForEvent("download"), box.locator('[data-r="1"]').click()]);
  expect(d.suggestedFilename()).toMatch(/^MoneyCompass-my-data-.*\.json$/);
  const x = JSON.parse(readFileSync(await d.path(), "utf8"));
  expect(x.MoneyCompassDataExport.notice).toMatch(/NOT ENCRYPTED/);
  expect(x.Profile.Expenses.map(e => e.Description)).toContain("SYNTH-PRIVACY groceries");
  expect(x.BrowserPreferences.interfaceMode).toBe("workspace"); expect(x.Licence).toBeNull();
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-248 deleting one profile shows its scope, deletes its recovery copies only when chosen, and leaves the other profile untouched", async ({ browser, server }) => {
  const a = await existing(browser, server, "modern"), { page } = a;
  const first = await page.evaluate(async () => (await import("/app/js/core.js")).State.id);
  await page.evaluate(async () => { const core = await import("/app/js/core.js"); if (!(await core.createProfile("SYNTH doomed"))) throw new Error("create"); core.State.data.Expenses.push({ Id: "x", Date: "2026-11-04T00:00:00", Amount: 9, Category: "Food & groceries", Description: "SYNTH doomed", Essential: true }); await core.save(); (await import("/app/js/app.js")).App.rebuild(); });
  const doomed = await page.evaluate(async () => (await import("/app/js/core.js")).State.id);
  const card = await privacy(page); await card.locator('[data-pv="delete"]').click();
  const win = page.locator(".pv-win").last(); await expect(win).toContainText("Files outside the browser");
  await win.locator('[data-x="profile"]').click();
  const q = page.locator(".popup-back.open").last(); await expect(q).toContainText('All entries of "SYNTH doomed"'); await expect(q).toContainText("recovery copy");
  await q.locator('input[name="copies"]').check(); await q.locator("[data-go]").click();
  await expect.poll(() => page.evaluate(async () => (await import("/app/js/core.js")).profiles().map(p => p.name))).not.toContain("SYNTH doomed");
  const recs = await recoveryRecords(page);
  expect(recs.filter(r => r.profileId === doomed), "its copies were deleted as chosen").toEqual([]);
  expect(await page.evaluate(async id => { const db = await import("/app/js/db.js"); const r = await db.getOne("profiles", id); return r.value?.text || ""; }, first)).toContain("SYNTH-PRIVACY groceries");
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-249 Delete everything is not offered in Build 318 (a page of an older version could save the data again): the dialog lists the scope, offers a backup and explains why; Delete stays disabled even after the typed confirmation; nothing is deleted; a single profile can still be deleted", async ({ browser, server }) => {
  // MC-PRIVACY-01 final deletion safety: before, this test deleted everything through the page (Build 318 at 77072f8). That is no longer offered,
  // because an open Build 317 page writes the deleted data back (TC-BRW-254, real files). The deletion itself stays covered: TC-BRW-252/253, TC-PRV-003..016.
  const a = await existing(browser, server, "simple"), { page } = a;
  await page.evaluate(() => { localStorage.setItem("unrelated-key", "keep"); localStorage.setItem("mc-planted-test-key", "x"); });
  const card = await privacy(page); await card.locator('[data-pv="delete"]').click();
  const pick = page.locator(".pv-win").last(); await expect(pick.locator('[data-x="profile"]')).toBeEnabled();
  // not offered at all: no button, the reason instead (owner finding on the Rev2 demo: the entry looked available like "Delete this profile…")
  await expect(pick.locator('[data-x="all"]'), "no Delete everything button").toHaveCount(0);
  await expect(pick.locator('[data-unsupported][data-why="older-versions"]')).toContainText("not available in this version");
  await expect(pick).not.toContainText("Delete everything");
  // the dialog itself still refuses, also when opened directly
  await pick.locator("[data-close]").first().click();
  await page.evaluate(async () => { (await import("/app/js/privacy.js")).openEraseAll(); });
  const w = page.locator(".pv-win").last(); await expect(w.locator("[data-go]")).toBeAttached();
  await expect(w.locator('[data-unsupported][data-why="older-versions"]')).toContainText("not available in this version: a page of an older MoneyCompass version that is still open in another tab or window could save its data again");
  await expect(w.locator("[data-scope]")).toContainText("profile(s)"); await expect(w.locator('[data-x="backup"]')).toBeVisible();
  const go = w.locator("[data-go]"); await expect(go).toBeDisabled();
  await w.locator('input[name="sure"]').check(); await w.locator('input[name="word"]').fill("delete");
  await expect(go, "not offered, also with the typed confirmation").toBeDisabled();
  await go.click({ force: true }); await page.waitForTimeout(500);
  const left = await page.evaluate(async () => { const db = await import("/app/js/db.js"); return { profiles: (await db.getEntries("profiles")).value.map(([, v]) => v.text).join(""), keys: Object.keys(localStorage) }; });
  expect(left.profiles, "nothing deleted").toContain("SYNTH-PRIVACY");
  expect(left.keys).toContain("mc-planted-test-key"); expect(left.keys).toContain("unrelated-key");
  expect(await page.evaluate(() => document.querySelector("#toast")?.textContent || ""), "no success message").not.toContain("was deleted");
  expect(a.errors).toEqual([]); await a.context.close();
});
