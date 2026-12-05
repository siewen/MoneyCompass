// Financial reference tests for core.js. EXPECTED VALUES ARE DERIVED INDEPENDENTLY of the code under test:
// either from the closed-form formula written out below, from a month-by-month simulation written in this file, or by hand (arithmetic shown).
// No expected value is obtained by calling the production function that is being tested.
// Assumptions of the model (documented, not defects): simple interest, actual/365 day count, 19 % tax (BELKA) on the gross interest rounded to the grosz,
// no interest capitalisation inside the period (CALC-003 is a design limitation, see audit report 09).
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
const { Calc } = core;

const near = (a, b, tol, msg) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tol, `${msg || ""} expected ${b} ±${tol}, got ${a}`);
beforeEach(async () => { resetStorage(); await core.startStorage();   // MC-DATA-01: start-up is asynchronous (was core.loadCurrent())
  core.State.data.Settings.Language = "en"; mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 2, 12) }); });
afterEach(() => mock.timers.reset());

// ---- independent references -----------------------------------------------------------------------------------------------------------
const roundGrosz = x => Math.round(x * 100) / 100;
function refInterest({ Amount: A, PeriodDays: P, PromoDays = 0, PromoRate = 0, PromoLimit = 0, StandardRate = 0, ApplyTax = true }) {
  if (!(A > 0) || !(P > 0)) return { gross: 0, net: 0 };
  const pd = Math.min(Math.max(PromoDays, 0), P), limited = PromoLimit > 0 ? Math.min(A, PromoLimit) : A;
  const gross = limited * PromoRate / 100 * pd / 365 + (A - limited) * StandardRate / 100 * pd / 365 + A * StandardRate / 100 * (P - pd) / 365;
  return { gross, net: gross - (ApplyTax ? roundGrosz(gross * 0.19) : 0) };
}
function refLoanMonths(balance, payment, annualPct) {                     // month-by-month simulation
  const r = annualPct / 1200; let n = 0;
  if (balance <= 0) return 0; if (payment <= 0) return Infinity;
  while (balance > 0.005) { balance = balance * (1 + r) - payment; n++; if (n > 20000) return Infinity; }   // cap high enough for 500 000 PLN repaid at 50 PLN/month (10 000 months)
  return n;
}

test("TC-CAL-001 savings interest: 720-point grid agrees with the independent formula to the grosz", () => {
  let n = 0;
  for (const Amount of [1, 1000, 50000, 100000, 1e7]) for (const PromoRate of [0, 2.5, 5, 8]) for (const StandardRate of [0, 1, 3.5])
    for (const PromoDays of [0, 30, 90, 365]) for (const PromoLimit of [0, 20000, 1e7]) {
      const o = { Amount, PeriodDays: 365, PromoDays, PromoRate, PromoLimit, StandardRate, ApplyTax: true }, a = Calc.savings(o), e = refInterest(o); n++;
      assert.ok(Math.abs(a.gross - e.gross) <= 0.011 && Math.abs(a.net - e.net) <= 0.011, "mismatch for " + JSON.stringify(o));
    }
  assert.equal(n, 720);
});

test("TC-CAL-002 promotional interest with a balance limit, by hand: 100 000 PLN, 5 % promo on 20 000 PLN for 90 days, 1 % otherwise, 365 days", () => {
  // promo part   20 000 × 5 % × 90/365            = 246.5753
  // over-limit   80 000 × 1 % × 90/365            = 197.2603
  // after promo 100 000 × 1 % × 275/365           = 753.4247   → gross 1 197.2603 ; tax 19 % = 227.4795 → 227.48 ; net 969.7803
  const r = Calc.savings({ Amount: 100000, PeriodDays: 365, PromoDays: 90, PromoRate: 5, PromoLimit: 20000, StandardRate: 1, ApplyTax: true });
  near(r.gross, 1197.2603, 0.0001, "gross"); near(r.tax, 227.48, 0.0001, "tax"); near(r.net, 969.7803, 0.0001, "net");
});

