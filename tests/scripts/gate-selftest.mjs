// Proves that the gate itself detects the situations it exists for (run: npm run test:gate-selftest). Uses the Node suites only (fast) and a temporary registry.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const real = JSON.parse(readFileSync(join(ROOT, "tests/known-failures.json"), "utf8"));
const dir = mkdtempSync(join(tmpdir(), "mc-gate-"));
const run = (name, mutate, mode, expected) => {
  const reg = structuredClone(real); mutate(reg); const f = join(dir, name.replace(/[^a-z0-9]+/gi, "-") + ".json"); writeFileSync(f, JSON.stringify(reg));
  const r = spawnSync(process.execPath, ["tests/run-gate.mjs", mode, "--no-browser"], { cwd: ROOT, encoding: "utf8", env: { ...process.env, MC_KNOWN_FAILURES: f } });
  const ok = r.status === expected; console.log((ok ? "PASS " : "FAIL ") + name + ": exit " + r.status + " (expected " + expected + ")"); return ok;
};
const node = e => e.runner === "node";
const results = [
  run("registry-as-committed (baseline, Node suites)", () => {}, "baseline", 0),
  run("a known failure is removed from the registry -> unexpected failure", r => { r.entries = r.entries.filter(e => e.testId !== "TC-STO-001"); }, "baseline", 1),
  run("a passing test is registered as a known failure -> unexpected pass", r => { r.entries.push({ ...r.entries[0], testId: "TC-STO-005", runner: "node" }); }, "baseline", 1),
  run("a known failure's signature no longer matches -> unexpected failure", r => { r.entries.find(e => e.testId === "TC-STO-001").signature = "a symptom that never occurs"; }, "baseline", 1),
  run("a registered test no longer exists -> stale registry entry", r => { r.entries.push({ ...r.entries[0], testId: "TC-STO-999", runner: "node" }); }, "baseline", 1),
  run("strict mode fails while any known failure exists", () => {}, "strict", 1),
];
rmSync(dir, { recursive: true, force: true });
process.exit(results.every(Boolean) ? 0 : 1);
