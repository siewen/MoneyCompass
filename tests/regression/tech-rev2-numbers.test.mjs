// MC-TECH-01 Rev2 (R01, L-12): a stored amount that cannot be read is UNKNOWN, never a committed genuine 0. It is NaN in memory (every total that depends
// on it is unknown and shown as "–"), it is written as null next to its "Unreadable" record (the original value), it stays unknown across saves and
// reloads, and only an explicit, successfully saved correction clears it – also a correction to a genuine 0. Node, IndexedDB test double, synthetic data.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, setStored, failCommits } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";
import { closeDb } from "../../docs/app/js/db.js";

const { Calc, normalise, unreadableFields, savingsRateText, healthCheck, today, addMonths, monthStart, isoDate } = core;
const day = (k, d) => isoDate(new Date(addMonths(monthStart(today()), -k).getFullYear(), addMonths(monthStart(today()), -k).getMonth(), d));
const exp = (id, amount, extra = {}) => ({ Id: id, Date: day(1, 2), Amount: amount, Category: "Food", Description: "SYNTH-" + id, Essential: true, ...extra });
const month = () => [exp("a", 600), exp("b", 400, { Date: day(1, 28) })];   // a whole month of data (first and last days), 1000 in all
const salary = (id, amount) => ({ Id: id, Date: day(1, 1), Amount: amount, Kind: "salary", Description: "SYNTH salary" });
const profile = (x = {}) => ({ Incomes: [], Expenses: [], Holdings: [], Received: [], ...x, Settings: { ProfileName: "SYNTH-REV2", Language: "en", ...(x.Settings || {}) } });
const norm = d => normalise(JSON.parse(JSON.stringify(d)));
const viaStorage = d => normalise(JSON.parse(core.profileJSON(d)));        // what a save + reload gives
const left = d => Calc.totalIncome(d) - (Calc.spending(d).essential + Calc.spending(d).nonEssential);
const unknown = v => typeof v === "number" && Number.isNaN(v);
beforeEach(() => { resetStorage(); closeDb(); });
async function open(p) { await core.startStorage(); const id = core.State.id; setStored(id, JSON.stringify(p)); closeDb(); await core.startStorage(); return id; }

test("TC-STO-107 Rev2 valid stored 0, positive and negative amounts keep their meaning; a genuine 0 is a known 0 without a record", () => {
  const d = norm(profile({ Expenses: [exp("z", 0), exp("p", 12.5), exp("n", -7.25), exp("t", "0")] }));
  assert.deepEqual(d.Expenses.map(e => e.Amount), [0, 12.5, -7.25, 0]);
  assert.ok(d.Expenses.every(e => e.Unreadable === undefined));
  assert.equal(core.amountsKnown(d), true);
  const again = viaStorage(d); assert.deepEqual(again.Expenses.map(e => e.Amount), [0, 12.5, -7.25, 0], "unchanged by a save and reload");
  assert.equal(Calc.averages(d.Expenses).essential, 5.25, "all counted with their sign");
});

test("TC-STO-108 Rev2 an unreadable expense does not increase the remaining money: spending, left over and the savings rate are unavailable", () => {
  const good = norm(profile({ Expenses: month(), Received: [salary("s", 5000)] }));
  const bad = norm(profile({ Expenses: [...month(), exp("x", "12,5x", { Date: day(1, 20) })], Received: [salary("s", 5000)] }));
  assert.equal(left(good), 4000, "control: the same profile without the unreadable expense has a result");
  assert.equal(savingsRateText(left(good), Calc.totalIncome(good)), "80%");
  assert.ok(unknown(Calc.spending(bad).essential), "spending is unknown, not 1000");
  assert.ok(!Number.isFinite(left(bad)), "left over is not available (the old rule gave the higher, complete-looking amount)");
  assert.ok(!(left(bad) >= left(good)), "never larger than without the expense");
  assert.equal(savingsRateText(left(bad), Calc.totalIncome(bad)), "–");
  assert.equal(core.pln(left(bad)), "–");
  const hc = healthCheck(bad);
  assert.equal(hc.find(r => r.label === "Savings rate")?.value, "–");
  assert.ok(hc.every(r => !/NaN|Infinity/.test(r.value)), "no row shows NaN");
});