test("TC-CAL-003 deposit interest after tax reconciles to the grosz (hand values)", () => {
  // 10 000 × 4 % = 400.00 ; tax 76.00 ; net 324.00
  let r = Calc.savings({ Amount: 10000, PeriodDays: 365, PromoDays: 365, PromoRate: 4, ApplyTax: true });
  near(r.gross, 400, 1e-9); near(r.tax, 76, 1e-9); near(r.net, 324, 1e-9);
  // 12 345.67 × 3.7 % = 456.79 (456.7898…); tax = round(86.7899) = 86.79 ; net 369.9998… ≈ 370.00
  r = Calc.savings({ Amount: 12345.67, PeriodDays: 365, PromoDays: 365, PromoRate: 3.7, ApplyTax: true });
  near(r.gross, 456.78979, 1e-4); assert.equal(r.tax, 86.79);
});

test("TC-CAL-004 boundaries: zero principal, zero period, negative principal produce zero interest, never NaN", () => {
  for (const o of [{ Amount: 0, PeriodDays: 365, PromoRate: 5, PromoDays: 30 }, { Amount: 1000, PeriodDays: 0, PromoRate: 5, PromoDays: 30 }, { Amount: -1000, PeriodDays: 365, PromoRate: 5, PromoDays: 30 }])
    assert.deepEqual([Calc.savings(o).gross, Calc.savings(o).net], [0, 0]);
});

test("TC-CAL-005 leap-year period: 366 days uses the actual/365 convention", () => {
  near(Calc.savings({ Amount: 10000, PeriodDays: 366, PromoDays: 0, StandardRate: 5, ApplyTax: false }).gross, 10000 * 0.05 * 366 / 365, 1e-9);
});

test("TC-CAL-006 numeric strings from imported JSON are accepted as numbers", () => {
  near(Calc.savings({ Amount: 1000, PeriodDays: 365, PromoDays: 365, PromoRate: "5" }).gross, 50, 1e-9);
});

test("TC-CAL-007 CALC-002 an infinite principal does not produce NaN results", () => {
  const r = Calc.savings({ Amount: Infinity, PeriodDays: 365, PromoRate: 5, PromoDays: 30, StandardRate: 0 });
  assert.ok(!Number.isNaN(r.gross), "CALC-002: NaN gross interest for an infinite amount");
});

test("TC-CAL-008 CALC-002 a non-numeric stored rate does not produce NaN results", () => {
  const r = Calc.savings({ Amount: 1000, PeriodDays: 365, PromoDays: 90, PromoRate: "abc", StandardRate: 2 });
  assert.ok(!Number.isNaN(r.net), "CALC-002: NaN net interest for a non-numeric rate");
});

test("TC-CAL-009 loan payoff time: 100-point grid equals a month-by-month simulation", () => {
  let bad = 0, n = 0;
  for (const A of [1000, 25000, 100000, 500000]) for (const rate of [0, 3, 6, 11.5, 20]) for (const P of [50, 300, 780, 1000, 5000]) {
    n++; if (core.loanMonthsNeeded({ Remaining: A, MonthlyPayment: P, RatePercent: rate }) !== refLoanMonths(A, P, rate)) bad++;
  }
  assert.equal(n, 100); assert.equal(bad, 0, bad + " grid points differ from the simulation");
});

test("TC-CAL-010 zero-interest loan, zero payment, zero balance, interest-only payment, string inputs", () => {
  assert.equal(core.loanMonthsNeeded({ Remaining: 1200, MonthlyPayment: 100, RatePercent: 0 }), 12);
  assert.equal(core.loanMonthsNeeded({ Remaining: 1000, MonthlyPayment: 0, RatePercent: 5 }), Infinity);
  assert.equal(core.loanMonthsNeeded({ Remaining: 0, MonthlyPayment: 100, RatePercent: 5 }), 0);
  assert.equal(core.loanMonthsNeeded({ Remaining: 100000, MonthlyPayment: 1000, RatePercent: 12 }), Infinity, "1 000 per month only covers the 1 000 interest");
  assert.equal(core.loanMonthsNeeded({ Remaining: "1000", MonthlyPayment: "100", RatePercent: "0" }), 10);
});

