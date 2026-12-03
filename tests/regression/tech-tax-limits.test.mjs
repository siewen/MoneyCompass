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

// ---------------------------------------------------------------- MC-TECH-01 Rev2 (§15)
// Known-incomplete scenarios are no longer presented as dependable: the result carries a "Not a validated result" note naming the incomplete parts, and no
// amount of such an estimate is ranked or compared (insights, family options, Tax Advisor). Restricted, not corrected: the calculation is unchanged and no
// statutory interpretation is added; the specialist-validation obligation (B-05) stays. Rev1 TC-TAX-101…105 are unchanged.
const { taxAdvise } = await import("../../docs/app/js/engine/tax-advisor.js");
const ids = f => f.limits.map(x => x[0]);
const SICK = [{ id: "s1", kind: "sick", name: "SYNTH flu", days: 10, month: "2", amount: 0 }];

test("TC-TAX-106 §15 the limitations are recognised exactly for the known-incomplete scenarios and for nothing else", () => {
  assert.deepEqual(ids(facts({ contract: "zlecenie", amount: "6000" })), ["TAX-011"]);
  assert.deepEqual(ids(facts({ contract: "uop", amount: "9000", items: SICK })), ["TAX-006"]);
  assert.deepEqual(ids(facts({ contract: "b2b", taxForm: "linear", zus: "plus", zusPlusIncome: "60000", zusPlusDays: "365", amount: "9000" })), ["TAX-014"]);
  assert.deepEqual(ids(facts({ contract: "b2b", taxForm: "lump", lumpRate: "0.12", amount: "9000" })), ["TAX-005"]);
  // supported scenarios: no note
  for (const plan of [{ contract: "uop", amount: "9000" }, { contract: "dzielo", amount: "4000" }, { contract: "b2b", taxForm: "linear", amount: "15000" }, { contract: "b2b", taxForm: "scale", zus: "pref", amount: "9000" },
    { contract: "uop", amount: "9000", items: [{ ...SICK[0], manual: true, amount: 2500 }] }])   // sick pay typed in from the pay slip is the user's own figure
    assert.deepEqual(ids(facts(plan)), [], JSON.stringify(plan));
  const note = t.limitsText(facts({ contract: "zlecenie", amount: "6000" }).limits);
  assert.match(note, /^Not a validated result: this estimate includes a mandate contract/); assert.match(note, /not compared with other options/); assert.match(note, /tax adviser/);
});

test("TC-TAX-107 §15 mandate contract (TAX-011): no ranked amount anywhere; the Tax Advisor gives no impact and names the limitation", () => {
  for (const amount of ["3000", "6000", "25000"]) {
    const f = facts({ contract: "zlecenie", amount, pit2: false });
    assert.ok(f.ins.every(x => !(x.v > 0)), "no insight with an amount");
    const adv = taxAdvise({});
    assert.ok(adv.every(a => !(a.annualImpact > 0) && !(a.potential > 0)), "the advisor ranks nothing from it: " + JSON.stringify(adv.map(a => a.annualImpact)));
    for (const a of adv.filter(a => a.id === "tax-bracket")) { assert.match(a.text, /Not a validated result/); assert.deepEqual(a.limited, ["TAX-011"]); }
  }
});

test("TC-TAX-108 §15 employment contract with sick leave worked out automatically (TAX-006): the ideas stay, without an amount; without sick leave the amounts return", () => {
  const lim = facts({ contract: "uop", amount: "9000", pit2: false, raised: false, items: SICK });
  const pit2 = lim.ins.find(x => x.t === "Submit PIT-2 to your employer"), raised = lim.ins.find(x => x.t === "Check the raised costs of earning income");
  for (const x of [pit2, raised]) { assert.ok(x); assert.equal(x.v, 0); assert.equal(x.limited, true); assert.doesNotMatch(x.d, /more a year/); assert.match(x.d, /not compared here/); }
  assert.ok(taxAdvise({}).every(a => !(a.annualImpact > 0)));
  // control: the same plan without the sick leave is a supported scenario and keeps its amounts (the restriction is targeted)
  const ok = facts({ contract: "uop", amount: "9000", pit2: false, raised: false });
  assert.ok(ok.ins.find(x => x.t === "Submit PIT-2 to your employer").v > 0); assert.ok(ok.ins.find(x => x.t === "Check the raised costs of earning income").v > 0);
  assert.ok(taxAdvise({}).some(a => a.annualImpact > 0));
});

test("TC-TAX-109 §15 own business on Small ZUS Plus (TAX-014): the tax forms are not ranked; with full ZUS they still are", () => {
  for (const form of ["linear", "scale"]) {
    const f = facts({ contract: "b2b", taxForm: form, zus: "plus", zusPlusIncome: "50000", zusPlusDays: "365", amount: "7000" });
    const cmp = f.ins.find(x => x.t === "Compare the tax forms");
    assert.ok(cmp); assert.equal(cmp.v, 0); assert.equal(cmp.limited, "plus"); assert.doesNotMatch(cmp.d, /would leave you/);
    assert.ok(!f.ins.some(x => x.t === "Your tax form looks good"), "a not-validated choice is never confirmed as the best");
    assert.ok(f.ins.every(x => !(x.v > 0)));
  }
  const full = facts({ contract: "b2b", taxForm: "scale", zus: "full", amount: "30000" });
  assert.match(full.ins[0].d, /^With the same revenue and costs, Flat tax 19% would leave you/, "the supported comparison is unchanged");
});

test("TC-TAX-110 §15 the page shows the note above the result and restricts the family comparison; the calculation itself is byte-identical to the reviewed baseline", async () => {
  const s = (await src()).replace(/\r\n/g, "\n");
  assert.ok(s.includes('<p class="tp-warn" id="tx-limits" hidden></p>'));
  assert.match(s, /const lim = taxLimits\(o\); \{ const n = el\.querySelector\("#tx-limits"\); n\.hidden = !lim\.length; n\.textContent = lim\.length \? "⚠️ " \+ limitsText\(lim\) : ""; \}/);
  assert.ok(s.includes('if (lim.length && (fam.st === "joint" || fam.st === "parent")) li.push(T("A joint return or filing as a single parent is not compared here'));
  assert.ok(s.includes('if (fam.st === "parent" && !lim.length) li.push(fam.saving > 1 ?'));
  const { execSync } = await import("node:child_process");
  const calc = x => x.replace(/\r\n/g, "\n").split("\nconst CONTRACTS = ")[0];
  assert.equal(calc(s), calc(execSync("git show 91e4b5a:docs/app/js/taxes.js", { encoding: "utf8", maxBuffer: 1e8 })), "calcEmp/calcB2B/calcYear/grossFromNet unchanged");
});
