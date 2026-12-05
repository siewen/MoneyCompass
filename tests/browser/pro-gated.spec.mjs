// Checks that need a Pro licence. The licence is NEVER bypassed: without MC_TEST_LICENCE_KEY (supplied by the owner) these are skipped as BLOCKED[OWNER_LICENCE_KEY_REQUIRED]
// and reported as such by the gate. THESE CHECKS HAVE NOT BEEN EXECUTED in MC-TEST-01 (no key was available); treat them as UNVERIFIED until run with a key.
//
// Review note (MC-TG correction C): what was and was not verified about TC-BRW-018 without a key
//   verified without a key  : the tab id "savings" is the Compare Offers tab (main.js NAMES: savings -> "Compare Offers", portfolio -> "My Savings");
//                             for a free user that tab shows the locked page "Compare offers is part of MoneyCompass Pro" (observed in Chromium, no licence bypass).
//   NOT verified            : the Pro page itself. Its content words come from the Rev2 evidence (workflows-2-result.json, W12: "Recommended Offer", "Annual Return After Tax").
// The test therefore proves it is on the right page BEFORE it asserts anything about verification dates, and uses different messages for
// "precondition failed" (a test or environment problem, never a known defect) and "RATES-025" (the defect).
import { test, expect, startFresh, goTab, clearDialogs, licenceKey } from "./support.mjs";

const VERIFIED_DATE = /(verified|checked|updated|valid as of|zweryfikowan\w*|sprawdzon\w*|aktualizacj\w*)[^\n]{0,60}(\d{4}-\d{2}-\d{2}|\d{1,2}[.\/ ]\d{1,2}[.\/ ]\d{4})|(\d{4}-\d{2}-\d{2}|\d{1,2}[.\/ ]\d{1,2}[.\/ ]\d{4})[^\n]{0,60}(verified|checked|updated)/i;

test("TC-BRW-018 RATES-025 the Compare Offers page states when the offers were verified (needs a Pro licence key from the owner)", async ({ browser, server }) => {
  test.skip(!licenceKey(), "BLOCKED[OWNER_LICENCE_KEY_REQUIRED]: Compare Offers is Pro-gated for a free user; set MC_TEST_LICENCE_KEY (owner-supplied). The licence is not bypassed.");
  const a = await startFresh(browser, server), { page } = a;
  await page.evaluate(async k => { const c = await import("/app/js/core.js"); await c.license.activate(k); }, licenceKey());
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3);
  await goTab(page, "savings"); await clearDialogs(page, 2); await page.waitForTimeout(1500);
  // ---- preconditions: this really is the Compare Offers page, unlocked, showing offers. A failure here is NOT the RATES-025 defect.
  const active = await page.evaluate(() => { const b = document.querySelector('#tabs [data-tab="savings"]'); return { selected: b?.getAttribute("aria-selected") === "true" || b?.classList.contains("active"), label: (b?.innerText || "").replace(/\s+/g, " ").trim() }; });
  expect(active.selected, "PRECONDITION: the savings tab is not the active tab").toBe(true);
  expect(active.label, "PRECONDITION: the active tab is not labelled Compare Offers").toMatch(/Compare Offers/i);
  const txt = await page.innerText("main");
  expect(txt, "PRECONDITION: Compare Offers is still locked (licence key not accepted)").not.toMatch(/is part of MoneyCompass Pro/i);
  expect(txt, "PRECONDITION: the page shows no offer comparison content").toMatch(/Recommended Offer|Annual Return After Tax/i);
  // ---- the check itself
  expect(VERIFIED_DATE.test(txt), "RATES-025: the Compare Offers page text names no verification date").toBe(true);
  await a.context.close();
});
