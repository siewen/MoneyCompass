// MC-UX-01: page compositions of the Modern, Workspace and Simple interface modes.
// Nothing here calculates, stores or validates: every figure comes from the same Calc / engine functions as the Classic pages, every add/edit
// opens the page's own dialog (the existing page is rendered first and stays in the DOM, so its own buttons, forms and checks are used).
import { T, State, Calc, ChartData, pln, plain, amount, fmtDate, parseDate, today, addDays, monthName, monthStart, categoryLabel, amountsKnown, moduleOn, license, RECEIVED, freqLabel, currentRate, ONE_TIME } from "../core.js";
import { esc } from "../ui.js";
import { App } from "../app.js";
import { collectExtras } from "../engine/collect.js";
import { monthBars, progress } from "../charts.js";
import { events } from "../calendar.js";
import { overviewPeriod, openExpenseEdit, Income, showInfo } from "../pages-main.js";
import { backupInfo } from "../backup.js";
import { uiMode, navModel, hubOf, routeLabel } from "./modes.js";

const D = () => State.data;
const NA = "–";
const money = v => Number.isFinite(v) ? pln(v) : NA;
const fmtNum = v => Number.isFinite(v) ? (Math.round(v * 10) / 10).toString().replace(".", ",") : NA;   // as on the Classic pages
const monthOf = k => k ? monthName(new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1)) : "";

// ---------- the shared figures (one call, same functions and the same period as the Overview) ----------
export function figures() {
  const dAll = D(), per = Calc.scope(dAll, overviewPeriod());
  Calc.maxMonths = per.n;
  try {
    const d = per.data, income = Calc.totalIncome(d), avg = Calc.spending(d);
    const spending = avg.essential + avg.nonEssential, left = income - spending, known = amountsKnown(dAll);
    const p = Calc.portfolio(d);
    let nw = null; try { nw = collectExtras(dAll).nw; } catch (e) { console.warn(e); }
    const em = Calc.emergency(dAll.Settings);
    return {
      label: per.label, from: avg.from, to: avg.to, months: avg.monthsUsed || 0, estimate: !!avg.estimate, basis: avg.basis,
      income, spending, left, rate: income > 0 && Number.isFinite(left) ? left / income : null,
      savings: p.total, safe: p.safe, yearly: p.yearly, rateMissing: p.missing,
      net: known && nw ? nw.net : NaN, assets: known && nw ? nw.assets : NaN, debt: known && nw ? nw.liabilities : NaN, history: nw ? nw.history : [], nwChange: nw && nw.history.length >= 2 ? nw.change : null,
      loans: (dAll.Loans || []).length, target: em.target, essential: em.monthly || avg.essential || 0, known,
    };
  } finally { Calc.maxMonths = 3; }
}
/** What the "per month" figures are based on. */
export function periodText(f) {
  if (!f.months) return T("No expenses recorded yet: income is the expected monthly amount from your income sources.");
  if (f.basis === "recorded") return T("Recorded so far, not a monthly average yet · {0} – {1}", fmtDate(f.from), fmtDate(f.to));   // FR-01
  return T("Average per month · {0} ({1} – {2})", f.label, fmtDate(f.from), fmtDate(f.to)) + (f.estimate ? " · " + T("estimate: no complete month yet") : "");
}

// ---------- small shared components ----------
const kpi = (label, value, note = "", cls = "", go = "") => `<div class="ux-kpi ${cls}"${go ? ` data-ux-go="${go}" role="link" tabindex="0"` : ""}><small>${esc(label)}</small><b>${value}</b>${note ? `<span>${esc(note)}</span>` : ""}</div>`;
const section = (title, body, cls = "", extra = "") => `<section class="ux-card ${cls}"><div class="ux-card-h"><h3>${esc(title)}</h3>${extra}</div>${body}</section>`;
const btn = (label, act, cls = "") => `<button type="button" class="ux-btn ${cls}" data-ux-act="${act}">${label}</button>`;
const empty = (text, action = "") => `<div class="ux-empty"><p>${esc(text)}</p>${action}</div>`;
const incompleteNote = f => f.known ? "" : `<p class="ux-note bad" role="status">⚠ ${esc(T("Data incomplete: some stored amounts could not be read. Totals that depend on them are shown as “–” until you correct them."))} <button type="button" class="ux-link" data-ux-act="fix">${esc(T("Correct amounts…"))}</button></p>`;

