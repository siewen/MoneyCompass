// MC-CALC-01 regression tests: number reading, dates, currency, savings rate, deposits, emergency fund, goals, loans and overpayment,
// empty-profile scores and the monthly net pay. EXPECTED VALUES ARE INDEPENDENT of the code under test: they are written out by hand
// (the arithmetic is shown) or come from a reference written in this file (closed-form annuity, month-by-month simulation).
// No expected value is obtained by calling the production function under test. Synthetic data only.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as debts from "../../docs/app/js/debts.js";
import { budgetDash, loansDash } from "../../docs/app/js/dash.js";
const { Calc } = core;

const near = (a, b, tol, msg) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tol, `${msg || ""} expected ${b} ±${tol}, got ${a}`);
const setLang = l => { core.State.data.Settings.Language = l; };
beforeEach(async () => { resetStorage(); await core.startStorage(); setLang("en"); mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 2, 12) }); });
afterEach(async () => { mock.timers.reset(); await core.flush(); await new Promise(r => setTimeout(r, 10)); });   // let a save finish before the next test resets storage

// ---------------------------------------------------------------- numbers (MC-CALC-01 numeric input policy, CALC-001)

test("TC-CAL-031 English number format: comma groups thousands, dot is the decimal mark", () => {
  setLang("en");
  const cases = [["1,234", 1234], ["1,234.56", 1234.56], ["1,234,567", 1234567], ["1.234", 1.234], ["12.5", 12.5], ["0.125", 0.125],
    ["12,5", 12.5], ["1234,57", 1234.57], ["-1,234.5", -1234.5], ["1 234.5", 1234.5], ["5%", 5], ["250 zł", 250], ["007", 7], ["0", 0]];
  for (const [t, want] of cases) assert.equal(core.num(t), want, `en '${t}'`);
});

test("TC-CAL-032 Polish number format: comma is the decimal mark, spaces and dots group thousands; a lone dot before 3 digits is ambiguous", () => {
  setLang("pl");
  const cases = [["1,234", 1.234], ["1 234,50", 1234.5], ["1 234,50 zł", 1234.5], ["1 234", 1234], ["1.234,56", 1234.56], ["1.234.567", 1234567],
    ["12.5", 12.5], ["0.125", 0.125], ["1234.567", 1234.567], ["−5,5", -5.5], [",5", 0.5], ["12 345 678,9", 12345678.9]];
  for (const [t, want] of cases) assert.equal(core.num(t), want, `pl '${t}'`);
  for (const t of ["1.234", "12.345", "999.999"]) {
    assert.equal(core.num(t), null, `pl '${t}' must not be guessed`);
    assert.equal(core.readNumber(t).status, "ambiguous", `pl '${t}' is reported as ambiguous`);
  }
});

test("TC-CAL-033 invalid, non-finite and implausibly large inputs are rejected (null), never turned into 0", () => {
  for (const l of ["en", "pl"]) {
    setLang(l);
    for (const t of ["abc", "1e5", "Infinity", "-Infinity", "NaN", "1 2", "1,,2", "1.", "12-3", "1,23,456", "1.234,5.6", "9999999999999", "0x10"]) {
      assert.equal(core.num(t), null, `${l} '${t}'`); assert.equal(core.readNumber(t).status, "invalid", `${l} '${t}' status`);
    }
    for (const t of ["", "   ", null, undefined]) { assert.equal(core.num(t), null); assert.equal(core.readNumber(t).status, "empty"); }
    for (const v of [NaN, Infinity, -Infinity]) assert.equal(core.num(v), null, `${l} number ${v}`);
    assert.equal(core.num(42.5), 42.5);
  }
});

test("TC-CAL-034 machine-written files (broker/crypto exports) are read with the dot decimal regardless of the screen language", () => {
  setLang("pl");
  assert.equal(core.num("123.456", "data"), 123.456); assert.equal(core.num("0.12345678", "data"), 0.12345678);
  assert.equal(core.num("1,234.5", "data"), 1234.5); assert.equal(core.num("-0.5", "data"), -0.5); assert.equal(core.num("abc", "data"), null);
});

