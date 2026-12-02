// Published banking dataset (baseline copy of docs/app/rates.json at f33968a) and the client rates module (rates.js).
// The dataset fixture is a frozen copy so these results do not drift with the daily rates workflow. Expected values for the official-source
// checks come from tests/fixtures/rates/official-snapshot-2026-12-02.json (MC-QA-01 Rev2 evidence). No live website is contacted.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import { Rates } from "../../docs/app/js/rates.js";
const J = n => JSON.parse(readFileSync(new URL("../fixtures/rates/" + n, import.meta.url), "utf8"));
const base = J("baseline-rates.json"), off = J("official-snapshot-2026-12-02.json");
const all = [...base.SavingsOffers, ...base.DepositOffers];
const pristine = structuredClone(Rates.data);
const realFetch = globalThis.fetch;
beforeEach(async () => { resetStorage(); await core.startStorage();   // MC-DATA-01: start-up is asynchronous (was core.loadCurrent())
  core.State.data.Settings.OnlineRates = true; Rates.data = structuredClone(pristine); Rates.updating = false; globalThis.fetch = realFetch; });
const serve = file => { globalThis.fetch = async u => { u = String(u); if (u.startsWith("rates.json")) return new Response(JSON.stringify(file)); throw new Error("closed network " + u); }; };
const toDate = s => { const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec(s); return new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])); };

