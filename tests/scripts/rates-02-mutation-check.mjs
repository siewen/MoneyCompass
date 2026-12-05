// MC-RATES-02 mutation check: each mutant re-introduces one banking-data defect (or removes one MC-RATES-02 safeguard) in the
// production code, runs the test that guards it, and expects that test to FAIL. The original file is restored byte for byte
// afterwards (also on an exception). Same procedure as rates-01-mutation-check.mjs.
// Usage: node tests/scripts/rates-02-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { SRC: "tests/unit/rates-sources.test.mjs", DS: "tests/unit/rates-dataset.test.mjs", COL: "tests/integration/rates-collector.test.mjs" };
// [id, file, original text (must occur exactly once), mutated text, guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["QMUT-01", "docs/app/js/offers.js", `  if (!terms && o.RateKind && !o.Type.startsWith("loan-") && o.NewCustomers == null`, `  if (false && !terms && o.RateKind && !o.Type.startsWith("loan-") && o.NewCustomers == null`,
    "TC-RAT-098", T.SRC, "§18 removed: an offer with no eligibility information counts as open to everyone"],
  ["QMUT-02", "docs/app/js/offers.js", `!["verified", "none-confirmed"].includes(o.ConditionsStatus)`, `!["verified", "none-confirmed", "partial"].includes(o.ConditionsStatus)`,
    "TC-RAT-098", T.SRC, "partly read conditions are treated as 'no restriction'"],
  ["QMUT-03", "tools/rates/sources.mjs", `    return { months, rate };\n  });`, `    return { months, rate };\n  }).map((x, i, a) => ({ months: x.months, rate: (a[i + 1] || x).rate }));`,
    "TC-RAT-090", T.SRC, "wrong rate/term association (each term gets the next term's rate)"],
  ["QMUT-04", "tools/rates/sources.mjs", `    if (!Number.isInteger(months) || months < 1 || rate === null) fail(`, `    if (false) fail(`,
    "TC-RAT-092", T.SRC, "an unreadable rate cell is passed on instead of failing the source"],
  ["QMUT-05", "tools/rates/sources.mjs", `MinAmount: plNumber(lim[1]), MaxAmount: plNumber(lim[2]),`, `MinAmount: plNumber(lim[1]), MaxAmount: perClient ? plNumber(perClient[1]) : plNumber(lim[2]),`,
    "TC-RAT-090", T.SRC, "Inbank: the per-customer total is published as the per-deposit maximum (RATES-008 pattern)"],
  ["QMUT-06", "tools/rates/sources.mjs", `ValidFrom: plDate(promo[3]), ValidTo: plDate(promo[4])`, `ValidFrom: plDate(promo[3]), ValidTo: null`,
    "TC-RAT-090", T.SRC, "the end of a promotional deposit's offering period is lost (it would never expire)"],
  ["QMUT-07", "tools/rates/sources.mjs", `    PromoDays: days ? +days[1] : null, ValidTo: plDate(until[1])`, `    PromoMonths: days ? Math.round(+days[1] / 30) : null, ValidTo: plDate(until[1])`,
    "TC-RAT-091", T.SRC, "a promotion stated in days is rounded to months"],
  ["QMUT-08", "docs/app/js/offers.js", `  if (o.Type !== "deposit" && o.PromoDays) return Math.min(period, o.PromoDays);\n`, ``,
    "TC-RAT-099", T.SRC, "the promotional period in days is ignored (the promotional rate is assumed for the whole period)"],
  ["QMUT-09", "docs/app/js/offers.js", `  if (o.PromoMonths != null && o.PromoDays != null) p.push(`, `  if (false) p.push(`,
    "TC-RAT-099", T.SRC, "a promotion length in both months and days is accepted"],
  ["QMUT-10", "tools/rates/registry.mjs", `aliases: /erste|santander(?! consumer)/i`, `aliases: /erste|santander/i`,
    "TC-RAT-095", T.SRC, "Santander Consumer Bank rankings are merged into Erste (Santander Bank Polska)"],
  ["QMUT-11", "tools/rates/fetch.mjs", `Date.now() - start > limits.runDeadlineMs ? late(item) : work(item)`, `work(item)`,
    "TC-RAT-097", T.SRC, "the run deadline is ignored"],
  ["QMUT-12", "tools/rates/fetch.mjs", `const prev = hostBusy.get(host) || Promise.resolve();`, `const prev = Promise.resolve();`,
    "TC-RAT-096", T.SRC, "several requests at once to one host (no per-host serialisation)"],
  ["QMUT-13", "tools/rates/publish.mjs", `{ offers.push(o); retained.set(o.SourceId + "|" + o.Id, "not refreshed in this run ("`, `{ offers.push({ ...o, VerifiedAt: nowIso }); retained.set(o.SourceId + "|" + o.Id, "not refreshed in this run ("`,
    "TC-RAT-100", T.COL, "a source not run in a partial refresh is marked as verified now"],
  ["QMUT-14", "tools/update-rates.mjs", `    if (!picked(source)) return`, `    if (false) return`,
    "TC-RAT-100", T.COL, "a partial refresh contacts every source"],
  ["QMUT-15", "tools/update-rates.mjs", `    if (source.enabled === false) return { source, skipped: "disabled in the source registry" };\n`, ``,
    "TC-RAT-101", T.COL, "a source switched off in the registry is still contacted"],
  ["QMUT-16", "tools/update-rates.mjs", `catch (e) { return { source, fetch: fetched, parseError:`, `catch (e) { throw e; return { source, fetch: fetched, parseError:`,
    "TC-RAT-103", T.COL, "one source's structure error breaks the whole run"],
  ["QMUT-17", "tools/rates/coverage.mjs", `ver = off.filter(o => o.Verification === "verified")`, `ver = recs`,
    "TC-RAT-109", T.SRC, "the coverage report counts ranking records as verified"],
  ["QMUT-18", "docs/app/js/offers.js", `  if (promo && !o.PromoMonths && !o.PromoDays && o.Type !== "deposit") g.push(`, `  if (promo && !o.PromoMonths && o.Type !== "deposit") g.push(`,
    "TC-RAT-099", T.SRC, "a promotion stated in days is reported as having no known length"],
  // MC-RATES-02 Rev2
  ["QMUT-19", "docs/app/js/offers.js", `promo = ["promotional", "conditional"].includes(o.RateKind), terms = promotionalTerms(o);`, `promo = ["promotional", "conditional"].includes(o.RateKind), terms = promo;`,
    "TC-RAT-110", T.SRC, "§2 removed: a fixed-rate promotion with partly read terms is compared because its rate is fixed"],
  ["QMUT-20", "docs/app/js/offers.js", `(o.Promotion === true || o.NewFunds === true`, `(o.NewFunds === true`,
    "TC-RAT-110", T.SRC, "a source's promotion flag is ignored (the Pocztowy promotional deposit is compared)"],
  ["QMUT-21", "tools/rates/sources.mjs", `RateKind: "fixed", Promotion: true, TermMonths: months,`, `RateKind: "fixed", TermMonths: months,`,
    "TC-RAT-110", T.SRC, "the adapter no longer marks the named fixed-rate promotional deposit"],
  ["QMUT-22", "tools/rates/reviews.mjs", `    if (h !== d.sha256) return`, `    if (false) return`,
    "TC-RAT-111", T.SRC, "reviewed facts are applied to a document that changed since the review"],
  ["QMUT-23", "tools/rates/reviews.mjs", `    if (differ.length) return keep(`, `    if (false) return keep(`,
    "TC-RAT-111", T.SRC, "reviewed facts are applied although the product page now states other values"],
  ["QMUT-24", "tools/rates/reviews.mjs", `    if (clash.length) return keep(`, `    if (false) return keep(`,
    "TC-RAT-111", T.SRC, "reviewed facts override what the product page states"],
  ["QMUT-25", "tools/rates/reviews.mjs", `    if (today < d.effectiveFrom || today > d.appliesUntil) return`, `    if (false) return`,
    "TC-RAT-111", T.SRC, "a document is used outside its effective period"],
  ["QMUT-26", "tools/rates/fetch.mjs", `      else if (bytes && bytes.subarray(0, 5).toString("latin1") !== "%PDF-") r =`, `      else if (false) r =`,
    "TC-RAT-112", T.COL, "an HTML page answered with HTTP 200 is accepted as the promotion rules"],
  ["QMUT-27", "tools/update-rates.mjs", `    if (!source.review) return { source, fetch: fetched, offers };`, `    return { source, fetch: fetched, offers };`,
    "TC-RAT-112", T.COL, "the collector never checks the reviewed documents (savings conditions never completed)"],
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