test("TC-STO-109 Rev2 an unreadable income gives no savings rate and no health check (not a misleading ratio)", () => {
  const src = norm(profile({ Incomes: [{ Id: "i", Name: "SYNTH job", Amount: "abc", Frequency: "Monthly", Date: "2026-01-10T00:00:00", Active: true }] }));
  assert.ok(unknown(Calc.income(src).monthlyTotal));
  assert.ok(unknown(Calc.totalIncome(src)));
  assert.equal(savingsRateText(Calc.totalIncome(src) - 0, Calc.totalIncome(src)), "–");
  const rec = norm(profile({ Expenses: month(), Received: [salary("s", "5 000 zł??")] }));
  assert.ok(unknown(Calc.totalIncome(rec)), "a received salary that cannot be read: income unknown");
  assert.equal(savingsRateText(left(rec), Calc.totalIncome(rec)), "–");
  assert.deepEqual(healthCheck(rec), [], "no health check is built on an unknown income");
});

test("TC-STO-110 Rev2 unknown money settings keep the emergency fund unknown (not 0); the other settings keep the MC-TECH-01 rule", () => {
  const d = norm(profile({ Settings: { MonthlyEssentials: "abc", YearlyCosts: 1200, HelpButtonX: "left" } }));
  assert.ok(unknown(d.Settings.MonthlyEssentials)); assert.deepEqual(d.Settings.Unreadable, { MonthlyEssentials: "abc", HelpButtonX: "left" });
  const em = Calc.emergency(d.Settings);
  assert.ok(unknown(em.monthly) && unknown(em.target), "the target is unknown, not 100 zł a month");
  assert.equal(d.Settings.HelpButtonX, 0, "a non-money setting still counts as 0 (layout only)");
  const missing = norm(profile({ Settings: { UsdToPln: null } }));
  assert.equal(missing.Settings.UsdToPln, 0); assert.equal(missing.Settings.Unreadable, undefined, "null is missing information, not unreadable");
});

test("TC-STO-111 Rev2 the original stays recoverable and persistence never turns an unknown amount into 0", () => {
  const d = norm(profile({ Expenses: [exp("x", { v: 1 }), exp("y", "1e999")] }));
  const text = core.profileJSON(d), back = JSON.parse(text);
  assert.deepEqual(back.Expenses.map(e => [e.Amount, e.Unreadable]), [[null, { Amount: { v: 1 } }], [null, { Amount: "1e999" }]], "written as null next to the original, never 0");
  for (let i = 0; i < 3; i++) { const r = viaStorage(viaStorage(d)); assert.ok(r.Expenses.every(e => unknown(e.Amount))); assert.deepEqual(r.Expenses[0].Unreadable, { Amount: { v: 1 } }); }
  // a profile stored by MC-TECH-01 Rev1 (0 next to the record) is read as still unknown, not as a genuine 0
  const rev1 = norm(profile({ Expenses: [exp("r", 0, { Unreadable: { Amount: "12,5x" } })] }));
  assert.ok(unknown(rev1.Expenses[0].Amount)); assert.deepEqual(rev1.Expenses[0].Unreadable, { Amount: "12,5x" });
});

test("TC-STO-112 Rev2 explicit correction to a genuine 0: saved, the record is gone, a reload shows a known 0", async () => {
  const id = await open(profile({ Expenses: [exp("x", "abc"), exp("ok", 3)] }));
  const f = unreadableFields(core.State.data); assert.equal(f.length, 1);
  assert.equal(await core.correctAmounts([{ entry: f[0].entry, field: f[0].field, value: 0 }]), true);
  const s = JSON.parse(stored(id)).Expenses.find(e => e.Id === "x");
  assert.equal(s.Amount, 0); assert.equal(s.Unreadable, undefined, "the record is cleared only together with the saved correction");
  closeDb(); await core.startStorage();
  const e = core.State.data.Expenses.find(x => x.Id === "x");
  assert.equal(e.Amount, 0); assert.equal(e.Unreadable, undefined); assert.equal(core.amountsKnown(), true);
  assert.ok(!core.State.notices.some(n => n.code === "unreadable-numbers"));
});

