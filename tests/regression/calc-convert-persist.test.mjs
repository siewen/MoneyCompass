// MC-CALC-01 Rev2: changing the main currency is reported as done only after the storage transaction stored the converted profile.
// Save failure at commit (quota), a transaction abort on write, a concurrent change by another window, and a profile that cannot be saved
// at all. Two app windows are two instances of core.js on the same IndexedDB test double (as in data-concurrency.test.mjs). Synthetic data.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, recoveryRecords, failCommits, faults } from "../helpers/idb-storage.mjs";
import * as A from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";
const B = await import("../../docs/app/js/core.js?window=B");

const exp = (id, amount) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: "SYNTH-" + id, Essential: true });
const amounts = d => d.Expenses.map(e => [e.Id, e.Amount]);
// 400 zł and a goal of 1 000 zł with 200 zł saved; EUR at 4 zł → after conversion 100 €, 250 €, 50 €
beforeEach(async () => {
  resetStorage(); closeDb(); failCommits(null); faults.write = null; await A.startStorage();
  A.State.data.Settings.EurToPln = 4; A.State.data.Expenses.push(exp("base", 400)); A.State.data.Goals.push({ Id: "g", Name: "SYNTH GOAL", Target: 1000, Saved: 200 });
  assert.equal(await A.save(), true);
});
afterEach(async () => { failCommits(null); faults.write = null; if (!A.State.conflict && !A.State.recovery) await A.save(); await A.flush(); });   // a successful save also stops the retry timer

test("TC-CAL-059 currency conversion: a save that fails at commit (quota) is not reported as done; stored and shown amounts stay the original ones", async () => {
  const before = stored(A.State.id);
  failCommits("profiles");
  const err = await A.convertProfile(A.State.data, "EUR");
  assert.match(String(err), /could not be saved, so the main currency was not changed/, "was: 'All amounts were converted' before the save had run");
  assert.equal(stored(A.State.id), before, "nothing was written");
  assert.equal(A.State.data.Settings.Currency, "PLN"); assert.deepEqual(amounts(A.State.data), [["base", 400]]); assert.equal(A.State.data.Goals[0].Saved, 200);
  failCommits(null); assert.equal(await A.save(), true);                // the retried save stores the original amounts, never a half conversion
  const s = JSON.parse(stored(A.State.id)); assert.equal(s.Settings.Currency, "PLN"); assert.deepEqual(amounts(s), [["base", 400]]);
});

test("TC-CAL-060 currency conversion: an aborted transaction changes nothing; a successful one is reported only once it is stored", async () => {
  const before = stored(A.State.id);
  faults.write = store => store === "profiles" ? "AbortError" : null;
  assert.match(String(await A.convertProfile(A.State.data, "EUR")), /could not be saved/);
  assert.equal(stored(A.State.id), before); assert.equal(A.State.data.Settings.Currency, "PLN"); assert.deepEqual(amounts(A.State.data), [["base", 400]]);
  faults.write = null;
  assert.equal(await A.convertProfile(A.State.data, "EUR"), null);
  const s = JSON.parse(stored(A.State.id));                              // already stored when the success is reported
  assert.equal(s.Settings.Currency, "EUR"); assert.deepEqual(amounts(s), [["base", 100]]); assert.equal(s.Goals[0].Target, 250); assert.equal(s.Goals[0].Saved, 50);
});

test("TC-CAL-061 currency conversion: when another window saved first, nothing is combined, the converted version is kept as a recovery copy, and a further conversion is refused until the conflict is resolved", async () => {
  await B.startStorage();
  B.State.data.Expenses.push(exp("fromB", 50)); assert.equal(await B.save(), true);   // the other window stores a change in PLN
  const theirs = stored(A.State.id);
  const err = await A.convertProfile(A.State.data, "EUR");
  assert.match(String(err), /changed in another window, so the main currency was not changed/);
  assert.equal(stored(A.State.id), theirs, "the other window's version is not overwritten");
  const kept = recoveryRecords().find(r => r.reason === "conflict" && r.status === "unresolved");
  assert.ok(kept, "the converted version is recoverable"); const k = JSON.parse(kept.text);
  assert.equal(k.Settings.Currency, "EUR"); assert.deepEqual(amounts(k), [["base", 100]]);
  assert.equal(A.State.data.Settings.Currency, "PLN", "this window shows the original amounts again"); assert.deepEqual(amounts(A.State.data), [["base", 400]]);
  assert.equal(A.saveStatus(), "conflict");
  const again = await A.convertProfile(A.State.data, "EUR");
  assert.match(String(again), /cannot be saved right now/, "no conversion while the conflict is open"); assert.equal(A.State.data.Settings.Currency, "PLN");
  assert.equal(await A.resolveConflict("theirs"), true);
  assert.deepEqual(amounts(A.State.data).sort(), [["base", 400], ["fromB", 50]]);
  assert.ok(recoveryRecords().some(r => r.rid === kept.rid), "the converted version stays in Recovery copies");
});
