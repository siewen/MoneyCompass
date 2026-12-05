// MC-RATES-01: the banking-offer schema, freshness and eligibility rules (docs/app/js/offers.js), with fixed synthetic clocks.
// Every record here is SYNTHETIC test data (invented bank "Testbank"); no live source is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateOffer, validateDataset, mergeOffers, materialGaps, freshness, eligibility, warsawDate, offerId, rateDays, POLICY, SCHEMA_VERSION } from "../../docs/app/js/offers.js";

const T0 = Date.parse("2026-12-03T09:00:00.000Z");
const h = n => T0 + n * 3600_000;
/** A complete, verified synthetic savings offer verified at T0.
 *  Rev: MC-RATES-01 Rev2 – "complete" now includes what R02 makes material for a promotional rate: the conditions read in full,
 *  the rate after the promotion and who may get it. (Before Rev2 this fixture left those open and still counted as complete;
 *  that incomplete shape is now TC-RAT-077's subject.) */
export const offer = (over = {}) => ({
  Id: "testbank-konto-test-savings", BankId: "testbank", Bank: "Testbank", Product: "Konto Test", Type: "savings", Currency: "PLN",
  Rate: 4.25, RateKind: "promotional", StandardRate: 1.0, PromoRate: 4.25, MinAmount: null, MaxAmount: 100000, MaxAmountUnlimited: false,
  TermMonths: null, PromoMonths: 3, ValidFrom: null, ValidTo: null, NewCustomers: true, NewFunds: false, AccountRequired: false,
  Conditions: ["dla nowych klientów"], ConditionsStatus: "verified", OfficialUrl: "https://testbank.example/konto", SourceUrl: "https://testbank.example/konto",
  SourceId: "testbank-konto", SourceClass: "official", RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified",
  Missing: [], Notes: [], ...over });

test("TC-RAT-040 a complete verified offer is valid; an unknown or zero rate is a problem, never a value", () => {
  assert.deepEqual(validateOffer(offer()), []);
  assert.ok(validateOffer(offer({ Rate: null })).includes("Rate"));
  assert.ok(validateOffer(offer({ Rate: 0 })).includes("Rate"), "0% must not stand for an unknown rate");
  assert.ok(validateOffer(offer({ Rate: "4,25" })).includes("Rate"), "text is not a rate");
  assert.ok(validateOffer(offer({ Rate: 18 })).includes("Rate above 15% needs manual verification"), "an exceptional rate is quarantined for review, not dropped silently or changed");
  assert.deepEqual(validateOffer(offer({ StandardRate: null })), [], "an unknown standard rate stays null");
});

test("TC-RAT-041 freshness boundaries: current up to 36 h, aging up to 72 h, stale after (fixed clock)", () => {
  assert.equal(POLICY.currentHours, 36); assert.equal(POLICY.agingHours, 72);
  assert.equal(freshness(offer(), h(0)), "current");
  assert.equal(freshness(offer(), h(36)), "current");
  assert.equal(freshness(offer(), h(36) + 1000), "aging", "current -> aging");
  assert.equal(freshness(offer(), h(72)), "aging");
  assert.equal(freshness(offer(), h(72) + 1000), "stale", "aging -> stale");
});

