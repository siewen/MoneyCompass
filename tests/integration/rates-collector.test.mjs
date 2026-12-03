// tools/update-rates.mjs behaviour, run in isolation (see tests/helpers/collector.mjs): an unmodified copy, a closed test network,
// a fixed clock, SYNTHETIC source pages with invented values. No live bank/ranking website is contacted; no production file is written.
// MC-RATES-01: TC-RAT-001…018 are the MC-TEST-01 tests adapted to the schema-2 dataset (same guarantees, marked "Rev: MC-RATES-01");
// TC-RAT-050 onwards are new.
import { test } from "node:test";
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import { runCollector, allSources, allDown, ranking, SEED, NOW, URLS, sha256, SAVINGS6, DEPOSITS6, bondsPage, loansPage, LOANS4, seeded, down,
  toyotaDepositPage, vwPage, ingPage, OFFICIAL, MC02, DOCS, syntheticPdf, sha256Of } from "../helpers/collector.mjs";
import { SOURCES } from "../../tools/rates/sources.mjs";
import { buildOffers, assemble } from "../../tools/rates/publish.mjs";
const MARKET = {};   // market data is not part of the publish checks in TC-RAT-088

const run = (over, seed = SEED, now = NOW) => runCollector(allSources(over), seed, now);
const of = (d, pred) => d.Offers.filter(pred);
const bank = (d, name, type) => d.Offers.filter(o => o.Bank === name && (!type || o.Type === type));
const rateOf = l => l.map(o => o.Rate);
const T1 = "2026-12-02T09:00:00.000Z";

test("TC-RAT-001 happy path: every source parsed, values exact, official offers verified now, timestamps advance (Rev: MC-RATES-01)", () => {
  const r = run({}), d = r.data;
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation);
  assert.equal(d.SchemaVersion, 2); assert.equal(d.GeneratedAt, NOW); assert.equal(d.Updated, NOW); assert.equal(d.MarketCheckedAt, NOW);
  assert.equal(d.Usd, 4.05); assert.equal(d.Eur, 4.3); assert.equal(d.ExchangeDate, "2026-12-01"); assert.equal(d.ReferenceRate, 3.75); assert.equal(d.ReferenceSince, "2026-01-01");
  assert.deepEqual(d.Bonds.map(b => [b.Code, b.Rate]), [["OTS", 5], ["ROR", 5.6], ["DOR", 5.7], ["TOS", 5.9], ["COI", 6.1]]);
  assert.deepEqual(bank(d, "Toyota Bank", "deposit").filter(o => o.Product === "Lokata Plus").map(o => [o.TermMonths, o.Rate]).sort((a, b) => a[0] - b[0]), [[1, 3.1], [3, 3.2], [6, 3.3], [12, 3.4]]);
  assert.deepEqual(rateOf(of(d, o => o.SourceId === "rankomat-savings")).sort((a, b) => b - a), [5, 4.8, 4.5, 4.1, 3.9, 3.6]);
  // Rev: MC-RATES-02 – more official sources: each official record links to exactly the page of the source that produced it.
  for (const o of of(d, o => o.SourceClass === "official")) { assert.equal(o.VerifiedAt, NOW); assert.equal(o.Verification, "verified"); assert.equal(o.OfficialUrl, SOURCES.find(s => s.id === o.SourceId).url); }
  for (const o of of(d, o => o.SourceClass === "secondary")) { assert.equal(o.VerifiedAt, null); assert.equal(o.Verification, "secondary-only"); assert.equal(o.OfficialUrl, null); }
  assert.deepEqual(Object.fromEntries(Object.entries(d.Categories).map(([k, c]) => [k, c.Status])), { deposit: "ok", savings: "ok", loan: "ok" });
});

test("TC-RAT-002 only the documented source URLs are requested (closed test network; nothing else is contacted)", () => {
  const r = run({});
  assert.deepEqual([...new Set(r.requests)].sort(), Object.values(URLS).sort()); assert.equal(r.requests.length, Object.keys(URLS).length, "one request per page");
});

test("TC-RAT-003 RATES-003 all distinct valid offers parsed from a ranking page are published (not cut to six)", () => {
  const eight = [...SAVINGS6, ["Eta Bank", "Konto H", "3,40", "do 20 tys. zł · 3 miesiące"], ["Theta Bank", "Konto T", "3,30", "do 20 tys. zł · 3 miesiące"]];
  const d = run({ savings: ranking(eight) }).data, n = of(d, o => o.SourceId === "rankomat-savings").length;
  assert.equal(n, 8, "RATES-003: 8 valid offers parsed, " + n + " published");
});

test("TC-RAT-004 RATES-004 the dataset generation timestamp does not advance when every source fails (Rev: MC-RATES-01)", () => {
  const prev = seeded(T1), r = runCollector(allDown(), prev, NOW);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.data.Updated, prev.Updated, "RATES-004: Updated advanced to " + r.data.Updated + " although nothing was refreshed");
  assert.equal(r.data.LastRunAt, NOW, "the attempt itself is recorded separately");
  assert.ok(r.data.Offers.every(o => o.VerifiedAt === null || o.VerifiedAt === T1), "no verification time moved");
});

test("TC-RAT-005 RATES-005 savings offers still refresh when only the deposit ranking fails to parse", () => {
  const d = run({ deposits: { body: "<html><title>x</title>layout changed" + " ".repeat(300) + "</html>" } }).data;
  assert.deepEqual(rateOf(of(d, o => o.SourceId === "rankomat-savings")).sort((a, b) => b - a), [5, 4.8, 4.5, 4.1, 3.9, 3.6], "RATES-005: savings were not refreshed because deposits failed");
  assert.equal(d.Sources.find(s => s.Id === "rankomat-deposits-12m").Status, "failed");
});

