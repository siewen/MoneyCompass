// "What does my savings account really pay?" – reads the CSV statement of a savings account and works out
// the rate the bank really paid: interest, Belka tax and fees against the money that was on the account, day by day.
import { T, State, save, pln, rate, fmtDate, monthName, monthStart, addMonths, addDays, isoDate, parseDate, BELKA, Calc, currentRate, today, lang, FREQUENCIES, mainCur } from "./core.js";
import { esc, card, heading, hint, row, popup, alertBox, confirmBox, pickFile, toast, numInput, field, button, check } from "./ui.js";
import { savingsChart } from "./charts.js";
import { Rates } from "./rates.js";
import * as Csv from "./csv.js";
import { App, requirePro } from "./app.js";
// Soft colours for money: green = in, red = out, grey = nothing (0,00 shown without a sign)
const flow = (label, v, dir, extra = "") => Math.abs(v) < 0.005 ? row(label, pln(0), ("nil " + extra).trim())
  : row(label, (dir > 0 ? "+" : "−") + pln(Math.abs(v)), ((dir > 0 ? "in " : "out ") + extra).trim());
const rateCls = v => v < 0 ? "out" : v < 2 ? "low" : "in";

const DAY = 86400000;
const INTEREST = /odsetk|kapitalizac|naliczen.{0,12}odset|interest|oprocentowani/i;
const TAX = /podat|belk|\btax\b|withholding/i;
const FEE = /opłat|oplat|prowizj|\bfee\b|commission|charge/i;
const dayOf = d => new Date(d.getFullYear(), d.getMonth(), d.getDate());

/** All rows of the statement: date, amount, text and – when the bank gives it – the balance after the transaction. */
function readRows(file) {
  const c = file.columns, h = file.header.map(x => String(x || "").toLowerCase());
  const bal = h.findIndex(x => /saldo|balance|stan po|stan rachunku/.test(x));
  const list = [];
  for (const r of file.rows) {
    const cell = i => (i >= 0 && i < r.length ? r[i] : "");
    const date = Csv.parseDate(cell(c.Date)); if (!date) continue;
    let amount = c.Amount >= 0 ? Csv.parseAmount(cell(c.Amount)) : null;
    if (amount === null && c.Debit >= 0) { const v = Csv.parseAmount(cell(c.Debit)); if (v) amount = -Math.abs(v); }
    if (amount === null && c.Credit >= 0) { const v = Csv.parseAmount(cell(c.Credit)); if (v) amount = Math.abs(v); }
    if (!amount) continue;
    const text = [cell(c.Type), cell(c.Counterparty), cell(c.Description)].filter(Boolean).join(" ").replace(/\s+/g, " ").trim()
      || r.filter(x => Csv.parseAmount(x) === null && !Csv.parseDate(x)).join(" ");
    const desc = [cell(c.Counterparty), cell(c.Description)].filter(Boolean).join(" ").replace(/\s+/g, " ").trim();
    // A Polish savings statement is in złoty: amounts and balances go into the profile's main currency
    // MC-CALC-01: złoty → main currency; without the rate nothing is converted 1:1 (was "|| 1"): the statement cannot be read
    const k = Calc.toPln(1, "PLN", State.data.Settings); if (k === null) throw new Error(T("The exchange rate of your main currency is not known yet, so this statement in PLN cannot be converted. Enter the rate in Savings → Exchange rates."));
    const b0 = bal >= 0 ? Csv.parseAmount(cell(bal)) : null;
    list.push({ date: dayOf(date), amount: amount * k, text, desc, balance: b0 === null ? null : b0 * k });
  }
  // Banks list the newest first: put them in date order, keeping the order within one day
  if (list.length > 1 && list[0].date > list[list.length - 1].date) list.reverse();
  return { rows: list, hasBalance: bal >= 0 && list.some(x => x.balance !== null) };
}

