// MC-CALC-01 mutation check: each mutant re-introduces one corrected calculation defect (or removes one safeguard) in the production code,
// runs the test that guards it, and expects that test to FAIL. The original file is restored byte for byte afterwards (also on an exception).
// Usage: node tests/scripts/calc-01-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { ACC2: "tests/regression/calc-convert-persist.test.mjs", IMP: "tests/unit/calc-statement-import.test.mjs", ACC: "tests/unit/calc-accuracy.test.mjs", REF: "tests/unit/calc-reference.test.mjs", TAX: "tests/unit/tax-reference.test.mjs", BRW: "tests/browser/calc-input.spec.mjs" };
const C = "docs/app/js/core.js", X = "docs/app/js/taxes.js";
// [id, file, original text (must occur exactly once), mutated text, guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["CMUT-01", C, `else return { value: null, status: "ambiguous" }; }`, `else intPart = a + b; }`, "TC-CAL-032", T.ACC, "Polish '1.234' is guessed as 1234 instead of being reported as ambiguous"],
  ["CMUT-02", C, `else if (ch === ",") intPart = a + b;   // English and data`, `else if (ch === ",") { intPart = a; frac = b; }   // English and data`, "TC-CAL-012", T.REF, "CALC-001: English '1,234' is read as 1.234"],
  ["CMUT-03", C, `if (!Number.isFinite(n) || Math.abs(n) > NUM_LIMIT) return invalid;`, `if (!Number.isFinite(n)) return { value: 0, status: "ok" };`, "TC-CAL-033", T.ACC, "an implausibly large or non-finite number is accepted / becomes 0"],
  ["CMUT-04", C, `if (!/^[\\d., ]+$/.test(s) || !/\\d/.test(s)) return invalid;`, `if (!/\\d/.test(s)) return invalid; s = s.replace(/[^\\d., ]/g, "");`, "TC-CAL-033", T.ACC, "letters are silently dropped ('1e5' → 15)"],
  ["CMUT-05", C, `return d.getFullYear() === y && d.getMonth() === mo && d.getDate() === day ? d : new Date(NaN);`, `return d;`, "TC-CAL-036", T.ACC, "an impossible date rolls into the next month (2026-02-31 → 3 March)"],
  ["CMUT-06", C, `  if (!m) return new Date(NaN);`, `  if (!m) return today();`, "TC-CAL-023", T.REF, "CALC-011: an invalid date becomes today"],
  ["CMUT-07", C, `export const isoDate = d => okDate(d) ?`, `export const isoDate = d => true ?`, "TC-CAL-036", T.ACC, "an invalid date is written back as NaN-NaN-NaN"],
  ["CMUT-08", C, `const d = parseDate(e.Date); if (isNaN(d)) continue;`, `const d = parseDate(e.Date);`, "TC-CAL-037", T.ACC, "an entry with an invalid date is counted as a month of its own"],
  ["CMUT-09", C, `cur === "EUR" ? +s.EurToPln : 0;`, `cur === "EUR" ? +s.EurToPln : 1;`, "TC-CAL-039", T.ACC, "an unknown currency gets an assumed rate of 1"],
  ["CMUT-10", C, `return a > 0 && b > 0 ? value * a / b : null;`, `return a > 0 && b > 0 ? value * a / b : (cur === "PLN" ? value : 0);`, "TC-CAL-022", T.REF, "CALC-004: a missing rate converts to 0 (or 1:1 from PLN)"],
  ["CMUT-11", C, `return r > 0 ? v / r : null; };`, `return r > 0 ? v / r : v; };`, "TC-CAL-039", T.ACC, "a złoty limit is shown 1:1 in another currency without the rate"],
  ["CMUT-12", C, `  if (broken) return T(`, `  if (false) return T(`, "TC-CAL-041", T.ACC, "a profile conversion that produces Infinity is adopted"],
  ["CMUT-13", C, `if (!(income > 0) || !Number.isFinite(income) || !Number.isFinite(left)) return "–";`, `if (false) return "–";`, "TC-CAL-018", T.REF, "CALC-010: savings rate with zero income prints Infinity%"],
  ["CMUT-14", C, `    if (!fin(o.Amount, -Infinity) ||`, `    if (false && !fin(o.Amount, -Infinity) ||`, "TC-CAL-043", T.ACC, "CALC-002: deposit interest with unusable inputs produces a number (NaN)"],
  ["CMUT-15", C, `if (bad(v)) return "–"; const n = nf.format(round2(v || 0))`, `const n = nf.format(round2(v || 0))`, "TC-CAL-044", T.ACC, "a NaN amount is shown as 0,00 zł"],
  ["CMUT-16", C, `salary /= months.length; extra /= months.length;`, `salary /= months.length; extra /= cov.units;`, "TC-CAL-051", T.ACC, "CALC-006: extra income divided by a partial coverage fraction (×30)"],
  ["CMUT-17", C, `const capped = Math.min(gross, Math.max(0, TAX.zusYearLimit - cumGross));`, `const capped = gross;`, "TC-CAL-052", T.ACC, "net pay ignores the yearly ZUS cap"],
  ["CMUT-18", C, `Math.round(low * p.low + high * p.high - red)`, `Math.round(low * p.low + high * p.low - red)`, "TC-CAL-052", T.ACC, "net pay ignores the 32% band"],
  ["CMUT-19", C, `const saved = goalSaved(g, d), t =`, `const saved = goalSaved(g, d) ?? 0, t =`, "TC-CAL-045", T.ACC, "a goal's saved amount without a rate counts as 0"],
  ["CMUT-20", "docs/app/js/dash.js", `const score = rows.length ? `, `const score = true ? `, "TC-CAL-050", T.ACC, "CALC-012: Budget Health Score 100 on an empty profile"],
  ["CMUT-21", "docs/app/js/dash.js", `const dScore = !(income > 0) ? null : `, `const dScore = false ? null : `, "TC-CAL-050", T.ACC, "CALC-012: Debt Score 100 on an empty profile"],
  ["CMUT-22", "docs/app/js/debts.js", `  if (!ok(amount) || !ok(extraMonthly) || amount > now + 0.005 || (amount === 0 && extraMonthly === 0))`, `  if (false)`, "TC-CAL-048", T.ACC, "a negative or excessive overpayment is calculated (raises the debt)"],
  ["CMUT-23", C, `export const LOAN_RATE_SUPPORTED = { min: 0, below: 100 };`, `export const LOAN_RATE_SUPPORTED = { min: 0, below: 10000 };`, "TC-CAL-049", T.ACC, "CALC-013: a 1000% loan rate is accepted"],
  ["CMUT-24", "docs/app/js/csv.js", `inMain = conv === null ? null : Math.round(conv * 100) / 100;`, `inMain = conv === null ? amount : Math.round(conv * 100) / 100;`, "TC-CAL-053", T.ACC, "a statement row without a rate is taken 1:1"],
  ["CMUT-25", "docs/app/js/pages-pro.js", `const inMain = r => r.amount === null || r.amount === undefined ? null : r.amount;`, `const inMain = r => r.amount === null || r.amount === undefined ? null : Math.round(Calc.toPln(r.amount, r.currency, d.Settings) * 100) / 100;`, "TC-CAL-054", T.ACC, "statement rows are converted a second time"],
  ["CMUT-26", X, `taxableC = young ? Math.max(0, taxRevC - socDedC - (o.kupRate ? kupC : Math.min(kupC, taxRevC))) : base;`, `taxableC = young ? Math.max(0, base - TAX.youngLimit) : base;`, "TC-TAX-004", T.TAX, "TAX-001: under-26 relief subtracted from income instead of revenue"],
  ["CMUT-27", X, `const young = (ct === "uop" || ct === "zlecenie") && (`, `const young = (true) && (`, "TC-TAX-005", T.TAX, "TAX-002: under-26 relief applied to umowa o dzieło"],
  ["CMUT-28", X, `pit.threshold * pit.low - red * cnt / 12 + (taxableC - pit.threshold) * pit.high);`, `pit.threshold * pit.low - red + (taxableC - pit.threshold) * pit.high);`, "TC-TAX-008", T.TAX, "TAX-008: the whole yearly reduction is taken in the month the threshold is crossed"],
  ["CMUT-29", X, `    else { base += inc; taxableC = base; tCum`, `    else { base += inc; taxableC = Math.max(0, base - (o.under26 ? TAX.youngLimit : 0)); tCum`, "TC-TAX-007", T.TAX, "TAX-004: a stale under-26 flag reduces B2B tax"],
  ["CMUT-30", X, `Math.round(lumpBase(revC) * B.health.scale * 100) / 100`, `Math.round(lumpBase(gross * 12) * B.health.scale * 100) / 100`, "TC-TAX-006", T.TAX, "TAX-003: ryczałt health paid from the yearly bracket every month"],
  ["CMUT-31", X, `g2(g2(income / (ok ? days : 365) * 30) * zp.factor)`, `g2(g2(income / 365 * 30) * zp.factor)`, "TC-TAX-009", T.TAX, "TAX-007: Mały ZUS Plus ignores the days of activity"],
  ["CMUT-32", X, `fund: base >= TAX.minWage ? B.zus.full.fund : 0`, `fund: 0`, "TC-TAX-013", T.TAX, "Mały ZUS Plus never charges the Labour/Solidarity Fund"],
  ["CMUT-33", "docs/app/js/tax-rates.js", `lumpRates: [0.17, 0.15, 0.14, 0.12, 0.10, 0.085, 0.055, 0.03],`, `lumpRates: [0.17, 0.15, 0.14, 0.125, 0.12, 0.10, 0.085, 0.055, 0.03, 0.02],`, "TC-TAX-010", T.TAX, "TAX-009: non-general lump rates offered again"],
  ["CMUT-34", X, `under26: (ct === "uop" || ct === "zlecenie") && P.under26,`, `under26: P.under26,`, "TC-TAX-012", T.TAX, "the under-26 flag reaches dzieło/B2B calculations"],
  ["CMUT-36", C, `const firstPayment = l => validDate(l.NextPayment) ? parseDate(l.NextPayment) : loanNextPayment(l);`, `const firstPayment = l => parseDate(l.NextPayment || "") || loanNextPayment(l);`, "TC-CAL-055", T.ACC, "an unreadable loan date gives an invalid Date that empties the loan schedule"],
  // ---- MC-CALC-01 Rev2
  ["CMUT-37", "docs/app/js/debts.js", `    const nr = nominalRate(o);`, `    const nr = o.Rate || o.Rrso;`, "TC-CAL-057", T.ACC, "RRSO replaces a genuine 0 % nominal rate (the Rev1 `o.Rate || o.Rrso`)"],
  ["CMUT-38", "docs/app/js/debts.js", `  if (v === null || v === undefined || v === "") return null;`, `  if (v === null || v === undefined || v === "") return o.Rrso ?? null;`, "TC-CAL-056", T.ACC, "RRSO used when the nominal rate is missing"],
  ["CMUT-39", C, `  if (await save()) return null;`, `  save(); return null;`, "TC-CAL-059", T.ACC2, "currency conversion reported before (and regardless of) the save"],
  ["CMUT-40", C, `  if (untouched) adopt(original);`, `  if (false) adopt(original);`, "TC-CAL-059", T.ACC2, "after a failed save the window keeps showing converted amounts that were never stored"],
  ["CMUT-41", C, `  if (d !== State.data || !writable()) return T(`, `  if (d !== State.data) return T(`, "TC-CAL-061", T.ACC2, "a conversion is started while the profile cannot be saved (open conflict)"],
  ["CMUT-42", "docs/app/js/pages-pro.js", `const inMain = r => r.amount === null || r.amount === undefined ? null : r.amount;`, `const inMain = r => r.amount === null || r.amount === undefined ? null : Math.round(Calc.toPln(r.amount, r.currency, d.Settings) * 100) / 100;`, "TC-CAL-063", T.IMP, "the import workflow converts foreign rows a second time (preview and stored records)"],
  ["CMUT-43", X, `raisedCosts: P.raised, pit2: P.pit2, under26:`, `raisedCosts: P.raised, pit2: ct === "dzielo" ? false : P.pit2, under26:`, "TC-TAX-015", T.TAX, "the PIT-2 choice is ignored for umowa o dzieło"],
  ["CMUT-44", C, `  if (v < LOAN_RATE_SUPPORTED.min) return T(`, `  if (false) return T(`, "TC-CAL-066", T.ACC, "a negative loan rate is accepted"],
  ["CMUT-35", "docs/app/js/ui.js", `  if (msg) {\n    if (!note)`, `  if (false) {\n    if (!note)`, "TC-BRW-110", T.BRW, "an unreadable number field is not marked and gets no explanation"],
];
const run = (file, id) => {
  if (file.endsWith(".spec.mjs")) {
    const r = spawnSync(process.platform === "win32" ? "npx.cmd" : "npx", ["playwright", "test", file, "-g", id, "--reporter=line"], { cwd: REPO, encoding: "utf8", timeout: 300000, shell: process.platform === "win32" });
    const p = /(\d+) passed/.exec(r.stdout || ""), f = /(\d+) failed/.exec(r.stdout || "");
    return { code: r.status, pass: p ? +p[1] : 0, fail: f ? +f[1] : 0 };
  }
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