test("TC-RAT-006 RATES-006 a row that states no duration does not receive an invented duration (Rev: MC-RATES-01)", () => {
  const rows = [...SAVINGS6]; rows[0] = ["Alfa Bank", "Konto A", "5,00", "do 100 tys. zł"];
  const o = bank(run({ savings: ranking(rows) }).data, "Alfa Bank", "savings")[0];
  assert.ok(!(o.PromoMonths > 0) && !(o.TermMonths > 0) && !("Days" in o), "RATES-006: a duration was assumed for a row without a stated duration");
});

test("TC-RAT-007 RATES-008 the per-deposit limit is not replaced by the per-customer total of the same row", () => {
  const rows = [...DEPOSITS6]; rows[3] = ["Delta Bank", "Lokata D", "4,20", "1 000 - 50 000 zł (limit lokat do 1 000 000 zł) · Brak dodatkowych warunków"];
  const o = bank(run({ deposits: ranking(rows) }).data, "Delta Bank", "deposit")[0];
  assert.equal(o.MaxAmount, 50000, "RATES-008: MaxAmount " + o.MaxAmount);
});

test("TC-RAT-008 RATES-009 offer conditions are not truncated", () => {
  const long = "do 100 tys. zł · 3 miesiące · " + "Warunek dodatkowy numer jeden i dwa. ".repeat(8);
  const rows = [...SAVINGS6]; rows[0] = ["Alfa Bank", "Konto A", "5,00", long];
  const o = bank(run({ savings: ranking(rows) }).data, "Alfa Bank", "savings")[0], text = o.Conditions.join(" ");
  assert.ok(!text.endsWith("…") && text.length >= long.trim().length - 2, "RATES-009: Details length " + text.length + " ends with an ellipsis");
});

test("TC-RAT-009 RATES-002 an offer whose stated validity ended in the past is not published", () => {
  const rows = [...SAVINGS6]; rows[1] = ["Beta Bank", "Konto B", "4,80", "do 50 tys. zł · 3 miesiące · oferta ważna do 15.01.2020 r."];
  const d = run({ savings: ranking(rows) }).data;
  assert.ok(!d.Offers.some(o => o.Bank === "Beta Bank" && o.Type === "savings"), "RATES-002: the offer valid until 15.01.2020 is still published");
  assert.ok(d.Changes.some(c => c.Change === "expired" && /2020-01-15/.test(c.Reason)), "the expiry is logged");
});

test("TC-RAT-010 RATES-021 the collector requests deposit rankings for more than the 12-month term", () => {
  const dep = run({}).requests.filter(u => /lokat/.test(u));
  assert.ok(dep.length > 1 || dep.some(u => !/12-miesiecy/.test(u)), "RATES-021: only " + dep.join(", "));
});

test("TC-RAT-011 duplicate bank+product rows are published once; the same bank with another product is kept", () => {
  const rows = [SAVINGS6[0], SAVINGS6[0], ["Alfa Bank", "Konto A2", "4,70", "do 10 tys. zł · 3 miesiące"], ...SAVINGS6.slice(1)];
  const d = run({ savings: ranking(rows) }).data;
  assert.equal(bank(d, "Alfa Bank", "savings").filter(o => o.Product === "Konto A").length, 1);
  assert.ok(d.Offers.some(o => o.Product === "Konto A2"));
  assert.ok(d.Quarantine.some(q => q.Reasons.includes("duplicate Id within the source")), "the duplicate is recorded, not silently merged");
});

test("TC-RAT-012 an HTTP error, malformed JSON or malformed XML for one source keeps that source's previous values only", () => {
  const prev = seeded(T1);
  const d = runCollector(allSources({ usd: { body: "{not json" }, eur: { status: 500, body: "x" }, ref: { body: "<html/>" }, bonds: { status: 503, body: "" } }), prev, NOW).data;
  assert.equal(d.Usd, prev.Usd); assert.equal(d.Eur, prev.Eur); assert.equal(d.ReferenceRate, prev.ReferenceRate); assert.deepEqual(d.Bonds, prev.Bonds);
  assert.equal(d.MarketCheckedAt, prev.MarketCheckedAt, "market data was not refreshed");
  assert.equal(bank(d, "Toyota Bank")[0].VerifiedAt, NOW, "sources that did answer still update");
});

test("TC-RAT-013 a ranking with only two rows publishes those two (no artificial minimum); one with no recognisable rows keeps the previous offers (Rev: MC-RATES-01)", () => {
  const two = run({ savings: ranking(SAVINGS6.slice(0, 2)) }).data;
  assert.equal(of(two, o => o.SourceId === "rankomat-savings").length, 2);
  const prev = seeded(T1), d = runCollector(allSources({ savings: { body: "<html><title>Ranking</title><table><tr><td>brak</td></tr></table>" + " ".repeat(300) + "</html>" } }), prev, NOW).data;
  assert.deepEqual(of(d, o => o.SourceId === "rankomat-savings"), of(prev, o => o.SourceId === "rankomat-savings"), "previous ranking offers kept unchanged");
  assert.match(d.Sources.find(s => s.Id === "rankomat-savings").Problem, /^structure: /);
});

