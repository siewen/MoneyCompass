// MC-TEST-01 quality gate runner.
//   node tests/run-gate.mjs baseline   known defects are reported; fails on unexpected failures, unexpected passes, stale registry entries, infrastructure errors
//   node tests/run-gate.mjs strict     correct-behaviour gate: ANY failing or blocked test fails (it fails on the current baseline by design)
// Options: --no-browser (Node suites only), --browser-only, --report (write tests/.artifacts/gate-<mode>.{json,md})
// Exit codes: 0 gate passed, 1 gate failed (product behaviour / registry), 2 infrastructure error (tool, server, browser, timeout).
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { fileURLToPath, pathToFileURL } from "node:url";
import { join } from "node:path";

const mode = process.argv[2] === "strict" ? "strict" : "baseline";
const flags = new Set(process.argv.slice(3));
const ROOT = fileURLToPath(new URL("..", import.meta.url)), ART = join(ROOT, "tests", ".artifacts"); mkdirSync(ART, { recursive: true });
const registry = JSON.parse(readFileSync(process.env.MC_KNOWN_FAILURES || join(ROOT, "tests", "known-failures.json"), "utf8")).entries;
const INFRA = /ECONNREFUSED|ECONNRESET|EADDRINUSE|ETIMEDOUT|Test timeout of|browser has been closed|Target (page, context or browser )?has been closed|browserType\.launch|Executable doesn't exist|spawn .* ENOENT|Timeout \d+ms exceeded/i;
const idOf = t => (/^(TC-[A-Z]+-\d+)/.exec(t) || [])[1] || null;