test("TC-RAT-042 a published expiry ends at midnight in Poland (winter UTC+1 and summer UTC+2), whatever the verification age", () => {
  const o = offer({ ValidTo: "2026-12-18", VerifiedAt: "2026-12-18T10:00:00.000Z", RetrievedAt: "2026-12-18T10:00:00.000Z" });
  assert.equal(freshness(o, Date.parse("2026-12-18T22:59:59Z")), "current", "23:59:59 on the 18th in Warsaw");
  assert.equal(freshness(o, Date.parse("2026-12-18T23:00:00Z")), "expired", "00:00 on the 19th in Warsaw");
  assert.equal(warsawDate(Date.parse("2026-12-18T22:59:59Z")), "2026-12-18");
  assert.equal(warsawDate(Date.parse("2026-12-18T23:00:00Z")), "2026-12-19");
  assert.equal(freshness(offer({ ValidTo: "2026-12-03", VerifiedAt: "2026-12-03T08:00:00.000Z" }), Date.parse("2026-12-03T22:59:59Z")), "current", "still the 3rd in Warsaw");
  assert.equal(freshness(offer({ ValidTo: "2026-12-03", VerifiedAt: "2026-12-03T08:00:00.000Z" }), Date.parse("2026-12-03T23:00:00Z")), "expired", "4th in Warsaw: expired although verified 15 h ago");
  assert.equal(warsawDate(Date.parse("2026-07-31T21:59:59Z")), "2026-07-31"); assert.equal(warsawDate(Date.parse("2026-07-31T22:00:00Z")), "2026-08-01");
  assert.equal(eligibility(offer({ ValidTo: "2026-12-02" }), T0).ok, false, "expired offers never enter a comparison");
});

test("TC-RAT-043 a missing expiry is unknown, not expired and not invented", () => {
  const o = offer({ ValidTo: null });
  assert.equal(freshness(o, h(1)), "current"); assert.equal(o.ValidTo, null);
  assert.ok(validateOffer(offer({ ValidTo: "31.12.2026" })).includes("ValidTo"), "only ISO calendar dates are accepted");
  assert.ok(validateOffer(offer({ ValidTo: "2026-02-30" })).includes("ValidTo"), "an impossible date is rejected");
});

test("TC-RAT-044 an invalid or future verification timestamp is never treated as fresh", () => {
  assert.equal(freshness(offer({ VerifiedAt: "yesterday" }), T0), "invalid");
  assert.equal(freshness(offer({ VerifiedAt: "2026-13-01T00:00:00.000Z" }), T0), "invalid");
  assert.equal(freshness(offer({ VerifiedAt: "2026-12-03T09:11:00.000Z" }), T0), "invalid", "11 minutes in the future");
  assert.equal(freshness(offer({ VerifiedAt: "2026-12-03T09:09:00.000Z" }), T0), "current", "within the 10-minute clock tolerance");
  assert.equal(freshness(offer({ VerifiedAt: null, Verification: "unverified" }), T0), "unverified");
});

test("TC-RAT-045 the single eligibility gate excludes expired, stale, unverified, ranking-only, conflicting and incomplete offers; aging is never 'best' (Rev: MC-RATES-01 Rev2)", () => {
  const no = (o, now = T0) => eligibility(o, now).ok;
  assert.equal(no(offer()), true); assert.equal(eligibility(offer(), T0).best, true);
  const aging = eligibility(offer(), h(40)); assert.equal(aging.ok, true); assert.equal(aging.status, "aging"); assert.equal(aging.best, false);
  assert.equal(no(offer(), h(80)), false, "stale");
  assert.equal(no(offer({ SourceClass: "secondary", Verification: "secondary-only", VerifiedAt: null, OfficialUrl: null })), false, "a ranking site does not verify");
  assert.equal(no(offer({ SourceClass: "historical", Verification: "historical", VerifiedAt: null })), false, "built-in or historical data");
  assert.equal(no(offer({ Verification: "conflicting" })), false, "conflicting sources");
  assert.equal(no(offer({ Verification: "unverified" })), false, "marked unverified, even with an earlier verification time and an official link");
  assert.equal(no(offer({ SourceClass: "historical", Verification: "historical" })), false, "historical data, even with a verification time");
  assert.equal(no(offer({ RateKind: null })), false, "rate interpretation unknown");
  assert.equal(no(offer({ MaxAmount: null })), false, "unknown maximum is not 'unlimited'");
  assert.equal(no(offer({ MaxAmount: null, MaxAmountUnlimited: true })), true, "a stated 'no limit' is fine");
  assert.equal(no(offer({ PromoMonths: null })), false, "a promotion of unknown length cannot be compared");
  assert.equal(no(offer({ ConditionsStatus: "unavailable", Conditions: [] })), false, "conditions that could not be read are not 'no conditions'");
  assert.equal(no(offer({ Type: "deposit", Id: "testbank-lokata-deposit", TermMonths: null, RateKind: "fixed" })), false, "deposit without a term");
  assert.deepEqual(eligibility(offer({ MaxAmount: null }), T0).reasons, ["missing maximum amount"]);
});