test("TC-RAT-014 fewer than four bonds keeps the previous bonds; out-of-range rates (0, 30+) are rejected", () => {
  const prev = seeded(T1), d = runCollector(allSources({ bonds: bondsPage([["5,00", "OTS"], ["0,00", "ROR"], ["45,0", "DOR"], ["5,90", "TOS"]]) }), prev, NOW).data;
  assert.deepEqual(d.Bonds, prev.Bonds);
});

test("TC-RAT-015 a low but real rate is kept; an exceptional rate is quarantined for review with its reason, never changed (Rev: MC-RATES-01)", () => {
  const rows = [["Omega Bank", "Konto O", "0,30", "do 10 tys. zł"], ["Psi Bank", "Konto P", "16,00", "do 10 tys. zł"], ...SAVINGS6];
  const d = run({ savings: ranking(rows) }).data;
  assert.equal(bank(d, "Omega Bank")[0]?.Rate, 0.3);
  assert.ok(!d.Offers.some(o => o.Bank === "Psi Bank"));
  const q = d.Quarantine.find(x => x.Id.startsWith("psi-bank")); assert.equal(q.Rate, 16); assert.ok(q.Reasons.includes("Rate above 15% needs manual verification"));
});

test("TC-RAT-016 RATES-001 loan offers are published with their source: nominal rate and RRSO kept apart, bank names read from logos (Rev: MC-RATES-01)", () => {
  const d = run({}).data, cash = of(d, o => o.Type === "loan-cash"), mort = of(d, o => o.Type === "loan-mortgage");
  assert.equal(cash.length, 4); assert.equal(mort.length, 4);
  const pko = cash.find(o => o.Bank === "PKO Bank Polski"); assert.equal(pko.Rate, 7.5); assert.equal(pko.Rrso, 8.1); assert.equal(pko.RateKind, "fixed");
  for (const o of [...cash, ...mort]) { assert.ok(o.Rate <= o.Rrso, o.Bank); assert.equal(o.Verification, "secondary-only"); assert.equal(o.SourceClass, "secondary"); assert.match(o.SourceUrl, /totalmoney\.pl/); }
});

test("TC-RAT-017 a loan row whose nominal rate is above its RRSO is rejected with a reason (Rev: MC-RATES-01)", () => {
  const d = run({ cashLoans: loansPage([["PKO Bank Polski", "8,00", "9,00", "stałe"], ["mBank", "9,20", "8,60", "zmienne"]]) }).data;
  assert.ok(!of(d, o => o.Type === "loan-cash").some(o => o.Bank === "PKO Bank Polski"));
  assert.ok(d.Quarantine.some(q => q.Reasons.includes("Rate above Rrso")));
});

test("TC-RAT-018 the collector run does not touch the repository dataset (isolation guard)", () => {
  const f = fileURLToPath(new URL("../../docs/app/rates.json", import.meta.url)), before = sha256(f);
  run({}); assert.equal(sha256(f), before);
});

// ------------------------------------------------------------------------------------------------ new in MC-RATES-01
test("TC-RAT-050 official pages: terms, fixed rates, limits, rules and dates are read; what a page does not state stays null", () => {
  const d = run({}).data, get = id => d.Offers.find(o => o.Id === id);
  const p12 = get("toyota-bank-lokata-plus-deposit-12m");
  assert.deepEqual([p12.Rate, p12.RateKind, p12.TermMonths, p12.MinAmount, p12.MaxAmount, p12.AccountRequired, p12.NewFunds, p12.NewCustomers], [3.4, "fixed", 12, 2000, 100000, true, null, null]);
  const s6 = get("toyota-bank-lokata-standard-deposit-6m");
  assert.deepEqual([s6.Rate, s6.AccountRequired, s6.ValidFrom], [3.2, false, "2026-10-16"], "second table layout and a Polish month-name date");
  const vw = get("volkswagen-bank-plus-konto-oszczednosciowe-savings");
  assert.deepEqual([vw.Rate, vw.RateKind, vw.PromoMonths, vw.ValidTo, vw.MaxAmountUnlimited, vw.MaxAmount, vw.NewCustomers, vw.StandardRate], [4.1, "promotional", 3, "2026-12-18", true, null, true, null]);
  assert.ok(vw.Missing.includes("standard rate after the promotion"), "an unstated rate after the promotion is reported as missing, not 0");
  const ing = get("ing-bank-slaski-otwarte-konto-oszczednosciowe-bonus-savings");
  assert.deepEqual([ing.Rate, ing.RateKind, ing.StandardRate, ing.MaxAmount, ing.PromoMonths, ing.NewFunds, ing.ConditionsStatus], [4.2, "conditional", 0.4, 300000, 3, true, "verified"]);
  assert.match(ing.Conditions[0], /4,2% po spełnieniu wszystkich warunków oferty, 3,2% bez dodatkowych warunków/, "promotional and fallback rate both kept");
  const iko = get("toyota-bank-indeksowane-konto-oszczednosciowe-savings");
  assert.deepEqual([iko.Rate, iko.RateKind, iko.MaxAmount], [3.4, "variable", 400000]);
});

test("TC-RAT-051 an unchanged rate verified again gets the new verification time and is logged as re-verified", () => {
  const prev = seeded(T1), d = runCollector(allSources(), prev, NOW).data, o = d.Offers.find(x => x.Id === "toyota-bank-lokata-plus-deposit-12m");
  assert.equal(o.VerifiedAt, NOW); assert.equal(o.Rate, 3.4);
  assert.deepEqual(d.Changes.find(c => c.Id === o.Id), { Id: o.Id, Change: "reverified" });
});

