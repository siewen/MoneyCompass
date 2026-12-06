// MC-TEST-PERF-01: test groups G1..G5 (tests/groups.json), their fingerprints and the per-group result records.
// A group's recorded result stays valid only while every input it depends on is byte-for-byte unchanged:
//   sources       the group's declared app/tool files + the shared files + every tracked file no group claims (unclear impact = every group)
//                 + the files the group's tests load (import graph of the Node tests, /app/... modules named in the browser specs)
//   tests         the group's own test files
//   deps          shared test infrastructure (helpers, fixtures, configs, registry, group map) + what the group's tests import from tests/
//   environment   Node, OS, Playwright and Chromium versions
// Any difference makes the record STALE and the group is run again. Nothing is ever carried over from a run with a different input.
import { readFileSync, existsSync, statSync, readdirSync } from "node:fs";
import { join, dirname, relative, posix } from "node:path";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { release, platform, arch } from "node:os";
import vm from "node:vm";

export const GROUP_IDS = ["G1", "G2", "G3", "G4", "G5"];
export const RECORD_SCHEMA = "mc-group-record/1";
const NODE_DIRS = ["unit", "regression", "integration"];

const sha = b => createHash("sha256").update(b).digest("hex");
const slash = p => p.replace(/\\/g, "/");
/** '**' = any depth, '*' = within one directory. */
export function globToRe(g) {
  let re = "";
  for (let i = 0; i < g.length; i++) {
    const c = g[i];
    if (c === "*" && g[i + 1] === "*") { re += g[i + 2] === "/" ? "(?:.*/)?" : ".*"; i += g[i + 2] === "/" ? 2 : 1; }
    else if (c === "*") re += "[^/]*";
    else re += /[.+?^${}()|[\]\\]/.test(c) ? "\\" + c : c;
  }
  return new RegExp("^" + re + "$");
}
const matcher = globs => { const res = (globs || []).map(globToRe); return f => res.some(r => r.test(f)); };

export function loadGroups(root) { return JSON.parse(readFileSync(join(root, "tests", "groups.json"), "utf8")); }

/** Every tracked or new (not git-ignored) file of the repository, repository-relative with '/'. */
export function repoFiles(root) {
  const r = spawnSync("git", ["ls-files", "-co", "--exclude-standard", "-z"], { cwd: root, encoding: "utf8", maxBuffer: 64 << 20 });
  if (r.status !== 0) throw new Error("git ls-files failed: " + (r.stderr || "").slice(0, 200));
  return r.stdout.split("\0").filter(Boolean).map(slash).filter(f => existsSync(join(root, f))).sort();
}
/** The test files the gate runs, relative to tests/: unit|regression|integration/**.test.mjs and browser/*.spec.mjs. */
export function testFiles(root) {
  const out = [], walk = (d, re) => { if (!existsSync(d)) return; for (const f of readdirSync(d)) { const p = join(d, f); if (f === "node_modules" || f === ".artifacts") continue; statSync(p).isDirectory() ? walk(p, re) : re.test(f) && out.push(slash(relative(join(root, "tests"), p))); } };
  for (const d of NODE_DIRS) walk(join(root, "tests", d), /\.test\.mjs$/);
  walk(join(root, "tests", "browser"), /\.spec\.mjs$/);
  return out.sort();
}
/** Inventory/result 'file' (node: relative to tests/, playwright: relative to tests/browser) -> key used in groups.json. */
export const fileKey = t => t.runner === "playwright" && !String(t.file).startsWith("browser/") ? "browser/" + slash(t.file).split("/").pop() : slash(t.file);
export function groupOfFile(doc) { const m = new Map(); for (const [g, d] of Object.entries(doc.groups)) for (const f of d.tests) m.set(f, g); return m; }

