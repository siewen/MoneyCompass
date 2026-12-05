// MC-DATA-01 mutation check: each mutant re-introduces one defect (or removes one safeguard) in the production code, runs the test that guards it,
// and expects that test to FAIL. The original file is restored byte for byte afterwards (also when the run is interrupted by an exception).
// Usage: node tests/scripts/data-01-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = {
  MIG: "tests/regression/data-migration.test.mjs", CON: "tests/regression/data-concurrency.test.mjs", BAK: "tests/regression/data-backup-files.test.mjs",
  STO: "tests/regression/data-storage.test.mjs", REC: "tests/regression/data-review-rev2.test.mjs", CSV: "tests/unit/csv-import.test.mjs",
};
// [id, file, original text (must occur exactly once), mutated text, guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["MUT-01", "docs/app/js/core.js", "if (!x || x.text !== r.text || x.rev !== 1) {", "if (false) {", "TC-MIG-014", T.MIG, "the independent migration verification accepts any copy"],
  ["MUT-02", "docs/app/js/core.js", "if (curRev === baseRev && (cur ? cur.text === base : base === null)) { P.put(", "if (true) { P.put(", "TC-CON-002", T.CON, "the revision check is removed: last writer wins again"],
  ["MUT-03", "docs/app/js/core.js", "      t.objectStore(\"recovery\").put(copy, copy.rid);\n", "\n", "TC-CON-002", T.CON, "a conflict no longer keeps this window's version"],
  ["MUT-04", "docs/app/js/core.js", "  if (writable()) save();", "  if (false) save();", "TC-CON-008", T.CON, "switching profiles no longer commits what is on screen"],
  ["MUT-05", "docs/app/js/core.js", "(!!State.id && storageReady() && profileJSON(State.data) !== screenBase)", "false",   // MC-TECH-01 Rev2 adaptation: the anchor follows the Rev2 code (stored text via profileJSON); same mutant
    "TC-CON-019", T.CON, "an edit not yet handed to save() counts as saved"],
  ["MUT-06", "docs/app/js/core.js", "if (cur && cur.text === text) {", "if (false) {", "TC-CON-016", T.CON, "saving unchanged data writes a new revision"],
  ["MUT-07", "docs/app/js/core.js", "export const KEEP_ROUTINE_COPIES = 5;", "export const KEEP_ROUTINE_COPIES = 500;", "TC-CON-012", T.CON, "routine recovery copies are no longer bounded"],
  ["MUT-08", "docs/app/js/core.js", "if (Object.prototype.hasOwnProperty.call(v, \"__proto__\")) delete v[\"__proto__\"];", ";", "TC-STO-012", T.STO, "DATA-015 guard removed"],
  ["MUT-09", "docs/app/js/backup.js", "\"Recurring\", \"Offers\", \"Goals\"].reduce", "\"Recurring\", \"Offers\", \"Goals\"].filter(k => k !== \"Incomes\").reduce", "TC-BAK-010", T.BAK, "DATA-012: income entries are not counted"],
  ["MUT-11", "docs/app/js/core.js", `"mc-filekey:", "mc-fileprot:", "mc-bio:"`, `"mc-filekey:", "mc-bio:"`, "TC-BAK-014", T.BAK, "a deleted profile's file-password check record stays behind"],
  ["MUT-12", "docs/app/js/backup.js", "if (count === 0 && before?.n > 0 && !allowEmpty) throw new LooksEmpty();", ";", "TC-BRW-097", "browser", "DATA-009: an emptied profile overwrites a backup that holds entries"],
  ["MUT-13", "docs/app/js/db.js", "    t.oncomplete = () => resolve({ ok: true, value: value() });", "    t.onerror = e => { try { e?.preventDefault?.(); } catch { /* the pre-review handler */ } };\n    t.oncomplete = () => resolve({ ok: true, value: value() });", "TC-CON-020", T.CON, "review-1: a failed request no longer aborts its transaction"],
  ["MUT-14", "docs/app/js/core.js", "if (State.conflict) return keepChangedScreen();", "if (State.conflict) return true;", "TC-CON-021", T.CON, "review-2: leaving a profile during a conflict drops later changes"],
  ["MUT-15", "docs/app/js/core.js", "if (State.recovery) return State.recovery.kind === \"stale\" || State.recovery.kind === \"changed\" ? keepUnsaved() : true;", "if (State.recovery) return true;", "TC-CON-022", T.CON, "review-2: leaving a stale/changed recovery drops the screen data"],
  // O-13 adaptation: the anchor follows the corrected openProfile() (the load is numbered before the read); same mutant
  ["MUT-16", "docs/app/js/core.js", "  const seq = ++loads;\n  const rec = await readStoredProfile(id);\n", "  const seq = ++loads;\n  State.id = id; const rec = await readStoredProfile(id);\n", "TC-CON-023", T.CON, "review-3: the new id is set before its data is read"],
  ["MUT-17", "docs/app/js/core.js", "if (rec.kind === \"missing\" && !fallback) return openAnother(id);", "if (false) return openAnother(id);", "TC-CON-024", T.CON, "review-4: a deleted profile is opened under its own id"],
  ["MUT-18", "docs/app/js/core.js", "let q; do { q = queue; await q; } while (q !== queue);", "await queue;", "TC-CON-025", T.CON, "review-7: flush() ignores the follow-up commit"],
  ["MUT-19", "docs/app/js/dialogs.js", "if (locked && needsFilePassword() && !(await askFilePassword())) return false;", ";", "TC-BRW-096", "browser", "review-6: a cancelled protected save is recorded as saved"],
  // MC-DATA-01 Rev2 (independent review): no automatic combining, fail-closed file protection, verified key removal, database-open timeout
  ["MUT-20", "docs/app/js/core.js", "if (v.adopted && now !== v.sent) {", "if (false) {", "TC-CON-027", T.CON, "rev2-1: changes typed while the stored version is taken over are written over the other window's version"],
  ["MUT-21", "docs/app/js/core.js", "if (valid && base !== null && text === base) {", "if (valid && base !== null) {", "TC-CON-026", T.CON, "rev2-1: a window's stale changes are dropped and the stored version taken instead of a conflict"],
  ["MUT-22", "docs/app/js/crypt.js", "export const fileProtected = (id = State.id) => protMeta(id).state !== \"none\" || legacyMeta(id).state !== \"none\";", "export const fileProtected = (id = State.id) => !!protRecord(id) || !!legacyRecord(id);", "TC-BAK-015", T.BAK, "rev2-2: damaged or unreadable protection metadata counts as 'not protected' (built-in key used)"],
  ["MUT-23", "docs/app/js/crypt.js", "  return protMeta(id).state === \"none\" && legacyMeta(id).state === \"none\";", "  return true;", "TC-BAK-016", T.BAK, "rev2-2: a key removal the browser refused is reported as done"],
  ["MUT-24", "docs/app/js/db.js", "    timer = setTimeout(() => done({ ok: false, reason: \"timeout\" }), openTimeoutMs);", "    timer = null;", "TC-MIG-026", T.MIG, "rev2-3: no database-open timeout (the page waits forever)"],
  // O-13 (MC-UX-01): an automatic reload must not overwrite what changed in this window while its read was on the way
  ["MUT-25", "docs/app/js/core.js", "  if (stillValid && !stillValid(seq)) return null;", "  ;", "TC-CON-028", T.CON, "o-13: the reload guard is removed (a detected conflict is cleared, the screen replaced)"],
  ["MUT-26", "docs/app/js/core.js", "  if (stillValid && !stillValid(seq)) return null;", "  ;", "TC-CON-029", T.CON, "o-13: the reload guard is removed (an unsaved change is overwritten silently)"],
  ["MUT-27", "docs/app/js/core.js", "seq === loads && storageReady() && State.id === id && rev === r0 && baseText === b0 && State.recovery === rc0\n    && ", "", "TC-CON-031", T.CON, "o-13: the guard compares the screen data only (an older overlapping read is applied over a newer one)"],
  ["MUT-28", "docs/app/js/core.js", "if (curRev === baseRev && (cur ? cur.text === base : base === null)) { P.put(", "if (true) { P.put(", "TC-BRW-090", "browser", "o-13: the revision check is removed - the corrected two-tab test must fail"],
  ["MUT-10", "docs/app/js/csv.js", "if (split.unbalanced) {", "if (false) {", "TC-CSV-012", T.CSV, "DATA-017: an unbalanced quote swallows rows again"],
];
const run = (file, id) => {
  if (file === "browser") {           // Playwright (Chromium), the MC-DATA-01 browser spec; its own artifacts directory
    const cli = REPO + "node_modules/@playwright/test/cli.js";
    const r = spawnSync(process.execPath, [cli, "test", "tests/browser/data-storage-mc-data-01.spec.mjs", "-g", id, "--reporter=line", "--output", "tests/.artifacts/playwright-mutation"], { cwd: REPO, encoding: "utf8", timeout: 600000 });
    const p = /(\d+) passed/.exec(r.stdout || ""), f = /(\d+) failed/.exec(r.stdout || "");
    return { code: r.status, pass: p ? +p[1] : 0, fail: f ? +f[1] : 0 };
  }
  const r = spawnSync(process.execPath, ["--test", "--test-name-pattern=" + id.replace(/[-]/g, "\\-") + "\\b", P(file)], { cwd: REPO, encoding: "utf8", timeout: 300000 });
  const m = /(?:#|ℹ) pass (\d+)[\s\S]*?(?:#|ℹ) fail (\d+)/.exec(r.stdout || "");   // TAP ("# pass") or the spec reporter ("ℹ pass")
  return { code: r.status, pass: m ? +m[1] : -1, fail: m ? +m[2] : -1 };
};
const results = []; let ok = true;
for (const [id, file, from, to, test, tfile, what] of MUTANTS) {
  const path = P(file), orig = readFileSync(path);
  const text = orig.toString("utf8"), norm = text.includes("\r\n") ? from.replace(/\n/g, "\r\n") : from, n = text.split(norm).length - 1;
  if (n !== 1) { results.push({ id, file, test, what, error: `original text found ${n} times` }); ok = false; continue; }
  const control = run(tfile, test);
  let mutated;
  try { writeFileSync(path, text.replace(norm, text.includes("\r\n") ? to.replace(/\n/g, "\r\n") : to)); mutated = run(tfile, test); }
  finally { writeFileSync(path, orig); }
  if (!readFileSync(path).equals(orig)) throw new Error("restore failed for " + file);
  const killed = mutated.fail > 0 || (mutated.code !== 0 && mutated.pass === 0), controlOk = control.code === 0 && control.pass > 0 && control.fail === 0;
  if (!killed || !controlOk) ok = false;
  results.push({ id, file, test, what, control, mutated, verdict: !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED" });
  console.log(id, test, !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED", "-", what);
}
const out = process.argv[2]; if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ok, results }, null, 1) + "\n");
console.log(ok ? "ALL MUTANTS KILLED" : "MUTATION CHECK FAILED"); process.exit(ok ? 0 : 1);
