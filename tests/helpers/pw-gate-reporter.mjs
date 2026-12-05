// Playwright reporter for the quality gate (same contract as json-reporter.mjs): one atomic result file per execution, carrying the gate's run id.
// plannedCount comes from the suite Playwright itself built, so a run that stops early is recognisable as incomplete.
import { writeResultFile, stripAnsi, SCHEMA } from "./gate-result.mjs";
import { relative } from "node:path";

export default class GateReporter {
  constructor() { this.tests = []; this.errors = []; this.startedAt = new Date().toISOString(); this.planned = null; this.root = process.cwd(); }
  printsToStdio() { return false; }
  onBegin(config, suite) { this.root = config.rootDir; this.planned = suite.allTests().length; }
  onError(error) { this.errors.push(stripAnsi(error.message || String(error)).slice(0, 500)); }
  onTestEnd(test, result) {
    const final = result.status, msg = stripAnsi(result.error?.message || result.errors?.[0]?.message || "").slice(0, 1500);
    const skipNote = test.annotations.find(a => a.type === "skip" || a.type === "fixme");
    let status, kind;
    if (final === "passed") status = "pass";
    else if (final === "skipped") status = "skipped";
    else if (final === "timedOut") { status = "fail"; kind = "timeout"; }
    else { status = "fail"; kind = /expect\(.*\)\s*\.\s*(not\.)?to\w+|expect\(received\)/.test(msg) ? "assertion" : "exception"; }
    this.tests.push({ title: test.title, status, failureKind: kind, message: msg, skipReason: status === "skipped" ? (skipNote?.description || "") : undefined, durationMs: result.duration, file: relative(this.root, test.location.file).replace(/\\/g, "/") });
  }
  async onEnd(result) {
    if (!process.env.MC_GATE_RESULT_FILE) return;
    writeResultFile(process.env.MC_GATE_RESULT_FILE, { schema: SCHEMA, runId: process.env.MC_GATE_RUN_ID || null, runner: "playwright", startedAt: this.startedAt, finishedAt: new Date().toISOString(),
      completed: true, endStatus: result.status, plannedCount: this.planned, globalErrors: this.errors, tests: this.tests });
  }
}
