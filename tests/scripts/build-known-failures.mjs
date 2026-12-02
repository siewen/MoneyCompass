// Generates tests/known-failures.json (the machine-readable known-baseline-failure registry) from the table below.
// Run once when a milestone changes the table:  node tests/scripts/build-known-failures.mjs
// Severity, evidence class and responsible milestone come from MC-QA-01 Rev2 (13_FINDINGS.csv). status:
//   confirmed-defect               Rev2 verified the defect; the test states the correct behaviour
//   reference-pending-validation   the expected value is an auditor-computed reference awaiting independent financial/tax validation (MC-CALC-01); NOT certified
//   blocked                        cannot run without owner-supplied input (licence key); skipped conditionally, never silently
import { writeFileSync } from "node:fs";
const E = (testId, runner, findingId, severity, milestone, signature, reason, o = {}) => ({ findingId, testId, runner, expectedFailureReason: reason, signature, severity, evidenceClassification: o.evidence || "Rev2 VERIFIED; executed-behaviour test", responsibleMilestone: milestone, status: o.status || "confirmed-defect", ...(o.alt ? { alternativeVerification: o.alt } : {}) });
const D = "MC-DATA-01", R = "MC-RATES-01", C = "MC-CALC-01";
const TAXREF = { evidence: "Rev2 VERIFIED against auditor-computed reference (hand-derived from official rules); NOT independently certified", status: "reference-pending-validation" };
const entries = [
  E("TC-STO-001", "node", "DATA-001", "CRITICAL", D, "DATA-001: the unreadable stored profile was overwritten", "Start-up load treats an unreadable profile as empty and the language save overwrites it"),
  E("TC-STO-002", "node", "DATA-001", "CRITICAL", D, "DATA-001: the unreadable value was changed by an automatic write", "Same root cause with an empty stored value"),
  E("TC-STO-003", "node", "DATA-001", "CRITICAL", D, "DATA-001: automatic writes destroyed unreadable data", "No recovery step before writes resume"),
  E("TC-BRW-010", "playwright", "DATA-001", "CRITICAL", D, "DATA-001: the damaged profile bytes were replaced", "Real start-up in a browser replaces the damaged profile bytes"),
  E("TC-STO-004", "node", "DATA-002", "HIGH", D, "DATA-002:", "A damaged index is replaced by an empty one and the stored profiles are orphaned"),
  E("TC-BRW-011", "playwright", "DATA-002", "HIGH", D, "DATA-002: stored expenses not reachable", "Same defect observed through the running application"),
  E("TC-BAK-001", "node", "DATA-003", "HIGH", D, "DATA-003: the built-in backup key opens the file", "Automatic backups use a key contained in the public source (obfuscation, not encryption)"),
  E("TC-BRW-021", "playwright", "DATA-004", "HIGH", D, "DATA-004: profile A's backup file now contains profile", "Backup reads State.data after the awaited permission prompt, so a profile switch mixes profiles"),
  E("TC-BRW-022", "playwright", "DATA-004", "HIGH", D, "DATA-004: file chosen for profile A holds", "The chosen file is registered for the profile that is current after the picker returns"),
  E("TC-BRW-014", "playwright", "DATA-005", "HIGH", D, "DATA-005: no profile file was produced for a free user", "Save profile requires Pro; essential backup is paywalled", { evidence: "Rev2 SOURCE-CONFIRMED; executed in browser" }),
  E("TC-BRW-019", "playwright", "DATA-016", "MEDIUM", "MC-DATA-HF-01", "DATA-016: after restoring a file, nothing in storage still holds the data that was replaced", "Restoring a profile file replaces all data after one confirmation and keeps no safety copy"),
  E("TC-BRW-016", "playwright", "DATA-006", "HIGH", D, "DATA-006: stored expenses after simultaneous edits", "Last write wins; one tab's edit is lost"),
  E("TC-BRW-017", "playwright", "DATA-006", "HIGH", D, "DATA-006: an unrelated key change in another tab", "Any mc-* key change reloads the profile and discards unsaved edits"),
  E("TC-BAK-003", "node", "DATA-008", "MEDIUM", D, "DATA-008: the file was decrypted with the key stored in localStorage", "The derived file key is stored raw in localStorage"),
  E("TC-STO-011", "node", "DATA-010", "MEDIUM", D, "DATA-010: income total is NaN", "Shallow profile validation lets wrong-typed values propagate"),
  E("TC-BRW-025", "playwright", "DATA-014", "MEDIUM", "MC-DATA-HF-01", "DATA-014: backup file holds", "After the first automatic-backup error later automatic backups stop", { status: "blocked", evidence: "Rev2 VERIFIED (with an in-memory test-only Pro flag, which MC-TEST-01 does not use)", alt: "Run with a licence key supplied by the owner in MC_TEST_LICENCE_KEY (the test then executes); otherwise reproduce manually with a Pro profile: choose a backup file, make the file unwritable, edit twice, restore access, edit again and compare the file with the profile." }),
  E("TC-STO-012", "node", "DATA-015", "LOW", D, "DATA-015: normalised data inherits", "__proto__ keys in imported JSON change the prototype of the normalised data"),
  E("TC-CSV-012", "node", "DATA-017", "LOW", D, "DATA-017: 1 of 3 rows", "An unbalanced quote swallows following rows without a warning"),
  E("TC-RAT-028", "node", "RATES-001", "MEDIUM", R, "RATES-001: Rates.data.LoanOffers is", "The client ignores LoanOffers in rates.json"),
  E("TC-RAT-027", "node", "RATES-001", "MEDIUM", R, "RATES-001: baseline rates.json has no LoanOffers", "No loan offers are ever published"),
  E("TC-RAT-009", "node", "RATES-002", "HIGH", R, "RATES-002: the offer valid until 15.01.2020 is still published", "The collector never drops offers whose stated validity has ended"),
  E("TC-RAT-021", "node", "RATES-002", "HIGH", R, "RATES-002 expired offers published: Erste", "The baseline dataset publishes the expired Erste edition"),
  E("TC-RAT-003", "node", "RATES-003", "HIGH", R, "RATES-003: 8 valid offers parsed, 6 published", "Each ranking page is truncated to its top six rows"),
  E("TC-RAT-004", "node", "RATES-004", "MEDIUM", R, "RATES-004: Updated advanced", "Updated is set unconditionally even when every source failed"),
  E("TC-RAT-005", "node", "RATES-005", "MEDIUM", R, "RATES-005: savings were not refreshed because deposits failed", "Savings and deposits refresh only when both lists parse"),
  E("TC-RAT-006", "node", "RATES-006", "MEDIUM", R, "RATES-006: Days 90 was assumed", "A missing duration is replaced by an assumed 90 or 365 days"),
  E("TC-BRW-018", "playwright", "RATES-025", "MEDIUM", R, "RATES-025: the Compare Offers page text names no verification date", "Compare Offers shows offers without stating when they were verified", { status: "blocked", evidence: "Rev2 VERIFIED (with an in-memory test-only Pro flag); never executed in MC-TEST-01", alt: "Run with a licence key supplied by the owner in MC_TEST_LICENCE_KEY, or open Compare Offers with a Pro profile and read the page text for a verification date (Rev2 evidence/workflows-2-result.json W12)." }),
  E("TC-RAT-029", "playwright-free-node", "RATES-007", "HIGH", R, "RATES-007: StandardRate 0", "An unknown standard rate becomes 0, so post-promotion interest is zero"),
  E("TC-RAT-007", "node", "RATES-008", "MEDIUM", R, "RATES-008: MaxAmount 1000000", "The per-customer total is captured instead of the per-deposit limit"),
  E("TC-RAT-008", "node", "RATES-009", "MEDIUM", R, "RATES-009: Details length", "Conditions are truncated to 160 characters with an ellipsis"),
  E("TC-RAT-026", "node", "RATES-010", "MEDIUM", R, "RATES-010: 12 of 12 offers lack an official link", "No published offer links to an official bank page"),
  E("TC-RAT-031", "node", "RATES-015", "LOW", C, "RATES-015: nominal rate mixed with RRSO", "Loan offers are sorted by nominal rate when present, otherwise RRSO"),
  E("TC-RAT-030", "node", "RATES-016", "LOW", R, "RATES-016: Usd -5", "The client adopts rates.json without range validation"),
  E("TC-RAT-022", "node", "RATES-019", "HIGH", R, "RATES-019: published 3.5 (lower tier)", "ING OKO Bonus published at the lower tier", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot)" }),
  E("TC-RAT-023", "node", "RATES-019", "HIGH", R, "RATES-019: 100 - 150 000", "Raiffeisen validity text states a superseded start date", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot)" }),
  E("TC-RAT-024", "node", "RATES-019", "HIGH", R, "RATES-019/008: MaxAmount 1000000", "Inbank per-deposit maximum is wrong", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot)" }),
  E("TC-RAT-025", "node", "RATES-020", "HIGH", R, "RATES-020 missing: Nest", "Banks with officially higher savings rates are absent from the dataset", { evidence: "Rev2 VERIFIED against official sources retrieved 2026-12-02 (fixture snapshot; Credit Agricole/BOS unconfirmed and excluded)" }),
  E("TC-RAT-010", "node", "RATES-021", "MEDIUM", "MC-RATES-02", "RATES-021: only https://rankomat.pl", "Only the 12-month deposit ranking is collected", { evidence: "Rev2 VERIFIED; coverage limitation expressed as a test" }),
  E("TC-CAL-007", "node", "CALC-002", "MEDIUM", C, "CALC-002: NaN gross interest", "Non-finite principal yields NaN"),
  E("TC-CAL-008", "node", "CALC-002", "MEDIUM", C, "CALC-002: NaN net interest", "Non-numeric stored rate yields NaN"),
  E("TC-CAL-012", "node", "CALC-001", "HIGH", C, "CALC-001: '1,234' is read as 1.234", "The number parser reads a comma-thousands string as a decimal", { evidence: "Rev2 VERIFIED; expected value is the unambiguous English-locale reading, locale policy to be confirmed in MC-CALC-01" }),
  E("TC-CAL-022", "node", "CALC-004", "LOW", C, "CALC-004: a USD amount is converted to 0 PLN", "A missing exchange rate converts to zero"),
  E("TC-CAL-029", "node", "CALC-005", "LOW", C, "CALC-005: 12561.78", "netFromGross returns the annual average net"),
  E("TC-CAL-018", "node", "CALC-010", "LOW", C, "CALC-010: Infinity%", "Savings-rate text prints Infinity with zero income"),
  E("TC-CAL-023", "node", "CALC-011", "MEDIUM", C, "CALC-011: an invalid date silently became today", "parseDate maps invalid strings to today"),
  E("TC-SW-008", "node", "SW-001", "MEDIUM", R, "SW-001: index.html served as 200 for a script request", "The offline fallback answers any failed same-origin request with index.html", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-004", "playwright", "SW-001", "MEDIUM", R, "SW-001: HTTP 200 text/html", "Same defect in a real browser"),
  E("TC-SW-002", "node", "SW-002", "MEDIUM", R, "SW-002: 9 modules not precached", "Nine reachable modules are not in the precache list", { evidence: "Rev2 VERIFIED; static analysis" }),
  E("TC-SWB-003", "playwright", "SW-002", "MEDIUM", R, "SW-002: modules unavailable offline", "The nine modules are unavailable offline after a normal online session"),
  E("TC-SW-010", "node", "SW-004", "LOW", R, "SW-004: 4 rates.json entries", "Each refresh creates a new rates.json cache entry", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-007", "playwright", "SW-004", "LOW", R, "SW-004: 4 rates.json cache entries", "Same defect in a real browser"),
  E("TC-SWB-010", "playwright", "SW-007", "LOW", R, "SW-007: offline reload after the first visit shows", "Offline reload before a controlled reload leaves only a placeholder"),
  E("TC-SW-009", "node", "SW-008", "MEDIUM", R, "SW-008: status 503, cached copy ignored", "A 5xx response is returned although a cached copy exists", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-005", "playwright", "SW-008", "MEDIUM", R, "SW-008: the application did not start", "Same defect in a real browser"),
  E("TC-SW-011", "node", "SW-009", "MEDIUM", R, "SW-009: installation rejected", "addAll is all-or-nothing: one failing precache URL aborts installation", { evidence: "Rev2 VERIFIED; modelled worker logic (Node)" }),
  E("TC-SWB-006", "playwright", "SW-009", "MEDIUM", R, "SW-009: no active service worker", "Same defect in a real browser"),
  E("TC-SWB-008", "playwright", "SW-010", "LOW", R, "SW-010: offline rates.json has Usd=3.91", "Offline serves the oldest cached rates.json"),
  E("TC-TAX-004", "node", "TAX-001", "HIGH", C, "TAX-001 expected 5822.39", "Under-26 relief applied to income after ZUS and costs", TAXREF),
  E("TC-TAX-005", "node", "TAX-002", "HIGH", C, "TAX-002 expected 11520", "Under-26 relief offered for a contract of mandate (umowa o dzieło)", TAXREF),
  E("TC-TAX-006", "node", "TAX-003", "HIGH", C, "TAX-003 expected 7973.58", "Ryczałt health contribution uses the annual bracket for all months", TAXREF),
  E("TC-TAX-007", "node", "TAX-004", "HIGH", C, "TAX-004 (tax with flag", "A stale under-26 flag from another contract type changes B2B scale tax", TAXREF),
  E("TC-TAX-009", "node", "TAX-007", "MEDIUM", C, "TAX-007 base implied by the app", "Mały ZUS Plus base divides by 365", TAXREF),
  E("TC-TAX-008", "node", "TAX-008", "LOW", C, "TAX-008 (reference depends on payroll practice", "Above the threshold the reduction is taken at once; payroll practice itself is unverified", TAXREF),
  E("TC-TAX-010", "node", "TAX-009", "LOW", C, "TAX-009: non-general rates offered", "The lump-sum rate list offers non-general rates", TAXREF),
];
for (const e of entries) if (e.runner === "playwright-free-node") e.runner = "node";
writeFileSync(new URL("../known-failures.json", import.meta.url), JSON.stringify({ _comment: "MC-TEST-01 known-baseline-failure registry. Generated by tests/scripts/build-known-failures.mjs. Each entry is a test that is EXPECTED to fail on the baseline until the responsible milestone fixes the defect; the gate checks the failure signature.", baselineCommit: "f33968aebe79fdfe093b76a2450824c17beec297", entries }, null, 1) + "\n");
console.log(entries.length, "entries");
