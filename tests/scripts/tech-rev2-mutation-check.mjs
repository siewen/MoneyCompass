// MC-TECH-01 Rev2 mutation check (§19): each mutant re-introduces one defect class named by the Rev2 brief (silent zero, misleading totals, loss of the
// original, wrong clearing, Pro-restricted password, silent downgrade, not-validated tax result presented or compared) in the production code, runs the
// test that guards it, and expects that test to FAIL. Before each mutant the same test runs on the unchanged code (control) and must pass. The original
// file is restored byte for byte afterwards (also on an exception). Same procedure as tech-01-mutation-check.mjs (whose TMUT-01…20 stay in force).
// Usage: node tests/scripts/tech-rev2-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { NUM: "tests/regression/tech-rev2-numbers.test.mjs", ENT: "tests/regression/tech-rev2-entitlement.test.mjs", TAX: "tests/regression/tech-tax-limits.test.mjs",
  BRW: "tests/browser/tech-rev2.spec.mjs" };
// MC-RELEASE-01 (FR-14): setting the password moved into protectFiles() (two spaces less, returns true or false); same mutant
const PRO_GATE = `  if (!(await requirePro(T("Password for profile files")))) return false;\n`;
const R02 = `  // MC-TECH-01 Rev2 (R02, owner decision): password protection of profile files and backups is essential data protection, free for everyone\n`;
// [id, class, file, [[original text (exactly once), mutated text], ...], guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["RMUT-01", "silent zero", "docs/app/js/core.js", [["if (n === null) { bad = bad || {}; bad[k] = e[k]; e[k] = NaN; } else e[k] = n;", "if (n === null) { bad = bad || {}; bad[k] = e[k]; e[k] = 0; } else e[k] = n;"]],
    "TC-STO-108", T.NUM, "an unreadable amount is read as 0 (the original is still recorded): the remaining money and the savings rate look complete"],
  ["RMUT-02", "silent zero", "docs/app/js/core.js", [["  e[k] = NaN; return true;\n}", "  e[k] = 0; return true;\n}"]],
    "TC-STO-118", T.NUM, "after a reload a still-unknown amount becomes 0"],
  ["RMUT-03", "misleading totals", "docs/app/js/pages-main.js", [["assess({ incomplete: !amountsKnown(dAll),", "assess({ incomplete: false,"]],
    "TC-BRW-150", T.BRW, "the Overview assesses the finances and scores them from incomplete totals"],
  ["RMUT-04", "misleading totals", "docs/app/js/core.js", [["    const paid = Number.isNaN(salary) ? NaN : salary > 0 ? salary : planned;", "    const paid = salary > 0 ? salary : planned;"]],
    "TC-STO-109", T.NUM, "an unknown received salary is replaced by the planned salary (a complete-looking income)"],
  ["RMUT-05", "loss of the original", "docs/app/js/core.js", [["  for (const [f, o] of Object.entries(value)) if (!(isMoney(f) && finite(this[f]))) keep[f] = o;", "  for (const [f, o] of Object.entries(value)) if (!isMoney(f)) keep[f] = o;"]],
    "TC-STO-111", T.NUM, "the stored original of an unknown amount is dropped when the profile is written"],
  ["RMUT-06", "loss of the original", "docs/app/js/core.js", [["  for (const c of changes) if (c.entry[c.field] === c.value) c.entry[c.field] = NaN;", ""]],
    "TC-STO-114", T.NUM, "a correction whose save failed stays in the window as if it were stored (what is shown no longer matches the stored original)"],
  ["RMUT-07", "wrong clearing", "docs/app/js/core.js", [["  for (const c of changes) c.entry[c.field] = c.value;\n  if (await save()) return true;", "  for (const c of changes) c.entry[c.field] = c.value;\n  save(); return true;"]],
    "TC-STO-114", T.NUM, "a correction is reported as saved (and the record cleared) before the save committed"],
  ["RMUT-08", "wrong clearing", "docs/app/js/core.js", [["  if (n !== null && n !== 0) { e[k] = n; delete bad[k]; return false; }", "  if (n !== null) { e[k] = n; delete bad[k]; return false; }"]],
    "TC-STO-111", T.NUM, "a Rev1 profile (0 next to the record) is taken as a genuine 0 and its record is cleared without a correction"],
  ["RMUT-09", "silent zero", "docs/app/js/pages-main.js", [["s.MonthlyEssentials = kept(v.monthly, s.MonthlyEssentials, t => num(t) || 0);", "s.MonthlyEssentials = num(v.monthly) || 0;"]],
    "TC-BRW-152", T.BRW, "changing another field of the emergency form saves the unknown essential costs ('?') as 0"],
  ["RMUT-10", "Pro-restricted password", "docs/app/js/dialogs.js", [[R02, R02 + PRO_GATE]],
    "TC-BRW-160", T.BRW, "setting the file password requires Pro again (a Free user cannot protect backups)"],
  ["RMUT-11", "Pro-restricted password", "docs/app/js/dialogs.js", [[R02, R02 + PRO_GATE]],
    "TC-ENT-001", T.ENT, "setting the file password requires Pro again (entitlement check)"],
  ["RMUT-12", "silent downgrade", "docs/app/js/crypt.js", [["  if (protectedNow) {", "  if (false) {"]],
    "TC-ENT-002", T.ENT, "a Free user with a file password gets unprotected backups"],
  ["RMUT-13", "silent downgrade", "docs/app/js/crypt.js", [["export const fileProtected = (id = State.id) => protMeta(id).state !== \"none\" || legacyMeta(id).state !== \"none\";", "export const fileProtected = (id = State.id) => protMeta(id).state === \"ok\" || legacyMeta(id).state === \"ok\";"]],
    "TC-ENT-004", T.ENT, "damaged protection metadata is taken as 'no password' (fail open): backups are written unprotected"],
  ["RMUT-14", "not-validated tax result compared", "docs/app/js/taxes.js", [["  const lim = taxLimits(o).length > 0;", "  const lim = false;"]],
    "TC-TAX-108", T.TAX, "amounts from an estimate with automatically worked-out sick leave are offered as gains"],
  ["RMUT-15", "not-validated tax result compared", "docs/app/js/taxes.js", [["    if (o.zus === \"plus\") {", "    if (false) {"]],
    "TC-TAX-109", T.TAX, "tax forms are ranked on a Small ZUS Plus estimate whose eligibility is not checked"],
  ["RMUT-16", "not-validated tax result compared", "docs/app/js/engine/tax-advisor.js", [["    annualImpact: lim.length ? 0 : b.over * 0.2,", "    annualImpact: b.over * 0.2,"]],
    "TC-TAX-107", T.TAX, "the Tax Advisor ranks a not-validated mandate-contract result by its yearly impact"],
  ["RMUT-17", "not-validated tax result presented", "docs/app/js/taxes.js", [["  if (o.contract === \"zlecenie\") out.push(", "  if (false) out.push("]],
    "TC-TAX-106", T.TAX, "a mandate-contract result is shown without the 'not a validated result' note"],
];
const PW = P("node_modules/@playwright/test/cli.js");
const run = (file, id) => {
  if (file.endsWith(".spec.mjs")) {
    const r = spawnSync(process.execPath, [PW, "test", file, "-g", id + "\\b", "--reporter=line", "--retries=0"], { cwd: REPO, encoding: "utf8", timeout: 600000 });
    const out = (r.stdout || "") + (r.stderr || ""), pass = /(\d+) passed/.exec(out), fail = /(\d+) failed/.exec(out);
    return { code: r.status, pass: pass ? +pass[1] : 0, fail: fail ? +fail[1] : 0 };
  }
  const r = spawnSync(process.execPath, ["--test", "--test-name-pattern=" + id.replace(/[-]/g, "\\-") + "\\b", P(file)], { cwd: REPO, encoding: "utf8", timeout: 300000 });
  const m = /(?:#|ℹ) pass (\d+)[\s\S]*?(?:#|ℹ) fail (\d+)/.exec(r.stdout || "");
  return { code: r.status, pass: m ? +m[1] : -1, fail: m ? +m[2] : -1 };
};
const results = []; let ok = true;
for (const [id, cls, file, pairs, test, tfile, what] of MUTANTS) {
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
