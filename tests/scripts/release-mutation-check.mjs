// MC-RELEASE-01 mutation check (§52): each mutant puts one corrected defect (or a new defect of the same class) back into the production code, runs the
// test that guards it, and expects that test to FAIL. Before each mutant the same test runs on the unchanged code (control) and must pass. The original
// file is restored byte for byte afterwards (also on an exception). Same procedure as ux-01-mutation-check.mjs.
// Do not run it at the same time as other tests or while the app is served to someone: it changes files of docs/app for a moment.
// Usage: node tests/scripts/release-mutation-check.mjs [out.json]      Exit code 0 only when every mutant is killed and every control run passes.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const REPO = fileURLToPath(new URL("../../", import.meta.url));
const P = f => REPO + f;
const T = { FIN: "tests/unit/release-finance.test.mjs", CAL: "tests/unit/calendar-export.test.mjs", EMG: "tests/unit/release-emergency.test.mjs", OFF: "tests/unit/office-files.test.mjs", FEAT: "tests/browser/release-features.spec.mjs", PROF: "tests/browser/release-profile.spec.mjs" };
const CORE = "docs/app/js/core.js", CALX = "docs/app/js/calendar-export.js", ICS = "docs/app/js/ics.js";
// [id, class, file, [[original text (exactly once), mutated text], ...], guarding test id, test file, what the mutant does]
const MUTANTS = [
  ["RMUT-01", "monthly averages", CORE, [["isWholeMonth(start, since) { return start < monthStart(today()) &&", "isWholeMonth(start, since) { return start <= monthStart(today()) &&"]],
    "TC-REL-004", T.FIN, "the running month counts as a complete one again (FR-01)"],
  ["RMUT-02", "monthly averages", CORE, [['basis: "whole", from, to, gaps, weight: () => 1 / n };', 'basis: "whole", from, to, gaps, weight: () => 1 / n * MONTH_DAYS / 22 };']],
    "TC-REL-001", T.FIN, "complete months are converted by the day of the last entry again: 7 190 instead of 5 056 (FR-01)"],
  ["RMUT-03", "monthly averages", CORE, [["ESTIMATE_MIN_ENTRIES && !rare.has(seriesKey(e));", "0 && !rare.has(seriesKey(e));"]],
    "TC-REL-006", T.FIN, "categories with one or two entries are multiplied to a month (FR-01)"],
  ["RMUT-04", "report-period bounds", CORE, [["const put = x => { if (x.date < from || x.date > stop) return;", "const put = x => { if (x.date <= from || x.date > stop) return;"]],
    "TC-REL-012", T.FIN, "the first day of a report period is left out (FR-02)"],
  ["RMUT-05", "report-period bounds", "docs/app/js/reports.js", [['case "last12": return { from: addMonths(m0, -11)', 'case "last12": return { from: addMonths(m0, -2)']],
    "TC-REL-031", T.FIN, "'Last 12 months' covers three months again: 18 000 instead of 36 000 (FR-02)"],
  ["RMUT-06", "unknown propagation", CORE, [['stop = until && day(until) > to ? day(until) : to, first = this.recordedSince(d), from0 = first ? monthStart(first) : null;\n    const rows = [], upcoming = [], money = v => typeof v === "number" && Number.isFinite(v) ? v : NaN;', 'stop = until && day(until) > to ? day(until) : to, first = this.recordedSince(d), from0 = first ? monthStart(first) : null;\n    const rows = [], upcoming = [], money = v => typeof v === "number" && Number.isFinite(v) ? v : 0;']],
    "TC-REL-017", T.FIN, "an unreadable amount counts as 0 in reports (FR-03)"],
  ["RMUT-07", "unknown propagation", CORE, [['money = v => typeof v === "number" && Number.isFinite(v) ? v : NaN;\n    const put', 'money = v => typeof v === "number" && Number.isFinite(v) ? v : 0;\n    const put']],
    "TC-BRW-242", T.PROF, "the same defect seen in the browser: a report with an unreadable amount shows exact totals (FR-03)"],
  ["RMUT-08", "planned-payment bounds", CORE, [["while (next && next <= stop && (!hi || next <= hi) && guard++ < 4000) { out.push(next);", "while (next && next <= stop && guard++ < 4000) { out.push(next);"]],
    "TC-REL-013", T.FIN, "a payment goes on in the report after its last day (FR-04)"],
  ["RMUT-09", "planned-payment bounds", CORE, [["const own = parseDate(item.Date), lo = startDate ? parseDate(startDate) : from0 && from0 < own ? from0 : own,", "const own = parseDate(item.Date), lo = from,"], ["    const start = parseDate(i.Date), first = i.StartDate ? parseDate(i.StartDate) : null;", "    const start = parseDate(i.Date), first = null;"]],
    "TC-REL-013", T.FIN, "a payment is planned before its first payment (FR-04, FR-09)"],
  ["RMUT-10", "planned-payment bounds", CORE, [["if (e) used.add(e); return !!e; };", "return false; };"]],
    "TC-REL-015", T.FIN, "a recorded payment is counted again as planned (FR-04)"],
  ["RMUT-11", "planned-payment bounds", CORE, [["    const start = parseDate(i.Date), first = i.StartDate ? parseDate(i.StartDate) : null;", "    const start = parseDate(i.Date), first = null;"]],
    "TC-REL-022", T.FIN, "the calendar and the forecast ignore the first payment (FR-09)"],
  ["RMUT-12", "forecast double counting", CORE, [["flatMap(m => m.items).filter(e => !series.has(seriesKey(e)) && !isRegular(e)).reduce(", "flatMap(m => m.items).reduce("]],
    "TC-REL-026", T.FIN, "rent and other regular payments are in the scheduled payments and in the usual spending (FR-20)"],
  ["RMUT-13", "forecast double counting", "docs/app/js/calendar.js", [["net: usual.available && Number.isFinite(balance) ? balance - ordinary : null };", "net: balance - (ordinary || 0) };"]],
    "TC-REL-025", T.FIN, "a net figure without known usual spending: groceries count as 0 (FR-20)"],
  ["RMUT-14", "budget projection", CORE, [["const available = day >= ESTIMATE_MIN_DAYS && entryDays >= ESTIMATE_MIN_ENTRIES && Number.isFinite(spent + later);", "const available = Number.isFinite(spent + later);"]],
    "TC-REL-028", T.FIN, "one purchase on the 4th gives a month-end projection (FR-17)"],
  ["RMUT-15", "date-field migration", CORE, [["    else for (const e of out[k]) numericFields(e);", '    else for (const e of out[k]) { numericFields(e); if (k === "Holdings") delete e.MaturityDate; if (k === "Recurring") delete e.StartDate; }']],
    "TC-BRW-244", T.PROF, "the new dates are lost when a profile or a backup is read (FR-08, FR-09)"],
  ["RMUT-16", "date-field migration", "docs/app/js/advice.js", [['if (b.dataset.r === "done") h[K[1]] = h[K[2]];', 'if (b.dataset.r === "done") h[K[1]] = "9999-12-31", h[K[2]] = null;']],
    "TC-BRW-221", T.FEAT, "'Don't remind me again' deletes the date the user entered (FR-08)"],
  ["RMUT-17", "reminders depend on the guide", "docs/app/js/main.js", [["if (shouldShowGuide()) { openGuide(); busy = true; } whenQuiet(() => remindAtStart(busy));", "if (shouldShowGuide()) { openGuide(); return; } whenQuiet(() => remindAtStart(busy));"]],
    "TC-BRW-221", T.FEAT, "no reminder at the start while the guide is not finished (FR-06)"],
  ["RMUT-18", "calendar privacy", CALX, [["const base = details ? s.name : T(GENERIC[s.kind] || GENERIC[s.type])", "const base = s.name"]],
    "TC-REL-065", T.CAL, "names are in the calendar file without being switched on (FR-10)"],
  ["RMUT-19", "calendar privacy", CALX, [['money = amounts && s.type !== "info"', 'money = s.type !== "info"']],
    "TC-BRW-222", T.FEAT, "amounts are in the calendar file without being switched on (FR-10)"],
  ["RMUT-20", "calendar recurrence", ICS, [["  return day > 28 ? null : ", "  return "]],
    "TC-REL-062", T.CAL, "a payment on the 31st becomes a rule that skips short months (FR-10)"],
  ["RMUT-21", "calendar recurrence", ICS, [['until = end ? ";UNTIL=" + icsDay(end) : "";', 'until = "";']],
    "TC-REL-061", T.CAL, "a series goes on for ever although the payment has an end (FR-10)"],
  ["RMUT-22", "keyboard focus", "docs/app/js/ui.js", [["    if (want && !el.inert) {", "    if (false && want && !el.inert) {"], ["function trapTab(e, box) {\n", "function trapTab(e, box) {\n  return;\n"]],
    "TC-BRW-225", T.FEAT, "Tab leaves the open window (FR-13)"],
  ["RMUT-23", "backup choice", "docs/app/js/dialogs.js", [['  if (answer !== "plain") return false;\n', ""]],
    "TC-BRW-226", T.FEAT, "closing the question writes an unprotected backup (FR-14)"],
  ["RMUT-24", "silent category", "docs/app/js/pages-main.js", [['if (!v.category || v.category === "__new__") { toast(T("Please choose a category."), "bad"); f.category.setAttribute("aria-invalid", "true"); f.category.focus(); return; }', 'if (!v.category || v.category === "__new__") v.category = "Other";']],
    "TC-BRW-227", T.FEAT, "an expense without a chosen category is stored under 'Other' (FR-16)"],
  ["RMUT-25", "emergency wording", CORE, [['    if (p.safe > 0) return { key: "savings",', '    if (p.safe < 0) return { key: "savings",']],
    "TC-REL-070", T.EMG, "savings without a target are called 'no savings' again (O-11)"],
  ["RMUT-26", "critical persistence", CORE, [["  return (queue = queue.then(next, next));\n}\nexport const save = () => persist(true);", "  return Promise.resolve(true);\n}\nexport const save = () => persist(true);"]],
    "TC-BRW-227", T.FEAT, "save() reports success without writing anything"],
  ["RMUT-27", "unknown propagation", "docs/app/js/engine/collect.js", [['p.rateAfter !== "" ? +p.rateAfter || 0 : null } : null };', 'p.rateAfter !== "" ? +p.rateAfter || 0 : 0 } : null };']],
    "TC-REL-035", T.EMG, "a rate after the promotion that was not entered is called 0 % again (FR-03)"],
  ["RMUT-28", "backup choice", "docs/app/js/dialogs.js", [["  if ((await passwordBeingSet()) === false) return false;", "  "]],
    "TC-BRW-226", T.FEAT, "a backup started right after entering a password is written without it (FR-14)"],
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
  if (process.env.RMUT_ONLY && !process.env.RMUT_ONLY.split(",").includes(id)) continue;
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
