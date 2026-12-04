// MC-RELEASE-01 (FR-10): "Add to calendar". Payments of the Calendar module as a calendar file (.ics) for Google Calendar, Outlook and others, or one date
// through Google's own form. Everything is made from calendar.js schedule()/occurrences(): the same dates as on the page. Part of the Pro module Calendar.
import { T, State, moduleOn, fmtDate, parseDate, inputDate, validDate, today, addDays, addMonths, monthStart, monthName, pln, freqLabel, ONE_TIME } from "./core.js";
import { esc, popup, toast, download, stamp, field, select } from "./ui.js";
import { requirePro } from "./app.js";
import { schedule, occurrences } from "./calendar.js";
import { recurrence, icsUid, icsFile, googleUrl, icsDay } from "./ics.js";

/** A repeating payment that no recurrence rule describes (29th to 31st) is written as single dates for this many months. */
export const EXPLICIT_MONTHS = 24;
const isMoney = v => typeof v === "number" && Number.isFinite(v);
// Without details a calendar entry only says that something is due, not what and not how much
const GENERIC = { in: "Income expected", out: "Payment due", save: "Transfer to savings", promotion: "Savings promotion ends", maturity: "Term ends" };
/** The texts of one event. details: names, categories and accounts; amounts: the amount. Both are off unless the user switches them on. */
export function eventText(s, { details = false, amounts = false } = {}) {
  const base = details ? s.name : T(GENERIC[s.kind] || GENERIC[s.type]), money = amounts && s.type !== "info" && isMoney(s.amount) ? (s.type === "in" ? "+" : "−") + pln(s.amount).replace(/[  ]/g, " ") : "";
  return { title: base + (money ? " " + money : ""), text: [details ? s.note : "", T("Planned date from MoneyCompass. What is really paid, and when, can differ.")].filter(Boolean).join("\n") };
}
/** The next payment day of a source from today on, or null when it is switched off, over or has no date. */
export function nextDate(s, from = today()) {
  if (validDate(s.rule.Date)) for (const months of [1, 13, 1000]) { const t = occurrences(s.rule, from, addMonths(from, months))[0]; if (t) return t; }
  return null;
}
/**
 * The events of an export. what:
 *   { scope: "one", key, date }            – this date only
 *   { scope: "series", keys }              – the whole series of each source from today on (a rule without an end only when the payment has none)
 *   { scope: "period", from, to, keys? }   – every date in these days as a single event, never a series
 */
export async function exportEvents(d, what, opts = {}, profile = State.id) {
  const list = schedule(d).filter(s => validDate(s.rule.Date)), now = today(), out = [];
  const add = async (s, date, rrule = null) => out.push({ uid: await icsUid(profile, s.key, rrule ? "" : icsDay(date)), date, key: s.key, ...eventText(s, opts), ...(rrule ? { rrule } : {}) });
  if (what.scope === "one") { const s = list.find(x => x.key === what.key); if (s && occurrences(s.rule, what.date, what.date).length) await add(s, what.date); return out; }
  if (what.scope === "series") {
    for (const s of list.filter(x => what.keys.includes(x.key))) {
      const first = nextDate(s, now); if (!first) continue;
      if (s.rule.Frequency === ONE_TIME) { await add(s, first); continue; }
      const r = recurrence(s.rule.Frequency, parseDate(s.rule.Date), first, s.rule.EndDate && validDate(s.rule.EndDate) ? parseDate(s.rule.EndDate) : null);
      if (r) await add(s, first, r); else for (const t of occurrences(s.rule, first, addMonths(now, EXPLICIT_MONTHS))) await add(s, t);
    }
    return out;
  }
  const from = what.from < now ? now : what.from;
  for (const s of list.filter(x => !what.keys || what.keys.includes(x.key))) for (const t of occurrences(s.rule, from, what.to)) await add(s, t);
  return out.sort((a, b) => a.date - b.date);
}
/** Is the series of this source written as single dates for a limited time? */
export const isExplicit = s => s.rule.Frequency !== ONE_TIME && !!nextDate(s) && !recurrence(s.rule.Frequency, parseDate(s.rule.Date), nextDate(s));