test("TC-STO-113 Rev2 explicit correction to another amount; corrections of fields that are not unknown are refused", async () => {
  const id = await open(profile({ Expenses: [exp("x", "abc"), exp("ok", 3)] }));
  const f = unreadableFields(core.State.data)[0], okEntry = core.State.data.Expenses.find(e => e.Id === "ok");
  assert.equal(await core.correctAmounts([{ entry: okEntry, field: "Amount", value: 9 }]), false, "not an unknown amount");
  assert.equal(await core.correctAmounts([{ entry: f.entry, field: "Amount", value: NaN }]), false, "not a number");
  assert.equal(await core.correctAmounts([{ entry: f.entry, field: "Amount", value: -12.5 }]), true);
  const s = JSON.parse(stored(id)).Expenses.find(e => e.Id === "x");
  assert.equal(s.Amount, -12.5); assert.equal(s.Unreadable, undefined);
  assert.equal(okEntry.Amount, 3);
});

test("TC-STO-114 Rev2 a correction whose save fails keeps the stored original and the unknown state", async () => {
  const id = await open(profile({ Expenses: [exp("x", "abc")] }));
  const before = stored(id), f = unreadableFields(core.State.data)[0];
  failCommits("profiles");
  let result;
  try {   // the failure is switched off again in every case: a wrong result must FAIL this test, never leave saves retrying (a hang instead of a failure)
    result = await core.correctAmounts([{ entry: f.entry, field: "Amount", value: 0 }]);
    assert.equal(stored(id), before, "nothing was written");
  } finally { failCommits(null); }
  assert.equal(result, false, "a correction that was not stored is not reported as saved");
  assert.ok(unknown(f.entry.Amount), "this window shows it as unknown again");
  assert.equal(unreadableFields(core.State.data).length, 1);
  await core.flush();
  core.State.data.Expenses.push(exp("n", 1)); assert.equal(await core.save(), true);   // a later, unrelated save
  const s = JSON.parse(stored(id)).Expenses[0];
  assert.equal(s.Amount, null); assert.deepEqual(s.Unreadable, { Amount: "abc" }, "a later save still keeps the original, never 0");
  closeDb(); await core.startStorage(); assert.ok(unknown(core.State.data.Expenses[0].Amount));
});

test("TC-STO-115 Rev2 valid optional and legacy fields stay supported (missing, null and empty are not unreadable)", () => {
  const d = norm(profile({ Holdings: [{ Id: "h", Name: "SYNTH", Amount: 100, Safe: true }, { Id: "h2", Name: "SYNTH2", Amount: 50, Rate: null, Safe: true }],
    Offers: [{ Id: "o", Name: "SYNTH offer", Amount: 1000, PromoLimit: "", StandardRate: "" }] }));
  assert.equal(core.amountsKnown(d), true); assert.deepEqual(unreadableFields(d), []);
  assert.equal(d.Holdings[1].Rate, null, "null stays missing"); assert.equal(d.Holdings[0].Rate, undefined, "absent stays absent");
  assert.equal(Calc.portfolio(d).total, 150);
});

test("TC-STO-116 Rev2 unaffected calculations stay available next to an unknown amount", () => {
  const d = norm(profile({ Expenses: [exp("x", "abc")], Holdings: [{ Id: "h", Name: "SYNTH", Amount: 2500, Safe: true }],
    Incomes: [{ Id: "i", Name: "SYNTH job", Amount: 4000, Frequency: "Monthly", Date: "2026-01-10T00:00:00", Active: true }], Settings: { MonthlyEssentials: 2000 } }));
  assert.equal(Calc.portfolio(d).total, 2500); assert.equal(Calc.income(d).monthlyTotal, 4000);
  assert.equal(Calc.emergency(d.Settings).monthly, 2000);
  assert.equal(Calc.savings({ Amount: 1000, PeriodDays: 365, PromoDays: 0, StandardRate: 5 }).gross, 50);
});