test("TC-CAL-035 a typed number that cannot be read gets an explanation in English and Polish; a readable one gets none", () => {
  setLang("en"); assert.equal(core.numberProblem("1,234"), ""); assert.ok(core.numberProblem("12abc").length > 10);
  setLang("pl"); assert.equal(core.numberProblem("1 234,5"), ""); assert.equal(core.numberProblem(""), "");
  const amb = core.numberProblem("1.234"), bad = core.numberProblem("12abc");
  assert.ok(amb.includes("1.234") && amb !== core.numberProblem("12abc"), "ambiguous text names the value: " + amb);
  assert.ok(!/[A-Za-z]{4,} (the|is|a) /.test(amb + bad), "Polish texts are translated: " + amb + " | " + bad);
});

// ---------------------------------------------------------------- dates (CALC-011)

test("TC-CAL-036 invalid and impossible dates are not normalised: no silent 'today', no roll-over into the next month", () => {
  for (const t of ["not-a-date", "2026-02-31", "2026-13-01", "2026-00-10", "2026-02-29", "31.12.2026", "2026-04-31T00:00:00"]) {
    const d = core.parseDate(t);
    assert.ok(d instanceof Date && Number.isNaN(d.getTime()), `'${t}' must be an invalid date, got ${d}`);
    assert.equal(core.validDate(t), false, `validDate('${t}')`); assert.equal(core.fmtDate(t), "–", `fmtDate('${t}')`);
  }
  const leap = core.parseDate("2028-02-29T00:00:00"); assert.deepEqual([leap.getFullYear(), leap.getMonth(), leap.getDate()], [2028, 1, 29]);
  assert.equal(core.fmtDate("2026-12-31T00:00:00"), "31.12.2026"); assert.equal(core.validDate("2026-12-31"), true);
  assert.equal(core.isoDate(core.parseDate("2026-02-31")), "", "an invalid date is never written back as NaN-NaN-NaN");
  assert.equal(core.parseDate("").getTime(), core.today().getTime(), "an EMPTY date still means today (documented rule)");
});

test("TC-CAL-037 an expense with an invalid date is not counted in the current month", () => {
  const d = core.normalise({ Expenses: [{ Id: "a", Date: "2026-12-01T00:00:00", Amount: 100, Category: "Food" }, { Id: "b", Date: "2026-02-31T00:00:00", Amount: 900, Category: "Food" }], Settings: {} });
  const months = Calc.groupMonths(d.Expenses);
  assert.equal(months.length, 1); assert.equal(months[0].items.reduce((s, e) => s + e.Amount, 0), 100);
});

test("TC-CAL-038 Europe/Warsaw: day and month arithmetic across the 2026 DST changes keeps calendar dates (separate process, TZ=Europe/Warsaw)", () => {
  const core = fileURLToPath(new URL("../../docs/app/js/core.js", import.meta.url)).replace(/\\/g, "/");
  const code = `const m = await import("file:///${core}");
    const out = []; const iso = d => m.isoDate(d);
    out.push(iso(m.addDays(m.parseDate("2026-03-28"), 1)), iso(m.addDays(m.parseDate("2026-03-29"), 1)), iso(m.addDays(m.parseDate("2026-10-24"), 2)),
      iso(m.addMonths(m.parseDate("2026-03-31"), 1)), iso(m.addMonths(m.parseDate("2026-10-31"), 1)), m.fmtDate("2026-03-29T00:00:00"),
      String(Math.round((m.parseDate("2026-03-30") - m.parseDate("2026-03-28")) / 86400000)), String(Math.round((m.parseDate("2026-10-26") - m.parseDate("2026-10-24")) / 86400000)),
      Intl.DateTimeFormat().resolvedOptions().timeZone);
    console.log(JSON.stringify(out));`;
  const helper = fileURLToPath(new URL("../helpers/node-env.mjs", import.meta.url)).replace(/\\/g, "/");
  const r = spawnSync(process.execPath, ["--input-type=module", "-e", `await import("file:///${helper}"); ${code}`], { env: { ...process.env, TZ: "Europe/Warsaw" }, encoding: "utf8" });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout.trim().split("\n").pop()), ["2026-03-29T00:00:00", "2026-03-30T00:00:00", "2026-10-26T00:00:00",
    "2026-04-30T00:00:00", "2026-11-30T00:00:00", "29.03.2026", "2", "2", "Europe/Warsaw"]);
});