test("TC-RAT-052 a changed rate keeps the offer's identity and the change is traceable (from, to, source)", () => {
  const prev = seeded(T1), d = runCollector(allSources({ toyotaPlus: toyotaDepositPage({ rates: ["3,10", "3,20", "3,30", "3,55"] }) }), prev, NOW).data;
  const o = d.Offers.find(x => x.Id === "toyota-bank-lokata-plus-deposit-12m"), c = d.Changes.find(x => x.Id === o.Id);
  assert.equal(o.Rate, 3.55); assert.equal(o.VerifiedAt, NOW);
  assert.deepEqual([c.Change, c.Fields, c.From.Rate, c.To.Rate], ["updated", ["Rate"], 3.4, 3.55]);
});

test("TC-RAT-053 a failed refresh keeps the older offer with its OLD verification time and says why", () => {
  const prev = seeded(T1), d = runCollector(allSources({ vw: { status: 500, body: "x".repeat(300) } }), prev, NOW).data;
  const o = d.Offers.find(x => x.Id === "volkswagen-bank-plus-konto-oszczednosciowe-savings");
  assert.equal(o.VerifiedAt, T1, "a failed refresh must not advance the verification time"); assert.equal(o.RetrievedAt, T1);
  assert.match(d.Changes.find(c => c.Id === o.Id && c.Change === "retained").Reason, /source failed: http: HTTP 500/);
  const s = d.Sources.find(x => x.Id === "vw-plus-konto"); assert.deepEqual([s.Status, s.LastSuccessAt, s.Attempts], ["failed", T1, 2]);
});

test("TC-RAT-054 a source that does not answer times out, is retried once, and its offers are retained", () => {
  const prev = seeded(T1), r = runCollector(allSources({ ing: { hang: true } }), prev, NOW);
  assert.equal(r.code, 0, r.stderr);
  assert.equal(r.requests.filter(u => u === URLS.ing).length, 2, "one retry, not more");
  assert.match(r.data.Sources.find(s => s.Id === "ing-oko-bonus").Problem, /^timeout: /);
  assert.equal(r.data.Offers.find(o => o.Id.startsWith("ing-bank-slaski")).VerifiedAt, T1);
});

test("TC-RAT-055 'access denied' (HTTP 403, or a challenge page with HTTP 200) is reported and never retried", () => {
  const prev = seeded(T1), r = runCollector(allSources({ toyotaIko: { status: 403, body: "Forbidden".repeat(40) }, vw: { body: "<html><title>Attention Required</title>captcha " + " ".repeat(300) + "</html>" } }), prev, NOW);
  assert.equal(r.requests.filter(u => u === URLS.toyotaIko).length, 1); assert.equal(r.requests.filter(u => u === URLS.vw).length, 1);
  assert.match(r.data.Sources.find(s => s.Id === "toyota-indeksowane-konto").Problem, /^access-denied: HTTP 403/);
  assert.match(r.data.Sources.find(s => s.Id === "vw-plus-konto").Problem, /^access-denied: block or challenge page/);
});

test("TC-RAT-056 a changed layout, a missing product section and an error page returned with HTTP 200 are detected, never parsed as offers", () => {
  const prev = seeded(T1);
  const d = runCollector(allSources({
    toyotaPlus: toyotaDepositPage({ header: "Czas trwania" }),                                       // the term header changed
    ing: { body: "<html><title>ING</title><p>Produkt niedostępny</p>" + " ".repeat(300) + "</html>" },  // product section missing
    toyotaStandard: { body: "<html><head><title>404 Nie znaleziono</title></head>" + " ".repeat(300) + "</html>" },
  }), prev, NOW).data, prob = id => d.Sources.find(s => s.Id === id).Problem;
  assert.match(prob("toyota-lokata-plus"), /^structure: rate table \(term header\) not found/);
  assert.match(prob("ing-oko-bonus"), /^structure: expected product name not found/);
  assert.match(prob("toyota-lokata-standard"), /^error-page: /);
  assert.ok(d.Offers.filter(o => o.SourceId === "toyota-lokata-plus").every(o => o.VerifiedAt === T1), "previous records retained, not re-verified");
});

test("TC-RAT-057 an implausible value read from an official page is quarantined; the product keeps its last verified record", () => {
  const prev = seeded(T1), d = runCollector(allSources({ toyotaPlus: toyotaDepositPage({ rates: ["3,10", "3,20", "3,30", "0,00"] }) }), prev, NOW).data;
  const o = d.Offers.find(x => x.Id === "toyota-bank-lokata-plus-deposit-12m");
  assert.equal(o.Rate, 3.4); assert.equal(o.VerifiedAt, T1, "not re-verified");
  assert.deepEqual(d.Quarantine.find(q => q.Id === o.Id).Reasons, ["Rate"]);
  assert.equal(d.Offers.find(x => x.Id === "toyota-bank-lokata-plus-deposit-6m").VerifiedAt, NOW, "the other terms of the page are still verified");
});

