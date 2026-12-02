// Storage regression tests (Node, no browser). Production modules are imported unmodified; localStorage is a test double.
// Every assertion states the CORRECT behaviour. Findings from MC-QA-01 Rev2 that the baseline still violates are listed in
// tests/known-failures.json and are expected to fail until the responsible milestone fixes them.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage, failWrites, raw, setRaw, rawKeys } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";

const exp = (id, amount = 5) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: "SYNTH-" + id, Essential: true });
const fresh = () => { resetStorage(); core.loadCurrent(); };
beforeEach(fresh);

test("TC-STO-001 DATA-001 truncated stored profile is preserved after load and the language initialisation save", () => {
  core.State.data.Expenses.push(exp("a1", 11), exp("a2", 22));
  core.save();
  const key = "mc-p:" + core.State.id, good = raw(key);
  setRaw(key, good.slice(0, good.length - 30));              // simulate a truncated write / damaged value
  const damaged = raw(key);
  core.loadCurrent(); core.lang();                           // what start-up does: load, then apply the language (which saves)
  assert.ok(raw(key) === damaged, "DATA-001: the unreadable stored profile was overwritten by an empty profile");
});

test("TC-STO-002 DATA-001 an empty stored profile value is not replaced silently", () => {
  core.State.data.Expenses.push(exp("b1"));
  core.save();
  const key = "mc-p:" + core.State.id;
  setRaw(key, "");
  core.loadCurrent(); core.lang();
  assert.ok(raw(key) !== JSON.stringify(core.newData()), "DATA-001: the unreadable value was replaced by an empty profile");
  assert.ok(raw(key) === "", "DATA-001: the unreadable value was changed by an automatic write");
});

test("TC-STO-003 DATA-001 an explicit save after an unreadable load does not destroy the original bytes", () => {
  core.State.data.Expenses.push(exp("c1"));
  core.save();
  const key = "mc-p:" + core.State.id, good = raw(key), damaged = good.slice(0, 40);
  setRaw(key, damaged);
  core.loadCurrent();
  core.State.data.Settings.Language = "en";
  core.save();
  assert.ok(raw(key) === damaged, "DATA-001: automatic writes destroyed unreadable data (recovery is required before writes resume)");
});

test("TC-STO-004 DATA-002 a damaged profile index does not orphan existing profiles", () => {
  core.State.data.Settings.ProfileName = "ALPHA"; core.State.data.Expenses.push(exp("d1")); core.save();
  core.createProfile("BETA"); core.State.data.Expenses.push(exp("d2")); core.save();
  assert.equal(core.profiles().length, 2);
  setRaw("mc-index", "{garbage");
  core.loadCurrent();
  const reachable = core.profiles().length, profileKeys = rawKeys().filter(k => k.startsWith("mc-p:")).length;
  assert.equal(reachable, profileKeys, `DATA-002: ${profileKeys - reachable} stored profile(s) became unreachable after the index was damaged`);
});

test("TC-STO-005 a missing profile record behind a valid index starts a usable empty profile without throwing", () => {
  core.State.data.Expenses.push(exp("e1")); core.save();
  const key = "mc-p:" + core.State.id;
  assert.ok(raw(key));
  core.loadCurrent();                                         // valid
  core.profiles();
  setRaw("mc-index", JSON.stringify({ current: core.State.id, ids: [core.State.id] }));
  // remove the record only
  globalThis.localStorage.removeItem(key);
  assert.doesNotThrow(() => core.loadCurrent());
  assert.ok(Array.isArray(core.State.data.Expenses));
});

test("TC-STO-006 profiles keep their data separate and switching returns each profile's own records", () => {
  core.State.data.Settings.ProfileName = "A"; core.State.data.Expenses.push(exp("A1", 1)); core.save(); const A = core.State.id;
  core.createProfile("B"); core.State.data.Expenses.push(exp("B1", 2)); core.save(); const B = core.State.id;
  core.switchTo(A);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["A1"]);
  core.switchTo(B);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["B1"]);
  assert.equal(core.profiles().length, 2);
});

test("TC-STO-007 a failed storage write sets the failure flag, keeps the data in memory, and the next good write clears it", () => {
  core.State.data.Expenses.push(exp("f1"));
  failWrites(true); core.save();
  assert.equal(core.lastSaveFailed(), true);
  assert.equal(core.State.data.Expenses.length, 1, "in-memory data must survive a failed write");
  failWrites(false); core.save();
  assert.equal(core.lastSaveFailed(), false);
  assert.equal(JSON.parse(raw("mc-p:" + core.State.id)).Expenses.length, 1);
});

test("TC-STO-008 a quota error does not corrupt the previously stored profile", () => {
  core.State.data.Expenses.push(exp("g1")); core.save();
  const key = "mc-p:" + core.State.id, before = raw(key);
  core.State.data.Expenses.push(exp("g2"));
  failWrites(true); core.save(); failWrites(false);
  assert.ok(raw(key) === before, "a failed write must leave the last good value intact");
});

test("TC-STO-009 legacy profile compatibility: an old file without newer collections and settings is completed, not rejected", async () => {
  const legacy = JSON.parse(await (await import("node:fs/promises")).readFile(new URL("../fixtures/legacy-profile-v1.json", import.meta.url), "utf8"));
  assert.equal(core.looksLikeProfile(legacy), true);
  const d = core.normalise(legacy);
  for (const k of ["Loans", "Goals", "Budgets", "Recurring", "Categories", "Transfers", "SavingsChecks", "Investments"]) assert.ok(Array.isArray(d[k]), k + " must be an array");
  assert.equal(d.Incomes.length, 1);
  assert.equal(d.Expenses.length, 2);
  assert.ok(d.Settings.Modules.includes("budget"), "the old 'goals' module maps to the Budget plan");
  assert.ok(d.Loans[0].Planned, "an old loan gets its payoff plan computed");
});

test("TC-STO-010 looksLikeProfile rejects non-profiles", () => {
  for (const x of [null, undefined, 5, "text", [], {}, { Settings: {} }, { Incomes: [] }]) assert.equal(!!core.looksLikeProfile(x), false, JSON.stringify(x));
  assert.equal(!!core.looksLikeProfile({ Settings: {}, Expenses: [] }), true);
});

test("TC-STO-011 DATA-010 wrong-typed values in an imported profile do not make totals NaN", () => {
  const d = core.normalise({ Incomes: [{ Id: "i", Name: "S", Amount: "abc", Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true }], Expenses: [], Holdings: [], Settings: {} });
  assert.ok(Number.isFinite(core.Calc.income(d).monthlyTotal), "DATA-010: income total is " + core.Calc.income(d).monthlyTotal);
});

test("TC-STO-012 DATA-015 a __proto__ key in an imported profile does not change the prototype of the normalised data", () => {
  const d = core.normalise(JSON.parse('{"__proto__":{"polluted":"yes"},"Incomes":[],"Expenses":[],"Holdings":[],"Settings":{"ProfileName":"SYNTH"}}'));
  assert.equal(d.polluted, undefined, "DATA-015: normalised data inherits attacker-controlled properties");
  assert.equal(({}).polluted, undefined, "global Object.prototype must never be affected");
});

test("TC-STO-013 persisted profile round-trips through save and load without loss", () => {
  core.State.data.Expenses.push(exp("h1", 12.34));
  core.State.data.Incomes.push({ Id: "i1", Name: "Pay", Amount: 5000, Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true });
  core.save();
  const snapshot = JSON.stringify(core.State.data);
  core.loadCurrent();
  assert.equal(JSON.stringify(core.State.data), snapshot);
});
