// MC-UX-01 mutation check (§62): each mutant re-introduces one defect class of an interface layer (existing installs moved out of Classic, a page lost
// or a Pro page offered, figures that differ from Classic, silent loss of unsaved entries, a broken search, an unknown amount shown as a number,
// a control duplicated or lost in Settings, an untrue security claim, a mode stored without the user's choice) in the production code, runs the test
// that guards it, and expects that test to FAIL. Before each mutant the same test runs on the unchanged code (control) and must pass. The original
// file is restored byte for byte afterwards (also on an exception). Same procedure as tech-rev2-mutation-check.mjs.
// Usage: node tests/scripts/ux-01-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { UX: "tests/regression/ux-modes.test.mjs", BRW: "tests/browser/ux-modes.spec.mjs" };
// [id, class, file, [[original text (exactly once), mutated text], ...], guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["UMUT-01", "existing installs moved", "docs/app/js/ux/modes.js", [['return MODES.includes(v) ? v : "classic"; };', 'return MODES.includes(v) ? v : "simple"; };']],
    "TC-UX-001", T.UX, "without a stored choice the app opens in Simple instead of Classic (existing installations would be moved)"],
  ["UMUT-02", "existing installs moved", "docs/app/js/ux/modes.js", [['return MODES.includes(v) ? v : "classic"; };', 'return MODES.includes(v) ? v : "simple"; };']],
    "TC-BRW-200", T.BRW, "the same defect seen in the browser: an existing installation opens in a new mode"],
  ["UMUT-03", "Pro page offered", "docs/app/js/ux/modes.js", [["  const pick = list => list.map(g => ({ ...g, routes: g.routes.filter(r => have.has(r)) })).filter(g => g.routes.length);", "  const pick = list => list.map(g => ({ ...g })).filter(g => g.routes.length);"]],
    "TC-UX-002", T.UX, "the grouped menus offer every page, also Pro module pages that are off"],
  ["UMUT-04", "page lost", "docs/app/js/ux/modes.js", [['  return mode === "workspace" || mode === "simple" ? [...available, "transactions"] : [...available];', '  return mode === "workspace" || mode === "simple" ? [...available.filter(r => r !== "networth"), "transactions"] : [...available];']],
    "TC-UX-002", T.UX, "Net Worth is no longer reachable in Workspace and Simple"],
  ["UMUT-05", "figures differ from Classic", "docs/app/js/ux/views.js", [["  Calc.maxMonths = per.n;\n  try {", "  Calc.maxMonths = 1;\n  try {"]],
    "TC-BRW-203", T.BRW, "the new modes average spending over one month instead of the Overview period"],
  ["UMUT-06", "figures differ from Classic", "docs/app/js/ux/views.js", [["const spending = avg.essential + avg.nonEssential, left", "const spending = avg.essential, left"]],
    "TC-BRW-203", T.BRW, "the new modes leave non-essential spending out of the totals"],
  ["UMUT-07", "unsaved entries lost", "docs/app/js/ux/picker.js", [["  if (pendingEdits() && !(await confirmBox(", "  if (false && !(await confirmBox("]],
    "TC-BRW-204", T.BRW, "switching the interface redraws the page without asking, typed entries are lost"],
  ["UMUT-08", "broken search", "docs/app/js/ux/views.js", [["    && (!q || txMatches(r, q)));", "    && true);"]],   // MC-RELEASE-01 (FR-05): the comparison is shared with the top-bar search now; same mutant
    "TC-BRW-205", T.BRW, "the transaction search ignores what was typed"],
  ["UMUT-09", "unknown amount shown as a number", "docs/app/js/ux/views.js", [["const money = v => Number.isFinite(v) ? pln(v) : NA;", "const money = v => pln(Number.isFinite(v) ? v : 0);"]],
    "TC-BRW-207", T.BRW, "an unknown total (L-12) is shown as 0,00 zł in the new modes"],
  ["UMUT-10", "unknown amount shown as a number", "docs/app/js/pages-main.js", [["if (!(b2 > 0) || !Number.isFinite(a)) return", "if (!(b2 > 0)) return"]],
    "TC-BRW-207", T.BRW, "the Classic expense category change shows 'NaN %' again for an unknown amount"],
  ["UMUT-11", "control duplicated in Settings", "docs/app/js/ux/settings.js", [["if (card) { dst.append(card); used.add(card); }", "if (card) { dst.append(card.cloneNode(true)); used.add(card); }"]],
    "TC-BRW-212", T.BRW, "the category view copies the cards: every control exists twice, the visible copy has no handler"],
  ["UMUT-12", "untrue security claim", "docs/app/js/main.js", [['esc(T("Your entries are stored on this device"))', 'esc(T("Your data is private and always secure"))']],
    "TC-BRW-208", T.BRW, "the side card claims the data is always secure again"],
  ["UMUT-13", "mode stored without the user's choice", "docs/app/js/ux/picker.js", [["  const finish = r => { if (finished) return; finished = true; done(r); };", "  const finish = r => { if (finished) return; finished = true; storeMode(sel); done(r); };"]],
    "TC-BRW-201", T.BRW, "'Skip for now' on a new installation stores the suggested mode anyway"],
  ["UMUT-14", "layer stores profile data", "docs/app/js/ux/views.js", [["export function figures() {\n  const dAll = D(),", "export function figures() {\n  save();\n  const dAll = D(),"]],
    "TC-UX-004", T.UX, "the presentation layer writes the profile when it draws"],
];
const PW = P("node_modules/@playwright/test/cli.js");
const run = (file, id) => {
  if (file.endsWith(".spec.mjs")) {
    const r = spawnSync(process.execPath, [PW, "test", file, "-g", id + "\\b", "--reporter=line", "--retries=0"], { cwd: REPO, encoding: "utf8", timeout: 900000 });
    const out = (r.stdout || "") + (r.stderr || ""), pass = /(\d+) passed/.exec(out), fail = /(\d+) failed/.exec(out);
    return { code: r.status, pass: pass ? +pass[1] : 0, fail: fail ? +fail[1] : 0 };
  }
  const r = spawnSync(process.execPath, ["--test", "--test-name-pattern=" + id.replace(/[-]/g, "\\-") + "\\b", P(file)], { cwd: REPO, encoding: "utf8", timeout: 300000 });
  const m = /(?:#|ℹ) pass (\d+)[\s\S]*?(?:#|ℹ) fail (\d+)/.exec(r.stdout || "");
  return { code: r.status, pass: m ? +m[1] : -1, fail: m ? +m[2] : -1 };
};
const results = []; let ok = true;
for (const [id, cls, file, pairs, test, tfile, what] of MUTANTS) {
  if (process.env.UMUT_ONLY && !process.env.UMUT_ONLY.split(",").includes(id)) continue;
  const path = P(file), orig = readFileSync(path);
  const text = orig.toString("utf8"), crlf = text.includes("\r\n"), fix = s => crlf ? s.replace(/\n/g, "\r\n") : s;
  const bad = pairs.map(([from]) => text.split(fix(from)).length - 1).find(n => n !== 1);
  if (bad !== undefined) { results.push({ id, cls, file, test, what, error: `original text found ${bad} times` }); ok = false; console.log(id, "ERROR original text found", bad, "times"); continue; }
  const control = run(tfile, test);
  let mutated;
  try { let m = text; for (const [from, to] of pairs) m = m.replace(fix(from), () => fix(to)); writeFileSync(path, m); mutated = run(tfile, test); }
  finally { writeFileSync(path, orig); }
  if (!readFileSync(path).equals(orig)) throw new Error("restore failed for " + file);
  const killed = mutated.fail > 0 || (mutated.code !== 0 && mutated.pass === 0), controlOk = control.code === 0 && control.pass > 0 && control.fail === 0;
  if (!killed || !controlOk) ok = false;
  results.push({ id, cls, file, test, what, control, mutated, verdict: !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED" });
  console.log(id, test, !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED", "-", cls, "-", what);
}
const out = process.argv[2]; if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ok, results }, null, 1) + "\n");
console.log(ok ? "ALL MUTANTS KILLED" : "MUTATION CHECK FAILED"); process.exit(ok ? 0 : 1);
