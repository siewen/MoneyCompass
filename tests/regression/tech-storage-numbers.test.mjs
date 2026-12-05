// MC-TECH-01 (L-12): a stored value that is not a number is no longer silently turned into 0 and forgotten when a profile is loaded. The ORIGINAL value is
// kept in the entry's "Unreadable" record and saved with the profile, and the load reports which fields are affected. A genuine 0 stays a plain 0.
// MC-TECH-01 Rev2 ADAPTATION (owner-approved R01): TC-STO-102, 105 and 106 asserted that the field "counts as 0" (and is saved as 0). That is exactly the
// deficiency R01 corrects: an unknown amount must not be a committed genuine 0. They now assert that the field is UNKNOWN (NaN in memory, null when saved)
// next to its unchanged original; nothing else of them was weakened. The Rev2 requirements themselves are in tech-rev2-numbers.test.mjs.
// Node, IndexedDB test double, synthetic data only.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage, setRaw } from "../helpers/node-env.mjs";
import { stored, setStored, recoveryRecords } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";

const exp = (id, amount, extra = {}) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: "SYNTH-" + id, Essential: true, ...extra });
const profile = (...expenses) => ({ Incomes: [], Expenses: expenses, Holdings: [], Settings: { ProfileName: "SYNTH-NUMBERS", Language: "en" } });
const norm = d => core.normalise(JSON.parse(JSON.stringify(d)));
beforeEach(() => { resetStorage(); closeDb(); });

test("TC-STO-101 L-12 valid values: 0, positive, negative and numeric text are numbers; a genuine 0 has no Unreadable record", () => {
  const d = norm(profile(exp("z", 0), exp("p", 12.5), exp("n", -7.25), exp("t", "1 200,50"), exp("nb", "3 000"), exp("e", "")));
  assert.deepEqual(d.Expenses.map(e => e.Amount), [0, 12.5, -7.25, 1200.5, 3000, 0]);
  assert.ok(d.Expenses.every(e => e.Unreadable === undefined), "nothing is reported for valid values (an empty text is an empty optional field)");
  assert.deepEqual(core.unreadableFields(d), []);
});

test("TC-STO-102 L-12 unreadable text, invalid structures and non-finite values: unknown (not 0), original kept, reported", () => {
  const d = norm(profile(exp("a", "abc"), exp("b", { v: 1 }), exp("c", [1, 2]), exp("d", true), exp("e", "Infinity"), exp("f", "1e999"), exp("g", 5, { Fee: "x1" })));
  assert.deepEqual(d.Expenses.map(e => e.Amount), [NaN, NaN, NaN, NaN, NaN, NaN, 5], "unknown, never a genuine 0 (Rev2; was: 0)");
  assert.deepEqual(d.Expenses.map(e => e.Unreadable), [{ Amount: "abc" }, { Amount: { v: 1 } }, { Amount: [1, 2] }, { Amount: true }, { Amount: "Infinity" }, { Amount: "1e999" }, { Fee: "x1" }]);
  assert.equal(Number.isFinite(d.Expenses.reduce((s, e) => s + e.Amount, 0)), false, "a total that depends on them is unknown (Rev2; was: finite)");
  assert.equal(d.Expenses[6].Amount, 5, "a readable amount next to an unreadable fee stays as it is");
  assert.deepEqual(core.unreadableFields(d).map(f => [f.where, f.id, f.field]), [["Expenses", "a", "Amount"], ["Expenses", "b", "Amount"], ["Expenses", "c", "Amount"], ["Expenses", "d", "Amount"], ["Expenses", "e", "Amount"], ["Expenses", "f", "Amount"], ["Expenses", "g", "Fee"]]);
  // settings: a rate that is not a number is reported the same way
  const s = core.normalise({ ...profile(), Settings: { ProfileName: "X", UsdToPln: "n/a" } });
  assert.ok(Number.isNaN(s.Settings.UsdToPln), "unknown (Rev2; was: 0)"); assert.deepEqual(s.Settings.Unreadable, { UsdToPln: "n/a" });
});

