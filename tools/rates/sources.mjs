// Banking-offer sources for tools/update-rates.mjs (MC-RATES-01). Each source is one page; each parser returns partial
// offer records or throws a SourceError that says why the page could not be used. Parsers check the page structure they
// rely on and never infer a missing value from another product: what a page does not state stays null.
import { offerId, slug } from "../../docs/app/js/offers.js";

export class SourceError extends Error { constructor(kind, message) { super(message); this.kind = kind; } }
const fail = (kind, msg) => { throw new SourceError(kind, msg); };

// ---------------------------------------------------------------- text helpers
const ENT = { nbsp: " ", amp: "&", quot: '"', apos: "'", lt: "<", gt: ">", oacute: "ó", Oacute: "Ó", ndash: "–", mdash: "—", rsquo: "’", bdquo: "„", rdquo: "”" };
export const decode = s => String(s).replace(/&#(\d+);/g, (m, n) => String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCodePoint(parseInt(n, 16)))
  .replace(/&([a-z]+);/gi, (m, n) => ENT[n] ?? m);
/** Visible text of an HTML fragment; image alt texts are kept (some sites show bank names only as logos). */
export const textOf = html => decode(String(html).replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>|<noscript[\s\S]*?<\/noscript>/gi, " ")
  .replace(/<img[^>]*\balt="([^"]*)"[^>]*>/gi, " $1 ").replace(/<[^>]+>/g, " ")).replace(/[\s ]+/g, " ").trim();
