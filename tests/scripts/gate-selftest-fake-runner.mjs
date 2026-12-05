// Stand-in for a test runner, used ONLY by gate-selftest.mjs to reproduce runner faults against the real gate (never started by the gate itself).
//   node gate-selftest-fake-runner.mjs <mode> [titles-json]
// It reads the same environment contract as the real reporters: MC_GATE_RESULT_FILE (this execution's destination) and MC_GATE_RUN_ID.
import { writeFileSync, utimesSync } from "node:fs";
import { SCHEMA } from "../helpers/gate-result.mjs";
const [mode, titlesJson] = process.argv.slice(2), file = process.env.MC_GATE_RESULT_FILE, runId = process.env.MC_GATE_RUN_ID;
const titles = JSON.parse(titlesJson || "[]");
const doc = (o = {}) => ({ schema: SCHEMA, runId, runner: "node", startedAt: new Date().toISOString(), finishedAt: new Date().toISOString(), completed: true, tests: titles.map(title => ({ title, status: "pass", message: "", durationMs: 1, file: "unit/fixture.test.mjs" })), ...o });
const put = d => writeFileSync(file, JSON.stringify(d));
switch (mode) {
  case "nothing": process.exit(0);
  case "nothing-exit1": process.exit(1);
  case "malformed": writeFileSync(file, "{ this is not json"); process.exit(0);
  case "wrong-schema": writeFileSync(file, JSON.stringify({ tests: [] })); process.exit(0);
  case "stale-runid": put(doc({ runId: "20200101000000-previous" })); process.exit(0);
  case "old-mtime": put(doc()); utimesSync(file, new Date(Date.now() - 3600e3), new Date(Date.now() - 3600e3)); process.exit(0);
  case "incomplete": put(doc({ completed: false })); process.exit(0);
  case "planned-mismatch": put(doc({ plannedCount: titles.length + 2 })); process.exit(0);
  case "partial-then-kill": writeFileSync(file, '{"schema":"mc-gate-result/1","runI'); process.kill(process.pid, "SIGKILL"); setTimeout(() => {}, 5000); break;
  case "exit137-with-valid-file": put(doc()); process.exit(137);
  case "inconsistent": put(doc({ tests: titles.map((title, i) => ({ title, status: i ? "pass" : "fail", failureKind: "assertion", message: "x", durationMs: 1, file: "f" })) })); process.exit(0);
  case "valid": put(doc()); process.exit(0);
  case "hang": writeFileSync(process.env.MC_FAKE_PIDFILE, String(process.pid)); setInterval(() => {}, 1000); break;
  default: console.error("unknown mode " + mode); process.exit(64);
}