const results = [];
function runNode() {
  const out = join(ART, "node-results.json");
  const files = ["tests/unit", "tests/regression", "tests/integration"].filter(d => existsSync(join(ROOT, d)));
  const r = spawnSync(process.execPath, ["--test", "--test-reporter=" + pathToFileURL(join(ROOT, "tests/helpers/json-reporter.mjs")).href, "--test-reporter-destination=" + out, ...files], { cwd: ROOT, encoding: "utf8", timeout: 600000 });
  if (!existsSync(out)) { results.push({ id: "NODE-RUNNER", runner: "node", status: "infra", message: "node test runner produced no result file: " + (r.stderr || "").slice(0, 400) }); return; }
  for (const t of JSON.parse(readFileSync(out, "utf8"))) { const id = idOf(t.name); if (!id) { if (t.status === "fail") results.push({ id: t.name, runner: "node", status: "infra", message: t.message }); continue; } results.push({ id, title: t.name, runner: "node", status: t.status, message: t.message, durationMs: t.durationMs }); }
}
function runPlaywright() {
  const out = join(ART, "playwright-results.json");
  const cmd = process.platform === "win32" ? "npx.cmd" : "npx";
  const r = spawnSync(cmd, ["playwright", "test", "--reporter=json"], { cwd: ROOT, encoding: "utf8", timeout: 1500000, shell: process.platform === "win32", maxBuffer: 1 << 28, env: { ...process.env, PLAYWRIGHT_JSON_OUTPUT_NAME: out } });
  let j; try { j = JSON.parse(existsSync(out) ? readFileSync(out, "utf8") : r.stdout); } catch { results.push({ id: "PLAYWRIGHT-RUNNER", runner: "playwright", status: "infra", message: "no parsable Playwright result: " + ((r.stderr || "") + (r.stdout || "")).slice(0, 400) }); return; }
  const walk = (s) => { for (const sp of s.specs || []) for (const t of sp.tests || []) { const res = t.results?.[t.results.length - 1] || {}, id = idOf(sp.title); const st = t.status === "skipped" ? "skipped" : res.status === "passed" ? "pass" : res.status === "timedOut" ? "infra" : "fail";
      const msg = (res.error?.message || res.errors?.[0]?.message || "").replace(/\u001b\[[0-9;]*m/g, "").slice(0, 1500);
      results.push({ id: id || sp.title, title: sp.title, runner: "playwright", status: id ? st : (st === "pass" ? "pass" : "infra"), message: msg, durationMs: res.duration }); } for (const c of s.suites || []) walk(c); };
  for (const s of j.suites || []) walk(s);
  for (const e of j.errors || []) results.push({ id: "PLAYWRIGHT-ERROR", runner: "playwright", status: "infra", message: (e.message || "").slice(0, 400) });
}
const started = Date.now();
if (!flags.has("--browser-only")) runNode();
if (!flags.has("--no-browser")) runPlaywright();

// ---- classification ----
const byId = new Map(registry.map(e => [e.testId, e]));
const rows = results.map(r => {
  const reg = byId.get(r.id); let cls;
  if (r.status === "infra") cls = "INFRASTRUCTURE_ERROR";
  else if (r.status === "pass") cls = reg && reg.status !== "blocked" ? "UNEXPECTED_PASS" : "PASS";
  else if (r.status === "skipped") cls = reg && reg.status === "blocked" ? "BLOCKED" : "UNEXPECTED_SKIP";
  else if (INFRA.test(r.message) && !(reg && r.message.includes(reg.signature))) cls = "INFRASTRUCTURE_ERROR";
  else if (reg && reg.status !== "blocked" && r.message.includes(reg.signature)) cls = "KNOWN_FAILURE";
  else cls = "UNEXPECTED_FAILURE";
  return { ...r, class: cls, finding: reg?.findingId, regStatus: reg?.status };
});
const ran = new Set(rows.map(r => r.id)), ranRunners = new Set(rows.map(r => r.runner));
const stale = registry.filter(e => !ran.has(e.testId) && ranRunners.has(e.runner)).map(e => e.testId);
const count = c => rows.filter(r => r.class === c).length;
const summary = { mode, total: rows.length, pass: count("PASS"), knownFailures: count("KNOWN_FAILURE"), unexpectedFailures: count("UNEXPECTED_FAILURE"), unexpectedPasses: count("UNEXPECTED_PASS"), blocked: count("BLOCKED"), unexpectedSkips: count("UNEXPECTED_SKIP"), infrastructureErrors: count("INFRASTRUCTURE_ERROR"), staleRegistryEntries: stale.length, durationSeconds: Math.round((Date.now() - started) / 1000) };
let code = 0;
if (summary.infrastructureErrors) code = 2;
else if (mode === "baseline" && (summary.unexpectedFailures || summary.unexpectedPasses || summary.unexpectedSkips || summary.staleRegistryEntries)) code = 1;
else if (mode === "strict" && (summary.knownFailures || summary.unexpectedFailures || summary.blocked || summary.unexpectedSkips)) code = 1;

const lines = [`# MoneyCompass quality gate (${mode})`, "", "```", ...Object.entries(summary).map(([k, v]) => `${k}: ${v}`), "```", ""];
for (const c of ["UNEXPECTED_FAILURE", "UNEXPECTED_PASS", "UNEXPECTED_SKIP", "INFRASTRUCTURE_ERROR", "KNOWN_FAILURE", "BLOCKED"]) { const l = rows.filter(r => r.class === c); if (!l.length) continue; lines.push(`## ${c} (${l.length})`); for (const r of l) lines.push(`- ${r.id}${r.finding ? " [" + r.finding + "]" : ""} ${r.title ? "- " + r.title.replace(/^TC-[A-Z]+-\d+\s*/, "").slice(0, 110) : ""}${["UNEXPECTED_FAILURE", "INFRASTRUCTURE_ERROR"].includes(c) ? "\n    " + r.message.split("\n")[0].slice(0, 300) : ""}`); lines.push(""); }
if (stale.length) lines.push("## STALE REGISTRY ENTRIES (registered but not executed)", ...stale.map(s => "- " + s), "");
lines.push(`Result: ${code === 0 ? "GATE PASSED" : code === 2 ? "INFRASTRUCTURE ERROR (not a product verdict)" : "GATE FAILED"}`);
const md = lines.join("\n"); console.log(md);
if (flags.has("--report") || true) { writeFileSync(join(ART, `gate-${mode}.json`), JSON.stringify({ summary, rows, stale }, null, 1)); writeFileSync(join(ART, `gate-${mode}.md`), md + "\n"); }
process.exit(code);