test("TC-STO-117 Rev2 several unknown amounts in different places: each listed, each corrected on its own", async () => {
  const id = await open(profile({ Expenses: [exp("x", "abc")], Holdings: [{ Id: "h", Name: "SYNTH", Amount: "n/a", Safe: true }], Settings: { YearlyCosts: "?!" } }));
  let f = unreadableFields(core.State.data);
  assert.deepEqual(f.map(x => [x.where, x.field, x.original]), [["Expenses", "Amount", "abc"], ["Holdings", "Amount", "n/a"], ["Settings", "YearlyCosts", "?!"]]);
  assert.ok(!Number.isFinite(Calc.portfolio(core.State.data).total), "savings total unknown");
  assert.equal(await core.correctAmounts([{ entry: f[1].entry, field: "Amount", value: 700 }]), true);
  f = unreadableFields(core.State.data); assert.deepEqual(f.map(x => x.where), ["Expenses", "Settings"]);
  const s = JSON.parse(stored(id));
  assert.equal(s.Holdings[0].Amount, 700); assert.equal(s.Holdings[0].Unreadable, undefined);
  assert.deepEqual(s.Expenses[0].Unreadable, { Amount: "abc" }); assert.deepEqual(s.Settings.Unreadable, { YearlyCosts: "?!" });
  assert.ok(!(s.Holdings[0].History || []).some(h => h.Amount === null), "an unknown amount never entered the savings history");
});

test("TC-STO-118 Rev2 reloading keeps the unknown state and reports the fields (never the values)", async () => {
  const id = await open(profile({ Expenses: [exp("x", "12,5x")] }));
  core.State.data.Expenses.push(exp("n", 1)); assert.equal(await core.save(), true);
  for (let i = 0; i < 2; i++) { closeDb(); await core.startStorage(); }
  assert.equal(core.State.id, id);
  assert.ok(unknown(core.State.data.Expenses[0].Amount)); assert.deepEqual(core.State.data.Expenses[0].Unreadable, { Amount: "12,5x" });
  assert.deepEqual(core.State.notices.find(n => n.code === "unreadable-numbers").fields, [{ where: "Expenses", id: "x", field: "Amount" }]);
  assert.equal(core.hasUnsavedChanges(), false, "an unknown amount alone is not an unsaved change");
});

test("TC-STO-119 Rev2 backup files (unprotected and password-protected) keep the unknown state and the original", async () => {
  await open(profile({ Expenses: [exp("x", "abc"), exp("ok", 4)] }));
  const id = core.State.id;
  const plainText = await crypt.backupFileText(core.State.data, id, { kind: "manual" });
  const r1 = await crypt.readBackupText(plainText, async () => null);
  assert.ok(r1.data, "the integrity value matches"); const a = normalise(r1.data).Expenses[0];
  assert.ok(unknown(a.Amount)); assert.deepEqual(a.Unreadable, { Amount: "abc" });
  assert.equal(await crypt.setFilePassword("SYNTH-pass-1"), true);
  const pText = await crypt.backupFileText(core.State.data, id, { kind: "manual" });
  // O-15: the encrypted part is Base64 with a random salt and IV, so the three letters abc occur in it by chance (about 1 file in 200). What a leak
  // of the content would show instead cannot occur in Base64: a quoted value ("abc" with its quotes), the description (a hyphen) or profile keys.
  const pFile = JSON.parse(pText);
  assert.ok(!pText.includes('"abc"') && !pText.includes("SYNTH-x") && !("Expenses" in pFile) && !("Settings" in pFile), "the protected file does not show the content");
  const r2 = await crypt.readBackupText(pText, async () => "SYNTH-pass-1"); const b = normalise(r2.data).Expenses[0];
  assert.ok(unknown(b.Amount)); assert.deepEqual(b.Unreadable, { Amount: "abc" });
  // a corrected amount is written without its record
  core.State.data.Expenses[0].Amount = 0;
  const c = normalise((await crypt.readBackupText(await crypt.backupFileText(core.State.data, id, { kind: "manual" }), async () => "SYNTH-pass-1")).data).Expenses[0];
  assert.equal(c.Amount, 0); assert.equal(c.Unreadable, undefined);
});

test("TC-STO-120 Rev2 a form shows an unknown amount as '?', which cannot be saved; changing the currency waits for the correction", async () => {
  assert.equal(core.plain(NaN), "?"); assert.equal(core.plain(0), "0"); assert.equal(core.plain(12.5), "12,5");
  assert.match(core.numberProblem("?"), /could not be read/);
  assert.equal(core.num("?"), null);
  await open(profile({ Expenses: [exp("x", "abc")], Settings: { EurToPln: 4.3, UsdToPln: 4 } }));
  const msg = await core.convertProfile(core.State.data, "EUR");
  assert.match(msg, /cannot be read/); assert.equal(core.State.data.Settings.Currency, "PLN");
});
