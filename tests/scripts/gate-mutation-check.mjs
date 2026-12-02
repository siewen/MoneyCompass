// Mutation check for the gate self-test (npm run test:gate-mutation): proves the self-test has teeth.
// Each mutation weakens ONE rule in a temporary copy of tests/run-gate.mjs (kept inside tests/ so its relative imports resolve, deleted afterwards).
// The self-test is then run against the mutant; it MUST fail on the scenarios that guard the weakened rule. A mutant that survives means a gap in the self-test.
import { readFileSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
const REPO = fileURLToPath(new URL("../..", import.meta.url)), SRC = readFileSync(join(REPO, "tests/run-gate.mjs"), "utf8"), MUT = join(REPO, "tests/run-gate.mutant.mjs");
const M = [
  ["accepts any result file (no run-id / completeness validation)", `const bad = validateResult(doc, { runId, runner: name });`, `const bad = [];`, ["13b", "14-", "21-", "22-"]],
  ["ignores the age of the result file", `if (statSync(file).mtimeMs < startMs - 2000) bad.unshift(`, `if (false) bad.unshift(`, ["14b"]],
  ["treats any exit status as a test outcome", `![0, 1].includes(r.code) ? \`exit status \${r.code}\` : null`, `null`, ["16b"]],
  ["does not require exit status and result file to agree", `if ((r.code === 0) !== (failed === 0))`, `if (false)`, ["23-"]],
  ["accepts zero executed tests", `if (!got.length) issue(completeness, "NO_TESTS_EXECUTED"`, `if (false) issue(completeness, "NO_TESTS_EXECUTED"`, ["10-", "10c"]],
  ["does not detect omitted tests", `if (missing.length) issue(completeness, "MISSING_TESTS"`, `if (false) issue(completeness, "MISSING_TESTS"`, ["11-"]],
  ["does not detect missing required suites", `issue(completeness, "REQUIRED_SUITE_MISSING", \`suite '`, `void (\`suite '`, ["25-"]],
  ["lets a registered signature outrank infrastructure errors", `else if (r.failureKind === "timeout" || INFRA.test(r.message)) {`, `else if (false) {`, ["18-"]],
  ["accepts any skip of a registered blocked test", `else if (!(r.skipReason || "").includes(tag)) {`, `else if (false) {`, ["06-"]],
  ["ignores a lifted blocker", `else if (process.env[b.liftedByEnv]) {`, `else if (false) {`, ["06b"]],
  ["accepts an unexpected pass", `cls = reg ? "UNEXPECTED_PASS" : "PASS"`, `cls = "PASS"`, ["03-"]],
  // find/replace may be arrays: every pair is applied (the rule is enforced in two places: inventory and results)
  ["ignores duplicate test identifiers (inventory and results)", [`issue(completeness, "DUPLICATE_TEST_ID", \`\${t.id} is declared`, `if (idSeen.has(r.id) && idSeen.get(r.id) !== r.title) issue(`, `if (n > 1) issue(completeness, "DUPLICATE_TEST_ID"`], [`void (\`\${t.id} is declared`, `if (false) issue(`, `if (false) issue(completeness, "DUPLICATE_TEST_ID"`], ["09-"]],
  ["ignores stale registry entries", `if (stale.length) issue(registryIssues, "STALE_REGISTRY_ENTRY", stale.join(", "));`, ``, ["07-"]],
  ["lets strict mode pass with known failures", `else if (mode === "strict" && (summary.knownFailures ||`, `else if (mode === "strict" && (`, ["19-"]],
  ["lets a partial run count as a gate pass", `if (code === 0 && scope === "diagnostic") code = 3;`, ``, ["32-"]],
];
const only = process.argv.slice(2); let survived = 0; const rows = [];
for (const [name, find, repl, guards] of M) {
  if (only.length && !only.some(o => name.includes(o))) continue;
  const finds = [].concat(find), repls = [].concat(repl); let mutated = SRC;
  if (!finds.every(f => SRC.includes(f))) { console.log("MUTATION NOT APPLICABLE (gate source changed): " + name); survived++; rows.push({ name, result: "NOT-APPLICABLE" }); continue; }
  finds.forEach((f, i) => { mutated = mutated.replace(f, repls[i]); });
  writeFileSync(MUT, mutated);
  const r = spawnSync(process.execPath, [join(REPO, "tests/scripts/gate-selftest.mjs"), ...guards], { cwd: REPO, encoding: "utf8", env: { ...process.env, MC_GATE_UNDER_TEST: MUT } });
  const killed = r.status === 1, failedIds = [...r.stdout.matchAll(/^FAIL (\S+)/gm)].map(m => m[1]);
  if (!killed) survived++;
  rows.push({ name, guards, result: killed ? "KILLED" : "SURVIVED", failingScenarios: failedIds });
  console.log(`${killed ? "KILLED  " : "SURVIVED"} ${name}  <- ${failedIds.join(", ") || "no scenario failed"}`);
}
rmSync(MUT, { force: true });
writeFileSync(join(REPO, "tests/.artifacts/gate-mutation.json"), JSON.stringify({ mutations: rows.length, survived, rows }, null, 1));
console.log(`\n${survived ? "MUTATION CHECK FAILED" : "MUTATION CHECK PASSED"}: ${rows.length - survived}/${rows.length} mutants detected`);
process.exit(survived ? 1 : 0);