const HOW = () => [
  ["Google Calendar", [T("On a computer, open calendar.google.com. Files cannot be imported in the phone app."), T("Settings (gear) → Import & export → Import."), T("Choose the file and the calendar, then Import.")]],
  ["Outlook.com", [T("Open outlook.com → Calendar → Add calendar → Upload from file."), T("Choose the file and the calendar, then Import.")]],
  [T("New Outlook for Windows"), [T("Calendar → Add calendar → Upload from file."), T("Choose the file and the calendar, then Import.")]],
  [T("Classic Outlook"), [T("File → Open & Export → Import/Export → Import an iCalendar (.ics) file."), T("Choose the file, then Import (not “Open as new”).")]]];
let lastReminder = "1";      // kept for this visit. Names and amounts are off every time the window opens: a choice made for a file must not apply to a link to Google later

/** The window. start: { key, date } (one event), { key } (one regular payment) or { month } (the page button). */
export async function openCalendarExport(start = {}) {
  if (!(await requirePro(T("Calendar"))) || !moduleOn("calendar")) return null;
  const d = State.data, all = schedule(d).filter(s => nextDate(s)), one = start.key ? all.find(s => s.key === start.key) : null;
  if (start.key && !one) { toast(T("There is no upcoming date to add."), "bad"); return null; }
  const now = today(), month = start.month && addDays(addMonths(monthStart(start.month), 1), -1) >= now ? monthStart(start.month) : monthStart(now), monthEnd = addDays(addMonths(month, 1), -1);
  const repeats = one && one.rule.Frequency !== ONE_TIME, day = start.date || (one && nextDate(one));
  const scopes = one ? [["one", T("Only this date: {0}", fmtDate(day))], ...(repeats ? [["series", T("The whole series: {0}", freqLabel(one.rule.Frequency))], ["own", T("All dates in a period")]] : [])]
    : [["next30", T("Upcoming: the next 30 days")], ["next90", T("Upcoming: the next 90 days")], ["month", T("Month: {0}", monthName(month))], ["own", T("My own period")], ["series", T("Regular payments as repeating events")]];
  const st = { scope: one && !start.date && repeats ? "series" : scopes[0][0], off: new Set(), details: false, amounts: false, reminder: lastReminder };
  const box = popup(`<div class="box-head"><span class="box-icon">📅</span><h2>${esc(T("Add to calendar"))}</h2><button type="button" class="nw-x" data-close aria-label="${esc(T("Close"))}">✕</button></div>
    <form class="cx" onsubmit="return false">
      <fieldset class="cx-scope"><legend>${esc(T("What do you want to add?"))}</legend>${scopes.map(([k, l]) => `<label class="check"><input type="radio" name="scope" value="${k}"${k === st.scope ? " checked" : ""}><span>${esc(l)}</span></label>`).join("")}
        <div class="two cx-own" hidden>${field(T("From"), `<input type="date" name="from" value="${inputDate(now)}" min="${inputDate(now)}">`)}${field(T("To"), `<input type="date" name="to" value="${inputDate(addDays(addMonths(now, 3), -1))}" min="${inputDate(now)}">`)}</div></fieldset>
      <div class="cx-list" role="group" aria-label="${esc(T("Which payments?"))}"></div>
      <fieldset><legend>${esc(T("What may the calendar see?"))}</legend>
        <label class="check"><input type="checkbox" name="details"${st.details ? " checked" : ""}><span>${esc(T("Names, categories and accounts"))}</span></label>
        <label class="check"><input type="checkbox" name="amounts"${st.amounts ? " checked" : ""}><span>${esc(T("Amounts"))}</span></label>
        <p class="hint">${esc(T("Both are off at first: the calendar then only shows that something is due. Other people or services that can see your calendar see what you switch on here."))}</p></fieldset>
      ${field(T("Reminder in your calendar"), select("reminder", [["none", T("None")], ["0", T("On that day, 9:00")], ["1", T("1 day before, 9:00")], ["3", T("3 days before, 9:00")]], st.reminder))}
      <p class="hint">${esc(T("Your calendar program decides whether it keeps this reminder. The reminders inside MoneyCompass do not depend on it."))}</p>
      <div class="cx-preview" aria-live="polite"></div>
      <div class="box-buttons cx-go"><button type="button" class="btn main" data-cx="file">⬇ ${esc(T("Download calendar file (.ics)"))}</button>
        <button type="button" class="btn second" data-cx="outlook">${esc(T("Outlook"))}</button><button type="button" class="btn second" data-cx="google">${esc(T("Google Calendar"))}</button></div>
      <p class="hint cx-note" role="status"></p>
      <details class="cx-how"><summary>${esc(T("How to import the file: Google Calendar, Outlook"))}</summary>${HOW().map(([n, steps]) => `<h3>${esc(n)}</h3><ol>${steps.map(s => `<li>${esc(s)}</li>`).join("")}</ol>`).join("")}
        <p class="hint">${esc(T("Importing the same dates again can create them twice: delete the old ones first. MoneyCompass does not keep your calendar up to date; after a change, export again."))}</p></details>
    </form>`, { width: 620, cls: "box cx-box" });
  const q = s => box.el.querySelector(s), form = q("form"), note = q(".cx-note");
  const period = () => st.scope === "next30" ? [now, addDays(now, 30)] : st.scope === "next90" ? [now, addDays(now, 90)] : st.scope === "month" ? [month < now ? now : month, monthEnd] : [parseDate(form.from.value), parseDate(form.to.value)];
  const pool = () => one ? [one] : st.scope === "series" ? all.filter(s => s.rule.Frequency !== ONE_TIME) : (() => { const [a, b] = period(); return a <= b ? all.filter(s => occurrences(s.rule, a < now ? now : a, b).length) : []; })();
  const keys = () => pool().map(s => s.key).filter(k => !st.off.has(k));
  const what = () => st.scope === "one" ? { scope: "one", key: one.key, date: day } : st.scope === "series" ? { scope: "series", keys: keys() } : { scope: "period", from: period()[0], to: period()[1], keys: keys() };
  let events = [], run = 0;
  const draw = async () => {
    const mine = ++run; q(".cx-own").hidden = st.scope !== "own";
    const p = pool(), list = q(".cx-list");
    list.innerHTML = one ? "" : `<div class="cx-lh"><b>${esc(T("Which payments?"))}</b> <button type="button" class="chip" data-all="1">${esc(T("All"))}</button> <button type="button" class="chip" data-all="0">${esc(T("None"))}</button></div>` +
      (p.length ? p.map(s => `<label class="check"><input type="checkbox" data-src="${esc(s.key)}"${st.off.has(s.key) ? "" : " checked"}><span>${esc(s.name)} <small>${esc(s.note)}</small></span></label>`).join("") : `<p class="hint">${esc(T("Nothing is planned in this period."))}</p>`);
    list.querySelectorAll("[data-src]").forEach(c => c.onchange = () => { c.checked ? st.off.delete(c.dataset.src) : st.off.add(c.dataset.src); preview(); });
    list.querySelectorAll("[data-all]").forEach(b => b.onclick = () => { for (const s of p) b.dataset.all === "1" ? st.off.delete(s.key) : st.off.add(s.key); draw(); });
    if (mine === run) await preview();
  };
  const preview = async () => {
    const mine = ++run, bad = st.scope === "own" && !(period()[0] <= period()[1]), got = bad ? [] : await exportEvents(d, what(), st); if (mine !== run) return;
    events = got;
    const series = got.filter(e => e.rrule).length, single = got.length - series, finite = st.scope === "series" && (one ? [one] : pool().filter(s => !st.off.has(s.key))).some(isExplicit);
    q(".cx-preview").innerHTML = bad ? `<p class="bad">${esc(T("The end is before the start. Please check the dates."))}</p>` : `<b>${esc(T("This goes into your calendar:"))}</b>
      <p data-cx-count="${got.length}">${esc([series ? T("{0} repeating event(s)", series) : "", single ? T("{0} single date(s)", single) : ""].filter(Boolean).join(" + ") || T("nothing selected"))}</p>
      <ul>${got.slice(0, 4).map(e => `<li>${esc(fmtDate(e.date))}: <b>${esc(e.title)}</b>${e.rrule ? " 🔁" : ""}</li>`).join("")}${got.length > 4 ? `<li>… ${esc(T("and {0} more", got.length - 4))}</li>` : ""}</ul>
      ${finite ? `<p class="hint">${esc(T("Payments on the 29th, 30th or 31st move to the last day of shorter months. They are added as single dates until {0}; export again later for the time after that.", fmtDate(addMonths(now, EXPLICIT_MONTHS))))}</p>` : ""}`;
    q('[data-cx="file"]').disabled = !got.length;
    note.textContent = "";
  };
  form.onchange = e => { const n = e.target.name; if (!n) return;
    if (n === "scope") { st.scope = e.target.value; draw(); } else if (n === "from" || n === "to") draw();
    else if (n === "details" || n === "amounts") { st[n] = e.target.checked; preview(); } else if (n === "reminder") st.reminder = lastReminder = e.target.value; };
  const howTo = () => { const h = q(".cx-how"); h.open = true; h.scrollIntoView({ block: "nearest" }); };
  q('[data-cx="file"]').onclick = async () => { const list = await exportEvents(d, what(), st); if (!list.length) return;
    download(`MoneyCompass-calendar-${stamp()}.ics`, icsFile(list, { reminder: st.reminder === "none" ? "none" : Number(st.reminder) }), "text/calendar;charset=utf-8");
    note.textContent = T("The file was saved. Nothing is in your calendar yet: import the file there."); howTo(); };
  q('[data-cx="outlook"]').onclick = () => { note.textContent = T("Outlook uses the calendar file: download it, then import it as described below. This works with Outlook.com, the new Outlook and classic Outlook."); howTo(); };
  q('[data-cx="google"]').onclick = () => {
    if (!(events.length === 1 && !events[0].rrule)) { note.textContent = T("Google's form takes one single date. For a series or several dates, download the calendar file and import it in Google Calendar."); howTo(); return; }
    if (navigator.onLine === false) { note.textContent = T("You are offline. Google Calendar needs the internet; the calendar file works without it."); return; }
    const e = events[0], ask = popup(`<div class="box-head"><span class="box-icon">↗</span><h2>${esc(T("Open Google Calendar?"))}</h2></div>
      <p>${esc(T("A new tab opens with Google's form. This information is sent to Google:"))}</p><ul><li>${esc(fmtDate(e.date))}</li><li>${esc(e.title)}</li><li>${esc(e.text)}</li></ul>
      <p class="hint">${esc(T("Check the date there and save it yourself: only then is it in your calendar. The reminder is set in Google."))}</p>
      <div class="box-buttons"><a class="btn main" data-cx-open href="${esc(googleUrl(e))}" target="_blank" rel="noopener noreferrer" referrerpolicy="no-referrer">${esc(T("Open Google Calendar"))}</a><button type="button" class="btn second" data-close>${esc(T("Cancel"))}</button></div>`, { width: 460, cls: "box" });
    ask.el.querySelector("[data-cx-open]").addEventListener("click", () => { note.textContent = T("Google's form was opened in a new tab. The event is only in your calendar after you save it there."); setTimeout(() => ask.close(), 0); });
  };
  await draw();
  return box;
}