test("TC-RAT-058 categories are independent: deposits failing does not stop savings, and savings succeeding does not refresh deposits", () => {
  // Rev: MC-RATES-02 – every deposit source must fail for the deposit category to fail; the new official deposit sources are switched off too.
  const depositDown = Object.fromEntries(MC02.filter(id => SOURCES.find(s => s.id === id).category === "deposit").map(id => [id, down]));
  const prev = seeded(T1), d = runCollector(allSources({ toyotaPlus: down, toyotaStandard: down, deposits: down, ...depositDown }), prev, NOW).data;
  assert.equal(d.Categories.deposit.Status, "failed"); assert.equal(d.Categories.deposit.LastSuccessAt, T1); assert.equal(d.Categories.deposit.LastOfficialSuccessAt, T1);
  assert.equal(d.Categories.savings.Status, "ok"); assert.equal(d.Categories.savings.LastOfficialSuccessAt, NOW);
  assert.ok(of(d, o => o.Type === "deposit").every(o => o.VerifiedAt === T1 || o.VerifiedAt === null), "no deposit looks freshly verified");
  assert.ok(of(d, o => o.Type === "savings" && o.SourceClass === "official").every(o => o.VerifiedAt === NOW));
});

test("TC-RAT-059 complete collection failure: nothing new is invented, no timestamp moves, every category reports the failure", () => {
  const prev = seeded(T1), r = runCollector(allDown(), prev, NOW), d = r.data;
  assert.ok(r.valid, r.validation);
  assert.deepEqual(d.Offers.map(o => [o.Id, o.Rate, o.VerifiedAt]), prev.Offers.map(o => [o.Id, o.Rate, o.VerifiedAt]));
  assert.ok(Object.values(d.Categories).every(c => c.Status === "failed" && c.AttemptedAt === NOW));
  assert.ok(d.Changes.every(c => c.Change === "retained"));
});

test("TC-RAT-060 a candidate that fails validation or would be unexpectedly empty never replaces the published file", () => {
  // unexpected empty result: the previous (legacy) dataset had offers, this run produced none
  const empty = runCollector(allDown(), SEED, NOW);
  assert.equal(empty.code, 2); assert.equal(empty.unchanged, true); assert.equal(empty.tmpLeft, false); assert.match(empty.stderr, /unexpectedly empty/);
  // invalid candidate: a tampered record in the previous file would be carried over while its source is down
  const prev = seeded(T1); prev.Offers.find(o => o.SourceId === "vw-plus-konto").Rate = 0;
  const bad = runCollector(allSources({ vw: down }), prev, NOW);
  assert.equal(bad.code, 2); assert.equal(bad.unchanged, true); assert.match(bad.stderr, /invalid offers: volkswagen-bank-plus-konto-oszczednosciowe-savings \(Rate\)/);
});

// Rev: MC-RATES-01 Rev2 – Rev1 expected TWO "conflicting" records with the same id here; that is the R04 defect (the whole dataset
// was then refused by assemble()). A conflicting product is now quarantined: no record, evidence kept (TC-RAT-088).
test("TC-RAT-061 duplicates and conflicts: one record per product; a ranking's different rate is noted on the official record; disagreeing official records are quarantined (Rev: MC-RATES-01 Rev2)", () => {
  const rows = [["Toyota Bank", "Lokata Plus", "9,90", "2 000 - 100 000 zł · Konto osobiste"], ...DEPOSITS6];
  const d = run({ deposits: ranking(rows) }).data, tp = d.Offers.filter(o => o.Id === "toyota-bank-lokata-plus-deposit-12m");
  assert.equal(tp.length, 1); assert.equal(tp[0].Rate, 3.4, "the official page prevails over the ranking (never the higher rate)");
  assert.ok(tp[0].Notes.some(n => /rankomat-deposits-12m lists 9.9%/.test(n)));
  // two official sources describing the same product differently (publish step, synthetic records)
  const rec = (src, rate) => ({ Id: "testbank-lokata-deposit-12m", BankId: "testbank", Bank: "Testbank", Product: "Lokata", Type: "deposit", Currency: "PLN", Rate: rate, RateKind: "fixed",
    StandardRate: null, PromoRate: null, MinAmount: null, MaxAmount: 1000, MaxAmountUnlimited: false, TermMonths: 12, PromoMonths: null, ValidFrom: null, ValidTo: null, NewCustomers: null, NewFunds: null,
    AccountRequired: null, Conditions: ["x"], ConditionsStatus: "partial", OfficialUrl: "https://testbank.example/" + src, SourceUrl: "https://testbank.example/" + src, SourceId: src, SourceClass: "official", Notes: [] });
  const src = id => ({ id, category: "deposit", sourceClass: "official", url: "https://testbank.example/" + id });
  const b = buildOffers({}, [{ source: src("tb-a"), fetch: { ok: true }, offers: [rec("tb-a", 4)] }, { source: src("tb-b"), fetch: { ok: true }, offers: [rec("tb-b", 4.5)] }], NOW);
  assert.deepEqual(b.offers, [], "no record of a product whose official sources disagree");
  assert.deepEqual(b.quarantine.map(q => q.SourceId), ["tb-a", "tb-b"]); assert.ok(b.changes.some(c => c.Change === "conflicting"));
});

