// MC-CALC-01: typed numbers in the real app (free tier, synthetic profile, loopback server). An unreadable or ambiguous number is marked
// on the field with an explanation, and nothing is saved from it; a readable one is saved with the value the screen language means.
import { test, expect, startFresh, goTab, BAD_TEXT, mainText, pickCategory } from "./support.mjs";

async function expenseDialog(page) {
  await goTab(page, "expenses");
  // an empty page starts with the "Set up your expenses" choice (a panel in the page since MC-RELEASE-01, FR-18): its first button adds an expense (EN / PL)
  await page.locator('[data-setup="expenses"]').getByRole("button", { name: /^(Add an expense|Dodaj wydatek)/ }).first().click();
  const pop = page.locator(".popup-back.open").last();
  await expect(pop.locator('[name="amount"]')).toBeFocused({ timeout: 5000 }); await pickCategory(pop);   // so that only the number decides in these tests
  return pop;
}
const expenses = page => page.evaluate(async () => (await import("/app/js/core.js")).State.data.Expenses.map(e => e.Amount));

test("TC-BRW-110 Polish: '1.234' is marked as unclear and not saved; '1 234,50' is saved as 1234.5", async ({ browser, server }) => {
  const a = await startFresh(browser, server, { lang: "pl" });
  const pop = await expenseDialog(a.page), amount = pop.locator('[name="amount"]');
  await amount.fill("1.234"); await pop.locator('[name="description"]').fill("SYNTH TEST");
  await expect(amount).toHaveAttribute("aria-invalid", "true");
  const note = pop.locator(".num-err"); await expect(note).toContainText("niejednoznaczne"); await expect(note).toContainText("1234");
  await pop.locator('button[data-action="add-expense"]').click(); await a.page.waitForTimeout(400);
  expect(await expenses(a.page)).toEqual([]);
  await amount.fill("1 234,50"); await expect(amount).not.toHaveAttribute("aria-invalid", "true"); await expect(pop.locator(".num-err")).toHaveCount(0);
  await pop.locator('button[data-action="add-expense"]').click(); await a.page.waitForTimeout(500);
  expect(await expenses(a.page)).toEqual([1234.5]);
  expect(await mainText(a.page)).not.toMatch(BAD_TEXT); expect(a.errors).toEqual([]); await a.context.close();
});

test("TC-BRW-111 English: '1,234' is read as 1234 and '12abc' cannot be saved (no 0 is stored)", async ({ browser, server }) => {
  const a = await startFresh(browser, server, { lang: "en" });
  let pop = await expenseDialog(a.page);
  await pop.locator('[name="amount"]').fill("12abc"); await pop.locator('[name="description"]').fill("SYNTH BAD");
  await expect(pop.locator(".num-err")).toContainText("not a number");
  await pop.locator('button[data-action="add-expense"]').click(); await a.page.waitForTimeout(400);
  expect(await expenses(a.page)).toEqual([]);
  await pop.locator('[name="amount"]').fill("1,234"); await pop.locator('[name="description"]').fill("SYNTH GOOD");
  await pop.locator('button[data-action="add-expense"]').click(); await a.page.waitForTimeout(500);
  expect(await expenses(a.page)).toEqual([1234]);
  expect(a.errors).toEqual([]); await a.context.close();
});
