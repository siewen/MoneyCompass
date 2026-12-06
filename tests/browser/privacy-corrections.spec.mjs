// MC-PRIVACY-01 final targeted corrections (Build 318) in a real Chromium page. Disposable browser contexts, synthetic data, no licence.
//   PRIV-05 crypto prices: no CoinGecko request without the user's choice (first launch, start, profile switch, Investments, background refresh),
//           requests after switching on, none after switching off; holdings unchanged
//   PRIV-01 a failed deletion of recovery copies is shown as such and can be retried; success is shown only after it really happened
//   PRIV-02 a tab opened during "delete everything" waits and starts empty; without Web Locks deleting everything is not offered
//   PRIV-03 removing the offline copy leaves another service worker and other caches of the same site alone
// The Node tests in tests/regression/privacy-corrections.test.mjs cover the same rules with injected failures.
import { test, expect, openApp, clearDialogs, recoveryRecords } from "./support.mjs";

const SEED = page => page.evaluate(async () => {
  const core = await import("/app/js/core.js"), d = core.State.data;
  d.Expenses.push({ Id: "pv1", Date: "2026-11-03T00:00:00", Amount: 321.5, Category: "Food & groceries", Description: "SYNTH-PRIVACY groceries", Essential: true });
  d.Investments.push({ Broker: "nexo", Name: "SYNTH crypto", Assets: [{ Coin: "BTC", Amount: 0.01, Cost: 1000 }], Value: 1000, Currency: "PLN" });
  if (!(await core.save())) throw new Error("SEED: not saved");
});
const ready = page => page.waitForSelector("#tabs [data-tab], .ux-nav, #page");
async function existing(browser, server, mode = "classic", opts = {}) {
  const a = await openApp(browser, server, { ...opts, seed: { "mc-terms": "2026-11-01", "mc-ui-mode": mode, ...(opts.seed || {}) } });
  await ready(a.page); await clearDialogs(a.page); await SEED(a.page); return a;
}
async function privacy(page) {
  await page.locator(".tab-settings").first().click();
  const pop = page.locator(".popup-back.open").last(); await expect(pop.locator(".st-ui")).toBeAttached();
  const tab = pop.locator('[data-ux-cat="data"]'); if (await tab.count()) await tab.click();
  const card = pop.locator("[data-privacy]"); await expect(card).toBeVisible(); return card;
}
const drawInvestments = page => page.evaluate(async () => { const m = await import("/app/js/investments.js"), el = document.createElement("div"); document.body.append(el); m.Investments.render(el); await new Promise(r => setTimeout(r, 1200)); const t = el.innerText; el.remove(); return t; });
const backgroundRefresh = page => page.evaluate(async () => { (await import("/app/js/app.js")).App.refresh(); await new Promise(r => setTimeout(r, 1200)); });
const prices = page => page.evaluate(async () => (await import("/app/js/core.js")).State.data.Settings.OnlinePrices);
const coingecko = a => [...a.external].filter(h => h.includes("coingecko"));
const holdings = page => page.evaluate(async () => (await import("/app/js/core.js")).State.data.Investments.map(p => (p.Assets || []).map(x => `${x.Coin}:${x.Amount}:${x.Cost}`).join(",")));