test("TC-RAT-088 R04 conflicting official sources: the product is quarantined with each source's values, unrelated products are published, no duplicate id, never the higher rate", () => {
  const rec = (src, over = {}) => ({ Id: "testbank-lokata-deposit-12m", BankId: "testbank", Bank: "Testbank", Product: "Lokata", Type: "deposit", Currency: "PLN", Rate: 4, RateKind: "fixed",
    StandardRate: null, PromoRate: null, MinAmount: null, MaxAmount: 1000, MaxAmountUnlimited: false, TermMonths: 12, PromoMonths: null, ValidFrom: null, ValidTo: null, NewCustomers: false, NewFunds: false,
    AccountRequired: false, Conditions: ["Lokata dla klientów indywidualnych."], ConditionsStatus: "verified", OfficialUrl: "https://testbank.example/" + src, SourceUrl: "https://testbank.example/" + src, SourceId: src, SourceClass: "official", Notes: [], ...over });
  const src = id => ({ id, category: "deposit", sourceClass: "official", url: "https://testbank.example/" + id });
  const other = rec("tb-c", { Id: "otherbank-lokata-deposit-12m", BankId: "otherbank", Bank: "Otherbank" });
  const build = (a, b, prev = {}) => buildOffers(prev, [{ source: src("tb-a"), fetch: { ok: true }, offers: [rec("tb-a", a)] }, { source: src("tb-b"), fetch: { ok: true }, offers: [rec("tb-b", b)] },
    { source: src("tb-c"), fetch: { ok: true }, offers: [other] }], NOW);
  // 1. the rate differs: quarantined, the other product goes through, the dataset can be assembled
  const r = build({ Rate: 4 }, { Rate: 4.5 });
  assert.deepEqual(r.offers.map(o => o.Id + ":" + o.Verification), ["otherbank-lokata-deposit-12m:verified"], "R04: duplicate conflicting records");
  assert.deepEqual(r.quarantine.map(q => [q.SourceId, q.Values.Rate, q.SourceUrl]), [["tb-a", 4, "https://testbank.example/tb-a"], ["tb-b", 4.5, "https://testbank.example/tb-b"]], "evidence of both sources");
  assert.match(r.changes.find(c => c.Id === "testbank-lokata-deposit-12m").Reason, /disagree on: Rate .*quarantined/);
  const d = assemble({}, MARKET, r, NOW); assert.equal(d.Offers.length, 1); assert.ok(!d.Offers.some(o => o.Rate === 4.5), "never the higher rate");
  // 2. the same rate but a material condition differs (amount limit, eligibility, validity, condition text)
  for (const [a, b, field] of [[{ MaxAmount: 1000 }, { MaxAmount: 50000 }, "MaxAmount"], [{ NewCustomers: false }, { NewCustomers: true }, "NewCustomers"], [{ ValidTo: null }, { ValidTo: "2026-12-31" }, "ValidTo"],
    [{}, { Conditions: ["Lokata tylko dla nowych środków."] }, "Conditions"]]) {
    const x = build(a, b); assert.deepEqual(x.offers.map(o => o.Id), ["otherbank-lokata-deposit-12m"], field); assert.deepEqual(Object.keys(x.quarantine[0].Values), [field]);
  }
  // 3. two official pages that agree (whitespace and case in the conditions aside) are one verified record
  const same = build({}, { Conditions: ["  lokata dla klientów   indywidualnych. "] });
  assert.deepEqual(same.offers.map(o => o.Id + ":" + o.Verification), ["otherbank-lokata-deposit-12m:verified", "testbank-lokata-deposit-12m:verified"]); assert.deepEqual(same.quarantine, []);
  // 4. a product verified in an earlier run that now conflicts is not kept as "verified"
  const prev = { SchemaVersion: 2, Offers: same.offers, Sources: [] };
  const again = build({ Rate: 4 }, { Rate: 4.5 }, prev);
  assert.ok(!again.offers.some(o => o.Id === "testbank-lokata-deposit-12m")); assert.ok(!again.changes.some(c => c.Id === "testbank-lokata-deposit-12m" && c.Change === "withdrawn"));
});

test("TC-RAT-062 Polish number formats: decimal comma or point, 'tys.' and 'mln' amounts, a rate never taken from a row number", () => {
  const rows = [["Nu Bank", "Lokata N", "3.8", "1 000 - 2 mln zł · Konto osobiste"], ["Xi Bank", "Lokata X", "4,05", "1 tys. - 50 tys. zł"], ...DEPOSITS6];
  const d = run({ deposits: ranking(rows) }).data;
  const nu = bank(d, "Nu Bank")[0], xi = bank(d, "Xi Bank")[0];
  assert.deepEqual([nu.Rate, nu.MinAmount, nu.MaxAmount], [3.8, 1000, 2000000]); assert.deepEqual([xi.Rate, xi.MinAmount, xi.MaxAmount], [4.05, 1000, 50000]);
});

test("TC-RAT-063 safe replacement: the same input and clock give byte-identical output, written atomically and valid", () => {
  const a = run({}), b = run({});
  assert.equal(a.raw, b.raw); assert.equal(a.tmpLeft, false); assert.ok(a.valid, a.validation);
  const again = runCollector(allSources(), a.data, NOW); assert.equal(again.raw.replace(/"Change": "[a-z-]+"/g, ""), again.raw.replace(/"Change": "[a-z-]+"/g, ""));
});

test("TC-RAT-064 an unreadable previous dataset does not stop the collector; a valid dataset is written from the sources", () => {
  const r = runCollector(allSources(), "{ broken json", NOW);
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation); assert.ok(r.data.Offers.length > 0);
});

// ---------------------------------------------------------------- MC-RATES-02: registry, partial refresh, bounded collection
// The MC-RATES-02 official sources are served from minimized excerpts of the official pages retrieved 2026-12-03 (helpers/collector.mjs);
// failures are simulated on the closed test network. A run's own clock is NOW; the seed dataset was written at T1.
const urlOf = id => SOURCES.find(s => s.id === id).url;
const bySource = (d, id) => d.Offers.filter(o => o.SourceId === id);