/** Polish number: "4,50" -> 4.5; "100 000" -> 100000; "2 tys." -> 2000; "1 mln" -> 1000000. null when it is not a number. */
export function plNumber(s, unit = "") {
  const v = Number(String(s).replace(/[\s .](?=\d{3}\b)/g, "").replace(",", "."));
  if (!Number.isFinite(v)) return null;
  return /mln/i.test(unit) ? v * 1e6 : /tys/i.test(unit) ? v * 1000 : v;
}
/** "dd.mm.yyyy" -> "yyyy-mm-dd" (a real calendar date), otherwise null. */
export function plDate(s) {
  const m = /(\d{1,2})\.(\d{1,2})\.(\d{4})/.exec(s || ""); if (!m) return null;
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`;
  return new Date(iso + "T00:00:00Z").toISOString().slice(0, 10) === iso ? iso : null;
}
// A percentage with a Polish decimal comma or a decimal point ("4,50%", "3.8%"): the whole number is captured, never its tail.
const PCT = "(?<![\\d,.])(\\d{1,2}(?:[,.]\\d{1,2})?)\\s?%";
const pct = s => plNumber(s);
/** The sentence that contains a match, or null when no short sentence can be delimited (never a run of unrelated page text). */
const sentence = (text, re) => {
  const m = re.exec(text); if (!m) return null;
  const s = text.lastIndexOf(".", m.index) + 1, e = text.indexOf(".", m.index + m[0].length), out = text.slice(s, e < 0 ? undefined : e + 1).trim();
  return out.length <= 300 ? out : null;
};
const MONTHS = ["stycznia", "lutego", "marca", "kwietnia", "maja", "czerwca", "lipca", "sierpnia", "września", "października", "listopada", "grudnia"];
/** "16 października 2026" -> "2026-10-16". */
export function plWordDate(s) {
  const m = new RegExp("(\\d{1,2}) (" + MONTHS.join("|") + ") (\\d{4})").exec(s || "");
  return m ? plDate(m[1] + "." + (MONTHS.indexOf(m[2]) + 1) + "." + m[3]) : null;
}
/** Throws when a marker the parser depends on is missing: the page layout changed or the product was removed. */
const need = (text, re, what) => { if (!re.test(text)) fail("structure", "expected " + what + " not found"); };

/** Rows of every <table> as arrays of cell texts. */
export function tables(html) {
  return [...String(html).matchAll(/<table[\s\S]*?<\/table>/gi)].map(t => [...t[0].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)]
    .map(r => [...r[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => textOf(c[1]))));
}

// ---------------------------------------------------------------- bank identity (one id per bank, whatever the source calls it)
const BANKS = [[/toyota/i, "toyota-bank", "Toyota Bank"], [/volkswagen|vw ?bank|vwfs/i, "volkswagen-bank", "Volkswagen Bank"], [/\bING\b/, "ing-bank-slaski", "ING Bank Śląski"],
  [/erste/i, "erste-bank-polska", "Erste Bank Polska"], [/pko/i, "pko-bank-polski", "PKO Bank Polski"], [/renault|rci banque/i, "renault-bank", "Renault Bank"],
  [/raiffeisen/i, "raiffeisen-digital-bank", "Raiffeisen Digital Bank"], [/inbank/i, "inbank", "Inbank"], [/facto|bff/i, "bff-banking-group", "BFF Banking Group (Facto)"],
  [/santander consumer/i, "santander-consumer-bank", "Santander Consumer Bank"], [/santander/i, "santander-bank-polska", "Santander Bank Polska"], [/pekao/i, "bank-pekao", "Bank Pekao"],
  [/millennium/i, "bank-millennium", "Bank Millennium"], [/mbank/i, "mbank", "mBank"], [/velo/i, "velobank", "VeloBank"], [/alior/i, "alior-bank", "Alior Bank"], [/nest/i, "nest-bank", "Nest Bank"],
  [/credit agricole/i, "credit-agricole", "Credit Agricole"], [/bnp/i, "bnp-paribas", "BNP Paribas"], [/unicredit/i, "unicredit", "UniCredit"], [/citi/i, "citi-handlowy", "Citi Handlowy"]];
export const bankOf = name => { const b = BANKS.find(([re]) => re.test(name || "")); return b ? { id: b[1], name: b[2] } : { id: slug(name), name: String(name || "").trim() }; };

// ---------------------------------------------------------------- record builder
const base = (src, f) => ({
  Id: offerId(src.bankId, f.Product, f.Type, f.TermMonths ?? null), BankId: src.bankId, Bank: src.bank, Currency: "PLN",
  StandardRate: null, PromoRate: null, MinAmount: null, MaxAmount: null, MaxAmountUnlimited: false, TermMonths: null, PromoMonths: null,
  ValidFrom: null, ValidTo: null, NewCustomers: null, NewFunds: null, AccountRequired: null, Conditions: [], ConditionsStatus: "unavailable",
  OfficialUrl: src.sourceClass === "official" ? src.url : null, SourceUrl: src.url, SourceId: src.id, SourceClass: src.sourceClass, Notes: [], ...f,
});
/** Names of the applicable fields a source did not state (shown to the user as "not stated by the source"). */
export function missingOf(o) {
  const m = [];
  if (o.Type === "savings" && ["promotional", "conditional"].includes(o.RateKind) && o.StandardRate == null) m.push("standard rate after the promotion");
  if (o.MaxAmount == null && !o.MaxAmountUnlimited) m.push("maximum amount");
  if (o.Type === "deposit" && o.TermMonths == null) m.push("term");
  for (const [k, n] of [["NewCustomers", "new-customer requirement"], ["NewFunds", "new-funds requirement"], ["AccountRequired", "account requirement"]]) if (o[k] == null) m.push(n);
  if (o.ConditionsStatus === "unavailable") m.push("conditions");
  return m;
}

// ---------------------------------------------------------------- official sources
/** Toyota Bank deposits: one fixed rate per term in the "Okres (w miesiącach)" table of the product page. */
function toyotaDeposit(product, accountRule) {
  return (html, src) => {
    const text = textOf(html);
    need(text, new RegExp(product), "product name " + product);
    // Two layouts are in use: a header cell "Okres (w miesiącach)" or "Miesiące", then one row "od 2 000 zł" with a rate per term.
    const HEAD = /^(Okres \(w miesi|Miesiące$)/i;
    const t = tables(html).find(rows => rows.some(r => HEAD.test(r[0] || "")));
    if (!t) fail("structure", "rate table (term header) not found");
    const head = t.find(r => HEAD.test(r[0])), row = t.find(r => /^od\s+[\d\s]+zł$/i.test(r[0] || ""));
    if (!row) fail("structure", "rate row (od … zł) not found");
    const months = head.slice(1).map(Number), rates = row.slice(1).map(c => { const m = new RegExp("^" + PCT + "$").exec(c); return m ? pct(m[1]) : null; });
    if (!months.length || months.length !== rates.length || months.some(m => !Number.isInteger(m) || m < 1) || rates.some(r => r == null)) fail("structure", "rate table columns do not match");
    const fixed = /Oprocentowanie \(stałe\)/i.test(t.flat().join(" ")) || /Oprocentowanie jest stałe/i.test(text);
    if (!fixed) fail("structure", "rate type (stałe) not stated");
    const since = /Oprocentowanie jest stałe i obowiązuje od ([^.]{6,30}\d{4})/i.exec(text);
    const min = plNumber(/^od\s+([\d\s]+)zł$/i.exec(row[0])[1]);
    const lim = /wpłacić od ([\d\s]+?)\s*(tys\.)?\s*(?:zł\s*)?do ([\d\s]+?)\s*(tys\.)?\s*zł/i.exec(text);
    const max = lim ? plNumber(lim[3], lim[4] || "") : null;
    const rule = sentence(text, accountRule.re);
    const conditions = rule ? [rule] : [];
    return months.map((m, i) => base(src, {
      Type: "deposit", Product: product, Rate: rates[i], RateKind: "fixed", TermMonths: m, MinAmount: min, MaxAmount: max, ValidFrom: since ? plWordDate(since[1]) : null,
      AccountRequired: rule ? accountRule.required : null, Conditions: conditions, ConditionsStatus: conditions.length ? "partial" : "unavailable",
      Notes: lim ? [] : ["per-deposit maximum not found on the page"],
    }));
  };
}

/** Toyota Bank savings account indexed to WIBOR 3M: a variable rate up to a stated amount, a lower rate above it. */
function toyotaIndexed(html, src) {
  const text = textOf(html), product = "Indeksowane Konto Oszczędnościowe";
  need(text, /Indeksowane Konto Oszczędnościowe/, "product name");
  const t = new RegExp(PCT + " WIBOR 3M do kwoty ([\\d\\s]+?) zł").exec(text);
  if (!t) fail("structure", "rate tier (… % WIBOR 3M do kwoty … zł) not found");
  const above = new RegExp(PCT + " WIBOR 3M - [\\d,]+\\s?% powyżej kwoty").exec(text), wibor = /stawki WIBOR 3M z dnia (\d{2}\.\d{2}\.\d{4})/.exec(text);
  const cond = [`${t[1]}% do ${t[2].trim()} zł${above ? `, ${above[1]}% powyżej tej kwoty` : ""} (oprocentowanie zmienne, oparte na WIBOR 3M)`];
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(t[1]), RateKind: "variable", MaxAmount: plNumber(t[2]), Conditions: cond, ConditionsStatus: "partial",
    Notes: wibor ? ["rate calculated from WIBOR 3M of " + wibor[1] + "; it changes with WIBOR"] : ["rate changes with WIBOR 3M"],
  })];
}

/** Volkswagen Bank Plus Konto: a promotional rate for new customers, for a stated number of calendar months. */
function vwPlusKonto(html, src) {
  const text = textOf(html), product = "Plus Konto Oszczędnościowe";
  need(text, /Plus Konto Oszczędnościowe/, "product name");
  const r = new RegExp("Plus Konto Oszczędnościowe " + PCT + " w skali roku").exec(text);
  if (!r) fail("structure", "headline rate (… % w skali roku) not found");
  const months = /przez (\d{1,2}) pełne miesiące kalendarzowe/i.exec(text), until = /Oferta dla nowych klientów, ważna do (\d{1,2}\.\d{1,2}\.\d{4})/i.exec(text);
  const conditions = [/Oferta (?:jest )?dostępna dla nowych klientów,? którzy [^.]{0,120}?zgody marketingowe/i, /Podwyższone oprocentowanie obowiązuje [^.]{0,120}/i, /Obowiązuje miesięczna kapitalizacja odsetek/i]
    .map(re => re.exec(text)?.[0].trim()).filter(Boolean);
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(r[1]), PromoRate: pct(r[1]), RateKind: "promotional", PromoMonths: months ? +months[1] : null,
    ValidTo: until ? plDate(until[1]) : null, NewCustomers: /dla nowych klientów/i.test(text) ? true : null,
    MaxAmountUnlimited: /bez limitu kwoty/i.test(text), Conditions: [...new Set(conditions)], ConditionsStatus: conditions.length ? "partial" : "unavailable",
    Notes: ["the rate after the promotion is not stated on the product page"],
  })];
}

/** ING Otwarte Konto Oszczędnościowe Bonus: a conditional rate on new funds, a lower rate without the extra conditions. */
function ingOkoBonus(html, src) {
  const text = textOf(html), product = "Otwarte Konto Oszczędnościowe Bonus";
  need(text, /Otwarte Konto Oszczędnościowe Bonus/, "product name");
  const hi = new RegExp("zyskaj " + PCT + " na OKO Bonus").exec(text), lo = new RegExp("Jeśli nie spełnisz dodatkowych warunków otrzymasz " + PCT).exec(text);
  const lim = /Nowe środki do ([\d\s]+?)\s*(tys\.)?\s*zł przez (\d{1,2}) miesiące/i.exec(text), std = new RegExp("Oprocentowanie " + PCT + " Standardowe oprocentowanie").exec(text);
  if (!hi || !lo || !lim) fail("structure", "conditional rate, fallback rate or new-funds limit not found");
  const block = /Aby skorzystać z oprocentowania [\d,]+\s?% (.+?) Aby skorzystać z oprocentowania/i.exec(text);
  const conditions = [`${hi[1]}% po spełnieniu wszystkich warunków oferty, ${lo[1]}% bez dodatkowych warunków`, ...(block ? [block[1].trim()] : [])];
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(hi[1]), PromoRate: pct(hi[1]), StandardRate: std ? pct(std[1]) : null, RateKind: "conditional",
    PromoMonths: +lim[3], MaxAmount: plNumber(lim[1], lim[2] || ""), NewFunds: true, Conditions: conditions, ConditionsStatus: block ? "verified" : "partial",
    Notes: ["the headline rate needs all extra conditions; without them " + lo[1] + "% applies"],
  })];
}

// ---------------------------------------------------------------- secondary sources (discovery only: never "verified")
const RATE_CELL = new RegExp(PCT);
/** Ranking table rows of rankomat.pl: every distinct product row is kept (no top-N cut), conditions are kept whole,
 *  a duration, limit or expiry is taken only when the row states it. */
function rankingOffers(type) {
  return (html, src) => {
    const out = [];
    for (const row of String(html).matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi)) {
      const cells = [...row[1].matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/gi)].map(c => textOf(c[1]));
      if (cells.length < 3) continue;
      const ri = cells.findIndex(c => RATE_CELL.test(c)); if (ri < 1) continue;
      const names = cells.slice(0, ri).filter(c => c.length > 1 && !/^\d+\.?$/.test(c)); if (!names.length) continue;
      const rate = pct(RATE_CELL.exec(cells[ri])[1]);
      const details = [cells[ri].replace(RATE_CELL, "").trim(), ...cells.slice(ri + 1)].map(c => c.replace(/^[\s/·-]+|[\s/·-]+$/g, ""))
        .filter(c => c.length > 1 && !/^(porównaj.*|otwórz.*|sprawdź.*|załóż.*|więcej.*)$/i.test(c)).join(" · ");
      const b = bankOf(names[0]), product = names[1] || names[0];
      // The amount that belongs to the headline rate is the first statement of the conditions cell: "do 200 tys. zł" or "1 000 - 50 000 zł".
      // Later ranges describe other tiers or per-customer totals (RATES-008) and are kept only in the condition text.
      const per = /^([\d\s.]+?)\s*(tys\.?|mln)?\s*(?:zł)?\s*[-–]\s*([\d\s.]+?)\s*(tys\.?|mln)?\s*zł/i.exec(details), upTo = /^do(?: kwoty)?\s+([\d\s.]+?)\s*(tys\.?|mln)?\s*zł/i.exec(details);
      const months = /(\d{1,2})\s*(?:mies|m-c)/i.exec(details), dayCount = /(\d{1,3})\s*dni/i.exec(details);
      const dates = [...details.matchAll(/do\s+(\d{1,2}\.\d{1,2}\.\d{4})/g)].map(m => plDate(m[1])).filter(Boolean).sort();
      const term = type === "deposit" ? (months ? +months[1] : null) : null;
      out.push(base({ ...src, bankId: b.id, bank: b.name }, {
        Type: type, Product: product, Rate: rate, RateKind: null, TermMonths: term ?? src.termMonths ?? null,
        PromoMonths: type === "savings" && months ? +months[1] : type === "savings" && dayCount && +dayCount[1] % 30 === 0 ? +dayCount[1] / 30 : null,
        MinAmount: per ? plNumber(per[1].trim(), per[2] || "") || null : null,
        MaxAmount: per ? plNumber(per[3].trim(), per[4] || "") : upTo ? plNumber(upTo[1].trim(), upTo[2] || "") : null,
        MaxAmountUnlimited: /bez limitu/i.test(details) && !per && !upTo, ValidTo: dates[0] || null,
        NewCustomers: /nowych klient/i.test(details) ? true : null, NewFunds: /nowe środki/i.test(details) ? true : null,
        Conditions: details ? [details] : [], ConditionsStatus: details ? "partial" : "unavailable",
      }));
    }
    if (!out.length) fail("structure", "no ranking rows with a rate found");
    return out;
  };
}

/** Loan rankings of totalmoney.pl: the bank name (often only in a logo's alt text) followed by the nominal rate and the RRSO. */
function loanRanking(type) {
  return (html, src) => {
    const text = textOf(html), out = [];
    const names = BANKS.map(b => b[0].source.replace(/^\\b|\\b$/g, "")).join("|");
    const hits = [...text.matchAll(new RegExp("(?:Kredyt (?:gotówkowy|hipoteczny) )(?:Bank )?(" + names + ")[\\w .-]{0,40}", "gi"))];
    for (let i = 0; i < hits.length; i++) {
      const win = text.slice(hits[i].index, Math.min(hits[i + 1]?.index ?? text.length, hits[i].index + 900));
      const rrso = new RegExp("RRSO:?\\s*" + PCT).exec(win); if (!rrso) continue;
      const nom = new RegExp("Oprocentowanie:?\\s*" + PCT).exec(win), b = bankOf(hits[i][1]);
      const product = type === "loan-cash" ? "Kredyt gotówkowy" : "Kredyt hipoteczny", fixed = /stał/i.test(win) ? true : /zmienn/i.test(win) ? false : null;
      const name = fixed === true ? product + " – oprocentowanie stałe" : fixed === false ? product + " – oprocentowanie zmienne" : product;
      out.push(base({ ...src, bankId: b.id, bank: b.name }, {
        Type: type, Product: name, Rate: nom ? pct(nom[1]) : null, Rrso: pct(rrso[1]), RateKind: fixed === true ? "fixed" : fixed === false ? "variable" : null,
        Conditions: ["przykład reprezentatywny z rankingu; oferta zależy od zdolności kredytowej"], ConditionsStatus: "partial",
      }));
    }
    if (!out.length) fail("structure", "no loan offers with an RRSO found");
    return out;
  };
}

// ---------------------------------------------------------------- the source list
export const SOURCES = [
  { id: "toyota-lokata-plus", category: "deposit", bankId: "toyota-bank", bank: "Toyota Bank", sourceClass: "official", url: "https://www.toyotabank.pl/lokata-plus",
    parse: toyotaDeposit("Lokata Plus", { re: /Lokata dostępna dla posiadaczy dowolnego konta/i, required: true }) },
  { id: "toyota-lokata-standard", category: "deposit", bankId: "toyota-bank", bank: "Toyota Bank", sourceClass: "official", url: "https://www.toyotabank.pl/lokata-standard",
    parse: toyotaDeposit("Lokata Standard", { re: /Założenie Lokaty Standard nie wymaga posiadania konta/i, required: false }) },
  { id: "toyota-indeksowane-konto", category: "savings", bankId: "toyota-bank", bank: "Toyota Bank", sourceClass: "official", url: "https://www.toyotabank.pl/indeksowane-konto-oszczednosciowe", parse: toyotaIndexed },
  { id: "vw-plus-konto", category: "savings", bankId: "volkswagen-bank", bank: "Volkswagen Bank", sourceClass: "official", url: "https://www.vwfs.pl/klienci-indywidualni/oszczednosci/rachunek-oszczednosciowy-4,5-bez-limitu.html", parse: vwPlusKonto },
  { id: "ing-oko-bonus", category: "savings", bankId: "ing-bank-slaski", bank: "ING Bank Śląski", sourceClass: "official", url: "https://www.ing.pl/indywidualni/inwestycje-i-oszczednosci/otwarte-konto-oszczednosciowe-bonus", parse: ingOkoBonus },
  { id: "rankomat-savings", category: "savings", sourceClass: "secondary", url: "https://rankomat.pl/finanse/poradniki/ranking-kont-oszczednosciowych-bez-konta-osobistego/", parse: rankingOffers("savings") },
  { id: "rankomat-deposits-12m", category: "deposit", termMonths: 12, sourceClass: "secondary", url: "https://rankomat.pl/finanse/poradniki/ranking-lokat-na-12-miesiecy/", parse: rankingOffers("deposit") },
  { id: "totalmoney-cash-loans", category: "loan", sourceClass: "secondary", url: "https://www.totalmoney.pl/kredyty_gotowkowe", parse: loanRanking("loan-cash") },
  { id: "totalmoney-mortgages", category: "loan", sourceClass: "secondary", url: "https://www.totalmoney.pl/kredyty_hipoteczne", parse: loanRanking("loan-mortgage") },
];
