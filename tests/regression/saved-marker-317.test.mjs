// MC-RELEASE-01 Build 317: "Saved" is an amount only in savings goals. In an imported transfer it is the yes/no marker "moved to savings", in a savings
// check the time the check was saved. 3.1 (builds 315-316) treated both as amounts: it reported them as unreadable, showed "Remaining money" and the
// savings rate as "–", and hid transfers to savings. These tests pin the correction and the repair of profiles stored by 315-316. Synthetic data only.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, setStored } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";

const { normalise, unreadableFields, amountsKnown } = core;
const norm = d => normalise(JSON.parse(JSON.stringify(d)));
const transfer = (id, saved, extra = {}) => ({ Id: id, Date: "2026-11-12T00:00:00", Amount: 500, Description: "SYNTH transfer " + id, Saved: saved, ...extra });
const check = (id, saved) => ({ Id: id, HoldingId: "h1", Name: "SYNTH savings account", Saved: saved, Opening: 1000, Closing: 1100, Interest: 4.2, Months: [] });
const profile = (x = {}) => ({ Incomes: [], Expenses: [], Holdings: [], Received: [], ...x, Settings: { ProfileName: "SYNTH-317", Language: "en", ...(x.Settings || {}) } });
beforeEach(() => { resetStorage(); closeDb(); });

test("TC-STO-121 Build 317 the 'Saved' marker of a transfer and the 'Saved' time of a savings check are not amounts: kept as they are, nothing reported", () => {
  const d = norm(profile({ Transfers: [transfer("t1", true), transfer("t2", false)], SavingsChecks: [check("c1", "2026-11-20T10:00:00")] }));
  assert.deepEqual(d.Transfers.map(t => t.Saved), [true, false], "the yes/no marker stays yes/no");
  assert.equal(d.SavingsChecks[0].Saved, "2026-11-20T10:00:00", "the time of the check stays a time");
  assert.ok([...d.Transfers, ...d.SavingsChecks].every(e => e.Unreadable === undefined), "no 'Unreadable' record");
  assert.deepEqual(unreadableFields(d), []); assert.equal(amountsKnown(d), true, "Remaining money and the savings rate stay available");
  assert.deepEqual(d.Transfers.filter(t => t.Saved).map(t => t.Id), ["t1"], "the transfer to savings is still found as one");
  const again = norm(JSON.parse(core.profileJSON(d))); assert.deepEqual(again.Transfers.map(t => t.Saved), [true, false]); assert.equal(again.SavingsChecks[0].Saved, "2026-11-20T10:00:00");
});

test("TC-STO-122 Build 317 an unreadable amount is still reported everywhere, also next to the 'Saved' marker and in a savings goal (control)", () => {
  const d = norm(profile({ Transfers: [transfer("t1", true, { Amount: "12,5x" })], Goals: [{ Id: "g1", Name: "SYNTH goal", Target: 5000, Saved: "abc", TargetDate: "2027-08-01T00:00:00" }] }));
  assert.equal(d.Transfers[0].Saved, true);
  assert.ok(Number.isNaN(d.Transfers[0].Amount)); assert.deepEqual(d.Transfers[0].Unreadable, { Amount: "12,5x" });
  assert.ok(Number.isNaN(d.Goals[0].Saved), "a goal's saved amount is an amount: 'abc' is unknown, never 0"); assert.deepEqual(d.Goals[0].Unreadable, { Saved: "abc" });
  assert.deepEqual(unreadableFields(d).map(f => f.where + ":" + f.field).sort(), ["Goals:Saved", "Transfers:Amount"]); assert.equal(amountsKnown(d), false);
});

test("TC-STO-123 Build 317 a profile stored by 3.1 build 315-316 is repaired on opening: the kept originals come back, no warning, nothing else changes", async () => {
  // exactly what 316 stored: the field written as null next to its "Unreadable" record holding the original value
  const old = profile({ Expenses: [{ Id: "e1", Date: "2026-11-03T00:00:00", Amount: 2400, Category: "Housing / rent", Description: "SYNTH flat", Essential: true }],
    Transfers: [{ ...transfer("t1", null), Unreadable: { Saved: true } }, { ...transfer("t2", null), Unreadable: { Saved: false } }],
    SavingsChecks: [{ ...check("c1", null), Unreadable: { Saved: "2026-11-20T10:00:00" } }] });
  await core.startStorage(); const id = core.State.id; setStored(id, JSON.stringify(old)); closeDb(); await core.startStorage();
  const d = core.State.data;
  assert.deepEqual(d.Transfers.map(t => t.Saved), [true, false]); assert.equal(d.SavingsChecks[0].Saved, "2026-11-20T10:00:00");
  assert.ok([...d.Transfers, ...d.SavingsChecks].every(e => e.Unreadable === undefined));
  assert.equal(core.State.notices.some(n => n.code === "unreadable-numbers"), false, "no red warning");
  assert.equal(amountsKnown(d), true); assert.equal(d.Expenses[0].Amount, 2400); assert.equal(d.Transfers[0].Amount, 500);
  assert.equal(await core.save(), true); const text = stored(id);
  const back = JSON.parse(text); assert.deepEqual(back.Transfers.map(t => t.Saved), [true, false]); assert.equal(back.SavingsChecks[0].Saved, "2026-11-20T10:00:00");
  assert.ok(!/Unreadable/.test(text), "the repaired profile is stored without the wrong records");
  closeDb(); await core.startStorage(); assert.deepEqual(core.State.data.Transfers.map(t => t.Saved), [true, false], "and stays repaired after a reload");
});
