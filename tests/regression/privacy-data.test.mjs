// MC-PRIVACY-01 (Build 318): export of everything stored, deleting a profile with or without its recovery copies, deleting all MoneyCompass data of
// the browser, and the switches for the optional internet connections. Node, IndexedDB test double, synthetic data only. Real browser pages (several
// tabs, the dialogs, the network) are covered by tests/browser/privacy.spec.mjs.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, storedIds, recoveryRecords, meta, failCommits } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";
import { myData, CONNECTIONS } from "../../docs/app/js/privacy.js";
import { loadPrices } from "../../docs/app/js/investments.js";
import { installLocks } from "../helpers/fake-locks.mjs";
const locks = installLocks();   // MC-PRIVACY-01 PRIV-02: deleting everything needs Web Locks (the browser tests use the real ones)

const { State, save, createProfile, deleteProfile, deleteRecoveryCopiesOf, eraseAllLocalData, store } = core;
const exp = (id, amount = 12.5) => ({ Id: id, Date: "2026-11-03T00:00:00", Amount: amount, Category: "Food & groceries", Description: "SYNTH " + id, Essential: true });
const realFetch = globalThis.fetch; let fetched = [];
beforeEach(async () => {
  resetStorage(); closeDb(); fetched = [];
  globalThis.fetch = async url => { fetched.push(String(url)); return new Response("{}", { status: 200 }); };
  await core.startStorage();
});
afterEach(() => { globalThis.fetch = realFetch; failCommits(null); });

test("TC-PRV-001 the JSON export holds everything stored for the profile, the browser preferences and the licence details, and says it is not encrypted", async () => {
  State.data.Expenses.push(exp("e1")); State.data.Incomes.push({ Id: "i1", Name: "SYNTH salary", Amount: 5000, Frequency: "Monthly", Active: true });
  State.data.Expenses.push({ ...exp("e2"), Amount: NaN, Unreadable: { Amount: "12,5x" } });
  assert.equal(await save(), true);
  store.set("mc-lang", "pl"); store.set("mc-theme", "dark"); store.set("mc-ui-mode", "simple");
  const x = myData();
  assert.equal(x.MoneyCompassDataExport.format, 1); assert.match(x.MoneyCompassDataExport.notice, /NOT ENCRYPTED/);
  assert.equal(x.MoneyCompassDataExport.profileId, State.id);
  assert.deepEqual(x.Profile, JSON.parse(stored(State.id)), "the profile part is exactly what is stored");
  assert.deepEqual(x.Profile.Expenses.find(e => e.Id === "e2").Unreadable, { Amount: "12,5x" }, "an unreadable amount keeps its original text, never 0");
  assert.equal(x.Profile.Expenses.find(e => e.Id === "e2").Amount, null);
  assert.deepEqual(x.BrowserPreferences, { language: "pl", theme: "dark", interfaceMode: "simple", profilePicture: null });
  assert.equal(x.Licence, null, "no licence: nothing invented");
  assert.doesNotThrow(() => JSON.parse(JSON.stringify(x)), "machine-readable");
});

test("TC-PRV-002 deleting a profile keeps a recovery copy unless the user also deletes the copies; other profiles and their copies are untouched", async () => {
  State.data.Expenses.push(exp("a1")); await save(); const a = State.id;
  assert.equal(await createProfile("SYNTH B"), true); const b = State.id; State.data.Expenses.push(exp("b1")); await save();
  assert.equal(await deleteProfile(b), true);
  assert.ok(recoveryRecords().some(r => r.profileId === b && r.reason === "deleted"), "the deletion keeps a copy (MC-DATA-01)");
  assert.deepEqual(await deleteRecoveryCopiesOf(b), { ok: true, left: 0 });
  assert.equal(recoveryRecords().filter(r => r.profileId === b).length, 0, "the user's choice: the copies of B are gone");
  assert.deepEqual(storedIds(), [a]); assert.ok(stored(a).includes("SYNTH a1"), "profile A is untouched");
});