/** Money in / out / left / rate: the first row of every overview. */
function summaryRow(f, simple = false) {
  const rate = f.rate === null ? NA : Math.round(f.rate * 100) + " %";
  const leftCls = Number.isFinite(f.left) ? (f.left < 0 ? "bad" : "good") : "";
  return `<div class="ux-kpis">${kpi(simple ? T("Money received") : T("Income"), money(f.income), T("per month"), "in", "income")}${kpi(simple ? T("Money spent") : T("Expenses"), money(f.spending), T("per month"), "out", "expenses")}
    ${kpi(T("Money left over"), money(f.left), T("income − expenses, not your account balance"), leftCls)}${simple ? "" : kpi(T("Savings rate"), rate, f.rate === null ? T("needs income") : T("of income"))}</div>
    <p class="ux-period">${esc(periodText(f))}</p>`;
}
function positionRow(f) {
  const ch = f.nwChange === null ? T("no earlier month recorded") : (f.nwChange >= 0 ? "▲ " : "▼ ") + T("{0} since {1}", money(Math.abs(f.nwChange)), monthOf(f.history[0]?.k));
  return `<div class="ux-kpis">${kpi(T("Recorded savings"), money(f.savings), f.rateMissing ? T("an exchange rate is missing") : T("all savings accounts"), "", "portfolio")}${kpi(T("Net worth"), money(f.net), ch, "", "networth")}
    ${kpi(T("Recorded debt"), money(f.debt), f.loans ? T("{0} loan(s) recorded", f.loans) : T("no loans recorded"), "", moduleOn("loans") ? "loans" : "")}</div>
    <p class="ux-period">${esc(T("Only what you recorded in MoneyCompass. Accounts or debts you did not enter are not included."))}</p>`;
}
/** Expected payments (from income sources, regular payments, repeating expenses, standing orders) – not yet paid. */
function upcoming(days = 30, max = 6) {
  let list = [];
  try { list = events(D(), today(), addDays(today(), days)).sort((a, b) => a.date - b.date).slice(0, max); } catch (e) { console.warn(e); }
  if (!list.length) return empty(T("No expected payments in the next {0} days.", days));
  return `<ul class="ux-list">${list.map(x => `<li><span class="ux-d">${esc(fmtDate(x.date))}</span><span class="ux-n">${esc(x.name || "–")}<small>${esc(x.note || "")}</small></span>${x.type === "info" ? "" : `<b class="${x.type === "in" ? "good" : x.type === "save" ? "" : "bad"}">${x.type === "in" ? "+" : x.type === "out" ? "−" : ""}${esc(money(x.amount))}</b>`}</li>`).join("")}</ul>
    <p class="ux-period">${esc(T("Expected, not yet paid: from your income sources, regular payments and repeating entries."))}</p>`;
}

