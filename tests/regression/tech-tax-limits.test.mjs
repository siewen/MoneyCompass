// MC-TECH-01 (§27): tax scenarios whose results are known to be incomplete are RESTRICTED, not corrected. No statutory interpretation and no reference value
// is added here; the open findings keep their specialist-validation obligation (MC-QA-01/TAX-005, TAX-006, TAX-011, TAX-014; MC-CALC-01/L-05).
// These tests check only that an incomplete result can no longer be presented as a ranked or checked answer. Synthetic amounts.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as t from "../../docs/app/js/taxes.js";

beforeEach(async () => { resetStorage(); await core.startStorage(); core.State.data.Settings.Language = "en"; });
const facts = plan => { core.State.data.Settings.TaxPlan = { mode: "gross", raised: false, pit2: true, under26: false, ppk: false, items: [], jobs: [], zus: "full", costs: "", ...plan }; return t.taxFacts(); };
const src = () => readFile(new URL("../../docs/app/js/taxes.js", import.meta.url), "utf8");

test("TC-TAX-101 TAX-005 / L-05 a profile on lump-sum tax gets no ranked 'you would keep more' amount, only the named limitation", () => {
  for (const rate of ["0.085", "0.12", "0.15"]) {
    const f = facts({ contract: "b2b", taxForm: "lump", lumpRate: rate, amount: "20000" });
    const cmp = f.ins.find(x => x.t === "Compare the tax forms");
    assert.ok(cmp, "the comparison entry is still there");
    assert.equal(cmp.v, 0, "no amount is attached to it"); assert.equal(cmp.limited, "lump");
    assert.match(cmp.d, /not compared here/); assert.doesNotMatch(cmp.d, /more a year/);
    assert.ok(!f.ins.some(x => x.t === "Your tax form looks good"), "a lump-sum choice is never confirmed as the best");
  }
});

test("TC-TAX-102 TAX-005 / L-05 for flat tax and tax scale the comparison ranks only those two; lump-sum tax is never named as the better form", () => {
  // before MC-TECH-01 the 8.5 % lump-sum rate was ranked here (with a result known to be biased); now only flat tax and tax scale are compared
  for (const [form, amount] of [["linear", "30000"], ["scale", "30000"], ["linear", "8000"], ["scale", "8000"]]) {
    const f = facts({ contract: "b2b", taxForm: form, amount });
    const cmp = f.ins[0];
    assert.ok(["Compare the tax forms", "Your tax form looks good"].includes(cmp.t));
    assert.doesNotMatch(cmp.d, /Lump-sum tax \d/, "no lump-sum rate is offered as the better choice");
    assert.match(cmp.d, /Lump-sum tax \(ryczałt\) is not compared here/, "the limitation is named");
    if (cmp.t === "Compare the tax forms") assert.match(cmp.d, /^With the same revenue and costs, (Flat tax 19%|Tax scale 12% \/ 32%) would leave you/);
  }
});

test("TC-TAX-103 TAX-011 the mandate-contract settings say the result is an estimate with the employment method and the student exemption is not checked", async () => {
  const s = await src(), at = s.indexOf('if (CT === "zlecenie") return periodHtml()');
  assert.ok(at > 0);
  assert.match(s.slice(at, at + 600), /Estimate only: the tax on a mandate contract is worked out here with the same monthly method as for an employment contract, and whether the student exemption applies to you is not checked/);
});

test("TC-TAX-104 TAX-006 the sick-pay note names both limitations (50+ employer days, base from that month's pay); TAX-014 the ZUS Plus eligibility note stays", async () => {
  const s = await src();
  assert.match(s, /For employees aged 50 or over the employer pays fewer days; this is not calculated here\./);
  assert.match(s, /The amount is estimated from the pay of that month; the actual sick pay is worked out from your average pay of earlier months, so it can differ\./);
  assert.ok(s.includes("Not checked here: whether you may use Small ZUS Plus (its yearly limit and how many years you may use it). Check this with ZUS before relying on the result."));
});

test("TC-TAX-105 the calculation itself is unchanged by the restriction (flat-tax reference of TC-TAX-016 still holds)", () => {
  const r = t.calcYear(10000, { contract: "b2b", taxForm: "linear", zus: "none" });
  assert.ok(Math.abs(r.health - 5880) <= 0.005 && Math.abs(r.tax - 21682.8) <= 0.005);
});
