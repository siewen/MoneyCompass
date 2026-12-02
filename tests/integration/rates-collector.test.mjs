// tools/update-rates.mjs behaviour, run in isolation (see tests/helpers/collector.mjs): an unmodified copy, a closed test network,
// invented synthetic source pages. No live bank/ranking website is contacted; no production file is written.
import { test } from "node:test";
import assert from "node:assert/strict";
import { runCollector, allSources, ranking, SEED, nbp, URLS, sha256, SAVINGS6, DEPOSITS6, bondsPage, refXml, loansPage, LOANS4 } from "../helpers/collector.mjs";
import { fileURLToPath } from "node:url";

const run = (over, seed = SEED) => runCollector(allSources(over), seed);
const rateOf = l => l.map(o => o.Rate);

test("TC-RAT-001 happy path: every source parsed, values exact, lists sorted by rate, timestamps advance", () => {
  const r = run({}), d = r.data;
  assert.equal(r.code, 0, r.stderr);
  assert.equal(d.Usd, 4.05); assert.equal(d.Eur, 4.3); assert.equal(d.ExchangeDate, "2026-12-01"); assert.equal(d.ReferenceRate, 3.75); assert.equal(d.ReferenceSince, "2026-01-01");
  assert.deepEqual(d.Bonds.map(b => [b.Code, b.Rate]), [["OTS", 5], ["ROR", 5.6], ["DOR", 5.7], ["TOS", 5.9], ["COI", 6.1]]);
  assert.deepEqual(rateOf(d.SavingsOffers), [5, 4.8, 4.5, 4.1, 3.9, 3.6]); assert.deepEqual(rateOf(d.DepositOffers), [5.1, 4.9, 4.6, 4.2, 4, 3.7]);
  assert.deepEqual(d.SavingsOffers.map(o => [o.MaxAmount, o.Days]), [[100000, 90], [50000, 90], [200000, 90], [80000, 90], [30000, 90], [60000, 90]]);
  assert.deepEqual(d.DepositOffers.map(o => [o.MaxAmount, o.Days]), [[100000, 365], [50000, 365], [200000, 365], [80000, 365], [30000, 365], [60000, 365]]);
  assert.equal(d.OffersChecked, d.Updated); assert.ok(Date.parse(d.Updated) > Date.parse(SEED.Updated));
});

test("TC-RAT-002 only the documented source URLs are requested (closed test network; nothing else is contacted)", () => {
  const r = run({});
  assert.deepEqual([...r.requests].sort(), Object.values(URLS).sort());
});

test("TC-RAT-003 RATES-003 all distinct valid offers parsed from a ranking page are published (not cut to six)", () => {
  const eight = [...SAVINGS6, ["Eta Bank", "Konto H", "3,40", "do 20 tys. zł · 3 miesiące"], ["Theta Bank", "Konto T", "3,30", "do 20 tys. zł · 3 miesiące"]];
  const d = run({ savings: ranking(eight) }).data;
  assert.equal(d.SavingsOffers.length, 8, "RATES-003: 8 valid offers parsed, " + d.SavingsOffers.length + " published");
});

test("TC-RAT-004 RATES-004 the dataset generation timestamp does not advance when every source fails", () => {
  const down = { throw: "ECONNRESET" }, r = runCollector({ usd: down, eur: down, ref: down, bonds: down, savings: down, deposits: down, mortgages: down, cashLoans: down }, SEED);
  assert.equal(r.data.Updated, SEED.Updated, "RATES-004: Updated advanced to " + r.data.Updated + " although nothing was refreshed");
});

test("TC-RAT-005 RATES-005 savings offers still refresh when only the deposit ranking fails to parse", () => {
  const d = run({ deposits: { body: "<html>layout changed</html>" } }).data;
  assert.deepEqual(rateOf(d.SavingsOffers), [5, 4.8, 4.5, 4.1, 3.9, 3.6], "RATES-005: savings were not refreshed because deposits failed");
});

test("TC-RAT-006 RATES-006 a row that states no duration does not receive an invented duration", () => {
  const rows = [...SAVINGS6]; rows[0] = ["Alfa Bank", "Konto A", "5,00", "do 100 tys. zł"];
  const d = run({ savings: ranking(rows) }).data, o = d.SavingsOffers.find(x => x.Bank === "Alfa Bank");
  assert.ok(!(o.Days > 0), "RATES-006: Days " + o.Days + " was assumed for a row without a stated duration");
});

test("TC-RAT-007 RATES-008 the per-deposit limit is not replaced by the per-customer total of the same row", () => {
  const rows = [...DEPOSITS6]; rows[3] = ["Delta Bank", "Lokata D", "4,20", "1 000 - 50 000 zł (limit lokat do 1 000 000 zł) · Brak dodatkowych warunków"];
  const o = run({ deposits: ranking(rows) }).data.DepositOffers.find(x => x.Bank === "Delta Bank");
  assert.equal(o.MaxAmount, 50000, "RATES-008: MaxAmount " + o.MaxAmount);
});

