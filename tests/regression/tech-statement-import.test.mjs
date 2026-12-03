// MC-TECH-01 (L-15, L-16): bank-statement import through the same functions the Pro-gated screen uses (statementPlan → commitStatementImport); the
// licence is not bypassed (the screen itself is not opened). L-15: moves between your own accounts in another currency were dropped; they are now
// converted exactly once with the profile's rate (never 1:1 or 0) and keep their own currency and amount, or are rejected with a reason when no rate
// exists. L-16: the import reported success before it was stored; it now resolves only after the storage transaction committed, and a failure leaves
// the data as it was, so a retry adds every row exactly once. Every check of what was stored reads the IndexedDB test double directly. Synthetic data.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, setStored, failCommits, faults, recoveryRecords } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import * as Csv from "../../docs/app/js/csv.js";
import { closeDb } from "../../docs/app/js/db.js";
import { statementPlan, commitStatementImport } from "../../docs/app/js/pages-pro.js";

const S = () => core.State.data.Settings;
beforeEach(async () => { resetStorage(); closeDb(); failCommits(null); faults.write = null; await core.startStorage(); S().Language = "en"; S().EurToPln = 4.4; S().UsdToPln = 0; assert.equal(await core.save(), true); });
afterEach(async () => { failCommits(null); faults.write = null; if (!core.State.conflict && !core.State.recovery) await core.save(); await core.flush(); });
const csv = rows => Csv.parse("Data;Kwota;Waluta;Opis\n" + rows.map(r => r.join(";")).join("\n") + "\n");
const persisted = () => JSON.parse(stored(core.State.id));
const pick = (list, ...keys) => list.map(x => keys.map(k => x[k])).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
async function run(rows) { const d = core.State.data, plan = statementPlan(d, csv(rows)); return { plan, r: await commitStatementImport(d, plan, {}) }; }

const ROWS = [
  ["2026-11-02", "-100,00", "PLN", "SYNTH SHOP PLN"], ["2026-11-03", "3000,00", "PLN", "SYNTH SALARY PLN"], ["2026-11-04", "-500,00", "PLN", "PRZELEW WŁASNY SYNTH PLN"],
  ["2026-11-05", "-10,00", "EUR", "SYNTH SHOP EUR"], ["2026-11-06", "20,00", "EUR", "SYNTH REFUND EUR"], ["2026-11-07", "-50,00", "EUR", "PRZELEW WŁASNY SYNTH EUR"],
  ["2026-11-08", "25,00", "EUR", "PRZELEW WŁASNY SYNTH EUR BACK"]];

test("TC-IMP-101 L-15 same and foreign currency: income, expense and own transfers are stored once each, converted once, foreign rows keep their own amount", async () => {
  const { plan, r } = await run(ROWS);
  assert.equal(r.ok, true); assert.equal(plan.foreign, 0); assert.deepEqual(plan.rejected, []);
  const p = persisted();
  assert.deepEqual(pick(p.Expenses, "Description", "Amount", "OriginalCurrency", "OriginalAmount"), [["SYNTH SHOP EUR", 44, "EUR", 10], ["SYNTH SHOP PLN", 100, undefined, undefined]]);
  // 50 € × 4.4 = 220 zł: the own transfer in EUR is no longer dropped (L-15); it is a move, never an expense
  assert.deepEqual(pick(p.Transfers, "Description", "Amount", "OriginalCurrency", "OriginalAmount"), [["PRZELEW WŁASNY SYNTH EUR", 220, "EUR", 50], ["PRZELEW WŁASNY SYNTH PLN", 500, undefined, undefined]]);
  assert.ok(!p.Expenses.some(e => /PRZELEW WŁASNY/.test(e.Description)), "transfers are not counted as expenses");
  // income: 3000 zł and 20 € × 4.4 = 88 zł; the money back from an own account (25 € = 110 zł) is "Not income", not income
  assert.deepEqual(pick(p.Received, "Description", "Amount", "Kind"), [["PRZELEW WŁASNY SYNTH EUR BACK", 110, core.RECEIVED.none], ["SYNTH REFUND EUR", 88, core.RECEIVED.income], ["SYNTH SALARY PLN", 3000, core.RECEIVED.income]]);
  assert.ok(!p.Received.some(x => x.Amount === 25 || x.Amount === 50), "never taken 1:1");
});

test("TC-IMP-102 L-15 a currency without a rate is rejected with its reason (also for own transfers), never stored as 0 or 1:1", async () => {
  const { plan, r } = await run([["2026-11-02", "-30,00", "USD", "PRZELEW WŁASNY SYNTH USD"], ["2026-11-02", "-7,00", "GBP", "SYNTH GBP"], ["2026-11-03", "15,00", "USD", "SYNTH USD IN"], ["2026-11-04", "-1,00", "PLN", "SYNTH PLN"]]);
  assert.equal(r.ok, true); assert.equal(plan.foreign, 3);
  assert.deepEqual(plan.rejected.map(x => [x.description, x.currency, x.original, x.reason]).sort(), [
    ["PRZELEW WŁASNY SYNTH USD", "USD", -30, "no exchange rate (move between your own accounts)"], ["SYNTH GBP", "GBP", -7, "no exchange rate"], ["SYNTH USD IN", "USD", 15, "no exchange rate"]]);
  const p = persisted();
  assert.deepEqual(p.Expenses.map(e => e.Description), ["SYNTH PLN"]); assert.deepEqual(p.Transfers, []); assert.deepEqual(p.Received, []);
});