// ---------------------------------------------------------------- currency (CALC-004)

test("TC-CAL-039 no assumed rate of 1: unknown currencies and missing rates give 'unknown' (null), not 0 and not the unconverted amount", () => {
  const s = { Currency: "PLN", UsdToPln: 0, EurToPln: 4.4 };
  assert.equal(core.plnRate("GBP", s), 0, "an unknown currency has no rate");
  assert.equal(Calc.toPln(100, "USD", s), null); assert.equal(Calc.toPln(100, "GBP", s), null);
  assert.equal(Calc.toPln(100, "PLN", { Currency: "EUR", EurToPln: 0 }), null, "PLN → EUR without a EUR rate is unknown (was: 100, i.e. rate 1)");
  assert.equal(Calc.rateMissing("PLN", { Currency: "EUR", EurToPln: 0 }), true);
  core.State.data.Settings.Currency = "EUR"; core.State.data.Settings.EurToPln = 0;
  assert.equal(core.fromPln(1000), null, "a złoty limit cannot be shown in euro without the rate (was: 1000 € = 1000 zł)");
});

test("TC-CAL-040 conversion direction: amount × rate(from) ÷ rate(to); round trip returns the amount", () => {
  const s = { Currency: "EUR", UsdToPln: 4, EurToPln: 4.4 };
  near(Calc.toPln(440, "PLN", s), 100, 1e-9, "440 zł → 100 €"); near(Calc.toPln(100, "USD", s), 400 / 4.4, 1e-9, "100 $ → 90.909 €");
  near(Calc.toPln(Calc.toPln(250, "USD", s), "EUR", { ...s, Currency: "USD" }), 250, 1e-9, "USD → EUR → USD");
  core.State.data.Settings.Currency = "EUR"; core.State.data.Settings.EurToPln = 4.4; near(core.fromPln(4400), 1000, 1e-9);
});

test("TC-CAL-041 changing the main currency is all-or-nothing: a missing rate or an amount that would not stay finite changes nothing", async () => {   // MC-CALC-01 Rev2 adaptation: convertProfile now resolves after the save, so it is awaited (same assertions)
  const d = core.State.data;
  d.Settings.UsdToPln = 4; d.Settings.EurToPln = 0;
  d.Expenses.push({ Id: "x", Date: "2026-12-01T00:00:00", Amount: 100, Category: "Food" }); d.Goals.push({ Id: "g", Name: "g", Target: 1000, Saved: 10 });
  const before = JSON.stringify(d);
  assert.ok(await core.convertProfile(d, "EUR"), "missing EUR rate → refused"); assert.equal(JSON.stringify(d), before);
  d.Settings.EurToPln = 4; d.Loans.push({ Id: "l", Name: "l", Remaining: 1e308, MonthlyPayment: 1, RatePercent: 1 }); d.Settings.EurToPln = 1e-300;
  const before2 = JSON.stringify(d);
  assert.ok(await core.convertProfile(d, "EUR"), "an amount that would become Infinity → refused"); assert.equal(JSON.stringify(d), before2, "nothing was half-converted");
  d.Loans.length = 0; d.Settings.EurToPln = 4;
  assert.equal(await core.convertProfile(d, "USD"), null);
  // PLN → USD: amount × rate(PLN)=1 ÷ rate(USD)=4: 100 zł = 25 $, 1 000 zł = 250 $, 10 zł = 2.50 $
  assert.equal(d.Settings.Currency, "USD"); assert.equal(d.Expenses[0].Amount, 25); assert.equal(d.Goals[0].Target, 250); assert.equal(d.Goals[0].Saved, 2.5);
  d.Settings.EurToPln = 5; assert.equal(await core.convertProfile(d, "EUR"), null);
  assert.equal(d.Expenses[0].Amount, 20); assert.equal(d.Goals[0].Saved, 2);   // USD → EUR: × 4 ÷ 5 = × 0.8: 25 $ = 20 €, 2.50 $ = 2 €
});

