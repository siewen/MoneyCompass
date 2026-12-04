// Reports tab: choose the period and what to include, see the key figures, export to Excel, PDF or Word.
import {
  T, State, save, Calc, Advisor, ChartData, pln, rate, fmtDate, parseDate, monthName, monthStart, addMonths, addDays, today, isoDate,
  ONE_TIME, RECEIVED, currentName, savingsRateText, goalSaved, moduleOn, license, categoryIcon, validDate,
} from "./core.js";
import { esc, card, heading, hint, row, button, toast, alertBox, download, stamp } from "./ui.js";
import { App, requirePro } from "./app.js";
import { monthBars, donut, savingsChart } from "./charts.js";
import { savingsData } from "./savings-check.js";
import { ovTrend } from "./ov-charts.js";
import { IC, goAttr } from "./page-head.js";

const D = () => State.data;
// MC-RELEASE-01 (FR-03): an amount that is not known is never 0 and never a number: it is the word "unknown", on screen and in every file
const known = v => typeof v === "number" && Number.isFinite(v);
const round = v => known(v) ? Math.round(v * 100) / 100 : T("unknown");
const PERIODS = [["thisMonth", "This month"], ["lastMonth", "Last month"], ["last3", "Last 3 months"], ["last12", "Last 12 months"], ["thisYear", "This year"], ["all", "Everything"], ["custom", "Own dates"]];
const opts = () => {
  const s = D().Settings;
  // Defaults filled in place: every part of the page changes the same saved object
  const o = s.Report || (s.Report = {});
  for (const [k, v] of Object.entries({ period: "last3", from: "", to: "", skip: [] })) if (o[k] === undefined) o[k] = Array.isArray(v) ? [] : v;
  return o;
};

/** The chosen period: { from, to, until } as dates (to = end of that day, never after today; until = how far planned payments are listed). A period that
 *  lies completely in the future has "future: true": it holds planned payments only. */
export function reportRange(o = opts()) {
  const t = today(), m0 = monthStart(t), end = d => new Date(d.getFullYear(), d.getMonth(), d.getDate(), 23, 59, 59), mEnd = end(addDays(addMonths(m0, 1), -1));
  switch (o.period) {
    case "thisMonth": return { from: m0, to: end(t), until: mEnd };
    case "lastMonth": { const e = end(addDays(m0, -1)); return { from: addMonths(m0, -1), to: e, until: e }; }
    case "last12": return { from: addMonths(m0, -11), to: end(t), until: mEnd };
    case "thisYear": return { from: new Date(t.getFullYear(), 0, 1), to: end(t), until: mEnd };
    case "all": return { from: firstKnown(D()) || m0, to: end(t), until: mEnd };
    case "custom": {
      const f0 = o.from ? parseDate(o.from) : addMonths(m0, -2), f = isNaN(f0) ? addMonths(m0, -2) : f0, e0 = o.to ? parseDate(o.to) : t, e = isNaN(e0) ? t : e0 < f ? f : e0;
      return f > t ? { from: f, to: end(e), until: end(e), future: true } : { from: f, to: end(e > t ? t : e), until: end(e) };
    }
    default: return { from: addMonths(m0, -2), to: end(t), until: mEnd };
  }
}
const inRange = (x, r) => { const d = parseDate(x); return d && d >= r.from && d <= r.to; };
/** "Everything": from the month of the oldest thing that is known: an entry, or the first payment of regular income or of a regular payment. */
function firstKnown(d) {
  const dates = [ChartData.firstDate(d), ...[...d.Incomes.filter(i => i.Active), ...(moduleOn("calendar") ? (d.Recurring || []).filter(r => r.Active !== false) : [])].map(x => x.StartDate && validDate(x.StartDate) ? parseDate(x.StartDate) : validDate(x.Date) ? parseDate(x.Date) : null)].filter(x => x && x <= today());
  return dates.length ? monthStart(new Date(Math.min(...dates))) : null;
}
const flowsOf = r => Calc.periodFlows(D(), r.from, r.to, r.until);
/** Why an amount is not known, for the notice and the report. */
const unknownName = x => `${x.name} (${fmtDate(x.date)}${x.planned && x.entry?.Currency && Calc.rateMissing(x.entry.Currency, D().Settings) ? ", " + T("no exchange rate for {0}", x.entry.Currency) : ""})`;
const unknownNames = f => [...new Set(f.unknown.map(x => x.planned ? x.name + (x.entry?.Currency && Calc.rateMissing(x.entry.Currency, D().Settings) ? ` (${T("no exchange rate for {0}", x.entry.Currency)})` : "") : unknownName(x)))];
/** "empty-profile", "empty-period", "incomplete" (an amount is unknown) or "ok". */
export function reportState(f = flowsOf(reportRange()), d = D()) {
  if (f.unknown.length) return "incomplete";
  if (f.rows.length) return "ok";
  return ["Incomes", "Expenses", "Received", "Transfers", "Holdings", "Loans", "Recurring", "Investments"].some(k => (d[k] || []).length) ? "empty-period" : "empty-profile";
}

