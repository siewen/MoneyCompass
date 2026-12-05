// Gate self-test (npm run test:gate-selftest). Every scenario builds a small disposable fixture project, then runs the REAL gate
//   node tests/run-gate.mjs <mode> --root <fixture> --config <fixture config>
// as a separate process, so the gate's own runner handling, result validation, inventory, registry and exit codes are what is exercised.
// Real test runners (node:test, and Playwright for the browser-free specs) execute the fixture tests; runner faults are produced by
// tests/scripts/gate-selftest-fake-runner.mjs, which the gate starts through its documented `runners.<name>.command` override.
// Fixtures live under tests/.artifacts/selftest/ (git-ignored, inside the repository so that Playwright resolves @playwright/test).
import { spawnSync } from "node:child_process";
import { writeFileSync, mkdirSync, rmSync, readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// MC_GATE_UNDER_TEST is used only by gate-mutation-check.mjs
const REPO = fileURLToPath(new URL("../..", import.meta.url)), GATE = process.env.MC_GATE_UNDER_TEST || join(REPO, "tests/run-gate.mjs"), FAKE = join(REPO, "tests/scripts/gate-selftest-fake-runner.mjs");
const BASE = join(REPO, "tests/.artifacts/selftest", new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14));
const only = process.argv.slice(2).filter(a => !a.startsWith("--"));

// ---------------------------------------------------------------- fixture vocabulary
const HDR = `import { test } from "node:test";\nimport assert from "node:assert/strict";\n`;
const sig = "DATA-901: the fixture defect shows itself";
const T = {
  pass: id => `test("${id} fixture passes", () => { assert.ok(true); });`,
  failA: (id, msg = sig) => `test("${id} fixture assertion failure", () => { assert.ok(false, ${JSON.stringify(msg)}); });`,
  failE: (id, msg = sig) => `test("${id} fixture exception", () => { throw new Error(${JSON.stringify(msg)}); });`,
  skip: (id, reason) => `test("${id} fixture skipped", { skip: ${JSON.stringify(reason)} }, () => {});`,
};
const BLOCKERS = { OWNER_LICENCE_KEY_REQUIRED: { description: "fixture: needs a licence key supplied by the owner", liftedByEnv: "MC_TEST_LICENCE_KEY" } };
const entry = (testId, o = {}) => ({ findingId: "DATA-901", testId, runner: "node", expectedFailureReason: "fixture defect", signature: sig, severity: "HIGH", evidenceClassification: "fixture", responsibleMilestone: "MC-FIXTURE", status: "confirmed-defect", failureKind: "assertion", ...o });
const blocked = (testId, o = {}) => entry(testId, { status: "blocked", blockedReasonCode: "OWNER_LICENCE_KEY_REQUIRED", ...o });
const registry = (...entries) => ({ approvedBlockers: BLOCKERS, entries });
const NODE_CFG = { requestedRunners: ["node"], requiredSuites: [{ name: "unit", dir: "tests/unit", runner: "node" }] };
const BOTH_CFG = { requestedRunners: ["node", "playwright"], requiredSuites: [{ name: "unit", dir: "tests/unit", runner: "node" }, { name: "browser", dir: "tests/browser", runner: "playwright" }] };
const fake = (mode, titles = []) => ({ command: ["{execPath}", FAKE, mode, JSON.stringify(titles)] });
const PW_CONFIG = `import { defineConfig } from "@playwright/test";\nexport default defineConfig({ testDir: "tests/browser", workers: 1, retries: 0, reporter: "list", timeout: 30000, projects: [{ name: "chromium" }] });\n`;
const PWH = `import { test, expect } from "@playwright/test";\n`;