test("TC-CAL-011 loan payoff by the closed-form annuity formula (cross-check of the simulation)", () => {
  // n = ceil( -ln(1 - r·B/P) / ln(1+r) ), r = annual/12.  B=10 000, 12 %, P=500 → r=0.01 → 22.43 → 23 months
  assert.equal(core.loanMonthsNeeded({ Remaining: 10000, MonthlyPayment: 500, RatePercent: 12 }), 23);
  assert.equal(core.loanMonthsNeeded({ Remaining: 250000, MonthlyPayment: 1800, RatePercent: 7.5 }), Math.ceil(-Math.log(1 - (0.075 / 12) * 250000 / 1800) / Math.log(1 + 0.075 / 12)));
});

test("TC-CAL-012 CALC-001 English-style thousands '1,234' is read as one thousand two hundred thirty-four", () => {
  core.State.data.Settings.Language = "en";
  assert.equal(core.num("1,234"), 1234, "CALC-001: '1,234' is read as 1.234 (1000× error)");
});

test("TC-CAL-013 number parsing: unambiguous inputs (both locales)", () => {
  const T = [["1 234,50", 1234.5], ["1.234,50", 1234.5], ["1,234.50", 1234.5], ["1234", 1234], ["0,5", 0.5], ["0.5", 0.5], ["-5", -5], ["12,5%", 12.5], ["1 000 zł", 1000]];
  for (const [s, e] of T) near(core.num(s), e, 1e-9, `num('${s}')`);
  for (const s of ["", "abc", null, undefined, "NaN", "1e999"]) assert.equal(core.num(s), null, `num(${JSON.stringify(s)}) must be null`);
});

test("TC-CAL-014 Polish decimal comma '1,234' is 1.234 (decimal comma is the Polish convention)", () => {
  core.State.data.Settings.Language = "pl";
  near(core.num("1,234"), 1.234, 1e-12);
});

test("TC-CAL-015 monthly income totals reconcile by frequency (independent arithmetic)", () => {
  // Monthly 5 000 + weekly 100 × 52/12 + every-2-weeks 200 × 26/12 + 100 EUR at 4.4 = 440 + one-time 700 (this year, counted separately)
  const mk = (id, Amount, Frequency, Currency = "PLN") => ({ Id: id, Name: id, Amount, Currency, Frequency, Date: "2026-01-05T00:00:00", Active: true });
  const d = core.normalise({ Incomes: [mk("a", 5000, "Monthly"), mk("b", 100, "Weekly"), mk("c", 200, "Every 2 weeks"), mk("d", 100, "Monthly", "EUR"), mk("e", 700, "One-time")],
    Expenses: [], Holdings: [], Settings: { Currency: "PLN", EurToPln: 4.4, UsdToPln: 4 } });
  const r = Calc.income(d);
  near(r.monthlyTotal, 5000 + 100 * 52 / 12 + 200 * 26 / 12 + 440, 1e-9, "monthly total"); near(r.oneTimeThisYear, 700, 1e-9);
  assert.equal(r.missing, false); assert.equal(r.activeSources, 4);
});

test("TC-CAL-016 monthly expense averages: essential and other per month over the latest three months", () => {
  const e = (Date, Amount, Essential) => ({ Id: Date + Amount, Date, Amount, Category: "Food", Description: "x", Essential });
  const list = [e("2026-11-03T00:00:00", 1000, true), e("2026-11-20T00:00:00", 200, false), e("2026-10-04T00:00:00", 800, true), e("2026-09-09T00:00:00", 600, true), e("2026-09-10T00:00:00", 100, false), e("2026-08-01T00:00:00", 9999, true)];
  const a = Calc.averages(list, 3);                       // (1000+800+600)/3 = 800 ; (200+100)/3 = 100 ; August is outside the latest three months
  near(a.essential, 800, 1e-9); near(a.nonEssential, 100, 1e-9); assert.equal(a.monthsUsed, 3);
});