test("TC-BRW-250 PRIV-05 CoinGecko is contacted only after the user switches crypto prices on: never on first launch, start, profile switch, Investments or background refresh; switching off stops it and is kept", async ({ browser, server }) => {
  // first launch: a new browser, no recorded choice
  const a = await openApp(browser, server), { page } = a;
  await page.waitForSelector('[name="agree"]'); await clearDialogs(page); await ready(page);
  expect(await prices(page), "no recorded choice is not consent").toBe(false);
  await SEED(page); const held = await holdings(page);
  const inv = await drawInvestments(page); await backgroundRefresh(page);                                      // Investments, background refresh
  expect(inv).toMatch(/Crypto prices are switched off/);
  await page.evaluate(async () => { const core = await import("/app/js/core.js"), first = core.State.id;       // profile switching
    if (!(await core.createProfile("SYNTH second"))) throw new Error("create");
    core.State.data.Investments.push({ Broker: "nexo", Name: "SYNTH eth", Assets: [{ Coin: "ETH", Amount: 1, Cost: 500 }], Currency: "PLN" }); await core.save();
    await core.switchTo(first); });
  await drawInvestments(page);
  await page.reload(); await ready(page); await clearDialogs(page); await drawInvestments(page); await backgroundRefresh(page);   // start
  expect(coingecko(a), "no CoinGecko request without the user's choice").toEqual([]);
  // activation
  let card = await privacy(page); await expect(card.locator('input[name="online-prices"]')).not.toBeChecked();
  await expect(card.locator("[data-prices-hint]")).toContainText("off unless you switch them on");
  await card.locator('input[name="online-prices"]').check(); await expect.poll(() => prices(page)).toBe(true); await page.keyboard.press("Escape");
  await drawInvestments(page); await expect.poll(() => coingecko(a)).toEqual(["api.coingecko.com"]);
  // withdrawal
  card = await privacy(page); await card.locator('input[name="online-prices"]').uncheck(); await expect.poll(() => prices(page)).toBe(false); await page.keyboard.press("Escape");
  a.external.clear();
  await drawInvestments(page); await backgroundRefresh(page);
  await page.reload(); await ready(page); await clearDialogs(page);
  expect(await prices(page), "the withdrawal is kept").toBe(false);
  const inv2 = await drawInvestments(page); await backgroundRefresh(page);
  expect(coingecko(a), "no request after switching off").toEqual([]);
  expect(inv2).toMatch(/Crypto prices (are not updated|are switched off)/);
  expect(await holdings(page), "the holdings are unchanged").toEqual(held);
  expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-251 PRIV-01 when the browser refuses to delete the recovery copies, no success is shown: the user is told how many are left and can try again; success only once they are gone; the other profile's copies stay", async ({ browser, server }) => {
  const a = await existing(browser, server, "modern"), { page } = a;
  const first = await page.evaluate(async () => (await import("/app/js/core.js")).State.id);
  await page.evaluate(async () => { const core = await import("/app/js/core.js"); if (!(await core.createProfile("SYNTH doomed"))) throw new Error("create");
    core.State.data.Expenses.push({ Id: "x", Date: "2026-11-04T00:00:00", Amount: 9, Category: "Food & groceries", Description: "SYNTH doomed", Essential: true }); await core.save(); (await import("/app/js/app.js")).App.rebuild(); });
  const doomed = await page.evaluate(async () => (await import("/app/js/core.js")).State.id);
  const othersBefore = (await recoveryRecords(page)).filter(r => r.profileId === first).length;
  // the browser refuses to delete recovery records (as with a storage error); everything else works
  await page.evaluate(() => { const del = IDBObjectStore.prototype.delete; window.__refuse = true;
    IDBObjectStore.prototype.delete = function (...k) { if (this.name === "recovery" && window.__refuse) throw new DOMException("SYNTH refused", "UnknownError"); return del.apply(this, k); }; });
  const card = await privacy(page); await card.locator('[data-pv="delete"]').click();
  await page.locator(".pv-win").last().locator('[data-x="profile"]').click();
  const q = page.locator(".popup-back.open").last(); await q.locator('input[name="copies"]').check(); await q.locator("[data-go]").click();
  let box = page.locator(".popup-back.open .box").last();
  await expect(box).toContainText("Recovery copies not deleted"); await expect(box).toContainText('"SYNTH doomed" was deleted, but its recovery copies could not be deleted: 1 still in this browser');
  const toastText = () => page.evaluate(() => document.getElementById("toast")?.textContent || "");
  expect(await toastText(), "no success message").not.toContain("recovery copies deleted");
  await box.getByRole("button", { name: "Try again" }).click();                                                // still refused: asked again, still no success
  box = page.locator(".popup-back.open .box").last(); await expect(box).toContainText("1 still in this browser");
  expect((await recoveryRecords(page)).filter(r => r.profileId === doomed).length).toBe(1); expect(await toastText()).not.toContain("recovery copies deleted");
  await page.evaluate(() => { window.__refuse = false; });
  await box.getByRole("button", { name: "Try again" }).click();
  await expect(page.locator("#toast")).toHaveText("Profile and its recovery copies deleted.");
  expect((await recoveryRecords(page)).filter(r => r.profileId === doomed), "gone after the retry").toEqual([]);
  expect((await recoveryRecords(page)).filter(r => r.profileId === first).length, "the other profile's copies stay").toBe(othersBefore);
  expect(a.errors.filter(e => !e.includes("SYNTH refused")), "only the injected refusal was reported").toEqual([]); await a.context.close();
});

