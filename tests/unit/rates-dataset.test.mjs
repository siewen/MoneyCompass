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
// MC-RATES-02: frozen copy of the dataset the expanded collector wrote from the LIVE sources on 2026-12-03 15:27:53 UTC.
const rates02 = J("live-dataset-2026-12-03-rates02.json");
const of2 = (type, cls) => rates02.Offers.filter(o => o.Type === type && (!cls || o.SourceClass === cls));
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

// Rev: MC-RATES-02 – TC-RAT-025 and TC-RAT-026 measure coverage, the subject of MC-RATES-02; they are re-targeted (assertions
// unchanged) to the dataset the expanded collector wrote from the live sources on 2026-12-03 15:27 UTC (rates02 below).
// TC-RAT-023/024 concern the content of individual ranking records and stay on the MC-RATES-01 dataset: the ranking records they
// read are still published unchanged as unverified data (see TC-RAT-108 for the official Inbank record).
test("TC-RAT-025 RATES-020 every bank with an officially verified higher-yield savings offer is represented in the dataset (Rev: MC-RATES-02)", () => {
  const present = new Set(of2("savings").map(o => o.Bank.toLowerCase())), missing = off.higherYieldSavingsOfficiallyVerified.filter(h => ![...present].some(p => p.includes(h.bank.toLowerCase()))).map(h => h.bank);
  assert.deepEqual(missing, [], "RATES-020 missing: " + missing.join(", "));
});