// ---------------------------------------------------------------- savings rate, deposits, emergency fund, goals

test("TC-CAL-042 savings rate is 'not available' without a positive income (CALC-010)", () => {
  for (const [left, income] of [[500, 0], [-500, 0], [0, 0], [100, -1000], [100, NaN], [NaN, 1000]]) assert.equal(core.savingsRateText(left, income), "–", `${left}/${income}`);
  assert.equal(core.savingsRateText(250, 1000), "25%"); assert.equal(core.savingsRateText(-3000, 1000), "< −100%"); assert.equal(core.savingsRateText(-500, 1000), "-50%");
});

test("TC-CAL-043 deposit interest with unreadable inputs is reported as invalid (no number is produced); valid inputs are unchanged", () => {
  for (const o of [{ Amount: Infinity, PeriodDays: 365, PromoRate: 5 }, { Amount: 1000, PeriodDays: 365, PromoDays: 90, PromoRate: "abc", StandardRate: 2 },
    { Amount: 1000, PeriodDays: 365, StandardRate: -3 }, { Amount: 1000, PeriodDays: NaN, StandardRate: 3 }, { Amount: 1000, PeriodDays: 365, StandardRate: 3, PromoLimit: "x" }]) {
    const r = Calc.savings(o);
    assert.equal(r.invalid, true, JSON.stringify(o)); assert.equal(r.net, null); assert.equal(r.gross, null); assert.equal(r.effective, null);
  }
  // 10 000 zł, 6 % for 365 days, tax 19 %: gross 600.00, tax 114.00, net 486.00, effective 4.86 % (hand)
  const r = Calc.savings({ Amount: 10000, PeriodDays: 365, StandardRate: 6, ApplyTax: true });
  near(r.gross, 600, 1e-9); near(r.tax, 114, 1e-9); near(r.net, 486, 1e-9); near(r.effective, 4.86, 1e-9); assert.equal(r.invalid, undefined);
  assert.deepEqual(Calc.savings({ Amount: 0, PeriodDays: 365, StandardRate: 6 }), { promo: 0, after: 0, gross: 0, tax: 0, net: 0, effective: 0 }, "nothing invested is a real zero");
});

test("TC-CAL-044 money formatting: a non-finite amount is shown as '–', never as 0,00 zł", () => {
  for (const v of [NaN, Infinity, -Infinity]) assert.equal(core.pln(v), "–");
  assert.equal(core.pln(null).replace(/[\s  ]/g, ""), "0,00zł", "null (nothing entered) is still a zero amount");
});

test("TC-CAL-045 savings goals: monthly amount = (target − saved) ÷ whole calendar months left; unknown saved amount or invalid date gives no number", () => {
  const d = core.State.data;   // today = 2 Dec 2026 (mocked)
  // 12 000 target, 3 000 saved, by 2027-12-15: 12 calendar months → 750 a month (hand)
  const g = { Id: "g1", Name: "g", Target: 12000, Saved: 3000, TargetDate: "2027-12-15T00:00:00" };
  const p = core.goalMonthly(g, d); assert.equal(p.months, 12); near(p.perMonth, 750, 1e-9);
  assert.equal(core.goalMonthly({ ...g, TargetDate: "2027-02-30T00:00:00" }, d).perMonth, null, "invalid target date");
  d.Settings.UsdToPln = 0; d.Holdings.push({ Id: "h", Name: "h", Amount: 500, Currency: "USD" });
  assert.equal(core.goalMonthly({ ...g, HoldingId: "h" }, d).perMonth, null, "saved amount in USD without a rate is unknown (was: treated as 0)");
  const past = core.goalMonthly({ ...g, TargetDate: "2026-11-01T00:00:00" }, d); assert.equal(past.overdue, true); near(past.perMonth, 9000, 1e-9);
  assert.equal(core.goalMonthly({ ...g, Saved: 12000 }, d).perMonth, 0, "reached goal needs nothing");
});

