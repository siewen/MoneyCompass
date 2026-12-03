// Payroll and tax reference tests for taxes.js / tax-rates.js (2026 rules, Poland).
// STATUS OF THE REFERENCES: the expected values below come from hand calculations from official parameters recorded in the MC-QA-01 Rev2
// audit (evidence/tax/TAX_VERIFICATION.md). They have NOT been certified by an accountant or tax adviser. Cases whose expected value is
// still disputed or lacks specialist confirmation are registered in tests/known-failures.json with status "reference-pending-validation".
// MC-CALC-01 checked the seven disputed references against the statutes (sources and outcome per case in the MC-CALC-01 package,
// 01_CALCULATION_REFERENCE_REGISTER.md); one reference was corrected (TC-TAX-006, justification in the test) and one test was adapted
// to a new input (TC-TAX-009). The other expected values are unchanged; the production code was corrected to meet them.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as t from "../../docs/app/js/taxes.js";
import { TAX } from "../../docs/app/js/tax-rates.js";
beforeEach(async () => { resetStorage(); await core.startStorage(); });   // MC-DATA-01: start-up is asynchronous (was core.loadCurrent())
const near = (a, b, tol, msg) => assert.ok(Number.isFinite(a) && Math.abs(a - b) <= tol, `${msg || ""} expected ${b} ±${tol}, got ${a}`);

test("TC-TAX-001 statutory constants 2026 match the official figures recorded in the audit (ZUS rates and cap, PIT scale, health, KUP)", () => {
  assert.deepEqual([TAX.zus.pension, TAX.zus.disability, TAX.zus.sickness], [0.0976, 0.015, 0.0245]);
  assert.equal(TAX.zusYearLimit, 282600); assert.equal(TAX.health, 0.09);
  assert.deepEqual([TAX.pit.low, TAX.pit.high, TAX.pit.threshold, TAX.pit.taxFree], [0.12, 0.32, 120000, 30000]);
  assert.deepEqual([TAX.kup.standard, TAX.kup.raised], [250, 300]);
  assert.equal(TAX.b2b.zus.full.base, 5652); assert.equal(TAX.b2b.zus.pref.base, 1441.8); assert.equal(TAX.b2b.health.min, 432.54);
  assert.equal(TAX.b2b.healthDeductLimit, 14100); assert.equal(TAX.youngLimit, 85528);
});

test("TC-TAX-002 employment 8 000 gross, PIT-2 filed: social insurance and yearly tax agree with the hand calculation (±12 PLN for whole-zloty payroll rounding)", () => {
  // social = 8 000 × 13.71 % = 1 096.80 ; base = 8 000 − 1 096.80 − 250 = 6 653.20 ; annual tax = 12 % × 12 × 6 653.20 − 3 600 = 5 980.61 (payroll rounding of monthly advances gives 5 976)
  const r = t.calcYear(8000, { contract: "uop", pit2: true });
  near(r.social, 1096.8 * 12, 0.05, "yearly social insurance"); near(r.tax, 5980.61, 12, "yearly PIT");
  near(r.health, (8000 - 1096.8) * 0.09 * 12, 0.05, "yearly health contribution");
});

test("TC-TAX-003 ZUS annual cap: employment 25 000 gross, December insurance = 3 586.12 (hand-computed)", () => {
  // months 1-11 consume 275 000; December pension/disability base 282 600 − 275 000 = 7 600 → 741.76 + 114.00; sickness 2.45 % × 25 000 = 612.50;
  // health 9 % × (25 000 − 1 468.26) = 2 117.86 ; total 3 586.12
  near(t.calcYear(25000, { contract: "uop", pit2: true }).months[11].ins, 3586.12, 0.02);
});

test("TC-TAX-004 TAX-001 under-26 relief is computed on revenue: employment 15 000 gross, yearly PIT 5 822.39", () => {
  near(t.calcYear(15000, { contract: "uop", pit2: true, under26: true }).tax, 5822.39, 5, "TAX-001");
});

test("TC-TAX-005 TAX-002 the under-26 relief is not applied to a contract of specific work (umowa o dzieło): 10 000/month, 20 % costs → yearly PIT 11 520", () => {
  near(t.calcYear(10000, { contract: "dzielo", kupRate: 0.2, under26: true, pit2: false }).tax, 11520, 5, "TAX-002");
});