test("TC-RAT-046 conditions: 'none-confirmed' needs an explicit empty list; 'verified' or 'partial' need the text", () => {
  assert.deepEqual(validateOffer(offer({ ConditionsStatus: "none-confirmed", Conditions: [] })), []);
  assert.ok(validateOffer(offer({ ConditionsStatus: "none-confirmed", Conditions: ["x"] })).includes("ConditionsStatus does not match Conditions"));
  assert.ok(validateOffer(offer({ ConditionsStatus: "verified", Conditions: [] })).includes("ConditionsStatus does not match Conditions"));
  const long = "Warunek ".repeat(80).trim();
  assert.deepEqual(validateOffer(offer({ Conditions: [long] })), [], "long conditions are valid and kept whole");
});

test("TC-RAT-047 dataset validation: unsupported schema refused whole; invalid and duplicate offers rejected with reasons", () => {
  assert.equal(validateDataset({ SavingsOffers: [] }).ok, false);
  assert.match(validateDataset({ SchemaVersion: 1, Offers: [] }).problems[0], /unsupported schema/);
  assert.equal(validateDataset([]).ok, false);
  const v = validateDataset({ SchemaVersion: SCHEMA_VERSION, GeneratedAt: "2026-12-03T09:00:00.000Z", Offers: [offer(), offer(), offer({ Id: "x-y", Rate: -1 })] });
  assert.equal(v.ok, true); assert.equal(v.offers.length, 1);
  assert.deepEqual(v.rejected.map(r => r.reasons[0]), ["duplicate Id", "Rate"]);
});

test("TC-RAT-048 stable identity: the id is built from bank, product, type and term, never from the rate", () => {
  assert.equal(offerId("Toyota Bank", "Lokata Plus", "deposit", 12), "toyota-bank-lokata-plus-deposit-12m");
  assert.equal(offerId("ING Bank Śląski", "Otwarte Konto Oszczędnościowe Bonus", "savings"), "ing-bank-slaski-otwarte-konto-oszczednosciowe-bonus-savings");
  assert.equal(rateDays(offer({ Type: "deposit", TermMonths: 6 })), 183); assert.equal(rateDays(offer({ PromoMonths: 3 })), 91);
  assert.equal(rateDays(offer({ RateKind: "variable", PromoMonths: null })), 365, "a non-promotional rate applies for the whole period");
});

