// MC-RELEASE-01 (FR-10): writes calendar files (.ics, RFC 5545) and the Google Calendar link. Pure functions: no screen, no storage, no network.
// MoneyCompass knows days, not times, so every event is an all-day event. What goes into an event is decided by calendar-export.js; by default no amount,
// no name and no account.
import { parseCustom } from "./core.js";

export const PRODID = "-//Siewen//MoneyCompass//EN";
const pad = (n, w = 2) => String(n).padStart(w, "0");
/** 20261210 – a calendar day, in the user's own calendar (no time zone involved). */
export const icsDay = d => pad(d.getFullYear(), 4) + pad(d.getMonth() + 1) + pad(d.getDate());
const nextDay = d => new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1);
/** 20261204T111500Z – a moment in UTC. */
export const icsStamp = t => pad(t.getUTCFullYear(), 4) + pad(t.getUTCMonth() + 1) + pad(t.getUTCDate()) + "T" + pad(t.getUTCHours()) + pad(t.getUTCMinutes()) + pad(t.getUTCSeconds()) + "Z";
/** TEXT (RFC 5545, 3.3.11): backslash, semicolon, comma and line breaks are escaped; other control characters are left out. */
export const icsText = s => String(s ?? "").replace(/\r\n?/g, "\n").replace(/[\u0000-\u0009\u000B-\u001F\u007F]/g, " ").replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const bytes = new TextEncoder();
/** Content lines are at most 75 octets long; longer ones go on in the next line after a space (3.1). A character is never cut in two. */
export function fold(line) {
  const out = []; let cur = "", size = 0;
  for (const ch of line) { const n = bytes.encode(ch).length; if (size + n > 75) { out.push(cur); cur = " "; size = 1; } cur += ch; size += n; }
  out.push(cur); return out.join("\r\n");
}

const MONTHS = { Monthly: 1, Quarterly: 3, "Twice a year": 6, Yearly: 12 }, WEEKDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
/** The RRULE that gives exactly MoneyCompass's payment days from "first" on, or null when there is none: a payment on the 29th, 30th or 31st moves to the
 *  last day of a shorter month (29 February to the 28th), which a recurrence rule would skip. Such payments are written as single dates.
 *  rule: { Date, Frequency, EndDate }; anchor: the day the rule counts from. Only forms that Outlook documents as supported. */
export function recurrence(frequency, anchor, first, end = null) {
  const c = parseCustom(frequency), until = end ? ";UNTIL=" + icsDay(end) : "";
  if (frequency === "Daily") return "FREQ=DAILY" + until;
  if (c?.unit === "d") return `FREQ=DAILY;INTERVAL=${c.n}${until}`;
  const weeks = frequency === "Weekly" ? 1 : frequency === "Every 2 weeks" ? 2 : c?.unit === "w" ? c.n : 0;
  if (weeks) return `FREQ=WEEKLY;INTERVAL=${weeks};BYDAY=${WEEKDAY[first.getDay()]}${until}`;
  const months = MONTHS[frequency] || (c ? c.n : 0); if (!months) return null;
  const day = anchor.getDate();
  if (months % 12 === 0) return day === 29 && anchor.getMonth() === 1 ? null : `FREQ=YEARLY;INTERVAL=${months / 12};BYMONTHDAY=${day};BYMONTH=${anchor.getMonth() + 1}${until}`;
  return day > 28 ? null : `FREQ=MONTHLY;INTERVAL=${months};BYMONTHDAY=${day}${until}`;
}

/** A stable, opaque identity: SHA-256 of the profile's internal id and the key of the source (and the day, for a single date). Nothing can be read from it. */
export async function icsUid(profile, key, day = "") {
  const h = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.encode(["MoneyCompass calendar", profile, key, day].join("\u0000"))));
  return [...h.slice(0, 16)].map(b => pad(b.toString(16))).join("") + "@moneycompass";
}
/** Reminder in the calendar file: days before → when it goes off (9 in the morning), null = none. */
export const ALARMS = { none: null, 0: "PT9H", 1: "-PT15H", 3: "-P2DT15H" };
/**
 * The file. events: [{ uid, date, title, text?, rrule? }], reminder: "none" | 0 | 1 | 3.
 * The same event always has the same UID. A later export of it carries a higher SEQUENCE (minutes since 2020) and a new DTSTAMP, so a calendar that
 * updates events by UID takes the newer one; nothing has to be remembered for that.
 */
export function icsFile(events, { reminder = "none", now = new Date() } = {}) {
  const stamp = icsStamp(now), seq = Math.max(0, Math.floor((now.getTime() - Date.UTC(2020, 0, 1)) / 60000)), alarm = ALARMS[reminder] ?? null;
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:" + PRODID, "CALSCALE:GREGORIAN", "METHOD:PUBLISH"];
  for (const e of events) {
    lines.push("BEGIN:VEVENT", "UID:" + e.uid, "DTSTAMP:" + stamp, "SEQUENCE:" + seq, "DTSTART;VALUE=DATE:" + icsDay(e.date), "DTEND;VALUE=DATE:" + icsDay(nextDay(e.date)));
    if (e.rrule) lines.push("RRULE:" + e.rrule);
    lines.push("SUMMARY:" + icsText(e.title)); if (e.text) lines.push("DESCRIPTION:" + icsText(e.text));
    lines.push("CLASS:PRIVATE", "TRANSP:TRANSPARENT");
    if (alarm) lines.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + icsText(e.title), "TRIGGER:" + alarm, "END:VALARM");
    lines.push("END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return lines.map(fold).join("\r\n") + "\r\n";
}
/** Google Calendar: the address of its form for ONE all-day event (action, dates, text and details are the parameters Google documents; a repeat or a
 *  reminder is not among them). Opening it sends these texts to Google; the user checks and saves the event there. */
export const googleUrl = e => "https://calendar.google.com/calendar/r/eventedit?" + [["action", "TEMPLATE"], ["text", e.title], ["dates", icsDay(e.date) + "/" + icsDay(nextDay(e.date))], ...(e.text ? [["details", e.text]] : [])]
  .map(([k, v]) => k + "=" + encodeURIComponent(v)).join("&");