// ---------------------------------------------------------------- scenarios
// files: relative path -> text; registry: object; config: object; exits: expected exit code(s); codes: issue codes that must appear; sum: summary values that must hold
const S = [];
const add = s => S.push({ mode: "baseline", config: NODE_CFG, args: [], env: {}, exits: [0], codes: [], sum: {}, ...s });
const U = (...tests) => ({ "tests/unit/fixture.test.mjs": HDR + tests.join("\n") + "\n" });
const titles2 = ["TC-FXN-001 fixture passes", "TC-FXN-002 fixture passes"];

// ---- the nineteen scenarios listed in MC-TG-003 -------------------------------------------------------------------------------------------
add({ id: "01-valid-known-failure", covers: "Valid known failure", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002")), registry: registry(entry("TC-FXN-002")), exits: [0], sum: { pass: 1, knownFailures: 1, confirmedDefectFailures: 1, unexpectedFailures: 0 } });
add({ id: "02-unexpected-failure", covers: "Unexpected failure", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002")), registry: registry(entry("TC-FXN-009")), exits: [1], sum: { unexpectedFailures: 1 } });
add({ id: "03-unexpected-pass", covers: "Unexpected pass", files: U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002")), registry: registry(entry("TC-FXN-002")), exits: [1], sum: { unexpectedPasses: 1 } });
add({ id: "04-unexpected-skip", covers: "Unexpected skip", files: U(T.pass("TC-FXN-001"), T.skip("TC-FXN-002", "not today")), registry: registry(), exits: [1], sum: { unexpectedSkips: 1 } });
add({ id: "05-approved-blocked", covers: "Approved blocked test (baseline passes, reason reported)", files: U(T.pass("TC-FXN-001"), T.skip("TC-FXN-002", "BLOCKED[OWNER_LICENCE_KEY_REQUIRED]: needs the owner's key")), registry: registry(blocked("TC-FXN-002")), exits: [0], sum: { blocked: 1, unexpectedSkips: 0 }, after: r => r.summary.blockedByReason.OWNER_LICENCE_KEY_REQUIRED === 1 || "blocked reason not reported" });
add({ id: "06-incorrect-blocker-reason", covers: "Incorrect blocker reason", files: U(T.pass("TC-FXN-001"), T.skip("TC-FXN-002", "skipped because it is slow")), registry: registry(blocked("TC-FXN-002")), exits: [1], sum: { blocked: 0, unexpectedSkips: 1 } });
add({ id: "06b-blocker-lifted-but-skipped", covers: "Incorrect blocker reason (the licence key IS supplied but the test is still skipped)", files: U(T.pass("TC-FXN-001"), T.skip("TC-FXN-002", "BLOCKED[OWNER_LICENCE_KEY_REQUIRED]: needs the owner's key")), registry: registry(blocked("TC-FXN-002")), env: { MC_TEST_LICENCE_KEY: "fixture-key" }, exits: [1], sum: { unexpectedSkips: 1 } });
add({ id: "06c-unapproved-blocker-code", covers: "Incorrect blocker reason (blocker code is not an approved one)", files: U(T.pass("TC-FXN-001"), T.skip("TC-FXN-002", "BLOCKED[SOMETHING_ELSE]: n/a")), registry: registry(blocked("TC-FXN-002", { blockedReasonCode: "SOMETHING_ELSE" })), exits: [1], codes: ["REGISTRY_INVALID"] });
add({ id: "07-stale-registry-entry", covers: "Stale registry entry", files: U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002")), registry: registry(entry("TC-FXN-099")), exits: [1], codes: ["STALE_REGISTRY_ENTRY"], sum: { staleRegistryEntries: 1 } });
add({ id: "08-incorrect-signature", covers: "Incorrect failure signature", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002", "DATA-901: a different assertion fails here")), registry: registry(entry("TC-FXN-002")), exits: [1], sum: { unexpectedFailures: 1, knownFailures: 0 } });
add({ id: "08b-right-text-wrong-kind", covers: "Incorrect failure signature (an exception carrying the signature text is not the registered assertion)", files: U(T.pass("TC-FXN-001"), T.failE("TC-FXN-002")), registry: registry(entry("TC-FXN-002")), exits: [1], sum: { unexpectedFailures: 1, knownFailures: 0 } });
add({ id: "09-duplicate-test-identifier", covers: "Duplicate test identifier", files: U(T.pass("TC-FXN-001"), `test("TC-FXN-001 another test with the same identifier", () => {});`), registry: registry(), exits: [1], codes: ["DUPLICATE_TEST_ID"] });
add({ id: "10-empty-result-set", covers: "Empty result set", files: { "tests/unit/fixture.test.mjs": HDR + "// no tests\n" }, registry: registry(), exits: [1], codes: ["REQUIRED_SUITE_MISSING", "UNIDENTIFIED_TEST"] });   // node:test reports an empty file as one unnamed passing entry
add({ id: "10c-runner-reports-zero-tests", covers: "Empty result set (a valid, fresh result file that lists no tests although tests exist)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("valid", []) } }, exits: [1], codes: ["NO_TESTS_EXECUTED", "MISSING_TESTS"] });
add({ id: "10b-no-suite-directory", covers: "Empty result set (the required suite directory does not exist)", files: { "tests/placeholder.txt": "x" }, registry: registry(), exits: [1], codes: ["REQUIRED_SUITE_MISSING"] });
add({ id: "11-incomplete-result-set", covers: "Incomplete result set (a test silently omitted)", files: U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002"), T.pass("TC-FXN-003")), registry: registry(), config: { ...NODE_CFG, runners: { node: { command: ["{execPath}", "--test", "--test-reporter=" + new URL("../helpers/json-reporter.mjs", import.meta.url).href, "--test-name-pattern=TC-FXN-00[12]", "{root}/tests/unit"] } } }, exits: [1], codes: ["MISSING_TESTS"] });
add({ id: "11b-file-fails-to-load", covers: "Incomplete result set (a suite file fails at import)", files: { ...U(T.pass("TC-FXN-001")), "tests/unit/broken.test.mjs": HDR + `throw new Error("boom at import");\n` + T.pass("TC-FXN-002") + "\n" }, registry: registry(), exits: [1, 2], codes: ["MISSING_TESTS"], any: false });
add({ id: "12-missing-result-file", covers: "Missing result file", files: U(...titles2.map((t, i) => T.pass("TC-FXN-00" + (i + 1)))), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("nothing") } }, exits: [2], codes: ["RESULT_MISSING"] });
add({ id: "13-malformed-result-file", covers: "Malformed result file (not JSON)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("malformed") } }, exits: [2], codes: ["RESULT_MALFORMED"] });
add({ id: "13b-wrong-schema-result-file", covers: "Malformed result file (valid JSON, wrong structure)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("wrong-schema") } }, exits: [2], codes: ["RESULT_MALFORMED"] });
add({ id: "14-stale-result-file-other-run-id", covers: "Stale result file (complete and passing, but from a previous run)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("stale-runid", ["TC-FXN-001 fixture passes"]) } }, exits: [2], codes: ["RESULT_STALE"] });
add({ id: "14b-stale-result-file-old-timestamp", covers: "Stale result file (right run id but written an hour before the execution)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("old-mtime", ["TC-FXN-001 fixture passes"]) } }, exits: [2], codes: ["RESULT_STALE"] });
add({ id: "14c-previous-success-left-behind", covers: "Stale result file (a previous passing result sits at the old fixed path while the current runner cannot start)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: { command: ["{root}/this-runner-does-not-exist.exe"] } } }, exits: [2], codes: ["RUNNER_START_FAILURE"],
  before: dir => { const old = { schema: "mc-gate-result/1", runId: "20200101000000-previous", runner: "node", completed: true, tests: [{ title: "TC-FXN-001 fixture passes", status: "pass", message: "", durationMs: 1, file: "unit/fixture.test.mjs" }] };
    for (const f of ["node-results.json", "playwright-results.json"]) writeFileSync(join(dir, "tests/.artifacts", f), JSON.stringify(old)); mkdirSync(join(dir, "tests/.artifacts/runs/20200101000000-previous"), { recursive: true }); writeFileSync(join(dir, "tests/.artifacts/runs/20200101000000-previous/node-results.json"), JSON.stringify(old)); } });
add({ id: "15-runner-startup-failure", covers: "Runner startup failure", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: { command: ["{root}/this-runner-does-not-exist.exe"] } } }, exits: [2], codes: ["RUNNER_START_FAILURE"] });
add({ id: "16-runner-termination", covers: "Runner termination (killed while writing its result)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("partial-then-kill") } }, exits: [2], codes: ["RESULT_MALFORMED", "RUNNER_TERMINATED"], any: true });
add({ id: "16b-runner-abnormal-exit", covers: "Runner termination (abnormal exit status although a valid-looking file exists)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("exit137-with-valid-file", ["TC-FXN-001 fixture passes"]) } }, exits: [2], codes: ["RUNNER_BAD_EXIT"] });
add({ id: "17-runner-timeout", covers: "Runner timeout (child process tree is stopped)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: { ...fake("hang"), timeoutMs: 2000 } } }, exits: [2], codes: ["RUNNER_TIMEOUT"], env: { MC_FAKE_PIDFILE: "{dir}/hang.pid" },
  after: (r, dir) => { const f = join(dir, "hang.pid"); if (!existsSync(f)) return "the hanging runner never started"; const pid = +readFileSync(f, "utf8"); try { process.kill(pid, 0); try { process.kill(pid, "SIGKILL"); } catch {} return "the timed-out runner process " + pid + " is still alive"; } catch { return true; } } });
add({ id: "18-infrastructure-error-not-a-known-defect", covers: "Infrastructure error (cannot be accepted as a known defect, even when registered with the same text)", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002", "DATA-901: the fixture defect shows itself ECONNREFUSED 127.0.0.1:9")), registry: registry(entry("TC-FXN-002", { signature: "DATA-901: the fixture defect shows itself ECONNREFUSED 127.0.0.1:9" })), exits: [2], sum: { knownFailures: 0, infrastructureErrors: 1 } });
add({ id: "19-strict-fails-on-known-failure", covers: "Correct strict-mode failure", mode: "strict", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002")), registry: registry(entry("TC-FXN-002")), exits: [1], sum: { knownFailures: 1 } });
add({ id: "19b-strict-fails-on-blocked", covers: "Correct strict-mode failure (blocked test)", mode: "strict", files: U(T.pass("TC-FXN-001"), T.skip("TC-FXN-002", "BLOCKED[OWNER_LICENCE_KEY_REQUIRED]: needs the owner's key")), registry: registry(blocked("TC-FXN-002")), exits: [1], sum: { blocked: 1 } });
add({ id: "19c-strict-passes-when-all-pass", covers: "Correct strict-mode behaviour (negative control: a clean suite passes)", mode: "strict", files: U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002")), registry: registry(), exits: [0], sum: { pass: 2 } });
// ---- result-file freshness and completeness (MC-TG-001, MC-TG-002) -------------------------------------------------------------------------
add({ id: "20-runner-valid-results-accepted", covers: "Negative control: a fresh, complete result from the fake runner IS accepted", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("valid", ["TC-FXN-001 fixture passes"]) } }, exits: [0], sum: { pass: 1 } });
add({ id: "21-result-file-incomplete-flag", covers: "Incomplete result file (completed is not true)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("incomplete", ["TC-FXN-001 fixture passes"]) } }, exits: [2], codes: ["RESULT_INCOMPLETE"] });
add({ id: "22-result-file-planned-mismatch", covers: "Incomplete result file (fewer results than planned)", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("planned-mismatch", ["TC-FXN-001 fixture passes"]) } }, exits: [2], codes: ["RESULT_INCOMPLETE"] });
add({ id: "23-exit-status-contradicts-result", covers: "Exit status 0 although the result file contains a failure", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("inconsistent", ["TC-FXN-001 fixture passes"]) } }, exits: [2], codes: ["RESULT_INCONSISTENT"] });
add({ id: "24-runner-exit1-without-result", covers: "Runner fails (exit 1) without a result: not read as 'tests failed'", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, runners: { node: fake("nothing-exit1") } }, exits: [2], codes: ["RESULT_MISSING"] });
add({ id: "25-required-suite-missing", covers: "Missing required test suite", files: U(T.pass("TC-FXN-001")), registry: registry(), config: { ...NODE_CFG, requiredSuites: [...NODE_CFG.requiredSuites, { name: "regression", dir: "tests/regression", runner: "node" }] }, exits: [1], codes: ["REQUIRED_SUITE_MISSING"] });
add({ id: "26-undiscoverable-test-title", covers: "Test that cannot be inventoried (computed title)", files: U(T.pass("TC-FXN-001"), "const n = 'TC-FXN-002 computed';\ntest(n + ' title', () => {});"), registry: registry(), exits: [1], codes: ["UNDISCOVERABLE_TEST"] });
add({ id: "27-test-without-identifier", covers: "Test without an identifier", files: U(T.pass("TC-FXN-001"), `test("a test with no identifier", () => {});`), registry: registry(), exits: [1], codes: ["UNIDENTIFIED_TEST"] });
add({ id: "28-weak-registry-signature", covers: "Overly broad registry signature", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002", "DATA-901: whatever")), registry: registry(entry("TC-FXN-002", { signature: "DATA-901:" })), exits: [1], codes: ["REGISTRY_INVALID"] });
add({ id: "29-duplicate-registry-entry", covers: "Duplicate registry entry", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002")), registry: registry(entry("TC-FXN-002"), entry("TC-FXN-002")), exits: [1], codes: ["REGISTRY_INVALID"] });
add({ id: "30-registry-unreadable", covers: "Unreadable registry", files: U(T.pass("TC-FXN-001")), registryText: "{ not json", exits: [1], codes: ["REGISTRY_UNREADABLE"] });
// ---- scope: filtered diagnostic runs can never be a gate pass -------------------------------------------------------------------------------
add({ id: "31-partial-run-needs-diagnostic-flag", covers: "A filtered run must be requested as diagnostic", files: U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002")), registry: registry(), args: ["--filter", "TC-FXN-001"], exits: [2], noReport: true });
add({ id: "32-diagnostic-run-is-not-a-gate-pass", covers: "Filtered diagnostic run exits 3, never 0", files: U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002")), registry: registry(), args: ["--diagnostic", "--filter", "TC-FXN-001"], exits: [3], sum: { total: 1, scope: "diagnostic" }, after: (r, d, out) => /DIAGNOSTIC RUN/.test(out) && !/GATE PASSED/.test(out) || "diagnostic output claims a gate pass" });
add({ id: "33-registry-scope-follows-selected-runners", covers: "Registry validated against the selected scope (an entry of an unselected runner is out of scope, not stale)", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002")), registry: registry(entry("TC-FXN-002"), entry("TC-FXB-001", { runner: "playwright" })), exits: [0], sum: { knownFailures: 1, staleRegistryEntries: 0 } });
add({ id: "34-registered-runner-mismatch", covers: "Registry names the wrong runner for an existing test", files: U(T.pass("TC-FXN-001"), T.failA("TC-FXN-002")), registry: registry(entry("TC-FXN-002", { runner: "playwright" })), config: BOTH_CFG, exits: [1, 2], codes: ["REGISTRY_RUNNER_MISMATCH", "STALE_REGISTRY_ENTRY"], any: true, needsPlaywright: true,
  files2: { "playwright.config.mjs": PW_CONFIG, "tests/browser/fixture.spec.mjs": PWH + `test("TC-FXB-001 fixture passes", async () => { expect(1).toBe(1); });\n` } });
add({ id: "35-diagnostic-filter-spans-runners", covers: "Filtered diagnostic run across both runners (a runner with no matching test is skipped, the run is still never a gate pass)", config: BOTH_CFG, needsPlaywright: true, args: ["--diagnostic", "--filter", "TC-FXN-001"],
  files: { ...U(T.pass("TC-FXN-001"), T.pass("TC-FXN-002")), "playwright.config.mjs": PW_CONFIG, "tests/browser/fixture.spec.mjs": PWH + `test("TC-FXB-001 fixture passes", async () => { expect(1).toBe(1); });
` }, registry: registry(), exits: [3], sum: { total: 1, runnerFailures: 0, completenessIssues: 0 } });
add({ id: "36-diagnostic-filter-matches-nothing", covers: "A filter that matches no test is a failure, not a pass", files: U(T.pass("TC-FXN-001")), registry: registry(), args: ["--diagnostic", "--filter", "TC-NOPE"], exits: [1], codes: ["NO_TESTS_EXECUTED"] });
// ---- the real Playwright runner against browser-free fixture specs --------------------------------------------------------------------------
add({ id: "40-playwright-known-failure-and-blocker", covers: "Playwright runner: pass, known failure and approved blocker (annotation skip) classified through the real reporter", config: BOTH_CFG, needsPlaywright: true,
  files: { ...U(T.pass("TC-FXN-001")), "playwright.config.mjs": PW_CONFIG, "tests/browser/fixture.spec.mjs": PWH + `test("TC-FXB-001 fixture passes", async () => { expect(1).toBe(1); });
test("TC-FXB-002 fixture defect", async () => { expect(false, ${JSON.stringify(sig)}).toBe(true); });
test("TC-FXB-003 fixture blocked", async () => { test.skip(true, "BLOCKED[OWNER_LICENCE_KEY_REQUIRED]: needs the owner's key"); });\n` },
  registry: registry(entry("TC-FXB-002", { runner: "playwright" }), blocked("TC-FXB-003", { runner: "playwright" })), exits: [0], sum: { pass: 2, knownFailures: 1, blocked: 1, unexpectedFailures: 0 } });
add({ id: "41-playwright-unexpected-failure", covers: "Playwright runner: unexpected failure", config: BOTH_CFG, needsPlaywright: true,
  files: { ...U(T.pass("TC-FXN-001")), "playwright.config.mjs": PW_CONFIG, "tests/browser/fixture.spec.mjs": PWH + `test("TC-FXB-001 fixture defect", async () => { expect(false, "something nobody registered").toBe(true); });\n` }, registry: registry(), exits: [1], sum: { unexpectedFailures: 1 } });
add({ id: "42-playwright-stale-result-file", covers: "Playwright runner: stale result (fake playwright runner replays a previous run's passing result)", config: { ...BOTH_CFG, runners: { playwright: fake("stale-runid", ["TC-FXB-001 fixture passes"]) } }, needsPlaywright: true,
  files: { ...U(T.pass("TC-FXN-001")), "playwright.config.mjs": PW_CONFIG, "tests/browser/fixture.spec.mjs": PWH + `test("TC-FXB-001 fixture passes", async () => { expect(1).toBe(1); });\n` }, registry: registry(), exits: [2], codes: ["RESULT_STALE"] });
add({ id: "43-playwright-suite-without-tests", covers: "Playwright runner requested but its suite contains no tests", config: BOTH_CFG, needsPlaywright: true,
  files: { ...U(T.pass("TC-FXN-001")), "playwright.config.mjs": PW_CONFIG, "tests/browser/empty.spec.mjs": PWH + "// no tests\n" }, registry: registry(), exits: [1, 2] });

// ---------------------------------------------------------------- execution
mkdirSync(BASE, { recursive: true });
const out = [], t0 = Date.now(); let failed = 0;
for (const s of S) {
  if (only.length && !only.some(o => s.id.startsWith(o))) continue;
  const dir = join(BASE, s.id); mkdirSync(join(dir, "tests/.artifacts"), { recursive: true });
  const files = { ...s.files, ...(s.files2 || {}) };
  for (const [f, text] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), text); }
  writeFileSync(join(dir, "tests/known-failures.json"), s.registryText ?? JSON.stringify(s.registry));
  writeFileSync(join(dir, "gate.config.json"), JSON.stringify(s.config));
  s.before?.(dir);
  const env = { ...process.env }; delete env.MC_TEST_LICENCE_KEY; for (const [k, v] of Object.entries(s.env)) env[k] = String(v).replace("{dir}", dir);
  const r = spawnSync(process.execPath, [GATE, s.mode, "--root", dir, "--config", join(dir, "gate.config.json"), ...s.args], { cwd: REPO, encoding: "utf8", env, timeout: 180000 });
  const problems = [];
  if (!s.exits.includes(r.status)) problems.push(`exit ${r.status}, expected ${s.exits.join(" or ")}`);
  if (r.status === 0 && !s.exits.includes(0)) problems.push("FALSE PASS: the gate exited 0");
  let g = null; const gf = join(dir, `tests/.artifacts/gate-${s.mode}.json`); if (existsSync(gf)) g = JSON.parse(readFileSync(gf, "utf8"));
  if (!g && s.noReport) { if (!/must be requested explicitly with --diagnostic/.test(r.stderr)) problems.push("usage error not explained"); }
  else if (!g) problems.push("the gate wrote no report");
  else {
    const seen = new Set([...g.runnerIssues, ...g.completeness, ...g.registryIssues].map(i => i.code)); if (g.stale?.length) seen.add("STALE_REGISTRY_ENTRY");
    const want = s.codes, hit = want.filter(c => seen.has(c));
    if (want.length && (s.any ? !hit.length : hit.length !== want.length)) problems.push(`expected issue code(s) ${want.join(", ")}; the gate reported ${[...seen].join(", ") || "none"}`);
    for (const [k, v] of Object.entries(s.sum)) if (g.summary[k] !== v) problems.push(`summary.${k} is ${JSON.stringify(g.summary[k])}, expected ${JSON.stringify(v)}`);
    const a = s.after?.(g, dir, r.stdout); if (a !== undefined && a !== true) problems.push(String(a));
  }
  const ok = !problems.length; if (!ok) failed++;
  out.push({ id: s.id, covers: s.covers, mode: s.mode, expectedExit: s.exits, actualExit: r.status, ok, problems, issues: g ? [...g.runnerIssues, ...g.completeness, ...g.registryIssues].map(i => i.code) : [] });
  console.log(`${ok ? "PASS" : "FAIL"} ${s.id.padEnd(46)} exit ${String(r.status).padEnd(4)} ${s.covers}${ok ? "" : "\n     -> " + problems.join("\n     -> ") + (g ? "" : "\n" + (r.stderr || r.stdout).slice(0, 400))}`);
}
const summary = { scenarios: out.length, passed: out.length - failed, failed, seconds: Math.round((Date.now() - t0) / 1000), results: out };
mkdirSync(join(REPO, "tests/.artifacts"), { recursive: true }); writeFileSync(join(REPO, "tests/.artifacts/gate-selftest.json"), JSON.stringify(summary, null, 1));
console.log(`\n${failed ? "SELF-TEST FAILED" : "SELF-TEST PASSED"}: ${summary.passed}/${summary.scenarios} scenarios in ${summary.seconds} s`);
if (!failed) rmSync(BASE, { recursive: true, force: true }); else console.log("fixtures kept in " + BASE);
process.exit(failed ? 1 : 0);