/** Structure and coverage rules. Returns a list of problems (empty = the map is complete and consistent). */
export function validateGroups(doc, root) {
  const p = [];
  if (doc?.schema !== "mc-test-groups/1") p.push("unknown schema " + JSON.stringify(doc?.schema));
  const ids = Object.keys(doc?.groups || {});
  if (ids.join() !== GROUP_IDS.join()) p.push(`groups must be exactly ${GROUP_IDS.join(", ")} (found ${ids.join(", ") || "none"})`);
  const seen = new Map();
  for (const [g, d] of Object.entries(doc?.groups || {})) {
    if (!d.name) p.push(`${g}: no name`);
    if (!Array.isArray(d.tests) || !d.tests.length) p.push(`${g}: no tests`);
    for (const f of d.tests || []) { if (seen.has(f)) p.push(`${f} is in ${seen.get(f)} and ${g}: every test file belongs to exactly one group`); else seen.set(f, g); if (!existsSync(join(root, "tests", f))) p.push(`${g}: ${f} does not exist`); }
  }
  for (const f of testFiles(root)) if (!seen.has(f)) p.push(`${f} belongs to no group`);
  const files = repoFiles(root), ign = matcher(doc?.ignored?.paths);
  for (const [where, globs] of [...Object.entries(doc?.groups || {}).map(([g, d]) => [g, d.sources]), ["shared.sources", doc?.shared?.sources], ["shared.testDependencies", doc?.shared?.testDependencies]])
    for (const gl of globs || []) { const re = globToRe(gl); if (!files.some(f => re.test(f))) p.push(`${where}: '${gl}' matches no file`); if (files.some(f => re.test(f) && ign(f))) p.push(`${where}: '${gl}' names an ignored file`); }
  // start-up rule: a load error in a start-up module breaks every browser test; it must be caught by the group that owns the file
  const owners = ownersOf(doc, files), withBrowser = new Set(Object.entries(doc?.groups || {}).filter(([, d]) => d.tests.some(t => t.startsWith("browser/"))).map(([g]) => g));
  for (const f of startupModules(root)) { const o = owners.get(f) || []; if (!o.includes("shared") && !o.some(g => withBrowser.has(g))) p.push(`start-up module ${f} is neither shared nor owned by a group with browser tests`); }
  return p;
}
/** file -> [group ids | "shared" | "deps" | "ignored"] that claim it. */
export function ownersOf(doc, files) {
  const m = new Map(), add = (f, o) => { if (!m.has(f)) m.set(f, []); m.get(f).push(o); };
  const sets = [...Object.entries(doc.groups).map(([g, d]) => [g, matcher([...d.sources, ...d.tests.map(t => "tests/" + t)])]), ["shared", matcher(doc.shared.sources)], ["deps", matcher(doc.shared.testDependencies)], ["ignored", matcher(doc.ignored?.paths)]];
  for (const f of files) for (const [o, is] of sets) if (is(f)) add(f, o);
  return m;
}
/** Tracked files that no group, shared list or ignore list claims: their impact is unclear, so they count for EVERY group. Test files are always claimed. */
export function unmapped(doc, files) { const o = ownersOf(doc, files); return files.filter(f => !o.has(f) && !/^tests\/(unit|regression|integration|browser)\//.test(f)); }

// ---------------------------------------------------------------- automatic dependencies
const LITS = /(["'`])((?:\.{1,2}\/|\/app\/|docs\/|tools\/)[^"'`\s$]*?)\1/g;
/** Files a source names: relative imports and paths ('../x.js', '../../docs/app/sw.js'), app URLs ('/app/js/core.js'), repo paths ('docs/...'). */
export function referenced(root, rel) {
  let src; try { src = readFileSync(join(root, rel), "utf8"); } catch { return []; }
  const out = new Set();
  for (const m of src.matchAll(LITS)) {
    const s = m[2].split(/[?#]/)[0]; let t;
    if (s.startsWith("/app/")) t = "docs" + s; else if (s.startsWith("docs/") || s.startsWith("tools/")) t = s; else t = posix.normalize(posix.join(posix.dirname(rel), s));
    if (t.endsWith("/")) t += "index.html";
    if (!t.startsWith("..") && existsSync(join(root, t)) && statSync(join(root, t)).isFile()) out.add(t);
  }
  return [...out];
}
/** Transitive closure of referenced(), following JavaScript and HTML files only. */
export function closure(root, start) {
  const seen = new Set(), todo = [...start];
  while (todo.length) { const f = todo.pop(); if (seen.has(f)) continue; seen.add(f); if (/\.(m?js|html)$/.test(f)) todo.push(...referenced(root, f)); }
  return seen;
}
/** Modules the app page loads statically at start-up (index.html -> main.js -> static imports). */
export function startupModules(root) {
  const seen = new Set(), todo = ["docs/app/js/main.js"], STATIC = /^\s*(?:import|export)\s[^;]*?from\s*["'](\.{1,2}\/[^"']+)["']|^\s*import\s*["'](\.{1,2}\/[^"']+)["']/gm;
  while (todo.length) {
    const f = todo.pop(); if (seen.has(f) || !existsSync(join(root, f))) continue; seen.add(f);
    for (const m of readFileSync(join(root, f), "utf8").matchAll(STATIC)) todo.push(posix.normalize(posix.join(posix.dirname(f), m[1] || m[2])));
  }
  return [...seen].sort();
}

// ---------------------------------------------------------------- fingerprints
const BINARY = /\.(png|jpe?g|gif|webp|ico|zip|woff2?)$/i;
/** sw.js changes on EVERY app change (cache version, BUILD hash). Those two lines are left out of its fingerprint ONLY when the BUILD hash is
 *  correct for the files as they are; otherwise the raw file counts (and the stale BUILD is caught by TC-SW-020 in the groups that rerun). */
function swNormal(root, text) {
  try {
    const have = /const BUILD = "([^"]+)";/.exec(text)?.[1], files = Array.from(vm.runInNewContext(/const FILES = (\[[\s\S]*?\]);/.exec(text)[1])), h = createHash("sha256");
    for (const f of files.filter(f => f !== "./")) { const buf = readFileSync(join(root, "docs/app", f)), body = BINARY.test(f) ? buf : Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8"); h.update(f + "\0" + body.length + "\0"); h.update(body); }
    if ("sha256:" + h.digest("hex") !== have) return null;
    return text.replace(/const CACHE = "moneycompass-v\d+";/, "").replace(/const BUILD = "[^"]+";/, "");
  } catch { return null; }
}
export function fileHash(root, rel) {
  const buf = readFileSync(join(root, rel));
  if (BINARY.test(rel)) return sha(buf);
  let text = buf.toString("utf8").replace(/\r\n/g, "\n");
  if (rel === "docs/app/sw.js") text = swNormal(root, text) ?? text;
  return sha(text);
}
export function environment(root) {
  const v = p => { try { return JSON.parse(readFileSync(join(root, p), "utf8")); } catch { return null; } };
  const chromium = v("node_modules/playwright-core/browsers.json")?.browsers?.find(b => b.name === "chromium");
  return { node: process.version, platform: platform(), arch: arch(), osRelease: release(), playwright: v("node_modules/@playwright/test/package.json")?.version || null, chromium: chromium ? `${chromium.browserVersion} (r${chromium.revision})` : null };
}
/** The exact input set of one group. */
export function groupInputs(doc, root, gid, files = repoFiles(root)) {
  const g = doc.groups[gid], inSrc = matcher([...g.sources, ...doc.shared.sources]), inDeps = matcher(doc.shared.testDependencies);
  const tests = g.tests.map(t => "tests/" + t).filter(f => existsSync(join(root, f)));
  const auto = closure(root, tests);
  const sources = new Set([...files.filter(inSrc), ...unmapped(doc, files)]), deps = new Set(files.filter(inDeps));
  for (const f of auto) { if (tests.includes(f)) continue; if (f.startsWith("tests/")) deps.add(f); else sources.add(f); }
  return { sources: [...sources].sort(), tests: tests.sort(), deps: [...deps].sort() };
}
const combine = (files, hashes) => sha(files.map(f => f + "\0" + hashes[f]).join("\n"));
export function fingerprint(doc, root, gid, { files = repoFiles(root), env = environment(root), cache = {} } = {}) {
  const inp = groupInputs(doc, root, gid, files), hashes = {};
  for (const f of [...inp.sources, ...inp.tests, ...inp.deps]) hashes[f] = cache[f] ??= fileHash(root, f);
  const fp = { sources: combine(inp.sources, hashes), tests: combine(inp.tests, hashes), deps: combine(inp.deps, hashes), environment: sha(JSON.stringify(env)) };
  return { ...fp, all: sha(JSON.stringify(fp)), env, files: hashes, counts: { sources: inp.sources.length, tests: inp.tests.length, deps: inp.deps.length } };
}
/** Is a stored record still valid for the current inputs? { valid, reasons[] } with the files that differ. */
export function compareRecord(rec, cur) {
  if (!rec) return { valid: false, reasons: ["no record"] };
  if (rec.schema !== RECORD_SCHEMA) return { valid: false, reasons: ["unknown record schema"] };
  const reasons = [], a = rec.fingerprints?.files || {}, b = cur.files;
  for (const f of Object.keys(b)) if (!(f in a)) reasons.push("new input: " + f); else if (a[f] !== b[f]) reasons.push("changed: " + f);
  for (const f of Object.keys(a)) if (!(f in b)) reasons.push("removed input: " + f);
  if (JSON.stringify(rec.environment) !== JSON.stringify(cur.env)) reasons.push("environment changed: " + JSON.stringify(rec.environment) + " -> " + JSON.stringify(cur.env));
  for (const k of ["sources", "tests", "deps", "environment"]) if (rec.fingerprints?.[k] !== cur[k] && !reasons.length) reasons.push(k + " fingerprint differs");
  return { valid: !reasons.length, reasons };
}

// ---------------------------------------------------------------- scoring of stored rows (release verdict, per-group verdicts)
/** The gate's verdict rules applied to classified rows: 0 pass, 1 fail, 2 runner/infrastructure. Mirrors run-gate.mjs (checked by gate-groups.test). */
export function scoreRows(mode, rows, { runnerIssues = 0, completeness = 0, registry = 0 } = {}) {
  const n = c => rows.filter(r => r.class === c).length;
  if (runnerIssues || n("INFRASTRUCTURE_ERROR")) return 2;
  if (completeness || registry || n("UNIDENTIFIED")) return 1;
  if (n("UNEXPECTED_FAILURE") || n("UNEXPECTED_PASS") || n("UNEXPECTED_SKIP")) return 1;
  if (mode === "strict" && (n("KNOWN_FAILURE") || n("BLOCKED"))) return 1;
  return 0;
}
export const verdictText = c => c === 0 ? "PASSED" : c === 2 ? "INFRASTRUCTURE OR RUNNER FAILURE" : "FAILED";
export function counts(rows) { const c = {}; for (const r of rows) c[r.class] = (c[r.class] || 0) + 1; return c; }
export function gitState(root) {
  const g = a => spawnSync("git", a, { cwd: root, encoding: "utf8" }).stdout?.trim() || "";
  return { commit: g(["rev-parse", "HEAD"]), branch: g(["rev-parse", "--abbrev-ref", "HEAD"]), uncommitted: g(["status", "--porcelain"]).split("\n").filter(Boolean) };
}