test("TC-RAT-020 the baseline dataset is structurally valid: required keys, plausible ranges, https links or empty", () => {
  for (const k of ["Usd", "Eur", "ExchangeDate", "ReferenceRate", "Bonds", "SavingsOffers", "DepositOffers", "OffersChecked", "Updated"]) assert.ok(base[k] != null, k);
  assert.ok(base.Usd > 2 && base.Usd < 10 && base.Eur > 2 && base.Eur < 10 && base.ReferenceRate > 0 && base.ReferenceRate < 25);
  assert.ok(base.Bonds.length >= 4 && base.Bonds.every(b => b.Rate > 0 && b.Rate < 30));
  for (const o of all) { assert.ok(o.Bank && o.Rate >= 0.5 && o.Rate <= 15 && o.MaxAmount >= 0 && o.Days >= 1 && o.Days <= 365, o.Bank); assert.ok(o.Url === "" || /^https:\/\//.test(o.Url), o.Bank); }
  assert.ok(!Number.isNaN(Date.parse(base.OffersChecked)) && !Number.isNaN(Date.parse(base.Updated)));
});

test("TC-RAT-021 RATES-002 no published offer states a validity end date earlier than the dataset's verification time", () => {
  const checked = new Date(base.OffersChecked), bad = [];
  for (const o of all) for (const m of o.Details.matchAll(/do\s+(\d{2}\.\d{2}\.\d{4})/g)) if (toDate(m[1]) < new Date(checked.toISOString().slice(0, 10))) bad.push(o.Bank + " (" + m[1] + ")");
  assert.deepEqual(bad, [], "RATES-002 expired offers published: " + bad.join(", "));
});

test("TC-RAT-022 RATES-019 ING OKO Bonus is published with the official headline rate", () => {
  const o = base.SavingsOffers.find(x => /ING/.test(x.Bank)); assert.equal(o.Rate, off.ingOkoBonusHeadlineRate, "RATES-019: published " + o.Rate + " (lower tier)");
});

test("TC-RAT-023 RATES-019 Raiffeisen promotion text does not state a superseded start date", () => {
  const o = base.DepositOffers.find(x => /Raiffeisen/.test(x.Bank)); assert.ok(!o.Details.includes(off.raiffeisenPromotionWindow.staleTextInDataset), "RATES-019: " + o.Details);
});

test("TC-RAT-024 RATES-019 Inbank per-deposit maximum equals the official per-deposit maximum", () => {
  const o = base.DepositOffers.find(x => /Inbank/.test(x.Bank)); assert.equal(o.MaxAmount, off.inbankPerDepositMax, "RATES-019/008: MaxAmount " + o.MaxAmount);
});

test("TC-RAT-025 RATES-020 every bank with an officially verified higher-yield savings offer is represented in the dataset", () => {
  const present = new Set(base.SavingsOffers.map(o => o.Bank.toLowerCase())), missing = off.higherYieldSavingsOfficiallyVerified.filter(h => ![...present].some(p => p.includes(h.bank.toLowerCase()))).map(h => h.bank);
  assert.deepEqual(missing, [], "RATES-020 missing: " + missing.join(", "));
});

test("TC-RAT-026 RATES-010 every published offer links to an official bank page", () => {
  const bad = all.filter(o => !o.Url || /rankomat\.pl/.test(o.Url)).length; assert.equal(bad, 0, "RATES-010: " + bad + " of " + all.length + " offers lack an official link");
});

test("TC-RAT-027 RATES-001 loan offers are published in the dataset", () => {
  assert.ok(base.LoanOffers && (base.LoanOffers.mortgage?.length >= 3 || base.LoanOffers.cash?.length >= 3), "RATES-001: baseline rates.json has no LoanOffers");
});

test("TC-RAT-028 RATES-001 the client adopts LoanOffers delivered in rates.json", async () => {
  const L = { Checked: "2026-12-01T00:00:00.000Z", cash: [1, 2, 3].map(i => ({ Bank: "B" + i, Name: "n", Rrso: 10 + i, Rate: 9 + i })), mortgage: [] };
  serve({ ...base, LoanOffers: L }); await Rates.refresh(true);
  assert.deepEqual(Rates.data.LoanOffers, L, "RATES-001: Rates.data.LoanOffers is " + JSON.stringify(Rates.data.LoanOffers));
});

test("TC-RAT-029 RATES-007 an offer with no known standard rate is not compared as if the post-promotion rate were exactly zero", () => {
  const c = Rates.toCompare({ Bank: "B", Name: "N", Rate: 5, MaxAmount: 0, Days: 90 }, 10000); assert.notEqual(c.StandardRate, 0, "RATES-007: StandardRate " + c.StandardRate);
});

test("TC-RAT-030 RATES-016 the client rejects an out-of-range rates.json instead of adopting it", async () => {
  serve({ Usd: -5, Eur: 0.0001, ReferenceRate: 400, SavingsOffers: [1, 2, 3].map(i => ({ Bank: "X" + i, Rate: 999, MaxAmount: 0, Days: 90 })), DepositOffers: [1, 2, 3].map(i => ({ Bank: "Y" + i, Rate: -3, MaxAmount: 0, Days: 365 })) });
  await Rates.refresh(true);
  assert.ok(!(Rates.data.Usd < 0) && Rates.data.SavingsOffers.every(o => o.Rate < 100), "RATES-016: Usd " + Rates.data.Usd + ", first savings rate " + Rates.data.SavingsOffers[0]?.Rate);
});

test("TC-RAT-031 RATES-015 loan offers are ranked on one consistent measure (RRSO)", () => {
  Rates.data.LoanOffers = { Checked: "2026-12-01T00:00:00.000Z", cash: [{ Bank: "A", Name: "a", Rrso: 12, Rate: 5 }, { Bank: "B", Name: "b", Rrso: 8 }, { Bank: "C", Name: "c", Rrso: 15, Rate: 14 }] };
  assert.deepEqual(Rates.loanOffers("cash").map(o => o.Bank), ["B", "A", "C"], "RATES-015: nominal rate mixed with RRSO");
});

test("TC-RAT-032 a valid rates.json is adopted: exchange rates, bonds, offers and the verification time", async () => {
  serve(base); await Rates.refresh(true);
  assert.equal(Rates.data.Usd, base.Usd); assert.equal(Rates.data.OffersChecked, base.OffersChecked); assert.equal(Rates.savings.length, 6); assert.equal(Rates.deposits.length, 6); assert.equal(Rates.checked, base.OffersChecked);
});

test("TC-RAT-033 an unreachable rates.json keeps previously stored data and marks the refresh as failed", async () => {
  Rates.data.Usd = 4.11; globalThis.fetch = async () => { throw new Error("offline"); }; await Rates.refresh(true);
  assert.equal(Rates.data.Usd, 4.11); assert.equal(Rates.failed, true);
});

test("TC-RAT-034 the comparison never recommends an offer above the published maximum amount: Amount is capped at the offer limit", () => {
  const c = Rates.toCompare({ Bank: "B", Name: "N", Rate: 5, MaxAmount: 50000, Days: 90 }, 120000); assert.equal(c.Amount, 50000); assert.equal(c.PromoLimit, 50000);
  const d = Rates.toCompare({ Bank: "B", Name: "N", Rate: 5, MaxAmount: 0, Days: 90 }, 120000); assert.equal(d.Amount, 120000);
});

test("TC-RAT-035 a rates.json that is not valid JSON is rejected: stored data kept, refresh marked failed", async () => {
  Rates.data.Usd = 4.22; globalThis.fetch = async u => { if (String(u).startsWith("rates.json")) return new Response("{ this is not json"); throw new Error("closed network"); };
  await Rates.refresh(true); assert.equal(Rates.data.Usd, 4.22); assert.equal(Rates.failed, true);
});
