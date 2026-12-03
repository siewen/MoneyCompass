// Builds the findings-to-tests traceability matrix (CSV) from the table below and the latest gate results.
// Usage: node tests/scripts/build-matrix.mjs <gate-baseline.json> <output.csv>
import { readFileSync, writeFileSync } from "node:fs";
const [, , gateFile = "tests/.artifacts/gate-baseline.json", out = "tests/.artifacts/FINDINGS_TO_TESTS_MATRIX.csv"] = process.argv;
const rows = new Map(JSON.parse(readFileSync(gateFile, "utf8")).rows.map(r => [r.id, r]));
const reg = new Map(JSON.parse(readFileSync(new URL("../known-failures.json", import.meta.url), "utf8")).entries.map(e => [e.testId, e]));
// [finding, severity, title, source, tests, automation, limitation, alternative]
const M = [
  ["DATA-001", "CRITICAL", "Corrupted profile silently replaced by an empty profile and overwritten", "Rev2 10_STORAGE; core.js:96-106,181", "TC-STO-001,TC-STO-002,TC-STO-003,TC-BRW-010", "AUTOMATED", "Truncation and empty value simulated; other corruption shapes (wrong types) are covered separately (TC-BRW-012, TC-STO-011)", ""],
  ["DATA-002", "HIGH", "Corrupt or missing index orphans all profiles", "Rev2 10_STORAGE; core.js:80-94", "TC-STO-004,TC-STO-005,TC-BRW-011", "AUTOMATED", "", ""],
  ["DATA-003", "HIGH", "Built-in key makes automatic backups readable by anyone with the source", "Rev2 10_STORAGE; crypt.js:38-56", "TC-BAK-001,TC-BAK-002,TC-BAK-004,TC-BAK-005,TC-BAK-006", "AUTOMATED", "Verifies file-level crypto behaviour only. DATA-003 remains OPEN: MC-DATA-01 retains the built-in key for unprotected automatic backups (not resolved; labelled in the UI as not protected); a file password protects them (TC-BAK-011, TC-BAK-015). TC-BAK-001 stays a registered known failure", "Set a file password (Pro) for protected backups"],
  ["DATA-004", "HIGH", "Backup race mixes profiles when switching", "Rev2 10_STORAGE; backup.js:45-53,79-86,125", "TC-BRW-020,TC-BRW-021,TC-BRW-022,TC-BRW-023,TC-BRW-024", "AUTOMATED_PARTIAL", "OPFS sandbox files, not physical files; the 3-second backupSoon timer path is Pro-gated (BLOCKED, TC-BRW-025); latency is a deterministic gate rather than a real permission prompt", "Manual: Pro profile A with backup file on a real folder, edit, switch to profile B within 3 s while the browser prompts for permission, compare file contents"],
  ["DATA-005", "HIGH", "Essential backup, automatic backup, PIN, bank import are Pro-only", "Rev2 10_STORAGE; backup.js:77,95,130; lock.js:183; import.js:59,92", "TC-BRW-014", "AUTOMATED_PARTIAL", "Only 'Save profile' for a free user is executed; the other gated features are not asserted (a licence policy decision rather than a behaviour contract)", "Owner decision O-0x on free essential backup; manual check of each gate"],
  ["DATA-006", "HIGH", "Cross-tab storage listener reloads on any mc-* key; last write wins", "Rev2 10_STORAGE; main.js:650", "TC-BRW-015,TC-BRW-016,TC-BRW-017,TC-BRW-090,TC-BRW-091,TC-BRW-100,TC-CON-001,TC-CON-002,TC-CON-003,TC-CON-004,TC-CON-005,TC-CON-006,TC-CON-014,TC-CON-016,TC-CON-018,TC-CON-019,TC-CON-026,TC-CON-027", "AUTOMATED", "MC-DATA-01 Rev2: automatic merging removed; another window's save always makes the next save a conflict that keeps both versions (currency conversion + old-currency expense: TC-CON-026, TC-BRW-100). Real tabs of one browser context (TC-BRW-090/091) plus deterministic two-instance tests in Node over a fake IndexedDB; two separate browser processes are not driven", ""],
  ["RATES-002", "HIGH", "Expired offers remain published (Erste)", "Rev2 06_PIPELINE; rates.json; update-rates.mjs", "TC-RAT-009,TC-RAT-021", "AUTOMATED", "Collector behaviour with a synthetic page; dataset check on a frozen baseline copy of rates.json", ""],
  ["RATES-003", "HIGH", "Top-6 truncation of one ranking page", "Rev2 06_PIPELINE; update-rates.mjs:77", "TC-RAT-003", "AUTOMATED_PARTIAL", "Truncation reproduced with synthetic rows; the observed 'two rate sets in 32 daily commits' history is evidence, not re-testable", "Compare successive rates.json commits"],
  ["RATES-007", "HIGH", "Unknown standard rate becomes 0 in comparisons", "Rev2 07/09; rates.js:129-137", "TC-RAT-029", "AUTOMATED_PARTIAL", "Asserts the component output only; the displayed effect on rankings is not asserted", ""],
  ["RATES-019", "HIGH", "Published offers incorrect vs official sources (1 expired, 3 incorrect)", "Rev2 07_OFFER_COMPARISON; evidence/banks", "TC-RAT-022,TC-RAT-023,TC-RAT-024,TC-RAT-021", "AUTOMATED_PARTIAL", "Expected values are a frozen snapshot of official facts retrieved 2026-12-02 (fixture); they age and are not re-verified; no live source is contacted", "Repeat the official check (R-11)"],
  ["RATES-020", "HIGH", "Higher-yield official offers missing from the dataset", "Rev2 07_BANK_COVERAGE; evidence/banks/C", "TC-RAT-025", "AUTOMATED_PARTIAL", "Snapshot-based; Credit Agricole and BOS excluded (not confirmable)", "Owner/approved manual check (R-09)"],
  ["CALC-001", "HIGH", "Number parser reads '1,234' as 1.234", "Rev2 09_CALC; core.js:226-235", "TC-CAL-012,TC-CAL-013", "AUTOMATED", "Locale policy for the ambiguous string is an MC-CALC-01 decision; the test encodes the English-UI reading", ""],
  ["TEST-001", "HIGH", "No automated tests, CI quality gates, fixtures or linting", "Rev2 12_TESTING", "(whole suite) TC-GATE-001..007; gate self-test (50 scenarios); gate mutation check (15 mutants)", "ADDRESSED_PARTIALLY", "Tests, fixtures, gate and a CI definition now exist; CI never executed remotely; no linting or static analysis", "R-19, R-20"],
  ["TAX-001", "HIGH", "Under-26 relief applied after ZUS and costs", "Rev2 evidence/tax; taxes.js:18,35", "TC-TAX-004", "AUTOMATED", "Reference is auditor-computed; independent validation outstanding", "Accountant review (R-02)"],
  ["TAX-002", "HIGH", "Under-26 relief offered for umowa o dzieło", "Rev2 evidence/tax; taxes.js:18,105-106,167", "TC-TAX-005", "AUTOMATED", "same", "same"],
  ["TAX-003", "HIGH", "Ryczałt health contribution uses annual bracket for all months", "Rev2 evidence/tax; taxes.js:58,61", "TC-TAX-006", "AUTOMATED", "same", "same"],
  ["TAX-004", "HIGH", "B2B scale applies a stale under-26 flag", "Rev2 evidence/tax; taxes.js:65,105-106", "TC-TAX-007", "AUTOMATED", "same", "same"],
  // lower-severity findings that also have tests
  ["DATA-007", "MEDIUM", "Storage write failure only sets a flag; no retry or guaranteed user notice", "core.js:10-13,101-107; main.js:587", "TC-CON-015,TC-CON-007,TC-CON-008,TC-BRW-095,TC-MIG-013", "AUTOMATED", "Quota and write failures are simulated (stubbed put / fake IndexedDB); a genuinely full disk is not produced", ""],
  ["DATA-008", "MEDIUM", "Derived file key stored raw in localStorage", "crypt.js:19-23", "TC-BAK-003,TC-BAK-011,TC-BAK-012,TC-BRW-096", "AUTOMATED", "", ""],
  ["DATA-009", "MEDIUM", "Backup overwrites one single file; no generations", "backup.js:45-47", "TC-BRW-097", "AUTOMATED_PARTIAL", "INCOMPLETE: MC-DATA-01 keeps ONE backup file (no external backup generations; disclosed in the UI) and adds a guard: an emptied profile never overwrites a backup that holds entries. External backup generations are not implemented and remain an open obligation", "Save profile files under different names for history"],
  ["DATA-010", "MEDIUM", "Shallow profile validation", "core.js:61-75", "TC-STO-011", "AUTOMATED", "", ""],
  ["DATA-011", "MEDIUM", "Financial data stored as plaintext in browser storage; PIN is only a UI lock", "core.js; lock.js", "(none)", "NOT_AUTOMATED", "DESIGN LIMITATION, unchanged: IndexedDB records are plaintext like localStorage; encryption at rest is not in MC-DATA-01 scope", "Documented in 03_REMAINING_OBLIGATIONS.md"],
  ["DATA-012", "LOW", "Backup reminder counts nonexistent key 'Income'", "backup.js:89", "TC-BAK-010", "AUTOMATED", "", ""],
  ["DATA-013", "INFORMATIONAL", "Browser site-data deletion cannot be survived by a browser-only store", "backup.js:118; main.js", "TC-BRW-098", "AUTOMATED_PARTIAL", "DESIGN LIMITATION: persistent storage is requested (asserted); whether the browser grants it and what clearing site data does are outside the app", "Keep an automatic backup or profile files"],
  ["MC-DATA-01-MIG", "n/a", "Scope: safe, restartable localStorage to IndexedDB migration, blocked upgrades, unavailable storage, rollback", "db.js; core.js", "TC-MIG-001,TC-MIG-002,TC-MIG-003,TC-MIG-004,TC-MIG-005,TC-MIG-006,TC-MIG-007,TC-MIG-008,TC-MIG-009,TC-MIG-010,TC-MIG-011,TC-MIG-012,TC-MIG-013,TC-MIG-014,TC-MIG-015,TC-MIG-016,TC-MIG-017,TC-MIG-018,TC-MIG-019,TC-MIG-020,TC-MIG-021,TC-MIG-022,TC-MIG-023,TC-MIG-024,TC-MIG-025,TC-BRW-092,TC-BRW-093,TC-BRW-094", "AUTOMATED", "Node tests use a fake IndexedDB; the browser tests use Chromium's IndexedDB only. Rollback with the real previous release (7faed55 <-> this branch, one origin, old/new/old/new) is checked outside the gate by tests/scripts/data-01-rollback-check.mjs (13/13, evidence/after/rollback-check.json); the service-worker update path is not covered", ""],
  ["MC-DATA-01-DEST", "n/a", "Scope: backup destination set up in two tabs at the same moment (one file, two profiles)", "backup.js chooseBackupFile", "TC-BRW-099a,TC-BRW-099b", "AUTOMATED_PARTIAL", "Browser-sandbox (OPFS) handles in two real tabs; not native user-chosen files", "Manual check in 03_REMAINING_OBLIGATIONS.md section B"],
  ["MC-DATA-01-REVIEW", "n/a", "Independent diff review findings fixed in MC-DATA-01 (aborting failed requests, edits kept during conflicts/recovery, consistent id/data while opening, deleted profiles never re-created, awaited conflict copy, cancelled protected save, flush)", "db.js; core.js; dialogs.js", "TC-CON-020,TC-CON-021,TC-CON-022,TC-CON-023,TC-CON-024,TC-CON-025,TC-REC-047,TC-BAK-014,TC-BRW-096", "AUTOMATED", "Review finding 5 (awaited copy of changes typed while another window's version is taken over) has a test since Rev2 (TC-CON-027)", ""],
  ["MC-DATA-01-REV2", "n/a", "Independent review of b35b849: unsafe automatic merging; protection metadata failures and legacy key removal; database-open timeout", "core.js (merge.js removed); crypt.js; backup.js; dialogs.js; db.js; main.js", "TC-CON-001,TC-CON-018,TC-CON-019,TC-CON-025,TC-CON-026,TC-CON-027,TC-BRW-090,TC-BRW-100,TC-BAK-015,TC-BAK-016,TC-MIG-026,TC-BRW-101", "AUTOMATED", "Node fake IndexedDB/localStorage fault injection plus Chromium; the open timeout is simulated (no WebKit run); refused key removal is simulated", ""],
  ["MC-DATA-01-TX", "n/a", "Scope: transactional restore, switching, deletion and recovery-copy retention", "core.js", "TC-CON-007,TC-CON-008,TC-CON-009,TC-CON-010,TC-CON-011,TC-CON-012,TC-CON-013,TC-CON-017,TC-REC-060,TC-REC-061,TC-REC-062,TC-REC-063,TC-REC-064,TC-REC-065,TC-REC-066,TC-REC-067,TC-REC-068,TC-REC-069", "AUTOMATED", "", ""],
  ["DATA-014", "MEDIUM", "After the first automatic-backup error later backups stop", "backup.js:77", "TC-BRW-025", "AUTOMATED", "Was BLOCKED (licence); since MC-DATA-HF-01 automatic backup is free, so the test runs without a licence (registry: resolved)", ""],
  ["DATA-015", "LOW", "__proto__ key in imported JSON", "core.js:61-75", "TC-STO-012", "AUTOMATED", "", ""],
  ["DATA-016", "MEDIUM", "Restoring a profile file makes no safety copy", "dialogs.js:183-194", "TC-BRW-019,TC-BAK-008", "AUTOMATED", "Restore itself is verified; the safety copy is detected as any storage entry still holding the replaced data (implementation-agnostic)", ""],
  ["DATA-017", "LOW", "Unbalanced CSV quote drops rows without warning", "csv.js parse", "TC-CSV-012", "AUTOMATED", "Parser level; the Pro-gated import wizard is not driven", ""],
  ["RATES-001", "MEDIUM", "Loan offers never published or consumed", "update-rates.mjs:127-134; rates.js", "TC-RAT-016,TC-RAT-017,TC-RAT-027,TC-RAT-028", "AUTOMATED", "", ""],
  ["RATES-004", "MEDIUM", "Updated advances although sources fail", "update-rates.mjs:115,135", "TC-RAT-004", "AUTOMATED", "", ""],
  ["RATES-005", "MEDIUM", "Savings and deposits refresh only if both parse", "update-rates.mjs:123-126", "TC-RAT-005", "AUTOMATED", "", ""],
  ["RATES-006", "MEDIUM", "Missing durations get assumed values", "update-rates.mjs:42-47", "TC-RAT-006", "AUTOMATED", "", ""],
  ["RATES-008", "MEDIUM", "MaxAmount captured wrongly (Inbank)", "update-rates.mjs:35-41", "TC-RAT-007,TC-RAT-024", "AUTOMATED", "", ""],
  ["RATES-009", "MEDIUM", "Conditions truncated to 160 characters", "update-rates.mjs:74", "TC-RAT-008", "AUTOMATED", "", ""],
  ["RATES-010", "MEDIUM", "No official bank link on 12 of 12 offers", "rates.json; rates.js", "TC-RAT-026", "AUTOMATED", "", ""],
  ["RATES-015", "LOW", "Loan sort mixes nominal rate and RRSO", "rates.js:83", "TC-RAT-031", "AUTOMATED", "", ""],
  ["RATES-016", "LOW", "Client accepts rates.json without validation", "rates.js:101-108", "TC-RAT-030", "AUTOMATED", "", ""],
  ["RATES-021", "MEDIUM", "Only the 12-month deposit ranking is collected", "update-rates.mjs:110", "TC-RAT-010", "AUTOMATED", "Coverage limitation expressed as a test", ""],
  ["SW-001", "MEDIUM", "Offline fallback returns index.html for failed JS/JSON", "sw.js:23", "TC-SW-008,TC-SWB-004", "AUTOMATED", "", ""],
  ["SW-002", "MEDIUM", "Nine modules not precached", "sw.js vs js/", "TC-SW-002,TC-SWB-003", "AUTOMATED", "", ""],
  ["SW-003", "MEDIUM", "Mixed module versions during a deploy", "sw.js:15-24", "(none)", "NOT_AUTOMATED", "Needs a two-version deployment fixture (R-14)", "Manual two-version deploy rehearsal"],
  ["SW-004", "LOW", "rates.json?t= creates one cache entry per refresh", "sw.js; rates.js:97", "TC-SW-010,TC-SWB-007", "AUTOMATED", "", ""],
  ["SW-007", "LOW", "Offline right after the first visit shows only a placeholder", "main.js", "TC-SWB-010", "AUTOMATED", "", ""],
  ["SW-008", "MEDIUM", "5xx on one module breaks start-up despite a cached copy", "sw.js", "TC-SW-009,TC-SWB-005", "AUTOMATED", "", ""],
  ["SW-009", "MEDIUM", "One missing precache URL aborts installation", "sw.js", "TC-SW-011,TC-SWB-006", "AUTOMATED", "", ""],
  ["SW-010", "LOW", "Offline serves the oldest cached rates.json", "sw.js", "TC-SWB-008", "AUTOMATED", "Real browser only", ""],
  ["CALC-002", "MEDIUM", "Non-numeric stored rate gives NaN", "core.js:598-610", "TC-CAL-007,TC-CAL-008", "AUTOMATED", "", ""],
  ["CALC-004", "LOW", "Missing exchange rate converts to 0", "core.js:612-618", "TC-CAL-022", "AUTOMATED", "", ""],
  ["CALC-005", "LOW", "netFromGross returns the annual average", "core.js:1034-1043", "TC-CAL-029", "AUTOMATED", "Reference is auditor-computed", ""],
  ["CALC-010", "LOW", "Savings-rate text prints Infinity", "core.js", "TC-CAL-018", "AUTOMATED", "", ""],
  ["CALC-011", "MEDIUM", "Invalid date silently becomes today", "core.js:25", "TC-CAL-023", "AUTOMATED", "", ""],
  ["TAX-007", "MEDIUM", "Mały ZUS Plus base divides by 365", "taxes.js:54", "TC-TAX-009", "AUTOMATED", "Reference pending validation", "R-02"],
  ["TAX-008", "LOW", "120 000 threshold reduction taken at once", "taxes.js:36", "TC-TAX-008", "AUTOMATED", "Reference depends on payroll practice, unverified", "R-02"],
  ["TAX-009", "LOW", "lumpRates offers non-general rates", "tax-rates.js:23", "TC-TAX-010", "AUTOMATED", "Reference pending validation", "R-02"],
];
const q = s => '"' + String(s ?? "").replace(/"/g, '""') + '"';
const outcome = ids => {
  const t = ids.split(",").map(s => s.trim()).filter(s => /^TC-/.test(s)); if (!t.length) return "n/a (no test)";
  const c = {}; for (const id of t) { const r = rows.get(id); const k = !r ? "NOT_RUN" : r.class; c[k] = (c[k] || 0) + 1; }
  return Object.entries(c).map(([k, v]) => `${v} ${k}`).join("; ");
};
const hdr = ["FindingID", "Severity", "Title", "Source", "TestIDs", "AutomationStatus", "BaselineOutcome", "RegistryStatus", "FailureSignature", "BlockerCode", "ResponsibleMilestone", "Limitation", "AlternativeVerification"];
const lines = [hdr.map(q).join(",")];
for (const [id, sev, title, src, tests, auto, lim, alt] of M) {
  const ids = tests.split(",").map(s => s.trim()).filter(s => /^TC-/.test(s)), regs = ids.map(i => reg.get(i)).filter(Boolean);
  const ms = [...new Set(regs.map(r => r.responsibleMilestone))].join("/") || (id === "TEST-001" ? "MC-RELEASE-01" : id === "SW-003" ? "MC-TEST-02" : "n/a");
  const st = [...new Set(regs.map(r => r.status))].join("/") || "n/a";
  const sg = regs.map(r => r.testId + ": " + [].concat(r.signature).join(" + ")).join(" | "), bc = [...new Set(regs.map(r => r.blockedReasonCode).filter(Boolean))].join("/");
  lines.push([id, sev, title, src, tests, auto, outcome(tests), st, sg, bc, ms, lim, alt].map(q).join(","));
}
writeFileSync(out, "﻿" + lines.join("\r\n") + "\r\n"); console.log(M.length, "rows ->", out);