/** The calculation: average balance day by day, interest, tax and fees, and the real yearly rate. */
export function analyse(rows, opening) {
  if (!rows.length) return null;
  const from = rows[0].date, to = rows[rows.length - 1].date;
  const kind = x => x.amount > 0 && INTEREST.test(x.text) ? "interest" : x.amount < 0 && TAX.test(x.text) ? "tax" : x.amount < 0 && FEE.test(x.text) ? "fee" : x.amount > 0 ? "in" : "out";
  const sum = k => rows.filter(x => kind(x) === k).reduce((s, x) => s + Math.abs(x.amount), 0);
  // Balance at the end of each day
  const days = Math.round((to - from) / DAY) + 1, bal = [];
  let b = opening, i = 0;
  for (let n = 0; n < days; n++) {
    const d = addDays(from, n);
    while (i < rows.length && rows[i].date <= d) b += rows[i++].amount;
    bal.push({ d, b });
  }
  const avg = bal.reduce((s, x) => s + x.b, 0) / days;
  const interest = sum("interest"), tax = sum("tax"), fees = sum("fee");
  const yearly = (v, base, n) => base > 0 && n > 0 ? v / base * 365 / n * 100 : 0;
  // Interest credited on the first days of a month is usually for the month before. Interest for a month before the
  // statement (e.g. September's interest credited on 1 October) is not counted in the rate: its money isn't in the file.
  const belongs = x => x.date.getDate() <= 3 ? monthStart(addMonths(x.date, -1)) : monthStart(x.date);
  const counted = rows.filter(x => kind(x) === "interest" && belongs(x) >= monthStart(from));
  const earned = counted.reduce((s, x) => s + x.amount, 0), share = interest > 0 ? earned / interest : 0;
  const months = [];
  for (let m = monthStart(from); m <= to; m = addMonths(m, 1)) {
    const inM = bal.filter(x => x.d >= m && x.d < addMonths(m, 1));
    if (!inM.length) continue;
    const mAvg = inM.reduce((s, x) => s + x.b, 0) / inM.length;
    const forM = counted.filter(x => belongs(x).getTime() === m.getTime()).reduce((s, x) => s + x.amount, 0);
    const feeM = rows.filter(x => kind(x) === "fee" && x.date >= m && x.date < addMonths(m, 1)).reduce((s, x) => s - x.amount, 0);
    const inRows = k => rows.filter(x => kind(x) === k && x.date >= m && x.date < addMonths(m, 1)).reduce((s, x) => s + Math.abs(x.amount), 0);
    months.push({ m, avg: mAvg, interest: forM, fees: feeM, credits: inRows("in"), debits: inRows("out"), end: inM[inM.length - 1].b, days: inM.length, rate: yearly(forM, mAvg, inM.length) });
  }
  // Interest lines with different titles (e.g. promotional and standard interest) – shown separately
  const groups = new Map();
  for (const x of rows.filter(x => kind(x) === "interest")) {
    const k = (x.desc || x.text).replace(/[\d.,/:-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || T("Interest");
    groups.set(k, (groups.get(k) || 0) + x.amount);
  }
  // Polish banks usually credit the interest already after the 19% Belka tax (no tax line in the file):
  // then what you got is the net interest, and the gross is worked back from it.
  const taxInFile = tax > 0;
  const grossAll = taxInFile ? interest : interest / (1 - BELKA), taxAll = taxInFile ? tax : grossAll - interest, netAll = grossAll - taxAll;
  const grossEarned = grossAll * share, netEarned = netAll * share;
  return {
    from, to, days, opening, closing: b, avg, deposits: sum("in"), withdrawals: sum("out"), interest, fees, taxInFile,
    grossAll, taxAll, netAll, netEarned, earlier: interest - earned, earlierShare: 1 - share,
    gross: yearly(grossEarned, avg, days), netAfterBelka: yearly(netEarned - fees, avg, days),
    months: months.map(m => ({ ...m, rate: taxInFile ? m.rate : m.rate / (1 - BELKA) })), groups: [...groups.entries()],
  };
}

export async function openSavingsCheck(fileObj = null) {
  if (!(await requirePro(T("Import savings account statement")))) return;
  if (!fileObj) fileObj = await pickFile(".csv,.txt,text/csv");
  if (!fileObj) return;
  let file;
  const raw = Csv.decode(await fileObj.arrayBuffer());
  const inv = await import("./invest-import.js");
  if (inv.isNexoCsv(raw)) { inv.openInvestImport(fileObj); return; }   // a Nexo export: its own preview, also saved as a savings account
  try { file = Csv.parse(raw); }
  catch (e) { await alertBox(T("Import bank statement"), T("The file could not be read: {0}", e.message)); return; }
  let rows, hasBalance;
  try { ({ rows, hasBalance } = readRows(file)); }
  catch (e) { await alertBox(T("Import bank statement"), e.message); return; }
  if (rows.length && file.warning === "unbalanced-quote") await alertBox(T("Import bank statement"), T("A quotation mark in this file is never closed. Each line was read as one row; check the entries before you import them."));
  if (!rows.length) { await alertBox(T("Import bank statement"), T("No transactions found in this file. Please choose the CSV export of your account history.")); return; }
  // Balance at the start: from the bank's balance column, or entered by you
  let opening = hasBalance && rows[0].balance !== null ? Math.round((rows[0].balance - rows[0].amount) * 100) / 100 : 0;
  const d = State.data;
  const r2 = v => Math.round((v || 0) * 100) / 100;
  const defaultName = fileObj.name.replace(/\.(csv|txt)$/i, "");
  // Saving: into a savings account you already have (one with a similar name first), or a new one. Closing without saving asks.
  // Preselected: the account your last saved analysis went into (usually the same account again)
  const lastLinked = (d.SavingsChecks || []).map(c => d.Holdings.findIndex(h => h.Id === c.HoldingId)).find(i => i >= 0);
  let saved = false, newName = T("Savings account"), holdSel = lastLinked ?? -1;
  const p = popup("", { width: 900, cls: "wide-popup", beforeClose: () => saved || confirmBox(T("Close without saving?"), T("The analysis is not kept and your savings account is not updated."), T("Close without saving"), T("Back")) });
  const draw = () => {
    const r = analyse(rows, opening);
    // Compared with the best savings ACCOUNT (money stays available), not with a locked deposit
    const best = [...Rates.savings].filter(o => o.Current).sort((a, b) => b.Rate - a.Rate)[0];   // MC-RATES-01: verified within 36 hours
    const bestGain = best ? r.avg * best.Rate / 100 * r.days / 365 * (1 - BELKA) - r.netEarned : 0;
    const warn = r.avg <= 0 ? `<p class="bad">${esc(T("The average balance is 0 or below – enter the balance at the start of the statement."))}</p>` : "";
    // No window title (the button already says what this is). Cards in two even columns, the month table across the bottom.
    p.el.innerHTML = `
      <p class="hint">${esc(T("Savings account statement."))} <a href="#" data-other-kind>${esc(T("This is a current account statement →"))}</a></p>
      ${hint(T("From your statement {0} – {1} ({2} days). Interest, tax and fees are compared with the money that was really on the account, day by day. Whole months give the most exact result.", fmtDate(r.from), fmtDate(r.to), r.days))}
      <div class="import-top"><div><span>${esc(T("Closing balance on {0}", fmtDate(r.to)))}</span><b>${pln(r.closing)}</b></div>
        <div><span>${esc(T("Net interest income"))}</span><b class="${r.netAll - r.fees >= 0 ? "in" : "out"}">${r.netAll - r.fees >= 0 ? "+" : "−"}${pln(Math.abs(r.netAll - r.fees))}</b></div>
        <div><span>${esc(T("Net rate p.a. (after tax and fees)"))}</span><b class="${rateCls(r.netAfterBelka)}">${rate(r.netAfterBelka)}</b></div></div>
      <div class="grid">
        ${card(heading(T("Effective interest rate"), "📊") + warn +
          `<div class="real-rate"><div><span>${esc(T("Gross rate p.a."))}</span><b>${rate(r.gross)}</b></div><div><span>${esc(T("Net rate p.a. (after tax and fees)"))}</span><b class="${rateCls(r.netAfterBelka)}">${rate(r.netAfterBelka)}</b></div></div>` +
          hint(T("Per year, on your average balance. Per month that is about {0} of your money after tax.", rate(r.netAfterBelka / 12))) +
          (best ? `<p>${esc(bestGain > 1 ? T("With {0} ({1}) you would have earned about {2} more in this period, after tax.", `${best.Bank}${best.Name ? " – " + best.Name : ""}`, rate(best.Rate), pln(bestGain)) : T("Your account pays about as much as today's best offers."))}</p>` : ""))}
        ${card(heading(T("Account activity"), "💰") +
          (hasBalance ? "" : field(T("Balance at the start of the statement (zł)"), numInput("opening", String(opening).replace(".", ","))) + hint(T("This file has no balance column – enter what was on the account on {0}.", fmtDate(r.from)))) +
          row(T("Opening balance"), pln(r.opening)) + flow(T("Credits (deposits)"), r.deposits, 1) + flow(T("Debits (withdrawals)"), r.withdrawals, -1) +
          row(T("Closing balance"), pln(r.closing)) + row(T("Average balance"), pln(r.avg)))}
        ${card(heading(T("Interest, tax and charges"), "🧾") +
          flow(T("Gross interest"), r.grossAll, 1) +
          (r.earlier > 0.005 ? hint(T("{0} of it was credited on {1} for the month before the statement – not counted in the rate.", pln(r.grossAll * r.earlierShare), fmtDate(r.from))) : "") +
          flow(T("Withholding tax (Belka, 19%)"), r.taxAll, -1) + (r.taxInFile ? "" : hint(T("Your bank credits the interest already after the 19% tax ({0} credited) – the interest before tax is worked out from it.", pln(r.interest)))) +
          flow(T("Fees & charges"), r.fees, -1) + flow(T("Average monthly fees"), r.fees / (r.days / 30.44), -1) +
          row(T("Net interest income"), pln(r.netAll - r.fees), "big") +
          (r.groups.length > 1 ? `<h3 class="sub-h">${esc(T("Interest by type"))}</h3>` + r.groups.map(([k, v]) => flow(k, v, 1)).join("") +
            hint(T("Your bank credits these separately – e.g. promotional interest on new money and standard interest on the rest.")) : ""))}
        ${card(heading(T("Month by month"), "📅") + hint(T("Interest credited in the first days of a month counts for the month before.")) +
          `<table class="rate-table"><thead><tr><th>${esc(T("Month"))}</th><th>${esc(T("Closing balance"))}</th><th>${esc(T("Average balance"))}</th><th>${esc(T("Deposits"))}</th><th>${esc(T("Withdrawals"))}</th><th>${esc(T("Interest"))}</th><th>${esc(T("Fees & charges"))}</th><th>${esc(T("Rate p.a."))}</th></tr></thead><tbody>` +
          r.months.map(m => `<tr><td>${esc(monthName(m.m))}</td><td>${pln(m.end)}</td><td>${pln(m.avg)}</td>${moneyCell(m.credits, 1)}${moneyCell(m.debits, -1)}<td class="${m.interest ? "in" : "nil"}">${m.interest ? "+" + pln(m.interest) : "–"}</td><td class="${m.fees > 0 ? "out" : "nil"}">${m.fees > 0 ? "−" + pln(m.fees) : "–"}</td><td class="${m.interest ? "" : "nil"}">${m.interest ? rate(m.rate) : "–"}</td></tr>`).join("") +
          `</tbody></table>`, "wide")}
      </div>
      <div class="popup-buttons save-bar">
        <label class="field"><span>${esc(T("Save to"))}</span><select name="hold">${d.Holdings.map((h, i) => `<option value="${i}"${i === holdSel ? " selected" : ""}>${esc(h.Name)}</option>`).join("")}<option value="-1"${holdSel === -1 ? " selected" : ""}>${esc(T("New savings account"))}</option></select></label>
        <label class="field save-name"${holdSel === -1 ? "" : " hidden"}><span>${esc(T("Name"))}</span><input name="checkname" value="${esc(newName)}"></label>
        <span class="save-gap"></span>
        <button class="btn second" data-close>${esc(T("Close"))}</button>
        <button class="btn main big-save" data-action="save-check">💾 ${esc(T("Save to Savings"))}</button></div>`;
    p.el.querySelector('[name="hold"]').onchange = e => { holdSel = +e.target.value; p.el.querySelector(".save-name").hidden = holdSel !== -1; };
    p.el.querySelector('[name="checkname"]').oninput = e => { newName = e.target.value; };
    p.el.querySelector("[data-other-kind]").onclick = async e => { e.preventDefault(); p.close(undefined, true); (await import("./pages-pro.js")).openBankImport(fileObj); };
    p.el.querySelector('[name="opening"]')?.addEventListener("change", e => { opening = Csv.parseAmount(e.target.value) || 0; draw(); });
    // Puts the balance at the end and the real rate (before tax) into the chosen savings entry, or a new one
    const toHolding = name => {
      const idx = +p.el.querySelector('[name="hold"]').value;
      let h = d.Holdings[idx];
      if (!h) { h = { Id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), Name: name || T("Savings account"), Place: "Bank", Currency: mainCur(), Safe: true }; d.Holdings.push(h); }
      h.Amount = r2(r.closing); h.RatePercent = r2(r.gross);
      // The month-end balances of the statement become the account's history (the chart keeps them even without the analysis)
      h.History = mergeHistory(h.History, r.months.map(m => ({ Date: isoDate(new Date(m.m.getFullYear(), m.m.getMonth() + 1, 0)), Amount: r2(m.end) })), isoDate(r.to), h.Amount);
      return h;
    };
    p.el.querySelector('[data-action="save-check"]').onclick = () => {
      const idx = +p.el.querySelector('[name="hold"]').value;
      const name = idx >= 0 ? d.Holdings[idx].Name : (p.el.querySelector('[name="checkname"]').value.trim() || T("Savings account"));
      const h = toHolding(name);
      saved = true;
      d.SavingsChecks.unshift({ HoldingId: h?.Id || "", Id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), Name: name, Saved: new Date().toISOString().slice(0, 19),
        From: isoDate(r.from), To: isoDate(r.to), Days: r.days, Opening: r2(r.opening), Closing: r2(r.closing), Average: r2(r.avg),
        Deposits: r2(r.deposits), Withdrawals: r2(r.withdrawals), Interest: r2(r.grossAll), Tax: r2(r.taxAll), Fees: r2(r.fees),
        Gross: r2(r.gross), Net: r2(r.netAfterBelka), Months: r.months.map(m => ({ Month: isoDate(m.m), End: r2(m.end), Average: r2(m.avg), Interest: r2(m.interest), Fees: r2(m.fees), Credits: r2(m.credits), Debits: r2(m.debits), Rate: r2(m.rate) })),
        Types: r.groups.map(([k, v]) => ({ Name: k, Interest: r2(v) })) });
      save(); p.close(undefined, true); App.refresh();
      toast(T("Saved in Savings: {0}.", name) + (h ? " " + T("{0}: {1} at {2}.", h.Name, pln(h.Amount), rate(h.RatePercent)) : ""), "good");
    };
  };
  draw();
}

