// MC-RELEASE-01: the optional date fields StartDate (regular payment, FR-09) and MaturityDate / MaturityRemind (savings, FR-08), and the reminders (FR-06).
// They are additive: no schema version, no migration; a profile without them is not changed. Synthetic data, fixed clock (4 December 2026).
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach, mock } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";
import * as calendar from "../../docs/app/js/calendar.js";
import * as advice from "../../docs/app/js/advice.js";
import { Rates } from "../../docs/app/js/rates.js";

const iso = (y, m, d) => `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}T00:00:00`, copy = x => JSON.parse(JSON.stringify(x));
const holding = (Id, x = {}) => ({ Id, Name: "SYNTH " + Id, Place: "Bank", Amount: 10000, Currency: "PLN", RatePercent: 5, Safe: true, ...x });
const regular = (Id, x = {}) => ({ Id, Name: "SYNTH " + Id, Kind: "expense", Category: "Hobbies & leisure", Amount: 100, Frequency: "Monthly", Date: iso(2026, 12, 15), EndDate: null, Active: true, ...x });
const profile = (x = {}) => core.normalise(copy({ Incomes: [], Expenses: [{ Id: "e", Date: iso(2026, 11, 2), Amount: 12.34, Category: "Food & groceries", Description: "SYNTH", Essential: true }],
  Holdings: [holding("deposit", { MaturityDate: iso(2026, 12, 9), MaturityRemind: 14 }), holding("account")], Recurring: [regular("new", { StartDate: iso(2027, 2, 15), EndDate: iso(2027, 12, 31) }), regular("old")], Settings: { ProfileName: "SYNTH dates", Language: "en" }, ...x }));
const dates = d => [d.Holdings.map(h => [h.Id, h.MaturityDate, h.MaturityRemind]), d.Recurring.map(r => [r.Id, r.StartDate, r.EndDate])];
const WANT = [[["deposit", iso(2026, 12, 9), 14], ["account", undefined, undefined]], [["new", iso(2027, 2, 15), iso(2027, 12, 31)], ["old", undefined, null]]];
beforeEach(async () => { resetStorage(); await core.startStorage(); crypt.forgetFileKeys(); mock.timers.enable({ apis: ["Date"], now: new Date(2026, 11, 4, 12) }); });
afterEach(async () => { mock.timers.reset(); await core.flush(); });

test("TC-REL-050 FR-08 FR-09 the date fields survive saving and loading, an unprotected backup, a password backup and the restore", async () => {
  assert.equal((await core.replaceData(profile())).ok, true); assert.deepEqual(dates(core.State.data), WANT); await core.flush(); await core.startStorage(); assert.deepEqual(dates(core.State.data), WANT, "stored and read again");
  const plain = await crypt.readBackupText(await crypt.backupFileText(core.State.data), async () => assert.fail("no password")); assert.deepEqual(dates(plain.data), WANT, "unprotected backup");
  assert.equal(await crypt.setFilePassword("synthetic-password-dates"), true); const text = await crypt.backupFileText(core.State.data); assert.ok(!text.includes("2027-02-15"), "encrypted");
  const enc = await crypt.readBackupText(text, async () => "synthetic-password-dates"); assert.deepEqual(dates(enc.data), WANT, "password backup");
  core.State.data.Holdings[0].MaturityDate = null; core.State.data.Recurring[0].StartDate = null; core.save(); await core.flush();
  assert.equal((await core.replaceData(enc.data)).ok, true); await core.startStorage(); assert.deepEqual(dates(core.State.data), WANT, "restored");
});

test("TC-REL-051 FR-08 FR-09 a profile and a backup of an earlier version load unchanged: no date is invented, every record stays as it was", async () => {
  const text = await readFile(new URL("../fixtures/legacy-profile-v1.json", import.meta.url), "utf8"), before = JSON.parse(text);
  const r = await crypt.readBackupText(text, async () => assert.fail("no password")); assert.equal((await core.replaceData(r.data)).ok, true); await core.startStorage(); const d = core.State.data;
  for (const k of ["Incomes", "Expenses", "Holdings", "Loans", "Recurring"]) { assert.equal((d[k] || []).length, (before[k] || []).length, k); for (const x of d[k] || []) for (const f of ["StartDate", "MaturityDate", "MaturityRemind"]) assert.ok(!(f in x) || (before[k].find(y => y.Id === x.Id) || {})[f] === x[f], `${k}: ${f} invented`); }
  assert.deepEqual(d.Holdings.map(core.maturity), d.Holdings.map(() => null)); assert.equal(core.dueMaturities(d).length, 0);
  for (const h of before.Holdings || []) assert.deepEqual(Object.keys(d.Holdings.find(x => x.Id === h.Id)).filter(k => !(k in h)), [], "no field was added to a savings entry");
});

