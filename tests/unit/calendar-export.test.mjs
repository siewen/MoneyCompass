// MC-RELEASE-01 (FR-10): calendar files and the Google link. The files are read back by a small RFC 5545 reader of this test and their recurrence rules are
// expanded day by day here; the expected dates come from a rule written out in this file, not from core.js. Synthetic data, fixed clock (4 December 2026).
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import { schedule } from "../../docs/app/js/calendar.js";
import * as ics from "../../docs/app/js/ics.js";
import * as cx from "../../docs/app/js/calendar-export.js";

const NOW = new Date(2026, 11, 4, 12), day = (y, m, d) => new Date(y, m - 1, d), iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00`;
const key = d => d.getFullYear() * 10000 + (d.getMonth() + 1) * 100 + d.getDate(), plus = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n), whole = (a, b) => Math.round((b - a) / 86400000);
const monthDays = (y, m) => [31, (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];
beforeEach(async () => { resetStorage(); await core.startStorage(); core.license.current = { name: "SYNTH TEST", pro: true }; mock.timers.enable({ apis: ["Date"], now: NOW }); });
afterEach(async () => { mock.timers.reset(); core.license.current = null; await core.flush(); });

/** Independent reader: CRLF, lines of at most 75 octets, unfolding, properties and nesting. */
function read(text) {
  assert.ok(text.endsWith("\r\n")); assert.equal(text.replace(/\r\n/g, "").search(/[\r\n]/), -1, "only CRLF");
  for (const l of text.split("\r\n")) { assert.ok(Buffer.byteLength(l) <= 75, "line longer than 75 octets: " + l); assert.ok(!l.includes("\uFFFD") && l.isWellFormed(), "cut character"); }
  const lines = text.slice(0, -2).replace(/\r\n[ \t]/g, "").split("\r\n"), root = { name: "", kids: [], p: {} }, stack = [root];
  for (const l of lines) {
    const m = /^([A-Z-]+)((?:;[A-Z-]+=[^:;]+)*):(.*)$/.exec(l); assert.ok(m, "not a content line: " + l); const [, n, par, v] = m, top = stack.at(-1);
    if (n === "BEGIN") { const c = { name: v, kids: [], p: {}, par: {} }; top.kids.push(c); stack.push(c); } else if (n === "END") assert.equal(stack.pop().name, v); else { assert.ok(!(n in top.p), n + " twice"); top.p[n] = v; top.par[n] = par; }
  }
  assert.equal(stack.length, 1); assert.equal(root.kids.length, 1); const cal = root.kids[0]; assert.equal(cal.name, "VCALENDAR"); assert.equal(cal.p.VERSION, "2.0"); assert.ok(cal.p.PRODID);
  const ev = cal.kids.map(k => { assert.equal(k.name, "VEVENT"); for (const n of ["UID", "DTSTAMP", "DTSTART", "DTEND", "SUMMARY"]) assert.ok(k.p[n], n);
    assert.match(k.p.DTSTAMP, /^\d{8}T\d{6}Z$/); assert.equal(k.par.DTSTART, ";VALUE=DATE"); assert.equal(k.par.DTEND, ";VALUE=DATE"); assert.match(k.p.DTSTART, /^\d{8}$/);
    const a = toDay(k.p.DTSTART); assert.equal(+k.p.DTEND, key(plus(a, 1)), "DTEND is the day after (exclusive)"); return { ...k.p, start: a, alarm: k.kids[0]?.p || null, text: un(k.p.SUMMARY), details: un(k.p.DESCRIPTION || "") }; });
  return { cal, events: ev };
}
const toDay = s => day(+s.slice(0, 4), +s.slice(4, 6), +s.slice(6, 8)), un = s => s.replace(/\\([\\;,nN])/g, (_, c) => /n/i.test(c) ? "\n" : c);
/** Independent expansion of the few rule forms the export uses: every day from DTSTART to the limit is looked at. */
function expand(e, to) {
  if (!e.RRULE) return e.start <= to ? [key(e.start)] : [];
  const r = Object.fromEntries(e.RRULE.split(";").map(x => x.split("="))), n = +(r.INTERVAL || 1), out = [], s = e.start, until = r.UNTIL ? toDay(r.UNTIL) : null;
  for (const k of Object.keys(r)) assert.ok(["FREQ", "INTERVAL", "BYDAY", "BYMONTHDAY", "BYMONTH", "UNTIL"].includes(k), "unexpected part " + k);
  for (let t = s; t <= to && (!until || t <= until); t = plus(t, 1)) {
    const months = (t.getFullYear() - s.getFullYear()) * 12 + t.getMonth() - s.getMonth();
    const hit = r.FREQ === "DAILY" ? whole(s, t) % n === 0 : r.FREQ === "WEEKLY" ? whole(s, t) % (7 * n) === 0 && r.BYDAY === ["SU", "MO", "TU", "WE", "TH", "FR", "SA"][t.getDay()]
      : r.FREQ === "MONTHLY" ? months % n === 0 && t.getDate() === +r.BYMONTHDAY : r.FREQ === "YEARLY" ? (t.getFullYear() - s.getFullYear()) % n === 0 && t.getMonth() + 1 === +r.BYMONTH && t.getDate() === +r.BYMONTHDAY : assert.fail(r.FREQ);
    if (hit) out.push(key(t));
  }
  return out;
}
/** The payment days as the app's rules describe them in words: every n days from the first date; every n months on the same day, or on the last day of a shorter month. */
function wanted(freq, anchor, from, to, start, end) {
  const M = { Monthly: 1, Quarterly: 3, "Twice a year": 6, Yearly: 12 }, D = { Daily: 1, Weekly: 7, "Every 2 weeks": 14 }, c = /^Every:(\d+):(.)$/.exec(freq);
  const days = D[freq] || (c?.[2] === "d" ? +c[1] : c?.[2] === "w" ? 7 * c[1] : 0), months = M[freq] || (c?.[2] === "m" ? +c[1] : 0), out = [];
  for (let t = from; t <= to; t = plus(t, 1)) {
    if ((start && t < start) || (end && t > end)) continue;
    const gap = (t.getFullYear() - anchor.getFullYear()) * 12 + t.getMonth() - anchor.getMonth();
    if (freq === "One-time" ? +t === +anchor : days ? whole(anchor, t) % days === 0 : gap % months === 0 && t.getDate() === Math.min(anchor.getDate(), monthDays(t.getFullYear(), t.getMonth()))) out.push(key(t));
  }
  return out;
}
const pay = (Id, x = {}) => ({ Id, Name: "SYNTH " + Id, Kind: "expense", Category: "Hobbies & leisure", Amount: 123.45, Frequency: "Monthly", Date: iso(2026, 12, 15), EndDate: null, Active: true, ...x });
const profile = (x = {}) => core.normalise({ Incomes: [], Expenses: [], Holdings: [], Recurring: [], Settings: { ProfileName: "SYNTH private person", Language: "en" }, ...x });
const file = async (d, what, opts = {}, reminder = "none") => { const list = await cx.exportEvents(d, what, opts, "synthetic-profile-id"); return { list, ...read(ics.icsFile(list, { reminder, now: new Date() })), raw: ics.icsFile(list, { reminder, now: new Date() }) }; };

test("TC-REL-060 FR-10 a calendar file has the required structure: CRLF, folded at 75 octets without cutting a character, escaped text, all-day days, UTC stamp", async () => {
  const name = "Zażółć gęślą jaźń; czynsz, C:\\dom\nl'été 🍞🏠 " + "ś".repeat(60) + "🍞".repeat(20), r = await file(profile({ Recurring: [pay("a", { Name: name })] }), { scope: "series", keys: ["recurring:a"] }, { details: true, amounts: true });
  assert.equal(r.events.length, 1); const e = r.events[0]; assert.ok(e.text.startsWith(name.replace(/\u00A0/g, " ")), "text comes back unchanged"); assert.match(e.text, /−123[.,]45/); assert.equal(e.DTSTAMP, NOW.toISOString().replace(/[-:]|\.\d+/g, "")); assert.equal(e.DTSTART, "20261215"); assert.equal(e.DTEND, "20261216");
  assert.equal(e.TRANSP, "TRANSPARENT"); assert.equal(e.CLASS, "PRIVATE"); assert.ok(!r.raw.startsWith("\uFEFF"));
  assert.equal(ics.icsText("a;b,c\\d\r\ne\u0007f"), "a\\;b\\,c\\\\d\\ne f"); const day31 = ics.icsFile([{ uid: "u", date: day(2026, 12, 31), title: "x" }, { uid: "v", date: day(2028, 2, 28), title: "x" }, { uid: "w", date: day(2028, 2, 29), title: "x" }]);
  assert.deepEqual([...day31.matchAll(/DTEND;VALUE=DATE:(\d+)/g)].map(m => m[1]), ["20270101", "20280229", "20280301"], "year end and leap day");
  for (const n of [73, 74, 75, 76, 77, 149, 150]) for (const ch of ["a", "ś", "🍞"]) { const l = "X:" + ch.repeat(n), f = ics.fold(l); assert.equal(f.replace(/\r\n /g, ""), l); for (const p of f.split("\r\n")) assert.ok(Buffer.byteLength(p) <= 75); }
});

const FREQS = ["Daily", "Weekly", "Every 2 weeks", "Monthly", "Quarterly", "Twice a year", "Yearly", "One-time", "Every:3:d", "Every:10:d", "Every:3:w", "Every:5:m", "Every:12:m", "Every:24:m", "Every:1:m"];
test("TC-REL-061 FR-10 the exported series has exactly the payment days of MoneyCompass: every frequency, days 1 to 31, February, leap years, first payment and end", async () => {
  let series = 0, explicit = 0;
  const anchors = [day(2026, 12, 4), day(2026, 11, 28), day(2026, 8, 29), day(2026, 1, 30), day(2026, 8, 31), day(2024, 2, 29), day(2027, 2, 28), day(2027, 12, 31), day(2027, 1, 15)], to = day(2031, 6, 30);
  for (const f of FREQS) for (const a of anchors) for (const [start, end] of [[null, null], [day(2027, 2, 10), null], [null, day(2028, 3, 31)], [day(2027, 2, 10), day(2028, 2, 29)]]) {
    const d = profile({ Recurring: [pay("a", { Frequency: f, Date: core.isoDate(a), StartDate: start && core.isoDate(start), EndDate: end && core.isoDate(end) })] }), r = await file(d, { scope: "series", keys: ["recurring:a"] });
    const single = !r.events.some(e => e.RRULE), limit = single ? day(2028, 12, 4) : to, got = r.events.flatMap(e => expand(e, limit)).sort(), want = wanted(f, a, day(2026, 12, 4), limit, start, end);
    if (f !== "One-time" || want.length) assert.deepEqual(got, want, [f, key(a), start && key(start), end && key(end)].join(" ")); else if (a > day(2028, 12, 4)) assert.fail();
    if (r.events.some(e => e.RRULE)) { series++; assert.equal(r.events.length, 1); assert.equal(/UNTIL=/.test(r.events[0].RRULE), !!end); } else if (want.length > 1) explicit++;
  }
  assert.ok(series > 200 && explicit > 60, `${series} rules, ${explicit} lists of dates`);
});

test("TC-REL-062 FR-10 a payment on the 31st is not turned into a rule that skips short months; the end of the list is stated and reached", async () => {
  const d = profile({ Recurring: [pay("a", { Date: iso(2026, 10, 31) })] }), r = await file(d, { scope: "series", keys: ["recurring:a"] });
  assert.equal(r.events.some(e => e.RRULE), false); assert.deepEqual(r.events.slice(0, 6).map(e => e.DTSTART), ["20261231", "20270131", "20270228", "20270331", "20270430", "20270531"]); assert.equal(r.events.length, 24); assert.equal(r.events.find(e => e.DTSTART.startsWith("202802")).DTSTART, "20280229");
  assert.equal(cx.isExplicit(schedule(d)[0]), true); assert.equal(cx.isExplicit(schedule(profile({ Recurring: [pay("a")] }))[0]), false); assert.equal(cx.isExplicit(schedule(profile({ Recurring: [pay("a", { Frequency: "One-time" })] }))[0]), false);
});

test("TC-REL-063 FR-10 one date, a period and the series are three different things; a period never contains an unlimited series", async () => {
  const d = profile({ Incomes: [{ Id: "i", Name: "SYNTH salary", Type: "Salary", Amount: 5000, Currency: "PLN", Frequency: "Monthly", Date: iso(2026, 11, 10), Active: true }], Recurring: [pay("a"), pay("w", { Frequency: "Weekly", Date: iso(2026, 12, 1) }), pay("once", { Frequency: "One-time", Date: iso(2027, 1, 20) })] });
  const one = await file(d, { scope: "one", key: "recurring:a", date: day(2027, 1, 15) }); assert.deepEqual(one.events.map(e => [e.DTSTART, e.RRULE]), [["20270115", undefined]]);
  assert.equal((await cx.exportEvents(d, { scope: "one", key: "recurring:a", date: day(2027, 1, 16) })).length, 0, "not a payment day");
  const month = await file(d, { scope: "period", from: day(2026, 12, 1), to: day(2026, 12, 31) }); assert.ok(month.events.every(e => !e.RRULE)); assert.deepEqual(month.events.map(e => e.DTSTART), ["20261208", "20261210", "20261215", "20261215", "20261222", "20261229"], "from today on, the 1st is over");
  const some = await file(d, { scope: "period", from: day(2027, 1, 1), to: day(2027, 1, 31), keys: ["recurring:once", "income:i"] }); assert.deepEqual(some.events.map(e => e.DTSTART), ["20270110", "20270120"]);
  const all = await file(d, { scope: "series", keys: schedule(d).map(s => s.key) }); assert.deepEqual(all.events.map(e => [e.DTSTART, !!e.RRULE]), [["20261210", true], ["20261215", true], ["20261208", true], ["20270120", false]]);
});

test("TC-REL-064 FR-10 inactive and ended payments, past dates and unusable dates are not exported; loans end with the last instalment", async () => {
  const d = profile({ Recurring: [pay("off", { Active: false }), pay("over", { EndDate: iso(2026, 12, 3) }), pay("bad", { Date: "2026-13-45" }), pay("past", { Frequency: "One-time", Date: iso(2026, 12, 3) }), pay("today", { Frequency: "One-time", Date: iso(2026, 12, 4) })],
    Loans: [{ Id: "l", Name: "SYNTH loan", Remaining: 3000, MonthlyPayment: 500, RatePercent: 5, EndDate: iso(2027, 3, 10) }] }); d.Settings.Modules = ["calendar", "loans"]; core.State.data = d; d.Loans[0].EndDate = iso(2027, 3, 10);
  const r = await file(d, { scope: "series", keys: ["recurring:off", "recurring:over", "recurring:bad", "recurring:past", "recurring:today", "loan:l"] }); assert.deepEqual(r.events.flatMap(e => expand(e, day(2030, 1, 1))), [20261204, 20261210, 20270110, 20270210, 20270310]);
});

test("TC-REL-065 FR-10 by default no name, amount, account, note or profile is in the file; each is added only by its own switch; an unknown amount is never 0", async () => {
  const d = profile({ Incomes: [{ Id: "inc-id", Name: "SECRET employer", Type: "Salary", Amount: 5432.1, Currency: "PLN", Frequency: "Monthly", Date: iso(2026, 11, 10), Active: true }], Recurring: [pay("rec-id", { Name: "SECRET clinic" }), pay("unk", { Name: "SECRET unknown", Amount: null })],
    Holdings: [{ Id: "hold-id", Name: "SECRET deposit", Place: "SECRET bank", Amount: 7777, Currency: "PLN", RatePercent: 5, Deposit: 321, DepositDate: iso(2026, 12, 20), DepositFrom: "SECRET account", PromoEnd: iso(2026, 12, 12), MaturityDate: iso(2027, 1, 9) }] });
  const keys = schedule(d).map(s => s.key); assert.equal(keys.length, 6); const plain = await file(d, { scope: "series", keys });
  const FORBIDDEN = /SECRET|private person|5[\s,.]?432|123[.,]45|321|7[\s,.]?777|inc-id|rec-id|hold-id|synthetic-profile-id|PLN|zł/i; assert.ok(!FORBIDDEN.test(plain.raw.replace(/\r\n /g, "").replace(/UID:.*|SEQUENCE:.*/g, "")), "private content"); assert.ok(!/SECRET|inc-id|rec-id|hold-id|profile/.test(plain.raw));
  assert.deepEqual([...new Set(plain.events.map(e => e.text))].sort(), ["Income expected", "Payment due", "Savings promotion ends", "Term ends", "Transfer to savings"]);
  const names = await file(d, { scope: "series", keys }, { details: true }); assert.match(names.raw, /SECRET clinic/); assert.ok(!/123[.,]45|5[\s,.]?432/.test(names.raw.replace(/UID:.*/g, ""))); assert.match(names.raw.replace(/\r\n /g, ""), /SECRET account/);
  const money = await file(d, { scope: "series", keys }, { amounts: true }); assert.ok(!/SECRET/.test(money.raw)); assert.deepEqual(money.events.map(e => /\d/.test(e.text)), [true, true, false, true, false, false], "unknown amount, promotion and term carry no amount"); assert.ok(!/NaN|null|undefined/.test(money.raw));
  for (const e of plain.events) { assert.match(e.UID, /^[0-9a-f]{32}@moneycompass$/); assert.match(e.details, /Planned date from MoneyCompass/); }
});

test("TC-REL-066 FR-10 the same event keeps its identity in every export, also after a change; a later export has a higher SEQUENCE; other dates, payments and profiles differ", async () => {
  const d = profile({ Recurring: [pay("a"), pay("b")] }), both = { scope: "series", keys: ["recurring:a", "recurring:b"] }, first = (await file(d, both)).events; assert.notEqual(first[0].UID, first[1].UID);
  const again = (await file(d, both)).events; assert.deepEqual(again.map(e => e.UID), first.map(e => e.UID)); d.Recurring[0].Amount = 999; d.Recurring[0].Name = "SYNTH renamed"; d.Recurring[0].Date = iso(2026, 12, 18); mock.timers.setTime(+NOW + 120000);
  const later = (await file(d, both, { details: true, amounts: true })).events; assert.equal(later[0].UID, first[0].UID); assert.equal(later[0].DTSTART, "20261218"); assert.equal(+later[0].SEQUENCE, +first[0].SEQUENCE + 2); assert.ok(+later[0].SEQUENCE < 2 ** 31); assert.ok(later[0].DTSTAMP > first[0].DTSTAMP);
  const p = await cx.exportEvents(d, { scope: "period", from: day(2026, 12, 1), to: day(2027, 12, 31) }, {}, "synthetic-profile-id"); assert.equal(new Set(p.map(e => e.uid)).size, p.length, "each date has its own identity");
  const other = await cx.exportEvents(d, both, {}, "another profile"); assert.notEqual(other[0].uid, first[0].UID); assert.equal((await cx.exportEvents(d, { scope: "one", key: "recurring:a", date: day(2027, 1, 18) }, {}, "synthetic-profile-id"))[0].uid, p.find(e => e.key === "recurring:a" && key(e.date) === 20270118).uid, "one date and the same date of a period are one event");
});

test("TC-REL-067 FR-10 reminder: none, on the day, 1 and 3 days before at 9:00; the rest of the event does not change", async () => {
  const d = profile({ Recurring: [pay("a")] }), w = { scope: "series", keys: ["recurring:a"] }, at = { 0: [0, 9], 1: [-1, 9], 3: [-3, 9] };
  assert.equal((await file(d, w)).events[0].alarm, null); assert.equal((await file(d, w, {}, "unknown")).events[0].alarm, null);
  for (const n of [0, 1, 3]) { const a = (await file(d, w, {}, n)).events[0].alarm; assert.equal(a.ACTION, "DISPLAY"); assert.equal(a.DESCRIPTION, "Payment due"); const m = /^(-?)P(?:(\d+)D)?T(\d+)H$/.exec(a.TRIGGER), h = (m[1] ? -1 : 1) * ((+m[2] || 0) * 24 + +m[3]); assert.deepEqual([Math.floor(h / 24), ((h % 24) + 24) % 24], at[n]); }
});

test("TC-REL-068 FR-10 the Google link: only the documented parameters, one all-day event, every character encoded", () => {
  const e = { title: "Czynsz & prąd #1 + 50% „ą” =?", date: day(2026, 12, 31), text: "a\nb&dates=19990101" }, u = new URL(ics.googleUrl(e)); assert.equal(u.origin + u.pathname, "https://calendar.google.com/calendar/r/eventedit"); assert.equal(u.hash, "");
  assert.deepEqual([...u.searchParams], [["action", "TEMPLATE"], ["text", e.title], ["dates", "20261231/20270101"], ["details", e.text]]);
});

test("TC-REL-069 FR-10 making a file sends nothing and stores nothing", async () => {
  const d = profile({ Recurring: [pay("a")] }), before = JSON.stringify(d), calls = [], saved = { fetch: globalThis.fetch, x: globalThis.XMLHttpRequest }; globalThis.fetch = (...a) => { calls.push(a); throw new Error("network"); }; globalThis.XMLHttpRequest = class { constructor() { calls.push("xhr"); } };
  try { await file(d, { scope: "series", keys: ["recurring:a"] }, { details: true, amounts: true }, 1); } finally { globalThis.fetch = saved.fetch; globalThis.XMLHttpRequest = saved.x; }
  assert.deepEqual(calls, []); assert.equal(JSON.stringify(d), before);
});
