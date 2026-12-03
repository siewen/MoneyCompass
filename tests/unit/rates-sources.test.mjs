// MC-RATES-02: the official source adapters (tools/rates/sources.mjs), the institution registry (tools/rates/registry.mjs), bounded
// collection (tools/rates/fetch.mjs `pool`) and the eligibility rule of brief §18 (docs/app/js/offers.js).
// Adapter inputs are MINIMIZED EXCERPTS of the official pages retrieved on 2026-12-03 (tests/fixtures/rates/sources/*.html; each
// file names its page and retrieval time). The expected values below are the values those pages stated on that day, checked by hand
// against the full pages; they are a frozen snapshot, not current offers. Mutated inputs and every record built by hand here are
// SYNTHETIC (invented bank "Testbank"). No live website is contacted.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { SOURCES, SourceError, ADAPTERS, bankOf } from "../../tools/rates/sources.mjs";
import { INSTITUTIONS, institution, institutionOf } from "../../tools/rates/registry.mjs";
import { pool } from "../../tools/rates/fetch.mjs";
import { validateOffer, materialGaps, eligibility, rateDays } from "../../docs/app/js/offers.js";

const page = id => readFileSync(new URL("../fixtures/rates/sources/" + id + ".html", import.meta.url), "utf8");
const src = id => SOURCES.find(s => s.id === id);
const parse = (id, html = page(id)) => src(id).parse(html, src(id));
const pick = (list, keys) => list.map(o => Object.fromEntries(keys.map(k => [k, o[k]])));
const structureError = (fn, what) => assert.throws(fn, e => e instanceof SourceError && e.kind === "structure", what);
const NEW = ["inbank-lokata-bankowa", "scb-lokata-nowe-srodki", "bnp-lokata-nowe-srodki", "pko-lokata-nowe-srodki", "pocztowy-lokaty",
  "alior-konto-max", "velo-konto-oszczednosciowe", "pko-konto-oszczednosciowe-plus", "pekao-konto-oszczednosciowe", "millennium-konto-profit"];