test("TC-RAT-100 a partial refresh (MC_RATES_ONLY) contacts only the selected sources; the others keep their records and their own verification times", () => {
  const prev = seeded(T1);
  const r = runCollector(allSources(), prev, NOW, { MC_RATES_ONLY: "inbank" }), d = r.data;
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation);
  assert.deepEqual(r.requests, [urlOf("inbank-lokata-bankowa")], "nothing else is contacted, not even the market data");
  assert.ok(bySource(d, "inbank-lokata-bankowa").length === 8 && bySource(d, "inbank-lokata-bankowa").every(o => o.VerifiedAt === NOW));
  for (const id of ["toyota-lokata-plus", "alior-konto-max", "pko-lokata-nowe-srodki"]) {
    assert.ok(bySource(d, id).length > 0 && bySource(d, id).every(o => o.VerifiedAt === T1), id + " keeps its own verification time");
    const s = d.Sources.find(x => x.Id === id); assert.deepEqual([s.Status, s.LastSuccessAt, s.Attempts], ["not-run", T1, 0], id);
  }
  assert.equal(d.MarketCheckedAt, prev.MarketCheckedAt); assert.equal(d.Usd, prev.Usd);
  assert.equal(d.Offers.length, prev.Offers.length, "no record is lost or duplicated by a partial run");
  // a category selection: every savings source and nothing else
  const s = runCollector(allSources(), prev, NOW, { MC_RATES_ONLY: "savings" });
  // (MC-RATES-02 Rev2: a savings source with reviewed promotion rules also fetches its rules document, once)
  assert.deepEqual(s.requests.sort(), SOURCES.filter(x => x.category === "savings").flatMap(x => [x.url, ...(x.review ? x.review.documents.map(d => d.url) : [])]).sort());
  assert.ok(s.data.Offers.filter(o => o.Type === "deposit").every(o => o.VerifiedAt === T1 || o.SourceClass === "secondary"));
});

test("TC-RAT-101 a source switched off in the registry is not contacted; its published records stay with their old verification time", () => {
  const prev = seeded(T1);
  const r = runCollector(allSources(), prev, NOW, {}, { "tools/rates/sources.mjs": 'SOURCES.find(s => s.id === "pocztowy-lokaty").enabled = false;' }), d = r.data;
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation);
  assert.ok(!r.requests.includes(urlOf("pocztowy-lokaty")));
  assert.ok(bySource(d, "pocztowy-lokaty").length === 5 && bySource(d, "pocztowy-lokaty").every(o => o.VerifiedAt === T1));
  assert.deepEqual([d.Sources.find(x => x.Id === "pocztowy-lokaty").Status, d.Sources.find(x => x.Id === "pocztowy-lokaty").Problem], ["not-run", "disabled in the source registry"]);
  assert.ok(bySource(d, "bnp-lokata-nowe-srodki").every(o => o.VerifiedAt === NOW), "the other sources are refreshed");
});

test("TC-RAT-102 run deadline reached: sources not yet started are not contacted, are reported as timed out, and keep their records", () => {
  const prev = seeded(T1);
  const r = runCollector(allSources(), prev, NOW, { MC_RATES_DEADLINE_MS: "-1" }), d = r.data;
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation);
  assert.ok(!r.requests.some(u => SOURCES.some(s => s.url === u)), "no bank or ranking page is requested after the deadline");
  for (const s of d.Sources) assert.deepEqual([s.Status, /run deadline/.test(s.Problem)], ["failed", true], s.Id);
  assert.ok(d.Offers.every(o => o.VerifiedAt === T1 || o.VerifiedAt === null), "nothing is marked as verified by a run that did not reach it");
  assert.equal(d.Offers.length, prev.Offers.length);
});

test("TC-RAT-103 failure isolation among official sources: denied, blocked, changed, silent and error pages each affect only their own source", () => {
  const prev = seeded(T1);
  const d = runCollector(allSources({
    "alior-konto-max": { status: 403, body: "Forbidden".repeat(40) },
    "pekao-konto-oszczednosciowe": { body: "<html><head><title>Just a moment</title></head><body>cf-chl- challenge-platform" + " ".repeat(300) + "</body></html>" },
    "millennium-konto-profit": { body: "<html><head><title>Konto Profit</title></head><body><p>Nowa odsłona strony</p>" + " ".repeat(300) + "</body></html>" },
    "inbank-lokata-bankowa": { hang: true },
    "bnp-lokata-nowe-srodki": { body: "<html><head><title>404 Nie znaleziono</title></head><body>" + " ".repeat(300) + "</body></html>" },
  }), prev, NOW).data;
  const expect = { "alior-konto-max": /^access-denied: HTTP 403/, "pekao-konto-oszczednosciowe": /^access-denied: block or challenge page/, "millennium-konto-profit": /^structure: /,
    "inbank-lokata-bankowa": /^timeout: /, "bnp-lokata-nowe-srodki": /^error-page: / };
  for (const [id, re] of Object.entries(expect)) {
    const s = d.Sources.find(x => x.Id === id); assert.equal(s.Status, "failed", id); assert.match(s.Problem, re, id + ": " + s.Problem);
    assert.ok(bySource(d, id).length > 0 && bySource(d, id).every(o => o.VerifiedAt === T1), id + " retained with its old verification time");
  }
  assert.equal(d.Sources.find(x => x.Id === "alior-konto-max").Attempts, 1, "access denied is never retried");
  for (const id of MC02.filter(id => !expect[id])) assert.ok(bySource(d, id).length > 0 && bySource(d, id).every(o => o.VerifiedAt === NOW), id + " refreshed");
});

