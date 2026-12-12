// MC-TEST-PERF-01: the test-group map (tests/groups.json), the fingerprints that decide when a stored group result is still valid,
// and the scoring of stored results. The same helper code is used by tests/run-gate.mjs and tests/run-groups.mjs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import * as G from "../helpers/groups.mjs";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const real = () => JSON.parse(readFileSync(join(ROOT, "tests", "groups.json"), "utf8"));
/** A disposable repository-like folder (no git: the file list is passed explicitly). */
function fixture(files) {
  const dir = mkdtempSync(join(tmpdir(), "mc-groups-"));
  for (const [f, body] of Object.entries(files)) { mkdirSync(dirname(join(dir, f)), { recursive: true }); writeFileSync(join(dir, f), body); }
  return { dir, list: Object.keys(files).sort(), write: (f, b) => writeFileSync(join(dir, f), b), done: () => rmSync(dir, { recursive: true, force: true }) };
}
const MAP = { schema: "mc-test-groups/1", groups: {
  G1: { name: "a", tests: ["unit/a.test.mjs"], sources: ["docs/app/js/a.js"] }, G2: { name: "b", tests: ["unit/b.test.mjs"], sources: ["docs/app/js/b.js", "docs/app/js/dep.js", "docs/app/js/uses-dep.js"] },
  G3: { name: "c", tests: ["unit/c.test.mjs"], sources: [] }, G4: { name: "d", tests: ["unit/d.test.mjs"], sources: [] }, G5: { name: "e", tests: ["unit/e.test.mjs"], sources: [] } },
  shared: { sources: ["docs/app/js/core.js"], testDependencies: ["tests/helpers/**"] }, ignored: { paths: ["README.md"] } };
const FILES = { "docs/app/js/a.js": "export const a = 1;", "docs/app/js/b.js": "export const b = 2;", "docs/app/js/core.js": "export const c = 0;", "docs/app/js/dep.js": "export const d = 4;",
  "docs/app/js/uses-dep.js": 'import { d } from "./dep.js"; export const u = d;', "tests/helpers/h.mjs": "export const h = 1;", "README.md": "readme",
  "tests/unit/a.test.mjs": 'import "../../docs/app/js/uses-dep.js"; import "../helpers/h.mjs";', "tests/unit/b.test.mjs": "", "tests/unit/c.test.mjs": "", "tests/unit/d.test.mjs": "", "tests/unit/e.test.mjs": "",
  "tools/x.mjs": "unclaimed tool" };

test("TC-GATE-008 MC-TEST-PERF-01 tests/groups.json is complete and consistent: five groups, every test file of the gate in exactly one group, every path exists, no ignored file is used, every start-up module is shared or owned by a group with browser tests", () => {
  assert.deepEqual(G.validateGroups(real(), ROOT), []);
  const doc = real(), all = Object.values(doc.groups).flatMap(g => g.tests);
  assert.deepEqual([...all].sort(), G.testFiles(ROOT), "the map lists exactly the test files the gate runs");
  assert.equal(new Set(all).size, all.length);
});

test("TC-GATE-009 MC-TEST-PERF-01 the group map rules catch a test file in two groups, a test file in no group, a listed file that does not exist, a missing group, and a start-up module nobody owns", () => {
  const two = real(); two.groups.G2.tests.push(two.groups.G1.tests[0]);
  assert.ok(G.validateGroups(two, ROOT).some(p => p.includes("is in G1 and G2")));
  const none = real(); const lost = none.groups.G3.tests.pop();
  assert.ok(G.validateGroups(none, ROOT).some(p => p === `${lost} belongs to no group`));
  const ghost = real(); ghost.groups.G4.tests.push("unit/no-such.test.mjs");
  assert.ok(G.validateGroups(ghost, ROOT).some(p => p.includes("unit/no-such.test.mjs does not exist")));
  const four = real(); delete four.groups.G5;
  assert.ok(G.validateGroups(four, ROOT).some(p => p.startsWith("groups must be exactly")));
  const orphan = real(); orphan.groups.G2.sources = orphan.groups.G2.sources.filter(s => s !== "docs/app/js/privacy.js");
  assert.ok(G.startupModules(ROOT).includes("docs/app/js/privacy.js"), "privacy.js is loaded at start-up");
  assert.ok(G.validateGroups(orphan, ROOT).some(p => p.includes("start-up module docs/app/js/privacy.js")));
});

