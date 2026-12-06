// MC-TEST-PERF-01: run the quality gate by test group and keep each group's result until one of its inputs changes.
//   node tests/run-groups.mjs --status                 every group: VALID / STALE (which inputs changed) / MISSING, its verdicts, the release verdict
//   node tests/run-groups.mjs --affected               run only the groups whose record is missing or stale (the normal command after a change)
//   node tests/run-groups.mjs --groups G2,G4           run these groups (any combination)
//   node tests/run-groups.mjs --all                    run all five groups in ONE execution
//   node tests/run-groups.mjs --failed                 run again only the groups whose last record was not accepted
//   node tests/run-groups.mjs --ids TC-PRV-021,TC-BRW-249   targeted tests (diagnostic: never changes a group record, never a verdict)
//   node tests/run-groups.mjs --release                the release verdict from the five records, without running anything
//   --require-one-run  (with --release; used by CI) the five records must come from ONE execution of the checked-out commit without local
//                      changes, whose run directory exists here: results copied from elsewhere or from an earlier run cannot pass
//   --workers N   Playwright workers (default below; 1 = the old sequential run). Tests are spread over the workers one by one (--fully-parallel);
//   --files-parallel keeps all tests of a file in one worker (the previous distribution).
// Every execution is scored as baseline AND strict from the same run (run-gate.mjs both). The release verdict needs all five records VALID for
// the current files and environment, and together they must cover the whole inventory exactly once. Exit: 0 passed, 1 failed, 2 runner failure.
import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync, existsSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import * as G from "./helpers/groups.mjs";
import { scanNodeSuite, listPlaywright } from "./helpers/inventory.mjs";

export const DEFAULT_WORKERS = 8;   // measured in MC-TEST-PERF-01 (tests/README.md, Test groups): same results as 1 worker; the slowest test with the default 60 s limit used 42 s
const ROOT = fileURLToPath(new URL("..", import.meta.url)), GDIR = join(ROOT, "tests", ".artifacts", "groups");
const argv = process.argv.slice(2), opt = n => { const i = argv.indexOf(n); return i >= 0 ? argv[i + 1] : undefined; }, has = n => argv.includes(n);
const workers = opt("--workers") || String(DEFAULT_WORKERS);
const doc = G.loadGroups(ROOT), problems = G.validateGroups(doc, ROOT);
if (problems.length) { console.error("tests/groups.json is not valid:\n  " + problems.join("\n  ")); process.exit(2); }