test("TC-TAX-006 TAX-003 ryczałt health contribution uses the cumulative-revenue bracket: 12 % lump, 10 000/month, full ZUS → 6×498.35 + 6×830.58 = 7 973.58", () => {
  // REFERENCE CORRECTED in MC-CALC-01 (independent justification, not the app's output): art. 81 ust. 2f of the health-care act sets the
  // MONTHLY bracket by revenue since 1 January (months 1–6: 60% base → 498.35; months 7–12: 100% base → 830.58; paid in the year 7 973.58),
  // but ust. 2e sets the YEARLY obligation by the bracket of the whole year's revenue (120 000 → 12 × 9 228.64 × 9 % = 9 966.93), and
  // ust. 2j–2l make the difference (1 993.35) payable with the April contribution of the next year. The original reference 7 973.58 was
  // the in-year payments, compared with the app's YEARLY figure. Source: Dz.U. 2025 poz. 1461 (api.sejm.gov.pl), retrieved 2026-12-03.
  // The rounding of the top-up (1 993.35, or 1 993.38 if ZUS multiplies the rounded monthly amount) is not confirmed: ±0.05 tolerance.
  const r = t.calcYear(10000, { contract: "b2b", taxForm: "lump", lumpRate: 0.12, zus: "full" }), socM = r.social / 12;
  for (let m = 0; m < 12; m++) near(r.months[m].ins - socM, m < 6 ? 498.35 : 830.58, 0.005, "TAX-003 month " + (m + 1));
  near(r.months.reduce((s, x) => s + x.ins - socM, 0), 7973.58, 0.01, "TAX-003 paid in the year");
  near(r.health, 9966.93, 0.05, "TAX-003 yearly obligation"); near(r.healthTopUp, 1993.35, 0.05, "TAX-003 top-up due next April");
});

test("TC-TAX-007 TAX-004 a stale under-26 flag from another contract type does not reduce B2B scale tax", () => {
  const withFlag = t.calcYear(12000, { contract: "b2b", taxForm: "scale", zus: "full", pit2: true, under26: true }).tax;
  const without = t.calcYear(12000, { contract: "b2b", taxForm: "scale", zus: "full", pit2: true, under26: false }).tax;
  near(withFlag, without, 1, "TAX-004 (tax with flag " + withFlag + " vs without " + without + ")");
});

test("TC-TAX-008 TAX-008 above the 120 000 threshold the tax-free reduction stays at 1/12 per month (cumulative tax after month 8: 17 140.48)", () => {
  const e = t.calcYear(20000, { contract: "uop", pit2: true });
  near(e.months.slice(0, 8).reduce((a, x) => a + x.tax, 0), 17140.48, 5, "TAX-008 (reference depends on payroll practice, not independently confirmed)");
});

test("TC-TAX-009 TAX-007 Mały ZUS Plus base follows days of activity (60 000 income over 200 days → base 4 500)", () => {
  // The app has no 'days of activity' input: the base for a 200-day business cannot be expressed. Expected correct behaviour: base = income / days × 30 × 0.5.
  // ADAPTED in MC-CALC-01: the days of activity are now an input (zusPlusDays, art. 18c ust. 2 ustawy o sus), so the 200-day case is passed in.
  const b3 = t.calcYear(8000, { contract: "b2b", taxForm: "linear", zus: "plus", zusPlusIncome: 60000, zusPlusDays: 200 });
  const base = b3.first.pension / TAX.b2b.zus.pref.pension;           // base implied by the first month's pension contribution
  near(base, 4500, 1, "TAX-007 base implied by the app " + Math.round(base * 100) / 100 + " (the app divides by 365)");
});

test("TC-TAX-010 TAX-009 ryczałt rate list offers only general rates (12.5 % and 2 % are not general ryczałt rates)", () => {
  const general = new Set([0.17, 0.15, 0.14, 0.12, 0.10, 0.085, 0.055, 0.03]);   // Rev2 TAX-009: 12.5 % and 2 % are not general ryczałt rates (reference pending validation)
  const offered = TAX.b2b.lumpRates.filter(r => !general.has(r));
  assert.deepEqual(offered, [], "TAX-009: non-general rates offered: " + offered.join(", "));
});

// ---- MC-CALC-01 additions. Hand references from official parameters; legal basis recorded in
//      C:\Siewen\Audits\MoneyCompass\MC-CALC-01\01_CALCULATION_REFERENCE_REGISTER.md (sources retrieved 2026-12-03).

test("TC-TAX-011 under-26 relief on a mandate contract is a revenue exemption: 10 000/month, 20 % costs, no PIT-2 → yearly PIT 2 936.68", () => {
  // social (no voluntary sickness) 1 126/month; revenue months 1–8 exempt (80 000), month 9: 5 528 exempt, 4 472 taxable; months 10–12 taxable.
  // deductible social = 1 126 × 0.4472 + 3 × 1 126 = 3 881.5472; costs 20 % of (taxable revenue − deductible social):
  // (4 472 − 503.5472) × 0.2 + 3 × 8 874 × 0.2 = 6 118.09056; income = 34 472 − 3 881.5472 − 6 118.09056 = 24 472.36224; 12 % = 2 936.68
  near(t.calcYear(10000, { contract: "zlecenie", kupRate: 0.2, under26: true, pit2: false }).tax, 2936.68, 0.05, "zlecenie under 26");
});