test("TC-GATE-010 MC-TEST-PERF-01 glob rules: '**' any depth, '*' one directory level, dots literal", () => {
  assert.ok(G.globToRe("docs/app/js/engine/**").test("docs/app/js/engine/a/b.js"));
  assert.ok(G.globToRe("tests/**").test("tests/x.mjs"));
  assert.ok(!G.globToRe("docs/*.html").test("docs/app/index.html"));
  assert.ok(G.globToRe("docs/*.html").test("docs/terms.html"));
  assert.ok(!G.globToRe("docs/app/sw.js").test("docs/app/swxjs"));
});

test("TC-GATE-011 MC-TEST-PERF-01 fingerprints: a change in a group's own source invalidates that group only; a shared file, an unclaimed file, a shared test helper or a module reached through the test's imports invalidates the groups that depend on it; the record names the changed file", () => {
  const fx = fixture(FILES);
  try {
    const env = { node: "v0" }, fp = () => Object.fromEntries(G.GROUP_IDS.map(g => [g, G.fingerprint(MAP, fx.dir, g, { files: fx.list, env })]));
    const rec = cur => ({ schema: G.RECORD_SCHEMA, fingerprints: { ...cur, files: cur.files }, environment: cur.env });
    const base = fp(), records = Object.fromEntries(G.GROUP_IDS.map(g => [g, rec(base[g])]));
    const stale = () => { const now = fp(); return G.GROUP_IDS.filter(g => !G.compareRecord(records[g], now[g]).valid); };
    assert.deepEqual(stale(), [], "nothing changed: every record valid");
    fx.write("docs/app/js/b.js", "export const b = 3;"); assert.deepEqual(stale(), ["G2"], "own source of G2");
    fx.write("docs/app/js/b.js", "export const b = 2;"); assert.deepEqual(stale(), []);
    fx.write("docs/app/js/dep.js", "export const d = 5;"); assert.deepEqual(stale(), ["G1", "G2"], "owned by G2, and reached through the imports of a G1 test (uses-dep.js -> dep.js) without being declared for G1");
    assert.ok(G.compareRecord(records.G1, fp().G1).reasons.includes("changed: docs/app/js/dep.js"));
    fx.write("docs/app/js/dep.js", "export const d = 4;");
    fx.write("docs/app/js/core.js", "export const c = 1;"); assert.deepEqual(stale(), G.GROUP_IDS, "shared source: all groups");
    fx.write("docs/app/js/core.js", "export const c = 0;");
    fx.write("tools/x.mjs", "changed"); assert.deepEqual(stale(), G.GROUP_IDS, "a file no group claims: impact unclear, all groups");
    fx.write("tools/x.mjs", "unclaimed tool");
    fx.write("tests/helpers/h.mjs", "export const h = 2;"); assert.deepEqual(stale(), G.GROUP_IDS, "shared test helper: all groups");
    fx.write("tests/helpers/h.mjs", "export const h = 1;");
    fx.write("tests/unit/c.test.mjs", "// changed"); assert.deepEqual(stale(), ["G3"], "the group's own test file");
    fx.write("tests/unit/c.test.mjs", "");
    fx.write("README.md", "other text"); assert.deepEqual(stale(), [], "an ignored file changes nothing");
    fx.write("docs/app/js/a.js", "export const a = 1;\r\n"); fx.write("docs/app/js/a.js", "export const a = 1;"); assert.deepEqual(stale(), []);
  } finally { fx.done(); }
});

test("TC-GATE-012 MC-TEST-PERF-01 a record is stale when the environment changes, when an input is added or removed, or when it has no or an unknown schema", () => {
  const fx = fixture(FILES);
  try {
    const cur = G.fingerprint(MAP, fx.dir, "G1", { files: fx.list, env: { node: "v1" } }), rec = { schema: G.RECORD_SCHEMA, fingerprints: cur, environment: cur.env };
    assert.equal(G.compareRecord(rec, cur).valid, true);
    assert.match(G.compareRecord(rec, G.fingerprint(MAP, fx.dir, "G1", { files: fx.list, env: { node: "v2" } })).reasons.join(), /environment changed/);
    fx.write("docs/app/js/new.js", "x"); assert.ok(G.compareRecord(rec, G.fingerprint(MAP, fx.dir, "G1", { files: [...fx.list, "docs/app/js/new.js"].sort(), env: cur.env })).reasons.includes("new input: docs/app/js/new.js"));
    assert.ok(G.compareRecord(rec, G.fingerprint(MAP, fx.dir, "G1", { files: fx.list.filter(f => f !== "tools/x.mjs"), env: cur.env })).reasons.includes("removed input: tools/x.mjs"));
    assert.deepEqual(G.compareRecord(null, cur), { valid: false, reasons: ["no record"] });
    assert.equal(G.compareRecord({ ...rec, schema: "x" }, cur).valid, false);
  } finally { fx.done(); }
});

