// MC-TEST-01 quality gate runner (Rev2).
//   node tests/run-gate.mjs baseline    known defects are reported; fails on anything unexpected, incomplete, stale or broken
//   node tests/run-gate.mjs strict      correct-behaviour gate: ANY known failure or blocked test fails it (it fails on the current baseline by design)
//   node tests/run-gate.mjs both        MC-TEST-PERF-01: ONE execution, scored twice (baseline and strict reports; the exit code is the baseline verdict)
// Options (MC-TEST-PERF-01):
//   --groups G1,G3 | all   run only the test files of these groups (tests/groups.json) and write one result record per group to
//                          tests/.artifacts/groups/<G>.json (fingerprints, environment, outcomes, both verdicts). Use tests/run-groups.mjs.
//   --workers N            Playwright workers (each worker has its own loopback server and fresh browser contexts)
//   --fully-parallel       spread the tests of one file over the workers too (each test has its own browser context and a reset server)
// Scope:
//   full         no flags: both runners, every discovered test. The only scope whose PASS is a gate verdict.
//   diagnostic   --diagnostic with --no-browser | --browser-only | --filter <regex>. Never a gate verdict: a clean diagnostic run exits 3.
//   fixture      --root <dir> | --config <file> | --registry <file>: used by tests/scripts/gate-selftest.mjs against disposable fixtures.
// Exit codes: 0 gate passed (full or fixture scope), 1 gate failed (unexpected result, incomplete execution, registry problem),
//             2 infrastructure or runner failure (start failure, termination, timeout, missing/stale/malformed/incomplete result), 3 diagnostic run without findings.
// Every execution writes its results to its own directory tests/.artifacts/runs/<runId>/ and accepts only a result file that carries this run's id.
import { spawn, spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync, rmSync, statSync, readdirSync, createWriteStream } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";
import { idOf, collapse, validateResult } from "./helpers/gate-result.mjs";
import { validateRegistry, matchesSignature } from "./helpers/registry.mjs";
import { scanNodeSuite, listPlaywright } from "./helpers/inventory.mjs";
import * as G from "./helpers/groups.mjs";

// ---------------------------------------------------------------- arguments and configuration
const argv = process.argv.slice(2), REPO = fileURLToPath(new URL("..", import.meta.url));
const opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; };
const has = n => argv.includes(n);
const die = m => { console.error("run-gate: " + m); process.exit(2); };
if (!["baseline", "strict", "both"].includes(argv[0])) die("usage: run-gate.mjs <baseline|strict|both> [--groups <G1,..|all>] [--workers <n>] [--diagnostic [--no-browser|--browser-only|--filter <regex>]] [--root <dir>] [--config <file>] [--registry <file>]");
let mode = argv[0]; const modes = mode === "both" ? ["baseline", "strict"] : [mode], filter = opt("--filter"), diagnostic = has("--diagnostic");
const workers = opt("--workers"); if (workers !== undefined && !/^[1-9]\d?$/.test(workers)) die("--workers needs a number from 1 to 99");
const partial = has("--no-browser") || has("--browser-only") || !!filter;
if (partial && !diagnostic) die("a partial run (--no-browser, --browser-only, --filter) must be requested explicitly with --diagnostic; it is never a gate verdict");
if (has("--no-browser") && has("--browser-only")) die("--no-browser and --browser-only exclude each other");
const ROOT = opt("--root") ? resolve(opt("--root")) : REPO;
const fixture = !!(opt("--root") || opt("--config") || opt("--registry"));
// groups: the selected groups' test files only; a result record per group (never with a diagnostic filter)
let groupDoc = null, groupSel = null, groupFileSet = null;
if (opt("--groups")) {
  try { groupDoc = G.loadGroups(ROOT); } catch (e) { die("tests/groups.json: " + e.message); }
  const bad = G.validateGroups(groupDoc, ROOT); if (bad.length) die("tests/groups.json is not valid:\n  " + bad.join("\n  "));
  groupSel = opt("--groups") === "all" ? [...G.GROUP_IDS] : opt("--groups").split(",").map(x => x.trim().toUpperCase());
  for (const g of groupSel) if (!G.GROUP_IDS.includes(g)) die("unknown group " + g);
  groupFileSet = new Set(groupSel.flatMap(g => groupDoc.groups[g].tests));
}
const inGroups = t => !groupFileSet || groupFileSet.has(G.fileKey(t));
const scope = partial ? "diagnostic" : fixture ? "fixture" : groupSel ? "group" : "full";
const DEFAULT = {
  requestedRunners: ["node", "playwright"],
  requiredSuites: [{ name: "unit", dir: "tests/unit", runner: "node" }, { name: "regression", dir: "tests/regression", runner: "node" }, { name: "integration", dir: "tests/integration", runner: "node" }, { name: "browser", dir: "tests/browser", runner: "playwright" }],
  runners: { node: { timeoutMs: 600000 }, playwright: { timeoutMs: 2400000 } },   // O-17 (owner-approved 2026-12-04): whole browser suite 25 -> 40 min; per-test timeouts unchanged (playwright.config.mjs)
};
const cfg = (o => ({ ...DEFAULT, ...o, runners: { node: { ...DEFAULT.runners.node, ...o.runners?.node }, playwright: { ...DEFAULT.runners.playwright, ...o.runners?.playwright } } }))(opt("--config") ? JSON.parse(readFileSync(resolve(opt("--config")), "utf8")) : {});
const runners = cfg.requestedRunners.filter(r => !(has("--no-browser") && r === "playwright") && !(has("--browser-only") && r === "node"));
const filterRe = filter ? new RegExp(filter) : null, inFilter = t => !filterRe || filterRe.test(t);
const INFRA = /ECONNREFUSED|ECONNRESET|EADDRINUSE|ETIMEDOUT|Test timeout of|browser has been closed|Target (page, context or browser )?has been closed|browserType\.launch|Executable doesn't exist|spawn .* ENOENT|Timeout \d+ms exceeded/i;