test("TC-RAT-090 deposit adapters read the official terms, fixed rates, amounts and conditions exactly as the pages stated them (2026-12-03)", () => {
  const T = ["TermMonths", "Rate", "RateKind", "MinAmount", "MaxAmount"];
  assert.deepEqual(pick(parse("inbank-lokata-bankowa"), T), [[1, 2.6], [3, 3.8], [6, 4.05], [12, 4.15], [24, 4.2], [36, 4.2], [48, 4.25], [60, 4.25]]
    .map(([m, r]) => ({ TermMonths: m, Rate: r, RateKind: "fixed", MinAmount: 1000, MaxAmount: 100000 })), "Inbank: per-deposit maximum 100 000 zł, not the 1 000 000 zł per-customer total");
  const ib = parse("inbank-lokata-bankowa")[0];
  assert.deepEqual([ib.AccountRequired, ib.ConditionsStatus, ib.NewCustomers, ib.NewFunds], [false, "none-confirmed", null, null], "'bez zakładania konta, bez dodatkowych warunków'");
  assert.ok(ib.Notes.includes("maximum per customer for all deposits: 1 000 000 zł"));

  const scb = parse("scb-lokata-nowe-srodki");
  assert.deepEqual(pick(scb, ["TermMonths", "Rate"]), [{ TermMonths: 3, Rate: 3.3 }, { TermMonths: 4, Rate: 3.5 }, { TermMonths: 6, Rate: 3.7 }, { TermMonths: 12, Rate: 4 }]);
  assert.deepEqual([scb[0].MinAmount, scb[0].MaxAmount, scb[0].NewFunds, scb[0].AccountRequired, scb[0].Bank], [1000, 400000, true, null, "Santander Consumer Bank"]);
  assert.match(scb[0].Conditions.join(" "), /wszystkich zgód marketingowych.*09\.11\.2026/);

  const bnp = parse("bnp-lokata-nowe-srodki");
  assert.deepEqual(pick(bnp, ["TermMonths", "Rate"]), [{ TermMonths: 3, Rate: 3 }, { TermMonths: 6, Rate: 2.5 }, { TermMonths: 12, Rate: 2 }]);
  assert.deepEqual([bnp[0].MinAmount, bnp[0].MaxAmount, bnp[0].NewFunds, bnp[0].AccountRequired], [1000, 250000, true, true]);
  assert.match(bnp[0].Notes[0], /first term only.*0,75%/, "the renewal rate is a note, never the offer's rate");

  const pko = parse("pko-lokata-nowe-srodki");
  assert.deepEqual(pick(pko, ["TermMonths", "Rate", "MinAmount", "MaxAmount", "ValidFrom", "ValidTo", "NewFunds", "AccountRequired"]),
    [3.3, 3.4].map((r, i) => ({ TermMonths: [3, 6][i], Rate: r, MinAmount: 1000, MaxAmount: 250000, ValidFrom: "2026-11-15", ValidTo: "2026-12-14", NewFunds: true, AccountRequired: true })));

  const pp = parse("pocztowy-lokaty");
  assert.deepEqual(pick(pp, ["Product", "TermMonths", "Rate", "MinAmount", "MaxAmount"]), [
    { Product: "Promocyjna Lokata na dzień dobry II", TermMonths: 5, Rate: 5, MinAmount: 500, MaxAmount: 50000 },
    { Product: "Lokata terminowa (Pocztowy24 / aplikacja)", TermMonths: 12, Rate: 2.5, MinAmount: 500, MaxAmount: null },
    { Product: "Lokata terminowa (placówka)", TermMonths: 12, Rate: 2.25, MinAmount: 500, MaxAmount: null },
    { Product: "Lokata terminowa (Pocztowy24 / aplikacja)", TermMonths: 3, Rate: 2.25, MinAmount: 500, MaxAmount: null },
    { Product: "Lokata terminowa (placówka)", TermMonths: 3, Rate: 2, MinAmount: 500, MaxAmount: null }], "online and branch rates are two products; an unstated maximum stays null");
  assert.deepEqual([pp[0].ValidFrom, pp[0].ValidTo, pp[0].AccountRequired], ["2026-11-14", "2026-12-13", true]);
  for (const o of [...scb, ...bnp, ...pko, ...pp, ...parse("inbank-lokata-bankowa")]) {
    assert.deepEqual(validateOffer({ ...o, RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified", Missing: [] }), [], o.Id);
    assert.equal(o.OfficialUrl, src(o.SourceId).url); assert.equal(o.SourceClass, "official"); assert.equal(o.Type, "deposit");
  }
});

test("TC-RAT-091 savings adapters keep the headline rate, the rate without conditions, the promotion length (days or months) and leave unstated values null", () => {
  const K = ["Rate", "PromoRate", "StandardRate", "RateKind", "PromoMonths", "PromoDays", "MaxAmount", "ValidFrom", "ValidTo", "NewCustomers", "NewFunds", "AccountRequired"];
  const one = id => { const l = parse(id); assert.equal(l.length, 1, id); return pick(l, K)[0]; };
  assert.deepEqual(one("alior-konto-max"), { Rate: 4.8, PromoRate: 4.8, StandardRate: 0.38, RateKind: "conditional", PromoMonths: 3, PromoDays: undefined, MaxAmount: 300000,
    ValidFrom: "2026-11-25", ValidTo: "2027-01-11", NewCustomers: null, NewFunds: true, AccountRequired: true });
  assert.deepEqual(one("pko-konto-oszczednosciowe-plus"), { Rate: 4, PromoRate: 4, StandardRate: 0.1, RateKind: "promotional", PromoMonths: null, PromoDays: 90, MaxAmount: 250000,
    ValidFrom: "2026-09-25", ValidTo: "2027-01-07", NewCustomers: null, NewFunds: true, AccountRequired: null });
  assert.deepEqual(one("pekao-konto-oszczednosciowe"), { Rate: 6, PromoRate: 6, StandardRate: 0.5, RateKind: "conditional", PromoMonths: 3, PromoDays: undefined, MaxAmount: 200000,
    ValidFrom: null, ValidTo: "2026-12-17", NewCustomers: null, NewFunds: true, AccountRequired: null });
  assert.deepEqual(one("millennium-konto-profit"), { Rate: 6, PromoRate: 6, StandardRate: null, RateKind: "conditional", PromoMonths: null, PromoDays: 90, MaxAmount: 200000,
    ValidFrom: "2026-11-25", ValidTo: "2026-12-17", NewCustomers: null, NewFunds: true, AccountRequired: true }, "the page states no standard rate as a number: null, never 0");
  const velo = parse("velo-konto-oszczednosciowe");
  assert.deepEqual(pick(velo, K), [
    { Rate: 6, PromoRate: 6, StandardRate: null, RateKind: "conditional", PromoMonths: null, PromoDays: 92, MaxAmount: 100000, ValidFrom: null, ValidTo: "2026-12-09", NewCustomers: true, NewFunds: true, AccountRequired: true },
    { Rate: 4.5, PromoRate: 4.5, StandardRate: null, RateKind: "conditional", PromoMonths: null, PromoDays: 92, MaxAmount: 400000, ValidFrom: null, ValidTo: "2026-12-09", NewCustomers: false, NewFunds: true, AccountRequired: true }],
    "new and other customers are two records; 92 days are not rounded to 3 months");
  assert.match(parse("alior-konto-max")[0].Notes[0], /without them 2% applies/);
  assert.match(parse("millennium-konto-profit")[0].Conditions[0], /^6% dla konta otwartego 21\.11\.2026 lub później.*4,5%.*1,5% bez dodatkowych warunków\.$/);
  for (const id of NEW.slice(5)) for (const o of parse(id)) {
    assert.deepEqual(validateOffer({ ...o, RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified", Missing: [] }), [], o.Id);
    assert.ok(o.Conditions.length >= 1 && o.Conditions.every(c => c.length > 20 && c.length < 300), "conditions are composed from the page, not page fragments: " + o.Id);
  }
});

test("TC-RAT-092 a changed page structure is reported as a structure error by every new adapter, never parsed into offers", () => {
  const empty = "<html><head><title>Oferta</title></head><body><p>Strona w przebudowie.</p></body></html>";
  for (const id of NEW) structureError(() => parse(id, empty), id + " on an empty page");
  // a rate cell that is no longer a percentage breaks the whole table, it is not skipped
  structureError(() => parse("inbank-lokata-bankowa", page("inbank-lokata-bankowa").replace("4.15 %", "zapytaj doradcę")), "Inbank unreadable rate cell");
  structureError(() => parse("scb-lokata-nowe-srodki", page("scb-lokata-nowe-srodki").replace(/Maksymalna kwota lokaty/g, "Kwota")), "SCB maximum amount removed");
  structureError(() => parse("pocztowy-lokaty", page("pocztowy-lokaty").replace(/>stałe</g, ">zmienne<")), "Pocztowy rate type no longer fixed");
  structureError(() => parse("velo-konto-oszczednosciowe", page("velo-konto-oszczednosciowe").replace(/b\) dla pozostałych klientów/g, "b) inni")), "VeloBank: one customer group missing");
  structureError(() => parse("millennium-konto-profit", page("millennium-konto-profit").replace(/Promocja obowiązuje od/g, "Promocja")), "Millennium: promotion period missing");
});

test("TC-RAT-093 an implausible value read from an official page is kept as read and flagged by validation (quarantined by the collector), never corrected", () => {
  const o = parse("inbank-lokata-bankowa", page("inbank-lokata-bankowa").replace("4.15 %", "41.50 %")).find(x => x.TermMonths === 12);
  assert.equal(o.Rate, 41.5);
  assert.ok(validateOffer({ ...o, RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified", Missing: [] }).some(p => /^Rate/.test(p)));
});

test("TC-RAT-094 the source registry: unique ids, every official source belongs to an integrated institution on its own website, ranking sources are never official", () => {
  assert.equal(new Set(SOURCES.map(s => s.id)).size, SOURCES.length);
  for (const s of SOURCES) {
    assert.ok(/^https:\/\//.test(s.url) && typeof s.parse === "function" && ADAPTERS[s.adapter], s.id);
    assert.ok(["savings", "deposit", "loan"].includes(s.category) && s.format === "html" && s.enabled === true, s.id);
    if (s.sourceClass === "official") {
      const i = institution(s.institution);
      assert.equal(i.status, "integrated", s.id); assert.equal(s.bankId, i.id); assert.equal(s.bank, i.name);
      const site = new URL(i.website).host.replace(/^www\./, ""); assert.ok(new URL(s.url).host.replace(/^www\./, "") === site, s.id + " is not on " + site);
    } else { assert.equal(s.sourceClass, "secondary"); assert.equal(s.institution, null); assert.match(s.limitations, /O-05/); }
  }
  const integrated = INSTITUTIONS.filter(i => i.status === "integrated").map(i => i.id).sort();
  assert.deepEqual([...new Set(SOURCES.filter(s => s.sourceClass === "official").map(s => s.institution))].sort(), integrated, "every integrated institution has an official source and vice versa");
  assert.equal(integrated.length, 12);
  for (const i of INSTITUTIONS) { assert.ok(["integrated", "inaccessible", "not-static", "no-retail", "not-attempted"].includes(i.status), i.id); if (i.status !== "integrated") assert.ok(i.note || i.status === "not-attempted", i.id + " needs a reason"); }
  assert.throws(() => institution("no-such-bank"));
});

test("TC-RAT-095 institution names from ranking sites resolve through the registry aliases (Santander Bank Polska is now Erste; Santander Consumer is separate)", () => {
  const id = n => institutionOf(n)?.id ?? null;
  assert.equal(id("Santander Bank Polska"), "erste-bank-polska");
  assert.equal(id("Santander Consumer Bank"), "santander-consumer-bank");
  assert.equal(id("Erste Bank Polska"), "erste-bank-polska");
  assert.equal(id("BOŚ Bank"), "bos-bank"); assert.equal(id("VeloBank"), "velobank"); assert.equal(id("ING Bank Śląski"), "ing-bank-slaski");
  assert.equal(id("Testbank Spółdzielczy"), null);
  assert.deepEqual(bankOf("Testbank Spółdzielczy"), { id: "testbank-spoldzielczy", name: "Testbank Spółdzielczy" }, "an unknown name keeps its own identity, it is not merged into a known bank");
});

test("TC-RAT-096 bounded collection: at most N sources at once, one request at a time per host with a pause, results in source order", async () => {
  const items = ["a.example/1", "a.example/2", "a.example/3", "b.example/1", "c.example/1", "d.example/1", "e.example/1"];
  let active = 0, most = 0; const perHost = new Map(), log = [];
  const res = await pool(items, i => i.split("/")[0], async i => {
    const h = i.split("/")[0]; active++; most = Math.max(most, active);
    assert.ok(!perHost.get(h), "two requests at once to " + h); perHost.set(h, true); log.push([h, Date.now(), "start"]);
    await new Promise(r => setTimeout(r, 15)); perHost.set(h, false); log.push([h, Date.now(), "end"]); active--; return "ok:" + i;
  }, i => "late:" + i, { concurrency: 3, hostGapMs: 40, runDeadlineMs: 60_000 });
  assert.deepEqual(res, items.map(i => "ok:" + i)); assert.ok(most <= 3 && most >= 2, "concurrency " + most);
  const a = log.filter(x => x[0] === "a.example");
  for (let k = 2; k < a.length; k += 2) assert.ok(a[k][1] - a[k - 1][1] >= 35, "pause between requests to one host: " + (a[k][1] - a[k - 1][1]) + " ms");
});

test("TC-RAT-097 run deadline: a source whose turn comes after the deadline is not contacted and is reported late; earlier results are kept", async () => {
  const called = [];
  // item 1 is immediate, item 2 starts well before the deadline and runs past it; items 3 and 4 come after it (wide margins: no timing flake)
  const res = await pool([1, 2, 3, 4], i => "h" + i, async i => { called.push(i); await new Promise(r => setTimeout(r, i === 2 ? 300 : 0)); return "ok" + i; }, i => "late" + i,
    { concurrency: 1, hostGapMs: 0, runDeadlineMs: 150 });
  assert.deepEqual(res.slice(0, 2), ["ok1", "ok2"]); assert.deepEqual(res.slice(2), ["late3", "late4"]); assert.deepEqual(called, [1, 2]);
});

/** A synthetic, officially verified fixed-rate deposit (invented bank "Testbank"). */
const dep = (over = {}) => ({ Id: "testbank-lokata-deposit-12m", BankId: "testbank", Bank: "Testbank", Product: "Lokata", Type: "deposit", Currency: "PLN",
  Rate: 4, RateKind: "fixed", StandardRate: null, PromoRate: null, MinAmount: 1000, MaxAmount: 100000, MaxAmountUnlimited: false, TermMonths: 12, PromoMonths: null,
  ValidFrom: null, ValidTo: null, NewCustomers: null, NewFunds: null, AccountRequired: null, Conditions: ["test"], ConditionsStatus: "partial",
  OfficialUrl: "https://testbank.example/lokata", SourceUrl: "https://testbank.example/lokata", SourceId: "testbank-lokata", SourceClass: "official",
  RetrievedAt: "2026-12-03T09:00:00.000Z", VerifiedAt: "2026-12-03T09:00:00.000Z", Verification: "verified", Missing: [], Notes: [], ...over });
const NOW = Date.parse("2026-12-03T10:00:00.000Z"), GAP = "eligibility (who may open it)";

test("TC-RAT-098 §18: an offer whose source states nothing about who may open it is not treated as available to everyone and is not compared", () => {
  assert.ok(materialGaps(dep()).includes(GAP)); assert.equal(eligibility(dep(), NOW).ok, false);
  assert.ok(eligibility(dep(), NOW).reasons.includes("missing " + GAP));
  for (const known of [{ NewCustomers: false }, { AccountRequired: false }, { ConditionsStatus: "none-confirmed", Conditions: [] }, { ConditionsStatus: "verified" }]) {
    assert.ok(!materialGaps(dep(known)).includes(GAP), JSON.stringify(known)); assert.equal(eligibility(dep(known), NOW).ok, true, JSON.stringify(known));
  }
  assert.ok(!materialGaps(dep({ Type: "loan-cash", Rrso: 9, Rate: 8 })).includes(GAP), "the rule is about deposit and savings eligibility; loans have their own rules");
  // the open eligibility facts of a comparable offer are still shown as caveats, not hidden
  assert.equal(eligibility(dep({ AccountRequired: false }), NOW).ok, true);
  assert.ok(eligibility(dep({ AccountRequired: false }), NOW).caveats.includes("new-funds requirement"));
  // MC-RATES-02 Rev2 (§2): "new funds only" is a promotional-eligibility fact, not an answer to §18; such an offer needs the full
  // promotion facts (TC-RAT-110), so it no longer counts as "one established fact"
  assert.ok(!materialGaps(dep({ NewFunds: true })).includes(GAP)); assert.equal(eligibility(dep({ NewFunds: true }), NOW).ok, false);
});

test("TC-RAT-099 a promotion stated in days: PromoDays is validated, cannot be combined with PromoMonths, and sets the promotional period of a savings offer", () => {
  const sav = (over = {}) => dep({ Type: "savings", Id: "testbank-konto-savings", Product: "Konto", TermMonths: null, RateKind: "promotional", PromoRate: 5, Rate: 5, StandardRate: 1, NewFunds: true, ...over });
  assert.deepEqual(validateOffer(sav({ PromoDays: 90 })), []);
  for (const bad of [0, 1831, 12.5, "90"]) assert.ok(validateOffer(sav({ PromoDays: bad })).some(p => /PromoDays/.test(p)), "PromoDays " + bad);
  assert.ok(validateOffer(sav({ PromoDays: 90, PromoMonths: 3 })).some(p => /PromoDays/.test(p)), "both units at once is ambiguous");
  assert.equal(rateDays(sav({ PromoDays: 92 }), 365), 92); assert.equal(rateDays(sav({ PromoDays: 92 }), 30), 30);
  assert.ok(!materialGaps(sav({ PromoDays: 90 })).some(g => /promotion/.test(g) && /length|how long|period/.test(g)), "a length in days satisfies the promotion-length requirement");
  assert.equal(rateDays(dep({ PromoDays: 92 }), 365), 365, "a deposit's term is its own period");
});

test("TC-RAT-109 the coverage report: one row per institution and category; verified, valid, comparable and ranking records counted apart", async () => {
  const { coverage, toCsv } = await import("../../tools/rates/coverage.mjs");
  const data = JSON.parse(readFileSync(new URL("../fixtures/rates/live-dataset-2026-12-03-rates02.json", import.meta.url), "utf8")), rows = coverage(data);
  assert.deepEqual([...new Set(rows.map(r => r.institution_id))].sort(), INSTITUTIONS.map(i => i.id).sort(), "every investigated institution is reported");
  assert.equal(new Set(rows.map(r => r.institution_id + "|" + r.category)).size, rows.length);
  const sum = (k, cat) => rows.filter(r => !cat || r.category === cat).reduce((a, r) => a + r[k], 0), off = data.Offers.filter(o => o.SourceClass === "official");
  assert.deepEqual(["savings", "deposit", "loan"].map(c => sum("verified_records", c)), [9, 36, 0]);
  assert.equal(sum("verified_records"), off.length);
  // comparable at the dataset's own time under TODAY's offers.js rules: Rev1 reported 32 deposits; the MC-RATES-02 Rev2 rule (§2) excludes
  // the 9 fixed-rate "new funds" deposits whose terms are only partly read, so the same file now counts 23 (same definition as below)
  assert.deepEqual(["savings", "deposit"].map(c => sum("comparable_records", c)), [0, 23], "comparable at the dataset's own time (offers.js rules)");
  // the Rev2 live dataset: same institutions and records; 3 savings completed from the banks' promotion rules; the Pocztowy
  // promotional deposit is now marked as a promotion by its adapter (22 deposits)
  const data2 = JSON.parse(readFileSync(new URL("../fixtures/rates/live-dataset-2026-12-03-rev2.json", import.meta.url), "utf8")), rows2 = coverage(data2);
  const sum2 = (k, cat) => rows2.filter(r => !cat || r.category === cat).reduce((a, r) => a + r[k], 0);
  assert.deepEqual(["savings", "deposit", "loan"].map(c => sum2("verified_records", c)), [9, 36, 0]);
  assert.deepEqual(["savings", "deposit", "loan"].map(c => sum2("comparable_records", c)), [3, 22, 0]);
  assert.equal(new Set(rows2.filter(r => r.verified_records > 0).map(r => r.institution_id)).size, 12, "officially sourced institutions");
  assert.equal(new Set(rows2.filter(r => r.comparable_records > 0).map(r => r.institution_id)).size, 5, "institutions with a fully comparable product");
  assert.equal(sum("secondary_only_records"), data.Offers.filter(o => o.SourceClass === "secondary").length, "every ranking record belongs to a registry institution");
  assert.equal(new Set(rows.filter(r => r.verified_records > 0).map(r => r.institution_id)).size, 12);
  for (const r of rows) {
    assert.ok(r.comparable_records <= r.currently_valid_records && r.currently_valid_records <= r.verified_records && r.verified_records <= r.extracted_records, r.institution_id);
    assert.equal(r.incomplete_records, r.currently_valid_records - r.comparable_records, r.institution_id);
    if (r.status !== "integrated" || !r.official_source_url) { assert.equal(r.verified_records, 0, r.institution_id); assert.ok(r.unsupported_reason, r.institution_id + " " + r.category + " needs a reason"); }
  }
  assert.match(rows.find(r => r.institution_id === "bank-pocztowy" && r.category === "loan").unsupported_reason, /representative example/);
  assert.match(rows.find(r => r.institution_id === "bos-bank" && r.category === "deposit").access_outcome, /refused/);
  const csv = toCsv(rows).trim().split("\n"); assert.equal(csv.length, rows.length + 1);
  assert.match(csv[0], /^institution_id,institution,kind,category,status,official_website,official_source_url,access_outcome,parser_status,extracted_records,verified_records,currently_valid_records,comparable_records,incomplete_records,secondary_only_records,/);
});

// ---------------------------------------------------------------- MC-RATES-02 Rev2
test("TC-RAT-110 §2 rate stability is not promotional eligibility: a FIXED-rate promotion (new funds, new customers or a promotion flag) needs its complete terms before it is compared", () => {
  const facts = { NewCustomers: false, NewFunds: true, AccountRequired: true };
  // a fixed-rate deposit for new money only, with partly read terms: not compared, whatever its rate stability
  for (const promo of [{ NewFunds: true }, { NewCustomers: true }, { Promotion: true, AccountRequired: true }]) {
    const g = materialGaps(dep(promo)), e = eligibility(dep(promo), NOW);
    assert.ok(g.includes("complete conditions of the promotion"), JSON.stringify(promo) + " " + g); assert.equal(e.ok, false, JSON.stringify(promo));
    assert.ok(!g.includes(GAP), "the promotion rules replace §18 for such an offer");
  }
  assert.deepEqual(materialGaps(dep({ Promotion: true, AccountRequired: true })), ["complete conditions of the promotion", "new-customer requirement", "new-funds requirement"]);
  // complete conditions but an open eligibility fact: still not compared (each fact is named)
  assert.deepEqual(materialGaps(dep({ NewFunds: true, ConditionsStatus: "verified" })), ["new-customer requirement", "account requirement"]);
  // every material fact settled from the source: compared, and nothing is reported as open
  const done = dep({ ...facts, ConditionsStatus: "verified" });
  assert.deepEqual(materialGaps(done), []); assert.equal(eligibility(done, NOW).ok, true); assert.deepEqual(eligibility(done, NOW).caveats, []);
  // the promotion length and "rate after the promotion" stay savings-only requirements (a deposit's term is its period)
  assert.ok(!materialGaps(dep({ Promotion: true, ...facts })).some(g => /length|rate after/.test(g)));
  // an ordinary fixed or variable offer is unchanged (§18 still applies to it)
  assert.ok(materialGaps(dep()).includes(GAP)); assert.equal(eligibility(dep({ AccountRequired: false }), NOW).ok, true);
  assert.equal(eligibility(dep({ Promotion: false, AccountRequired: false }), NOW).ok, true, "Promotion false is no promotion");
  // promotional/conditional RateKind keep their own rules and wording (MC-RATES-01 R02)
  assert.ok(materialGaps(dep({ RateKind: "promotional", NewFunds: true })).includes("complete conditions of the promotional rate"));
  // loans: no promotional-eligibility rules (no loan-advice feature)
  assert.deepEqual(materialGaps(dep({ Type: "loan-cash", Id: "testbank-kredyt-loan-cash", Rrso: 9, Rate: 8, TermMonths: null, NewFunds: true })), []);
  // the flag is validated like the other three-valued facts
  assert.deepEqual(validateOffer(dep({ Promotion: true })), []); assert.deepEqual(validateOffer(dep({ Promotion: null })), []);
  for (const bad of ["yes", 1, 0]) assert.ok(validateOffer(dep({ Promotion: bad })).includes("Promotion"), String(bad));
  // the adapter marks the named fixed-rate promotional deposit; the bank's standard deposits are not promotions
  const pocz = parse("pocztowy-lokaty");
  assert.deepEqual(pocz.filter(o => o.Promotion === true).map(o => [o.TermMonths, o.Rate]), [[5, 5]]);
  assert.ok(pocz.filter(o => o.Promotion !== true).every(o => !("Promotion" in o)));
  for (const id of ["scb-lokata-nowe-srodki", "bnp-lokata-nowe-srodki", "pko-lokata-nowe-srodki"])
    for (const o of parse(id)) { assert.equal(o.RateKind, "fixed"); assert.equal(o.NewFunds, true); assert.equal(eligibility({ ...o, Verification: "verified", VerifiedAt: "2026-12-03T09:00:00.000Z", RetrievedAt: "2026-12-03T09:00:00.000Z", Missing: [] }, NOW).ok, false, id); }
});

test("TC-RAT-111 reviewed promotion rules: applied only to an unchanged, applicable document whose product page still states the reviewed values; facts only fill what the page leaves open", async () => {
  const { REVIEWS, applyReview, checkDocuments } = await import("../../tools/rates/reviews.mjs");
  const { createHash } = await import("node:crypto");
  // every review: https official document of the same bank's site, a SHA-256, an effective date before the end of the promotion
  for (const [id, r] of Object.entries(REVIEWS)) {
    const s = src(id); assert.ok(s && s.sourceClass === "official" && s.category === "savings", id); assert.equal(s.review, r);
    for (const d of r.documents) {
      assert.match(d.url, /^https:\/\//); assert.equal(new URL(d.url).host, new URL(s.url).host, id + " document on the bank's own site");
      assert.match(d.sha256, /^[0-9a-f]{64}$/); assert.ok(d.effectiveFrom <= d.appliesUntil && d.effectiveFrom <= "2026-12-03" && d.appliesUntil >= "2026-12-03", id);
    }
    for (const e of r.records) { assert.ok(e.conditions.length && e.conditions.every(c => c.startsWith("Regulamin: ")), id); assert.ok(!("Rate" in e.facts) && !("StandardRate" in e.facts), id + ": a review never sets a rate"); }
  }
  const alior = REVIEWS["alior-konto-max"], page = parse("alior-konto-max"), OK = { ok: true, problem: null };
  // applied: conditions completed, the page's own conditions kept, nothing the page states is overwritten
  const a = applyReview(page, alior, OK);
  assert.deepEqual(a.problems, []);
  const o = a.offers[0];
  assert.deepEqual([o.ConditionsStatus, o.NewCustomers, o.NewFunds, o.AccountRequired, o.Rate, o.StandardRate], ["verified", false, true, true, 4.8, 0.38]);
  assert.deepEqual(o.Conditions.slice(0, page[0].Conditions.length), page[0].Conditions);
  assert.ok(o.Notes.some(n => /official promotion rules .*SHA-256 confirmed in this run/.test(n)));
  assert.deepEqual(materialGaps(o), []);
  // not applied: document changed / unreachable, the page now states other values, or the page contradicts a reviewed fact
  for (const [why, offers, check] of [["changed", page, { ok: false, problem: "document changed since the review" }],
    ["page differs", [{ ...page[0], Rate: 5.1 }], OK], ["contradiction", [{ ...page[0], AccountRequired: false }], OK]]) {
    const r = applyReview(offers, alior, check), x = r.offers[0];
    assert.equal(r.problems.length, 1, why); assert.equal(x.ConditionsStatus, "partial", why); assert.equal(x.NewCustomers, null, why);
    assert.ok(x.Notes.some(n => /were not applied in this run/.test(n)), why); assert.ok(materialGaps(x).length > 0, why);
  }
  // a record of another product is untouched
  const other = { ...page[0], Product: "Inne konto" }; assert.equal(applyReview([other], alior, OK).offers[0], other);
  // checkDocuments: bytes hashed, applicability by date, failures reported without throwing
  const body = Buffer.from("%PDF-1.4 synthetic"), hash = createHash("sha256").update(body).digest("hex");
  const rev = { reviewedAt: "2026-12-03", documents: [{ title: "T", url: "https://x.example/r.pdf", sha256: hash, effectiveFrom: "2026-12-01", appliesUntil: "2026-12-10" }] };
  const asked = [], got = (res) => async (u, opt) => { asked.push([u, opt.expect]); return res; };
  assert.deepEqual(await checkDocuments(rev, got({ ok: true, bytes: body }), "2026-12-03"), { ok: true, problem: null });
  assert.deepEqual(asked, [["https://x.example/r.pdf", "pdf"]]);
  assert.match((await checkDocuments(rev, got({ ok: true, bytes: Buffer.from("%PDF-1.4 other") }), "2026-12-03")).problem, /document changed since the review/);
  assert.match((await checkDocuments(rev, got({ ok: false, kind: "access-denied", error: "HTTP 403" }), "2026-12-03")).problem, /access-denied: HTTP 403/);
  assert.match((await checkDocuments(rev, async () => { throw new Error("boom"); }, "2026-12-03")).problem, /boom/);
  asked.length = 0;
  assert.match((await checkDocuments(rev, got({ ok: true, bytes: body }), "2026-12-11")).problem, /not applicable on 2026-12-11/);
  assert.match((await checkDocuments(rev, got({ ok: true, bytes: body }), "2026-11-30")).problem, /not applicable/);
  assert.deepEqual(asked, [], "a document outside its period is not even downloaded");
});