// ------------------------------------------------------------------------------------------------ MC-RATES-01 Rev2 (independent review R01–R03)
test("TC-RAT-076 R01 validity window: an offer starting in the future is 'not-yet-active' and never compared; both dates are inclusive Warsaw days; nothing is invented", () => {
  const at = s => Date.parse(s);
  const fut = offer({ ValidFrom: "2026-12-20" });
  assert.equal(freshness(fut, T0), "not-yet-active", "R01: a future offer looked current");
  assert.deepEqual(eligibility(fut, T0), { ok: false, status: "not-yet-active", best: false, reasons: ["not-yet-active"], caveats: [] });
  // winter boundary (UTC+1): the start day begins at 00:00 Warsaw = 23:00 UTC the day before
  const w = offer({ ValidFrom: "2026-12-20", ValidTo: "2026-12-31", VerifiedAt: "2026-12-19T22:00:00.000Z", RetrievedAt: "2026-12-19T22:00:00.000Z" });
  assert.equal(freshness(w, at("2026-12-19T22:59:59Z")), "not-yet-active", "23:59:59 on the 19th in Warsaw");
  assert.equal(freshness(w, at("2026-12-19T23:00:00Z")), "current", "00:00 on the 20th in Warsaw: active");
  // summer boundary (UTC+2) and the inclusive last day ("ważna do 31.07.2026" = through 31 July)
  const s = offer({ ValidFrom: "2026-07-01", ValidTo: "2026-07-31", VerifiedAt: "2026-07-31T12:00:00.000Z", RetrievedAt: "2026-07-31T12:00:00.000Z" });
  assert.equal(freshness(s, at("2026-06-30T21:59:59Z")), "not-yet-active");
  assert.equal(freshness(s, at("2026-07-31T21:59:59Z")), "current", "the whole published last day is still valid");
  assert.equal(freshness(s, at("2026-07-31T22:00:00Z")), "expired", "00:00 on 1 August in Warsaw");
  // a one-day offer is valid during that day only
  const one = offer({ ValidFrom: "2026-12-03", ValidTo: "2026-12-03" });
  assert.equal(freshness(one, at("2026-12-02T22:59:59Z")), "not-yet-active"); assert.equal(freshness(one, T0), "current"); assert.equal(freshness(one, at("2026-12-03T23:00:00Z")), "expired");
  // active, unknown start, unknown end: no invented restriction
  assert.equal(freshness(offer({ ValidFrom: "2026-10-16" }), T0), "current");
  assert.equal(freshness(offer({ ValidFrom: null, ValidTo: null }), T0), "current");
  assert.ok(validateOffer(offer({ ValidFrom: "2026-12-20", ValidTo: "2026-12-10" })).includes("ValidFrom after ValidTo"));
});

test("TC-RAT-077 R02 a promotional or conditional rate with partly read conditions, an unknown rate after the promotion or unknown eligibility is never compared", () => {
  const no = o => eligibility(o, T0);
  for (const [over, gap] of [[{ ConditionsStatus: "partial" }, "complete conditions of the promotional rate"], [{ StandardRate: null }, "standard rate after the promotion"],
    [{ NewCustomers: null }, "new-customer requirement"], [{ NewFunds: null }, "new-funds requirement"], [{ AccountRequired: null }, "account requirement"], [{ PromoMonths: null }, "promotion length"]]) {
    const e = no(offer(over)); assert.equal(e.ok, false, gap); assert.equal(e.best, false); assert.deepEqual(e.reasons, ["missing " + gap]);
  }
  for (const over of [{ RateKind: "conditional", ConditionsStatus: "partial" }, { RateKind: "conditional", NewCustomers: null }]) assert.equal(no(offer(over)).ok, false, JSON.stringify(over));
  // the Rev1 shape (official page, partial conditions, rate after the promotion and eligibility not stated) passed the gate before Rev2
  const rev1 = offer({ StandardRate: null, NewFunds: null, AccountRequired: null, ConditionsStatus: "partial", Missing: ["standard rate after the promotion"] });
  assert.equal(no(rev1).ok, false, "R02: a materially incomplete official offer entered the comparison");
  assert.equal(rev1.ConditionsStatus, "partial"); assert.deepEqual(rev1.Conditions, ["dla nowych klientów"], "the source information itself is not changed");
  // a promotional deposit pays its rate for the whole term: no 'rate after the promotion' is needed there
  assert.ok(!materialGaps(offer({ Type: "deposit", Id: "testbank-lokata-deposit-3m", TermMonths: 3, StandardRate: null })).includes("standard rate after the promotion"));
});

test("TC-RAT-078 R02 a fixed or variable rate whose page leaves eligibility open stays comparable, always with those points listed; never 'no restriction'", () => {
  const fixed = offer({ RateKind: "fixed", PromoMonths: null, StandardRate: null, ConditionsStatus: "partial", NewCustomers: null, NewFunds: null, AccountRequired: true });
  const e = eligibility(fixed, T0);
  assert.equal(e.ok, true); assert.equal(e.best, true);
  assert.deepEqual(e.caveats, ["complete conditions", "new-customer requirement", "new-funds requirement"]);
  assert.deepEqual(eligibility(offer(), T0).caveats, [], "a complete offer has nothing to check");
  assert.equal(fixed.NewCustomers, null, "an unknown requirement stays unknown");
  assert.deepEqual(eligibility(offer({ ConditionsStatus: "unavailable", Conditions: [], RateKind: "fixed" }), T0).reasons, ["missing conditions"], "unreadable conditions stay material for every rate type");
});

