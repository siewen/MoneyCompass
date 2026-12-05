// "Where should my savings go?" and promotion reminders.
// Compares what each savings entry earns now with today's best bank offers (from rates.json),
// and warns before a promotion ends – after that most banks pay only about 0.5%.
import { T, State, save, Calc, pln, rate, fmtDate, isoDate, today, addDays, uuid, license, promo, currentRate, duePromos, dueMaturities, maturity, fromPln } from "./core.js";
import { esc, card, heading, hint, popup, confirmBox, toast } from "./ui.js";
import { App } from "./app.js";
import { Rates } from "./rates.js";

const TAX = 0.81;   // 19% Belka tax

/** For one savings entry: the offer that would bring the most extra interest, after tax. */
export function bestMove(d, h) {
  const amount = Calc.toPln(h.Amount, h.Currency, d.Settings);
  if (!(amount > 0) || !h.Safe || h.Currency !== "PLN") return null;
  const p = promo(h);
  const now = currentRate(h), after = p && !p.ended && p.rateAfter !== null && p.rateAfter !== "" ? +p.rateAfter || 0 : now;
  // MC-RATES-01: a move is suggested only towards offers verified within the current window (never an older or unverified one)
  const offers = [...Rates.savings.map(o => ({ o, kind: "savings" })), ...Rates.deposits.map(o => ({ o, kind: "deposit" }))].filter(x => x.o.Current);
  let best = null;
  for (const { o, kind } of offers) {
    if (!(o.Rate > 0)) continue;
    const days = Math.min(Math.max(o.Days || 365, 30), 365);
    if (o.MaxAmount > 0 && fromPln(o.MaxAmount) === null) continue;   // MC-CALC-01: the offer's złoty limit cannot be expressed without the rate
    const moved = o.MaxAmount > 0 ? Math.min(amount, fromPln(o.MaxAmount)) : amount;
    // What the moved money would earn where it is now, over the same days (the promo may end on the way)
    const left = p && !p.ended ? Math.max(0, Math.min(days, p.daysLeft)) : 0;
    const stay = moved * (now * left + after * (days - left)) / 100 / 365 * TAX;
    const go = moved * o.Rate * days / 100 / 365 * TAX;
    const gain = go - stay;
    if (!best || gain > best.gain) best = { h, o, kind, days, moved, gain, go, stay, now, after, promoEnd: p && !p.ended ? p.end : null };
  }
  return best && best.gain >= 10 ? best : null;
}
export function moves(d) {
  return d.Holdings.map(h => bestMove(d, h)).filter(Boolean).sort((a, b) => b.gain - a.gain);
}

const offerName = o => `${o.Bank}${o.Name ? " – " + o.Name : ""}`;

// ---------------------------------------------------------------- MC-RATES-01: how a verified offer is described on every screen
const when = iso => iso ? fmtDate(iso.slice(0, 10)) + " " + new Date(iso).toTimeString().slice(0, 5) : "–";
/** "Savings account" or "12-month deposit" (the term the bank states). */
export const offerKind = o => o.Type === "deposit" ? (o.TermMonths ? T("{0}-month deposit", o.TermMonths) : T("Deposit")) : T("Savings account");
/** "Verified 03.12.2026 10:16", with a warning when the verification is older than 36 hours (aging). */
export const verifiedText = o => o.Status === "aging" ? T("Verified {0} – more than 36 hours ago", when(o.VerifiedAt)) : T("Verified {0}", when(o.VerifiedAt));
/** What the bank's page does not state, in the user's language ("" when everything is stated). */
export const missingText = o => [(o.Missing || []).length ? T("Not stated by the bank: {0}", o.Missing.map(m => T(m)).join(", ")) : "",
  o.ConditionsStatus === "partial" ? T("Conditions only partly read – check them on the bank's page.") : ""].filter(Boolean).join(" ");
