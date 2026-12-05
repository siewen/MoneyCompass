// MC-RATES-02 Rev2 (§5): the EXPANDED banking dataset in a real Chromium page (free tier, synthetic profile, loopback server; the Pro
// licence is neither needed nor bypassed: TC-BRW-018 stays blocked). The dataset is the frozen copy of the Rev2 live run
// (tests/fixtures/rates/live-dataset-2026-12-03-rev2.json, 12 institutions with official sources, savings rules completed from the
// banks' promotion rules where the documents settle every material fact). The page clock is FIXED, so "current", "aging" and
// "stale" do not depend on the day the test runs. The checks read what the app itself computed in the page (its own rates.js
// module, the same one every screen uses) and what it renders.
import { test, expect, openApp, clearDialogs, goTab, mainText } from "./support.mjs";

const GENERATED = Date.parse("2026-12-03T16:29:05.319Z"), H = 3600_000, FILE = "rates/live-dataset-2026-12-03-rev2.json";
async function appAt(browser, server, at) {
  const a = await openApp(browser, server, { lang: "en", goto: false });
  await server.ctl("swap", { path: "/app/rates.json", file: FILE });
  await a.page.clock.setFixedTime(new Date(at));
  await a.page.goto(server.url + "/app/"); await a.page.waitForSelector('[name="agree"]'); await clearDialogs(a.page); await a.page.waitForSelector("#tabs [data-tab]");
  await a.page.waitForFunction(async () => (await import("/app/js/rates.js")).Rates.data.OfferMeta !== null, null, { timeout: 15000 });
  await goTab(a.page, "overview"); return a;
}
/** What the app's own rates module decided, read inside the page. */
const state = page => page.evaluate(async () => {
  const { Rates } = await import("/app/js/rates.js");
  const pick = o => ({ Id: o.Id, Bank: o.Bank, Type: o.Type, Rate: o.Rate, Url: o.Url, SourceUrl: o.SourceUrl, Status: o.Status, Current: o.Current, Caveats: o.Caveats, Missing: o.Missing });
  return { savings: Rates.savings.map(pick), deposits: Rates.deposits.map(pick), excluded: Rates.excluded, best: Rates.bestOffer()?.Id ?? null, banks: Rates.bankCount,
    loans: (Rates.data.Offers || []).filter(o => String(o.Type).startsWith("loan-")).map(o => ({ Id: o.Id, SourceClass: o.SourceClass, Verification: o.Verification })) };
});
const card = page => page.locator(".ovc", { hasText: /Compare Offers/ }).first();