// ---------- transactions: the recorded entries (expenses, money received from imports, transfers to savings) ----------
export function txRows(d = D()) {
  const rows = [];
  for (const e of d.Expenses) rows.push({ kind: "expense", id: e.Id, t: parseDate(e.Date), name: e.Description || T(e.Category), cat: e.Category, catText: categoryLabel(e.Category), amount: e.Amount, repeat: !!e.Repeat });
  for (const r of d.Received) rows.push({ kind: "received", id: r.Id, t: parseDate(r.Date), name: r.Description || T("Money received"), cat: "", catText: r.Kind === RECEIVED.none ? T("Not counted as income") : r.Kind === RECEIVED.salary ? T("Salary") : T("Extra income"), amount: r.Amount, own: !!r.Own, counted: r.Kind !== RECEIVED.none });
  for (const t of d.Transfers || []) { const h = d.Holdings.find(x => x.Id === t.HoldingId); rows.push({ kind: "transfer", id: t.Id, t: parseDate(t.Date), name: h ? h.Name : t.Description || T("Transfer to savings"), cat: "", catText: T("Transfer to savings"), amount: t.Amount }); }
  return rows.filter(r => r.t && !isNaN(r.t)).sort((a, b) => b.t - a.t);
}
const txState = new Map();   // per view: { q, kind, cat, month, limit }
export const KIND_TEXT = { expense: "Expense", received: "Money received", transfer: "Transfer" };
/** Does an entry match a search text? Every word must be in its description, category, kind or amount (MC-RELEASE-01, FR-05: also the search of the top bar). */
export function txMatches(r, q) {
  const num = Number.isFinite(r.amount) ? plain(r.amount) + " " + String(r.amount) : "", hay = [r.name, r.cat, r.catText, T(KIND_TEXT[r.kind]), num].join(" ").toLowerCase();
  return q.trim().toLowerCase().split(/\s+/).every(w => hay.includes(w));
}
function txFiltered(rows, s) {
  const q = s.q.trim();
  return rows.filter(r => (s.kind === "all" || r.kind === s.kind) && (!s.cat || r.cat === s.cat) && (!s.month || monthStart(r.t).getTime() === +s.month)
    && (!q || txMatches(r, q)));
}
/** A table (wide screens) or list (phones) of recorded entries with search and filters. kinds: which kinds this view offers. */
export function txView(key, kinds = ["expense", "received", "transfer"], { compact = false, title = "" } = {}) {
  const s = txState.get(key) || { q: "", kind: kinds.length === 1 ? kinds[0] : "all", cat: "", month: "", limit: compact ? 10 : 40 };
  txState.set(key, s);
  const rows = txRows().filter(r => kinds.includes(r.kind));
  const months = [...new Set(rows.map(r => monthStart(r.t).getTime()))].slice(0, 24);
  const cats = [...new Set(rows.filter(r => r.kind === "expense").map(r => r.cat))].sort();
  const opt = (v, l, sel) => `<option value="${esc(v)}"${String(sel) === String(v) ? " selected" : ""}>${esc(l)}</option>`;
  const filters = `<div class="ux-filters" role="search">
    <label class="ux-search"><span class="sr-only">${esc(T("Search"))}</span><input type="search" data-ux-f="q" value="${esc(s.q)}" placeholder="${esc(T("Search description or category"))}" aria-label="${esc(T("Search description or category"))}"></label>
    ${kinds.length > 1 ? `<label><span class="sr-only">${esc(T("Type"))}</span><select data-ux-f="kind" aria-label="${esc(T("Type"))}">${opt("all", T("All types"), s.kind)}${kinds.map(k => opt(k, T(KIND_TEXT[k]), s.kind)).join("")}</select></label>` : ""}
    ${cats.length && kinds.includes("expense") ? `<label><span class="sr-only">${esc(T("Category"))}</span><select data-ux-f="cat" aria-label="${esc(T("Category"))}">${opt("", T("All categories"), s.cat)}${cats.map(c => opt(c, T(c), s.cat)).join("")}</select></label>` : ""}
    <label><span class="sr-only">${esc(T("Month"))}</span><select data-ux-f="month" aria-label="${esc(T("Month"))}">${opt("", T("All months"), s.month)}${months.map(m => opt(m, monthName(new Date(m)), s.month)).join("")}</select></label></div>`;
  return `<div class="ux-tx" data-ux-tx="${esc(key)}" data-kinds="${kinds.join(",")}">${title ? `<h3>${esc(title)}</h3>` : ""}${rows.length ? filters + `<div class="ux-tx-body">${txBody(rows, s)}</div>` : empty(kinds.includes("expense") && kinds.length === 1 ? T("No expenses recorded yet.") : kinds[0] === "received" && kinds.length === 1 ? T("No received payments yet. They come from imported bank statements.") : T("No transactions recorded yet."))}</div>`;
}
function txBody(rows, s) {
  const list = txFiltered(rows, s), shown = list.slice(0, s.limit);
  if (!list.length) return empty(T("Nothing matches these filters."));
  const inSum = list.filter(r => r.kind === "received" && r.counted).reduce((a, r) => a + r.amount, 0), outSum = list.filter(r => r.kind === "expense").reduce((a, r) => a + r.amount, 0);
  const future = r => r.t > today();
  const sign = r => r.kind === "expense" ? "−" : r.kind === "received" ? "+" : "";
  const cls = r => r.kind === "expense" ? "bad" : r.kind === "received" ? (r.counted ? "good" : "") : "";
  const act = r => r.kind === "expense" ? `<button type="button" class="ux-icon" data-ux-edit="${r.id}" aria-label="${esc(T("Change {0}", r.name))}" title="${esc(T("Change"))}">✎</button>` : `<button type="button" class="ux-icon" data-ux-info="${r.kind}:${r.id}" aria-label="${esc(T("Details of {0}", r.name))}" title="${esc(T("Details"))}">ⓘ</button>`;
  return `<div class="ux-tscroll"><table class="ux-table"><caption class="sr-only">${esc(T("Recorded transactions"))}</caption><thead><tr><th scope="col">${esc(T("Date"))}</th><th scope="col">${esc(T("Description"))}</th><th scope="col">${esc(T("Category"))}</th><th scope="col" class="num">${esc(T("Amount"))}</th><th scope="col"><span class="sr-only">${esc(T("Actions"))}</span></th></tr></thead>
    <tbody>${shown.map(r => `<tr><td data-l="${esc(T("Date"))}">${esc(fmtDate(r.t))}${future(r) ? ` <em class="ux-tag">${esc(T("planned"))}</em>` : ""}</td><td data-l="${esc(T("Description"))}"><b>${esc(r.name)}</b>${r.repeat ? ` <span class="ux-tag" title="${esc(T("Repeats"))}">🔁</span>` : ""}${r.own ? ` <span class="ux-tag">${esc(T("own account"))}</span>` : ""}<small>${esc(T(KIND_TEXT[r.kind]))}</small></td><td data-l="${esc(T("Category"))}">${esc(r.catText)}</td><td class="num ${cls(r)}" data-l="${esc(T("Amount"))}">${sign(r)}${esc(money(r.amount))}</td><td class="ux-act">${act(r)}</td></tr>`).join("")}</tbody></table></div>
    <p class="ux-period">${esc(T("{0} of {1} entries shown", shown.length, list.length))} · ${esc(T("Total of the entries that match: money received {0}, expenses {1}", "+" + money(inSum), "−" + money(outSum)))}</p>
    ${list.length > shown.length ? `<button type="button" class="ux-btn ghost" data-ux-more>${esc(T("Show {0} more", Math.min(40, list.length - shown.length)))}</button>` : ""}`;
}
function bindTx(root) {
  root.querySelectorAll("[data-ux-tx]").forEach(box => {
    const key = box.dataset.uxTx, s = txState.get(key), kinds = box.dataset.kinds.split(",");
    const redraw = () => { const b = box.querySelector(".ux-tx-body"); if (b) { b.innerHTML = txBody(txRows().filter(r => kinds.includes(r.kind)), s); bindRows(b); } };
    box.querySelectorAll("[data-ux-f]").forEach(inp => inp.addEventListener(inp.tagName === "SELECT" ? "change" : "input", () => { s[inp.dataset.uxF] = inp.value; s.limit = s.limit < 40 ? s.limit : 40; redraw(); }));
    const bindRows = b => {
      b.querySelectorAll("[data-ux-edit]").forEach(x => x.onclick = () => openExpenseEdit(x.dataset.uxEdit));
      b.querySelectorAll("[data-ux-info]").forEach(x => x.onclick = () => { const [k, id] = x.dataset.uxInfo.split(":"); showInfo(k, id); });
      b.querySelector("[data-ux-more]")?.addEventListener("click", () => { s.limit += 40; redraw(); });
    };
    const b = box.querySelector(".ux-tx-body"); if (b) bindRows(b);
  });
}