const readRec = g => { try { return JSON.parse(readFileSync(join(GDIR, g + ".json"), "utf8")); } catch { return null; } };
function state() {
  const files = G.repoFiles(ROOT), env = G.environment(ROOT), cache = {};
  return Object.fromEntries(G.GROUP_IDS.map(g => { const rec = readRec(g), cur = G.fingerprint(doc, ROOT, g, { files, env, cache }), cmp = G.compareRecord(rec, cur); return [g, { rec, cmp, state: !rec ? "MISSING" : cmp.valid ? "VALID" : "STALE" }]; }));
}
function gate(groups, extra = []) {
  const args = [join(ROOT, "tests", "run-gate.mjs"), "both", ...(groups ? ["--groups", groups.join(",")] : []), "--workers", workers, ...(has("--files-parallel") ? [] : ["--fully-parallel"]), ...extra];
  console.error(`[run-groups] node tests/run-gate.mjs ${args.slice(1).join(" ")}`);
  const t0 = Date.now(), r = spawnSync(process.execPath, args, { cwd: ROOT, stdio: ["ignore", "inherit", "inherit"] });
  console.error(`[run-groups] finished in ${Math.round((Date.now() - t0) / 1000)} s, exit ${r.status}`);
  return r.status ?? 2;
}
/** The release verdict from the stored records only. */
async function release(st) {
  const node = ["unit", "regression", "integration"].flatMap(d => scanNodeSuite(ROOT, { name: d, dir: "tests/" + d, runner: "node" }).tests);
  const pw = await listPlaywright({ root: ROOT, execPath: process.execPath, cli: join(ROOT, "node_modules", "@playwright", "test", "cli.js") });
  const inventory = [...node, ...pw.tests], issues = [...pw.problems.map(p => "inventory: " + p)];
  const rows = [];
  for (const g of G.GROUP_IDS) {
    const s = st[g];
    if (s.state !== "VALID") { issues.push(`${g}: record ${s.state}${s.state === "STALE" ? " (" + s.cmp.reasons.slice(0, 3).join("; ") + (s.cmp.reasons.length > 3 ? "; ..." : "") + ")" : ""}`); continue; }
    if (!s.rec.accepted) issues.push(`${g}: last run not accepted (baseline ${s.rec.verdicts.baseline.verdict}, ${s.rec.executedTests}/${s.rec.expectedTests} tests)`);
    rows.push(...s.rec.tests.map(t => ({ ...t, group: g })));
  }
  if (has("--require-one-run")) {
    const runs = [...new Set(rows.map(r => st[r.group].rec.runId))], head = G.gitState(ROOT);
    if (runs.length !== 1) issues.push("--require-one-run: the records come from " + (runs.length ? runs.length + " different executions" : "no execution"));
    else if (!existsSync(join(ROOT, "tests", ".artifacts", "runs", runs[0]))) issues.push(`--require-one-run: execution ${runs[0]} did not run here`);
    for (const g of G.GROUP_IDS) { const rec = st[g].rec; if (rec && (rec.commit !== head.commit || rec.uncommittedChanges?.length)) issues.push(`--require-one-run: ${g} was recorded at ${String(rec.commit).slice(0, 7)}${rec.uncommittedChanges?.length ? " with local changes" : ""}, not at the checked-out commit ${head.commit.slice(0, 7)}`); }
    if (head.uncommitted.length) issues.push("--require-one-run: the working tree has local changes");
  }
  if (!issues.length) {   // completeness: the five records together are exactly the inventory
    const key = t => t.runner + "\0" + t.title, inv = new Map(inventory.map(t => [key(t), t])), got = new Map();
    for (const r of rows) { if (got.has(key(r))) issues.push(`${r.id} recorded twice (${got.get(key(r)).group}, ${r.group})`); got.set(key(r), r); }
    const missing = [...inv.keys()].filter(k => !got.has(k)), extra = [...got.keys()].filter(k => !inv.has(k));
    if (missing.length) issues.push(`${missing.length} test(s) of the inventory are in no record: ${missing.slice(0, 8).map(k => inv.get(k).id || k).join(", ")}`);
    if (extra.length) issues.push(`${extra.length} recorded test(s) are not in the inventory: ${extra.slice(0, 8).map(k => got.get(k).id).join(", ")}`);
  }
  const v = Object.fromEntries(["baseline", "strict"].map(m => { const c = issues.length ? 1 : G.scoreRows(m, rows); return [m, { exitCode: c, verdict: issues.length ? "NOT AVAILABLE" : G.verdictText(c) }]; }));
  const commits = [...new Set(G.GROUP_IDS.map(g => st[g].rec?.commit).filter(Boolean))];
  const out = { schema: "mc-group-release/1", at: new Date().toISOString(), head: G.gitState(ROOT), issues, inventory: inventory.length, recorded: rows.length, counts: G.counts(rows), verdicts: v,
    groups: Object.fromEntries(G.GROUP_IDS.map(g => [g, { state: st[g].state, runId: st[g].rec?.runId || null, commit: st[g].rec?.commit || null, accepted: !!st[g].rec?.accepted, durationMs: st[g].rec?.durationMs ?? null }])), recordCommits: commits };
  mkdirSync(GDIR, { recursive: true }); writeFileSync(join(GDIR, "release.json"), JSON.stringify(out, null, 1));
  return out;
}
function show(st, rel) {
  console.log("\nGroup  State    Accepted  Baseline  Strict    Tests      Test time  Run / commit");
  for (const g of G.GROUP_IDS) {
    const { rec, state: s, cmp } = st[g], pad = (x, n) => String(x).padEnd(n);
    console.log(`${pad(g, 6)} ${pad(s, 8)} ${pad(rec ? (rec.accepted ? "yes" : "NO") : "-", 9)} ${pad(rec?.verdicts.baseline.verdict.split(" ")[0] || "-", 9)} ${pad(rec?.verdicts.strict.verdict.split(" ")[0] || "-", 9)} ${pad(rec ? rec.executedTests + "/" + rec.expectedTests : "-", 10)} ${pad(rec ? Math.round(rec.durationMs / 1000) + " s" : "-", 10)} ${rec ? rec.runId + " " + rec.commit.slice(0, 7) : ""}`);
    if (s === "STALE") console.log("       " + cmp.reasons.slice(0, 4).join("; ") + (cmp.reasons.length > 4 ? `; ... (${cmp.reasons.length} inputs)` : ""));
  }
  if (rel) {
    console.log(`\nRelease verdict (from the records, nothing re-run): baseline ${rel.verdicts.baseline.verdict}, strict ${rel.verdicts.strict.verdict}; ${rel.recorded}/${rel.inventory} tests recorded ${JSON.stringify(rel.counts)}`);
    for (const i of rel.issues) console.log("  - " + i);
  }
}

let st = state(), code = 0;
if (has("--status") || has("--release")) { const rel = await release(st); show(st, rel); process.exit(has("--release") ? rel.verdicts.baseline.exitCode : 0); }
if (has("--ids")) {
  const ids = opt("--ids").split(",").map(x => x.trim()).filter(x => /^TC-[A-Z]+-\d{3}[a-z]?$/.test(x));
  if (!ids.length) { console.error("--ids needs TC-XXX-000 identifiers"); process.exit(2); }
  code = gate(null, ["--diagnostic", "--filter", "^(" + ids.join("|") + ")(\\s|$)"]);
  console.log("\n(diagnostic run: group records unchanged)"); process.exit(code);
}
let run;
if (has("--all")) run = [...G.GROUP_IDS];
else if (opt("--groups")) run = opt("--groups").split(",").map(x => x.trim().toUpperCase());
else if (has("--affected")) run = G.GROUP_IDS.filter(g => st[g].state !== "VALID");
else if (has("--failed")) run = G.GROUP_IDS.filter(g => st[g].rec && !st[g].rec.accepted);
else { console.error("usage: run-groups.mjs --status | --affected | --groups G1,.. | --all | --failed | --ids TC-..,.. | --release  [--workers N]"); process.exit(2); }
for (const g of run) if (!G.GROUP_IDS.includes(g)) { console.error("unknown group " + g); process.exit(2); }
if (!run.length) console.log("Nothing to run: every group record is valid for the current files" + (has("--failed") ? " and accepted" : "") + ".");
else { console.log(`Running ${run.join(", ")}` + (has("--affected") ? " (" + run.map(g => g + ": " + (st[g].state === "MISSING" ? "no record" : st[g].cmp.reasons[0])).join("; ") + ")" : "")); code = gate(run); }
st = state(); const rel = await release(st); show(st, rel);
process.exit(code);