test("TC-PRV-003 deleting all data clears every profile, recovery copy, backup link and MoneyCompass key in one step, keeps the schema mark and nothing else of the site", async () => {
  State.data.Expenses.push(exp("a1")); await save();
  assert.equal(await createProfile("SYNTH B"), true); await save(); await deleteProfile(State.id);
  store.set("mc-lang", "en"); store.set("mc-license", "SYNTH-KEY"); store.set("mc-p:legacy", "{}"); store.set("mc-pic:x", "data:"); store.set("other-site-key", "keep");
  const schema = meta("schema"); assert.ok(schema, "precondition: the migration mark exists");
  const r = await eraseAllLocalData();
  assert.equal(r.ok, true); assert.ok(r.keys >= 4);
  assert.deepEqual(storedIds(), []); assert.deepEqual(recoveryRecords(), []);
  assert.deepEqual(meta("schema"), schema, "the migration mark stays: old copies are never imported again");
  assert.equal(meta("active"), undefined);
  for (let i = 0; i < localStorage.length; i++) assert.ok(!localStorage.key(i).startsWith("mc-"), "left: " + localStorage.key(i));
  assert.equal(localStorage.getItem("other-site-key"), "keep", "only MoneyCompass keys are removed");
  assert.equal(State.storage.state, "erased");
  State.data.Expenses.push(exp("late")); assert.equal(await save(), false, "this page cannot write the deleted data back");
  assert.deepEqual(storedIds(), []);
});

test("TC-PRV-004 deleting all data is all or nothing: when the browser refuses the transaction nothing is deleted and the page keeps working", async () => {
  State.data.Expenses.push(exp("a1")); await save(); store.set("mc-lang", "en");
  failCommits("all");
  const r = await eraseAllLocalData();
  assert.deepEqual(r, { ok: false, error: "storage" });
  failCommits(null);
  assert.ok(stored(State.id).includes("SYNTH a1")); assert.equal(localStorage.getItem("mc-lang"), "en");
  assert.notEqual(State.storage.state, "erased"); State.data.Expenses.push(exp("a2")); assert.equal(await save(), true);
});

test("TC-PRV-005 deleting all data is refused while another MoneyCompass page is open (it could write its data back); that page keeps its data and keeps working", async () => {
  State.data.Expenses.push(exp("a1")); await save();
  const B = await import("../../docs/app/js/core.js?window=B"); await B.startStorage();
  try {
    assert.deepEqual(await eraseAllLocalData(), { ok: false, error: "other-pages", count: 1 });
    assert.ok(stored(State.id).includes("SYNTH a1"), "nothing deleted");
    assert.equal(State.storage.state, "ready", "this page goes on as before");
    State.data.Expenses.push(exp("a2")); assert.equal(await save(), true);
    assert.equal(locks.held().filter(l => l.name === "mc-access" && l.mode === "shared").length, 2, "both pages hold their shared lock again; no exclusive lock is left");
  } finally { B.State.storage = { state: "closed", reason: "" }; }
});

test("TC-PRV-006 with crypto prices switched off no request goes to CoinGecko, and the prices are not replaced", async () => {
  State.data.Settings.OnlinePrices = false;
  assert.equal(await loadPrices(["BTC", "ETH"], true), false);
  assert.deepEqual(fetched, []);
  State.data.Settings.OnlinePrices = true;
  await loadPrices(["BTC"], true);
  assert.equal(fetched.length, 1); assert.match(fetched[0], /^https:\/\/api\.coingecko\.com\/api\/v3\/simple\/price\?ids=bitcoin&vs_currencies=pln$/, "only coin ids and the currency are sent");
});

test("TC-PRV-007 a stored rates choice is kept, crypto prices are off without a recorded choice (PRIV-05), and every connection the app makes is listed", async () => {
  const d = core.normalise({ Incomes: [], Expenses: [], Settings: { ProfileName: "SYNTH old", OnlineRates: false } });
  assert.equal(d.Settings.OnlineRates, false, "a stored choice is kept");
  assert.equal(d.Settings.OnlinePrices, false, "PRIV-05: no stored choice means off (not consent)");
  const on = core.normalise({ Incomes: [], Expenses: [], Settings: { ProfileName: "SYNTH on", OnlinePrices: true } });
  assert.equal(on.Settings.OnlinePrices, true, "a recorded choice to switch it on is kept");
  assert.deepEqual(CONNECTIONS.map(c => c.id), ["site", "nbp", "coingecko", "google", "links"]);
  for (const c of CONNECTIONS) for (const k of ["host", "what", "when", "sends", "control"]) assert.ok(c[k], c.id + "." + k);
});