test("TC-RAT-008 RATES-009 offer conditions are not truncated", () => {
  const long = "do 100 tys. zł · 3 miesiące · " + "Warunek dodatkowy numer jeden i dwa. ".repeat(8);
  const rows = [...SAVINGS6]; rows[0] = ["Alfa Bank", "Konto A", "5,00", long];
  const o = run({ savings: ranking(rows) }).data.SavingsOffers.find(x => x.Bank === "Alfa Bank");
  assert.ok(!o.Details.endsWith("…"), "RATES-009: Details length " + o.Details.length + " ends with an ellipsis");
});

test("TC-RAT-009 RATES-002 an offer whose stated validity ended in the past is not published", () => {
  const rows = [...SAVINGS6]; rows[1] = ["Beta Bank", "Konto B", "4,80", "do 50 tys. zł · 3 miesiące · oferta ważna do 15.01.2020 r."];
  const d = run({ savings: ranking(rows) }).data;
  assert.ok(!d.SavingsOffers.some(o => o.Bank === "Beta Bank"), "RATES-002: the offer valid until 15.01.2020 is still published");
});

test("TC-RAT-010 RATES-021 the collector requests deposit rankings for more than the 12-month term", () => {
  const dep = run({}).requests.filter(u => /lokat/.test(u));
  assert.ok(dep.length > 1 || dep.some(u => !/12-miesiecy/.test(u)), "RATES-021: only " + dep.join(", "));
});

test("TC-RAT-011 duplicate bank+product rows are published once; the same bank with another product is kept", () => {
  const rows = [SAVINGS6[0], SAVINGS6[0], ["Alfa Bank", "Konto A2", "4,70", "do 10 tys. zł · 3 miesiące"], ...SAVINGS6.slice(1)];
  const d = run({ savings: ranking(rows) }).data;
  assert.equal(d.SavingsOffers.filter(o => o.Bank === "Alfa Bank" && o.Name === "Konto A").length, 1);
  assert.ok(d.SavingsOffers.some(o => o.Name === "Konto A2"));
});

test("TC-RAT-012 an HTTP error, malformed JSON or malformed XML for one source keeps that source's previous values only", () => {
  const d = run({ usd: { body: "{not json" }, eur: { status: 500, body: "x" }, ref: { body: "<html/>" }, bonds: { status: 503, body: "" } }).data;
  assert.equal(d.Usd, SEED.Usd); assert.equal(d.Eur, SEED.Eur); assert.equal(d.ReferenceRate, SEED.ReferenceRate); assert.deepEqual(d.Bonds, SEED.Bonds);
  assert.deepEqual(rateOf(d.SavingsOffers), [5, 4.8, 4.5, 4.1, 3.9, 3.6]);                       // sources that did answer still update
});

test("TC-RAT-013 savings or deposits with fewer than three parsable rows keep the previous offers and the previous OffersChecked", () => {
  const d = run({ savings: ranking(SAVINGS6.slice(0, 2)) }).data;
  assert.deepEqual(d.SavingsOffers, SEED.SavingsOffers); assert.deepEqual(d.DepositOffers, SEED.DepositOffers); assert.equal(d.OffersChecked, SEED.OffersChecked);
});

test("TC-RAT-014 fewer than four bonds keeps the previous bonds; out-of-range rates (0, 30+) are rejected", () => {
  const d = run({ bonds: bondsPage([["5,00", "OTS"], ["0,00", "ROR"], ["45,0", "DOR"], ["5,90", "TOS"]]) }).data;
  assert.deepEqual(d.Bonds, SEED.Bonds);
});

test("TC-RAT-015 rows with a rate outside 0.5-15 % or without a bank name are ignored", () => {
  const rows = [["Omega Bank", "Konto O", "0,30", "do 10 tys. zł"], ["Psi Bank", "Konto P", "16,00", "do 10 tys. zł"], ...SAVINGS6];
  const d = run({ savings: ranking(rows) }).data;
  assert.ok(!d.SavingsOffers.some(o => ["Omega Bank", "Psi Bank"].includes(o.Bank)));
});

test("TC-RAT-016 loan offers: three or more parsable offers per type are published, sorted by RRSO, with nominal rate not above RRSO", () => {
  const L = run({}).data.LoanOffers;
  assert.ok(L && L.mortgage && L.cash, "LoanOffers missing");
  assert.deepEqual(L.mortgage.map(o => o.Rrso), [8.1, 9.2, 9.9, 10]);
  for (const o of [...L.mortgage, ...L.cash]) assert.ok(o.Rate <= o.Rrso, o.Bank);
  assert.equal(L.mortgage[0].Bank, "PKO Bank Polski"); assert.equal(L.mortgage[0].Fixed, true); assert.equal(L.mortgage[1].Fixed, false);
});

test("TC-RAT-017 loan offers outside the plausible RRSO window are rejected", () => {
  const L = run({ mortgages: loansPage([["PKO Bank Polski", "2,00", "1,50", "stałe"], ["mBank", "30,00", "29,00", "stałe"], ["Bank Pekao", "9,00", "8,00", "stałe"]]) }).data.LoanOffers;
  assert.ok(!L.mortgage || L.mortgage.length < 3);                  // only one valid row -> mortgage list not published
});

test("TC-RAT-018 the collector run does not touch the repository dataset (isolation guard)", () => {
  const f = fileURLToPath(new URL("../../docs/app/rates.json", import.meta.url)), before = sha256(f);
  run({}); assert.equal(sha256(f), before);
});