test("TC-STO-103 L-12 normalising again keeps the original; a corrected value drops its record; legacy entries without optional fields stay as they are", () => {
  const once = norm(profile(exp("a", "abc"))), twice = norm(once);
  assert.deepEqual(twice.Expenses[0].Unreadable, { Amount: "abc" }, "the ORIGINAL, not the 0 it was replaced by");
  twice.Expenses[0].Amount = 42; assert.equal(norm(twice).Expenses[0].Unreadable, undefined, "corrected by the user");
  const legacy = norm({ Incomes: [], Expenses: [{ Id: "old", Date: "2025-01-01T00:00:00", Amount: 10, Description: "SYNTH OLD" }], Holdings: [], Settings: {} });
  assert.deepEqual(Object.keys(legacy.Expenses[0]).sort(), ["Amount", "Date", "Description", "Id"], "no field is added to a valid legacy entry");
  const junk = norm(profile(exp("j", 1, { Unreadable: "not-a-record" }))); assert.equal(junk.Expenses[0].Unreadable, undefined);
});

test("TC-STO-104 L-12 malformed collection entries are refused, not normalised (the stored text is left untouched)", () => {
  assert.equal(core.profileProblem({ ...profile(), Expenses: [1, "x"] }), "bad-entry:Expenses");
  assert.equal(core.profileProblem({ ...profile(), Expenses: "nope" }), "bad-collection:Expenses");
});

test("TC-STO-105 L-12 normal loading: the profile opens, the affected fields are reported, and a later save keeps the original value", async () => {
  await core.startStorage(); const id = core.State.id;
  setStored(id, JSON.stringify(profile(exp("ok", 3), exp("bad", "12,5x"))));
  closeDb(); await core.startStorage();
  assert.equal(core.State.id, id); assert.equal(core.State.recovery, null);
  assert.deepEqual(core.State.notices.filter(n => n.code === "unreadable-numbers").map(n => n.fields), [[{ where: "Expenses", id: "bad", field: "Amount" }]]);
  assert.ok(!JSON.stringify(core.State.notices).includes("12,5x"), "the notice names fields, never the values");
  core.State.data.Expenses.push(exp("new", 1)); assert.equal(await core.save(), true);   // a later persistence attempt
  const back = JSON.parse(stored(id)).Expenses.find(e => e.Id === "bad");
  assert.equal(back.Amount, null, "saved as unknown, never as a genuine 0 (Rev2; was: 0)"); assert.deepEqual(back.Unreadable, { Amount: "12,5x" }, "the original representation survives the save");
  closeDb(); await core.startStorage(); assert.deepEqual(core.State.data.Expenses.find(e => e.Id === "bad").Unreadable, { Amount: "12,5x" }, "and the next load");
});

test("TC-STO-106 L-12 migration of a legacy localStorage profile with an unreadable amount keeps the original; recovery copies keep it too", async () => {
  setRaw("mc-p:p1", JSON.stringify(profile(exp("m", "zł?")))); setRaw("mc-index", JSON.stringify({ current: "p1", ids: ["p1"] }));
  await core.startStorage();
  assert.equal(core.State.id, "p1");
  assert.deepEqual(core.State.data.Expenses[0].Unreadable, { Amount: "zł?" });
  assert.ok(core.State.notices.some(n => n.code === "unreadable-numbers"));
  // a recovery copy: replacing the data keeps the old version as a copy; reading the copy back keeps the original as well
  assert.equal((await core.replaceData(profile(exp("r", 9)))).ok, true);
  const copy = recoveryRecords().find(r => r.profileId === "p1");
  assert.ok(copy, "a recovery copy was kept");
  const data = await core.recoveryCopyData(copy.rid);
  assert.equal(data.Expenses[0].Amount, "zł?", "the copy holds the stored text exactly as it was");
  assert.equal((await core.restoreFromCopy(copy.rid)).ok, true);                         // restoring it: the original is kept, the field is unknown
  assert.ok(Number.isNaN(core.State.data.Expenses[0].Amount), "unknown (Rev2; was: 0)"); assert.deepEqual(core.State.data.Expenses[0].Unreadable, { Amount: "zł?" });
  assert.deepEqual(JSON.parse(stored("p1")).Expenses[0].Unreadable, { Amount: "zł?" });
});