// ---------- actions shared by the panels (each one runs the existing feature) ----------
const clickIn = sel => { const x = document.querySelector("#page " + sel); if (x) { x.click(); return true; } return false; };
export const ACTIONS = {
  "add-income": () => { App.go("income"); clickIn('[data-action="inc-add"]'); },
  "add-expense": () => { App.go("expenses"); clickIn('[data-action="ex-add"]'); },
  "import": () => document.querySelector('[data-act="import"]')?.click(),
  "income-sources": () => { App.go("income"); clickIn('[data-action="inc-src"]'); },
  "imported-income": () => { App.go("income"); clickIn('[data-action="inc-imp"]'); },
  "em-target": () => { App.go("emergency"); clickIn('[data-action="em-manage"]'); },
  "add-saving": () => { App.go("portfolio"); const c = document.querySelector("#page .sv-add"); if (c) { c.closest("details")?.setAttribute("open", ""); c.scrollIntoView({ block: "center" }); c.querySelector("input")?.focus(); } },
  "add-loan": () => { App.go("loans"); clickIn('[data-action="l-new"]'); },
  "budget-new": () => { App.go("budget"); clickIn('[data-action="b-new"]') || clickIn('[data-action="b-limits"]'); },
  "fix": () => clickIn('[data-action="fix-amounts"]') || document.querySelector("[data-fix-amounts]")?.click(),
  "export": () => document.querySelector('[data-act="export"]')?.click(),
  "settings": () => App.openOptions(),
};
function bindActions(root) {
  root.querySelectorAll("[data-ux-act]").forEach(b => b.addEventListener("click", ev => { ev.preventDefault(); ev.stopPropagation(); ACTIONS[b.dataset.uxAct]?.(); }));
  root.querySelectorAll("[data-ux-inc]").forEach(b => b.addEventListener("click", () => Income.editEntry?.(b.dataset.uxInc)));
  root.querySelectorAll("[data-ux-go]").forEach(x => {
    const go = () => App.go(x.dataset.uxGo);
    x.addEventListener("click", go); x.addEventListener("keydown", e => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); go(); } });
  });
}

// ---------- moving the existing page content behind a "more details" section ----------
const moreOpen = new Map();
function wrapExisting(el, route, label, open = false) {
  const kids = [...el.childNodes];
  if (!kids.length) return null;
  const det = document.createElement("details"); det.className = "ux-more"; det.dataset.uxMore = route;
  det.open = moreOpen.has(route) ? moreOpen.get(route) : open;
  const sum = document.createElement("summary"); sum.textContent = label; det.append(sum);
  const body = document.createElement("div"); body.className = "ux-more-body"; body.append(...kids); det.append(body);
  det.addEventListener("toggle", () => { moreOpen.set(route, det.open); if (det.open) window.dispatchEvent(new Event("resize")); });
  el.append(det);
  return det;
}
function prepend(el, html) { const box = document.createElement("div"); box.className = "ux-panel"; box.innerHTML = html; el.prepend(box); bindActions(box); bindTx(box); return box; }

