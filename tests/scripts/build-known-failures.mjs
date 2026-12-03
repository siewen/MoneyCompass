// Generates tests/known-failures.json (the machine-readable known-baseline-failure registry) from the table below.
// Run once when a milestone changes the table:  node tests/scripts/build-known-failures.mjs
// Severity, evidence class and responsible milestone come from MC-QA-01 Rev2 (13_FINDINGS.csv). status:
//   confirmed-defect               Rev2 verified the defect; the test states the correct behaviour
//   reference-pending-validation   the expected value is an auditor-computed reference awaiting independent financial/tax validation (MC-CALC-01); NOT certified
//   blocked                        cannot run without owner-supplied input (licence key); skipped conditionally, never silently
import { writeFileSync } from "node:fs";
const E = (testId, runner, findingId, severity, milestone, signature, reason, o = {}) => ({ findingId, testId, runner, expectedFailureReason: reason, signature, severity, evidenceClassification: o.evidence || "Rev2 VERIFIED; executed-behaviour test", responsibleMilestone: milestone, status: o.status || "confirmed-defect", failureKind: "assertion", ...(o.blocker ? { blockedReasonCode: o.blocker } : {}), ...(o.alt ? { alternativeVerification: o.alt } : {}) });
const D = "MC-DATA-01", R = "MC-RATES-01", C = "MC-CALC-01";
const TAXREF = { evidence: "Rev2 VERIFIED against auditor-computed reference (hand-derived from official rules); NOT independently certified", status: "reference-pending-validation" };
const entries = [
  E("TC-BAK-001", "node", "DATA-003", "HIGH", D, "DATA-003: the built-in backup key opens the file without any user secret", "Automatic backups use a key contained in the public source (obfuscation, not encryption)"),
  E("TC-BRW-018", "playwright", "RATES-025", "MEDIUM", R, "RATES-025: the Compare Offers page text names no verification date", "Compare Offers shows offers without stating when they were verified", { status: "blocked", blocker: "OWNER_LICENCE_KEY_REQUIRED", evidence: "Rev2 VERIFIED (with an in-memory test-only Pro flag); never executed in MC-TEST-01; the signature below is provisional", alt: "Run with a licence key supplied by the owner in MC_TEST_LICENCE_KEY, or open Compare Offers with a Pro profile and read the page text for a verification date (Rev2 evidence/workflows-2-result.json W12)." }),
  E("TC-RAT-026", "node", "RATES-010", "MEDIUM", "MC-RATES-02", "RATES-010: 12 of 29 offers lack an official link", "Savings and deposit records taken from rankings have no official bank link (MC-RATES-01: all 17 officially verified offers link to the bank page, and only those are compared; the 12 ranking records need official sources)", { evidence: "Rev2 VERIFIED; MC-RATES-01: re-targeted to the schema-2 dataset of 2026-12-03" }),
  E("TC-RAT-023", "node", "RATES-019", "HIGH", "MC-RATES-02", "RATES-019: 100 - 150 000 zł · Dla nowych klientów Konto osobiste Aktualna promocja trwa od 12.10.2026 r.", "Raiffeisen validity text states a superseded start date (the ranking still states it; MC-RATES-01 collects no official Raiffeisen page, so the record is published only as unverified ranking data and never compared)", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot); MC-RATES-01: re-targeted to the schema-2 dataset written from the live sources on 2026-12-03 (fixture live-dataset-2026-12-03.json)" }),
  E("TC-RAT-024", "node", "RATES-019", "HIGH", "MC-RATES-02", "RATES-019/008: MaxAmount 50000", "Inbank per-deposit maximum differs from the official one (MC-RATES-01 corrected the per-customer-total capture, RATES-008; the ranking itself states 50 000 zł and no official Inbank page is collected; the record is unverified ranking data and never compared)", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot); MC-RATES-01: re-targeted to the schema-2 dataset written from the live sources on 2026-12-03 (fixture live-dataset-2026-12-03.json)" }),
  E("TC-RAT-025", "node", "RATES-020", "HIGH", "MC-RATES-02", "RATES-020 missing: Nest, Pekao, Millennium, mBank, Alior", "Banks with officially higher savings rates are absent from the dataset (coverage: MC-RATES-02)", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot); MC-RATES-01: re-targeted to the schema-2 dataset written from the live sources on 2026-12-03 (fixture live-dataset-2026-12-03.json); Credit Agricole/BOS unconfirmed and excluded" }),
  E("TC-CAL-007", "node", "CALC-002", "MEDIUM", C, "CALC-002: NaN gross interest for an infinite amount", "Non-finite principal yields NaN"),
  E("TC-CAL-008", "node", "CALC-002", "MEDIUM", C, "CALC-002: NaN net interest for a non-numeric rate", "Non-numeric stored rate yields NaN"),
  E("TC-CAL-012", "node", "CALC-001", "HIGH", C, "CALC-001: '1,234' is read as 1.234 (1000× error) 1.234 !== 1234", "The number parser reads a comma-thousands string as a decimal", { evidence: "Rev2 VERIFIED; expected value is the unambiguous English-locale reading, locale policy to be confirmed in MC-CALC-01" }),
  E("TC-CAL-022", "node", "CALC-004", "LOW", C, "CALC-004: a USD amount is converted to 0 PLN", "A missing exchange rate converts to zero"),
  E("TC-CAL-029", "node", "CALC-005", "LOW", C, "CALC-005: 12561.78 is the annual average, matching neither month 1 nor month 12", "netFromGross returns the annual average net"),
  E("TC-CAL-018", "node", "CALC-010", "LOW", C, "CALC-010: Infinity%", "Savings-rate text prints Infinity with zero income"),
  E("TC-CAL-023", "node", "CALC-011", "MEDIUM", C, "CALC-011: an invalid date silently became today", "parseDate maps invalid strings to today"),
  E("TC-SW-008", "node", "SW-001", "MEDIUM", R, "SW-001: index.html served as 200 for a script request", "The offline fallback answers any failed same-origin request with index.html", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-004", "playwright", "SW-001", "MEDIUM", R, "SW-001: HTTP 200 text/html; charset=utf-8 for a missing script", "Same defect in a real browser"),
  E("TC-SW-002", "node", "SW-002", "MEDIUM", R, "SW-002: 9 modules not precached: js/about-help.js, js/alive.js, js/dash.js, js/export-dialog.js, js/nw.js, js/ov-charts.js, js/page-head.js, js/tax-rates.js, js/taxes.js", "Nine reachable modules are not in the precache list", { evidence: "Rev2 VERIFIED; static analysis" }),
  E("TC-SWB-003", "playwright", "SW-002", "MEDIUM", R, "SW-002: modules unavailable offline: taxes, tax-rates, page-head, about-help, alive, dash, export-dialog, nw, ov-charts", "The nine modules are unavailable offline after a normal online session"),
  E("TC-SWB-010", "playwright", "SW-007", "LOW", R, "SW-007: offline reload after the first visit shows \"MoneyCompass…\"", "Offline reload before a controlled reload leaves only a placeholder"),
  E("TC-SW-009", "node", "SW-008", "MEDIUM", R, "SW-008: status 503, cached copy ignored 503 !== 200", "A 5xx response is returned although a cached copy exists", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-005", "playwright", "SW-008", "MEDIUM", R, "SW-008: the application did not start (503 on charts.js, cached copy ignored)", "Same defect in a real browser"),
  E("TC-SW-011", "node", "SW-009", "MEDIUM", R, ["SW-009: installation rejected", "addAll: bad response 503 icons/apple-touch-icon.png"], "addAll is all-or-nothing: one failing precache URL aborts installation", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-006", "playwright", "SW-009", "MEDIUM", R, "SW-009: no active service worker after one precache URL answered 503", "Same defect in a real browser"),
  E("TC-TAX-004", "node", "TAX-001", "HIGH", C, "TAX-001 expected 5822.39 ±5, got 4415.28", "Under-26 relief applied to income after ZUS and costs", TAXREF),
  E("TC-TAX-005", "node", "TAX-002", "HIGH", C, "TAX-002 expected 11520 ±5, got 1256.64", "Under-26 relief offered for a contract of mandate (umowa o dzieło)", TAXREF),
  E("TC-TAX-006", "node", "TAX-003", "HIGH", C, "TAX-003 expected 7973.58 ±1, got 9966.93", "Ryczałt health contribution uses the annual bracket for all months", TAXREF),
  E("TC-TAX-007", "node", "TAX-004", "HIGH", C, "TAX-004 (tax with flag 841.5 vs without 11612.96) expected 11612.96 ±1, got 841.5", "A stale under-26 flag from another contract type changes B2B scale tax", TAXREF),
  E("TC-TAX-009", "node", "TAX-007", "MEDIUM", C, "TAX-007 base implied by the app 2465.73 (the app divides by 365) expected 4500 ±1, got 2465.72", "Mały ZUS Plus base divides by 365", TAXREF),
  E("TC-TAX-008", "node", "TAX-008", "LOW", C, "TAX-008 (reference depends on payroll practice, not independently confirmed) expected 17140.48 ±5, got 15940.48", "Above the threshold the reduction is taken at once; payroll practice itself is unverified", TAXREF),
  E("TC-TAX-010", "node", "TAX-009", "LOW", C, "TAX-009: non-general rates offered: 0.125, 0.02", "The lump-sum rate list offers non-general rates", TAXREF),
];
for (const e of entries) if (e.runner === "playwright-free-node") e.runner = "node";
// Resolved by MC-DATA-HF-01 (entries removed from the registry; the tests now PASS and guard the corrected behaviour). Kept here for traceability.
const resolved = {
  "DATA-001": { tests: ["TC-STO-001", "TC-STO-002", "TC-STO-003", "TC-BRW-010"], by: "MC-DATA-HF-01", note: "unreadable profile data is never overwritten; saving is blocked until an explicit recovery" },
  "DATA-002": { tests: ["TC-STO-004", "TC-BRW-011"], by: "MC-DATA-HF-01", note: "a damaged or missing profile list is rebuilt from validated records; nothing is deleted" },
  "DATA-004": { tests: ["TC-BRW-021", "TC-BRW-022"], by: "MC-DATA-HF-01", note: "a backup job is bound to the profile it was started for" },
  "DATA-005": { tests: ["TC-BRW-014"], by: "MC-DATA-HF-01", note: "saving, restoring and automatic backup are available to free users" },
  "DATA-014": { tests: ["TC-BRW-025"], by: "MC-DATA-HF-01", note: "was BLOCKED (OWNER_LICENCE_KEY_REQUIRED); now runs without a licence and passes" },
  "DATA-016": { tests: ["TC-BRW-019"], by: "MC-DATA-HF-01", note: "a restore keeps a verified recovery copy of the replaced data" },
  // Resolved by MC-DATA-01 (before/after evidence: MC-DATA-01 evidence/before and evidence/after). TC-BAK-001 (DATA-003) stays registered: DATA-003 remains open (the built-in key is retained, not resolved), see 03_REMAINING_OBLIGATIONS.md.
  "DATA-006": { tests: ["TC-BRW-016", "TC-BRW-017"], by: "MC-DATA-01", note: "revision-checked IndexedDB transactions; another window's save makes the next save an explicit conflict (never combined automatically, MC-DATA-01 Rev2) that keeps both versions and asks the user; only a change to the open profile reloads it, never over unsaved edits" },
  "DATA-008": { tests: ["TC-BAK-003"], by: "MC-DATA-01", note: "the password-derived file key is kept in memory for the session only; a password verifier, never a key, is stored; a legacy stored key is removed once the password is proven" },
  "DATA-010": { tests: ["TC-STO-011"], by: "MC-DATA-01", note: "numeric fields of entries and settings are coerced to finite numbers when a profile is loaded" },
  "DATA-015": { tests: ["TC-STO-012"], by: "MC-DATA-01", note: "__proto__, constructor and prototype keys are dropped when a profile is loaded" },
  "DATA-017": { tests: ["TC-CSV-012"], by: "MC-DATA-01", note: "an unbalanced quote is read literally and the import shows a warning" },
  // Resolved by MC-RATES-01 (tests re-targeted to the schema-2 collector, dataset and client gate; before/after evidence in the MC-RATES-01 package).
  // Still open: TC-RAT-023/024 (RATES-019 Raiffeisen, Inbank), TC-RAT-025 (RATES-020), TC-RAT-026 (RATES-010), TC-BRW-018 (RATES-025, blocked).
  "RATES-001": { tests: ["TC-RAT-016", "TC-RAT-027", "TC-RAT-028"], by: "MC-RATES-01", note: "loan offers are published with nominal rate and RRSO apart (bank names read from logo alt text) and adopted by the client as unverified ranking data; the mortgage ranking is rendered by script and yields nothing, so only cash loans are collected" },
  "RATES-002": { tests: ["TC-RAT-009", "TC-RAT-021"], by: "MC-RATES-01", note: "offers whose stated validity ended (Europe/Warsaw date) are dropped and logged; the client re-checks expiry whenever it reads an offer" },
  "RATES-003": { tests: ["TC-RAT-003"], by: "MC-RATES-01", note: "every distinct valid row is published; no top-N cut" },
  "RATES-004": { tests: ["TC-RAT-004"], by: "MC-RATES-01", note: "Updated advances only when something was refreshed; the attempt is recorded separately (LastRunAt, Categories.AttemptedAt)" },
  "RATES-005": { tests: ["TC-RAT-005"], by: "MC-RATES-01", note: "every source and category is collected and retained on its own" },
  "RATES-006": { tests: ["TC-RAT-006"], by: "MC-RATES-01", note: "a duration the source does not state stays null and is listed as missing" },
  "RATES-007": { tests: ["TC-RAT-029"], by: "MC-RATES-01", note: "an unknown standard rate stays null in the dataset, the client and Compare offers" },
  "RATES-008": { tests: ["TC-RAT-007"], by: "MC-RATES-01", note: "the amount is read only from the start of the conditions; per-customer totals stay in the condition text" },
  "RATES-009": { tests: ["TC-RAT-008"], by: "MC-RATES-01", note: "conditions are kept whole" },
  "RATES-015": { tests: ["TC-RAT-031"], by: "MC-RATES-01", note: "loan offers are ranked on RRSO only; the repayment calculation in debts.js that uses the nominal rate is recorded for MC-CALC-01, not changed" },
  "RATES-016": { tests: ["TC-RAT-030"], by: "MC-RATES-01", note: "the client validates the dataset (schema, every record, market ranges) and keeps its previous data when a file is refused" },
  "RATES-019": { tests: ["TC-RAT-022"], by: "MC-RATES-01", partial: true, note: "ING OKO Bonus is read from the official page (4.5% with all conditions, 3.5% without); the expired edition is dropped (RATES-002); Raiffeisen and Inbank stay open (TC-RAT-023/024)" },
  "RATES-021": { tests: ["TC-RAT-010"], by: "MC-RATES-01", partial: true, note: "official Toyota Bank deposit tables give 1, 3, 6, 9, 12, 24 and 36-month terms; market-wide coverage of other terms remains MC-RATES-02" },
  "SW-004": { tests: ["TC-SW-010", "TC-SWB-007"], by: "MC-RATES-01", note: "rates.json is cached under one key without the query string" },
  "SW-010": { tests: ["TC-SWB-008"], by: "MC-RATES-01", note: "offline serves the newest cached rates.json and marks it X-MC-Offline" },
};
const approvedBlockers = { OWNER_LICENCE_KEY_REQUIRED: { description: "needs a Pro licence key supplied by the owner (the licence is never bypassed)", liftedByEnv: "MC_TEST_LICENCE_KEY" } };
writeFileSync(new URL("../known-failures.json", import.meta.url), JSON.stringify({ approvedBlockers, resolved, _comment: "MC-TEST-01 known-baseline-failure registry. Generated by tests/scripts/build-known-failures.mjs. Each entry is a test that is EXPECTED to fail on the baseline until the responsible milestone fixes the defect; the gate checks the failure signature.", baselineCommit: "f33968aebe79fdfe093b76a2450824c17beec297", entries }, null, 1) + "\n");
console.log(entries.length, "entries");