test("TC-GATE-013 MC-TEST-PERF-01 sw.js: a new cache version and BUILD hash that match the files do not invalidate groups by themselves; a BUILD hash that does not match the files (sw-stamp not run) does", () => {
  const sw = (n, build) => `const CACHE = "moneycompass-v${n}";\nconst BUILD = "${build}";\nconst FILES = ["./", "a.txt"];\nself.x = 1;\n`;
  const fx = fixture({ "docs/app/a.txt": "one", "docs/app/sw.js": "" });
  try {
    const good = () => { const h = createHashFor(fx.dir); return h; };
    fx.write("docs/app/sw.js", sw(1, good())); const h1 = G.fileHash(fx.dir, "docs/app/sw.js");
    fx.write("docs/app/a.txt", "two"); fx.write("docs/app/sw.js", sw(2, good())); const h2 = G.fileHash(fx.dir, "docs/app/sw.js");
    assert.equal(h1, h2, "only the stamp lines changed, and they are correct");
    fx.write("docs/app/a.txt", "three"); const h3 = G.fileHash(fx.dir, "docs/app/sw.js");
    assert.notEqual(h3, h2, "the stamp no longer matches the files: sw.js counts as changed");
  } finally { fx.done(); }
});

function createHashFor(dir) { const body = Buffer.from(readFileSync(join(dir, "docs/app/a.txt"), "utf8").replace(/\r\n/g, "\n")), h = createHash("sha256"); h.update("a.txt\0" + body.length + "\0"); h.update(body); return "sha256:" + h.digest("hex"); }

test("TC-GATE-014 MC-TEST-PERF-01 scoring of stored rows follows the gate: baseline passes known failures and approved blockers, strict fails on them; any unexpected result fails both; infrastructure errors and runner problems are exit 2; completeness or registry problems fail", () => {
  const r = (...cls) => cls.map(c => ({ class: c }));
  assert.equal(G.scoreRows("baseline", r("PASS", "KNOWN_FAILURE", "BLOCKED")), 0);
  assert.equal(G.scoreRows("strict", r("PASS", "KNOWN_FAILURE")), 1);
  assert.equal(G.scoreRows("strict", r("PASS", "BLOCKED")), 1);
  assert.equal(G.scoreRows("strict", r("PASS")), 0);
  for (const c of ["UNEXPECTED_FAILURE", "UNEXPECTED_PASS", "UNEXPECTED_SKIP", "UNIDENTIFIED"]) for (const m of ["baseline", "strict"]) assert.equal(G.scoreRows(m, r("PASS", c)), 1, m + " " + c);
  assert.equal(G.scoreRows("baseline", r("PASS", "INFRASTRUCTURE_ERROR")), 2);
  assert.equal(G.scoreRows("baseline", r("PASS"), { runnerIssues: 1 }), 2);
  assert.equal(G.scoreRows("baseline", r("PASS"), { completeness: 1 }), 1);
  assert.equal(G.scoreRows("baseline", r("PASS"), { registry: 1 }), 1);
});

test("TC-GATE-015 MC-TEST-PERF-01 the gate's scoring code and the group scoring use the same rules: run-gate.mjs scores baseline and strict from one execution and writes the group records through these helpers", () => {
  const gate = readFileSync(join(ROOT, "tests", "run-gate.mjs"), "utf8");
  assert.match(gate, /for \(mode of modes\)/, "one execution, scored once per mode");
  assert.match(gate, /else if \(mode === "baseline" && \(summary\.unexpectedFailures \|\| summary\.unexpectedPasses \|\| summary\.unexpectedSkips\)\) code = 1;/);
  assert.match(gate, /else if \(mode === "strict" && \(summary\.knownFailures \|\| summary\.unexpectedFailures \|\| summary\.unexpectedPasses \|\| summary\.blocked \|\| summary\.unexpectedSkips\)\) code = 1;/);
  assert.match(gate, /G\.scoreRows\(m, own, issues\)/);
  assert.match(gate, /accepted: v\.baseline\.exitCode === 0 && own\.length === want && want > 0/, "a group is accepted only when every expected test of it ran");
});