test("TC-RAT-026 RATES-010 every published offer links to an official bank page (Rev: MC-RATES-02)", () => {
  const all = [...of2("savings"), ...of2("deposit")], bad = all.filter(o => !o.OfficialUrl).length;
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

// Rev: MC-RATES-01 Rev2 – the Volkswagen promotion (rate after the promotion not stated) is no longer compared at all (R02), which is
// stronger than "compared with an unknown, not zero, rate"; the RATES-007 guarantee for an offer entered by hand stays unchanged.
test("TC-RAT-029 RATES-007 an offer with no known standard rate is not compared as if the post-promotion rate were exactly zero (Rev: MC-RATES-01 Rev2)", () => {
  const c = Rates.toCompare({ Bank: "B", Name: "N", Rate: 5, MaxAmount: 0, Days: 90, StandardRate: null }, 10000); assert.notEqual(c.StandardRate, 0, "RATES-007: StandardRate " + c.StandardRate);
  assert.equal(c.StandardRate, null);
  serve(live); return Rates.refresh(true).then(() => {
    assert.ok(!Rates.savings.some(o => /Volkswagen/.test(o.Bank)), "a promotion whose rate after the promotion is unknown is not compared");
    const vw = Rates.excluded.find(x => /Volkswagen/.test(x.Bank)); assert.ok(vw.Reasons.includes("missing standard rate after the promotion"), vw.Reasons.join(", "));
    assert.equal(Rates.data.Offers.find(o => /Volkswagen/.test(o.Bank)).StandardRate, null, "the record itself keeps the unknown as null");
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

// Rev: MC-RATES-01 Rev2 – of the 3 official savings offers only the Toyota Bank account (variable rate) is comparable; ING OKO Bonus
// (conditional rate, new-customer and account requirements not stated) and Volkswagen (promotion, rate after it not stated, conditions
// partly read) have material gaps (R02). All 14 official deposits (fixed rates) stay comparable, with their open points listed.
test("TC-RAT-032 a valid rates.json is adopted: exchange rates, bonds, offers and each offer's own verification time (Rev: MC-RATES-01 Rev2)", async () => {
  serve(live); await Rates.refresh(true);
  assert.equal(Rates.data.Usd, live.Usd); assert.deepEqual(Rates.data.Bonds, live.Bonds); assert.equal(Rates.data.OfferMeta.GeneratedAt, live.GeneratedAt);
  // Rev: MC-RATES-02 (brief §18) – the Toyota Bank indexed savings account: its page states a variable rate but nothing about who may
  // open it (no customer, new-funds or account requirement, conditions only partly read), so it is no longer compared; it is listed
  // as excluded with that reason. The deposits state an account requirement and stay comparable.
  assert.deepEqual(Rates.savings.map(o => o.Bank), []); assert.equal(Rates.deposits.length, of("deposit", "official").length);
  assert.deepEqual(Rates.excluded.filter(x => x.Source === "official").map(x => x.Bank).sort(), ["ING Bank Śląski", "Toyota Bank", "Volkswagen Bank"]);
  assert.deepEqual(Rates.excluded.find(x => x.Bank === "Toyota Bank").Reasons, ["missing eligibility (who may open it)"]);
  assert.ok(Rates.deposits.every(o => o.Caveats.includes("new-customer requirement")), "what the page leaves open is carried to the screen");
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
  // Rev: MC-RATES-02 – no savings account of this dataset is comparable any more (§18), so the aging rule is shown on the deposits.
  assert.ok(Rates.deposits.length > 0 && Rates.deposits.every(o => o.Status === "aging" && o.Current === false)); assert.equal(Rates.bestOffer(), null);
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

// ------------------------------------------------------------------------------------------------ MC-RATES-01 Rev2 (independent review R03)
/** The client after one good refresh with the live fixture: the "previously usable collection". */
const primed = async () => { serve(live); await Rates.refresh(true); assert.equal(Rates.failed, false); return structuredClone(Rates.data.Offers); };
const later = (over = {}) => ({ ...structuredClone(live), GeneratedAt: "2026-12-03T11:00:00.000Z", ...over });

test("TC-RAT-081 R03 a file whose every offer record is invalid does not replace the usable offers held", async () => {
  const held = await primed();
  serve(later({ Offers: live.Offers.map(o => ({ ...o, Rate: 0 })) })); await Rates.refresh(true);
  assert.deepEqual(Rates.data.Offers, held, "R03: the stored collection was replaced by an empty one");
  assert.equal(Rates.failed, true); assert.match(Rates.problem, /no valid offer record/);
  assert.equal(Rates.deposits.length, 14, "the previous offers are still compared, with their own (older) verification times");
});

test("TC-RAT-082 R03 an unexpectedly empty file replaces nothing; the market data in it may still be used", async () => {
  const held = await primed();
  serve(later({ Offers: [], Usd: 4.1 })); await Rates.refresh(true);
  assert.deepEqual(Rates.data.Offers, held); assert.equal(Rates.failed, true); assert.match(Rates.problem, /contains no offers/);
  assert.equal(Rates.data.Usd, 4.1, "the exchange rate in the file is a separate, valid component");
});

test("TC-RAT-083 R03 a partially invalid file: valid records refresh, a broken record keeps its previous version with its OLD verification time", async () => {
  await primed();
  const f = later(), i = f.Offers.findIndex(o => o.Id === "toyota-bank-lokata-plus-deposit-12m"), j = f.Offers.findIndex(o => o.Id === "toyota-bank-lokata-plus-deposit-6m");
  f.Offers = f.Offers.map(o => o.VerifiedAt ? { ...o, VerifiedAt: "2026-12-03T11:00:00.000Z", RetrievedAt: "2026-12-03T11:00:00.000Z" } : o);
  f.Offers[i] = { ...f.Offers[i], Rate: -1 }; f.Offers[j] = { ...f.Offers[j], Rate: 4.4 };
  serve(f); await Rates.refresh(true);
  const get = id => Rates.data.Offers.find(o => o.Id === id);
  assert.equal(Rates.failed, false, "a partial refresh is a refresh"); assert.equal(Rates.data.OfferMeta.Rejected, 1); assert.deepEqual(Rates.data.OfferMeta.Kept, ["toyota-bank-lokata-plus-deposit-12m"]);
  assert.deepEqual([get("toyota-bank-lokata-plus-deposit-12m").Rate, get("toyota-bank-lokata-plus-deposit-12m").VerifiedAt], [live.Offers.find(o => o.Id === "toyota-bank-lokata-plus-deposit-12m").Rate, "2026-12-03T09:16:06.201Z"]);
  assert.deepEqual([get("toyota-bank-lokata-plus-deposit-6m").Rate, get("toyota-bank-lokata-plus-deposit-6m").VerifiedAt], [4.4, "2026-12-03T11:00:00.000Z"]);
  assert.equal(Rates.data.Offers.length, live.Offers.length);
});

test("TC-RAT-084 R03 invalid metadata is refused and never leaves the refresh stuck; a damaged stored time does not block refreshing", async () => {
  const held = await primed();
  for (const [over, why] of [[{ GeneratedAt: "soon" }, /GeneratedAt/], [{ GeneratedAt: "2027-01-01T00:00:00.000Z" }, /GeneratedAt in the future/], [{ Sources: "x" }, /Sources/], [{ Categories: [1] }, /Categories/]]) {
    serve(later(over)); await Rates.refresh(true);
    assert.deepEqual(Rates.data.Offers, held, JSON.stringify(over)); assert.match(Rates.problem, why); assert.equal(Rates.failed, true); assert.equal(Rates.updating, false);
  }
  // a dataset older than the one held (for example an old cached copy) does not roll the offers back
  serve({ ...structuredClone(live), GeneratedAt: "2026-12-02T09:00:00.000Z", Offers: live.Offers.slice(0, 3) }); await Rates.refresh(true);
  assert.deepEqual(Rates.data.Offers, held); assert.match(Rates.problem, /older than the offers already on this device/);
  // an exception inside the refresh: the app is not left "updating" forever and reports the failure
  globalThis.fetch = async u => { if (String(u).startsWith("rates.json")) return { ok: true, headers: null, json: async () => later() }; throw new Error("closed network"); };
  await Rates.refresh(true); assert.equal(Rates.updating, false); assert.equal(Rates.failed, true); assert.deepEqual(Rates.data.Offers, held);
  // a stored "last updated" in the future (damaged storage, changed clock) does not block the hourly refresh
  Rates.data.Updated = "2099-01-01T00:00:00.000Z"; let asked = 0;
  globalThis.fetch = async u => { if (String(u).startsWith("rates.json")) { asked++; return new Response(JSON.stringify(later())); } throw new Error("closed network"); };
  await Rates.refresh(false); assert.equal(asked, 1, "R03: refresh stayed blocked by a future 'Updated'"); assert.equal(Rates.failed, false);
});

test("TC-RAT-085 R03 a product the new file no longer lists is withdrawn (a legitimate removal, not a failure)", async () => {
  await primed();
  const gone = "toyota-bank-lokata-standard-deposit-1m";
  serve(later({ Offers: live.Offers.filter(o => o.Id !== gone) })); await Rates.refresh(true);
  assert.equal(Rates.failed, false); assert.equal(Rates.problem, null);
  assert.ok(!Rates.data.Offers.some(o => o.Id === gone)); assert.equal(Rates.data.Offers.length, live.Offers.length - 1);
});

test("TC-RAT-086 R03 an unsupported schema (older or newer) is refused whole, and the next good file is adopted normally", async () => {
  const held = await primed();
  for (const v of [1, 3]) {
    serve({ ...later(), SchemaVersion: v }); await Rates.refresh(true);
    assert.deepEqual(Rates.data.Offers, held); assert.match(Rates.problem, new RegExp("unsupported schema " + v)); assert.equal(Rates.failed, true);
  }
  const f = later(); f.Offers = f.Offers.map(o => o.Id === "toyota-bank-lokata-plus-deposit-6m" ? { ...o, Rate: 4.45, VerifiedAt: "2026-12-03T11:00:00.000Z", RetrievedAt: "2026-12-03T11:00:00.000Z" } : o);
  serve(f); await Rates.refresh(true);
  assert.equal(Rates.failed, false); assert.equal(Rates.problem, null); assert.equal(Rates.data.OfferMeta.GeneratedAt, "2026-12-03T11:00:00.000Z");
  assert.equal(Rates.deposits.find(o => o.Id === "toyota-bank-lokata-plus-deposit-6m").Rate, 4.45);
});

test("TC-RAT-087 market data: exchange rates from NBP do not make the bank offers look refreshed; each component is judged on its own", async () => {
  const held = await primed(), updated = Rates.data.Updated;
  globalThis.fetch = async u => { u = String(u);
    if (u.startsWith("rates.json")) return new Response("{ broken");
    if (u.includes("/usd/")) return new Response(JSON.stringify({ rates: [{ mid: 3.99, effectiveDate: "2026-12-03" }] }));
    if (u.includes("/eur/")) return new Response(JSON.stringify({ rates: [{ mid: 4.31, effectiveDate: "2026-12-03" }] }));
    throw new Error("closed network"); };
  await Rates.refresh(true);
  assert.equal(Rates.data.Usd, 3.99); assert.equal(Rates.data.ExchangeDate, "2026-12-03"); assert.equal(Rates.exchangeFailed, false);
  assert.equal(Rates.failed, true, "the offers were not refreshed, whatever the exchange rates did"); assert.equal(Rates.data.Updated, updated, "'updated' describes the rates file");
  assert.deepEqual(Rates.data.Offers, held); assert.deepEqual(Rates.data.Bonds, live.Bonds);
});

test("TC-RAT-089 after an app update, stored offers are judged again by the current rules: records it cannot read, or that are not yet valid, are never shown as current", () => {
  const ok = structuredClone(live.Offers.find(o => o.Id === "toyota-bank-lokata-plus-deposit-12m"));
  const unreadable = { ...structuredClone(ok), Id: "toyota-bank-lokata-plus-deposit-24m", Verification: "verified-v3" };   // a value from a later or unknown version
  const future = { ...structuredClone(ok), Id: "toyota-bank-lokata-plus-deposit-36m", ValidFrom: "2026-12-10" };
  core.store.set("mc-rates", JSON.stringify({ Usd: 4, Offers: [ok, unreadable, future], OfferMeta: { SchemaVersion: 3, GeneratedAt: "2099-01-01T00:00:00.000Z" } }));
  Rates.data = Object.assign({ Offers: [] }, JSON.parse(core.store.get("mc-rates")));
  assert.deepEqual(Rates.deposits.map(o => o.Id), [ok.Id]);
  assert.deepEqual(Rates.excluded.map(x => [x.Id, x.Status]).sort(), [["toyota-bank-lokata-plus-deposit-24m", "invalid"], ["toyota-bank-lokata-plus-deposit-36m", "not-yet-active"]]);
});

// ---------------------------------------------------------------- MC-RATES-02: the expanded dataset (frozen live run, rates02)
const C2 = Date.parse(rates02.GeneratedAt) + 3 * H;          // 3 hours after the MC-RATES-02 live run
const OFFICIAL_BANKS = ["Alior Bank", "BNP Paribas Bank Polska", "Bank Millennium", "Bank Pekao", "Bank Pocztowy", "ING Bank Śląski", "Inbank", "PKO Bank Polski",
  "Santander Consumer Bank", "Toyota Bank", "VeloBank", "Volkswagen Bank"];

test("TC-RAT-105 the MC-RATES-02 dataset: valid, 12 institutions with officially verified records, every official record from a registered source", () => {
  const v = validateDataset(rates02); assert.ok(v.ok, v.problems.join("; ")); assert.equal(v.rejected.length, 0);
  const official = rates02.Offers.filter(o => o.SourceClass === "official");
  assert.deepEqual([...new Set(official.map(o => o.Bank))].sort(), OFFICIAL_BANKS);
  assert.deepEqual([official.filter(o => o.Type === "savings").length, official.filter(o => o.Type === "deposit").length, official.filter(o => o.Type.startsWith("loan-")).length], [9, 36, 0]);
  assert.ok(official.every(o => o.Verification === "verified" && o.VerifiedAt === rates02.GeneratedAt && o.OfficialUrl && o.OfficialUrl === o.SourceUrl));
  assert.ok(rates02.Offers.filter(o => o.SourceClass === "secondary").every(o => o.Verification === "secondary-only" && o.VerifiedAt === null && o.OfficialUrl === null));
  const ok = rates02.Sources.filter(s => s.SourceClass === "official" && s.Status === "ok").length; assert.equal(ok, 15);
  assert.equal(rates02.Sources.find(s => s.Id === "totalmoney-mortgages").Status, "failed", "the script-rendered mortgage ranking still yields nothing and says so");
});

// MC-RATES-02 Rev2: the app's dataset is the Rev2 live run (rates rules of Rev2: a fixed-rate promotion needs its complete terms,
// savings conditions completed from the banks' promotion rules bound by SHA-256). Frozen copy, 2026-12-03 16:29:05 UTC.
const rev2 = J("live-dataset-2026-12-03-rev2.json"), C3 = Date.parse(rev2.GeneratedAt) + 3 * H;
test("TC-RAT-106 the app adopts the expanded dataset: only complete official offers are compared, sorted by rate; the rest are listed as excluded with reasons (Rev: MC-RATES-02 Rev2)", async () => {
  Rates.now = () => C3; serve(rev2); await Rates.refresh(true);
  assert.equal(Rates.failed, false);
  const dep = Rates.deposits;
  assert.equal(dep.length, 22); assert.deepEqual([...new Set(dep.map(o => o.Bank))].sort(), ["Inbank", "Toyota Bank"]);
  assert.ok(dep.every((o, i) => i === 0 || dep[i - 1].Rate >= o.Rate), "highest rate first");
  assert.ok([...dep, ...Rates.savings].every(o => o.Url && o.Current && o.Status === "current"));
  // savings: compared only where the bank's promotion rules settled every material fact (ING, Alior, Pekao)
  assert.deepEqual(Rates.savings.map(o => [o.Bank, o.Rate]), [["Bank Pekao", 6], ["Alior Bank", 4.8], ["ING Bank Śląski", 4.5]]);
  const ex = Rates.excluded.filter(x => x.Source === "official");
  assert.equal(ex.length, 20);
  assert.deepEqual(ex.find(x => x.Bank === "Toyota Bank").Reasons, ["missing eligibility (who may open it)"]);
  assert.ok(ex.filter(x => x.Bank === "Bank Pocztowy" && !/promocyjna/.test(x.Id)).every(x => x.Reasons.includes("missing maximum amount")));
  // §2: the fixed-rate "new funds" and promotional deposits are not compared while their terms are only partly read
  for (const b of ["Santander Consumer Bank", "BNP Paribas Bank Polska", "PKO Bank Polski"])
    assert.ok(ex.filter(x => x.Bank === b && x.Type === "deposit").every(x => x.Reasons.includes("missing complete conditions of the promotion")), b);
  assert.ok(ex.find(x => /promocyjna-lokata/.test(x.Id)).Reasons.includes("missing complete conditions of the promotion"));
  assert.ok(Rates.excluded.filter(x => x.Source === "secondary").every(x => x.Reasons.includes("unverified")), "ranking records are never compared (O-05)");
  assert.equal(Rates.bankCount, 5);
});

test("TC-RAT-107 freshness of the expanded dataset: aging offers stay listed with a warning but are never the best offer; stale offers are not compared (Rev: MC-RATES-02 Rev2)", async () => {
  serve(rev2); Rates.now = () => C3; await Rates.refresh(true);
  assert.deepEqual([Rates.bestOffer().Id, Rates.bestOffer().Rate], ["bank-pekao-konto-oszczednosciowe-savings", 6], "the complete official savings offer with the highest rate");
  Rates.now = () => Date.parse(rev2.GeneratedAt) + 40 * H;
  assert.ok(Rates.deposits.length === 22 && [...Rates.deposits, ...Rates.savings].every(o => o.Status === "aging" && !o.Current)); assert.equal(Rates.bestOffer(), null, "O-07");
  Rates.now = () => Date.parse(rev2.GeneratedAt) + 73 * H;
  assert.deepEqual(Rates.deposits, []); assert.deepEqual(Rates.savings, []); assert.ok(Rates.excluded.some(x => x.Status === "stale"));
});

test("TC-RAT-113 the Rev1 dataset under the Rev2 rules: the fixed-rate new-funds deposits that were compared before are excluded, nothing else changes", async () => {
  Rates.now = () => C2; serve(rates02); await Rates.refresh(true);
  // Rev1: 32 comparable deposits. Under the Rev2 rules the 9 "nowe środki" deposits (Santander Consumer 4, BNP 3, PKO 2) are excluded;
  // the Pocztowy promotional deposit of this older file carries no Promotion flag yet (the Rev1 adapter did not set it), so it stays.
  assert.equal(Rates.deposits.length, 23); assert.deepEqual(Rates.savings, []);
  assert.deepEqual([...new Set(Rates.deposits.map(o => o.Bank))].sort(), ["Bank Pocztowy", "Inbank", "Toyota Bank"]);
});

test("TC-RAT-108 RATES-019/008 the official Inbank records carry the official per-deposit maximum; the ranking record is kept apart as unverified data", () => {
  const inb = rates02.Offers.filter(o => o.Bank === "Inbank");
  assert.ok(inb.filter(o => o.SourceClass === "official").every(o => o.MaxAmount === off.inbankPerDepositMax), "official 100 000 zł per deposit");
  const rank = inb.filter(o => o.SourceClass === "secondary");
  assert.deepEqual(rank.map(o => [o.MaxAmount, o.Verification]), [[50000, "secondary-only"]], "the ranking's own figure is published unchanged as unverified data (TC-RAT-024 stays open)");
});