test("TC-RAT-104 withdrawal is not failure: a product missing from a page that was read correctly is withdrawn; the same product behind a failed page is retained", () => {
  const prev = seeded(T1), promo = "bank-pocztowy-promocyjna-lokata-na-dzien-dobry-ii-deposit-5m";
  const without = OFFICIAL["pocztowy-lokaty"].body.split("\n").filter(l => !/Promocyjna Lokata|5 miesięcy/.test(l)).join("\n");
  const w = runCollector(allSources({ "pocztowy-lokaty": { body: without } }), prev, NOW).data;
  assert.ok(!w.Offers.some(o => o.Id === promo), "withdrawn"); assert.equal(w.Changes.find(c => c.Id === promo).Change, "withdrawn");
  assert.equal(bySource(w, "pocztowy-lokaty").length, 4); assert.equal(w.Sources.find(x => x.Id === "pocztowy-lokaty").Status, "ok");
  const f = runCollector(allSources({ "pocztowy-lokaty": { status: 502, body: "x".repeat(300) } }), prev, NOW).data, o = f.Offers.find(x => x.Id === promo);
  assert.equal(o.VerifiedAt, T1); assert.equal(f.Changes.find(c => c.Id === promo).Change, "retained");
});

// ---------------------------------------------------------------- MC-RATES-02 Rev2: reviewed promotion rules in a collector run
test("TC-RAT-112 a run completes savings conditions from the reviewed promotion rules only when each document's SHA-256 matches; otherwise the record stays partial and the run says why", () => {
  const ids = ["alior-konto-max", "pekao-konto-oszczednosciowe", "pko-konto-oszczednosciowe-plus", "millennium-konto-profit", "vw-plus-konto", "ing-oko-bonus"];
  // the test documents are synthetic; the copy of reviews.mjs used by this run is told their hashes (the repository file is unchanged)
  const accept = ids.map(id => `REVIEWS[${JSON.stringify(id)}].documents[0].sha256 = ${JSON.stringify(sha256Of(syntheticPdf("doc:" + id).body))};`).join("\n");
  const r = runCollector(allSources(), SEED, NOW, {}, { "tools/rates/reviews.mjs": accept }), d = r.data, one = id => d.Offers.find(o => o.SourceId === id);
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation);
  for (const id of Object.keys(DOCS)) assert.equal(r.requests.filter(u => u === URLS[id]).length, 1, id + ": one request per document");
  // the four whose excerpts state the reviewed values: conditions completed from the rules
  for (const id of ["alior-konto-max", "pekao-konto-oszczednosciowe", "pko-konto-oszczednosciowe-plus", "millennium-konto-profit"]) {
    const o = one(id); assert.equal(o.ConditionsStatus, "verified", id); assert.equal(o.NewCustomers !== null, true, id);
    assert.ok(o.Notes.some(n => /SHA-256 confirmed in this run/.test(n)), id); assert.equal(d.Sources.find(s => s.Id === id).Problem, null, id);
  }
  assert.deepEqual(["alior-konto-max", "pekao-konto-oszczednosciowe"].map(id => one(id).Missing), [[], []]);
  assert.deepEqual(one("pko-konto-oszczednosciowe-plus").Missing, ["account requirement"], "what the rules do not settle stays open");
  assert.deepEqual(one("millennium-konto-profit").Missing, ["standard rate after the promotion"]);
  // VW and ING are served SYNTHETIC pages with invented rates: the reviewed rules are not applied to values they were not made for
  for (const id of ["vw-plus-konto", "ing-oko-bonus"]) {
    assert.match(d.Sources.find(s => s.Id === id).Problem, /promotion rules not applied: .*differs from the reviewed rules on: Rate/, id);
    assert.ok(one(id).Notes.some(n => /were not applied in this run/.test(n)), id);
  }
  // default test documents (hash differs from the reviewed one): nothing completed, every savings source reports it, run still succeeds
  const s = runCollector(allSources(), SEED, NOW);
  assert.equal(s.code, 0, s.stderr); assert.ok(s.valid, s.validation);
  for (const id of ["alior-konto-max", "pekao-konto-oszczednosciowe", "pko-konto-oszczednosciowe-plus", "millennium-konto-profit"]) {
    const src = s.data.Sources.find(x => x.Id === id), o = s.data.Offers.find(x => x.SourceId === id);
    assert.equal(src.Status, "ok", id); assert.match(src.Problem, /document changed since the review of 2026-12-03/, id);
    assert.equal(o.ConditionsStatus, "partial", id); assert.equal(o.VerifiedAt, NOW, "the page itself was read and verified");
  }
  // a document that is not a PDF (an HTML error page with HTTP 200) or is unreachable: not applied, reported, page records kept
  const t = runCollector(allSources({ "doc:alior-konto-max": { body: "<html><title>Strona</title>" + " ".repeat(2000) + "</html>" }, "doc:pekao-konto-oszczednosciowe": down }), SEED, NOW, {}, { "tools/rates/reviews.mjs": accept });
  assert.equal(t.code, 0, t.stderr);
  assert.match(t.data.Sources.find(x => x.Id === "alior-konto-max").Problem, /not a PDF document/);
  assert.match(t.data.Sources.find(x => x.Id === "pekao-konto-oszczednosciowe").Problem, /network/);
  assert.equal(t.data.Offers.find(x => x.SourceId === "alior-konto-max").ConditionsStatus, "partial");
  assert.equal(t.data.Offers.find(x => x.SourceId === "pko-konto-oszczednosciowe-plus").ConditionsStatus, "verified", "one document's failure does not affect another source");
});