const runId = new Date().toISOString().replace(/[-:.TZ]/g, "").slice(0, 14) + "-" + randomBytes(4).toString("hex");
const startMs = Date.now(), ART = join(ROOT, "tests", ".artifacts"), RUNS = join(ART, "runs"), runDir = join(RUNS, runId);
mkdirSync(runDir, { recursive: true });
for (const m of modes) for (const f of [`gate-${m}.json`, `gate-${m}.md`]) rmSync(join(ART, f), { force: true });   // a crashed gate must not leave a previous verdict behind
try { const old = readdirSync(RUNS).filter(d => d !== runId && /^d{14}-[0-9a-f]{8}$/.test(d)).sort().slice(0, -19); for (const d of old) rmSync(join(RUNS, d), { recursive: true, force: true }); } catch {}   // only gate run directories, newest 20 kept

const runnerIssues = [], completeness = [], registryIssues = [], notes = [];   // runnerIssues -> exit 2; the others -> exit 1
const issue = (list, code, detail) => list.push({ code, detail });

// ---------------------------------------------------------------- registry
let registry = [], approvedBlockers = {};
try {
  const doc = JSON.parse(readFileSync(opt("--registry") ? resolve(opt("--registry")) : join(ROOT, "tests", "known-failures.json"), "utf8"));
  registry = Array.isArray(doc.entries) ? doc.entries : []; approvedBlockers = doc.approvedBlockers || {};
  for (const p of validateRegistry(doc)) issue(registryIssues, "REGISTRY_INVALID", p);
} catch (e) { issue(registryIssues, "REGISTRY_UNREADABLE", e.message); }
const byId = new Map(); for (const e of registry) if (e?.testId && !byId.has(e.testId)) byId.set(e.testId, e);