/** Facts of an offer the bank states, as short labels. */
export function offerFacts(o) {
  const f = [];
  if (o.RateKind === "promotional") f.push(T("promotional rate")); else if (o.RateKind === "conditional") f.push(T("conditional rate")); else if (o.RateKind === "variable") f.push(T("variable rate")); else if (o.RateKind === "fixed") f.push(T("fixed rate"));
  if (o.NewCustomers) f.push(T("new customers only")); if (o.NewFunds) f.push(T("new money only")); if (o.AccountRequired) f.push(T("needs an account at the bank"));
  if (o.ValidTo) f.push(T("valid until {0}", fmtDate(o.ValidTo)));
  return f;
}
/** Status of the bank-offer data: how many verified offers, when, whether the last refresh failed or came from the offline copy. */
export function offerStatus() {
  const list = [...Rates.savings, ...Rates.deposits], out = [];
  if (!list.length) out.push(T("No verified bank offers are available right now, so nothing is compared. This happens when the banks' websites could not be checked recently."));
  else out.push(T("Offers verified on the banks' own websites: {0} from {1} banks. Last successful verification: {2}.", list.length, Rates.bankCount, when(Rates.checked)));
  if (list.some(o => o.Status === "aging")) out.push(T("Some offers were last verified more than 36 hours ago; they are marked as older and are never shown as the best current offer."));
  if (Rates.offline) out.push(T("Offline – showing the offers saved on this device, each with its own verification date."));
  else if (Rates.failed && Rates.lastAttempt) out.push(T("Last refresh attempt: {0} – it failed, so the offers shown are the last verified ones.", when(Rates.lastAttempt)));
  if (Rates.problem) out.push(T("The rates file could not be used ({0}). The last verified offers are kept.", Rates.problem));
  const other = Rates.excluded.filter(x => x.Type === "savings" || x.Type === "deposit").length;
  if (other) out.push(T("{0} more offers are not compared: they are listed only by comparison sites, were not verified recently, are not yet or no longer valid, or lack information that matters for the comparison (such as the conditions of a promotional rate).", other));
  out.push(T("MoneyCompass checks a small number of banks – this is not the whole market."));
  return out.join(" ");
}

/* Owner request 2026-12-04: the savings and deposit offers that are stored but NOT compared, named one by one with the plain reason
 * (the MC-RATES eligibility rule is unchanged; this only shows its result). */
export const STATUS_WHY = {
  unverified: "found only on comparison sites, not confirmed on the bank's own website",
  stale: "not checked on the bank's website in the last 72 hours",
  expired: "the offer has ended",
  "not-yet-active": "the offer has not started yet",
  conflicting: "the bank's website and other sources disagree",
  invalid: "the stored record is incomplete or invalid",
};
export const GAP_WHAT = {
  "rate type": "whether the rate is fixed, variable or promotional",
  term: "the deposit term",
  "promotion length": "how long the promotional rate lasts",
  "maximum amount": "the maximum amount",
  conditions: "the conditions",
  "official link": "a link to the bank's own page",
  "complete conditions of the promotional rate": "the full conditions of the promotional rate",
  "complete conditions of the promotion": "the full conditions of the promotion",
  "standard rate after the promotion": "the rate after the promotion",
  "new-customer requirement": "whether it is only for new customers",
  "new-funds requirement": "whether it is only for new money",
  "account requirement": "whether a current account is required",
  "eligibility (who may open it)": "who may open it",
};
/** One left-out offer's reason in plain words. */
export function excludedReason(x) {
  const gaps = (x.Reasons || []).filter(r => r.startsWith("missing ")).map(r => r.slice(8));
  const other = (x.Reasons || []).filter(r => !r.startsWith("missing "));
  const parts = other.map(r => T(STATUS_WHY[r] || r));
  if (gaps.length) parts.push(T("the bank's page does not state: {0}", gaps.map(g => T(GAP_WHAT[g] || g)).join(", ")));
  return parts.join("; ");
}
/** Left-out savings accounts and deposits, grouped by bank (banks A–Z, offers by rate). */
export function notCompared() {
  const by = new Map();
  for (const x of Rates.excluded.filter(x => x.Type === "savings" || x.Type === "deposit").sort((a, b) => (b.Rate || 0) - (a.Rate || 0) || (a.Id < b.Id ? -1 : 1))) {
    if (!by.has(x.Bank)) by.set(x.Bank, []);
    by.get(x.Bank).push({ ...x, why: excludedReason(x) });
  }
  return [...by.entries()].sort((a, b) => a[0].localeCompare(b[0], "pl")).map(([bank, offers]) => ({ bank, offers }));
}

