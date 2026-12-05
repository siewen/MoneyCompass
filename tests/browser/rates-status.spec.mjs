// MC-RATES-01: how verified bank offers and their age are shown (free tier, synthetic profile, loopback server). The dataset is the frozen
// copy of the 2026-12-03 live run (tests/fixtures/rates/live-dataset-2026-12-03.json); the page clock is FIXED so "current", "aging"
// and "stale" do not depend on the day the test runs. Only Date is fixed; timers run normally.
import { test, expect, openApp, clearDialogs, goTab, mainText } from "./support.mjs";

const VERIFIED = Date.parse("2026-12-03T09:16:06.201Z"), H = 3600_000;
async function appAt(browser, server, at, lang = "en") {
  const a = await openApp(browser, server, { lang, goto: false });
  await server.ctl("swap", { path: "/app/rates.json", file: "rates/live-dataset-2026-12-03.json" });
  await a.page.clock.setFixedTime(new Date(at));
  await a.page.goto(server.url + "/app/"); await a.page.waitForSelector('[name="agree"]'); await clearDialogs(a.page); await a.page.waitForSelector("#tabs [data-tab]");
  await a.page.waitForFunction(async () => (await import("/app/js/rates.js")).Rates.data.OfferMeta !== null, null, { timeout: 15000 });
  await goTab(a.page, "overview"); return a;
}
const card = page => page.locator(".ovc", { hasText: /Compare Offers|Porównaj oferty/ }).first();

test("TC-BRW-102 overview: the highest offer is labelled as the highest VERIFIED rate, with its verification date (never 'Best Available Offer')", async ({ browser, server }) => {
  const a = await appAt(browser, server, VERIFIED + 3 * H), t = await card(a.page).innerText();
  expect(t).toContain("Highest Verified Rate"); expect(t).toMatch(/4[.,]6\s?%/); expect(t).toContain("Toyota Bank"); expect(t).toMatch(/Verified \S*2026|Verified \d/);
  expect(await mainText(a.page)).not.toMatch(/Best Available Offer|All rates are live/);
  expect(a.errors).toEqual([]); await server.reset(); await a.context.close();
});

test("TC-BRW-103 overview in Polish: the same facts in Polish", async ({ browser, server }) => {
  const a = await appAt(browser, server, VERIFIED + 3 * H, "pl"), t = await card(a.page).innerText();
  expect(t).toContain("Najwyższe sprawdzone oprocentowanie"); expect(t).toContain("Sprawdzono"); expect(t).not.toMatch(/Najlepsza dostępna oferta/);
  expect(a.errors).toEqual([]); await server.reset(); await a.context.close();
});

test("TC-BRW-104 more than 72 hours after the last verification no offer is shown as available, and the Savings page says why", async ({ browser, server }) => {
  const a = await appAt(browser, server, VERIFIED + 80 * H), t = await card(a.page).innerText();
  expect(t).toContain("No current verified offers"); expect(t).not.toMatch(/\d[.,]\d\d\s*p\.a\./);
  await goTab(a.page, "portfolio"); await clearDialogs(a.page, 3);
  expect(await mainText(a.page)).toContain("No verified bank offers are available right now, so nothing is compared.");
  expect(a.errors).toEqual([]); await server.reset(); await a.context.close();
});