test("TC-CAL-017 cash flow and savings rate over three complete months", () => {
  const rows = [];
  for (const [m, last] of [[9, 30], [10, 31], [11, 30]]) { for (const [day, amt, ess] of [[1, 450, true], [last, 450, true], [15, 100, false]]) rows.push({ Id: `x${m}${day}`, Date: `2026-${String(m).padStart(2, "0")}-${String(day).padStart(2, "0")}T00:00:00`, Amount: amt, Category: "Food", Description: "SYNTH", Essential: ess }); }
  const received = [9, 10, 11].map(m => ({ Id: "r" + m, Date: `2026-${String(m).padStart(2, "0")}-10T00:00:00`, Amount: 5000, Kind: "salary", Category: "Salary", Description: "SYNTH pay" }));
  const d = core.normalise({ Incomes: [], Expenses: rows, Received: received, Holdings: [], Settings: {} });
  const s = Calc.spending(d), inc = Calc.periodIncome(d);
  near(s.essential, 900, 1e-6, "essential per month"); near(s.nonEssential, 100, 1e-6, "other per month"); near(inc.perMonth, 5000, 1e-6, "income per month");
  const left = inc.perMonth - (s.essential + s.nonEssential);                        // 5000 − 1000 = 4000 → 80 %
  near(left, 4000, 1e-6); assert.equal(core.savingsRateText(left, inc.perMonth), "80%");
});

test("TC-CAL-018 CALC-010 the savings-rate text with zero income does not print Infinity or NaN", () => {
  assert.ok(!/Infinity|NaN/.test(core.savingsRateText(100, 0)), "CALC-010: " + core.savingsRateText(100, 0));
  assert.ok(!/Infinity|NaN/.test(core.savingsRateText(0, 0)), "CALC-010: " + core.savingsRateText(0, 0));
});

test("TC-CAL-019 negative cash flow gives a negative savings rate, floored in the text", () => {
  assert.equal(core.savingsRateText(-500, 5000), "-10%".replace("-", "-"));
  assert.equal(core.savingsRateText(-20000, 5000), "< −100%");
});

test("TC-CAL-020 currency conversion with known rates, including cross rates between EUR and USD", () => {
  const s = { Currency: "PLN", UsdToPln: 4, EurToPln: 4.4 };
  near(Calc.toPln(100, "EUR", s), 440, 1e-9); near(Calc.toPln(100, "USD", s), 400, 1e-9); assert.equal(Calc.toPln(100, "PLN", s), 100);
  near(Calc.toPln(100, "EUR", { Currency: "USD", UsdToPln: 4, EurToPln: 4.4 }), 110, 1e-9, "EUR→USD = 100 × 4.4 / 4");
});

test("TC-CAL-021 missing exchange rates are flagged by the aggregates", () => {
  const d = core.normalise({ Incomes: [{ Id: "u", Name: "u", Amount: 100, Currency: "USD", Frequency: "Monthly", Date: "2026-01-05T00:00:00", Active: true }],
    Holdings: [{ Id: "h", Name: "h", Amount: 100, Currency: "EUR", RatePercent: 1 }], Expenses: [], Settings: { UsdToPln: 0, EurToPln: 0 } });
  assert.equal(Calc.rateMissing("USD", d.Settings), true);
  assert.equal(Calc.income(d).missing, true); assert.equal(Calc.portfolio(d).missing, true);
});

test("TC-CAL-022 CALC-004 a conversion with a missing rate does not silently return 0", () => {
  const r = Calc.toPln(100, "USD", { Currency: "PLN", UsdToPln: 0, EurToPln: 0 });
  assert.ok(r !== 0, "CALC-004: a USD amount is converted to 0 PLN when the rate is missing");
});

test("TC-CAL-023 CALC-011 an invalid date string is not silently replaced by today's date", () => {
  const bad = core.parseDate("not-a-date");
  assert.ok(!(bad instanceof Date) || isNaN(bad) || bad.getTime() !== core.today().getTime(), "CALC-011: an invalid date silently became today");
});

test("TC-CAL-024 month-end arithmetic: the 31st rolls to the last day of shorter months, leap years included", () => {
  const d = (y, m, dd) => new Date(y, m - 1, dd);
  assert.equal(core.addMonths(d(2028, 1, 31), 1).getDate(), 29); assert.equal(core.addMonths(d(2027, 1, 31), 1).getDate(), 28);
  assert.equal(core.addMonths(d(2028, 2, 29), 12).getDate(), 28); assert.equal(core.addMonths(d(2026, 3, 31), -1).getDate(), 28);
});