test("TC-CAL-046 emergency fund grid: target = (essentials + yearly ÷ 12) × months × (1 + buffer) against a hand table", () => {
  const rows = [[3000, 1200, 6, 10, 20460], [2500, 0, 3, 0, 7500], [4000, 6000, 12, 25, 67500], [0, 0, 6, 10, 0], [1999.99, 24, 1, 0, 2001.99]];
  for (const [m, y, n, b, want] of rows) near(Calc.emergency({ MonthlyEssentials: m, YearlyCosts: y, EmergencyMonths: n, BufferPercent: b }).target, want, 1e-6, `${m}/${y}/${n}/${b}`);
});

// ---------------------------------------------------------------- loans, amortization and overpayment

const refPayment = (A, n, pct) => { const r = pct / 1200; return r ? A * r / (1 - (1 + r) ** -n) : A / n; };   // closed-form annuity
function refSchedule(A, P, pct) { const r = pct / 1200; const rows = []; while (A > 0.005 && rows.length < 2000) { const i = A * r, pr = Math.min(A, P - i); rows.push({ i, pr }); A -= pr; } return rows; }

test("TC-CAL-047 amortization invariants: principal parts add up to the loan, interest = payments − principal, balance ends at 0", () => {
  for (const [A, n, pct] of [[300000, 360, 7.2], [20000, 48, 9.99], [5000, 12, 0], [150000, 120, 1.5]]) {
    const P = refPayment(A, n, pct);
    near(debts.paymentFor(A, n, pct), P, 1e-6, `payment ${A}/${n}/${pct}`);
    const rows = refSchedule(A, P, pct), sim = debts.simulate(A, P, pct);
    assert.equal(rows.length, n); assert.equal(sim.months, n, "simulate() months");
    near(rows.reduce((s, x) => s + x.pr, 0), A, 1e-6, "principal sum");
    near(sim.interest, rows.reduce((s, x) => s + x.i, 0), 1e-4, "interest total"); near(sim.interest, P * n - A, 1e-4, "interest = payments − principal");
  }
});

test("TC-CAL-048 overpayment: 'shorter' keeps the payment and ends earlier, 'lower' keeps the end and lowers the payment (independent simulation)", () => {
  const l = { Remaining: 100000, MonthlyPayment: refPayment(100000, 120, 6), RatePercent: 6, NextPayment: "2026-12-10T00:00:00" };
  const shorter = debts.extraEffect(l, 20000, "shorter"), rows = refSchedule(80000, l.MonthlyPayment, 6);
  assert.equal(shorter.after.months, rows.length); assert.equal(shorter.left, 80000);
  near(shorter.saved, refSchedule(100000, l.MonthlyPayment, 6).reduce((s, x) => s + x.i, 0) - rows.reduce((s, x) => s + x.i, 0), 1e-3, "interest saved");
  const lower = debts.extraEffect(l, 20000, "lower");
  near(lower.newPayment, refPayment(80000, 120, 6), 1e-6, "new payment over the same 120 months"); assert.equal(lower.after.months, 120);
  for (const bad of [-5000, NaN, Infinity, "abc", 0]) assert.equal(debts.extraEffect(l, bad, "shorter").invalid, true, `extra ${bad}`);
  assert.equal(debts.extraEffect(l, 0, "shorter", 200).invalid, undefined, "a monthly extra alone is a valid plan");
  assert.equal(debts.extraEffect(l, 1000, "shorter", -50).invalid, true, "negative monthly extra");
  assert.equal(debts.extraEffect(l, 100001, "shorter").invalid, true, "more than the principal owed");
});

test("TC-CAL-049 loan interest rate plausibility (CALC-013): negative or 100 %+ is refused; empty is 0 %", () => {
  for (const r of ["-1", "100", "1000", "abc", "1.234"]) assert.ok(core.loanRateProblem(r, "pl"), `rate '${r}' refused`);
  for (const r of ["", "0", "7,2", "24,99", "99,9"]) assert.equal(core.loanRateProblem(r, "pl"), "", `rate '${r}' accepted`);
});

// ---------------------------------------------------------------- empty profile, income period, net pay