test("TC-BRW-252 PRIV-02 a tab opened while everything is being deleted waits and then starts empty (it cannot save the deleted data again); without Web Locks deleting everything is not offered", async ({ browser, server }) => {
  const a = await existing(browser, server, "classic"), { page } = a;
  const erasing = page.evaluate(async () => (await import("/app/js/core.js")).eraseAllLocalData({ onLocked: () => new Promise(r => { window.__go = r; }) }));
  await page.waitForFunction(() => !!window.__go);                       // the deletion holds exclusive access now
  const late = await a.context.newPage(); await late.goto(server.url + "/app/"); await late.waitForTimeout(1500);
  const lateState = () => late.evaluate(async () => (await import("/app/js/core.js")).State.storage.state);
  expect(await lateState(), "the new tab waits before it opens the storage").toBe("starting");
  await page.evaluate(() => window.__go());
  expect((await erasing).ok).toBe(true);
  await expect.poll(lateState).toBe("ready"); await late.waitForTimeout(1000);
  const text = await late.evaluate(async () => { const db = await import("/app/js/db.js"); return (await db.getEntries("profiles")).value.map(([, v]) => v.text).join(""); });
  expect(text, "the deleted data did not come back").not.toContain("SYNTH-PRIVACY");
  expect(a.errors).toEqual([]); await a.context.close();

  // a browser without Web Locks
  const b = await openApp(browser, server, { goto: false, seed: { "mc-terms": "2026-11-01", "mc-ui-mode": "classic" } });
  await b.context.addInitScript(() => Object.defineProperty(Navigator.prototype, "locks", { get: () => undefined, configurable: true }));
  await b.page.goto(server.url + "/app/"); await ready(b.page); await clearDialogs(b.page); await SEED(b.page);
  const card = await privacy(b.page); await card.locator('[data-pv="delete"]').click();
  const pick = b.page.locator(".pv-win").last(); await expect(pick.locator('[data-x="profile"]')).toBeEnabled();   // single profiles can still be deleted
  await expect(pick.locator('[data-x="all"]'), "not offered in this browser").toHaveCount(0);
  await expect(pick.locator('[data-unsupported][data-why="unsupported"]')).toContainText("cannot make sure that MoneyCompass is not open in another tab");
  await pick.locator("[data-close]").first().click();
  await b.page.evaluate(async () => { (await import("/app/js/privacy.js")).openEraseAll(); });   // the dialog itself still refuses when opened directly
  const w = b.page.locator(".pv-win").last(); await expect(w.locator("[data-unsupported]")).toContainText("cannot make sure that MoneyCompass is not open in another tab");
  await w.locator('input[name="sure"]').check(); await w.locator('input[name="word"]').fill("DELETE");
  await expect(w.locator("[data-go]"), "not available in this browser").toBeDisabled();
  expect(b.errors).toEqual([]); await b.context.close();
});

test("TC-BRW-253 PRIV-03 deleting everything with the offline copy removes MoneyCompass's own service worker and cache only: another service worker and other caches of the same site stay", async ({ browser, server }) => {
  await server.ctl("rule", { match: "/other/sw.js", status: 200, type: "text/javascript", body: "self.addEventListener('fetch', () => {});" });
  const a = await existing(browser, server, "classic", { sw: "allow" }), { page } = a;
  const appCaches = await page.evaluate(async () => { await navigator.serviceWorker.ready;
    await navigator.serviceWorker.register("/other/sw.js", { scope: "/other/" });
    for (const n of ["otherapp-v1", "moneycompass-notes"]) await (await caches.open(n)).put("/other/x", new Response("SYNTH keep"));
    return (await caches.keys()).filter(n => /^moneycompass-v\d+$/.test(n)); });
  expect(appCaches.length, "MoneyCompass's offline copy is there").toBe(1);
  const before = await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).map(r => r.scope).sort());
  expect(before).toEqual([server.url + "/app/", server.url + "/other/"]);
  const r = await page.evaluate(async () => (await import("/app/js/core.js")).eraseAllLocalData({ appFiles: true }));
  expect(r.ok).toBe(true);
  expect(r.appFiles).toEqual({ caches: appCaches, registrations: [server.url + "/app/"] });
  const after = await page.evaluate(async () => ({ regs: (await navigator.serviceWorker.getRegistrations()).map(x => x.scope), caches: (await caches.keys()).sort(),
    kept: await (await (await caches.open("otherapp-v1")).match("/other/x"))?.text() }));
  expect(after.regs, "the other service worker stays").toEqual([server.url + "/other/"]);
  expect(after.caches, "the other caches stay, also one whose name starts like MoneyCompass's").toEqual(["moneycompass-notes", "otherapp-v1"]);
  expect(after.kept).toBe("SYNTH keep");
  await server.reset();
  expect(a.errors).toEqual([]); await a.context.close();
});

