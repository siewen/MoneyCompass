// Published banking dataset and the client rates module (rates.js). MC-RATES-01: the dataset is schema 2 (docs/app/js/offers.js).
// The dataset fixture tests/fixtures/rates/live-dataset-2026-12-03.json is a frozen copy of the dataset the collector wrote from the
// LIVE sources on 2026-12-03 09:16 UTC (MC-RATES-01 live-source check), so these results do not drift with the rates workflow.
// Expected values for the official-source checks come from tests/fixtures/rates/official-snapshot-2026-12-02.json (MC-QA-01 Rev2
// evidence). Freshness is judged against a FIXED clock (Rates.now). No live website is contacted.
// TC-RAT-020…035 keep their MC-TEST-01 guarantees, re-targeted from the schema-1 baseline file to the schema-2 dataset ("Rev: MC-RATES-01").
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import { Rates } from "../../docs/app/js/rates.js";
import { validateDataset, warsawDate } from "../../docs/app/js/offers.js";
const J = n => JSON.parse(readFileSync(new URL("../fixtures/rates/" + n, import.meta.url), "utf8"));
const live = J("live-dataset-2026-12-03.json"), off = J("official-snapshot-2026-12-02.json");
const CLOCK = Date.parse("2026-12-03T12:00:00.000Z"), H = 3600_000;          // 3 hours after the live run
const pristine = structuredClone(Rates.data);
const realFetch = globalThis.fetch;
beforeEach(async () => { resetStorage(); await core.startStorage();
  core.State.data.Settings.OnlineRates = true; Rates.data = structuredClone(pristine); Rates.updating = false; Rates.offline = false; Rates.problem = null;
  Rates.now = () => CLOCK; globalThis.fetch = realFetch; });