test("TC-CAL-050 empty profile: Budget Health Score and Debt Score are 'not available', not a near-perfect score (CALC-012)", () => {
  const d = core.State.data;
  assert.equal(budgetDash(d).kpis.score, null); assert.equal(loansDash(d, "–").kpis.dScore, null);
  d.Budgets.push({ Category: "Food", MonthlyLimit: 500 }); assert.equal(budgetDash(d).kpis.score, 100, "a limit with nothing spent is a real 100");
});

test("TC-CAL-051 extra income is averaged over the same whole months as the salary (CALC-006: no division by a partial coverage unit)", () => {
  // One expense and 3 100 zł of extra income, both on 15 Nov 2026: the data covers a single day (1/30 of a month).
  // Extra income received in November is 3 100 for that month, not 3 100 × 30 = 93 000 a month.
  const d = core.normalise({ Expenses: [{ Id: "e", Date: "2026-11-15T00:00:00", Amount: 50, Category: "Food" }],
    Received: [{ Id: "r", Kind: core.RECEIVED.income, Date: "2026-11-15T00:00:00", Amount: 3100 }], Incomes: [], Settings: {} });
  const p = Calc.periodIncome(d); assert.equal(p.months, 1); near(p.extra, 3100, 1e-9, "extra income per month");
});

test("TC-CAL-052 monthly net pay (employment, PIT-2, 2026): month 1 and month 12 for 20 000 gross, invalid gross gives null", () => {
  // Hand: social 1 952 + 300 + 490 = 2 742; health 9 % × 17 258 = 1 553.22; base 17 008; advance m1 = 17 008 × 12 % − 300 = 1 740.96 → 1 741;
  // net m1 = 20 000 − 2 742 − 1 553.22 − 1 741 = 13 963.78. Months 1–7 base 119 056; month 8 crosses 120 000; m12 advance = 17 008 × 32 % − 300 = 5 142.56 → 5 143;
  // net m12 = 20 000 − 2 742 − 1 553.22 − 5 143 = 10 561.78.
  near(core.netFromGross(20000), 13963.78, 0.005); near(core.netFromGross(20000, 1), 13963.78, 0.005); near(core.netFromGross(20000, 12), 10561.78, 0.005);
  // 25 000 gross, month 12: ZUS cap 282 600 − 275 000 = 7 600 → pension 741.76, disability 114.00, sickness 612.50 (social 1 468.26);
  // health 9 % × 23 531.74 = 2 117.86; base 25 000 − 1 468.26 − 250 = 23 281.74 → 23 282; cumulative base already above 120 000 → 32 % × 23 282 − 300 = 7 150.24 → 7 150;
  // net 25 000 − 1 468.26 − 2 117.86 − 7 150 = 14 263.88
  near(core.netFromGross(25000, 12), 14263.88, 0.005);
  // Official example (biznes.gov.pl/pl/portal/0083, updated 2 Jan 2026, retrieved 2026-12-03): gross 4 806 → base 3 897, advance 168, net 3 605.85
  near(core.netFromGross(4806), 3605.85, 0.005, "biznes.gov.pl payroll example");
  for (const g of [-5, NaN, Infinity, "abc", undefined]) assert.equal(core.netFromGross(g), null, `gross ${g}`);
  assert.equal(core.netFromGross(0), 0); assert.equal(core.netFromGross(5000, 13), null, "month outside 1–12");
});

// ---------------------------------------------------------------- statement import: no assumed rate, no double conversion

test("TC-CAL-053 bank statement rows without an exchange rate are not taken 1:1 into the main currency", async () => {
  const Csv = await import("../../docs/app/js/csv.js");
  const run = text => { const f = Csv.parse(text); return Csv.transactions(f, f.columns); };
  core.State.data.Settings.EurToPln = 0;
  let tx = run("Data;Kwota;Waluta;Opis\n2026-11-02;-10,00;EUR;SYNTH ABROAD\n");
  assert.equal(tx[0].amount, null, "EUR without a rate (was: -10 taken as -10 zł)"); assert.equal(tx[0].rateMissing, true); assert.equal(tx[0].original, -10);
  tx = run("Data;Kwota;Waluta;Opis\n2026-11-02;-10,00;GBP;SYNTH LONDON\n");
  assert.equal(tx[0].amount, null, "GBP has no rate in the app (was: rate 1)");
  core.State.data.Settings.EurToPln = 4.4;
  tx = run("Data;Kwota;Waluta;Opis\n2026-11-02;-10,00;EUR;SYNTH ABROAD\n");
  assert.equal(tx[0].amount, -44, "10 € × 4.4 = 44 zł, converted once"); assert.equal(tx[0].rateMissing, false);
});