// ---------- per page: what the management-first modes show above the existing page ----------
function incomePanel(simple) {
  const d = D(), src = d.Incomes;
  const table = src.length ? `<div class="ux-tscroll"><table class="ux-table"><caption class="sr-only">${esc(T("Income sources"))}</caption><thead><tr><th scope="col">${esc(T("Source"))}</th><th scope="col">${esc(T("How often"))}</th><th scope="col" class="num">${esc(T("Amount"))}</th><th scope="col">${esc(T("Status"))}</th><th scope="col"><span class="sr-only">${esc(T("Actions"))}</span></th></tr></thead><tbody>${src.map(i => `<tr><td data-l="${esc(T("Source"))}"><b>${esc(i.Name || "–")}</b><small>${esc(T(i.Type || ""))}</small></td><td data-l="${esc(T("How often"))}">${esc(i.Frequency === ONE_TIME ? T("one-time") : freqLabel(i.Frequency))}</td><td class="num" data-l="${esc(T("Amount"))}">${amount(i.Amount, i.Currency)}</td><td data-l="${esc(T("Status"))}">${esc(i.Active ? T("Counted") : T("Switched off"))}</td><td class="ux-act"><button type="button" class="ux-icon" data-ux-inc="${i.Id}" aria-label="${esc(T("Change {0}", i.Name || ""))}" title="${esc(T("Change"))}">✎</button></td></tr>`).join("")}</tbody></table></div>`
    : empty(T("No income recorded yet. Add what you earn – a salary, a pension, a side job – to see what is left each month."));
  return `<div class="ux-actions">${btn("＋ " + esc(T("Add income")), "add-income", "main")}${btn("⬆ " + esc(T("Import bank statement")) + (license.isPro ? "" : " 🔒"), "import")}</div>
    ${section(T("Income sources (expected)"), table + `<p class="ux-period">${esc(T("What you expect to receive. Payments that really arrived come from imported statements and are listed below; the totals use the same rules as everywhere in MoneyCompass."))}</p>`)}
    ${section(T("Payments received (from imported statements)"), txView("inc-rec", ["received"], { compact: simple }))}`;
}
function expensePanel(simple) {
  return `<div class="ux-actions">${btn("＋ " + esc(T("Add expense")), "add-expense", "main")}${btn("⬆ " + esc(T("Import bank statement")) + (license.isPro ? "" : " 🔒"), "import")}${moduleOn("calendar") ? `<button type="button" class="ux-btn" data-ux-go="calendar">📅 ${esc(T("Regular bills"))}</button>` : ""}</div>
    ${section(T("Your expenses"), txView("exp", ["expense"], { compact: simple }) + `<p class="ux-period">${esc(T("Repeating expenses are marked 🔁. Choose ✎ to change an expense, its category or how often it repeats."))}</p>`)}`;
}
function emergencyPanel(f) {
  const has = f.target > 0, months = f.essential > 0 ? f.safe / f.essential : null;
  return section(T("Emergency fund"), `<div class="ux-kpis">${kpi(T("Safe money recorded"), money(f.safe), T("savings marked as safe"))}${kpi(T("Target"), has ? money(f.target) : esc(T("Not configured")), has ? "" : T("no target set yet"))}
      ${kpi(T("Essential costs"), f.essential > 0 ? money(f.essential) : esc(T("Not known yet")), T("per month"))}${kpi(T("Months covered"), months === null ? NA : fmtNum(months), months === null ? T("needs essential costs") : T("of essential costs"))}</div>
    ${has ? progress(Math.min(1, f.safe / f.target), "var(--good)", T("Progress")) + `<p class="ux-period">${esc(T("{0} % of your target", Math.round(Math.min(100, f.safe / f.target * 100))))}</p>` : `<p class="ux-period">${esc(T("No target is configured, so no progress is shown. Choose a target (for example 3–6 months of essential costs) to track it."))}</p>`}
    <p class="ux-period" data-em-state="${Calc.emergencyState(D()).key}">${esc(Calc.emergencyState(D()).text)}</p>
    <div class="ux-actions">${btn(esc(has ? T("Change target") : T("Set a target")), "em-target", "main")}</div>`);
}
function savingsPanel(f) {
  const hs = D().Holdings;
  const table = hs.length ? `<div class="ux-tscroll"><table class="ux-table"><caption class="sr-only">${esc(T("Savings accounts"))}</caption><thead><tr><th scope="col">${esc(T("Account"))}</th><th scope="col" class="num">${esc(T("Recorded balance"))}</th><th scope="col" class="num">${esc(T("Recorded rate"))}</th><th scope="col">${esc(T("Kind"))}</th></tr></thead><tbody>${hs.map(h => `<tr><td data-l="${esc(T("Account"))}"><b>${esc(h.Name || "–")}</b><small>${esc(h.Place || "")}</small></td><td class="num" data-l="${esc(T("Recorded balance"))}">${amount(h.Amount, h.Currency)}</td><td class="num" data-l="${esc(T("Recorded rate"))}">${Number.isFinite(currentRate(h)) ? esc(fmtNum(currentRate(h)) + " %") : NA}</td><td data-l="${esc(T("Kind"))}">${esc(h.Safe ? T("Safe") : T("Not safe (can lose value)"))}</td></tr>`).join("")}</tbody></table></div>`
    : empty(T("No savings accounts recorded yet."));
  return `<div class="ux-actions">${btn("＋ " + esc(T("Add savings account")), "add-saving", "main")}</div>
    ${section(T("Your savings"), `<div class="ux-kpis">${kpi(T("Recorded balance"), money(f.savings), T("all accounts"))}${kpi(T("Estimated interest per year"), money(f.yearly), T("at the recorded rates – an estimate, not guaranteed"))}</div>` + table)}`;
}
function networthPanel(f) {
  return section(T("Net worth"), `<div class="ux-kpis">${kpi(T("Recorded assets"), money(f.assets))}${kpi(T("Recorded liabilities"), money(f.debt))}${kpi(T("Net worth"), money(f.net), T("assets − liabilities"))}${kpi(T("Change"), f.nwChange === null ? NA : (f.nwChange >= 0 ? "+" : "−") + money(Math.abs(f.nwChange)), f.nwChange === null ? T("not available: no earlier month recorded") : T("since {0}", monthOf(f.history[0]?.k)))}</div>
    <p class="ux-period">${esc(T("Only what you recorded. Projections and retirement planning below are estimates based on your assumptions, not guarantees."))}</p>`);
}
function loansPanel(f) {
  const ls = D().Loans || [];
  if (!ls.length) return section(T("Loans & debts"), empty(T("No loans recorded. This does not mean you have no debts – add your loans to include them in your totals."), btn("＋ " + esc(T("Add loan")), "add-loan", "main")));
  const pay = ls.reduce((a, l) => a + (+l.MonthlyPayment || 0), 0);
  return `<div class="ux-actions">${btn("＋ " + esc(T("Add loan")), "add-loan", "main")}</div>` + section(T("Loans & debts"), `<div class="ux-kpis">${kpi(T("Recorded outstanding"), money(f.debt))}${kpi(T("Monthly payments"), money(pay), T("as recorded"))}${kpi(T("Loans"), String(ls.length))}</div>`);
}
function budgetPanel() {
  const bs = (D().Budgets || []).filter(b => b.MonthlyLimit > 0);
  if (!bs.length) return section(T("Budget"), `<div class="ux-kpis">${kpi(T("Budget"), esc(T("Not configured")), T("no category limits set"))}</div>` + empty(T("No budget is configured yet, so there is no budget result. Set monthly limits for the categories you want to watch."), btn("＋ " + esc(T("Create budget")), "budget-new", "main")));
  return section(T("Budget this month"), `<ul class="ux-list">${bs.map(b => { const sp = Calc.spentThisMonth(b.Category), fr = sp / b.MonthlyLimit; return `<li><span class="ux-n">${esc(categoryLabel(b.Category))}<small>${esc(T("{0} of {1}", money(sp), money(b.MonthlyLimit)))}</small></span>${progress(Math.min(1, fr), fr >= 1 ? "var(--bad)" : fr >= .8 ? "var(--warn)" : "var(--good)")}<b>${Number.isFinite(fr) ? Math.round(fr * 100) + " %" : NA}</b></li>`; }).join("")}</ul>`);
}
const NOTE = {
  optcenter: "Estimates worked out from your records and published rates. Assumptions and limits are shown with each idea; nothing here is a guaranteed saving or personal advice.",
  savings: "Published offers from official bank sources, with the date they were checked. Offers that are out of date, expired or have conditions that could not be checked are marked and never used as the best offer.",
  taxes: "A rough estimate of pay and tax. Choose the contract and the amount; scenarios that are not validated are clearly marked.",
  reports: "1 Choose the period · 2 choose what to include · 3 preview · 4 export (Excel, PDF, Word).",
  investments: "Holdings you entered or imported. MoneyCompass does not trade or move money; values are as recorded.",
  calendar: "Expected payments, regular bills and received income by date. Expected entries are not yet paid.",
};