/** The badge in the My savings list: "🎁 6% until 23.02.2027 · 12 days left". */
export function promoBadge(h) {
  const p = promo(h);
  if (!p) return "";
  const cls = p.ended ? "bad" : p.daysLeft <= 14 ? "warn" : "primary";
  const text = p.ended ? T("Promotion ended {0} – now {1}", fmtDate(p.end), rate(currentRate(h)))
    : T("{0} until {1} · {2} days left", rate(+h.RatePercent || 0), fmtDate(p.end), p.daysLeft);
  return `<span class="hint ${cls}">🎁 ${esc(text)}</span>`;
}

/** MC-RELEASE-01 (FR-08): the badge of a term deposit: "🏁 Term ends 20.12.2026 · in 16 days". */
export function maturityBadge(h) {
  const p = maturity(h);
  if (!p) return "";
  const text = p.ended ? T("Term ended {0}", fmtDate(p.end)) : p.daysLeft === 0 ? T("Term ends today") : p.daysLeft === 1 ? T("Term ends tomorrow") : T("Term ends {0} · in {1} days", fmtDate(p.end), p.daysLeft);
  return `<span class="hint ${p.ended || p.daysLeft > Math.max(0, p.before) ? "primary" : "warn"}" data-maturity="${h.Id}">🏁 ${esc(text)}</span>`;
}

/** The card in My savings (and the tip on the Overview). */
export function adviceCard(d) {
  const all = moves(d);
  const due = duePromos(d);
  const checked = String(Rates.checked).slice(0, 10);
  let body = "";
  if (due.length) body += due.map(({ h, p }) => `<p class="${p.ended ? "bad" : "warn"} promo-alert"><b>⏰ ${esc(p.ended
      ? T("The promotion at {0} ended on {1}.", h.Name, fmtDate(p.end))
      : T("The promotion at {0} ends on {1} – in {2} days.", h.Name, fmtDate(p.end), p.daysLeft))}</b></p>`).join("");
  if (!all.length) {
    const current = [...Rates.savings, ...Rates.deposits].some(o => o.Current);
    body += hint(!current ? offerStatus() : d.Holdings.some(h => h.Safe && h.Amount > 0)
      ? T("Your savings already earn about as much as today's best offers. Nothing to move right now.")
      : T("Add your savings (bank, cash) above, with their interest rate, to see where they would earn more."));
  } else {
    const shown = license.isPro ? all : all.slice(0, 1);
    body += `<div class="list">${shown.map((m, i) => `<div class="item move${i === 0 ? " best" : ""}">
      <div><b>${esc(T("Move {0} from {1}", pln(m.moved), m.h.Name))}</b>
        <span class="hint">${esc(T("to {0}", offerName(m.o)))} · ${rate(m.o.Rate)} ${esc(m.promoEnd ? T("instead of {0} (then {1})", rate(m.now), rate(m.after)) : T("instead of {0}", rate(m.now)))} · ${esc(T("{0} days", m.days))}${m.o.MaxAmount > 0 ? " · " + esc(T("up to {0}", pln(m.o.MaxAmount))) : ""}</span>
        ${m.promoEnd ? `<span class="hint warn">⏰ ${esc(T("Best moved when your promotion ends on {0}.", fmtDate(m.promoEnd)))}</span>` : ""}</div>
      <div class="right"><b class="good">+${pln(m.gain)}</b><span class="hint">${esc(T("more after tax"))}</span></div>
      <div class="row-actions"><button class="btn second small" data-offer-info="${i}">${esc(T("View Offer"))}</button>
        <button class="btn go small" data-moved="${i}">✔ ${esc(T("I moved it"))}</button></div></div>`).join("")}</div>`;
    if (!license.isPro && all.length > 1) body += `<p class="hint">🔒 ${esc(T("{0} more suggestions for your other savings with MoneyCompass Pro.", all.length - 1))}</p>`;
    body += hint(T("Promotions are usually for new money and need a personal account in that bank and some card payments – check the bank's terms. Offers checked {0}. This is a calculation, not financial advice.", fmtDate(checked)));
  }
  return card(heading(T("Where should my savings go?"), "🧭") + body, "wide advice-card");
}

