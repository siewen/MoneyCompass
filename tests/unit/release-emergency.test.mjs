// MC-RELEASE-01: what the app says about the emergency fund when no target is set (O-11), and the monthly essential costs next to it.
// Expected values are written out by hand. Synthetic data only; the clock is fixed at 4 December 2026.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import { emergencyDash } from "../../docs/app/js/dash.js";
import { advise } from "../../docs/app/js/engine/index.js";
import { collectExtras } from "../../docs/app/js/engine/collect.js";
const { Calc, Advisor } = core;
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00`;
const H = (Amount, x = {}) => ({ Id: "h" + Math.random(), Name: "SYNTH savings", Type: "Savings account", Amount, RatePercent: 2, Safe: true, ...x });
const use = x => { const d = core.normalise(JSON.parse(JSON.stringify({ Incomes: [], Expenses: [], Received: [], Transfers: [], Holdings: [], Loans: [], Recurring: [], Budgets: [], ...x, Settings: { Currency: "PLN", Language: "en", ProfileName: "SYNTH", ...x.Settings } })));
  d.Settings.Modules = ["calendar", "loans"]; core.State.data = d; return d; };
const text = html => html.replace(/<[^>]+>/g, " ").replace(/&[a-z#0-9]+;/g, " ").replace(/\s+/g, " ");
beforeEach(async () => { resetStorage(); await core.startStorage(); core.license.current = { name: "SYNTH TEST", pro: true }; mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 4, 12) }); });
afterEach(async () => { mock.timers.reset(); core.license.current = null; await core.flush(); await new Promise(r => setTimeout(r, 10)); });

test("TC-REL-070 O-11 without a target: savings, savings that are not safe, an unknown amount and nothing at all are four different statements", () => {
  const key = x => Calc.emergencyState(use(x)).key;
  assert.equal(key({ Holdings: [H(22000)] }), "savings"); assert.equal(key({ Holdings: [H(5000, { Safe: false })] }), "unsafe"); assert.equal(key({}), "none");
  assert.equal(key({ Holdings: [H(22000)], Settings: { MonthlyEssentials: 3000, EmergencyMonths: 3, BufferPercent: 0 } }), "target");
  const d = use({ Holdings: [H(0), H(5000, { Safe: false })] }); d.Holdings[0].Amount = NaN;   // an unreadable stored amount (L-12) of SAFE savings next to unsafe savings
  assert.equal(Calc.emergencyState(d).key, "unknown", "an unknown amount is not 'none of them is safe'");
  assert.doesNotMatch(Calc.emergencyState(use({ Holdings: [H(22000)] })).text, /no emergency fund/i);
});

test("TC-REL-071 O-11 the emergency page without a target shows no completion, no date and no rating; with a target it does", () => {
  const E = [9, 10, 11].flatMap(m => [2, 25].map(x => ({ Id: `e${m}${x}`, Date: iso(2026, m, x), Amount: 1500, Category: "Food & groceries", Essential: true }))), inc = [{ Id: "i", Name: "SYNTH", Type: "Salary", Amount: 8000, Currency: "PLN", Frequency: "Monthly", Date: iso(2026, 11, 28), Active: true }];
  const html = s => { const r = emergencyDash(use({ Expenses: E, Incomes: inc, Holdings: [H(4500)], Settings: s })); return text(typeof r === "string" ? r : Object.values(r).join(" ")); };
  const none = html({}), set = html({ MonthlyEssentials: 3000, EmergencyMonths: 3, BufferPercent: 0 });
  for (const bad of [/\b0 ?%/, /\d ?% complete/, /Covered\b/, /Fund health rating/, /pace is on track/]) assert.doesNotMatch(none, bad, "without a target: " + bad);
  assert.match(none, /Not set/); assert.match(set, /\b50%/); assert.match(set, /9 000,00|9 000,00/);   // 3 × 3 000 = 9 000, 4 500 saved = 50 %
});

test("TC-REL-072 the monthly essential costs per category add up to the essential spending used everywhere else", () => {
  const E = [9, 10, 11].flatMap(m => [{ Id: "a" + m, Date: iso(2026, m, 2), Amount: 900, Category: "Food & groceries", Essential: true }, { Id: "b" + m, Date: iso(2026, m, 25), Amount: 300, Category: "Car & fuel", Essential: true },
    { Id: "c" + m, Date: iso(2026, m, 26), Amount: 200, Category: "Food & groceries", Essential: false }]);
  const d = use({ Expenses: E }), by = Object.fromEntries(Advisor.essentialByCategory(d).map(c => [c.category, Math.round(c.perMonth * 100) / 100]));
  assert.deepEqual(by, { "Food & groceries": 900, "Car & fuel": 300 }); assert.equal(Math.round(Calc.spending(d).essential * 100) / 100, 1200);   // what the user marked as essential, not what the category usually is
});

test("TC-REL-035 FR-03 a promotion without a rate after it: the advisors say that the rate was not entered, not 'then 0%', and state no loss; with the rate they calculate it", () => {
  const say = RateAfter => { const d = use({ Holdings: [H(12000, { RatePercent: 4, PromoEnd: iso(2026, 12, 13), ...(RateAfter === undefined ? {} : { RateAfter }) })] });
    return advise({ has: true, income: 0, spending: 0, left: 0, safe: 12000, total: 12000, months: 3, loans: [], ...collectExtras(d) }, () => true).states.find(x => /^promo-ending-/.test(x.id)); };
  for (const none of [undefined, null, ""]) { const s = say(none); assert.match(s.text, /pays 4% for only 9 more days\. You have not entered the rate after that\./); assert.doesNotMatch(s.text + s.doNothing, /\b0%|less per year on this money/); assert.equal(s.annualImpact, 0); }
  const s = say(1); assert.match(s.text, /then 1%/); assert.equal(Math.round(s.annualImpact * 100) / 100, 291.6);   // 12 000 × 3 % = 360, less 19 % tax
  assert.match(say(0).text, /then 0%/, "a 0 that was entered stays a 0");
});
