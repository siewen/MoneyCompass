// MC-CALC-01 Rev2: the bank-statement import workflow end to end, without the Pro-gated screen (the licence is not bypassed): the plan the
// screen previews (statementPlan) and the records it stores (applyStatementPlan + save), read back from the storage transaction.
// Rev1 found that the screen converted foreign rows a second time (10 € → 44 zł → 193.60 zł). Expected values are hand arithmetic. Synthetic data.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import * as Csv from "../../docs/app/js/csv.js";
import { statementPlan, applyStatementPlan } from "../../docs/app/js/pages-pro.js";

const S = () => core.State.data.Settings;
beforeEach(async () => { resetStorage(); await core.startStorage(); S().Language = "en"; });
afterEach(async () => { await core.flush(); });
const csv = rows => Csv.parse("Data;Kwota;Waluta;Opis\n" + rows.map(r => r.join(";")).join("\n") + "\n");
/** preview (what the screen shows) and stored records after the import */
async function importRows(rows) {
  const d = core.State.data, plan = statementPlan(d, csv(rows));
  const preview = { out: plan.items.map(i => [i.row.description, i.pln]), in: plan.received.map(r => [r.Description, r.Amount]), skipped: plan.foreign };
  applyStatementPlan(d, plan, {});
  assert.equal(await core.save(), true);
  const s = JSON.parse(stored(core.State.id));
  return { preview, expenses: s.Expenses.map(e => [e.Description, e.Amount]).sort(), received: s.Received.map(r => [r.Description, r.Amount]).sort() };
}

test("TC-CAL-062 statement import, same currency (PLN profile, PLN rows): preview and stored amounts equal the statement", async () => {
  const r = await importRows([["2026-11-02", "-123,45", "PLN", "SYNTH SHOP"], ["2026-11-03", "5000,00", "PLN", "SYNTH PAYMENT IN"]]);
  assert.deepEqual(r.preview.out, [["SYNTH SHOP", 123.45]]); assert.deepEqual(r.preview.in, [["SYNTH PAYMENT IN", 5000]]); assert.equal(r.preview.skipped, 0);
  assert.deepEqual(r.expenses, [["SYNTH SHOP", 123.45]]); assert.deepEqual(r.received, [["SYNTH PAYMENT IN", 5000]]);
});

test("TC-CAL-063 statement import, foreign currency with a rate: converted exactly once in the preview and in the stored records", async () => {
  S().EurToPln = 4.4;
  // 10 € × 4.4 = 44 zł (Rev1 defect: 193.60 zł); 20 € × 4.4 = 88 zł
  const r = await importRows([["2026-11-02", "-10,00", "EUR", "SYNTH ABROAD"], ["2026-11-03", "20,00", "EUR", "SYNTH REFUND EUR"]]);
  assert.deepEqual(r.preview.out, [["SYNTH ABROAD", 44]]); assert.deepEqual(r.preview.in, [["SYNTH REFUND EUR", 88]]);
  assert.deepEqual(r.expenses, [["SYNTH ABROAD", 44]]); assert.deepEqual(r.received, [["SYNTH REFUND EUR", 88]]);
});

test("TC-CAL-064 statement import, mixed currencies with unavailable rates: rows without a rate are skipped and counted, never stored as 0 or 1:1", async () => {
  S().EurToPln = 4.4; S().UsdToPln = 0;
  // PLN 100 → 100; EUR 10 → 44; GBP 5 → no rate in the app; USD +7 → USD rate missing: 2 skipped
  const r = await importRows([["2026-11-02", "-100,00", "PLN", "SYNTH PLN"], ["2026-11-02", "-10,00", "EUR", "SYNTH EUR"],
    ["2026-11-02", "-5,00", "GBP", "SYNTH GBP"], ["2026-11-04", "7,00", "USD", "SYNTH USD IN"]]);
  assert.deepEqual(r.preview.out.sort(), [["SYNTH EUR", 44], ["SYNTH PLN", 100]]); assert.deepEqual(r.preview.in, []); assert.equal(r.preview.skipped, 2);
  assert.deepEqual(r.expenses, [["SYNTH EUR", 44], ["SYNTH PLN", 100]], "GBP and USD rows are not stored at all"); assert.deepEqual(r.received, []);
});

test("TC-CAL-065 statement import into a EUR profile: PLN rows are converted to EUR once, EUR rows are taken as they are", async () => {
  S().EurToPln = 4; S().Currency = "EUR";
  // 44 zł ÷ 4 = 11 €; 10 € stays 10 €
  const r = await importRows([["2026-11-02", "-44,00", "PLN", "SYNTH PLN SHOP"], ["2026-11-02", "-10,00", "EUR", "SYNTH EUR SHOP"]]);
  assert.deepEqual(r.preview.out.sort(), [["SYNTH EUR SHOP", 10], ["SYNTH PLN SHOP", 11]]);
  assert.deepEqual(r.expenses, [["SYNTH EUR SHOP", 10], ["SYNTH PLN SHOP", 11]]);
});
