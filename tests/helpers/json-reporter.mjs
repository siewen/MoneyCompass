// node:test custom reporter for the quality gate. It writes ONE result file, atomically, when the run has ended:
//   $MC_GATE_RESULT_FILE   destination chosen by the gate for this execution only
//   $MC_GATE_RUN_ID        the gate's run id, copied into the file so a stale file can never be mistaken for a fresh one
// If the process is killed before the run ends, no file is written (the gate then reports a runner failure, not a verdict).
import { writeResultFile, SCHEMA } from "./gate-result.mjs";

export default async function* jsonReporter(source) {
  const startedAt = new Date().toISOString(), tests = []; let summary = null;
  for await (const e of source) {
    if (e.type === "test:summary" && !e.data.file) summary = e.data.counts || null;
    if (e.type !== "test:pass" && e.type !== "test:fail") continue;
    const d = e.data; if (d.details?.type === "suite") continue;
    const err = d.details?.error, cause = err?.cause, msg = err ? (cause?.message || err.message || String(err)) : "";
    const skipped = !!d.skip, kind = e.type === "test:fail" ? (cause?.code === "ERR_ASSERTION" || cause?.name === "AssertionError" ? "assertion" : err?.failureType === "testTimeoutFailure" ? "timeout" : "exception") : undefined;
    tests.push({ title: d.name, status: skipped ? "skipped" : e.type === "test:pass" ? "pass" : "fail", failureKind: skipped ? undefined : kind, message: String(msg).slice(0, 1500),
      skipReason: typeof d.skip === "string" ? d.skip : undefined, durationMs: Math.round(d.details?.duration_ms ?? 0), file: (d.file || "").replace(/\\/g, "/").split("/tests/").pop() });
  }
  if (process.env.MC_GATE_RESULT_FILE) writeResultFile(process.env.MC_GATE_RESULT_FILE, { schema: SCHEMA, runId: process.env.MC_GATE_RUN_ID || null, runner: "node", startedAt, finishedAt: new Date().toISOString(), completed: true, nodeSummary: summary, tests });
}