test("TC-REL-052 FR-08 a deleted and restored entry keeps its dates; another profile does not see them", async () => {
  await core.replaceData(profile()); const d = core.State.data, h = d.Holdings[0]; core.toBin("holding", h); d.Holdings = d.Holdings.filter(x => x !== h); assert.equal(core.dueMaturities(d).length, 0);
  core.restoreFromBin(d.Deleted[0].Id); assert.equal(core.State.data.Holdings.find(x => x.Id === "deposit").MaturityDate, iso(2026, 12, 9)); core.save(); await core.flush();
  assert.equal(advice.reminders(core.State.data).length, 1); await core.createProfile("SYNTH other", core.normalise({ Incomes: [], Expenses: [], Holdings: [], Settings: { ProfileName: "SYNTH other" } }));
  const other = core.State.data.Settings.ProfileName === "SYNTH other" ? core.State.data : core.normalise({ Incomes: [], Expenses: [], Holdings: [] }); assert.equal(advice.reminders(other).length, 0);
});

test("TC-REL-053 FR-08 reminder period: 7 days by default, own number, none; today, past (60 days) and missing dates", () => {
  const due = (days, x = {}) => core.dueMaturities({ Holdings: [holding("h", { MaturityDate: core.isoDate(core.addDays(core.today(), days)), ...x })] }).length;
  assert.deepEqual([8, 7, 1, 0, -1, -60, -61].map(n => due(n)), [0, 1, 1, 1, 1, 1, 0]); assert.deepEqual([14, 15].map(n => due(n, { MaturityRemind: 14 })), [1, 0]); assert.equal(due(1, { MaturityRemind: 0 }), 0); assert.equal(due(0, { MaturityRemind: 0 }), 1);
  assert.equal(due(0, { MaturityRemind: -1 }), 0, "no reminder wanted"); for (const bad of ["7", 3.5, 9999, null, NaN]) assert.equal(due(7, { MaturityRemind: bad }), 1, "an unusable number means the default: " + bad);
  for (const bad of [null, "", undefined, "abc", "2026-13-45"]) assert.equal(core.maturity(holding("h", { MaturityDate: bad })), null);
  const m = core.maturity(holding("h", { MaturityDate: iso(2028, 2, 29) })); assert.equal(core.inputDate(m.end), "2028-02-29"); assert.equal(m.daysLeft, 452);
});

test("TC-REL-054 FR-06 the reminder list does not depend on the guide or the news; 'Don't remind me again' holds for that date only", () => {
  const d = profile({ Holdings: [holding("promo", { PromoEnd: iso(2026, 12, 14), RateAfter: 1 }), holding("deposit", { MaturityDate: iso(2026, 12, 9) })] }); d.Settings.GuideHidden = false; d.Settings.TourDone = false;
  const list = () => advice.reminders(d).map(r => r.kind + ":" + r.p.daysLeft); assert.deepEqual(list(), ["maturity:5", "promo:10"]);
  const key = advice.reminders(d)[0].key; mock.timers.setTime(+new Date(2026, 11, 5, 12)); assert.equal(advice.reminders(d)[0].key, key, "the same reminder on the next day (the bell is not marked as new again)");
  d.Holdings[1].MaturityDone = d.Holdings[1].MaturityDate; d.Holdings[0].PromoDone = d.Holdings[0].PromoEnd; assert.deepEqual(list(), []);
  d.Holdings[1].MaturityDate = iso(2026, 12, 10); assert.deepEqual(list(), ["maturity:5"], "a new date reminds again");
});

test("TC-REL-055 FR-06 an expired or unverified offer is never the suggestion of a reminder", () => {
  const h = holding("promo", { PromoEnd: iso(2026, 12, 14), RateAfter: 0.5 }), d = profile({ Holdings: [h] }), offer = x => ({ Id: "o", Bank: "SYNTH bank", Name: "", Rate: 9, Days: 90, MaxAmount: 0, Type: "savings", ...x });
  const saved = ["savings", "deposits"].map(k => Object.getOwnPropertyDescriptor(Rates, k)); const give = list => { Object.defineProperty(Rates, "savings", { value: list, configurable: true, writable: true }); Object.defineProperty(Rates, "deposits", { value: [], configurable: true, writable: true }); };
  try { give([offer({ Current: false })]); assert.equal(advice.bestMove(d, h), null); give([offer({ Current: true })]); assert.ok(advice.bestMove(d, h)?.gain > 0); }
  finally { ["savings", "deposits"].forEach((k, i) => saved[i] ? Object.defineProperty(Rates, k, saved[i]) : delete Rates[k]); }
});

test("TC-REL-056 FR-09 an older version that does not know StartDate keeps it: the entry is stored whole, an unknown field is never dropped", async () => {
  const d = profile(); d.Recurring[0].SomethingNewer = { a: 1 }; await core.replaceData(d); await core.startStorage();
  assert.deepEqual(core.State.data.Recurring[0].SomethingNewer, { a: 1 }, "the rule every version has followed (normalise keeps what it does not know)"); assert.equal(core.State.data.Recurring[0].StartDate, iso(2027, 2, 15));
});