/** Every part of the report for the period: [key, title, rows (first row = column names)]; null when there is nothing for it. */
export function reportSections(r = reportRange()) {
  const d = D(), s = d.Settings, f = flowsOf(r), months = f.months, inflow = f.inflow, outflow = f.outflow, none = !f.rows.length;
  // Averages per month come from the complete calendar months of the period that have entries (a running month is not a month yet)
  const whole = months.filter(m => m.whole), n = whole.length, per = key => n ? round(whole.reduce((a, m) => a + m[key], 0) / n) : "–";
  const flow = v => none ? T("no entries") : round(v), sum = (list, dir) => list.filter(x => x.dir === dir).reduce((a, x) => a + x.amount, 0), bal = inflow - outflow;
  const p = Calc.portfolio(d), em = Calc.emergency(s);
  const summary = [[T("Item"), T("Value")],
    [T("Period"), `${fmtDate(r.from)} – ${fmtDate(r.to)} (${months.length} ${T("months")})`],
    [T("Months with entries"), T("{0} of {1}", months.filter(m => m.recorded).length, months.length)],
    ...(f.since && f.since > f.from && !r.future ? [[T("Entries begin on"), fmtDate(f.since)]] : []),
    [T("Inflows in this period"), flow(inflow)], ["   " + T("recorded"), flow(f.recordedIn)], ["   " + T("planned and due, no entry yet"), flow(f.plannedIn)],
    [T("Outflows in this period"), flow(outflow)], ["   " + T("recorded"), flow(f.recordedOut)], ["   " + T("planned and due, no entry yet"), flow(f.plannedOut)],
    [T("Balance"), flow(bal)],
    ...(f.unknown.length ? [[T("Amounts that are not known"), unknownNames(f).join("; ")]] : []),
    ...(f.upcoming.length ? [[T("Still planned until {0}: inflows (not included above)", fmtDate(f.until)), round(sum(f.upcoming, "in"))], [T("Still planned until {0}: outflows (not included above)", fmtDate(f.until)), round(sum(f.upcoming, "out"))]] : []),
    [T("Complete months used for the averages"), n],
    [T("Inflows per month (average)"), per("income")], [T("Outflows per month (average)"), per("expenses")],
    [T("Savings rate"), inflow > 0 && known(bal) ? savingsRateText(bal, inflow) : "–"],
    [T("Savings today"), round(p.total)], [T("Secure savings (bank, cash)"), round(p.safe)], [T("Investments at risk (crypto, securities)"), round(p.risky)],
    [T("Emergency fund covered"), em.target > 0 && known(p.safe) ? Math.round(Math.min(1, p.safe / em.target) * 100) + "%" : "–"]];
  const monthly = [[T("Month"), T("Inflows"), T("of which planned"), T("Outflows"), T("of which planned"), T("Balance")], ...months.map(m => m.items ? [monthName(m.start), round(m.income), round(m.plannedIn), round(m.expenses), round(m.plannedOut), round(m.income - m.expenses)]
    : [monthName(m.start), T("no entries"), "", T("no entries"), "", ""])];
  const exp = d.Expenses.filter(e => inRange(e.Date, r)).sort((a, b) => parseDate(b.Date) - parseDate(a.Date));
  // One row per category: recorded and planned apart. The Total column adds up to "Outflows in this period".
  const byCat = new Map(), wholeKeys = new Set(whole.map(m => +m.start));
  for (const x of f.rows.filter(x => x.dir === "out")) { const c = byCat.get(x.category) || { rec: 0, plan: 0, avg: 0 }; c[x.planned ? "plan" : "rec"] += x.amount; if (wholeKeys.has(+monthStart(x.date))) c.avg += x.amount; byCat.set(x.category, c); }
  const tot = c => c.rec + c.plan;
  const cats = [[T("Category"), T("Recorded"), T("Planned, no entry yet"), T("Total"), T("Per month"), T("Share")], ...[...byCat.entries()].sort((a, b) => (known(tot(b[1])) ? tot(b[1]) : Infinity) - (known(tot(a[1])) ? tot(a[1]) : Infinity))
    .map(([c, v]) => [(categoryIcon(c) ? categoryIcon(c) + " " : "") + T(c), round(v.rec), round(v.plan), round(tot(v)), n ? round(v.avg / n) : "–", known(outflow) && outflow > 0 ? Math.round(tot(v) / outflow * 100) + "%" : "–"])];
  const planRow = x => [fmtDate(x.date), x.name, x.dir === "in" ? T("Inflows") : T("Outflows"), x.dir === "in" ? "" : T(x.category), round(x.amount)], planHead = [T("Date"), T("Name"), T("Type"), T("Category"), T("Amount (zł)")];
  const planned = [planHead, ...f.rows.filter(x => x.planned).map(planRow)], upcoming = [planHead, ...f.upcoming.map(planRow)];
  const expenses = [[T("Date"), T("Category"), T("Description"), T("Amount (zł)"), T("Essential")], ...exp.map(e => [fmtDate(e.Date), T(e.Category), e.Description || "", known(e.Amount) ? e.Amount : round(e.Amount), e.Essential ? T("Yes") : T("No")])];
  const kindName = k => k === RECEIVED.salary ? T("Salary (regular pay)") : k === RECEIVED.none ? T("Not income") : T("Extra income (this month)");
  const rec = d.Received.filter(x => inRange(x.Date, r)).sort((a, b) => parseDate(b.Date) - parseDate(a.Date));
  const received = [[T("Date"), T("Description"), T("Counts as"), T("Amount (zł)")], ...rec.map(x => [fmtDate(x.Date), x.Description || "", kindName(x.Kind), known(x.Amount) ? x.Amount : round(x.Amount)])];
  const tr = (d.Transfers || []).filter(t => (t.Amount > 0 || Number.isNaN(t.Amount)) && !t.Back && inRange(t.Date, r)).sort((a, b) => parseDate(b.Date) - parseDate(a.Date));
  const transfers = [[T("Date"), T("Description"), T("Amount (zł)")], ...tr.map(t => [fmtDate(t.Date), t.Description || "", known(t.Amount) ? t.Amount : round(t.Amount)])];
  const income = [[T("Name"), T("Type"), T("How often"), T("Per month (zł)"), T("Active")], ...d.Incomes.map(i => [i.Name, T(i.Type), T(i.Frequency), i.Frequency === ONE_TIME ? T("one-time") : round(Calc.monthlyPln(i, s)), i.Active ? T("Yes") : T("No")])];
  const holdings = [[T("Name"), T("Where"), T("In złoty"), T("Interest rate"), T("Safe"), T("Term ends (maturity)")], ...d.Holdings.map(h => [h.Name, T(h.Place), round(Calc.toPln(h.Amount, h.Currency, s)), Number.isNaN(h.RatePercent) ? T("unknown") : (h.RatePercent || 0) + "%", h.Safe ? T("Yes") : T("No"), validDate(h.MaturityDate) ? fmtDate(h.MaturityDate) : ""])];
  const checks = [[T("Statement"), T("Period"), T("Closing balance"), T("Gross interest"), T("Withholding tax (Belka, 19%)"), T("Fees & charges"), T("Net rate p.a. (after tax and fees)")],
    ...(d.SavingsChecks || []).map(c => [c.Name, `${fmtDate(c.From)} – ${fmtDate(c.To)}`, c.Closing, c.Interest, c.Tax, c.Fees, rate(c.Net)])];
  const offers = [[T("Name"), T("Real yearly rate after tax"), T("You keep")], ...d.Offers.map(o => ({ o, x: Calc.savings(o) })).sort((a, b) => b.x.net - a.x.net).map(({ o, x }) => [o.Name, rate(x.effective || 0), round(x.net)])];
  const loans = [[T("Name"), T("Remaining"), T("Monthly payment"), T("Interest rate")], ...d.Loans.map(l => [l.Name, round(l.Remaining ?? 0), round(l.MonthlyPayment ?? 0), Number.isNaN(l.RatePercent) ? T("unknown") : (l.RatePercent || 0) + "%"])];
  const budget = [[T("Category"), T("Limit per month (zł)")], ...d.Budgets.filter(b => b.MonthlyLimit > 0).map(b => [T(b.Category), round(b.MonthlyLimit)])];
  const goals = [[T("Goal"), T("Goal amount (zł)"), T("Already saved"), T("Reach it by")], ...d.Goals.map(g => [g.Name, round(g.Target), round(goalSaved(g, d)), fmtDate(g.TargetDate)])];
  const plan = [[T("Step"), T("Details"), T("Worth per year")], ...Advisor.analyse(d).map(a => [a.title, a.text, a.benefit > 0 ? round(a.benefit) : ""])];
  return [
    ["summary", T("Summary"), summary], ["monthly", T("Monthly totals"), monthly], ["categories", T("Outflows by category"), cats],
    ["planned", T("Planned payments due in this period (no entry yet)"), planned], ["upcoming", T("Still planned (not included in the totals)"), upcoming],
    ["expenses", T("All outflows"), expenses], ["received", T("Imported inflows"), received], ["transfers", T("Moved to your own accounts"), transfers],
    ["income", T("Your income sources"), income], ["savings", T("Accounts & holdings"), holdings], ["checks", T("Statement analyses"), checks],
    ["offers", T("Compare offers"), offers],
    ...(moduleOn("loans") ? [["loans", T("Loans & debts"), loans]] : []),
    ...(moduleOn("budget") ? [["budget", T("Budget plan"), budget], ["goals", T("Savings goals"), goals]] : []),
    ["plan", T("Your personal plan"), plan],
  ];
}
const chosen = () => { const o = opts(); return reportSections().filter(([k, , rows]) => !o.skip.includes(k) && rows.length > 1); };
const wantCharts = () => !opts().skip.includes("charts");