// ---------------------------------------------------------------- final deletion safety (Rev2)
test("TC-BRW-254 Build 317 against Build 318 with the REAL files of both builds: on the normal update path 318 does not start next to an open 317 tab; where it does (no service worker, hard reload), deleting everything is not offered, nothing is deleted, no success is shown, the old tab with a pending change keeps working and unrelated data stays", async () => {
  test.setTimeout(180000);   // a new test: two builds are extracted and three disposable browser contexts run in a separate process
  const { execFileSync } = await import("node:child_process"), { readFileSync: read } = await import("node:fs");
  const out = "tests/.artifacts/cross-version-erase.json";
  const { existsSync, rmSync } = await import("node:fs"); rmSync(out, { force: true });   // never read a result left by an earlier run
  let code = 0, err = ""; try { execFileSync(process.execPath, ["tests/compat/cross-version-erase.mjs", "--out", out], { stdio: "pipe", timeout: 170000 }); } catch (e) { code = e.status ?? 1; err = String(e.stderr || e.message || ""); }
  if (!existsSync(out)) throw new Error(`tests/compat/cross-version-erase.mjs wrote no result (exit ${code}): ${err.slice(-2000)}`);   // show WHY (first CI run on Linux: hidden)
  const r = JSON.parse(read(out, "utf8"));
  expect(r.old.rev).toBe("2c8a5a1");
  for (const [name, s] of Object.entries(r.scenarios)) expect(s.verdict, name).toMatch(/^PASS/);
  const S1 = r.scenarios.S1_noServiceWorker_pendingChange, S2 = r.scenarios.S2_hardReloadBypass_newChangeAfterErase;
  for (const s of [S1, S2]) {
    expect([s.oldTabBuild, s.newTabBuild]).toEqual([317, 318]);
    expect(s.erase.offered, "no Delete everything button at all").toBe(false); expect(s.erase.pickText.join(" ")).toContain("not available in this version"); expect(s.erase.clicked).toBe(false);
    expect(s.findings).toMatchObject({ deletionPerformed: false, successMessageShown: false, deletedRecordsRecreated: false, unrelatedDataKept: true, dataUnchangedWhenNotDeleted: true });
    expect(s.log.errors).toEqual([]);
  }
  expect(S1.afterOldSave.profiles.filter(p => p.synthetic).length, "the old tab's data is still there").toBe(2);
  expect(code).toBe(0);
});

test("TC-BRW-255 a page whose lock request fails does not open the data (it says why and offers a reload) while a normal page of the same browser works; nothing is written by the failed page", async ({ browser, server }) => {
  const a = await openApp(browser, server, { seed: { "mc-terms": "2026-11-01", "mc-ui-mode": "classic" } });
  await ready(a.page); await clearDialogs(a.page); await SEED(a.page);
  const id = await a.page.evaluate(async () => (await import("/app/js/core.js")).State.id);
  const bad = await a.context.newPage(); const errors = []; bad.on("pageerror", e => errors.push(e.message));
  await bad.addInitScript(() => { const real = navigator.locks.request.bind(navigator.locks);
    navigator.locks.request = (name, ...rest) => name === "mc-access" ? Promise.reject(new DOMException("SYNTH refused", "AbortError")) : real(name, ...rest); });
  await bad.goto(server.url + "/app/");
  await expect(bad.locator("body")).toContainText("could not coordinate with its other open pages");
  await expect(bad.locator('[data-bv="reload"]')).toBeVisible();
  expect(await bad.evaluate(async () => { const c = await import("/app/js/core.js"); return [c.State.storage.state, c.State.storage.reason, c.State.id, c.eraseAllUnavailable()]; })).toEqual(["failed", "coordination", "", "coordination"]);
  const text = await a.page.evaluate(async id => { const db = await import("/app/js/db.js"); return (await db.getOne("profiles", id)).value.text; }, id);
  expect(text).toContain("SYNTH-PRIVACY groceries");
  await a.page.evaluate(async () => { const c = await import("/app/js/core.js"); c.State.data.Expenses.push({ Id: "pv2", Date: "2026-11-04T00:00:00", Amount: 1, Category: "Food & groceries", Description: "SYNTH-PRIVACY still works", Essential: true }); if (!(await c.save())) throw new Error("save"); });
  expect(await a.page.evaluate(async () => (await import("/app/js/core.js")).State.storage.state)).toBe("ready");
  expect(errors).toEqual([]); expect(a.errors).toEqual([]); await a.context.close();
});