test("TC-IMP-103 invalid numbers and invalid dates in the statement are not imported", async () => {
  const { plan, r } = await run([["2026-11-02", "abc", "PLN", "SYNTH BAD AMOUNT"], ["32.13.2026", "-5,00", "PLN", "SYNTH BAD DATE"], ["2026-11-03", "-6,00", "PLN", "SYNTH GOOD"]]);
  assert.equal(r.ok, true);
  assert.deepEqual(persisted().Expenses.map(e => [e.Description, e.Amount]), [["SYNTH GOOD", 6]]);
  assert.ok(plan.total <= 3);
});

test("TC-IMP-104 importing the same statement twice adds nothing the second time (also the foreign own transfers)", async () => {
  await run(ROWS); const first = persisted();
  const { plan, r } = await run(ROWS);
  assert.equal(r.ok, true); assert.equal(plan.items.length, 0); assert.equal(plan.transfers.length, 0); assert.equal(plan.received.length, 0); assert.ok(plan.dup >= 2);
  const again = persisted();
  assert.equal(again.Expenses.length, first.Expenses.length); assert.equal(again.Transfers.length, first.Transfers.length); assert.equal(again.Received.length, first.Received.length);
});

test("TC-IMP-105 L-16 a failed save (quota at commit) is NOT reported as imported; the data is as before; the retry adds every row exactly once", async () => {
  const before = stored(core.State.id), beforeData = JSON.stringify(core.State.data);
  failCommits("profiles");
  const { r } = await run(ROWS);
  assert.deepEqual(r, { ok: false, error: "save-failed", restored: true }, "was: success reported before the save had run");
  assert.equal(stored(core.State.id), before, "nothing was written");
  assert.equal(JSON.stringify(core.State.data), beforeData, "this window shows the data as it was");
  failCommits(null);
  const again = await run(ROWS); assert.equal(again.r.ok, true);
  const p = persisted();
  assert.equal(p.Expenses.length, 2); assert.equal(p.Transfers.length, 2); assert.equal(p.Received.length, 3, "every row exactly once after the retry");
});

test("TC-IMP-106 L-16 a transaction that aborts on write is reported as not imported; nothing partial is stored", async () => {
  const before = stored(core.State.id);
  faults.write = (store, mode) => (store === "profiles" ? "AbortError" : null);
  const { r } = await run(ROWS);
  faults.write = null;
  assert.equal(r.ok, false); assert.equal(stored(core.State.id), before);
  assert.deepEqual(core.State.data.Expenses, []);
});

test("TC-IMP-107 L-16 concurrent modification by another window: the import is not stored over it; it is kept as a recovery copy, nothing is overwritten", async () => {
  const id = core.State.id, theirs = JSON.parse(stored(id));
  theirs.Expenses.push({ Id: "other-window", Date: "2026-11-09T00:00:00", Amount: 1, Category: "Food", Description: "SYNTH OTHER WINDOW", Essential: false });
  setStored(id, JSON.stringify(theirs));
  const { r } = await run(ROWS);
  assert.equal(r.ok, false); assert.equal(r.error, "conflict");
  assert.deepEqual(JSON.parse(stored(id)).Expenses.map(e => e.Id), ["other-window"], "the other window's change is intact");
  const copy = recoveryRecords().find(x => x.reason === "conflict");
  assert.ok(copy && JSON.parse(copy.text).Transfers.length === 2, "the imported version is kept as a recovery copy");
});

test("TC-IMP-108 L-16 a profile switch (or reload) after the preview: the import is refused instead of being written into another profile", async () => {
  const d = core.State.data, plan = statementPlan(d, csv(ROWS)), A = core.State.id;
  await core.createProfile("SYNTH-OTHER"); const B = core.State.id; assert.notEqual(A, B);
  const r = await commitStatementImport(d, plan, {});
  assert.equal(r.ok, false); assert.equal(r.error, "not-writable");
  assert.deepEqual(JSON.parse(stored(B)).Expenses, []); assert.deepEqual(JSON.parse(stored(A)).Expenses, []);
});

test("TC-IMP-109 L-16 success is reported only once the stored record holds the imported rows (read back independently)", async () => {
  const { r } = await run([["2026-11-02", "-12,34", "PLN", "SYNTH ONE"]]);
  assert.equal(r.ok, true);
  assert.deepEqual(persisted().Expenses.map(e => [e.Description, e.Amount]), [["SYNTH ONE", 12.34]]);
  assert.equal(core.saveStatus(), "saved");
});