/** Called at the end of every page render in Modern, Workspace and Simple (Classic never calls it). */
export function decorate(el, route) {
  const mode = uiMode();
  if (mode === "classic" || !el.firstChild) return;
  document.documentElement.dataset.uiPage = route;
  if (route === "transactions") { bindTx(el); bindActions(el); return subnav(el, route, mode); }
  const f = figures();
  if (mode === "modern") {
    if (route === "overview") modernOverview(el, f);
    else if (route === "income") prepend(el, `<div class="ux-actions">${btn("＋ " + esc(T("Add income")), "add-income", "main")}${btn(esc(T("Income sources")), "income-sources")}${btn(esc(T("Imported income")), "imported-income")}</div>`);
    else if (route === "expenses") prepend(el, `<div class="ux-actions">${btn("＋ " + esc(T("Add expense")), "add-expense", "main")}${btn("⬆ " + esc(T("Import bank statement")) + (license.isPro ? "" : " 🔒"), "import")}</div>`);
    liftTitle(el);
    return;
  }
  const simple = mode === "simple";
  const demoBar = el.querySelector(":scope > .demo-bar"); demoBar?.remove();   // the demo notice stays on top of every page
  if (route === "overview") {
    wrapExisting(el, route, simple ? T("More details: assessment, advisors and charts") : T("Detailed analysis: assessment, advisors, charts and forecasts"));
    prepend(el, simple ? homeSimple(f) : overviewWorkspace(f));
  } else if (route === "income") { wrapExisting(el, route, T("Income analysis: forecast, allocation, yearly figures")); prepend(el, incomePanel(simple)); }
  else if (route === "expenses") { wrapExisting(el, route, T("Spending analysis: categories, trends and forecast")); prepend(el, expensePanel(simple)); }
  else if (route === "emergency") { wrapExisting(el, route, T("Scenarios, projections and advice")); prepend(el, emergencyPanel(f)); }
  else if (route === "portfolio") { wrapExisting(el, route, T("Manage accounts, statements and analysis"), true); prepend(el, savingsPanel(f)); }
  else if (route === "networth") { wrapExisting(el, route, T("Charts, projections and retirement planning (estimates)")); prepend(el, networthPanel(f)); }
  else if (route === "loans") { wrapExisting(el, route, T("Repayment plans, overpayment calculator and comparisons"), !simple); prepend(el, loansPanel(f)); }
  else if (route === "budget") { wrapExisting(el, route, T("Budget details, savings goals and forecasts"), !simple); prepend(el, budgetPanel()); }
  else {
    // the other pages are tools or analysis themselves: they stay open; advice panels fold away in Simple
    if (simple) el.querySelectorAll(":scope > .adv-panel").forEach(p => { const det = document.createElement("details"); det.className = "ux-more"; det.innerHTML = `<summary>${esc(T("Tips for this page"))}</summary>`; p.replaceWith(det); det.append(p); });
    if (NOTE[route]) prepend(el, `<p class="ux-note">${esc(T(NOTE[route]))}</p>`);
  }
  el.querySelectorAll(":scope > .ux-more").forEach(x => x.classList.toggle("ux-more-simple", simple));
  subnav(el, route, mode);
  liftTitle(el);
  if (demoBar) el.prepend(demoBar);
}
/** MC-RELEASE-01 visual correction: every page of the new modes starts with its own header (title, short description, and on the Overview the
 *  period choice), also when the rest of the page sits in "More details". The element is moved, not copied: its controls keep working. */