/** A table cell with a credit (+) or debit (−), or a dash. */
const moneyCell = (v, sign) => v > 0.005 ? `<td class="${sign > 0 ? "in" : "out"}">${sign > 0 ? "+" : "−"}${pln(v)}</td>` : `<td class="nil">–</td>`;
/** Saved checks in the Savings tab – only shown when you saved at least one. */
export function savedChecksCard(d) {
  if (!d.SavingsChecks?.length) return "";
  return card(heading(T("Statement analyses"), "📑") + hint(T("The real rate of your savings accounts, from the statements you checked. Click a check for the months.")) +
    d.SavingsChecks.map(c => {
      const linked = d.Holdings.find(h => h.Id === c.HoldingId), perMonth = c.Days ? c.Fees / (c.Days / 30.44) : 0;
      return `<details class="rec-month check-item"><summary><div class="check-head"><b>${esc(c.Name)}</b>
        <span class="hint">${fmtDate(c.From)} – ${fmtDate(c.To)}</span></div>
        <div class="right"><b>${pln(c.Closing)}</b><span class="hint"><b class="${rateCls(c.Net)}">${rate(c.Net)}</b> ${esc(T("net"))}</span></div>
        <button class="icon-btn danger" data-del-check="${esc(c.Id)}" title="${esc(T("Delete"))}">🗑</button></summary>
        ${row(T("Closing balance on {0}", fmtDate(c.To)), pln(c.Closing), "big")}
        ${row(T("Opening balance"), pln(c.Opening))}${flow(T("Credits (deposits)"), c.Deposits, 1)}${flow(T("Debits (withdrawals)"), c.Withdrawals, -1)}${row(T("Average balance"), pln(c.Average))}
        ${row(T("Gross rate p.a."), rate(c.Gross))}${row(T("Net rate p.a. (after tax and fees)"), rate(c.Net), rateCls(c.Net))}
        ${flow(T("Gross interest"), c.Interest, 1)}${flow(T("Withholding tax (Belka, 19%)"), c.Tax, -1)}${flow(T("Net interest (after tax)"), c.Interest - c.Tax, 1, "strong")}
        ${flow(T("Fees & charges"), c.Fees, -1)}${flow(T("Average monthly fees"), perMonth, -1)}
        ${(c.Types || []).length > 1 ? c.Types.map(t => flow(t.Name, t.Interest, 1)).join("") : ""}
        ${(c.Months || []).length ? `<div class="buttons">${button("📅 " + esc(T("Month by month")) + ` (${c.Months.length})`, "check-months", "second small", `data-check="${esc(c.Id)}"`)}</div>` : ""}
        ${linked ? hint("✔ " + T("In Accounts & holdings as \"{0}\".", linked.Name))
          : `<div class="buttons">${button("＋ " + esc(T("Add to Accounts & holdings")), "check-hold", "second small", `data-check="${esc(c.Id)}"`)}</div>`}
      </details>`; }).join(""));
}
export function bindSavedChecks(el, d) {
  // The months of a saved analysis in a window: closing balance, deposits, withdrawals, interest, fees and rate – newest first
  el.querySelectorAll('[data-action="check-months"]').forEach(b => b.onclick = ev => {
    ev.preventDefault(); ev.stopPropagation();
    const c = d.SavingsChecks.find(x => x.Id === b.dataset.check); if (!c) return;
    const ms = [...(c.Months || [])].reverse();
    popup(`<h2 class="popup-title">📅 ${esc(c.Name)} – ${esc(T("Month by month"))}</h2>${hint(fmtDate(c.From) + " – " + fmtDate(c.To) + " · " + T("Newest month first."))}
      <table class="rate-table"><thead><tr><th>${esc(T("Month"))}</th><th>${esc(T("Closing balance"))}</th><th>${esc(T("Deposits"))}</th><th>${esc(T("Withdrawals"))}</th><th>${esc(T("Interest"))}</th><th>${esc(T("Fees & charges"))}</th><th>${esc(T("Rate p.a."))}</th></tr></thead><tbody>` +
      ms.map(m => `<tr><td>${esc(monthName(parseDate(m.Month)))}</td><td>${m.End !== undefined ? pln(m.End) : pln(m.Average)}</td>${moneyCell(m.Credits, 1)}${moneyCell(m.Debits, -1)}${moneyCell(m.Interest, 1)}${moneyCell(m.Fees, -1)}<td class="${m.Interest ? "" : "nil"}">${m.Interest ? rate(m.Rate) : "–"}</td></tr>`).join("") +
      `</tbody><tfoot><tr><th>${esc(T("Total"))}</th><th></th>${moneyCell(c.Deposits, 1)}${moneyCell(c.Withdrawals, -1)}${moneyCell(c.Interest, 1)}${moneyCell(c.Fees, -1)}<th></th></tr></tfoot></table>
      <div class="popup-buttons"><button class="btn main" data-close>${esc(T("Close"))}</button></div>`, { width: 860 });
  });
  // A saved check without a savings entry: create one with the balance at the end and the rate before tax
  el.querySelectorAll('[data-action="check-hold"]').forEach(b => b.onclick = () => {
    const c = d.SavingsChecks.find(x => x.Id === b.dataset.check); if (!c) return;
    const h = { Id: crypto.randomUUID ? crypto.randomUUID() : String(Date.now()), Name: c.Name, Place: "Bank", Currency: mainCur(), Safe: true, Amount: c.Closing, RatePercent: c.Gross,
      History: mergeHistory([], (c.Months || []).map(m => { const t = parseDate(m.Month); return { Date: isoDate(new Date(t.getFullYear(), t.getMonth() + 1, 0)), Amount: m.End ?? m.Average }; }), c.To, c.Closing) };
    d.Holdings.push(h); c.HoldingId = h.Id; save(); App.refresh();
    toast(T("{0}: {1} at {2}.", h.Name, pln(h.Amount), rate(h.RatePercent)), "good");
  });
  el.querySelectorAll("[data-del-check]").forEach(b => b.onclick = async ev => {
    ev.preventDefault(); ev.stopPropagation();
    const { confirmBox } = await import("./ui.js");
    if (!(await confirmBox(T("Delete this check?"), d.SavingsChecks.find(c => c.Id === b.dataset.delCheck)?.Name || "", T("Delete"), T("Cancel"), true))) return;
    d.SavingsChecks = d.SavingsChecks.filter(c => c.Id !== b.dataset.delCheck); save(); App.refresh();
  });
}