export function bindAdvice(el, d) {
  const all = moves(d), shown = license.isPro ? all : all.slice(0, 1);
  el.querySelectorAll("[data-moved]").forEach(b => b.onclick = () => movedIt(shown[+b.dataset.moved]));
  el.querySelectorAll("[data-offer-info]").forEach(b => b.onclick = () => offerInfo(shown[+b.dataset.offerInfo]));
}

/** "I moved it": a new savings entry for the offer – with the promotion end date, so MoneyCompass reminds you in time. */
async function movedIt(m) {
  const d = State.data;
  const end = addDays(today(), m.days);
  if (!(await confirmBox(T("Moved to {0}?", m.o.Bank), T("MoneyCompass then:\n• takes {0} from \"{1}\"\n• adds \"{2}\" with {3} until {4}\n• reminds you 2 weeks before the promotion ends.", pln(m.moved), m.h.Name, m.o.Bank, rate(m.o.Rate), fmtDate(end)), T("Yes, update Savings"), T("Cancel")))) return;
  m.h.Amount = Math.round((m.h.Amount - m.moved) * 100) / 100;
  d.Holdings.push({ Id: uuid(), Name: m.o.Bank, Place: "Bank", Amount: m.moved, Currency: "PLN", RatePercent: m.o.Rate, Safe: true, PromoEnd: isoDate(end), RateAfter: null });
  if (m.h.Amount <= 0) d.Holdings = d.Holdings.filter(x => x !== m.h);
  save(); toast(T("Updated: {0}.", m.o.Bank)); App.refresh();
}

// ---------------------------------------------------------------- MC-RELEASE-01 (FR-06, FR-08): reminders
const SHOWN = "mc-reminded";
const shownToday = () => { try { const x = JSON.parse(localStorage.getItem(SHOWN) || "{}"); return x.day === isoDate(today()) ? x.keys || [] : []; } catch { return []; } };
const markShown = key => { try { localStorage.setItem(SHOWN, JSON.stringify({ day: isoDate(today()), keys: [...new Set([...shownToday(), key])] })); } catch { /* private window */ } };
/** Everything there is to be reminded of in this profile, the nearest first: promotions that end and terms that end. The one list behind the bell and
 *  the box at the start. "Don't remind me again" holds for that date; a changed date reminds again. key stays the same while nothing changes. */
