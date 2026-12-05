// MC-RATES-01 (Rev2 adds RMUT-17…29) mutation check: each mutant re-introduces one banking-data defect (or removes one safeguard) in the production code, runs
// the test that guards it, and expects that test to FAIL. The original file is restored byte for byte afterwards (also on an exception).
// Usage: node tests/scripts/rates-01-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { OFF: "tests/unit/rates-offers.test.mjs", DS: "tests/unit/rates-dataset.test.mjs", COL: "tests/integration/rates-collector.test.mjs", WF: "tests/integration/rates-workflow.test.mjs", SW: "tests/unit/service-worker.test.mjs" };
// [id, file, original text (must occur exactly once), mutated text, guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["RMUT-01", "tools/rates/publish.mjs", `{ offers.push(o); retained.set(o.SourceId + "|" + o.Id, "source failed: "`, `{ offers.push({ ...o, VerifiedAt: o.VerifiedAt && nowIso }); retained.set(o.SourceId + "|" + o.Id, "source failed: "`,
    "TC-RAT-053", T.COL, "a failed refresh advances the verification time of the kept offer"],
  ["RMUT-02", "docs/app/js/offers.js", `  if (o.ValidTo && day > o.ValidTo) return "expired";\n`, "", "TC-RAT-042", T.OFF, "an offer past its published expiry stays eligible"],
  ["RMUT-03", "tools/rates/publish.mjs", `if (o.ValidTo && today > o.ValidTo) {`, `if (false) {`, "TC-RAT-009", T.COL, "the collector publishes expired offers (RATES-002)"],
  ["RMUT-04", "docs/app/js/offers.js", `  if (o.Verification !== "verified" || !o.VerifiedAt) return "unverified";\n`, `  if (!o.VerifiedAt && o.Verification === "verified") return "unverified";\n`, "TC-RAT-045", T.OFF, "ranking-only or historical offers bypass verification"],
  ["RMUT-05", "docs/app/js/offers.js", `best: ok && status === "current"`, `best: ok`, "TC-RAT-045", T.OFF, "an aging offer is presented as the best current offer"],
  ["RMUT-06", "docs/app/js/offers.js", `  if (o.ConditionsStatus === "unavailable") g.push("conditions");\n`, "", "TC-RAT-045", T.OFF, "conditions that could not be read are treated as 'no conditions'"],
  ["RMUT-07", "docs/app/js/offers.js", `!(fin(o.Rate) && o.Rate > 0 && o.Rate < 100)`, `!(fin(o.Rate) && o.Rate >= 0 && o.Rate < 100)`, "TC-RAT-040", T.OFF, "a rate of 0 is accepted as a value (unknown becomes 0)"],
  ["RMUT-08", "docs/app/js/rates.js", `StandardRate: o.StandardRate ?? null, PeriodDays: 365`, `StandardRate: o.StandardRate ?? 0, PeriodDays: 365`, "TC-RAT-029", T.DS, "an unknown rate after the promotion becomes 0% (RATES-007)"],
  ["RMUT-09", "tools/rates/publish.mjs", `  if (v.rejected.length) throw new Error(`, `  if (false) throw new Error(`, "TC-RAT-060", T.COL, "a candidate with invalid offers replaces the published file"],
  ["RMUT-10", "tools/rates/publish.mjs", `  if (before > 0 && d.Offers.length === 0) throw`, `  if (false) throw`, "TC-RAT-060", T.COL, "an unexpectedly empty candidate replaces the published file"],
  ["RMUT-11", "tools/update-rates.mjs", `market.Updated = anyOk ? NOW : old.Updated ?? null;`, `market.Updated = NOW;`, "TC-RAT-004", T.COL, "Updated advances although nothing was refreshed (RATES-004)"],
  ["RMUT-12", "docs/app/js/rates.js", `          this.data.Offers = m.offers;`, `          this.data.Offers = f.Offers;`, "TC-RAT-030", T.DS, "the client adopts records that failed validation (RATES-016)"],
  ["RMUT-13", "docs/app/js/rates.js", `this.offline = !!file.value.offline;`, `this.offline = false;`, "TC-RAT-037", T.DS, "an offline copy is not marked as offline"],
  ["RMUT-14", "tools/rates/fetch.mjs", `error: "HTTP " + res.status, retry: false };\n      else if (res.status >= 500)`, `error: "HTTP " + res.status, retry: true };\n      else if (res.status >= 500)`, "TC-RAT-055", T.COL, "'access denied' is retried"],
  ["RMUT-15", "docs/app/sw.js", `"X-MC-Offline": "1"`, `"X-MC-Online": "1"`, "TC-SW-012", T.SW, "the service worker's offline answer carries no offline marker"],
  ["RMUT-16", ".github/workflows/rates.yml", `      - name: Validate the dataset before committing\n        run: node tools/validate-rates.mjs docs/app/rates.json\n`, "", "TC-RAT-072", T.WF, "the workflow commits without validating the dataset"],
  // MC-RATES-01 Rev2 (independent review R01–R04)
  ["RMUT-17", "docs/app/js/offers.js", `  if (o.ValidFrom && day < o.ValidFrom) return "not-yet-active";`, `  if (false) return "not-yet-active";`, "TC-RAT-076", T.OFF, "R01: an offer that starts in the future is compared as current"],
  ["RMUT-18", "docs/app/js/offers.js", `  if (o.ValidTo && day > o.ValidTo) return "expired";`, `  if (o.ValidTo && day >= o.ValidTo) return "expired";`, "TC-RAT-076", T.OFF, "R01: an offer expires at the start of its published last day"],
  ["RMUT-19", "docs/app/js/offers.js", `    if (o.ConditionsStatus === "partial") g.push(promo ? "complete conditions of the promotional rate" : "complete conditions of the promotion");\n`, "", "TC-RAT-077", T.OFF, "R02: a promotional rate with partly read conditions is compared"],
  ["RMUT-20", "docs/app/js/offers.js", `    if (o.NewCustomers == null) g.push("new-customer requirement");\n    if (o.NewFunds == null) g.push("new-funds requirement");\n`, "", "TC-RAT-077", T.OFF, "R02: a promotion with unknown eligibility is compared"],
  ["RMUT-21", "docs/app/js/offers.js", `  if (rejected.length && !offers.length) problems.push(`, `  if (false) problems.push(`, "TC-RAT-079", T.OFF, "R03: a file whose every record is invalid counts as valid"],
  ["RMUT-22", "docs/app/js/offers.js", `  else if (Date.parse(d.GeneratedAt) > now + POLICY.futureSkewMinutes * 60000) problems.push(`, `  else if (false) problems.push(`, "TC-RAT-079", T.OFF, "R03: a dataset dated in the future is accepted"],
  ["RMUT-23", "docs/app/js/offers.js", `    if (old) { out.push(old); have.add(old.Id); kept.push(old.Id); }`, `    if (false) { out.push(old); have.add(old.Id); kept.push(old.Id); }`, "TC-RAT-083", T.DS, "R03: a broken record drops the product instead of keeping its last-known-good record"],
  ["RMUT-24", "docs/app/js/offers.js", `  if (!v.offers.length && prev.length) return`, `  if (false) return`, "TC-RAT-082", T.DS, "R03: an empty file wipes the held offers"],
  ["RMUT-25", "docs/app/js/rates.js", `if (!force && age >= 0 && age < 3600_000)`, `if (!force && age < 3600_000)`, "TC-RAT-084", T.DS, "R03: a stored 'Updated' in the future blocks refreshing"],
  ["RMUT-26", "docs/app/js/rates.js", `      else if (olderThanHeld) this.problem =`, `      else if (false) this.problem =`, "TC-RAT-084", T.DS, "R03: an older dataset rolls the held offers back"],
  ["RMUT-27", "docs/app/js/rates.js", `    this.failed = !fileOk; this.exchangeFailed = !exchangeOk;`, `    this.failed = !(fileOk || exchangeOk); this.exchangeFailed = !exchangeOk;`, "TC-RAT-087", T.DS, "exchange rates from NBP make the bank offers look refreshed"],
  ["RMUT-28", "tools/rates/publish.mjs", `const differ = off.length > 1 ? CONFLICT_FIELDS.filter(`, `const differ = off.length > 1 ? ["Rate"].filter(`, "TC-RAT-088", T.COL, "R04: conflicting material conditions are not detected"],
  ["RMUT-29", "tools/rates/publish.mjs", `    if (differ.length) {`, `    if (false) {`, "TC-RAT-088", T.COL, "R04: conflicting official records are published (one picked)"],
];
const run = (file, id) => {
  const r = spawnSync(process.execPath, ["--test", "--test-name-pattern=" + id.replace(/[-]/g, "\\-") + "\\b", P(file)], { cwd: REPO, encoding: "utf8", timeout: 300000 });
  const m = /(?:#|ℹ) pass (\d+)[\s\S]*?(?:#|ℹ) fail (\d+)/.exec(r.stdout || "");
  return { code: r.status, pass: m ? +m[1] : -1, fail: m ? +m[2] : -1 };
};
const results = []; let ok = true;
for (const [id, file, from, to, test, tfile, what] of MUTANTS) {
  const path = P(file), orig = readFileSync(path);
  const text = orig.toString("utf8"), crlf = text.includes("\r\n"), norm = crlf ? from.replace(/\n/g, "\r\n") : from, n = text.split(norm).length - 1;
  if (n !== 1) { results.push({ id, file, test, what, error: `original text found ${n} times` }); ok = false; console.log(id, "ERROR original text found", n, "times"); continue; }
  const control = run(tfile, test);
  let mutated;
  try { writeFileSync(path, text.replace(norm, () => crlf ? to.replace(/\n/g, "\r\n") : to)); mutated = run(tfile, test); }
  finally { writeFileSync(path, orig); }
  if (!readFileSync(path).equals(orig)) throw new Error("restore failed for " + file);
  const killed = mutated.fail > 0 || (mutated.code !== 0 && mutated.pass === 0), controlOk = control.code === 0 && control.pass > 0 && control.fail === 0;
  if (!killed || !controlOk) ok = false;
  results.push({ id, file, test, what, control, mutated, verdict: !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED" });
  console.log(id, test, !controlOk ? "CONTROL_FAILED" : killed ? "KILLED" : "SURVIVED", "-", what);
}
const out = process.argv[2]; if (out) writeFileSync(out, JSON.stringify({ at: new Date().toISOString(), ok, results }, null, 1) + "\n");
console.log(ok ? "ALL MUTANTS KILLED" : "MUTATION CHECK FAILED"); process.exit(ok ? 0 : 1);
