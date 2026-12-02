// Checks that need a Pro licence. The licence is NEVER bypassed: without MC_TEST_LICENCE_KEY (supplied by the owner) these are skipped as BLOCKED
// and reported as such by the gate. THESE CHECKS HAVE NOT BEEN EXECUTED in MC-TEST-01 (no key was available); treat them as unverified until run.
import { test, expect, startFresh, goTab, clearDialogs, licenceKey } from "./support.mjs";

test("TC-BRW-018 RATES-025 the Compare Offers page states when the offers were verified (needs a Pro licence key from the owner)", async ({ browser, server }) => {
  test.skip(!licenceKey(), "BLOCKED: Compare Offers is Pro-gated for a free user; set MC_TEST_LICENCE_KEY (owner-supplied). The licence is not bypassed.");
  const a = await startFresh(browser, server), { page } = a;
  await page.evaluate(async k => { const c = await import("/app/js/core.js"); await c.license.activate(k); }, licenceKey());
  await page.reload(); await page.waitForSelector("#tabs [data-tab]"); await clearDialogs(page, 3); await goTab(page, "savings"); await page.waitForTimeout(1500);
  const txt = await page.innerText("main");
  expect(/verified|checked|updated|sprawdzono|zweryfikowano|aktualiz/i.test(txt), "RATES-025: the Compare Offers page text names no verification date").toBe(true); await a.context.close();
});