export function reminders(d = State.data) {
  const todayIso = isoDate(today()), stage = p => p.ended ? "ended" : p.daysLeft === 0 ? "today" : "soon";
  const promos = duePromos(d).filter(x => x.h.PromoDone !== x.h.PromoEnd).map(({ h, p }) => ({ kind: "promo", h, p, key: `promo:${h.Id}:${h.PromoEnd}:${stage(p)}`, snoozed: h.PromoSnooze === todayIso, icon: "⏰",
    text: p.ended ? T("The promotion at {0} ended on {1}", h.Name, fmtDate(p.end)) : p.daysLeft === 0 ? T("The promotion at {0} ends today", h.Name) : T("The promotion at {0} ends in {1} days", h.Name, p.daysLeft) }));
  const terms = dueMaturities(d).map(({ h, p }) => ({ kind: "maturity", h, p, key: `maturity:${h.Id}:${h.MaturityDate}:${stage(p)}`, snoozed: h.MaturitySnooze === todayIso, icon: "🏁",
    text: p.ended ? T("The term of {0} ended on {1}", h.Name, fmtDate(p.end)) : p.daysLeft === 0 ? T("The term of {0} ends today", h.Name) : p.daysLeft === 1 ? T("The term of {0} ends tomorrow", h.Name) : T("The term of {0} ends in {1} days", h.Name, p.daysLeft) }));
  return [...promos, ...terms].sort((a, b) => (a.p.ended - b.p.ended) || Math.abs(a.p.daysLeft) - Math.abs(b.p.daysLeft));
}
/** The window of one reminder: what ends, and "Remind me tomorrow" / "Don't remind me again". */
export function openReminder(r) {
  const { h, p } = r, d = State.data; markShown(r.key);
  let head, body;
  if (r.kind === "promo") {
    const m = bestMove(d, h);                       // only offers verified within the current window (never an expired or unverified one)
    head = p.ended ? T("Your promotion has ended") : T("Your promotion ends soon");
    body = `<p><b>${esc(p.ended ? T("{0}: the {1} ended on {2}.", h.Name, rate(+h.RatePercent || 0), fmtDate(p.end)) : T("{0}: the {1} ends on {2} – in {3} days.", h.Name, rate(+h.RatePercent || 0), fmtDate(p.end), p.daysLeft))}</b></p>
    <p class="hint">${esc(h.RateAfter !== null && h.RateAfter !== undefined && h.RateAfter !== "" ? T("After that it pays {0}.", rate(+h.RateAfter)) : T("After a promotion most banks pay only about 0.5%."))}</p>
    ${m ? `<p class="good"><b>${esc(T("Best offer now: {0}, {1} → about {2} more after tax in {3} days.", offerName(m.o), rate(m.o.Rate), pln(m.gain), m.days))}</b></p>` : ""}`;
  } else {
    head = p.ended ? T("A term has ended") : T("A term ends soon");
    body = `<p><b>${esc(r.text)}${p.ended || p.daysLeft < 2 ? "" : esc(" (" + fmtDate(p.end) + ")")}.</b></p>
    <p class="hint">${esc(T("You entered this date. What is paid out, or whether the deposit is renewed automatically, is decided by your contract with the bank: check it there."))}</p>`;
  }
  const box = popup(`<div class="box-head"><span class="box-icon warn">${r.icon}</span><h2>${esc(head)}</h2></div>${body}
    <div class="box-buttons"><button class="btn go" data-r="show">${r.kind === "promo" ? "🧭 " + esc(T("Show me where to move it")) : esc(T("Open My Savings"))}</button>
      <button class="btn second" data-r="later">${esc(T("Remind me tomorrow"))}</button>
      <button class="btn second" data-r="done">${esc(T("Don't remind me again"))}</button></div>`, { width: 480, cls: "box" });
  const K = r.kind === "promo" ? ["PromoSnooze", "PromoDone", "PromoEnd"] : ["MaturitySnooze", "MaturityDone", "MaturityDate"];
  box.el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => {
    if (b.dataset.r === "later") h[K[0]] = isoDate(today());
    if (b.dataset.r === "done") h[K[1]] = h[K[2]];
    if (b.dataset.r !== "show") save();
    box.close();
    if (b.dataset.r === "show") App.go("portfolio"); else App.refresh();
  });
  return box;
}
/** At the start: one window for the nearest reminder, at most once a day for each one. busy = another start window (guide, news, tour) was shown:
 *  then only a short note points to the bell, where every reminder stays until it is dealt with (it never depends on finishing the guide). */
export function remindAtStart(busy = false) {
  const open = reminders().filter(r => !r.snoozed && !shownToday().includes(r.key));
  if (!open.length) return false;
  if (!busy && !document.querySelector(".popup-back.open")) { openReminder(open[0]); return true; }
  toast("🔔 " + (open.length === 1 ? open[0].text : T("{0} reminders – see the bell", open.length)));
  return true;
}


/** Opens the full "Offer details" window (score, pros and cons) for a recommended offer; the bank's site is linked from there. */
async function offerInfo(m) {
  if (!m) return;
  const { bankRowsFor, offerDetailWindow } = await import("./pages-pro.js");
  const A = Math.max(1, Math.round(m.moved)), rows = bankRowsFor(A), i = rows.findIndex(x => x.o.Id === m.o.Id);
  if (i >= 0) offerDetailWindow(rows, A, i);
}