test("TC-TAX-012 the under-26 flag reaches the calculation only for employment and mandate contracts (planOpts)", () => {
  for (const [contract, want] of [["uop", true], ["zlecenie", true], ["dzielo", false], ["b2b", false]])
    assert.equal(!!t.planOpts({ contract, under26: true, items: [] }).under26, want, contract);
});

test("TC-TAX-013 Mały ZUS Plus: the Labour/Solidarity Fund is due once the base reaches the minimum wage; days outside 60–366 are flagged", () => {
  // 120 000 over 365 days: 120 000 / 365 × 30 = 9 863.01; × 0.5 = 4 931.51 ≥ 4 806 → FP/FS 2.45 % due: 4 931.51 × 2.45 % = 120.82 a month
  const hi = t.calcYear(8000, { contract: "b2b", taxForm: "linear", zus: "plus", zusPlusIncome: 120000 });
  near(hi.first.pension / TAX.b2b.zus.pref.pension, 4931.51, 0.01, "base");
  near(hi.social / 12, 4931.51 * (0.1952 + 0.08 + 0.0167 + 0.0245), 0.01, "pension + disability + accident + FP/FS");
  // 60 000 over 365 days: 4 931.51 / 2 → 2 465.75 (2 465.753… × 0.5 rounded) < 4 806 → no FP/FS
  const lo = t.calcYear(8000, { contract: "b2b", taxForm: "linear", zus: "plus", zusPlusIncome: 60000 });
  near(lo.social / 12, lo.first.pension / TAX.b2b.zus.pref.pension * (0.1952 + 0.08 + 0.0167), 0.01, "no FP/FS below the minimum wage");
  assert.equal(t.calcYear(8000, { contract: "b2b", taxForm: "linear", zus: "plus", zusPlusIncome: 60000, zusPlusDays: 30 }).zusPlusDaysProblem, true);
});

test("TC-TAX-014 B2B on the tax scale: the 300 zł monthly reduction continues after the 120 000 threshold (art. 31b PIT Act)", () => {
  // revenue 20 000/month, no costs, no ZUS: income 20 000/month; health 9 % = 1 800 (not deductible on the scale).
  // after month 6: 120 000 × 12 % − 6 × 300 = 12 600; month 7: + 20 000 × 32 % − 300 = 6 100 → cumulative 18 700
  const r = t.calcYear(20000, { contract: "b2b", taxForm: "scale", zus: "none", pit2: true });
  near(r.months.slice(0, 7).reduce((s, x) => s + x.tax, 0), 18700, 0.01, "cumulative tax after month 7");
  near(r.tax, 120000 * 0.12 - 3600 + 120000 * 0.32, 0.01, "yearly tax 49 200");
});

// ---- MC-CALC-01 Rev2 additions (hand references; legal basis in the MC-CALC-01 reference register, sources retrieved 2026-12-03)

test("TC-TAX-015 umowa o dzieło with PIT-2 filed at the payer: the monthly 300 zł reduction applies (art. 31b PIT Act names the art. 41 ust. 1 payers)", () => {
  // 10 000 a month, 20 % costs, no ZUS: base 8 000; 12 % = 960 − 300 = 660 a month → 7 920 a year (without PIT-2: 11 520, TC-TAX-005)
  near(t.calcYear(10000, { contract: "dzielo", kupRate: 0.2, pit2: true }).tax, 7920, 0.5, "dzieło with PIT-2");
  assert.equal(t.planOpts({ contract: "dzielo", pit2: true, items: [] }).pit2, true, "the screen's PIT-2 choice reaches the calculation (was: forced off)");
  assert.equal(t.planOpts({ contract: "dzielo", pit2: false, items: [] }).pit2, false);
});

test("TC-TAX-016 B2B flat tax deducts the health insurance paid (as the screen now says); the ryczałt deduction is named as not included", async () => {
  // 10 000 a month, no ZUS: health 4.9 % = 490 (above the 432.54 minimum); 5 880 a year < limit 14 100 → tax 19 % × (10 000 − 490) × 12 = 21 682.80
  const r = t.calcYear(10000, { contract: "b2b", taxForm: "linear", zus: "none" });
  near(r.health, 5880, 0.005); near(r.tax, 21682.8, 0.005);
  const { readFile } = await import("node:fs/promises");
  const src = await readFile(new URL("../../docs/app/js/taxes.js", import.meta.url), "utf8");
  assert.ok(!src.includes("Not included: the deduction of health insurance from the tax (flat tax and lump sum)"), "the old text said the flat tax leaves it out");
  assert.match(src, /Not included: the deduction of part of the health insurance from lump-sum \(ryczałt\) revenue/);
});