test("TC-CAL-025 recurring payments: next occurrence for monthly (from the 31st), weekly, yearly (29 Feb) and one-time schedules", () => {
  const d = (y, m, dd) => new Date(y, m - 1, dd), ymd = x => [x.getFullYear(), x.getMonth() + 1, x.getDate()].join("-");
  assert.equal(ymd(Calc.nextPayment({ Date: "2026-01-31T00:00:00", Frequency: "Monthly" }, d(2026, 2, 1))), "2026-2-28");
  assert.equal(ymd(Calc.nextPayment({ Date: "2026-11-02T00:00:00", Frequency: "Weekly" }, d(2026, 11, 10))), "2026-11-16");
  assert.equal(ymd(Calc.nextPayment({ Date: "2024-02-29T00:00:00", Frequency: "Yearly" }, d(2026, 3, 1))), "2027-2-28");
  assert.equal(ymd(Calc.nextPayment({ Date: "2026-12-24T00:00:00", Frequency: "One-time" }, d(2026, 12, 1))), "2026-12-24");
  assert.equal(Calc.nextPayment({ Date: "2026-01-05T00:00:00", Frequency: "One-time" }, d(2026, 12, 1)), null);
});

test("TC-CAL-026 upcoming income forecast lists each payment in a window exactly once", () => {
  const d = core.normalise({ Incomes: [{ Id: "p", Name: "Pay", Amount: 1000, Currency: "PLN", Frequency: "Monthly", Date: "2026-01-10T00:00:00", Active: true }], Expenses: [], Holdings: [], Settings: {} });
  const list = Calc.upcoming(d, new Date(2026, 11, 1), new Date(2027, 2, 28));
  assert.deepEqual(list.map(x => core.isoDate(x.date).slice(0, 10)), ["2026-12-10", "2027-01-10", "2027-02-10", "2027-03-10"]);
});

test("TC-CAL-027 emergency fund target: (essentials + yearly/12) × months × (1 + buffer)", () => {
  const e = Calc.emergency({ MonthlyEssentials: 3000, YearlyCosts: 1200, EmergencyMonths: 6, BufferPercent: 10 });
  near(e.monthly, 3100, 1e-9); near(e.target, 3100 * 6 * 1.1, 1e-9); near(e.three, 3100 * 3 * 1.1, 1e-9);
  assert.ok(Object.values(Calc.emergency({})).every(Number.isFinite), "empty settings must give finite numbers");
});

test("TC-CAL-028 money formatting rounds to the grosz and never prints NaN", () => {
  const norm = s => s.replace(/[\s  ]/g, "");
  // ADAPTED in MC-CALC-01: a NaN amount used to be printed as "0,00 zł". The MC-CALC-01 brief forbids showing a plausible number for an
  // invalid result, so NaN is now shown as "–". The rounding expectations are unchanged.
  assert.equal(norm(core.pln(1234.5)), "1234,50zł"); assert.equal(core.pln(NaN), "–"); assert.equal(norm(core.pln(0.004)), "0,00zł"); assert.equal(norm(core.pln(0.005)), "0,01zł");
});

test("TC-CAL-029 CALC-005 netFromGross returns the net pay of a month, not the annual average (gross 20 000: month 1 differs from month 12)", () => {
  // Cumulative-withholding reference for a single employer, 2026 rules: month-1 net 13 963.78, month-12 net 10 561.78 (audit report 09, hand-derived)
  const n = core.netFromGross(20000);
  assert.ok(Math.abs(n - 13963.78) <= 1.5 || Math.abs(n - 10561.78) <= 1.5, "CALC-005: " + n + " is the annual average, matching neither month 1 nor month 12");
});

test("TC-CAL-030 netFromGross: zero gross gives 0, negative/NaN/missing gross give no number; below the threshold it matches the reference within 1.50 PLN", () => {
  // ADAPTED in MC-CALC-01: negative, NaN and missing gross used to give 0, a plausible-looking net pay. The brief forbids turning invalid
  // input into 0, so they now give null. Zero gross still gives 0, and the 4 806 reference is unchanged.
  assert.equal(core.netFromGross(0), 0); for (const g of [-5, NaN, undefined]) assert.equal(core.netFromGross(g), null);
  near(core.netFromGross(4806), 3605.4, 1.5);   // reference: gross 4 806 → social 658.92, health 373.0, tax ≈ 169 → ≈ 3 605 (audit report 09 reference table)
});
