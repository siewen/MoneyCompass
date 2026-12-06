// MC-TECH-01 mutation check (§31): each mutant re-introduces one defect that MC-TECH-01 corrected (or removes one of its safeguards) in the production
// code, runs the test that guards it, and expects that test to FAIL. Before each mutant the same test runs on the unchanged code (control) and must
// pass. The original file is restored byte for byte afterwards (also on an exception). Node tests run with node --test; browser tests with Playwright
// (Chromium, the same configuration as the gate). Same procedure as rates-02-mutation-check.mjs, extended to several replacements and to Playwright.
// Usage: node tests/scripts/tech-01-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { BAK: "tests/regression/tech-backup-format.test.mjs", STO: "tests/regression/tech-storage-numbers.test.mjs", IMP: "tests/regression/tech-statement-import.test.mjs",
  SW: "tests/unit/service-worker.test.mjs", TAX: "tests/regression/tech-tax-limits.test.mjs", BRW: "tests/browser/tech-backup.spec.mjs", OFF: "tests/browser/tech-offline.spec.mjs" };
// [id, file, [[original text (exactly once), mutated text], ...], guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["TMUT-01", "docs/app/js/crypt.js", [[`  if (protectedNow) {\n    const t = await profileFileText(clean, id); if (t === null) return null;`, `  if (false) {\n    const t = await profileFileText(clean, id); if (t === null) return null;`]],
    "TC-BAK-102", T.BAK, "downgrade: a profile with a file password writes an unprotected backup"],
  ["TMUT-02", "docs/app/js/backup.js", [[`    if (!protectedNow && await holdsProtected(h)) throw new Downgrade();`, `    if (false) throw new Downgrade();`]],
    "TC-BRW-140", T.BRW, "downgrade: a password-protected backup file is overwritten by an unprotected one"],
  ["TMUT-03", "docs/app/js/backup.js", [[`  const pool = protectedNow ? all : all.filter(g => g.protection === "none");`, `  const pool = all;`]],
    "TC-BRW-139", T.BRW, "an unprotected newest generation prunes password-protected generations"],
  ["TMUT-04", "docs/app/js/backup.js", [[`      const back = await (await fh.getFile()).text();\n      if (back !== text) throw new VerifyFailed();`, `      await prune(id, dir, name, protectedNow).catch(() => {});\n      const back = await (await fh.getFile()).text();\n      if (back !== text) throw new VerifyFailed();`]],
    "TC-BRW-133", T.BRW, "generations are deleted before the replacement is verified"],
  ["TMUT-05", "docs/app/js/backup.js", [[`      if (back !== text) throw new VerifyFailed();`, `      if (false) throw new VerifyFailed();`]],
    "TC-BRW-133", T.BRW, "a new generation is not verified after writing (a bad copy counts as a backup and older ones are pruned)"],
  ["TMUT-06", "docs/app/js/backup.js", [[`if (!m || m[1] !== tag || h.kind !== "file") continue;`, `if (!m || h.kind !== "file") continue;`], [` || mark.profile !== tag) continue;`, `) continue;`]],
    "TC-BRW-136", T.BRW, "another profile's generations in a shared folder are counted and pruned"],
  ["TMUT-07", "docs/app/js/backup.js", [[`  if (!all.some(g => g.name === newest)) return;\n`, ``], [`  for (const g of pool.slice(keepOf(id))) if (g.name !== newest) await dir.removeEntry(g.name);`, `  for (const g of pool.slice(keepOf(id) - 1)) await dir.removeEntry(g.name);`]],
    "TC-BRW-131", T.BRW, "the retention count is off by one and the newest generation is not protected from pruning"],
  ["TMUT-08", "docs/app/js/backup.js", [[`  if (mr.state === "damaged" || mr.state === "unavailable") { live.set(id,`, `  if (false) { live.set(id,`]],
    "TC-BRW-142", T.BRW, "damaged backup settings are taken as 'backup off'"],
  ["TMUT-09", "docs/app/js/crypt.js", [[`      if (await sha256(JSON.stringify(rest)) !== m.integrity.value) return { error: "damaged" };`, `      if (false) return { error: "damaged" };`]],
    "TC-BAK-101", T.BAK, "the integrity value of an unprotected backup is not checked (a damaged file is restored)"],
  ["TMUT-10", "docs/app/js/core.js", [[`    if (n === null) { bad = bad || {}; bad[k] = e[k]; e[k] = NaN; } else e[k] = n;`, `    if (n === null) { e[k] = 0; } else e[k] = n;`]],   // Rev2 adaptation: the anchor follows the Rev2 code (unknown = NaN); same defect
    "TC-STO-102", T.STO, "invalid -> 0: an unreadable stored number silently becomes 0 and its original is lost"],
  ["TMUT-11", "docs/app/js/pages-pro.js", [[`  const transfers = outgoing.filter(ownMove).filter(r => inMain(r) !== null)`, `  const transfers = outgoing.filter(ownMove).filter(r => inMain(r) !== null && r.currency === "PLN")`]],
    "TC-IMP-101", T.IMP, "own transfers in another currency are dropped"],
  ["TMUT-12", "docs/app/js/pages-pro.js", [[`  if (await save()) return { ok: true, fixedOwn };`, `  save(); return { ok: true, fixedOwn };`]],
    "TC-IMP-105", T.IMP, "success is reported before the import is stored"],
  ["TMUT-13", "docs/app/sw.js", [[`  if (t.includes("text/html")) return false;\n`, ``]],
    "TC-SW-016", T.SW, "an HTML page is accepted (and cached) for a script"],
  ["TMUT-14", "docs/app/sw.js", [[`  if (failed.length) {`, `  if (false) {`]],
    "TC-SW-014", T.SW, "an incomplete installation is activated"],
  ["TMUT-15", "docs/app/sw.js", [[`  if (failed.length) {`, `  if (false) {`]],
    "TC-SWB-011", T.OFF, "an incomplete installation is activated (real browser)"],
  ["TMUT-16", "docs/app/sw.js", [[`includeUncontrolled: true })).filter(c => String(c.url).startsWith(self.registration.scope));`, `includeUncontrolled: false })).filter(c => String(c.url).startsWith(self.registration.scope));`]],
    "TC-SWB-017", T.OFF, "'Update now' switches versions while another tab still runs the old one"],
  ["TMUT-17", "docs/app/js/main.js", [[`      act: async () => { await flush(); updating = true; reg.waiting?.postMessage({ type: "mc-activate" }); } });`, `      act: async () => { updating = true; reg.waiting?.postMessage({ type: "mc-activate" }); } });`]],
    "TC-SWB-019", T.OFF, "data lost on update: the page is reloaded into the new version before a pending save is stored"],
  ["TMUT-18", "docs/app/sw.js", [[`for (const k of await caches.keys()) if (/^moneycompass-v\\d+$/.test(k) && k !== CACHE) await caches.delete(k);`, `for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);`]],
    "TC-SWB-016", T.OFF, "the update removes caches that do not belong to MoneyCompass"],
  ["TMUT-19", "docs/app/sw.js", [[`  if (!self.registration?.active) await self.skipWaiting();`, `  await self.skipWaiting();`]],
    "TC-SW-015", T.SW, "a new version takes over at once instead of waiting (mixed versions in open pages)"],
  ["TMUT-20", "docs/app/js/taxes.js", [[`    if (o.taxForm === "lump") {`, `    if (false) {`]],
    "TC-TAX-101", T.TAX, "a lump-sum profile gets a ranked 'you would keep more' amount from an incomplete calculation"],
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
for (const [id, file, pairs, test, tfile, what] of MUTANTS) {
  const path = P(file), orig = readFileSync(path);
  const text = orig.toString("utf8"), crlf = text.includes("\r\n"), fix = s => crlf ? s.replace(/\n/g, "\r\n") : s;
  const bad = pairs.map(([from]) => text.split(fix(from)).length - 1).find(n => n !== 1);
  if (bad !== undefined) { results.push({ id, file, test, what, error: `original text found ${bad} times` }); ok = false; console.log(id, "ERROR original text found", bad, "times"); continue; }
  const control = run(tfile, test);
  let mutated;
  try { let m = text; for (const [from, to] of pairs) m = m.replace(fix(from), () => fix(to)); writeFileSync(path, m); mutated = run(tfile, test); }
  finally { writeFileSync(path, orig); }
  if (!readFileSync(path).equals(orig)) throw new Error("restore failed for " + file);
  const killed = mutated.fail > 0 || (mutated.code !== 0 && mutated.pass === 0), controlOk = control.code === 0 && control.pass > 0 && control.fail === 0;
  if (!killed || !controlOk) ok = false;
  results.push({ id, file, test, what, control, mutated, verdict: !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED" });
  console.log(id, test, !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED", "-", what);
}
const out = process.argv[2]; if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ok, results }, null, 1) + "\n");
console.log(ok ? "ALL MUTANTS KILLED" : "MUTATION CHECK FAILED"); process.exit(ok ? 0 : 1);