/** History of a savings account: existing points plus month-end balances from a statement, the closing balance last. */
function mergeHistory(old, points, closingDate, closing) {
  const map = new Map((old || []).map(x => [x.Date.slice(0, 10), x]));
  for (const p of points) map.set(p.Date.slice(0, 10), p);
  map.set(String(closingDate).slice(0, 10), { Date: closingDate, Amount: closing });
  return [...map.values()].sort((a, b) => a.Date.localeCompare(b.Date));
}

// ---------- Savings chart (top of the Savings tab) ----------
// Balance per account at the end of each month: from the account checks (statement data) and from the amounts
// you entered over time (each savings entry keeps its history). Movements per month come from the checks.
const COLORS = ["#A855F7", "#EC4899", "#06B6D4", "#EAB308", "#94A3B8", "#F472B6"];   // accounts (not the colours of the bars)
const MAX_AHEAD = 6;   // forecast: off by default, up to 6 months (chosen by the user)
export function savingsData(d, AHEAD = 0) {
  const s = d.Settings, now = monthStart(today()).getTime();
  const acc = new Map(), flows = new Map(), used = new Set();
  let netTotal = 0, grossTotal = 0;   // net interest of the analyses, as in each analysis (all of it, when no newer analysis covers the same months)
  const get = (k, label) => { if (!acc.has(k)) acc.set(k, { label, pts: new Map() }); return acc.get(k); };
  const linkedId = c => d.Holdings.some(h => h.Id === c.HoldingId) ? c.HoldingId : "check:" + c.Name;
  for (const c of d.SavingsChecks || []) {          // newest check first: it wins for months two checks both cover
    const k = linkedId(c), a = get(k, d.Holdings.find(h => h.Id === k)?.Name || c.Name);
    // Net share of the credited interest: when the bank books the 19% tax as its own line, the credited interest is gross
    // (net = gross − tax); when it credits after tax, the credited interest is already net.
    const credited = (c.Types || []).reduce((s2, t) => s2 + (t.Interest || 0), 0);
    const toNet = credited > 0 ? Math.min(1, (c.Interest - c.Tax) / credited) : 1 - BELKA;
    const toGross = credited > 0 ? c.Interest / credited : 1;
    let mine = 0, all = 0, part = 0;
    for (const m of c.Months || []) {
      const t = monthStart(parseDate(m.Month)).getTime(), u = k + "|" + t;
      all++; if (used.has(u)) continue; used.add(u); mine++;
      a.pts.set(t, m.End ?? m.Average);
      const af = a.flows || (a.flows = new Map()), g = af.get(t) || { cr: 0, db: 0, int: 0, fee: 0, gross: 0 };   // the same per account
      g.cr += m.Credits || 0; g.db += m.Debits || 0; g.int += (m.Interest || 0) * toNet; g.gross += (m.Interest || 0) * toGross; g.fee += m.Fees || 0; af.set(t, g);
      const f = flows.get(t) || { cr: 0, db: 0, int: 0, fee: 0 };
      f.cr += m.Credits || 0; f.db += m.Debits || 0; f.int += (m.Interest || 0) * toNet; f.gross = (f.gross || 0) + (m.Interest || 0) * toGross; f.fee += m.Fees || 0; flows.set(t, f);
      part += (m.Interest || 0) * toNet;
    }
    const net = mine === all ? (c.Interest || 0) - (c.Tax || 0) : part;
    if (mine === all) { netTotal += net; grossTotal += c.Interest || 0; }
    else { netTotal += part; grossTotal += part / (toNet || 1) * toGross; }
    a.net = (a.net || 0) + net;   // net interest per account   // partly covered by a newer analysis: only its own months
  }
  for (const h of d.Holdings) {
    const toPln = v => Calc.toPln(v, h.Currency, s);
    const hist = (h.History || []).filter(x => x && x.Date);
    if (!(h.Amount > 0) && !hist.length) continue;
    const a = get(h.Id, h.Name);
    for (const x of hist) { const t = monthStart(parseDate(x.Date)).getTime(); if (!a.pts.has(t) || t === now) a.pts.set(t, toPln(x.Amount)); }
    a.pts.set(now, toPln(h.Amount));                // today's amount is what you have now
  }
  const list = [...acc.entries()].map(([id, a]) => ({ ...a, id })).filter(a => a.pts.size);
  if (!list.length) return null;
  const first = Math.min(...list.flatMap(a => [...a.pts.keys()]), now);
  const months = []; for (let m = new Date(first); m.getTime() <= now; m = addMonths(m, 1)) months.push(m);
  const accounts = list.map((a, i) => {
    let last = null; const startT = Math.min(...a.pts.keys());
    const fl = k => months.map(m => (a.flows?.get(m.getTime()) || {})[k] || 0).concat(Array(AHEAD).fill(null));
    return { key: "acc" + i, id: a.id, label: a.label, net: a.net || 0, color: COLORS[i % COLORS.length],
      flows: { cr: fl("cr"), db: fl("db"), int: fl("int"), fee: fl("fee"), gross: fl("gross") },
      values: months.map(m => { const t = m.getTime(); if (a.pts.has(t)) last = a.pts.get(t); return t < startT ? null : last; }) };
  });
  const total = months.map((_, i) => accounts.reduce((sum, a) => sum + (a.values[i] || 0), 0));
  // Forecast: 12 months with today's rates (after the 19% tax) and your standing orders
  const v = d.Holdings.reduce((x, h) => x + Calc.toPln(h.Amount, h.Currency, s), 0);
  const yearly = d.Holdings.reduce((x, h) => x + Calc.toPln(h.Amount, h.Currency, s) * currentRate(h) / 100, 0);
  const r = v > 0 ? yearly / v : 0;
  const dep = d.Holdings.reduce((x, h) => x + (h.Deposit > 0 ? h.Deposit * (FREQUENCIES.find(f => f[0] === (h.DepositFrequency || "Monthly"))?.[1] || 1) : 0), 0);
  const fut = []; let b = total[total.length - 1];
  for (let k = 1; k <= AHEAD; k++) { b = b * (1 + r / 12 * (1 - BELKA)) + dep; fut.push(b); }
  const flowAt = (k) => months.map(m => (flows.get(m.getTime()) || {})[k] || 0).concat(Array(AHEAD).fill(null));
  return { months, accounts, total, fut, dep, r, netTotal, grossTotal, gross: flowAt("gross"),
    credits: flowAt("cr"), debits: flowAt("db"), interest: flowAt("int"), fees: flowAt("fee") };
}
export function savingsChartCard(d) {
  const AHEAD = Math.min(MAX_AHEAD, Math.max(0, +d.Settings.SavingsForecast || 0));
  const x = savingsData(d, AHEAD); if (!x) return "";
  const n = x.months.length, short = m => m.toLocaleDateString(lang(), { month: "short", year: "2-digit" });
  const labels = [...x.months, ...Array.from({ length: AHEAD }, (_, k) => addMonths(x.months[n - 1], k + 1))].map(short);
  const pad = vals => vals.concat(Array(AHEAD).fill(null));
  const lines = [{ key: "total", label: T("Total balance"), color: "var(--primary)", values: pad(x.total), main: true }];
  if (x.accounts.length > 1) x.accounts.forEach(a => lines.push({ ...a, values: pad(a.values) }));
  if (AHEAD) lines.push({ key: "forecast", label: T("Forecast"), color: "var(--primary)", dashed: true, values: [...Array(n - 1).fill(null), x.total[n - 1], ...x.fut] });
  // Credits, debits, interest and fees follow the accounts you show: hide an account's line and its movements go too
  const hid = new Set(d.Settings.SavingsChartHidden || []);
  const shownAcc = x.accounts.length > 1 ? x.accounts.filter(a => !hid.has(a.key)) : [];
  const only = shownAcc.length && shownAcc.length < x.accounts.length ? shownAcc : null;
  const fsum = k => only ? only[0].flows[k].map((_, i) => only.reduce((s, a) => s + (a.flows[k][i] || 0), 0)) : null;
  if (only) Object.assign(x, { credits: fsum("cr"), debits: fsum("db"), interest: fsum("int"), fees: fsum("fee"), gross: fsum("gross") },
    { netTotal: only.reduce((s, a) => s + a.net, 0), grossTotal: fsum("gross").reduce((s, v) => s + (v || 0), 0) });
  const forWhom = only ? " – " + only.map(a => a.label).join(", ") : "";
  const bars = [
    { key: "cr", label: T("Credits (deposits)"), color: "#3B82F6", values: x.credits, left: true },
    { key: "int", label: T("Net interest (after tax)"), color: "#84CC16", values: x.interest,
      tips: x.interest.map((v, i) => v === null ? "" : "\n" + T("Gross interest") + ": " + pln(x.gross[i] || 0) + "\n" + T("Withholding tax (Belka, 19%)") + ": −" + pln(Math.max(0, (x.gross[i] || 0) - v)) + "\n" + T("Net interest (after tax)") + ": " + pln(v)) },
    { key: "db", label: T("Debits (withdrawals)"), color: "#F59E0B", values: x.debits, left: true },
    { key: "fee", label: T("Fees & charges"), color: "#E5484D", values: x.fees },
  ];
  // Series with no data at all (e.g. interest and fees when only a current account was imported) are left out
  for (let i = bars.length - 1; i >= 0; i--) if (!bars[i].values.some(v => v)) bars.splice(i, 1);
  if (only) bars.forEach(b => b.label += forWhom);
  const base = only ? x.total.map((_, i) => only.reduce((s, a) => s + (a.values[i] || 0), 0)) : x.total;   // the figures follow the shown accounts too
  const sum = a => a.reduce((p, q) => p + q, 0), start = base.find(v => v > 0) || 0, end = base[n - 1];
  const fmtV = Object.assign(v => pln(v), { forecast: T("Forecast") });
  const axis = v => v >= 1000 ? +(v / 1000).toFixed(1) + "k" : String(+v.toFixed(v < 10 ? 1 : 0));
  const fig = (l, v, cls = "") => `<div><span>${esc(l)}</span><b class="${cls}">${esc(v)}</b></div>`;
  const keys = [...lines, ...bars].map(sr => `<button class="wave-key${hid.has(sr.key) ? " off" : ""}" data-sav="${sr.key}" style="--c:${sr.color}"><i${sr.dashed ? ' class="dash"' : ""}></i>${esc(sr.label)}</button>`).join("");
  return card(heading(T("Savings balance"), "📈") +
    `<div class="sav-figures">${fig(only ? T("Balance") + forWhom : T("Total balance"), pln(end))}${n > 1 ? fig(T("Net change since {0}", monthName(x.months[base.findIndex(v => v > 0)] || x.months[0])), (end - start >= 0 ? "+" : "−") + pln(Math.abs(end - start)), end >= start ? "good" : "bad") : ""}
      ${sum(x.interest) ? `<div data-tip="${esc(T("Gross interest") + ": " + pln(x.grossTotal) + "\n" + T("Withholding tax (Belka, 19%)") + ": −" + pln(x.grossTotal - x.netTotal) + "\n" + T("Net interest (after tax)") + ": " + pln(x.netTotal))}"><span>${esc(T("Net interest (after tax)"))} ⓘ</span><b class="good">+${esc(pln(x.netTotal || sum(x.interest)))}</b></div>` : ""}${sum(x.fees) ? fig(T("Fees & charges"), "−" + pln(sum(x.fees)), "bad") : ""}
      ${AHEAD ? fig(T("Forecast in {0} months", AHEAD), pln(x.fut[AHEAD - 1])) : ""}
      <label class="sav-ahead"><span>${esc(T("Forecast"))}</span><select data-sav-ahead>${[[0, T("Off")], [1, T("1 month")], [3, T("{0} months", 3)], [6, T("{0} months", 6)]].map(([v, l]) => `<option value="${v}"${v === AHEAD ? " selected" : ""}>${esc(l)}</option>`).join("")}</select></label></div>` +
    `<div class="wave-legend">${keys}</div>` + savingsChart(labels, lines, bars, axis, fmtV, hid, n, ...(window.innerWidth < 700 ? [760, 230] : [1500, 190])) +
    (n === 1 ? `<p class="hint">💡 ${esc(T("Only today's balance is known so far. Import the statement of your savings account (button at the top right) to see how the balance developed month by month."))}</p>` : "") +
    hint(T("Closing balance of each month, from your statement analyses and the amounts you entered. Credits and debits per month (left scale), interest and fees per month (right scale) come from imported statements. Forecast (optional): today's rates after tax, plus your standing orders. Click a name to show or hide it.")), "wide fixed sav-chart-card");
}
export function bindSavingsChart(el, d) {
  el.querySelector("[data-sav-ahead]")?.addEventListener("change", e => { d.Settings.SavingsForecast = +e.target.value; save(); App.refresh(); });
  el.querySelectorAll("[data-sav]").forEach(b => b.onclick = () => {
    const h = new Set(d.Settings.SavingsChartHidden || []), k = b.dataset.sav;
    h.has(k) ? h.delete(k) : h.add(k); d.Settings.SavingsChartHidden = [...h]; save(); App.refresh();
  });
}
