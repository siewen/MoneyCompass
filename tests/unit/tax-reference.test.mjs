// Payroll and tax reference tests for taxes.js / tax-rates.js (2026 rules, Poland).
// STATUS OF THE REFERENCES: the expected values below come from hand calculations from official parameters recorded in the MC-QA-01 Rev2
// audit (evidence/tax/TAX_VERIFICATION.md). They have NOT been certified by an accountant or tax adviser. Cases whose expected value is
// still disputed or lacks specialist confirmation are registered in tests/known-failures.json with status "reference-pending-validation"
// and are assigned to MC-CALC-01 for validation. Nothing here corrects taxes.js or tax-rates.js.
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
  near(t.calcYear(10000, { contract: "b2b", taxForm: "lump", lumpRate: 0.12, zus: "full" }).health, 7973.58, 1, "TAX-003");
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
  const b3 = t.calcYear(8000, { contract: "b2b", taxForm: "linear", zus: "plus", zusPlusIncome: 60000 });
  const base = b3.first.pension / TAX.b2b.zus.pref.pension;           // base implied by the first month's pension contribution
  near(base, 4500, 1, "TAX-007 base implied by the app " + Math.round(base * 100) / 100 + " (the app divides by 365)");
});

test("TC-TAX-010 TAX-009 ryczałt rate list offers only general rates (12.5 % and 2 % are not general ryczałt rates)", () => {
  const general = new Set([0.17, 0.15, 0.14, 0.12, 0.10, 0.085, 0.055, 0.03]);   // Rev2 TAX-009: 12.5 % and 2 % are not general ryczałt rates (reference pending validation)
  const offered = TAX.b2b.lumpRates.filter(r => !general.has(r));
  assert.deepEqual(offered, [], "TAX-009: non-general rates offered: " + offered.join(", "));
});