test("TC-CAL-054 the statement import screen uses the converted row amount and does not convert it a second time (static check)", async () => {
  // The import wizard is Pro-gated (licence not available to the tests, see TC-BRW-018), so this guards the source: the screen used to call
  // Calc.toPln(row.amount, row.currency) on an amount that csv.js had already converted (10 € → 44 zł → 193.60 zł).
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../docs/app/js/pages-pro.js", import.meta.url), "utf8");
  assert.ok(!/toPln\(\s*-?r\.amount\s*,\s*r\.currency/.test(src), "row amounts are converted again from the row currency");
  assert.ok(/const inMain = r => r\.amount === null/.test(src), "the screen reads the already converted amount");
});

// ---------------------------------------------------------------- loan dates (found during MC-CALC-01 integration)

test("TC-CAL-055 a loan whose stored next-payment date is unreadable gets the next monthly date, not today or an invalid date", () => {
  // today (mocked) 2 Dec 2026. 1 200 left, 100 a month, 0 % → 12 payments. Unreadable date → the rule of loanNextPayment for it:
  // one month from today = 2 Jan 2027; the last payment 11 months later = 2 Dec 2027. Nothing has been paid yet.
  const loan = next => ({ Remaining: 1200, MonthlyPayment: 100, RatePercent: 0, NextPayment: next });
  for (const next of ["31.12.2026", "2026-02-31"]) {
    const p = core.loanPlan(loan(next));
    assert.equal(core.isoDate(p.next), "2027-01-02T00:00:00", `next payment for ${JSON.stringify(next)}`);
    assert.equal(core.isoDate(p.end), "2027-12-02T00:00:00", `debt-free date for ${JSON.stringify(next)}`);
    assert.equal(p.done, 0, `no payment counted as made for ${JSON.stringify(next)} (was: one payment 'made' today)`);
  }
  // one unreadable loan must not empty the schedule of all loans: both start in January 2027 → months Dec 2026 … Dec 2027
  const s = core.loanSchedule({ Loans: [loan("2027-01-15T00:00:00"), loan("31.12.2026")] });
  assert.equal(s.months.length, 13); assert.equal(s.balance[0], 2400); assert.equal(s.balance[12], 0); assert.equal(s.totalInterest, 0);
  const l = loan("31.12.2026"); core.planLoan(l); assert.equal(l.EndDate, "2027-12-02T00:00:00");
});

// ---------------------------------------------------------------- MC-CALC-01 Rev2: RRSO is never a nominal interest rate

// Independent reference: the closed-form annuity A·r / (1 − (1+r)^−n), r = nominal % / 1200 (0 % → A / n).
const annuity = (A, n, pct) => { const r = pct / 1200; return r ? A * r / (1 - Math.pow(1 + r, -n)) : A / n; };

test("TC-CAL-056 loan switch: an offer without a nominal rate is not compared (RRSO is not used as the interest rate)", async () => {
  const { loanSwitchRows, nominalRate } = await import("../../docs/app/js/debts.js");
  for (const missing of [null, undefined, "", "abc", NaN, -1]) assert.equal(nominalRate({ Rate: missing, Rrso: 9 }), null, `Rate ${String(missing)}`);
  const [row] = loanSwitchRows([{ Bank: "SYNTH A", Rate: null, Rrso: 9 }], 12000, 12, 12, 120);
  assert.equal(row.compared, false);
  for (const k of ["or", "pay", "diff", "total", "net"]) assert.equal(row[k], null, `${k} (was: computed at the RRSO 9 %)`);
});

test("TC-CAL-057 loan switch: a genuine 0 % nominal rate is used as 0 %, not replaced by the RRSO", async () => {
  const { loanSwitchRows, nominalRate } = await import("../../docs/app/js/debts.js");
  assert.equal(nominalRate({ Rate: 0, Rrso: 3 }), 0);
  // 12 000 over 12 months at 0 % = 1 000.00 a month; own loan at 12 %: 1 066.1855 → 66.1855 less a month, 794.2256 in total, 674.2256 after 120 costs
  const [row] = loanSwitchRows([{ Bank: "SYNTH B", Rate: 0, Rrso: 3 }], 12000, 12, 12, 120);
  assert.equal(row.compared, true); assert.equal(row.or, 0);
  near(row.pay, 1000, 1e-9, "0 % payment (was: computed at the RRSO 3 %)");
  near(row.diff, annuity(12000, 12, 12) - 1000, 1e-9); near(row.net, 674.2256, 0.0001);
});

test("TC-CAL-058 loan switch: nominal and RRSO differ → the payment follows the nominal rate; the HTML shows RRSO only as information", async () => {
  const debts = await import("../../docs/app/js/debts.js"), { Rates } = await import("../../docs/app/js/rates.js");
  // nominal 6 %, RRSO 8.5 %: 12 000 over 12 months → 1 032.7972 a month (at 8.5 % it would be 1 046.6…); own 12 % → 1 066.1855;
  // 33.3883 less a month, 400.6597 in total, 280.6597 after 120 costs
  const [row] = debts.loanSwitchRows([{ Bank: "SYNTH C", Rate: 6, Rrso: 8.5 }], 12000, 12, 12, 120);
  near(row.pay, 1032.7972, 0.0001); near(row.pay, annuity(12000, 12, 6), 1e-9); assert.ok(Math.abs(row.pay - annuity(12000, 12, 8.5)) > 10);
  near(row.diff, 33.3883, 0.0001); near(row.total, 400.6597, 0.0001); near(row.net, 280.6597, 0.0001);
  // the advice card: with only an offer without a nominal rate, no saving is calculated and the limitation is explained
  const orig = Rates.loanOffers, x = { l: { Name: "SYNTH LOAN", RatePercent: 12 }, p: { remainingNow: 120000, left: 12, never: false } };
  try {
    Rates.loanOffers = () => [{ Bank: "SYNTH A", Name: "Cash", Rate: null, Rrso: 9 }];
    let html = debts.compareLoan(x, "cash");
    assert.match(html, /do not state a nominal interest rate/); assert.doesNotMatch(html, /less per month|saves about/);
    Rates.loanOffers = () => [{ Bank: "SYNTH A", Name: "Cash", Rate: null, Rrso: 9 }, { Bank: "SYNTH C", Name: "Cash", Rate: 6, Rrso: 8.5 }];
    html = debts.compareLoan(x, "cash");
    assert.match(html, /nominal rate not stated – not compared/); assert.match(html, /SYNTH C/); assert.doesNotMatch(html, /With SYNTH A/);
  } finally { Rates.loanOffers = orig; }
});

test("TC-CAL-066 loan rate policy (MC-CALC-01 Rev2): unsupported ranges are named as such, unreadable input is a number problem, a high but legal-maximum-exceeding rate is accepted, nothing is clamped", () => {
  setLang("en");
  assert.deepEqual(core.LOAN_RATE_SUPPORTED, { min: 0, below: 100 });
  assert.match(core.loanRateProblem("-1"), /negative interest rate \(-1%\) is not supported/);
  for (const r of ["100", "1000"]) assert.match(core.loanRateProblem(r), /outside the range this calculator supports \(0 to below 100%\)/, r);
  assert.match(core.loanRateProblem("12abc"), /not a number this app can read/, "unreadable is reported as a number problem, not as a rate range");
  // 25 % exceeds today's legal maximum interest (2 × (reference rate + 3.5)) but is a rate the calculator supports: accepted (the advice warns)
  for (const r of ["25", "99.99", "0"]) assert.equal(core.loanRateProblem(r), "", r);
  setLang("pl"); assert.match(core.loanRateProblem("150"), /poza zakresem obsługiwanym/);
});
