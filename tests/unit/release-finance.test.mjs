// MC-RELEASE-01 regression tests for the financial corrections: monthly averages (FR-01), report periods (FR-02), unknown amounts (FR-03), planned
// payments (FR-04), first payments (FR-09), budget pace (FR-17) and the cashflow forecast (FR-20).
// EXPECTED VALUES ARE INDEPENDENT of the application: written out by hand, or worked out by the small day-by-day reference in this file, which shares no
// code with the app. The clock is fixed at 4 December 2026 unless a test says otherwise. Synthetic data only.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as calendar from "../../docs/app/js/calendar.js";        // as a whole, so that each test fails by itself on a version without these functions
import * as reports from "../../docs/app/js/reports.js";
import { budgetDash } from "../../docs/app/js/dash.js";
const { Calc, Advisor } = core, { events, forecast, schedule, paymentDatesProblem } = calendar, { reportRange, reportSections, reportState } = reports;

const near = (a, b, tol = 0.005, msg = "") => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tol, `${msg} expected ${b} ±${tol}, got ${a}`);
const at = (y, m, d) => mock.timers.setTime(+new Date(y, m - 1, d, 12));
const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00`;
let n = 0;
const E = (y, m, d, Amount, x = {}) => ({ Id: "e" + ++n, Date: iso(y, m, d), Amount, Category: "Food & groceries", Description: "SYNTH shop " + "abcdefghijklmnopqrstuvwxyz"[n % 26], Essential: true, ...x });
const R = (name, Amount, date, x = {}) => ({ Id: "r-" + name, Name: name, Kind: "expense", Category: "Hobbies & leisure", Amount, Frequency: "Monthly", Date: date, EndDate: null, Active: true, ...x });
const I = (Amount, date, x = {}) => ({ Id: "i" + ++n, Name: "SYNTH salary", Type: "Salary", Amount, Currency: "PLN", Frequency: "Monthly", Date: date, Active: true, ...x });
const P = x => core.normalise(JSON.parse(JSON.stringify({ Incomes: [], Expenses: [], Received: [], Transfers: [], Holdings: [], Loans: [], Recurring: [], Budgets: [], ...x, Settings: { Currency: "PLN", Language: "en", ProfileName: "SYNTH", ...(x.Settings || {}) } })));
/** Opens a synthetic profile as the active one, with the Pro modules on (the licence check itself is not part of these tests). */
const use = x => { const d = P(x); d.Settings.Modules = ["calendar", "loans", "budget"]; core.State.data = d; return d; };
const total = s => s.essential + s.nonEssential;
const range = (a, b, until = b) => ({ from: new Date(...a), to: new Date(...b), until: new Date(...until) });
beforeEach(async () => { resetStorage(); await core.startStorage(); core.license.current = { name: "SYNTH TEST", pro: true }; mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 4, 12) }); });
afterEach(async () => { mock.timers.reset(); core.license.current = null; await core.flush(); await new Promise(r => setTimeout(r, 10)); });

// ================================================================= FR-01 averages
// The regular synthetic profile of the review: 5 210, 4 883 and 5 076 zł, the last entry of each month on day 19–23.
const REGULAR = [E(2026, 9, 1, 2400), E(2026, 9, 12, 1310), E(2026, 9, 19, 1500), E(2026, 10, 1, 2400), E(2026, 10, 14, 1083), E(2026, 10, 22, 1400), E(2026, 11, 1, 2400), E(2026, 11, 9, 1276), E(2026, 11, 23, 1400)];

test("TC-REL-001 FR-01 three complete months that end on day 19-23 average to their plain mean: 5 056.33 zł, not 7 067.72", () => {
  const d = use({ Expenses: REGULAR }), s = Calc.spending(d);                                 // (5 210 + 4 883 + 5 076) / 3 = 15 169 / 3 = 5 056.333…
  near(total(s), 15169 / 3); assert.equal(core.pln(total(s)).replace(/\s/g, " "), "5 056,33 zł"); assert.equal(s.monthsUsed, 3); assert.equal(s.estimate, false, "complete months are not an estimate");
});

test("TC-REL-002 FR-01 entries on the 2nd, 12th and 22nd: the average of 1 230, 1 260 and 1 290 is 1 260", () => {
  const d = use({ Expenses: [[9, 410], [10, 420], [11, 430]].flatMap(([m, a]) => [2, 12, 22].map(day => E(2026, m, day, a))) });
  near(total(Calc.spending(d)), 1260); near(Advisor.perCategory(d)[0].perMonth, 1260, 0.005, "the categories use the same average");
  near(Advisor.spendingByCategory(d).reduce((s, c) => s + c.perMonth, 0), 1260, 0.005, "and add up to it");
});

test("TC-REL-003 FR-01 a single rent of 2 400 zł entered on the 4th stays 2 400 a month: marked monthly, not marked, entered as a regular payment, today or last month", () => {
  const rent = x => E(2026, 12, 4, 2400, { Category: "Housing / rent", Description: "SYNTH rent", ...x });
  near(total(Calc.spending(use({ Expenses: [rent({ Repeat: "Monthly" })] }))), 2400, 0.005, "marked 🔁");
  near(total(Calc.spending(use({ Expenses: [rent({})] }))), 2400, 0.005, "not marked");
  near(total(Calc.spending(use({ Recurring: [R("rent", 2400, iso(2026, 12, 4))] }))), 2400, 0.005, "regular payment");
  for (const day of [1, 4, 15, 30]) near(total(Calc.spending(use({ Expenses: [E(2026, 11, day, 2400, { Repeat: "Monthly", Category: "Housing / rent" })] }))), 2400, 0.005, `last month, day ${day}`);
  at(2026, 12, 20); near(total(Calc.spending(use({ Expenses: [rent({ Repeat: "Monthly" })] }))), 2400, 0.005, "two weeks later");
});

test("TC-REL-004 FR-01 the running month is left out while a complete month exists; a first month that began part-way is left out too", () => {
  const d = use({ Expenses: [E(2026, 9, 24, 300), E(2026, 10, 3, 500), E(2026, 10, 20, 500), E(2026, 11, 8, 700), E(2026, 11, 18, 500), E(2026, 12, 1, 900)] });
  const c = Calc.coverage(d); assert.equal(c.basis, "whole"); assert.deepEqual(c.months.map(m => m.start.getMonth() + 1), [11, 10]);
  near(total(Calc.spending(d)), (1000 + 1200) / 2);
});

test("TC-REL-005 FR-01 a month without any entry is not a month of 0 zł: it is left out and named", () => {
  const d = use({ Expenses: [E(2026, 8, 2, 900), E(2026, 8, 25, 100), E(2026, 10, 5, 1200), E(2026, 11, 5, 1100)] });
  const c = Calc.coverage(d); near(total(Calc.spending(d)), (1000 + 1200 + 1100) / 3); assert.deepEqual(c.gaps.map(m => m.getMonth() + 1), [9]);
});

test("TC-REL-006 FR-01 no complete month yet: below 7 days nothing is projected; later only categories with entries on 3 days are, by the days covered", () => {
  const shop = day => E(2026, 12, day, 100), rent = E(2026, 12, 1, 2400, { Category: "Housing / rent" });
  const few = use({ Expenses: [shop(1), shop(2), shop(3), rent] });
  assert.equal(Calc.coverage(few).basis, "recorded"); near(total(Calc.spending(few)), 2700, 0.005, "4 days: as recorded");
  at(2026, 12, 10);
  const d = use({ Expenses: [1, 3, 5, 8].map(shop).concat(rent) }), c = Calc.coverage(d);      // 10 days: 400 × (365.25 / 12) / 10 = 1 217.50; the rent once
  assert.equal(c.basis, "estimate"); assert.equal(c.days, 10); assert.equal(c.partial, true); near(total(Calc.spending(d)), 400 * 365.25 / 12 / 10 + 2400);
  const two = use({ Expenses: [shop(1), shop(5), rent] }); near(total(Calc.spending(two)), 2600, 0.005, "two entries are no pattern");
});

test("TC-REL-007 FR-01 month ends, a leap-year February and a change of year count as whole months", () => {
  at(2028, 3, 5);
  const d = use({ Expenses: [E(2027, 12, 31, 100), E(2027, 12, 1, 200), E(2028, 1, 4, 330), E(2028, 2, 29, 270)] });
  near(total(Calc.spending(d)), (300 + 330 + 270) / 3); assert.equal(Calc.coverage(d).days, 31 + 31 + 29);
  assert.equal(core.inputDate(Calc.coverage(d).to), "2028-02-29");
});

test("TC-REL-008 FR-01 a chosen past month shows that month; the Overview period 'last 3 months' means complete months", () => {
  const d = use({ Expenses: [...REGULAR, E(2026, 12, 2, 5000)] }), run = p => { const s = Calc.scope(core.State.data, p); Calc.maxMonths = s.n; try { return total(Calc.spending(s.data)); } finally { Calc.maxMonths = 3; } };
  near(run("n3"), 15169 / 3); near(run("n2"), (4883 + 5076) / 2); near(run("all"), 15169 / 3); near(run("m:" + (2026 * 12 + 9)), 4883, 0.005, "October alone");
  assert.equal(d.Expenses.length, 10, "the profile itself is not changed by a period");
  use({ Expenses: [E(2026, 10, 2, 100), E(2026, 11, 20, 900)] });
  near(run("m:" + (2026 * 12 + 10)), 900, 0.005, "a month that has its only entry on the 20th is still a whole month: recording began in October");
});

test("TC-REL-009 FR-01 an unknown amount in the months used keeps the average unknown; one outside does not", () => {
  const bad = use({ Expenses: [...REGULAR, E(2026, 10, 5, "12,5x")] }); assert.ok(Number.isNaN(total(Calc.spending(bad)))); assert.equal(core.pln(total(Calc.spending(bad))), "–");
  const out = use({ Expenses: [...REGULAR, E(2026, 5, 5, "12,5x")] }); near(total(Calc.spending(out)), 15169 / 3);
});

// ================================================================= the independent reference for periods (FR-02, FR-03, FR-04)
// Day by day, with plain numbers for days; no function of the app is used.
const dim = (y, m) => new Date(Date.UTC(y, m, 0)).getUTCDate(), dn = (y, m, d) => Date.UTC(y, m - 1, d) / 864e5, ofIso = s => s.split("T")[0].split("-").map(Number);
/** Is the item paid on this day? Anchored at its date; the 31st moves to the last day of a shorter month. */
function paidOn(item, y, m, d) {
  const [ay, am, ad] = ofIso(item.Date), diff = dn(y, m, d) - dn(ay, am, ad), mon = (y - ay) * 12 + m - am, f = item.Frequency, right = d === Math.min(ad, dim(y, m)), every = k => ((mon % k) + k) % k === 0;
  if (f === "Weekly") return diff % 7 === 0; if (f === "Every 2 weeks") return diff % 14 === 0; if (f === "Daily") return true; if (f === "One-time") return diff === 0;
  return right && (f === "Monthly" || (f === "Quarterly" && every(3)) || (f === "Twice a year" && every(6)) || (f === "Yearly" && every(12)));
}
/** What a report of [from, to] has to show. Planned items: from their StartDate; without one from their own date or the first recorded month, if earlier; never after today. */
function expected(p, from, to, now) {
  const day = s => dn(...ofIso(s)), recs = [...p.Expenses, ...p.Received], first = recs.length ? Math.min(...recs.map(x => { const [y, m] = ofIso(x.Date); return dn(y, m, 1); })) : Infinity;
  const num = (v, cur) => typeof v === "number" ? v * ((cur || "PLN") === "PLN" ? 1 : cur === "EUR" ? p.Settings?.EurToPln || NaN : p.Settings?.UsdToPln || NaN) : NaN;
  let inn = 0, out = 0, months = new Set();
  for (let t = from; t <= to; t++) {
    const D = new Date(t * 864e5), y = D.getUTCFullYear(), m = D.getUTCMonth() + 1, d = D.getUTCDate(); months.add(y * 12 + m); if (t > now) continue;
    const lo = x => x.StartDate ? day(x.StartDate) : Math.min(first, day(x.Date)), hi = x => x.EndDate ? day(x.EndDate) : Infinity, on = x => t >= lo(x) && t <= hi(x) && paidOn(x, y, m, d);
    for (const e of p.Expenses) if (day(e.Date) === t) out += num(e.Amount);
    for (const r of p.Received) if (day(r.Date) === t && r.Kind !== "none") inn += num(r.Amount);
    const salaryHere = p.Received.some(r => r.Kind === "salary" && ofIso(r.Date)[0] === y && ofIso(r.Date)[1] === m);
    if (!salaryHere) for (const i of p.Incomes) if (on(i)) inn += num(i.Amount, i.Currency);
    for (const r of p.Recurring) if (on(r)) out += num(r.Amount);
  }
  return { inn, out, months: months.size };
}
// The eight profiles of the O-14 investigation, dated from December 2026 (the first month of the profile is k months back).
const back = k => { const t = 2026 * 12 + 11 - k; return [Math.floor(t / 12), t % 12 + 1]; }, sal = (a, k = 6, day = 10, x = {}) => I(a, iso(...back(k), day), x);
const O14 = {
  "income-only": { Incomes: [sal(6000)] },
  "expenses-only": { Expenses: [E(2026, 10, 5, 300), E(2026, 11, 5, 400), E(2026, 12, 2, 500)] },
  "income+expenses": { Incomes: [sal(6000)], Expenses: [E(2026, 10, 5, 300), E(2026, 11, 5, 400), E(2026, 12, 2, 500)] },
  "recurring": { Incomes: [sal(1000, 3, 1, { Frequency: "Weekly" })], Recurring: [R("gym", 200, iso(2026, 9, 15))] },
  "multi-month": { Incomes: [sal(5000, 13)], Received: Array.from({ length: 12 }, (_, i) => ({ Id: "rc" + i, Date: iso(...back(i + 1), 10), Amount: 5000 + i, Kind: "salary", Description: "SYNTH" })), Expenses: Array.from({ length: 12 }, (_, i) => E(...back(i + 1), 8, 100 * (i + 1))) },
  "currencies": { Incomes: [sal(1000, 6, 10, { Currency: "EUR" }), sal(500, 6, 2, { Currency: "USD" })], Expenses: [E(2026, 11, 5, 200)], Settings: { EurToPln: 4.3 } },
  "invalid-values": { Incomes: [sal("abc")], Expenses: [E(2026, 11, 5, 250), E(2026, 11, 6, "12,5x")] },
  "empty": {},
};
// "Everything" begins with the month of the oldest thing that is known (the review's own script took the first EXPENSE month and so repeated the defect there).
const ALL_FROM = { "income-only": [2026, 6], "expenses-only": [2026, 10], "income+expenses": [2026, 6], "recurring": [2026, 9], "multi-month": [2025, 11], "currencies": [2026, 6], "invalid-values": [2026, 6], "empty": [2026, 12] };
const PERIOD = { thisMonth: [2026, 12], lastMonth: [2026, 11], last3: [2026, 10], last12: [2026, 1], thisYear: [2026, 1] };
const same = (got, want, msg) => Number.isNaN(want) ? assert.ok(Number.isNaN(got), `${msg}: unknown expected, got ${got}`) : near(got, want, 0.005, msg);

test("TC-REL-010 FR-02 FR-04 all 48 O-14 cases (8 profiles × 6 periods) match the independent day-by-day reference: inflows, outflows and months", () => {
  let cases = 0;
  for (const [name, x] of Object.entries(O14)) {
    const d = use(x), raw = { Incomes: [], Expenses: [], Received: [], Recurring: [], ...x };
    for (const p of [...Object.keys(PERIOD), "all"]) {
      const r = reportRange({ period: p }), [y, m] = p === "all" ? ALL_FROM[name] : PERIOD[p], to = p === "lastMonth" ? dn(2026, 11, 30) : dn(2026, 12, 4);
      assert.equal(core.inputDate(r.from), `${y}-${String(m).padStart(2, "0")}-01`, `${name} ${p}: the stated start`); assert.equal(core.inputDate(r.to), p === "lastMonth" ? "2026-11-30" : "2026-12-04", `${name} ${p}: the stated end`);
      const want = expected(raw, dn(y, m, 1), to, dn(2026, 12, 4)), got = Calc.periodFlows(d, r.from, r.to, r.until);
      same(got.inflow, want.inn, `${name} ${p} inflows`); same(got.outflow, want.out, `${name} ${p} outflows`); assert.equal(got.months.length, want.months, `${name} ${p} months`); cases++;
    }
  }
  assert.equal(cases, 48);
});

test("TC-REL-011 FR-02 hand-checked: a salary of 6 000 zł paid since June gives 36 000 for 'Last 12 months' (June to November; December's is due on the 10th)", () => {
  const d = use(O14["income+expenses"]), f = p => { const r = reportRange({ period: p }); return Calc.periodFlows(d, r.from, r.to, r.until); };
  near(f("last12").inflow, 36000); near(f("last12").outflow, 1200); assert.equal(f("last12").months.length, 12, "months without entries stay part of the period");
  near(f("thisYear").inflow, 36000); near(f("all").inflow, 36000); near(f("thisMonth").inflow, 0); assert.deepEqual(f("thisMonth").upcoming.map(x => [core.inputDate(x.date), x.amount]), [["2026-12-10", 6000]], "still planned, in no total");
});

test("TC-REL-012 FR-02 own dates: the first and last day belong to the period, the days next to them do not; a previous year and a leap February are exact", () => {
  const d = use({ Expenses: [E(2028, 1, 31, 1), E(2028, 2, 1, 10), E(2028, 2, 29, 100), E(2028, 3, 1, 1000), E(2027, 1, 1, 7), E(2027, 12, 31, 8), E(2026, 12, 31, 5000)] }); at(2028, 4, 15);
  const f = (from, to) => { const r = reportRange({ period: "custom", from, to }); return Calc.periodFlows(d, r.from, r.to, r.until); };
  near(f("2028-02-01", "2028-02-29").outflow, 110); near(f("2028-02-01", "2028-02-28").outflow, 10); near(f("2027-01-01", "2027-12-31").outflow, 15); assert.equal(f("2027-01-01", "2027-12-31").months.length, 12);
  near(f("2028-02-29", "2028-02-29").outflow, 100, 0.005, "a single day"); near(f("2027-03-01", "2027-03-31").outflow, 0, 0.005, "an empty month");
  assert.equal(reportState(f("2027-03-01", "2027-03-31"), d), "empty-period");
});

test("TC-REL-013 FR-04 nothing is planned before the first payment, after the final one, or after the end of the report", () => {
  const d = use({ Incomes: [I(1000, iso(2026, 9, 1), { Frequency: "Weekly", StartDate: iso(2026, 9, 8) })], Recurring: [R("gym", 200, iso(2026, 9, 15), { StartDate: iso(2026, 9, 15), EndDate: iso(2026, 11, 14) }), R("net", 79, iso(2026, 12, 13))], Expenses: [E(2026, 7, 2, 50)] });
  const r = range([2026, 6, 1], [2026, 11, 4], [2026, 11, 31]), f = Calc.periodFlows(d, r.from, r.to, r.until);
  const day = x => core.inputDate(x.date), list = (name, l = f.rows) => l.filter(x => x.name === name).map(day);
  assert.deepEqual(list("gym"), ["2026-09-15", "2026-10-15"], "the gym starts on 15.09. and ends before 15.11.");
  assert.equal(list("SYNTH salary")[0], "2026-09-08"); assert.equal(list("SYNTH salary").at(-1), "2026-12-01"); assert.equal(list("SYNTH salary").length, 13);
  assert.deepEqual(list("net"), ["2026-07-13", "2026-08-13", "2026-09-13", "2026-10-13", "2026-11-13"], "no first payment entered: counted since the records begin, as in older versions, but not on 13.12.");
  assert.deepEqual(list("net", f.upcoming), ["2026-12-13"]);
});

test("TC-REL-014 FR-04 the 879 zł gap is closed: the category rows add up to the outflows of the summary, recorded and planned are shown apart", () => {
  // 1–4 December: recorded 2 729.80; the internet (79, due 13.12.) and the loan (800, due 16.12.) are still to come
  use({ Expenses: [E(2026, 12, 1, 2400, { Category: "Housing / rent" }), E(2026, 12, 3, 329.80), E(2026, 10, 2, 10)], Recurring: [R("net", 79, iso(2026, 8, 13), { Category: "Internet & phone" })], Loans: [{ Id: "l", Name: "SYNTH car", Remaining: 20000, MonthlyPayment: 800, RatePercent: 5, EndDate: iso(2029, 3, 16), NextPayment: iso(2026, 12, 16) }] });
  const rows = (k, r) => reportSections(r).find(s => s[0] === k)[2], val = (l, r) => rows("summary", r).find(x => x[0].trim() === l)[1], sumCol = (k, c, r) => rows(k, r).slice(1).reduce((s, x) => s + x[c], 0);
  const r = reportRange({ period: "thisMonth" });
  near(val("Outflows in this period", r), 2729.8); near(sumCol("categories", 3, r), 2729.8, 0.005, "category rows"); near(sumCol("upcoming", 4, r), 879, 0.005, "still planned, shown apart");
  const r3 = reportRange({ period: "last3" }), total3 = 2729.8 + 10 + 2 * 79 + 2 * 800;        // Oct and Nov: internet and loan, due and without an entry
  near(val("Outflows in this period", r3), total3); near(sumCol("categories", 3, r3), total3); near(sumCol("categories", 1, r3), 2739.8, 0.005, "recorded"); near(sumCol("categories", 2, r3), 1758, 0.005, "planned");
  near(sumCol("monthly", 3, r3), total3, 0.005, "the months add up too"); near(sumCol("planned", 4, r3), 1758, 0.005, "and the list of planned payments");
});

test("TC-REL-015 FR-04 a recorded payment is not counted again as planned, and stands for one planned payment only", () => {
  const Loan = (Id, pay) => ({ Id, Name: Id, Remaining: 9000, MonthlyPayment: pay, EndDate: iso(2028, 6, 10), NextPayment: iso(2026, 10, 10) });
  const d = use({ Expenses: [E(2026, 10, 1, 5), E(2026, 10, 12, 500, { Category: "Loan payments" }), E(2026, 11, 9, 505, { Category: "Loan payments" }), E(2026, 11, 16, 201, { Category: "Hobbies & leisure", Description: "gym" })],
    Loans: [Loan("A", 500), Loan("B", 500)], Recurring: [R("gym", 200, iso(2026, 10, 15), { StartDate: iso(2026, 10, 15) })] });
  const r = range([2026, 9, 1], [2026, 10, 30]), f = Calc.periodFlows(d, r.from, r.to);          // October: A recorded, B planned, gym planned; November: one loan recorded, one planned, gym recorded
  near(f.recordedOut, 5 + 500 + 505 + 201); near(f.plannedOut, 500 + 200 + 500); near(f.outflow, 2411);
});

test("TC-REL-016 FR-04 a received salary replaces the planned one of that month; month-end and leap-year payment days are exact", () => {
  at(2028, 4, 2);
  const d = use({ Incomes: [I(5000, iso(2027, 12, 31), { StartDate: iso(2027, 12, 31) })], Received: [{ Id: "s", Date: iso(2028, 1, 28), Amount: 5100, Kind: "salary", Description: "SYNTH" }], Recurring: [R("year", 60, iso(2024, 2, 29), { Frequency: "Yearly", StartDate: iso(2024, 2, 29) })] });
  const f = Calc.periodFlows(d, new Date(2027, 11, 1), new Date(2028, 2, 31)), days = dir => f.rows.filter(x => x.dir === dir).map(x => core.inputDate(x.date));
  assert.deepEqual(days("in"), ["2027-12-31", "2028-01-28", "2028-02-29", "2028-03-31"]); near(f.inflow, 5000 + 5100 + 5000 + 5000); assert.deepEqual(days("out"), ["2028-02-29"]);
});

test("TC-REL-017 FR-03 an unreadable or unconvertible amount is never 0: totals and every table cell are unknown, the entry is named, nothing is rated", () => {
  const d = use(O14["invalid-values"]), r = reportRange({ period: "last3" }), f = Calc.periodFlows(d, r.from, r.to, r.until);
  assert.ok(Number.isNaN(f.inflow) && Number.isNaN(f.outflow)); assert.equal(reportState(f, d), "incomplete"); assert.ok(f.unknown.some(x => x.name.startsWith("SYNTH shop")));
  const s = reportSections(r), sum = s.find(x => x[0] === "summary")[2], v = l => sum.find(x => x[0].trim() === l)[1];
  for (const l of ["Inflows in this period", "Outflows in this period", "Balance"]) assert.equal(v(l), "unknown", l);
  assert.equal(v("Savings rate"), "–"); assert.match(v("Amounts that are not known"), /SYNTH shop/);
  for (const [k, , rows] of s) for (const row of rows) for (const c of row) assert.ok(typeof c !== "number" || Number.isFinite(c), `${k}: a cell that is not a number`);
  const cats = s.find(x => x[0] === "categories")[2]; assert.equal(cats[1][3], "unknown"); assert.ok(!cats.slice(1).some(x => x[3] === 0));
  const nov = s.find(x => x[0] === "monthly")[2].find(x => /November/.test(x[0])); assert.equal(nov[3], "unknown");
  const usd = use(O14.currencies), fu = Calc.periodFlows(usd, r.from, r.to); assert.ok(Number.isNaN(fu.inflow), "no USD rate: unknown, not the EUR part alone"); assert.match(reportSections(r).find(x => x[0] === "summary")[2].find(x => x[0] === "Amounts that are not known")[1], /no exchange rate for USD/);
});

test("TC-REL-018 FR-03 a genuine zero stays a genuine zero, and a valid profile has no unknown cell", () => {
  const d = use({ Expenses: [E(2026, 11, 5, 0)], Received: [{ Id: "z", Date: iso(2026, 11, 3), Amount: 0, Kind: "income", Description: "SYNTH zero" }] }), r = reportRange({ period: "lastMonth" }), f = Calc.periodFlows(d, r.from, r.to);
  assert.equal(f.outflow, 0); assert.equal(f.inflow, 0); assert.equal(reportState(f, d), "ok"); const v = l => reportSections(r).find(x => x[0] === "summary")[2].find(x => x[0] === l)[1];
  assert.equal(v("Outflows in this period"), 0); assert.ok(!JSON.stringify(reportSections(r)).includes('"unknown"'));
});

test("TC-REL-019 FR-11 an empty profile, an empty period, incomplete records and a genuine zero are four different states; nothing recorded is not '0'", () => {
  const st = (x, p = "last3") => { const d = use(x), r = reportRange({ period: p }); return [reportState(Calc.periodFlows(d, r.from, r.to, r.until), d), reportSections(r).find(s => s[0] === "summary")[2].find(l => l[0] === "Outflows in this period")[1]]; };
  assert.deepEqual(st({}), ["empty-profile", "no entries"]); assert.deepEqual(st({ Expenses: [E(2026, 2, 2, 50)] }), ["empty-period", "no entries"]);
  assert.equal(st({ Expenses: [E(2026, 11, 2, "x1")] })[0], "incomplete"); assert.deepEqual(st({ Expenses: [E(2026, 11, 2, 0)] }), ["ok", 0]);
});

test("TC-REL-020 FR-02 a period in the future holds planned payments only and no totals; a period that runs on after today ends today", () => {
  const d = use({ Recurring: [R("gym", 200, iso(2026, 9, 15))], Expenses: [E(2026, 11, 2, 50), E(2026, 12, 20, 999)] });
  const a = reportRange({ period: "custom", from: "2027-01-01", to: "2027-02-28" }), f = Calc.periodFlows(d, a.from, a.to, a.until); assert.equal(a.future, true); assert.equal(f.rows.length, 0); assert.equal(f.upcoming.length, 2);
  const b = reportRange({ period: "custom", from: "2026-11-01", to: "2026-12-31" }), g = Calc.periodFlows(d, b.from, b.to, b.until); assert.equal(core.inputDate(b.to), "2026-12-04"); near(g.outflow, 250); near(g.upcoming.reduce((s, x) => s + x.amount, 0), 200 + 999);
});

test("TC-REL-021 FR-02 report averages use complete months with entries only (a running month is not a month)", () => {
  use({ Expenses: [...REGULAR, E(2026, 12, 2, 600)] }); const s = reportSections(reportRange({ period: "last3" })).find(x => x[0] === "summary")[2], v = l => s.find(x => x[0] === l)[1];
  assert.equal(v("Complete months used for the averages"), "2", "a count, not an amount of money"); near(v("Outflows per month (average)"), (4883 + 5076) / 2); near(v("Outflows in this period"), 4883 + 5076 + 600);
});

// ================================================================= FR-09 first payment
test("TC-REL-022 FR-09 no occurrence before the first payment in the calendar, the averages, the next date and the forecast; without one nothing changes", () => {
  const start = iso(2027, 2, 1), d = use({ Recurring: [R("new gym", 100, iso(2026, 12, 15), { StartDate: start }), R("old gym", 100, iso(2026, 12, 15))] }), days = name => events(d, new Date(2026, 11, 4), new Date(2027, 3, 30)).filter(e => e.name === name).map(e => core.inputDate(e.date));
  assert.deepEqual(days("new gym"), ["2027-02-15", "2027-03-15", "2027-04-15"]); assert.deepEqual(days("old gym"), ["2026-12-15", "2027-01-15", "2027-02-15", "2027-03-15", "2027-04-15"]);
  assert.equal(core.inputDate(Calc.nextPayment(d.Recurring[0], new Date(2026, 0, 1))), "2027-02-15"); assert.equal(Calc.recurringIn(d, new Date(2026, 11, 1), new Date(2026, 11, 31)).length, 1);
  near(total(Calc.spending(d)), 100, 0.005, "only the payment that has started");
});

test("TC-REL-023 FR-09 contradictory dates are refused, valid ones and old entries are accepted", () => {
  const x = (s, e, f = "Monthly") => ({ Date: iso(2026, 12, 15), Frequency: f, StartDate: s, EndDate: e });
  assert.equal(paymentDatesProblem(x(null, null)), null); assert.equal(paymentDatesProblem(x(iso(2027, 1, 1), iso(2027, 6, 30))), null); assert.equal(paymentDatesProblem({ Date: iso(2026, 12, 15), Frequency: "Monthly" }), null);
  assert.match(paymentDatesProblem(x(iso(2027, 2, 1), iso(2027, 1, 1))), /before the first payment/); assert.match(paymentDatesProblem(x(iso(2027, 1, 16), iso(2027, 2, 14))), /no payment at all/);
  assert.match(paymentDatesProblem(x("2027-02-31", null)), /valid payment date/); assert.match(paymentDatesProblem(x(iso(2027, 1, 1), null, "One-time")), /no payment at all/);
});

// ================================================================= FR-20 forecast
test("TC-REL-024 FR-20 the forecast contains the usual spending as its own estimate: regular profile, 4 December to the end of February", () => {
  const d = use({ Expenses: REGULAR, Incomes: [I(8850, iso(2026, 6, 10))], Loans: [{ Id: "l", Name: "SYNTH car", Remaining: 20000, MonthlyPayment: 720, EndDate: iso(2029, 3, 16) }], Recurring: [R("stream", 49, iso(2026, 10, 5))] });
  const f = forecast(d, new Date(2027, 1, 28));                                               // 3 salaries, 3 instalments, 3 × 49; usual: 15 169/3 × (28/31 + 1 + 1)
  near(f.income, 26550); near(f.scheduled, 3 * 720 + 3 * 49); near(f.usual.perMonth, 15169 / 3); near(f.ordinary, 15169 / 3 * (28 / 31 + 2)); near(f.net, 26550 - 2307 - 15169 / 3 * (28 / 31 + 2));
});

test("TC-REL-025 FR-20 without one complete month there is no net figure, only what is scheduled", () => {
  for (const Expenses of [[], [E(2026, 12, 1, 80), E(2026, 12, 2, 80), E(2026, 12, 3, 80)]]) {
    const f = forecast(use({ Expenses, Incomes: [I(5000, iso(2026, 12, 10))], Recurring: [R("rent", 2000, iso(2026, 12, 10))] }), new Date(2026, 11, 31));
    assert.equal(f.usual.available, false); assert.equal(f.net, null); assert.equal(f.ordinary, null); near(f.scheduledBalance, 3000);
  }
  const bad = forecast(use({ Expenses: [...REGULAR, E(2026, 11, 2, "??")] }), new Date(2026, 11, 31)); assert.equal(bad.net, null); assert.equal(bad.usual.unknown, true);
});

test("TC-REL-026 FR-20 no double counting: a rent on the calendar (🔁 or regular payment, also one that starts later) and loan instalments leave the usual spending", () => {
  const months = [9, 10, 11], food = months.flatMap(m => [3, 11, 21].map(x => E(2026, m, x, 300))), rent = x => months.map(m => E(2026, m, 1, 2000, { Category: "Housing / rent", Description: "SYNTH landlord", ...(m === 11 ? x : {}) }));
  const usual = p => Calc.ordinarySpending(use(p)).perMonth;
  near(usual({ Expenses: [...food, ...rent({})] }), 2900, 0.005, "not on the calendar: ordinary spending"); near(usual({ Expenses: [...food, ...rent({ Repeat: "Monthly" })] }), 900, 0.005, "marked 🔁");
  near(usual({ Expenses: [...food, ...rent({})], Recurring: [R("SYNTH landlord", 2000, iso(2026, 12, 1), { Category: "Housing / rent" })] }), 900, 0.005, "regular payment");
  near(usual({ Expenses: [...food, ...rent({})], Recurring: [R("SYNTH landlord", 2000, iso(2026, 12, 1), { Category: "Housing / rent", StartDate: iso(2026, 12, 1) })] }), 900, 0.005, "regular payment that starts now");
  near(usual({ Expenses: [...food, ...months.map(m => E(2026, m, 5, 720, { Category: "Loan payments" }))], Loans: [{ Id: "l", Name: "L", Remaining: 5000, MonthlyPayment: 720, EndDate: iso(2028, 1, 5) }] }), 900, 0.005, "loan instalments");
});

test("TC-REL-027 FR-20 an unknown amount on the calendar keeps the forecast unknown instead of counting as 0", () => {
  const d = use({ Expenses: REGULAR, Recurring: [R("bad", "12,5x", iso(2026, 12, 10))] }), f = forecast(d, new Date(2026, 11, 31)); assert.ok(Number.isNaN(f.scheduled)); assert.equal(f.net, null);
  assert.ok(Number.isNaN(schedule(d).find(s => s.kind === "recurring").amount));
});

// ================================================================= FR-17 budget pace
test("TC-REL-028 FR-17 one purchase on the 4th gives no projection and no warning; the actual use of the limit stays", () => {
  const d = use({ Expenses: [E(2026, 12, 4, 250)], Budgets: [{ Category: "Food & groceries", MonthlyLimit: 1000 }] }), h = budgetDash(d).html;
  assert.equal(Calc.budgetPace(d, ["Food & groceries"]).available, false); assert.ok(!/exceed/i.test(h)); assert.match(h, /data-pace="no"/); assert.match(h, /250,00\szł/); assert.match(h, /25%/);
});

test("TC-REL-029 FR-17 with enough entries the projection follows the pace, counts single payments once, and does not contradict the label", () => {
  at(2026, 12, 10); const Budgets = [{ Category: "Food & groceries", MonthlyLimit: 1000 }, { Category: "Housing / rent", MonthlyLimit: 2500 }];
  const d = use({ Expenses: [2, 5, 9].map(x => E(2026, 12, x, 200)).concat(E(2026, 12, 1, 2400, { Category: "Housing / rent" })), Budgets }), p = Calc.budgetPace(d, Budgets.map(b => b.Category));
  assert.equal(p.available, true); near(p.projected, 2400 + 600 + 600 / 10 * 21); const h = budgetDash(d).html;       // 4 260 of 3 500
  assert.match(h, /data-pace="yes"/); assert.match(h, /may exceed your budget by about 760,00\szł/); assert.ok(!/On Track/.test(h), "no 'On Track' next to a warning");
  at(2026, 12, 6); assert.equal(Calc.budgetPace(d, ["Food & groceries"]).available, false, "six days are too few");
});

// ================================================================= FR-08 maturity in the shared schedule
test("TC-REL-030 FR-08 a maturity date is a dated event without money; a profile without it has none, and nothing is invented", () => {
  const h = (Id, x = {}) => ({ Id, Name: Id, Place: "Bank", Amount: 10000, Currency: "PLN", RatePercent: 5, Safe: true, ...x }), d = use({ Holdings: [h("lokata", { MaturityDate: iso(2026, 12, 20) }), h("konto")] }), e = events(d, new Date(2026, 11, 4), new Date(2026, 11, 31));
  assert.deepEqual(e.map(x => [x.kind, core.inputDate(x.date), x.type, x.amount]), [["maturity", "2026-12-20", "info", 0]]); assert.equal(d.Holdings[1].MaturityDate, undefined); near(forecast(d, new Date(2026, 11, 31)).income, 0);
});

// ================================================================= the same defects through interfaces that c97619f has as well
// (these fail there with a wrong RESULT, not because a function is missing)
const summary = period => { const rows = reportSections(reportRange({ period })).find(x => x[0] === "summary")[2]; return l => rows.find(x => x[0].trim() === l)?.[1]; };

test("TC-REL-031 FR-02 the report summary of 'Last 12 months' and 'Everything' covers the stated period: 36 000 zł of salary since June", () => {
  use(O14["income+expenses"]); near(summary("last12")("Inflows in this period"), 36000); near(summary("all")("Inflows in this period"), 36000); near(summary("thisYear")("Inflows in this period"), 36000);
});

test("TC-REL-032 FR-03 the report summary never turns an unreadable amount into 0", () => {
  use({ Expenses: [E(2026, 11, 5, 250), E(2026, 11, 6, "12,5x")], Incomes: [I(6000, iso(2026, 6, 10))] }); const v = summary("lastMonth")("Outflows in this period");
  assert.notEqual(v, 0); assert.notEqual(v, 250); assert.equal(v, "unknown"); near(summary("lastMonth")("Inflows in this period"), 6000, 0.005, "what is known stays known");
});

test("TC-REL-033 FR-17 the Budget page makes no forecast from one purchase", () => {
  const h = budgetDash(use({ Expenses: [E(2026, 12, 4, 250)], Budgets: [{ Category: "Food & groceries", MonthlyLimit: 1000 }] })).html;
  assert.ok(!/exceed/i.test(h), "no warning"); assert.ok(!/1.937,50/.test(h), "not 250 / 4 × 31 = 1 937,50 zł"); assert.match(h, /250,00/);
});

test("TC-REL-034 FR-04 a payment that ended is not in the report of a later month, one that starts later is not in an earlier one", () => {
  use({ Expenses: [E(2026, 9, 2, 10), E(2026, 11, 2, 10)], Recurring: [R("ended", 200, iso(2026, 9, 15), { EndDate: iso(2026, 10, 14) }), R("later", 300, iso(2026, 12, 15), { StartDate: iso(2026, 12, 15) })] });
  near(summary("lastMonth")("Outflows in this period"), 10);
});