test("TC-RAT-079 R03 dataset validation: unusable metadata or a file whose every record is invalid is refused as a whole", () => {
  const ok = { SchemaVersion: SCHEMA_VERSION, GeneratedAt: "2026-12-03T09:00:00.000Z", Categories: {}, Sources: [], Offers: [offer()] };
  assert.equal(validateDataset(ok, T0).ok, true);
  const bad = (over, why) => { const v = validateDataset({ ...ok, ...over }, T0); assert.equal(v.ok, false, why); return v.problems.join("; "); };
  assert.match(bad({ GeneratedAt: undefined }, "no generation time"), /GeneratedAt/);
  assert.match(bad({ GeneratedAt: "2026-12-04T09:00:00.000Z" }, "made tomorrow"), /GeneratedAt in the future/);
  assert.match(bad({ Categories: [] }, "categories as a list"), /Categories/);
  assert.match(bad({ Sources: [null] }, "a broken source entry"), /Sources/);
  assert.match(bad({ Offers: "x" }, "offers not a list"), /Offers is not a list/);
  assert.match(bad({ Offers: [offer({ Rate: 0 }), offer({ Id: "testbank-b-savings", Rate: -1 })] }, "every record invalid"), /no valid offer record \(2 rejected\)/);
  assert.match(bad({ SchemaVersion: 3 }, "a newer, unknown schema"), /unsupported schema 3/);
  const part = validateDataset({ ...ok, Offers: [offer(), offer({ Id: "testbank-b-savings", Rate: 0 })] }, T0);
  assert.equal(part.ok, true, "one invalid record among valid ones is a partial refresh"); assert.deepEqual(part.rejected.map(r => r.Id), ["testbank-b-savings"]);
});

test("TC-RAT-080 R03 merging a valid file: a broken record keeps its last-known-good version, a product no longer listed is withdrawn, an empty file replaces nothing", () => {
  const a = offer({ Id: "testbank-a-savings", VerifiedAt: "2026-12-02T09:00:00.000Z" }), b = offer({ Id: "testbank-b-savings", VerifiedAt: "2026-12-02T09:00:00.000Z" }), c = offer({ Id: "testbank-c-savings" });
  const file = offers => validateDataset({ SchemaVersion: SCHEMA_VERSION, GeneratedAt: "2026-12-03T09:00:00.000Z", Offers: offers }, T0);
  const m = mergeOffers([a, b], file([offer({ Id: "testbank-a-savings", Rate: 4.5 }), offer({ Id: "testbank-b-savings", Rate: 0 })]));
  assert.deepEqual(m.offers.map(o => [o.Id, o.Rate, o.VerifiedAt]), [["testbank-a-savings", 4.5, "2026-12-03T09:00:00.000Z"], ["testbank-b-savings", 4.25, "2026-12-02T09:00:00.000Z"]],
    "the broken b keeps its previous record with its OLD verification time");
  assert.deepEqual(m.kept, ["testbank-b-savings"]); assert.equal(m.refused, null);
  const w = mergeOffers([a, b], file([c])); assert.deepEqual(w.offers.map(o => o.Id), ["testbank-c-savings"], "a and b withdrawn by the collector"); assert.deepEqual(w.kept, []);
  const e = mergeOffers([a, b], file([])); assert.deepEqual(e.offers, [a, b]); assert.match(e.refused, /no offers/);
  assert.deepEqual(mergeOffers([], file([])).offers, [], "nothing held, nothing offered: nothing to refuse");
});
