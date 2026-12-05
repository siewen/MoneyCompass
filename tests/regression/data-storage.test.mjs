// Storage regression tests (Node, no browser). Production modules are imported unmodified; localStorage and IndexedDB are test doubles.
// Every assertion states the CORRECT behaviour. Findings from MC-QA-01 Rev2 that the baseline still violates are listed in
// tests/known-failures.json and are expected to fail until the responsible milestone fixes them.
// MC-DATA-01 adaptation: the authoritative financial store is IndexedDB (core.startStorage replaces loadCurrent; saving is asynchronous).
// The tests read the stored profile with stored()/setStored() (tests/helpers/idb-storage.mjs) where they used raw()/setRaw() on "mc-p:<id>";
// what they assert is unchanged. TC-STO-004 (damaged index) now exercises the migration of a legacy damaged index, because after MC-DATA-01
// there is no separate index that can be damaged: the list of profiles IS the profiles store.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage, setRaw, rawKeys, raw } from "../helpers/node-env.mjs";
import { stored, setStored, removeStored, storedIds, failCommits } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";

const exp = (id, amount = 5) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: "SYNTH-" + id, Essential: true });
const fresh = async () => { resetStorage(); await core.startStorage(); };
beforeEach(fresh);

test("TC-STO-001 DATA-001 truncated stored profile is preserved after load and the language initialisation save", async () => {
  core.State.data.Expenses.push(exp("a1", 11), exp("a2", 22));
  assert.equal(await core.save(), true);
  const id = core.State.id, good = stored(id);
  setStored(id, good.slice(0, good.length - 30));             // simulate a truncated write / damaged value
  const damaged = stored(id);
  await core.startStorage(); core.lang(); await core.flush();  // what start-up does: load, then apply the language (which saves)
  assert.ok(stored(id) === damaged, "DATA-001: the unreadable stored profile was overwritten by an empty profile");
});

test("TC-STO-002 DATA-001 an empty stored profile value is not replaced silently", async () => {
  core.State.data.Expenses.push(exp("b1"));
  await core.save();
  const id = core.State.id;
  setStored(id, "");
  await core.startStorage(); core.lang(); await core.flush();
  assert.ok(stored(id) !== JSON.stringify(core.newData()), "DATA-001: the unreadable value was replaced by an empty profile");
  assert.ok(stored(id) === "", "DATA-001: the unreadable value was changed by an automatic write");
});

test("TC-STO-003 DATA-001 an explicit save after an unreadable load does not destroy the original bytes", async () => {
  core.State.data.Expenses.push(exp("c1"));
  await core.save();
  const id = core.State.id, good = stored(id), damaged = good.slice(0, 40);
  setStored(id, damaged);
  await core.startStorage();
  core.State.data.Settings.Language = "en";
  await core.save();
  assert.ok(stored(id) === damaged, "DATA-001: automatic writes destroyed unreadable data (recovery is required before writes resume)");
});

test("TC-STO-004 DATA-002 a damaged profile index does not orphan existing profiles", async () => {
  // MC-DATA-01 adaptation: the damaged index can only exist in the legacy localStorage layout, so the property is checked where it still matters: the migration
  resetStorage();
  const a = core.newData(); a.Settings.ProfileName = "ALPHA"; a.Expenses.push(exp("d1"));
  const b = core.newData(); b.Settings.ProfileName = "BETA"; b.Expenses.push(exp("d2"));
  setRaw("mc-p:pa", JSON.stringify(a)); setRaw("mc-p:pb", JSON.stringify(b));
  setRaw("mc-index", "{garbage");
  await core.startStorage();
  const reachable = core.profiles().length, profileKeys = rawKeys().filter(k => k.startsWith("mc-p:")).length;
  assert.equal(reachable, profileKeys, `DATA-002: ${profileKeys - reachable} stored profile(s) became unreachable after the index was damaged`);
  assert.equal(raw("mc-index"), "{garbage", "the damaged legacy index is left as it was (never deleted or rewritten)");
});

test("TC-STO-005 a missing profile record behind a valid index starts a usable empty profile without throwing", async () => {
  core.State.data.Expenses.push(exp("e1")); await core.save();
  const id = core.State.id;
  assert.ok(stored(id));
  removeStored(id);                                            // remove the record only
  await assert.doesNotReject(() => core.startStorage());
  assert.ok(Array.isArray(core.State.data.Expenses));
  assert.equal(core.storageReady(), true);
});