test("TC-BRW-120 expanded dataset, 3 h after verification: savings and deposits load, only complete official offers are compared, each with its official link", async ({ browser, server }) => {
  const a = await appAt(browser, server, GENERATED + 3 * H), s = await state(a.page);
  // savings: exactly the three records whose promotion rules settled every material fact (MC-RATES-02 Rev2 §1)
  expect(s.savings.map(o => o.Id).sort()).toEqual(["alior-bank-konto-max-oszczednosciowe-savings", "bank-pekao-konto-oszczednosciowe-savings", "ing-bank-slaski-otwarte-konto-oszczednosciowe-bonus-savings"]);
  expect(s.deposits.length).toBe(22);
  expect([...new Set(s.deposits.map(o => o.Bank))].sort()).toEqual(["Inbank", "Toyota Bank"]);
  for (const o of [...s.savings, ...s.deposits]) {
    expect(o.Status).toBe("current"); expect(o.Current).toBe(true);
    expect(o.Url).toMatch(/^https:\/\//); expect(o.Url).toBe(o.SourceUrl);          // the official page the record was read from
    expect(o.Url).not.toMatch(/rankomat|totalmoney/);
  }
  expect(s.best).toBe("bank-pekao-konto-oszczednosciowe-savings");
  const t = await card(a.page).innerText();
  expect(t).toContain("Highest Verified Rate"); expect(t).toMatch(/\b6(?:[.,]00)?\s?% p\.a\./); expect(t).toContain("Bank Pekao");
  expect(await mainText(a.page)).not.toMatch(/Best Available Offer|All rates are live/);
  expect(a.errors).toEqual([]); await server.reset(); await a.context.close();
});

test("TC-BRW-121 excluded records keep their reasons; eligibility omissions stay visible; ranking records never enter a comparison", async ({ browser, server }) => {
  const a = await appAt(browser, server, GENERATED + 3 * H), s = await state(a.page), ex = id => s.excluded.find(x => x.Id === id);
  expect(ex("velobank-elastyczne-konto-oszczednosciowe-nowi-klienci-savings").Reasons).toContain("missing complete conditions of the promotional rate");
  expect(ex("toyota-bank-indeksowane-konto-oszczednosciowe-savings").Reasons).toEqual(["missing eligibility (who may open it)"]);
  expect(ex("pko-bank-polski-konto-oszczednosciowe-plus-savings").Reasons).toEqual(["missing account requirement"]);
  expect(ex("bank-millennium-konto-oszczednosciowe-profit-savings").Reasons).toEqual(["missing standard rate after the promotion"]);
  expect(ex("volkswagen-bank-plus-konto-oszczednosciowe-savings").Reasons).toEqual(["missing standard rate after the promotion"]);
  // §2: a FIXED-rate promotional deposit with partly read terms is not compared (it was the "best offer" before Rev2)
  expect(ex("bank-pocztowy-promocyjna-lokata-na-dzien-dobry-ii-deposit-5m").Reasons).toContain("missing complete conditions of the promotion");
  for (const x of s.excluded.filter(x => x.Source === "official" && x.Type === "deposit" && /nowe-srodki/.test(x.Id))) expect(x.Reasons.length).toBeGreaterThan(0);
  // every ranking record is excluded as unverified and none is in a comparison (O-05)
  const sec = s.excluded.filter(x => x.Source === "secondary");
  expect(sec.length).toBeGreaterThan(0); for (const x of sec) expect(x.Reasons).toContain("unverified");
  const compared = new Set([...s.savings, ...s.deposits].map(o => o.Id));
  for (const x of sec) expect(compared.has(x.Id)).toBe(false);
  // a comparable offer whose page leaves a fact open shows it as a caveat (never read as "no restriction")
  expect(s.deposits.find(o => o.Bank === "Toyota Bank").Caveats).toEqual(expect.arrayContaining(["new-customer requirement", "new-funds requirement"]));
  expect(s.savings.find(o => o.Bank === "Bank Pekao").Caveats).toEqual([]);
  // loans: the dataset has no verified loan record, so no loan is offered as comparable
  expect(s.loans.every(o => o.Verification !== "verified")).toBe(true);
  expect(a.errors).toEqual([]); await server.reset(); await a.context.close();
});

test("TC-BRW-122 aging (40 h) and stale (80 h): aging offers stay listed with a warning but are never the best; stale offers are not compared and the page says why", async ({ browser, server }) => {
  const a = await appAt(browser, server, GENERATED + 40 * H), s = await state(a.page);
  expect(s.savings.length + s.deposits.length).toBe(25);
  for (const o of [...s.savings, ...s.deposits]) { expect(o.Status).toBe("aging"); expect(o.Current).toBe(false); }
  expect(s.best).toBeNull();                                                                                  // O-07
  expect(await card(a.page).innerText()).not.toMatch(/\b6(?:[.,]00)?\s?% p\.a\./);
  await a.context.close();
  const b = await appAt(browser, server, GENERATED + 80 * H), t = await state(b.page);
  expect(t.savings).toEqual([]); expect(t.deposits).toEqual([]);
  expect(t.excluded.filter(x => x.Source === "official").every(x => x.Status === "stale" || x.Status === "expired")).toBe(true);
  expect(await card(b.page).innerText()).toContain("No current verified offers");
  await goTab(b.page, "portfolio"); await clearDialogs(b.page, 3);
  expect(await mainText(b.page)).toContain("No verified bank offers are available right now, so nothing is compared.");
  expect(b.errors).toEqual([]); await server.reset(); await b.context.close();
});