afterEach(async () => { await core.flush(); await new Promise(r => setTimeout(r, 10)); });   // a refresh saves; let that finish before the next test resets storage
const serve = (file, headers = {}) => { globalThis.fetch = async u => { u = String(u); if (u.startsWith("rates.json")) return new Response(JSON.stringify(file), { headers }); throw new Error("closed network " + u); }; };
const of = (type, cls) => live.Offers.filter(o => o.Type === type && (!cls || o.SourceClass === cls));
const toDate = s => { const m = /(\d{2})\.(\d{2})\.(\d{4})/.exec(s); return `${m[3]}-${m[2]}-${m[1]}`; };
/** A complete, officially verified synthetic loan record (invented values). */
const loan = (bank, rate, rrso) => ({ Id: bank + "-kredyt-gotowkowy-loan-cash", BankId: bank, Bank: bank, Product: "Kredyt gotówkowy", Type: "loan-cash", Currency: "PLN",
  Rate: rate, Rrso: rrso, RateKind: "fixed", StandardRate: null, PromoRate: null, MinAmount: null, MaxAmount: 100000, MaxAmountUnlimited: false, TermMonths: null, PromoMonths: null,
  ValidFrom: null, ValidTo: null, NewCustomers: null, NewFunds: null, AccountRequired: null, Conditions: ["test"], ConditionsStatus: "partial",
  OfficialUrl: "https://" + bank + ".example/kredyt", SourceUrl: "https://" + bank + ".example/kredyt", SourceId: bank + "-kredyt", SourceClass: "official",
  RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified", Missing: [], Notes: [] });

test("TC-RAT-020 the published dataset is structurally valid: schema 2, every record valid, plausible ranges, https links or none (Rev: MC-RATES-01)", () => {
  const v = validateDataset(live);
  assert.ok(v.ok, v.problems.join("; ")); assert.equal(v.rejected.length, 0, JSON.stringify(v.rejected)); assert.equal(v.offers.length, live.Offers.length);
  assert.ok(live.Usd > 2 && live.Usd < 10 && live.Eur > 2 && live.Eur < 10 && live.ReferenceRate > 0 && live.ReferenceRate < 25);
  assert.ok(live.Bonds.length >= 4 && live.Bonds.every(b => b.Rate > 0 && b.Rate < 30));
  for (const o of live.Offers) for (const u of [o.OfficialUrl, o.SourceUrl]) assert.ok(u === null || /^https:\/\//.test(u), o.Id);
  for (const k of ["GeneratedAt", "Updated", "LastRunAt", "MarketCheckedAt"]) assert.ok(!Number.isNaN(Date.parse(live[k])), k);
  assert.deepEqual(live.Policy, { CurrentHours: 36, AgingHours: 72, TimeZone: "Europe/Warsaw" });
});

test("TC-RAT-021 RATES-002 no published offer states a validity end earlier than the day the dataset was generated (Rev: MC-RATES-01)", () => {
  const day = warsawDate(Date.parse(live.GeneratedAt)), bad = [];
  for (const o of live.Offers) {
    if (o.ValidTo && o.ValidTo < day) bad.push(o.Bank + " (" + o.ValidTo + ")");
    for (const m of o.Conditions.join(" ").matchAll(/do\s+(\d{2}\.\d{2}\.\d{4})/g)) if (toDate(m[1]) < day) bad.push(o.Bank + " (" + m[1] + ")");
  }
  assert.deepEqual(bad, [], "RATES-002 expired offers published: " + bad.join(", "));
  assert.ok(live.Changes.filter(c => c.Change === "expired").length >= 1, "the run dropped the expired editions and logged them");
});

test("TC-RAT-022 RATES-019 ING OKO Bonus is published with the official headline rate (Rev: MC-RATES-01)", () => {
  const o = live.Offers.find(x => /ING/.test(x.Bank) && x.Type === "savings");
  assert.equal(o.Rate, off.ingOkoBonusHeadlineRate, "RATES-019: published " + o.Rate + " (lower tier)");
  assert.equal(o.SourceClass, "official"); assert.equal(o.RateKind, "conditional");
});

test("TC-RAT-023 RATES-019 Raiffeisen promotion text does not state a superseded start date (Rev: MC-RATES-01)", () => {
  const o = live.Offers.find(x => /Raiffeisen/.test(x.Bank) && x.Type === "deposit");
  assert.ok(!o.Conditions.join(" · ").includes(off.raiffeisenPromotionWindow.staleTextInDataset), "RATES-019: " + o.Conditions.join(" · "));
});

test("TC-RAT-024 RATES-019 Inbank per-deposit maximum equals the official per-deposit maximum (Rev: MC-RATES-01)", () => {
  const o = live.Offers.find(x => /Inbank/.test(x.Bank) && x.Type === "deposit"); assert.equal(o.MaxAmount, off.inbankPerDepositMax, "RATES-019/008: MaxAmount " + o.MaxAmount);
});

test("TC-RAT-025 RATES-020 every bank with an officially verified higher-yield savings offer is represented in the dataset (Rev: MC-RATES-01)", () => {
  const present = new Set(of("savings").map(o => o.Bank.toLowerCase())), missing = off.higherYieldSavingsOfficiallyVerified.filter(h => ![...present].some(p => p.includes(h.bank.toLowerCase()))).map(h => h.bank);
  assert.deepEqual(missing, [], "RATES-020 missing: " + missing.join(", "));
});

test("TC-RAT-026 RATES-010 every published offer links to an official bank page (Rev: MC-RATES-01)", () => {
  const all = [...of("savings"), ...of("deposit")], bad = all.filter(o => !o.OfficialUrl).length;
  assert.equal(bad, 0, "RATES-010: " + bad + " of " + all.length + " offers lack an official link");
});

test("TC-RAT-027 RATES-001 loan offers are published in the dataset, with the nominal rate and the RRSO kept apart (Rev: MC-RATES-01)", () => {
  const cash = of("loan-cash"), mort = of("loan-mortgage");
  assert.ok(cash.length >= 3 || mort.length >= 3, "RATES-001: the dataset has no loan offers");
  for (const o of [...cash, ...mort]) { assert.ok(o.Rrso > 0 && (o.Rate === null || o.Rate <= o.Rrso), o.Id); assert.equal(o.Verification, "secondary-only"); }
});

test("TC-RAT-028 RATES-001 the client adopts the loan offers delivered in rates.json, as unverified ranking data (Rev: MC-RATES-01)", async () => {
  serve(live); await Rates.refresh(true);
  assert.equal(Rates.rankingLoans("cash").length, of("loan-cash").length, "RATES-001: loan offers in the client: " + Rates.rankingLoans("cash").length);
  assert.deepEqual(Rates.loanOffers("cash"), [], "ranking-only loans never enter a comparison");
});

test("TC-RAT-029 RATES-007 an offer with no known standard rate is not compared as if the post-promotion rate were exactly zero", () => {
  const c = Rates.toCompare({ Bank: "B", Name: "N", Rate: 5, MaxAmount: 0, Days: 90 }, 10000); assert.notEqual(c.StandardRate, 0, "RATES-007: StandardRate " + c.StandardRate);
  serve(live); return Rates.refresh(true).then(() => {
    const vw = Rates.savings.find(o => /Volkswagen/.test(o.Bank)); assert.equal(vw.StandardRate, null); assert.equal(Rates.toCompare(vw, 10000).StandardRate, null);
  });
});

test("TC-RAT-030 RATES-016 the client rejects an out-of-range rates.json instead of adopting it (Rev: MC-RATES-01)", async () => {
  const bad = structuredClone(live); bad.Usd = -5; bad.Eur = 0.0001; bad.ReferenceRate = 400; bad.Offers[0].Rate = 999; bad.Offers[1].Rate = -3;
  serve(bad); await Rates.refresh(true);
  assert.ok(!(Rates.data.Usd < 0) && Rates.data.Offers.every(o => o.Rate < 100 && o.Rate > 0), "RATES-016: Usd " + Rates.data.Usd + ", rates " + Rates.data.Offers.map(o => o.Rate).slice(0, 3));
  assert.equal(Rates.data.OfferMeta.Rejected, 2, "the two broken records are rejected, the valid ones kept");
  // a file in the schema of the previous version is refused as a whole
  Rates.data = structuredClone(pristine); serve({ Usd: 4, Eur: 4.3, SavingsOffers: [{ Bank: "X", Rate: 5, MaxAmount: 0, Days: 90 }] }); await Rates.refresh(true);
  assert.deepEqual(Rates.data.Offers, []); assert.match(Rates.problem, /unsupported schema/); assert.equal(Rates.failed, true);
});

test("TC-RAT-031 RATES-015 loan offers are ranked on one consistent measure (RRSO)", () => {
  Rates.data.Offers = [loan("a-bank", 5, 12), loan("b-bank", 7.5, 8), loan("c-bank", 14, 15)];
  assert.deepEqual(Rates.loanOffers("cash").map(o => o.Bank), ["b-bank", "a-bank", "c-bank"], "RATES-015: nominal rate mixed with RRSO");
});

test("TC-RAT-032 a valid rates.json is adopted: exchange rates, bonds, offers and each offer's own verification time (Rev: MC-RATES-01)", async () => {
  serve(live); await Rates.refresh(true);
  assert.equal(Rates.data.Usd, live.Usd); assert.deepEqual(Rates.data.Bonds, live.Bonds); assert.equal(Rates.data.OfferMeta.GeneratedAt, live.GeneratedAt);
  assert.equal(Rates.savings.length, of("savings", "official").length); assert.equal(Rates.deposits.length, of("deposit", "official").length);
  const latest = live.Offers.map(o => o.VerifiedAt).filter(Boolean).sort().at(-1);
  assert.equal(Rates.checked, latest, "the verification time comes from the offers, not from the download");
  assert.ok([...Rates.savings, ...Rates.deposits].every(o => o.Url && o.Current && o.Status === "current"));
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
  await Rates.refresh(true); assert.equal(Rates.data.Usd, 4.22); assert.equal(Rates.failed, true); assert.match(Rates.problem, /not valid JSON/);
});

// ------------------------------------------------------------------------------------------------ new in MC-RATES-01
test("TC-RAT-036 freshness is recalculated when read: aging offers stay comparable but are never 'best'; stale and expired offers leave every list", async () => {
  serve(live); await Rates.refresh(true);
  const verified = Date.parse(live.Offers.find(o => o.VerifiedAt).VerifiedAt);
  Rates.now = () => verified + 40 * H;
  assert.ok(Rates.savings.length > 0 && Rates.savings.every(o => o.Status === "aging" && o.Current === false)); assert.equal(Rates.bestOffer(), null);
  Rates.now = () => verified + 73 * H;
  assert.equal(Rates.savings.length + Rates.deposits.length, 0); assert.ok(Rates.excluded.some(x => x.Status === "stale"));
  Rates.now = () => Date.parse("2026-12-18T23:30:00.000Z");                                   // 19 December in Poland: the VW promotion has ended
  assert.ok(Rates.excluded.some(x => /Volkswagen/.test(x.Bank) && x.Status === "expired"));
});

test("TC-RAT-037 a copy served by the offline cache is marked as offline and never makes offers look newly verified", async () => {
  serve(live, { "X-MC-Offline": "1" }); await Rates.refresh(true);
  assert.equal(Rates.offline, true);
  assert.deepEqual(Rates.data.Offers.map(o => o.VerifiedAt), live.Offers.map(o => o.VerifiedAt));
  serve(live); await Rates.refresh(true); assert.equal(Rates.offline, false);
});

test("TC-RAT-038 a record without a rate, or with a rate of 0, is rejected; the other records of the file are still used", async () => {
  const f = structuredClone(live), ing = f.Offers.findIndex(o => /ING/.test(o.Bank)); f.Offers[ing].Rate = null; f.Offers[0].Rate = 0;
  serve(f); await Rates.refresh(true);
  assert.equal(Rates.data.OfferMeta.Rejected, 2); assert.ok(!Rates.savings.some(o => /ING/.test(o.Bank))); assert.ok(Rates.deposits.length > 0);
});

test("TC-RAT-039 offers stored by the previous app version (schema 1) are never shown as current offers", () => {
  core.store.set("mc-rates", JSON.stringify({ Usd: 4, SavingsOffers: [{ Bank: "Old", Name: "n", Rate: 9, MaxAmount: 0, Days: 90 }], OffersChecked: "2026-12-03T08:00:00.000Z" }));
  Rates.data = Object.assign({ Offers: [] }, JSON.parse(core.store.get("mc-rates")));
  assert.deepEqual(Rates.savings, []); assert.equal(Rates.bestOffer(), null); assert.equal(Rates.checked, null);
});