test("TC-STO-006 profiles keep their data separate and switching returns each profile's own records", async () => {
  core.State.data.Settings.ProfileName = "A"; core.State.data.Expenses.push(exp("A1", 1)); await core.save(); const A = core.State.id;
  assert.equal(await core.createProfile("B"), true); core.State.data.Expenses.push(exp("B1", 2)); await core.save(); const B = core.State.id;
  assert.equal((await core.switchTo(A)).ok, true);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["A1"]);
  assert.equal((await core.switchTo(B)).ok, true);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["B1"]);
  assert.equal(core.profiles().length, 2);
  assert.equal(storedIds().length, 2);
});

test("TC-STO-007 a failed storage write sets the failure flag, keeps the data in memory, and the next good write clears it", async () => {
  core.State.data.Expenses.push(exp("f1"));
  failCommits("profiles"); assert.equal(await core.save(), false);
  assert.equal(core.lastSaveFailed(), true);
  assert.equal(core.saveStatus(), "failed");
  assert.equal(core.State.data.Expenses.length, 1, "in-memory data must survive a failed write");
  failCommits(null); assert.equal(await core.save(), true);
  assert.equal(core.lastSaveFailed(), false);
  assert.equal(JSON.parse(stored(core.State.id)).Expenses.length, 1);
});

test("TC-STO-008 a quota error does not corrupt the previously stored profile", async () => {
  core.State.data.Expenses.push(exp("g1")); await core.save();
  const id = core.State.id, before = stored(id);
  core.State.data.Expenses.push(exp("g2"));
  failCommits("profiles"); await core.save(); failCommits(null);
  assert.ok(stored(id) === before, "a failed write must leave the last good value intact");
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

// MC-TECH-01 Rev2 adaptation (R01/L-12, owner-approved brief): the earlier assertion "the total stays finite" was met by reading "abc" as 0, which is the
// silent zero Rev2 removes (an unreadable amount must not become a genuine 0, dependent totals must be unavailable). DATA-010 is still guarded: the wrong-typed
// value is normalised without an exception, recorded with its original, the total is the deliberate UNKNOWN (not a number that looks complete), and it is
// shown as "–", never as "NaN". A readable profile next to it keeps a finite total.
test("TC-STO-011 DATA-010 wrong-typed values in an imported profile do not make totals NaN (Rev2: the total is unknown and shown as a dash, never as NaN)", () => {
  const d = core.normalise({ Incomes: [{ Id: "i", Name: "S", Amount: "abc", Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true }], Expenses: [], Holdings: [], Settings: {} });
  const total = core.Calc.income(d).monthlyTotal;
  assert.ok(Number.isNaN(total), "the total is unknown, not a complete-looking number: " + total);
  assert.equal(core.amountsKnown(d), false); assert.deepEqual(core.unreadableFields(d).map(f => [f.field, f.original]), [["Amount", "abc"]]);
  assert.ok(!/NaN|undefined/.test(core.pln(total)), "shown as " + core.pln(total));
  const ok = core.normalise({ Incomes: [{ Id: "i", Name: "S", Amount: "5000", Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true }], Expenses: [], Holdings: [], Settings: {} });
  assert.ok(Number.isFinite(core.Calc.income(ok).monthlyTotal), "DATA-010: a readable string amount gives a finite total");
});

test("TC-STO-012 DATA-015 a __proto__ key in an imported profile does not change the prototype of the normalised data", () => {
  const d = core.normalise(JSON.parse('{"__proto__":{"polluted":"yes"},"Incomes":[],"Expenses":[],"Holdings":[],"Settings":{"ProfileName":"SYNTH"}}'));
  assert.equal(d.polluted, undefined, "DATA-015: normalised data inherits attacker-controlled properties");
  assert.equal(({}).polluted, undefined, "global Object.prototype must never be affected");
});

test("TC-STO-013 persisted profile round-trips through save and load without loss", async () => {
  core.State.data.Expenses.push(exp("h1", 12.34));
  core.State.data.Incomes.push({ Id: "i1", Name: "Pay", Amount: 5000, Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true });
  await core.save();
  const snapshot = JSON.stringify(core.State.data);
  await core.startStorage();
  assert.equal(JSON.stringify(core.State.data), snapshot);
});
