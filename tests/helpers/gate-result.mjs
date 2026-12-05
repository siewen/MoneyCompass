// Shared definition of the per-execution result file that the two gate reporters write and the gate reads.
// A result file is only accepted when it carries the run id of THIS gate execution, says completed:true and passes validateResult().
import { writeFileSync, renameSync } from "node:fs";

export const SCHEMA = "mc-gate-result/1";
export const STATUSES = ["pass", "fail", "skipped", "infra"];
export const FAILURE_KINDS = ["assertion", "exception", "timeout"];

/** Atomic write: a reader never sees half a file from the real reporters. */
export function writeResultFile(file, doc) {
  writeFileSync(file + ".tmp", JSON.stringify(doc, null, 1)); renameSync(file + ".tmp", file);
}
export const stripAnsi = s => String(s ?? "").replace(/\u001b\[[0-9;]*m/g, "");
export const collapse = s => String(s ?? "").replace(/\s+/g, " ").trim();
/** "TC-BRW-006a language en ..." -> "TC-BRW-006a"; null when the title carries no test identifier. */
export const idOf = title => (/^(TC-[A-Z]+-\d{3}[a-z]?)(?=\s|$)/.exec(String(title)) || [])[1] || null;

/** Returns a list of problems; empty when the document is a well-formed, complete result of the expected run. */
export function validateResult(doc, { runId, runner }) {
  const p = [];
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return ["not a JSON object"];
  if (doc.schema !== SCHEMA) p.push("unknown schema " + JSON.stringify(doc.schema));
  if (typeof doc.runId !== "string") p.push("no run id"); else if (doc.runId !== runId) p.push("STALE: run id " + doc.runId + " is not this execution (" + runId + ")");
  if (doc.runner !== runner) p.push("runner field " + JSON.stringify(doc.runner) + " is not " + runner);
  if (doc.completed !== true) p.push("INCOMPLETE: completed is not true");
  if (!Array.isArray(doc.tests)) { p.push("tests is not an array"); return p; }
  for (const [i, t] of doc.tests.entries()) {
    if (!t || typeof t.title !== "string" || !t.title) p.push("tests[" + i + "] has no title");
    else if (!STATUSES.includes(t.status)) p.push("tests[" + i + "] has status " + JSON.stringify(t.status));
    else if (t.status === "fail" && !FAILURE_KINDS.includes(t.failureKind)) p.push("tests[" + i + "] failed without a failure kind");
  }
  if (Number.isInteger(doc.plannedCount) && doc.plannedCount !== doc.tests.length) p.push("INCOMPLETE: " + doc.tests.length + " results for " + doc.plannedCount + " planned tests");
  return p;
}
