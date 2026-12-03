// MC-RATES-01: the banking-offer schema, freshness and eligibility rules (docs/app/js/offers.js), with fixed synthetic clocks.
// Every record here is SYNTHETIC test data (invented bank "Testbank"); no live source is used.
import { test } from "node:test";
import assert from "node:assert/strict";
import { validateOffer, validateDataset, freshness, eligibility, warsawDate, offerId, rateDays, POLICY, SCHEMA_VERSION } from "../../docs/app/js/offers.js";

const T0 = Date.parse("2026-12-03T09:00:00.000Z");
const h = n => T0 + n * 3600_000;
/** A complete, verified synthetic savings offer verified at T0. */
export const offer = (over = {}) => ({
  Id: "testbank-konto-test-savings", BankId: "testbank", Bank: "Testbank", Product: "Konto Test", Type: "savings", Currency: "PLN",
  Rate: 4.25, RateKind: "promotional", StandardRate: null, PromoRate: 4.25, MinAmount: null, MaxAmount: 100000, MaxAmountUnlimited: false,
  TermMonths: null, PromoMonths: 3, ValidFrom: null, ValidTo: null, NewCustomers: true, NewFunds: null, AccountRequired: null,
  Conditions: ["dla nowych klientów"], ConditionsStatus: "partial", OfficialUrl: "https://testbank.example/konto", SourceUrl: "https://testbank.example/konto",
  SourceId: "testbank-konto", SourceClass: "official", RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified",
  Missing: ["standard rate after the promotion"], Notes: [], ...over });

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

test("TC-RAT-045 the single eligibility gate excludes expired, stale, unverified, ranking-only, conflicting and incomplete offers; aging is never 'best'", () => {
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