// ---------- diagrams (PDF and Word) ----------
// Drawn with the app's charts, in light print colours. Word gets them as pictures inside the file.
const PALETTE = ["#2563EB", "#F97316", "#16A34A", "#DB2777", "#CA8A04", "#7C3AED", "#9CA3AF"];
function printable(svg, w, h, axisPx = 11) {
  let s = svg.split("var(--grid)").join("#E5E7EB").split("var(--card)").join("#FFFFFF").split("var(--primary)").join("#0F766E");
  s = s.replace(/<svg ([^>]*)>/, (m, at) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" ${at.replace(/\s(width|height)="[^"]*"/g, "")}>`).replace(/(<svg[^>]*>)/,
    `$1<style>.axis{font:${axisPx}px Segoe UI,Arial,sans-serif;fill:#6B7280}.donut-top{font:800 15px Segoe UI,Arial,sans-serif;fill:#111827}.donut-bottom{font:11px Segoe UI,Arial,sans-serif;fill:#6B7280}</style>`);
  return s.replace(/<title>[\s\S]*?<\/title>/g, "");
}
/** The diagrams for the period: [{ title, svg, w, h, legend }] */
export function reportCharts(r = reportRange()) {
  const d = D(), out = [];
  const f = flowsOf(r), months = f.months;
  const axis = v => v >= 1000 ? +(v / 1000).toFixed(1) + "k" : String(Math.round(v));
  if (months.some(m => m.income || m.expenses))
    out.push({ part: "monthly", title: T("Inflows and outflows per month"), w: 560, h: 220, svg: monthBars(months, axis, pln, [T("Inflows"), T("Outflows")]),
      legend: [[T("Inflows"), "#2E9E5B"], [T("Outflows"), "#C81E26"]] });
  const by = new Map(); for (const x of f.rows.filter(x => x.dir === "out")) by.set(x.category, (by.get(x.category) || 0) + x.amount);
  const cats = [...by.entries()].sort((a, b) => b[1] - a[1]), total = cats.reduce((a, c) => a + c[1], 0);
  if (total > 0) {
    const top = cats.slice(0, 6).map(([c, v], i) => ({ label: T(c), value: v, color: PALETTE[i], text: pln(v) }));
    const rest = cats.slice(6).reduce((a, c) => a + c[1], 0); if (rest > 0) top.push({ label: T("Everything else"), value: rest, color: PALETTE[6], text: pln(rest) });
    out.push({ part: "categories", title: T("Outflows by category"), w: 220, h: 220, svg: donut(top, pln(total), T("in this period"), 220),
      legend: top.map(x => [`${x.label}: ${x.text} (${Math.round(x.value / total * 100)}%)`, x.color]) });
  }
  const sv = savingsData(d, 0);
  if (sv) {
    const idx = sv.months.map((m, i) => i).filter(i => sv.months[i] >= monthStart(r.from) && sv.months[i] <= r.to);
    if (idx.length) {
      const labels = idx.map(i => sv.months[i].toLocaleDateString(undefined, { month: "short", year: "2-digit" }));
      const lines = [{ key: "t", label: T("Total balance"), color: "#0F766E", values: idx.map(i => sv.total[i]), main: true },
        ...(sv.accounts.length > 1 ? sv.accounts.map(a => ({ ...a, values: idx.map(i => a.values[i]) })) : [])];
      out.push({ part: "savings", title: T("Savings balance"), w: 700, h: 230, axis: 17, svg: savingsChart(labels, lines, [], axis, pln, new Set()),
        legend: lines.map(l => [l.label, l.color]) });
    }
  }
  return out.map(c => ({ ...c, svg: printable(c.svg, c.w, c.h, c.axis) }));
}
/** A diagram as a PNG picture (base64), for Word. */
function toPng(c) {
  return new Promise((res, rej) => {
    const img = new Image(), k = 2;
    img.onload = () => { const cv = document.createElement("canvas"); cv.width = c.w * k; cv.height = c.h * k;
      const g = cv.getContext("2d"); g.fillStyle = "#fff"; g.fillRect(0, 0, cv.width, cv.height); g.drawImage(img, 0, 0, cv.width, cv.height);
      res(cv.toDataURL("image/png").split(",")[1]); };
    img.onerror = () => rej(new Error("chart"));
    img.src = "data:image/svg+xml;charset=utf-8," + encodeURIComponent(c.svg);
  });
}
/** The lines under the title of a file: the same period as on the screen, and what is missing. */
function fileNotes(r) {
  const f = flowsOf(r), st = reportState(f), out = [];
  if (st === "empty-profile" || st === "empty-period") out.push(T("There are no entries in this period. This does not mean that nothing was earned or spent."));
  if (st === "incomplete") out.push(T("Incomplete: {0} amount(s) are not known, so the totals that depend on them are shown as “unknown”: {1}", f.unknown.length, unknownNames(f).join("; ")));
  if (f.rows.some(x => x.planned)) out.push(T("Planned payments are regular payments and income that were due in the period but have no entry of their own. They are shown separately."));
  return out;
}
const legendHtml = c => `<p class="lg">${c.legend.map(([l, col]) => `<span><b style="color:${col}">■</b> ${esc(l)}</span>`).join(" ")}</p>`;

// ---------- files ----------
function reportHtml(forWord = false, pics = null) {
  const r = reportRange(), parts = chosen();
  const charts = wantCharts() ? reportCharts(r) : [];
  // Each diagram right under the part it belongs to – only for parts you chose
  const chartsOf = k => charts.filter(c => c.part === k).map(c => `<h3>${esc(c.title)}</h3><div class="ch">${c.svg}</div>` + legendHtml(c)).join("");
  const table = rows => `<table><tr>${rows[0].map(h => `<th>${esc(h)}</th>`).join("")}</tr>${rows.slice(1).map(x => `<tr>${x.map(c => `<td>${esc(typeof c === "number" ? pln(c) : c)}</td>`).join("")}</tr>`).join("")}</table>`;
  return `<!doctype html><html><head><meta charset="utf-8"><title>${esc(T("MoneyCompass report"))}</title><style>
    *{-webkit-print-color-adjust:exact;print-color-adjust:exact}body{font-family:Segoe UI,Arial,sans-serif;color:#111827;margin:24px}h1{color:#0F766E;margin:0}h2{color:#0F766E;margin-top:28px;font-size:18px}
    table{border-collapse:collapse;width:100%;font-size:12px;margin-top:6px}th{background:#0F766E;color:#fff;text-align:left;padding:5px}td{border-bottom:1px solid #E5E7EB;padding:5px;vertical-align:top}
    .muted{color:#6B7280;font-size:12px}h3{font-size:14px;margin:16px 0 4px;color:#111827}.ch svg{max-width:100%;height:auto}
    .lg{font-size:11px;color:#374151}.lg span{margin-right:12px;white-space:nowrap}.lg i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:4px;vertical-align:middle}${forWord ? "" : "@media print{h2{break-after:avoid}table{break-inside:auto}tr{break-inside:avoid}}"}</style></head><body>
    <h1>${esc(T("MoneyCompass report"))}</h1><p class="muted">${esc(T("Created on {0}", fmtDate(new Date())))} · ${esc(currentName())} · ${esc(fmtDate(r.from) + " – " + fmtDate(r.to))}</p>
    ${fileNotes(r).map(x => `<p class="muted"><b>${esc(x)}</b></p>`).join("")}
    ${parts.map(([k, title, rows]) => `<h2>${esc(title)}</h2>${table(rows)}` + chartsOf(k)).join("")}
    <p class="muted">${esc(T("These suggestions are calculated from what you entered and are estimates. They are not financial, investment or tax advice."))}</p></body></html>`;
}
function printReport() {
  const w = window.open("", "_blank");
  if (!w) { alertBox(T("Export report"), T("Please allow pop-up windows for this page.")); return false; }
  w.document.write(reportHtml()); w.document.close();
  setTimeout(() => { w.focus(); w.print(); }, 400);
  return true;
}
async function exportExcel() {
  if (!window.XLSX) await new Promise((res, rej) => {
    const sc = document.createElement("script"); sc.src = "https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js";
    sc.onload = res; sc.onerror = () => rej(new Error("Excel library could not be loaded.")); document.head.appendChild(sc);
  });
  const X = window.XLSX, wb = X.utils.book_new(), used = new Set();
  for (const [, title, rows] of chosen()) {
    let name = title.replace(/[\\/?*[\]:]/g, "").slice(0, 31); while (used.has(name)) name = name.slice(0, 29) + "2"; used.add(name);
    X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(rows), name);
  }
  X.writeFile(wb, `MoneyCompass-report-${stamp()}.xlsx`);
}
/** Word: a real .docx (Word, LibreOffice, Google Docs), tables and the diagrams as pictures. */
const loadScript = src => new Promise((res, rej) => { const sc = document.createElement("script"); sc.src = src; sc.onload = res; sc.onerror = () => rej(new Error("Word library could not be loaded.")); document.head.appendChild(sc); });
async function exportWord() {
  if (!window.docx) await loadScript("https://cdn.jsdelivr.net/npm/docx@8.5.0/build/index.umd.js");
  const X = window.docx, r = reportRange(), parts = chosen();
  const charts = wantCharts() ? reportCharts(r) : [];
  const text = (t, o = {}) => new X.TextRun({ text: String(t ?? ""), size: 18, ...o });
  const cell = (t, head) => new X.TableCell({ children: [new X.Paragraph({ children: [text(t, head ? { bold: true, color: "FFFFFF" } : {})] })],
    ...(head ? { shading: { type: X.ShadingType.CLEAR, color: "auto", fill: "0F766E" } } : {}), margins: { top: 40, bottom: 40, left: 80, right: 80 } });
  const table = rows => new X.Table({ width: { size: 100, type: X.WidthType.PERCENTAGE },
    rows: rows.map((row, n) => new X.TableRow({ tableHeader: n === 0, children: row.map(c => cell(typeof c === "number" ? pln(c) : c, n === 0)) })) });
  const h = (t, level) => new X.Paragraph({ heading: level, spacing: { before: 240, after: 80 }, children: [new X.TextRun({ text: t, color: "0F766E", bold: true })] });
  const chartBlock = {};
  for (const c of charts) {
      if (!parts.some(p => p[0] === c.part)) continue;
      let png = null; try { png = await toPng(c); } catch { /* left out */ }
      if (!png) continue;
      const scale = Math.min(1, 600 / c.w);
      (chartBlock[c.part] ||= []).push(h(c.title, X.HeadingLevel.HEADING_3),
        new X.Paragraph({ children: [new X.ImageRun({ data: Uint8Array.from(atob(png), ch => ch.charCodeAt(0)), transformation: { width: Math.round(c.w * scale), height: Math.round(c.h * scale) } })] }),
        new X.Paragraph({ children: c.legend.flatMap(([l, col], i) => [text((i ? "     " : "") + "■ ", { color: col.replace("#", ""), size: 16 }), text(l, { color: "374151", size: 16 })]) }));
  }
  const body = [
    new X.Paragraph({ heading: X.HeadingLevel.TITLE, children: [new X.TextRun({ text: T("MoneyCompass report"), color: "0F766E", bold: true })] }),
    new X.Paragraph({ children: [text(`${T("Created on {0}", fmtDate(new Date()))} · ${currentName()} · ${fmtDate(r.from)} – ${fmtDate(r.to)}`, { color: "6B7280" })] }),
  ];
  for (const x of fileNotes(r)) body.push(new X.Paragraph({ spacing: { before: 120 }, children: [text(x, { bold: true, color: "6B7280" })] }));
  for (const [k, title, rows] of parts) body.push(h(title, X.HeadingLevel.HEADING_2), table(rows), ...(chartBlock[k] || []));
  body.push(new X.Paragraph({ spacing: { before: 240 }, children: [text(T("These suggestions are calculated from what you entered and are estimates. They are not financial, investment or tax advice."), { color: "6B7280", size: 16 })] }));
  const doc = new X.Document({ creator: "MoneyCompass", title: T("MoneyCompass report"), styles: { default: { document: { run: { font: "Segoe UI" } } } }, sections: [{ children: body }] });
  download(`MoneyCompass-report-${stamp()}.docx`, await X.Packer.toBlob(doc));
}
export async function exportAs(f) {
  if (!(await requirePro(T("Reports")))) return;
  if (!chosen().length) { toast(T("Choose at least one part of the report."), "bad"); return; }
  try {
    if (f === "xlsx") await exportExcel();
    else if (f === "pdf") { if (!printReport()) return; }
    else await exportWord();
    toast(T("Report saved"));
  } catch (e) { alertBox(T("Export report"), T("The report could not be created.") + "\n" + e.message); }
}