function liftTitle(el) {
  const t = el.querySelector(".pg-title"); if (!t || t.closest(".popup")) return;
  if (el.firstElementChild !== t) el.prepend(t);
  t.classList.add("ux-head");
}

/** Modern Overview: the existing blocks in a calmer order (summary first, analysis after); nothing is duplicated or removed. */
function modernOverview(el, f) {
  const pg = el.querySelector(".ni-page"); if (!pg) return;
  const q = c => pg.querySelector(":scope > " + c);
  const mk = html => { const x = document.createElement("div"); x.className = "ux-panel"; x.innerHTML = html; bindActions(x); return x; };
  const note = mk(incompleteNote(f) + `<p class="ux-period">${esc(periodText(f))} · ${esc(T("Money left over is income − expenses, not your account balance."))}</p>`);
  const soon = mk(section(T("Upcoming payments (next 30 days)"), upcoming(30, 4), "ux-soon"));
  const order = [q(".pg-title"), q(".ov-kpis"), note, q(".ovr2"), q(".ovh"), soon, q(".ov-assess"), q(".ov-pair"), q(".ovo"), q(".ovr2e")].filter(Boolean);
  const rest = [...pg.children].filter(c => !order.includes(c));
  [...order, ...rest].forEach(n => pg.append(n));
  pg.classList.add("ux-ov-modern");
}
function overviewWorkspace(f) {
  const recent = txRows().filter(r => r.t <= today()).slice(0, 6);
  const months = (() => { try { return ChartData.trend(D()).slice(-6); } catch { return []; } })();
  const axis = v => v >= 1000 ? +(v / 1000).toFixed(1) + "k" : String(Math.round(v));
  const chart = months.some(m => m.income > 0 || m.expenses > 0) ? monthBars(months, axis, pln, [T("Income"), T("Expenses")]) + `<p class="ux-period">${esc(T("Recorded per calendar month; the current month includes expected income."))}</p>` : empty(T("No income or expenses recorded yet."));
  return incompleteNote(f) + `<div class="ux-actions ux-quick">${btn("＋ " + esc(T("Add income")), "add-income", "main")}${btn("＋ " + esc(T("Add expense")), "add-expense", "main")}${btn("⬆ " + esc(T("Import statement")) + (license.isPro ? "" : " 🔒"), "import")}<button type="button" class="ux-btn" data-ux-go="transactions">☰ ${esc(T("All transactions"))}</button></div>
    ${section(T("This period"), summaryRow(f))}
    <div class="ux-grid2">${section(T("Recent transactions"), recent.length ? `<ul class="ux-list">${recent.map(r => `<li><span class="ux-d">${esc(fmtDate(r.t))}</span><span class="ux-n">${esc(r.name)}<small>${esc(r.catText)}</small></span><b class="${r.kind === "expense" ? "bad" : r.kind === "received" && r.counted ? "good" : ""}">${r.kind === "expense" ? "−" : r.kind === "received" ? "+" : ""}${esc(money(r.amount))}</b></li>`).join("")}</ul>` : empty(T("No transactions recorded yet.")), "", `<button type="button" class="ux-link" data-ux-go="transactions">${esc(T("View all"))}</button>`)}
      ${section(T("Upcoming payments (next 30 days)"), upcoming())}</div>
    <div class="ux-grid2">${section(T("Cash flow"), chart)}${section(T("Emergency fund"), f.target > 0 ? progress(Math.min(1, f.safe / f.target), "var(--good)") + `<p>${esc(T("{0} of {1}", money(f.safe), money(f.target)))}</p>` : `<p>${esc(T("Target: Not configured"))}</p><p class="ux-period" data-em-state="${Calc.emergencyState(D()).key}">${esc(Calc.emergencyState(D()).text)}</p>`, "", `<button type="button" class="ux-link" data-ux-go="emergency">${esc(T("Open"))}</button>`)}</div>
    ${section(T("Financial position"), positionRow(f))}`;
}
function homeSimple(f) {
  const recent = txRows().filter(r => r.t <= today()).slice(0, 5);
  return incompleteNote(f) + `<div class="ux-home">${summaryRow(f, true)}
    <div class="ux-actions ux-quick">${btn("＋ " + esc(T("Add income")), "add-income", "main big")}${btn("＋ " + esc(T("Add expense")), "add-expense", "main big")}</div></div>
    <div class="ux-grid2">${section(T("Upcoming payments"), upcoming(30, 5))}
      ${section(T("Recent activity"), recent.length ? `<ul class="ux-list">${recent.map(r => `<li><span class="ux-d">${esc(fmtDate(r.t))}</span><span class="ux-n">${esc(r.name)}</span><b class="${r.kind === "expense" ? "bad" : r.kind === "received" && r.counted ? "good" : ""}">${r.kind === "expense" ? "−" : r.kind === "received" ? "+" : ""}${esc(money(r.amount))}</b></li>`).join("")}</ul>` : empty(T("Nothing recorded yet. Start by adding your income and a few expenses.")), "", `<button type="button" class="ux-link" data-ux-go="transactions">${esc(T("View all"))}</button>`)}</div>
    ${section(T("Savings & goals"), `<div class="ux-kpis">${kpi(T("Recorded savings"), money(f.savings), "", "", "portfolio")}${kpi(T("Emergency fund"), f.target > 0 ? esc(T("{0} %", Math.round(Math.min(100, f.safe / f.target * 100)))) : esc(T("Not configured")), f.target > 0 ? T("of your target") : f.safe > 0 ? T("{0} of safe savings, no target set", money(f.safe)) : T("no target set yet"), "", "emergency")}</div>`)}`;
}