// ---------------------------------------------------------------- child processes
const PW_CLI = join(REPO, "node_modules", "@playwright", "test", "cli.js");
function killTree(pid) { if (process.platform === "win32") spawnSync("taskkill", ["/PID", String(pid), "/T", "/F"], { windowsHide: true }); else { try { process.kill(-pid, "SIGKILL"); } catch { try { process.kill(pid, "SIGKILL"); } catch {} } } }
function runChild(command, args, { cwd, env, timeoutMs, logFile }) {
  return new Promise(res => {
    const t0 = Date.now(), log = createWriteStream(logFile); let timedOut = false, settled = false, spawnError = null;
    const child = spawn(command, args, { cwd, env, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
    const done = (code, signal) => { if (settled) return; settled = true; clearTimeout(timer); log.end(); res({ code, signal, timedOut, error: spawnError, ms: Date.now() - t0 }); };
    const timer = setTimeout(() => { timedOut = true; killTree(child.pid); }, timeoutMs);
    child.stdout.on("data", d => log.write(d)); child.stderr.on("data", d => log.write(d));
    child.on("error", e => { spawnError = e.message; done(null, null); });
    child.on("close", (code, signal) => done(code, signal));
  });
}
const fill = (s, m) => String(s).replace(/\{(\w+)\}/g, (_, k) => m[k] ?? "{" + k + "}");

// ---------------------------------------------------------------- inventory (what should run)
const requiredSuites = cfg.requiredSuites.filter(s => runners.includes(s.runner));
let inventory = [];
for (const s of requiredSuites.filter(s => s.runner === "node")) { const r = scanNodeSuite(ROOT, s); inventory.push(...r.tests); r.problems.forEach(p => issue(completeness, "UNDISCOVERABLE_TEST", p)); }
if (runners.includes("playwright") && requiredSuites.some(s => s.runner === "playwright")) {
  if (!existsSync(PW_CLI)) issue(runnerIssues, "RUNNER_START_FAILURE", "Playwright is not installed (run npm ci)");
  else { const r = await listPlaywright({ root: ROOT, execPath: process.execPath, cli: PW_CLI }); inventory.push(...r.tests.map(t => ({ ...t, suite: requiredSuites.find(s => s.runner === "playwright")?.name }))); r.problems.forEach(p => issue(runnerIssues, "INVENTORY_FAILED", p)); }
}
const expected = inventory.filter(t => inFilter(t.title) && inGroups(t));
if (!partial) for (const s of requiredSuites) if (!inventory.some(t => t.suite === s.name)) issue(completeness, "REQUIRED_SUITE_MISSING", `suite '${s.name}' (${s.dir}) contains no tests`);
{ const seen = new Map(); for (const t of inventory) { if (!t.id) { issue(completeness, "UNIDENTIFIED_TEST", `'${t.title}' (${t.file}) has no TC-XXX-000 identifier`); continue; } if (seen.has(t.id)) issue(completeness, "DUPLICATE_TEST_ID", `${t.id} is declared in ${seen.get(t.id)} and ${t.file}`); else seen.set(t.id, t.file); } }

// ---------------------------------------------------------------- run
const results = [], runnerMeta = {};
for (const name of runners) {
  if ((filter || groupSel) && !expected.some(t => t.runner === name)) { runnerMeta[name] = { runner: name, skipped: groupSel ? "no test of this runner in the selected groups" : "no test of this runner matches the filter" }; continue; }   // diagnostic filter or group selection only
  const suites = requiredSuites.filter(s => s.runner === name), file = join(runDir, name + "-results.json"), meta = runnerMeta[name] = { runner: name, resultFile: file };
  const env = { ...process.env, MC_GATE_RUN_ID: runId, MC_GATE_RESULT_FILE: file, MC_GATE_RUNNER: name };
  let command, args; const o = cfg.runners[name];
  if (o.command) [command, ...args] = o.command.map(x => fill(x, { resultFile: file, runId, root: ROOT, execPath: process.execPath, runner: name }));
  else if (name === "node") {
    const dirs = suites.map(s => join(ROOT, s.dir)).filter(existsSync);
    if (!dirs.length) { issue(completeness, "REQUIRED_SUITE_MISSING", "no node suite directory exists"); meta.skipped = "no suite directory"; continue; }
    const groupFiles = groupSel ? [...new Set(expected.filter(t => t.runner === "node").map(t => join(ROOT, "tests", t.file)))] : null;   // the selected groups' files instead of whole directories
    command = process.execPath; args = ["--test", "--test-reporter=" + pathToFileURL(join(REPO, "tests/helpers/json-reporter.mjs")).href, ...(filter ? ["--test-name-pattern=" + filter] : []), ...(groupFiles || dirs)];
  } else {
    const specs = groupSel ? [...new Set(expected.filter(t => t.runner === "playwright").map(t => "tests/browser/" + G.fileKey(t).slice(8)))] : [];
    command = process.execPath; args = [PW_CLI, "test", "--forbid-only", "--reporter=list," + join(REPO, "tests/helpers/pw-gate-reporter.mjs"), ...(filter ? ["-g", filter] : []), ...(workers ? ["--workers=" + workers] : []), ...(has("--fully-parallel") ? ["--fully-parallel"] : []), ...specs];
  }
  console.error(`[gate ${runId}] running ${name} ...`);
  const r = Object.assign(meta, await runChild(command, args, { cwd: ROOT, env, timeoutMs: o.timeoutMs, logFile: join(runDir, name + ".log") }));
  const why = (r.error ? `could not start: ${r.error}` : r.timedOut ? `timed out after ${o.timeoutMs} ms` : r.signal ? `terminated by signal ${r.signal}` : ![0, 1].includes(r.code) ? `exit status ${r.code}` : null);
  if (why) { issue(runnerIssues, r.error ? "RUNNER_START_FAILURE" : r.timedOut ? "RUNNER_TIMEOUT" : r.signal ? "RUNNER_TERMINATED" : "RUNNER_BAD_EXIT", `${name}: ${why}`); continue; }   // any file left behind by a broken run is ignored
  if (!existsSync(file)) { issue(runnerIssues, "RESULT_MISSING", `${name}: exit ${r.code} but no result file was written for this execution`); continue; }
  let doc; try { doc = JSON.parse(readFileSync(file, "utf8")); } catch (e) { issue(runnerIssues, "RESULT_MALFORMED", `${name}: result file is not valid JSON (${e.message.slice(0, 80)})`); continue; }
  const bad = validateResult(doc, { runId, runner: name });
  if (statSync(file).mtimeMs < startMs - 2000) bad.unshift("STALE: file was last written before this execution started");
  if (bad.length) { issue(runnerIssues, bad.some(b => b.startsWith("STALE")) ? "RESULT_STALE" : bad.every(b => b.startsWith("INCOMPLETE")) ? "RESULT_INCOMPLETE" : "RESULT_MALFORMED", `${name}: ${bad.slice(0, 3).join("; ")}`); continue; }
  const failed = doc.tests.filter(t => t.status === "fail" || t.status === "infra").length;
  if ((r.code === 0) !== (failed === 0)) { issue(runnerIssues, "RESULT_INCONSISTENT", `${name}: exit status ${r.code} contradicts ${failed} failed test(s) in the result file`); continue; }
  for (const g of doc.globalErrors || []) issue(runnerIssues, "RUNNER_REPORTED_ERROR", `${name}: ${g.slice(0, 200)}`);
  meta.accepted = true; meta.testsInFile = doc.tests.length;
  for (const t of doc.tests) if (inFilter(t.title) || (!t.id && !(filter && t.status !== "fail"))) results.push({ ...t, runner: name, id: idOf(t.title) });
}

// ---------------------------------------------------------------- completeness of what ran
if (filter && !expected.length) issue(completeness, "NO_TESTS_EXECUTED", "the filter matches no test");
for (const name of runners) {
  if (!runnerMeta[name]?.accepted) continue;                       // a runner failure is already reported; do not pile on derived noise
  const got = results.filter(r => r.runner === name), want = expected.filter(t => t.runner === name);
  if (!got.length) issue(completeness, "NO_TESTS_EXECUTED", `${name}: zero tests were executed`);
  const titles = new Map(); for (const r of got) titles.set(r.title, (titles.get(r.title) || 0) + 1);
  for (const [t, n] of titles) if (n > 1) issue(completeness, "DUPLICATE_TEST_ID", `${name}: '${t.slice(0, 80)}' was reported ${n} times`);
  const missing = want.filter(t => !titles.has(t.title)); if (missing.length) issue(completeness, "MISSING_TESTS", `${name}: ${missing.length} expected test(s) did not run: ${missing.slice(0, 8).map(t => t.id || t.title.slice(0, 40)).join(", ")}${missing.length > 8 ? " ..." : ""}`);
  const wanted = new Set(want.map(t => t.title)), extra = got.filter(r => r.id && !wanted.has(r.title)); if (extra.length) issue(completeness, "UNLISTED_TESTS", `${name}: ${extra.length} executed test(s) are not in the inventory: ${extra.slice(0, 8).map(t => t.id).join(", ")}`);
}
const idSeen = new Map(); for (const r of results) if (r.id) { if (idSeen.has(r.id) && idSeen.get(r.id) !== r.title) issue(completeness, "DUPLICATE_TEST_ID", `${r.id} identifies more than one executed test`); idSeen.set(r.id, r.title); }
// registry validated against the selected scope
const invById = new Map(inventory.filter(t => t.id).map(t => [t.id, t]));
const stale = [], outOfScope = [];
for (const e of registry) {
  if (!runners.includes(e.runner)) { outOfScope.push(e.testId); continue; }
  const inv = invById.get(e.testId);
  if (!inv) { stale.push(e.testId); continue; }
  if (inv.runner !== e.runner) issue(registryIssues, "REGISTRY_RUNNER_MISMATCH", `${e.testId} is registered for ${e.runner} but exists in ${inv.runner}`);
}
if (stale.length) issue(registryIssues, "STALE_REGISTRY_ENTRY", stale.join(", "));

// ---------------------------------------------------------------- classification
const rows = results.map(r => {
  const reg = byId.get(r.id), base = { ...r, finding: reg?.findingId, regStatus: reg?.status }; let cls, why;
  if (!r.id) { cls = r.status === "fail" || r.status === "infra" ? "INFRASTRUCTURE_ERROR" : "UNIDENTIFIED"; why = "test without identifier: " + r.title.slice(0, 80); if (cls === "UNIDENTIFIED") issue(completeness, "UNIDENTIFIED_TEST", `${r.runner}: '${r.title.slice(0, 80)}' ran without a TC-XXX-000 identifier`); }
  else if (r.status === "infra") cls = "INFRASTRUCTURE_ERROR";
  else if (r.status === "pass") cls = reg ? "UNEXPECTED_PASS" : "PASS";
  else if (r.status === "skipped") {
    if (reg?.status !== "blocked") { cls = "UNEXPECTED_SKIP"; why = "skipped but not a registered blocker"; }
    else {
      const b = approvedBlockers[reg.blockedReasonCode], tag = `BLOCKED[${reg.blockedReasonCode}]`;
      if (!b) { cls = "UNEXPECTED_SKIP"; why = "registered blocker code is not approved"; }
      else if (!(r.skipReason || "").includes(tag)) { cls = "UNEXPECTED_SKIP"; why = `skip reason does not carry ${tag}: '${(r.skipReason || "(none)").slice(0, 100)}'`; }
      else if (process.env[b.liftedByEnv]) { cls = "UNEXPECTED_SKIP"; why = `${b.liftedByEnv} is set, so the blocker no longer applies, yet the test was skipped`; }
      else { cls = "BLOCKED"; base.blockedReason = reg.blockedReasonCode; }
    }
  }
  else if (r.failureKind === "timeout" || INFRA.test(r.message)) { cls = "INFRASTRUCTURE_ERROR"; why = r.failureKind === "timeout" ? "test timeout" : "infrastructure signature in the failure"; }   // precedence over the registry
  else if (reg && matchesSignature(reg, r)) cls = "KNOWN_FAILURE";
  else { cls = "UNEXPECTED_FAILURE"; why = reg ? "failed, but not with the registered assertion signature (changed failure behaviour needs review)" : "failed and is not a registered known failure"; }
  return { ...base, class: cls, why };
});
const count = c => rows.filter(r => r.class === c).length, known = rows.filter(r => r.class === "KNOWN_FAILURE");
const blockedBy = {}; for (const r of rows.filter(r => r.class === "BLOCKED")) blockedBy[r.blockedReason] = (blockedBy[r.blockedReason] || 0) + 1;
const finished = Date.now(), verdicts = {};
for (mode of modes) {   // MC-TEST-PERF-01: the tests ran ONCE; each mode only scores the same classified rows
const summary = {
  mode, scope, runId, ...(groupSel ? { groups: groupSel.join(",") } : {}), ...(modes.length > 1 ? { scoredFromOneExecution: modes.join("+") } : {}), ...(workers ? { workers: +workers } : {}), ...(has("--fully-parallel") ? { fullyParallel: true } : {}), total: rows.length, expectedTests: expected.length, pass: count("PASS"),
  knownFailures: known.length, confirmedDefectFailures: known.filter(r => r.regStatus !== "reference-pending-validation").length, referencePendingFailures: known.filter(r => r.regStatus === "reference-pending-validation").length,
  blocked: count("BLOCKED"), blockedByReason: blockedBy, unexpectedFailures: count("UNEXPECTED_FAILURE"), unexpectedPasses: count("UNEXPECTED_PASS"), unexpectedSkips: count("UNEXPECTED_SKIP"),
  infrastructureErrors: count("INFRASTRUCTURE_ERROR"), runnerFailures: runnerIssues.length, completenessIssues: completeness.length, registryIssues: registryIssues.length - (stale.length ? 1 : 0), staleRegistryEntries: stale.length,
  wallClockSeconds: Math.round((finished - startMs) / 1000), runnerSeconds: Object.fromEntries(Object.values(runnerMeta).map(m => [m.runner, m.ms ? Math.round(m.ms / 1000) : 0])),
};
let code = 0;
if (runnerIssues.length || summary.infrastructureErrors) code = 2;
else if (completeness.length || registryIssues.length) code = 1;
else if (mode === "baseline" && (summary.unexpectedFailures || summary.unexpectedPasses || summary.unexpectedSkips)) code = 1;
else if (mode === "strict" && (summary.knownFailures || summary.unexpectedFailures || summary.unexpectedPasses || summary.blocked || summary.unexpectedSkips)) code = 1;
const verdictCode = code;
if (code === 0 && scope === "diagnostic") code = 3;

// ---------------------------------------------------------------- report
const tag = r => `- ${r.id || "(no id)"}${r.finding ? " [" + r.finding + "]" : ""} ${r.title ? "- " + r.title.replace(/^TC-[A-Z]+-\d+[a-z]?\s*/, "").slice(0, 110) : ""}`;
const lines = [`# MoneyCompass quality gate (${mode}, ${scope} scope)`, "", "```", ...Object.entries(summary).map(([k, v]) => `${k}: ${typeof v === "object" ? JSON.stringify(v) : v}`), "```", ""];
if (scope === "diagnostic") lines.push("> DIAGNOSTIC RUN: partial scope. This is not a quality-gate result and can never be reported as a gate pass.", "");
if (scope === "fixture") lines.push("> FIXTURE RUN: executed against a disposable test fixture, not the MoneyCompass suites.", "");
for (const [title, list] of [["RUNNER / RESULT FAILURES (exit 2, not a product verdict)", runnerIssues], ["INCOMPLETE OR INCONSISTENT EXECUTION", completeness], ["REGISTRY PROBLEMS", registryIssues]]) if (list.length) { lines.push(`## ${title} (${list.length})`, ...list.map(i => `- ${i.code}: ${i.detail}`), ""); }
const groups = [["UNEXPECTED_FAILURE"], ["UNEXPECTED_PASS"], ["UNEXPECTED_SKIP"], ["INFRASTRUCTURE_ERROR"]];
for (const [c] of groups) { const l = rows.filter(r => r.class === c); if (!l.length) continue; lines.push(`## ${c} (${l.length})`); for (const r of l) lines.push(tag(r) + `\n    ${r.why || ""}${r.message ? " | " + collapse(r.message).slice(0, 240) : ""}`); lines.push(""); }
const kc = known.filter(r => r.regStatus !== "reference-pending-validation"), kp = known.filter(r => r.regStatus === "reference-pending-validation");
if (kc.length) { lines.push(`## KNOWN FAILURE - confirmed product defect (${kc.length})`, ...kc.map(tag), ""); }
if (kp.length) { lines.push(`## KNOWN FAILURE - awaiting financial-reference validation, MC-CALC-01, NOT certified (${kp.length})`, ...kp.map(tag), ""); }
const bl = rows.filter(r => r.class === "BLOCKED"); if (bl.length) { lines.push(`## BLOCKED - approved blocker (${bl.length})`, ...bl.map(r => tag(r) + `  <- ${r.blockedReason}: ${approvedBlockers[r.blockedReason]?.description}`), ""); }
lines.push(`Result: ${code === 0 ? "GATE PASSED" : code === 3 ? "DIAGNOSTIC RUN COMPLETE (not a gate verdict)" : code === 2 ? "INFRASTRUCTURE OR RUNNER FAILURE (not a product verdict)" : "GATE FAILED"}`);
const md = lines.join("\n"); console.log(md);
const doc = { summary, exitCode: code, verdictExitCode: verdictCode, startedAt: new Date(startMs).toISOString(), finishedAt: new Date(finished).toISOString(), runners: runnerMeta, runnerIssues, completeness, registryIssues, stale, outOfScopeRegistryEntries: outOfScope, rows };
for (const dir of [runDir, ART]) { writeFileSync(join(dir, `gate-${mode}.json`), JSON.stringify(doc, null, 1)); writeFileSync(join(dir, `gate-${mode}.md`), md + "\n"); }
verdicts[mode] = { code, verdictCode, summary };
}

// ---------------------------------------------------------------- group records (MC-TEST-PERF-01)
if (groupSel && scope === "group") {
  const env = G.environment(ROOT), files = G.repoFiles(ROOT), cache = {}, git = G.gitState(ROOT), gdir = join(ART, "groups"), byFile = G.groupOfFile(groupDoc);
  mkdirSync(gdir, { recursive: true });
  const issues = { runnerIssues: runnerIssues.length, completeness: completeness.length, registry: registryIssues.length };
  for (const g of groupSel) {
    const own = rows.filter(r => byFile.get(G.fileKey(r)) === g), fp = G.fingerprint(groupDoc, ROOT, g, { files, env, cache });
    const want = expected.filter(t => byFile.get(G.fileKey(t)) === g).length;
    const v = Object.fromEntries(["baseline", "strict"].map(m => { const c = G.scoreRows(m, own, issues); return [m, { exitCode: c, verdict: G.verdictText(c) }]; }));
    const rec = { schema: G.RECORD_SCHEMA, group: g, name: groupDoc.groups[g].name, runId, recordedAt: new Date(finished).toISOString(), startedAt: new Date(startMs).toISOString(),
      commit: git.commit, branch: git.branch, uncommittedChanges: git.uncommitted, source: "tests/run-gate.mjs " + argv.join(" "),
      fingerprints: { sources: fp.sources, tests: fp.tests, deps: fp.deps, environment: fp.environment, all: fp.all, counts: fp.counts, files: fp.files },
      configuration: { playwrightWorkers: workers ? +workers : "config default", fullyParallel: has("--fully-parallel"), runnerTimeoutsMs: { node: cfg.runners.node.timeoutMs, playwright: cfg.runners.playwright.timeoutMs }, groupsRunTogether: groupSel },
      environment: env, durationMs: own.reduce((s, r) => s + (r.durationMs || 0), 0), runWallClockMs: finished - startMs, runnerMs: Object.fromEntries(Object.values(runnerMeta).map(m => [m.runner, m.ms || 0])),
      expectedTests: want, executedTests: own.length, counts: G.counts(own), verdicts: v,
      runIssues: { runner: runnerIssues, completeness, registry: registryIssues },
      accepted: v.baseline.exitCode === 0 && own.length === want && want > 0,
      tests: own.map(r => ({ id: r.id, title: r.title, runner: r.runner, file: G.fileKey(r), status: r.status, class: r.class, durationMs: r.durationMs, ...(r.class !== "PASS" ? { why: r.why, message: collapse(r.message).slice(0, 400), finding: r.finding } : {}) })) };
    writeFileSync(join(gdir, g + ".json"), JSON.stringify(rec, null, 1)); writeFileSync(join(runDir, "group-" + g + ".json"), JSON.stringify(rec, null, 1));
    console.log(`[group ${g}] ${rec.executedTests}/${want} tests, baseline ${v.baseline.verdict}, strict ${v.strict.verdict}${rec.accepted ? "" : " (NOT ACCEPTED)"}`);
  }
}
process.exit(verdicts[modes[0]].code);