// ---------- the tab ----------
export const Reports = {
  route: "reports", title: "Reports",
  render(el) {
    if (!license.isPro) {
      el.innerHTML = `<div class="grid">${card(heading(T("Reports are part of MoneyCompass Pro"), "🔒") +
        hint(T("Choose any period, pick what to include – summary, monthly totals, outflows by category, savings, loans, budget and more – with diagrams, and export to Excel, PDF or Word.")) +
        `<div class="buttons">${button(esc(T("Enter license key")), "rep-pro", "main")}</div>`, "wide")}</div>`;
      el.querySelector('[data-action="rep-pro"]').onclick = () => App.openProfile();
      return;
    }
    const o = opts(), r = reportRange(o), all = reportSections(r), lock = "";
    const f = flowsOf(r), state = reportState(f), d = D(), months = f.months, inflow = f.inflow, outflow = f.outflow, balance = inflow - outflow, none = !f.rows.length;
    const money = v => none ? "–" : pln(v), rateTxt = inflow > 0 && known(balance) ? savingsRateText(balance, inflow) : "–";
    const byCat = new Map(); f.rows.filter(x => x.dir === "out").forEach(x => byCat.set(x.category, (byCat.get(x.category) || 0) + x.amount));
    const big = [...byCat.values()].every(known) ? [...byCat.entries()].sort((x, y) => y[1] - x[1])[0] : null;
    const em = Calc.emergency(d.Settings), pf = Calc.portfolio(d), cover = em.target > 0 && known(pf.safe) ? Math.round(Math.min(1, pf.safe / em.target) * 100) : null;
    // Rated only when both sides are known: no income, nothing recorded or an unknown amount gives no rating
    const sr = balance / inflow, rated = state === "ok" && inflow > 0 && outflow > 0 && known(sr), health = !rated ? "–" : sr >= 0.2 ? T("Strong") : sr >= 0.1 ? T("Good") : sr >= 0 ? T("Fair") : T("Weak");
    const done = months.filter(m => m.whole), half = done.length > 1 ? done.slice(-1)[0] : null, prevm = done.length > 1 ? done.slice(-2)[0] : null, gap = m => m.income - m.expenses;
    const insights = state !== "ok" ? [] : [
      prevm && known(gap(half)) && known(gap(prevm)) && gap(prevm) !== 0 ? (gap(half) >= gap(prevm) ? T("In {0} more was left than in {1}", monthName(half.start), monthName(prevm.start)) : T("In {0} less was left than in {1}", monthName(half.start), monthName(prevm.start))) : null,
      inflow > 0 ? T("Savings rate: {0}", rateTxt) : null,
      cover !== null ? T("Emergency fund reached {0}%", cover) : null,
      big ? T("{0} was the largest outflow", T(big[0])) : null,
      inflow > 0 ? (balance >= 0 ? T("Financial position is positive") : T("Outflows are higher than inflows")) : null].filter(Boolean);
    const sumUp = dir => f.upcoming.filter(x => x.dir === dir).reduce((a, x) => a + x.amount, 0);
    const btnA = (act, label, cls = "second") => `<button type="button" class="btn ${cls} small" data-rep-act="${act}">${esc(label)}</button>`;
    const period = `${fmtDate(r.from)} – ${fmtDate(r.to)}`;
    // FR-11 / FR-03: say what is missing instead of showing 0,00 zł
    const notice = state === "empty-profile" || state === "empty-period" ? `<div class="nw-card rp-empty" role="status" data-report-state="${state}"><h3>${esc(state === "empty-profile" ? T("This profile has no entries yet") : T("No entries in this period"))}</h3>
        <p>${esc(T("Profile: {0}", currentName()))} · ${esc(T("Period: {0}", period))}</p>
        <p>${esc(state === "empty-profile" ? T("There is nothing to report. Add income and expenses, import a bank statement, or switch to the profile that holds your data.") : T("Nothing recorded and no planned payment falls into these dates. This does not mean that you earned or spent nothing. Choose another period below or add entries."))}</p>
        <div class="buttons">${btnA("income", T("Add income"), "main")}${btnA("expense", T("Add expense"))}${btnA("import", T("Import statement"))}${btnA("profile", T("Switch profile"))}</div></div>`
      : state === "incomplete" ? `<div class="nw-card rp-empty warn" role="status" data-report-state="incomplete"><h3>⚠ ${esc(T("This report is incomplete"))}</h3>
        <p>${esc(T("{0} amount(s) in this period are not known. Totals that depend on them are shown as “–”, not as 0.", f.unknown.length))}</p><ul>${unknownNames(f).slice(0, 8).map(x => `<li>${esc(x)}</li>`).join("")}</ul>
        <div class="buttons">${btnA("fix", T("Correct amounts…"), "main")}</div></div>` : "";
    const facts = [T("{0} of {1} months have entries", months.filter(m => m.recorded).length, months.length),
      f.since && f.since > f.from && !r.future ? T("No entries before {0}", fmtDate(f.since)) : null].filter(Boolean);
    const split = state === "ok" || state === "incomplete" ? `<div class="nw-card rp-split"><div class="nw-ch"><h3>${esc(T("Recorded and planned"))}</h3></div><table class="rate-table"><thead><tr><th></th><th>${esc(T("Recorded"))}</th><th>${esc(T("Planned, no entry yet"))}</th><th>${esc(T("Total"))}</th></tr></thead><tbody>
        <tr><td>${esc(T("Inflows"))}</td><td>${pln(f.recordedIn)}</td><td>${pln(f.plannedIn)}</td><td><b>${pln(inflow)}</b></td></tr><tr><td>${esc(T("Outflows"))}</td><td>${pln(f.recordedOut)}</td><td>${pln(f.plannedOut)}</td><td><b>${pln(outflow)}</b></td></tr></tbody></table>
        <p class="hint">${esc(T("Planned: regular income, regular payments and loan instalments that were due in this period, up to today, and have no entry of their own."))}</p></div>` : "";
    const ahead = f.upcoming.length ? `<p class="hint rp-ahead" data-report-upcoming>📅 ${esc(T("Still planned until {0}, not included: inflows {1}, outflows {2}.", fmtDate(f.until), pln(sumUp("in")), pln(sumUp("out"))))}</p>` : "";
    const si = (d, n = 28) => `<svg class="nwi" width="${n}" height="${n}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
    const okc = `<span class="nw-ok"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg></span>`;
    const kp = (l, v, ic, cls = "") => { const g = goAttr(l, "reports"); return `<div class="kpi static${g ? " clk" : ""}"${g}><span class="kpi-ic ${cls}">${ic}</span><span class="kpi-t"><span class="kpi-l">${esc(l)}</span><b>${esc(v)}</b></span></div>`; };
    const pl = k => ({ summary: 0 }[k]);
    el.innerHTML = `<div class="pg-title"><span class="pg-ic">${si('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M9 8h6M9 12h6M9 16h4"/>', 34)}</span><div><h2>${esc(T("Financial Report"))}</h2><p>${esc(T("Analyze financial performance and generate professional reports."))}</p></div>
        <button class="btn main rp-gen" data-f="pdf">${esc(T("Generate Report"))}</button></div>
      ${notice}
      <div class="ov-kpis">${kp(T("Total Income"), money(inflow), si('<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/>', 26), "in")}${kp(T("Total Expenses"), money(outflow), si('<rect x="3" y="5" width="18" height="14" rx="3"/><path d="M3 10h18M7 15h3"/>', 26), "out")}${kp(T("Net Balance"), money(balance), si(IC.trend, 26), "left")}${kp(T("Savings Rate"), rateTxt, si('<circle cx="12" cy="12" r="9"/><path d="M12 3v9h9"/>', 26), "rate")}</div>
      <div class="rp-sum nw-card"><span class="rp-si">${si(IC.bars, 44)}</span><div class="rp-st"><h3>${esc(T("Financial Summary"))}</h3><small>${esc(fmtDate(r.from))} – ${esc(fmtDate(r.to))}</small></div>
        <div><small>${esc(T("Inflows"))}</small><b class="good">${esc(money(inflow))}</b></div><div><small>${esc(T("Outflows"))}</small><b>${esc(money(outflow))}</b></div>
        <div class="rp-net"><small>${esc(T("Net Savings"))}</small><b>${esc(money(balance))}</b></div><div><small>${esc(T("Largest Expense"))}</small><b>${esc(big ? T(big[0]) : "–")}</b></div><div><small>${esc(T("Financial Health"))}</small><b class="${rated && sr >= 0 ? "good" : ""}">${esc(health)}</b></div></div>
      ${ahead}${split}
      <div class="rp-row">
        <div class="nw-card rp-prev"><div class="nw-ch"><span class="rp-si i-table">${si(IC.eye, 24)}</span><h3>${esc(T("Report Preview"))}</h3><span class="rp-leg"><i style="background:#22E39A"></i>${esc(T("Income"))} <i style="background:#FF4D5E"></i>${esc(T("Expenses"))} <i style="background:#3B9BFF"></i>${esc(T("Savings"))}</span></div>${!none ? ovTrend(months, ["#22E39A", "#FF4D5E", "#3B9BFF"]) : `<p class="hint">${esc(T("Nothing for this period."))}</p>`}</div>
        <div class="nw-card"><div class="nw-ch"><span class="rp-si i-bulb">${si(IC.bulb, 24)}</span><h3>${esc(T("Report Insights"))}</h3></div><ul class="nw-ul">${insights.map(x => `<li>${okc}<span>${esc(x)}</span></li>`).join("") || `<li class="hint">–</li>`}</ul></div>
        <div class="nw-card"><div class="nw-ch"><span class="rp-si i-table">${si(IC.calx, 24)}</span><h3>${esc(T("Period Selection"))}</h3></div><div class="rp-per">${PERIODS.map(([k, l]) => `<button class="rp-radio${o.period === k ? " on" : ""}" data-period="${k}"><i></i>${esc(T(l))}</button>`).join("")}</div>
          <div class="rp-range"><small>${esc(T("Report covers"))}</small><b>${esc(fmtDate(r.from))} – ${esc(fmtDate(r.to))}</b>${facts.map(x => `<small>${esc(x)}</small>`).join("")}</div>
          ${o.period === "custom" ? `<div class="two"><label class="field"><span>${esc(T("From"))}</span><input type="date" name="rfrom" value="${isoDate(r.from).slice(0, 10)}"></label>
          <label class="field"><span>${esc(T("To"))}</span><input type="date" name="rto" value="${isoDate(r.until).slice(0, 10)}"></label></div>` : ""}</div></div>
      <div class="rp-row2">
        <div class="nw-card"><div class="nw-ch"><span class="rp-si i-table">${si(IC.docs, 24)}</span><h3>${esc(T("Report Contents"))}</h3></div>
        <div class="rp-parts">${(() => { const n = reportCharts(r).filter(c => !o.skip.includes(c.part)).length;
          return `<label class="check${n ? "" : " off"}"><input type="checkbox" data-part="charts"${!o.skip.includes("charts") && n ? " checked" : ""}${n ? "" : " disabled"}><span><em>${esc(T("With diagrams (PDF and Word)"))}</em><small class="hint">${n || "–"}</small></span></label>`; })()}${all.map(([k, title, rows]) => { const n = rows.length - 1, empty = n < 1;
          return `<label class="check${empty ? " off" : ""}"><input type="checkbox" data-part="${k}"${!o.skip.includes(k) && !empty ? " checked" : ""}${empty ? " disabled" : ""}><span><em>${esc(title)}</em><small class="hint">${empty ? "–" : n}</small></span></label>`; }).join("")}</div>
        <div class="buttons"><button class="btn second small" data-all="1">${esc(T("All"))}</button><button class="btn second small" data-all="0">${esc(T("None"))}</button></div></div>
        <div class="nw-card"><div class="nw-ch"><span class="rp-si i-table">${si(IC.dl, 24)}</span><h3>${esc(T("Export Formats"))}</h3></div><div class="rp-fmt">
          <button data-f="xlsx" class="fx"><b class="ff">X</b>${esc(T("Excel (.xlsx)"))}</button><button data-f="pdf" class="fp"><b class="ff">PDF</b>${esc(T("PDF"))}</button><button data-f="doc" class="fw"><b class="ff">W</b>${esc(T("Word (.docx)"))}</button></div>
          <div class="rp-meta"><div><small>${esc(T("Sections included"))}</small><b>${esc(T("{0} of {1}", all.filter(([k, , rows]) => rows.length > 1 && !o.skip.includes(k)).length, all.filter(([, , rows]) => rows.length > 1).length))}</b></div></div>
          <p class="hint">${esc(T("PDF and Word include the diagrams; Excel has the tables."))}</p>
          <p class="hint">${esc(T("Each export is a new file with date and time, so older reports are kept."))}</p></div></div>
      <div class="grid">
      ${card(`<div class="nw-ch"><span class="rp-si i-table">${si(IC.table, 24)}</span><h3>${esc(T("Monthly Overview"))}</h3></div>` + (() => { const m = all.find(x => x[0] === "monthly")[2];
        return m.length > 1 ? `<table class="rate-table"><thead><tr>${m[0].map(h => `<th>${esc(h)}</th>`).join("")}</tr></thead><tbody>${m.slice(1).reverse().map(x => `<tr><td>${esc(x[0])}</td>${x.slice(1, 5).map(c => `<td>${esc(typeof c === "number" ? pln(c) : c)}</td>`).join("")}<td class="${x[5] < 0 ? "bad" : "good"}">${esc(typeof x[5] === "number" ? pln(x[5]) : x[5])}</td></tr>`).join("")}</tbody></table>` : hint(T("No data in this period."));
      })(), "wide")}
    </div>`;
    el.querySelectorAll("[data-period]").forEach(b => b.onclick = () => { o.period = b.dataset.period; save(); App.refresh(); });
    el.querySelectorAll('[name="rfrom"], [name="rto"]').forEach(i => i.onchange = () => { o.from = el.querySelector('[name="rfrom"]').value; o.to = el.querySelector('[name="rto"]').value; save(); App.refresh(); });
    el.querySelectorAll("[data-part]").forEach(c => c.onchange = () => {
      const set = new Set(o.skip); c.checked ? set.delete(c.dataset.part) : set.add(c.dataset.part); o.skip = [...set]; save(); App.refresh();
    });
    el.querySelectorAll("[data-all]").forEach(b => b.onclick = () => { o.skip = b.dataset.all === "1" ? [] : [...all.map(x => x[0]), "charts"]; save(); App.refresh(); });
    el.querySelectorAll("[data-f]").forEach(b => b.onclick = () => exportAs(b.dataset.f));
    const acts = { income: () => App.addIncome(), expense: () => App.addExpense(), import: () => App.openImport(), profile: () => App.openProfile(), fix: () => App.openAmountFix() };
    el.querySelectorAll("[data-rep-act]").forEach(b => b.onclick = () => acts[b.dataset.repAct]());
  },
};

/** Used by the Export window: set period, parts and dates of the report. */
export function setReportOptions({ period, skip, from, to }) {
  const o = opts(); o.period = period; o.skip = skip; if (from) o.from = from; if (to) o.to = to; save();
}
export const reportKeys = () => reportSections().map(x => x[0]);