/** Simple: the pages of the current hub as tabs above the page. */
function subnav(el, route, mode) {
  if (mode !== "simple") return;
  const hubs = navModel("simple", availableRoutes()), hub = hubOf(route, hubs);
  if (!hub || hub.routes.length < 2) return;
  const nav = document.createElement("nav"); nav.className = "ux-subnav"; nav.setAttribute("aria-label", T(hub.label));
  nav.innerHTML = hub.routes.map(r => `<button type="button" class="ux-sub${r === route ? " on" : ""}" data-ux-go="${r}"${r === route ? ' aria-current="page"' : ""}>${esc(routeLabel(r, mode))}</button>`).join("");
  el.prepend(nav); bindActions(nav);
}
let availableRoutes = () => [];
export function setRouteSource(fn) { availableRoutes = fn; }

// ---------- the shared Transactions page (Workspace and Simple) ----------
export const Transactions = {
  route: "transactions", title: "Transactions",
  render(el) {
    el.innerHTML = `<div class="pg-title ux-head"><div><h2>${esc(T("Transactions"))}</h2><p>${esc(T("All recorded transactions"))}</p></div></div><div class="ux-actions">${btn("＋ " + esc(T("Add income")), "add-income", "main")}${btn("＋ " + esc(T("Add expense")), "add-expense", "main")}${btn("⬆ " + esc(T("Import bank statement")) + (license.isPro ? "" : " 🔒"), "import")}</div>
      ${section(T("All recorded transactions"), txView("all", ["expense", "received", "transfer"]) + `<p class="ux-period">${esc(T("Recorded entries only: expenses you added or imported, money received from imported statements and transfers to savings. Expected payments are in Upcoming payments and the Calendar."))}</p>`)}`;
  },
};

/** Backup status in words (shared by the status chip, Settings and Profile): never "enabled" unless it really is on. */
export function backupStatus() {
  const b = backupInfo();
  return { on: ["Enabled", "good"], paused: ["Paused", "warn"], error: ["Failed", "bad"], off: ["Off", ""] }[b.status] || ["Off", ""];
}
