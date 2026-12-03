// Banking-offer sources for tools/update-rates.mjs (MC-RATES-01). Each source is one page; each parser returns partial
// offer records or throws a SourceError that says why the page could not be used. Parsers check the page structure they
// rely on and never infer a missing value from another product: what a page does not state stays null.
import { offerId, slug } from "../../docs/app/js/offers.js";
import { INSTITUTIONS, institution, institutionOf } from "./registry.mjs";
import { REVIEWS } from "./reviews.mjs";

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
// MC-RATES-02: the institutions live in registry.mjs (one list for the sources, the ranking parsers and the coverage report).
// Santander Bank Polska now trades as Erste Bank Polska (santander.pl redirects to erste.pl): ranking records naming "Santander"
// are filed under erste-bank-polska.
export const bankOf = name => { const i = institutionOf(name); return i ? { id: i.id, name: i.name } : { id: slug(name), name: String(name || "").trim() }; };
/** "3 miesiące" / "12 miesięcy" / "1 miesiąc" -> months; null when the text is not exactly a number of months. */
export function monthsOf(s) { const m = /^(\d{1,3})\s*(?:miesiąc|miesiące|miesięcy|mies\.?)$/i.exec(String(s || "").trim()); return m ? +m[1] : null; }
/** A cell that is exactly one percentage ("4,15 %", "3.80%") -> number; otherwise null. */
const rateCell = c => { const m = new RegExp("^" + PCT + "$").exec(String(c || "").trim()); return m ? pct(m[1]) : null; };
/** "15.11" + a full date that ends the same period -> ISO date of the start, in the end date's year (or the year before when
 *  the start month is later than the end month). */
const startBefore = (dm, endIso) => { const [d, m] = dm.split(".").map(Number), y = +endIso.slice(0, 4) - (m > +endIso.slice(5, 7) ? 1 : 0); return plDate(`${d}.${m}.${y}`); };
/** Rows [term, rate] of a table in which every data row is "N miesięcy" + one percentage. Throws when any row breaks the pattern. */
function termRateRows(rows, what) {
  const data = rows.filter(r => monthsOf(r[0]) !== null);
  if (!data.length) fail("structure", what + ": no term rows");
  return data.map(r => {
    const months = monthsOf(r[0]), rate = r.length === 2 ? rateCell(r[1]) : null;
    if (!Number.isInteger(months) || months < 1 || rate === null) fail("structure", what + ": unreadable row " + JSON.stringify(r));
    return { months, rate };
  });
}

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

// ---------------------------------------------------------------- MC-RATES-02 official sources
// Each adapter reads one official page. It checks the markers it relies on (need/fail), takes only values the page states
// for the product in question, and leaves everything else null. Promotional and conditional rates keep the page's own
// conditions text; a promotion stated in days is kept in days (PromoDays), never rounded to months.

/** Inbank – Lokata bankowa: one fixed rate per term in the "Oprocentowanie lokat w skali roku (stałe)" table. */
function inbankLokata(html, src) {
  const text = textOf(html), product = "Lokata bankowa";
  need(text, /Oprocentowanie lokat w skali roku \(stałe\)/i, "rate table heading (stałe)");
  const t = tables(html).find(rows => rows.length >= 2 && rows.every(r => monthsOf(r[0]) !== null));
  if (!t) fail("structure", "term/rate table not found");
  const rows = termRateRows(t, "Inbank table");
  const lim = /Kwota lokaty ([\d\s]+?) zł - ([\d\s]+?) zł/i.exec(text);
  if (!lim) fail("structure", "deposit amount range (Kwota lokaty … zł - … zł) not found");
  const none = /bez zakładania konta, bez dodatkowych warunków/i.test(text);
  const perClient = /Maksymalny limit lokat na pojedynczego klienta to ([\d\s]+?) zł/i.exec(text);
  return rows.map(({ months, rate }) => base(src, {
    Type: "deposit", Product: product, Rate: rate, RateKind: "fixed", TermMonths: months, MinAmount: plNumber(lim[1]), MaxAmount: plNumber(lim[2]),
    AccountRequired: none ? false : null, Conditions: [], ConditionsStatus: none ? "none-confirmed" : "unavailable",
    Notes: [...(perClient ? ["maximum per customer for all deposits: " + perClient[1].trim() + " zł"] : []),
      "deposits are guaranteed by the Estonian deposit guarantee fund (Tagatisfond), as the bank's page states"],
  }));
}

/** Santander Consumer Bank – Lokata Online Nowe Środki: fixed rates per term; all marketing consents and new funds required. */
function scbLokataNoweSrodki(html, src) {
  const text = textOf(html), product = "Lokata Online Nowe Środki";
  need(text, /Wybrane oprocentowanie dla lokaty Online Nowe Środki/i, "rate table heading");
  need(text, /Oprocentowanie nominalne stałe w skali roku/i, "rate type (stałe)");
  const t = tables(html).find(rows => rows.length >= 2 && rows.every(r => monthsOf(r[0]) !== null));
  if (!t) fail("structure", "term/rate table not found");
  const rows = termRateRows(t, "Santander Consumer table");
  const min = /Minimalna kwota lokaty: ([\d\s]+?) zł/i.exec(text), max = /Maksymalna kwota lokaty: ([\d\s]+?) zł/i.exec(text);
  if (!min || !max) fail("structure", "minimum or maximum amount not found");
  const consent = /Warunkiem otrzymania jest udzielenie wszystkich zgód marketingowych/i.test(text), funds = /Propozycja dotyczy nowych środków deponowanych ponad wolumen środków[^.]{0,200}?wg stanu na (\d{1,2}\.\d{1,2}\.\d{4})/i.exec(text);
  const conditions = [consent ? "Warunkiem otrzymania oprocentowania jest udzielenie wszystkich zgód marketingowych." : null,
    funds ? "Dotyczy nowych środków ponad saldo lokat terminowych w Santander Consumer Banku według stanu na " + funds[1] + "." : null].filter(Boolean), table = /Tabela Oprocentowania z dnia (\d{1,2}\.\d{1,2}\.\d{4})/i.exec(text);
  return rows.map(({ months, rate }) => base(src, {
    Type: "deposit", Product: product, Rate: rate, RateKind: "fixed", TermMonths: months, MinAmount: plNumber(min[1]), MaxAmount: plNumber(max[1]),
    NewFunds: funds ? true : null, Conditions: conditions, ConditionsStatus: conditions.length ? "partial" : "unavailable",
    Notes: [...(consent ? [] : ["the marketing-consent condition was not found on the page"]), ...(table ? ["rate table of " + table[1]] : [])],
  }));
}

/** BNP Paribas – Lokata na nowe środki: fixed rates for the first term; a personal account at the bank is needed. */
function bnpLokataNoweSrodki(html, src) {
  const text = textOf(html), product = "Lokata na nowe środki";
  need(text, /Stałe oprocentowanie w skali roku w pierwszym okresie trwania lokaty/i, "first-term rate heading");
  const t = tables(html).find(rows => /^Okres lokacyjny$/i.test(rows[0]?.[0] || "") && rows[0][1] === "%");
  if (!t) fail("structure", "first-term rate table (Okres lokacyjny | %) not found");
  const rows = termRateRows(t.slice(1), "BNP table");
  const min = /Zacznij oszczędzać od ([\d\s]+?) zł/i.exec(text), max = /Kwota maksymalna to (?:aż )?([\d\s]+?) zł/i.exec(text);
  if (!min || !max) fail("structure", "minimum or maximum amount not found");
  const account = /Otwórz konto osobiste w Banku BNP Paribas[^.]{0,40}a potem otwórz lokatę/i.test(text);
  const ref = /Na nowe środki czyli nadwyżka[^.]{0,250}?w porównaniu do stanu na koniec (\d{1,2} \S+ \d{4}) r\./i.exec(text);
  const funds = ref ? "Na nowe środki: nadwyżka ponad saldo rachunków depozytowych w banku z końca " + ref[1] + " r." : null, renew = tables(html).find(rows => /^Okres lokacyjny$/i.test(rows[0]?.[0] || "") && /^Oprocentowanie$/i.test(rows[0][1] || ""));
  const conditions = [funds, account ? "Lokatę otwierasz do konta osobistego w Banku BNP Paribas." : null].filter(Boolean);
  return rows.map(({ months, rate }) => base(src, {
    Type: "deposit", Product: product, Rate: rate, RateKind: "fixed", TermMonths: months, MinAmount: plNumber(min[1]), MaxAmount: plNumber(max[1]),
    NewFunds: funds ? true : null, AccountRequired: account ? true : null, Conditions: conditions, ConditionsStatus: conditions.length ? "partial" : "unavailable",
    Notes: renew ? ["the rate is fixed for the first term only; a renewed deposit gets the renewal rate of the day (" +
      renew.slice(1).filter(r => monthsOf(r[0]) === months).map(r => r[1]).join("") + " on the page for this term)"] : ["the rate is fixed for the first term only"],
  }));
}

/** PKO Bank Polski – Lokata na nowe środki: "3,3% w skali roku na 3 mies. lub 3,4% w skali roku na 6 mies.", for an offering period. */
function pkoLokataNoweSrodki(html, src) {
  const text = textOf(html), product = "Lokata na nowe środki";
  const head = new RegExp("Lokata na nowe środki " + PCT + " w skali roku na (\\d{1,2}) mies\\. lub " + PCT + " w skali roku na (\\d{1,2}) mies\\.", "i").exec(text);
  if (!head) fail("structure", "headline rates (… % w skali roku na … mies. lub … %) not found");
  need(text, /stałe oprocentowanie/i, "rate type (stałe)");
  const lim = /wpłacisz od ([\d\s]+?)\s*(tys\.)?\s*zł do maks\. ([\d\s]+?)\s*(tys\.)?\s*zł/i.exec(text);
  if (!lim) fail("structure", "amount range (od … zł do maks. … zł) not found");
  const period = /Okres oferowania (\d{1,2}\.\d{1,2})\s*-\s*(\d{1,2}\.\d{1,2}\.\d{4})/i.exec(text);
  const to = period ? plDate(period[2]) : null, from = to ? startBefore(period[1], to) : null;
  const account = /Lokatę otworzysz tylko ze swojego konta/i.test(text);
  const conditions = [/Jest to różnica między sumą Twoich pieniędzy na rachunkach depozytowych/i.test(text) ? "Nowe środki: różnica między sumą pieniędzy na rachunkach depozytowych w dniu otwarcia lokaty a sumą z dnia odniesienia." : null,/Możesz mieć 3 takie lokaty równocześnie/i.test(text) ? "Możesz mieć 3 takie lokaty równocześnie." : null, account ? "Lokatę otworzysz tylko ze swojego konta w PKO Banku Polskim." : null].filter(Boolean);
  return [[head[2], head[1]], [head[4], head[3]]].map(([m, r]) => base(src, {
    Type: "deposit", Product: product, Rate: pct(r), RateKind: "fixed", TermMonths: +m, MinAmount: plNumber(lim[1], lim[2] || ""), MaxAmount: plNumber(lim[3], lim[4] || ""),
    ValidFrom: from, ValidTo: to, NewFunds: true, AccountRequired: account ? true : null, Conditions: conditions, ConditionsStatus: "partial",
    Notes: period ? [] : ["offering period not found on the page"],
  }));
}

/** Bank Pocztowy – deposit tables ("Termin lokaty" / "Rodzaj oprocentowania stałe"). The promotional deposit has one rate; the
 *  standard deposits state one rate for online banking and another for branches, kept as two products. */
function pocztowyLokaty(html, src) {
  const text = textOf(html), out = [];
  const promo = /(Promocyjna Lokata [^.]{3,40}?) Lokata na okres (\d{1,2}) miesięcy, dostępna od (\d{1,2}\.\d{1,2}\.\d{4}) r\. do (\d{1,2}\.\d{1,2}\.\d{4}) r\./i.exec(text);
  const promoLim = /na lokatę można wpłacić od ([\d\s]+?) zł do ([\d\s]+?) zł/i.exec(text);
  const promoWho = /lokata dostępna jest wyłącznie dla osób, które w okresie trwania promocji założą rachunek oszczędnościowo-rozliczeniowy/i.test(text)
    ? "Lokata dostępna wyłącznie dla osób, które w okresie promocji założą rachunek oszczędnościowo-rozliczeniowy (ROR) w Banku Pocztowym." : null;
  const minAll = /Najniższa kwota lokaty to ([\d\s]+?) zł/i.exec(text);
  const deposits = tables(html).filter(rows => rows.some(r => r[0] === "Termin lokaty"));
  if (!deposits.length) fail("structure", "no deposit table (Termin lokaty) found");
  for (const t of deposits) {
    const row = k => t.find(r => r[0] === k)?.[1];
    const months = monthsOf(row("Termin lokaty")), kind = row("Rodzaj oprocentowania");
    if (!months || row("Waluta lokaty") !== "PLN" || kind !== "stałe") fail("structure", "deposit table without a readable term, PLN or fixed rate: " + JSON.stringify(t.map(r => r[0])));
    const single = rateCell(row("Wysokość oprocentowania")), online = t.find(r => /^Wysokość oprocentowania .*bankowości elektronicznej/i.test(r[0])), branch = t.find(r => /^Wysokość oprocentowania .*placówek/i.test(r[0]));
    if (single !== null) {
      if (!promo || +promo[2] !== months) fail("structure", "a single-rate deposit table that is not the named promotional deposit");
      const conditions = [promoWho, promoLim ? `Na lokatę można wpłacić od ${promoLim[1].trim()} zł do ${promoLim[2].trim()} zł; jedna lokata promocyjna na klienta; wymagane zgody marketingowe.` : null].filter(Boolean);
      out.push(base(src, { Type: "deposit", Product: promo[1].trim(), Rate: single, RateKind: "fixed", Promotion: true, TermMonths: months, MinAmount: promoLim ? plNumber(promoLim[1]) : null,
        MaxAmount: promoLim ? plNumber(promoLim[2]) : null, ValidFrom: plDate(promo[3]), ValidTo: plDate(promo[4]), AccountRequired: promoWho ? true : null,
        Conditions: conditions, ConditionsStatus: conditions.length ? "partial" : "unavailable", Notes: ["only for people who open a personal account (ROR) during the promotion"] }));
    } else {
      const r1 = online ? rateCell(online[1]) : null, r2 = branch ? rateCell(branch[1]) : null;
      if (r1 === null || r2 === null) fail("structure", "standard deposit table without an online and a branch rate");
      const cond = ["Lokata dostępna wyłącznie w ramach umowy rachunku bankowego w Banku Pocztowym."];
      for (const [name, rate] of [["Lokata terminowa (Pocztowy24 / aplikacja)", r1], ["Lokata terminowa (placówka)", r2]])
        out.push(base(src, { Type: "deposit", Product: name, Rate: rate, RateKind: "fixed", TermMonths: months, MinAmount: minAll ? plNumber(minAll[1]) : null,
          AccountRequired: /Lokaty dostępne wyłącznie w ramach/i.test(text) ? true : null, Conditions: cond, ConditionsStatus: "partial",
          Notes: ["maximum amount not stated on the page"] }));
    }
  }
  return out;
}

/** Alior Bank – Konto Max Oszczędnościowe: premium rate with card/BLIK payments, promotional rate without, for 3 months. */
function aliorKontoMax(html, src) {
  const text = textOf(html), product = "Konto Max Oszczędnościowe";
  const hi = new RegExp(PCT + " w skali roku przez (\\d{1,2}) miesiące, jeśli do (\\d{1,2} \\S+ \\d{4}) r\\. wpłacisz nowe środki na Konto Max Oszczędnościowe i w danym miesiącu wykonasz transakcje", "i").exec(text);
  const lo = new RegExp(PCT + " w skali roku przez \\d{1,2} miesiące, jeśli do \\d{1,2} \\S+ \\d{4} r\\. wpłacisz nowe środki na Konto Max Oszczędnościowe i nie spełnisz", "i").exec(text);
  const std = new RegExp("Oprocentowanie standardowe po zakończeniu promocji[^%]{0,60}? " + PCT).exec(text);
  const cap = /nowymi środkami \(do ([\d\s]+?) zł\)/i.exec(text), from = /Przystąp do promocji od (\d{1,2} \S+ \d{4}) r\./i.exec(text);
  if (!hi || !lo || !cap) fail("structure", "premium rate, promotional rate or new-funds limit not found");
  const conditions = [`${hi[1]}% z transakcjami kartą lub BLIKIEM na min. 500 zł w miesiącu, ${lo[1]}% bez dodatkowych warunków, przez ${hi[2]} miesiące, dla nowych środków do ${cap[1].trim()} zł.`].filter(Boolean);
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(hi[1]), PromoRate: pct(hi[1]), StandardRate: std ? pct(std[1]) : null, RateKind: "conditional", PromoMonths: +hi[2],
    MaxAmount: plNumber(cap[1]), ValidFrom: from ? plWordDate(from[1]) : null, ValidTo: plWordDate(hi[3]), NewFunds: true,
    AccountRequired: /na jednym (?:swoim )?koncie osobistym/i.test(text) ? true : null, Conditions: conditions, ConditionsStatus: "partial",
    Notes: ["the headline rate needs card or BLIK payments of at least 500 zł each month; without them " + lo[1] + "% applies; full terms in the promotion rules"],
  })];
}

/** VeloBank – Elastyczne Konto Oszczędnościowe, special offer "Nowe środki": one record for new customers, one for the others. */
function veloKonto(html, src) {
  const text = textOf(html), product = "Elastyczne Konto Oszczędnościowe";
  const nw = new RegExp("a\\) dla nowego klienta[^:]{0,120}: - " + PCT + " do ([\\d\\s]+?) tys\\. zł i " + PCT + " dla nadwyżki od [\\d\\s]+? tys\\. zł do ([\\d\\s]+?) tys\\. zł[^-]{0,320}albo - " + PCT + " do", "i").exec(text);
  const ot = new RegExp("b\\) dla pozostałych klientów: - " + PCT + " do ([\\d\\s]+?) tys\\. zł[^-]{0,320}albo - " + PCT + " do", "i").exec(text);
  const until = /wpłacisz nowe środki na Elastyczne Konto Oszczędnościowe do (\d{1,2}\.\d{1,2}\.\d{4}) r\./i.exec(text), days = /trwa (\d{1,3}) dni kalendarzowe/i.exec(text);
  if (!nw || !ot || !until) fail("structure", "rates for new and other customers or the joining deadline not found");
  const cond = "Nowe środki wpłacone do " + until[1] + ", zgody marketingowe, min. 5 transakcji bezgotówkowych w miesiącu kartą do konta osobistego lub BLIKIEM.";
  const rec = (who, rate, max, fallback, newCust, extra) => base(src, {
    Type: "savings", Product: product + " – " + who, Rate: pct(rate), PromoRate: pct(rate), RateKind: "conditional", MaxAmount: plNumber(max, "tys."),
    PromoDays: days ? +days[1] : null, ValidTo: plDate(until[1]), NewCustomers: newCust, NewFunds: true, AccountRequired: true,
    Conditions: [cond, ...extra], ConditionsStatus: "partial",
    Notes: ["without the card/BLIK payments " + fallback + "% applies", "the standard rate after the offer is given only in the bank's rate table, not on this page"],
  });
  return [rec("nowi klienci", nw[1], nw[2], nw[5], true, [`${nw[3]}% dla nadwyżki do ${nw[4].trim()} tys. zł.`]), rec("pozostali klienci", ot[1], ot[2], ot[3], false, [])];
}

/** PKO Bank Polski – Konto Oszczędnościowe Plus: promotional rate on new funds for 90 days; standard rate stated. */
function pkoKontoPlus(html, src) {
  const text = textOf(html), product = "Konto Oszczędnościowe Plus";
  const promo = new RegExp("Oprocentowanie promocyjne na nowe środki do ([\\d\\s]+?) tys zł\\. na (\\d{1,3}) dni dla kont otwartych od [\\d.]+ r\\. " + PCT, "i").exec(text);
  const std = new RegExp("Oprocentowanie standardowe " + PCT, "i").exec(text), period = /Promocja trwa od (\d{1,2}\.\d{1,2}\.\d{4}) r\. do (\d{1,2}\.\d{1,2}\.\d{4}) r\./i.exec(text);
  if (!promo || !std) fail("structure", "promotional or standard rate not found");
  const adults = /W promocji dla nowych środków na Koncie Oszczędnościowym Plus mogą wziąć udział osoby pełnoletnie/i.test(text), old = /Dla kont otwartych do ([\d.]+) r\. nie obowiązuje oprocentowanie promocyjne/i.exec(text);
  const conditions = [adults ? "W promocji dla nowych środków mogą wziąć udział osoby pełnoletnie." : null,
    old ? `Dla kont otwartych do ${old[1]} r. nie obowiązuje oprocentowanie promocyjne.` : null, `Promocyjne oprocentowanie przez ${promo[2]} dni od pierwszej wpłaty nowych środków.`].filter(Boolean);
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(promo[3]), PromoRate: pct(promo[3]), StandardRate: pct(std[1]), RateKind: "promotional", PromoDays: +promo[2],
    MaxAmount: plNumber(promo[1], "tys."), ValidFrom: period ? plDate(period[1]) : null, ValidTo: period ? plDate(period[2]) : null, NewFunds: true,
    Conditions: conditions, ConditionsStatus: conditions.length ? "partial" : "unavailable", Notes: ["promotional rate only for accounts opened on or after 27.06.2025"],
  })];
}

/** Bank Pekao – Konto Oszczędnościowe: "promocja do 6,00%" on new funds for up to 3 months, after meeting the promotion's terms. */
function pekaoKonto(html, src) {
  const text = textOf(html), product = "Konto Oszczędnościowe";
  const p = new RegExp("Konto Oszczędnościowe promocja do " + PCT + " w skali roku dla nowych środków na Koncie Oszczędnościowym do kwoty ([\\d\\s]+?) zł do (\\d{1,2}) miesięcy", "i").exec(text);
  const std = new RegExp("oprocentowanie standardowe Konta Oszczędnościowego to " + PCT, "i").exec(text), until = /Do promocji można przystąpić do (\d{1,2}\.\d{1,2}\.\d{4}) r\./i.exec(text);
  if (!p || !std) fail("structure", "promotional headline or standard rate not found");
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(p[1]), PromoRate: pct(p[1]), StandardRate: pct(std[1]), RateKind: "conditional", PromoMonths: +p[3], MaxAmount: plNumber(p[2]),
    ValidTo: until ? plDate(until[1]) : null, NewFunds: true, Conditions: [`Do ${p[1]}% dla nowych środków do ${p[2].trim()} zł przez do ${p[3]} miesięcy od przystąpienia do promocji, po spełnieniu jej warunków.`],
    ConditionsStatus: "partial", Notes: ["the page states the rate as 'up to' and refers to the promotion's terms for the conditions"],
  })];
}

/** Bank Millennium – Konto Oszczędnościowe Profit: 6% for accounts opened from the stated day with card/BLIK payments, 4.5% for
 *  older accounts with the same payments, a lower rate without them; 90 days, new funds up to a limit. */
function millenniumProfit(html, src) {
  const text = textOf(html), product = "Konto Oszczędnościowe Profit";
  const head = /promocyjne oprocentowanie dla nowych środków do ([\d\s]+?) zł przez (\d{1,3}) dni/i.exec(text);
  const hi = new RegExp(PCT + " w skali roku dla konta otwartego (\\d{1,2}\\.\\d{1,2}\\.\\d{4}) lub później , jeśli wpłacisz nowe środki i w każdym miesiącu okresu promocyjnego przynajmniej (\\d) razy zapłacisz", "i").exec(text);
  const older = new RegExp(PCT + " w skali roku dla konta otwartego do \\d{1,2}\\.\\d{1,2}\\.\\d{4} , jeśli wpłacisz nowe środki i w każdym miesiącu", "i").exec(text);
  const lo = new RegExp(PCT + " w skali roku , jeśli wpłacisz nowe środki na Konto Oszczędnościowe Profit bez spełniania dodatkowych warunków", "i").exec(text);
  const period = /Promocja obowiązuje od (\d{1,2}\.\d{1,2}\.\d{4}) do (\d{1,2}\.\d{1,2}\.\d{4})/i.exec(text);
  if (!head || !hi || !lo || !period) fail("structure", "promotion amount, rates or period not found");
  const conditions = [`${hi[1]}% dla konta otwartego ${hi[2]} lub później i min. ${hi[3]} płatności kartą lub BLIKIEM w każdym miesiącu promocji` + (older ? `; ${older[1]}% dla kont otwartych wcześniej` : "") + `; ${lo[1]}% bez dodatkowych warunków.`,
    (nf => nf ? `Nowe środki to środki przelane na konto po dniu badania sald (${nf[1]}).` : null)(/Nowe środki to środki przelane na Konto Oszczędnościowe Profit po dniu badania sald, czyli po (\d{1,2}\.\d{1,2}\.\d{4})/i.exec(text))].filter(Boolean);
  return [base(src, {
    Type: "savings", Product: product, Rate: pct(hi[1]), PromoRate: pct(hi[1]), RateKind: "conditional", PromoDays: +head[2], MaxAmount: plNumber(head[1]),
    ValidFrom: plDate(period[1]), ValidTo: plDate(period[2]), NewFunds: true, AccountRequired: /przypisanymi do Twojego konta osobistego/i.test(text) ? true : null,
    Conditions: conditions, ConditionsStatus: "partial", Notes: ["the standard rate above the limit and after the promotion is not stated as a number on the page"],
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
    const names = INSTITUTIONS.map(i => i.aliases.source.replace(/^\\b|\\b$/g, "")).join("|");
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

// ---------------------------------------------------------------- the source list (MC-RATES-02 registry form)
// One entry per page. To add a source: add the institution to registry.mjs (if new), write an adapter above, add one line here
// and a fixture test. To switch a source off without deleting it: `enabled: false` with a reason in `limitations`.
// Fields: id (stable, also the SourceId of its records) · institution (registry id; bankId/bank are derived) · category ·
// url · sourceClass · adapter (the parser's name) · format · enabled · access (known restrictions) · limitations.
const official = (id, inst, category, url, adapter, parse, more = {}) => {
  const i = institution(inst);
  // review (MC-RATES-02 Rev2): official promotion rules bound by SHA-256 that complete the page's conditions (reviews.mjs), or null
  return { id, institution: inst, bankId: i.id, bank: i.name, category, url, sourceClass: "official", adapter, format: "html", enabled: true, access: "public page, no login", limitations: null, parse, review: REVIEWS[id] || null, ...more };
};
const secondary = (id, category, url, adapter, parse, more = {}) =>
  ({ id, institution: null, category, url, sourceClass: "secondary", adapter, format: "html", enabled: true, access: "public page, no login",
    limitations: "ranking site: discovery and unverified display only (O-05)", parse, ...more });

export const SOURCES = [
  official("toyota-lokata-plus", "toyota-bank", "deposit", "https://www.toyotabank.pl/lokata-plus", "toyotaDeposit",
    toyotaDeposit("Lokata Plus", { re: /Lokata dostępna dla posiadaczy dowolnego konta/i, required: true })),
  official("toyota-lokata-standard", "toyota-bank", "deposit", "https://www.toyotabank.pl/lokata-standard", "toyotaDeposit",
    toyotaDeposit("Lokata Standard", { re: /Założenie Lokaty Standard nie wymaga posiadania konta/i, required: false })),
  official("toyota-indeksowane-konto", "toyota-bank", "savings", "https://www.toyotabank.pl/indeksowane-konto-oszczednosciowe", "toyotaIndexed", toyotaIndexed),
  official("vw-plus-konto", "volkswagen-bank", "savings", "https://www.vwfs.pl/klienci-indywidualni/oszczednosci/rachunek-oszczednosciowy-4,5-bez-limitu.html", "vwPlusKonto", vwPlusKonto),
  official("ing-oko-bonus", "ing-bank-slaski", "savings", "https://www.ing.pl/indywidualni/inwestycje-i-oszczednosci/otwarte-konto-oszczednosciowe-bonus", "ingOkoBonus", ingOkoBonus),
  // MC-RATES-02
  official("inbank-lokata-bankowa", "inbank", "deposit", "https://inbank.pl/lokaty/lokata-bankowa", "inbankLokata", inbankLokata),
  official("scb-lokata-nowe-srodki", "santander-consumer-bank", "deposit", "https://www.santanderconsumer.pl/oszczednosci/lokaty-przez-internet", "scbLokataNoweSrodki", scbLokataNoweSrodki),
  official("bnp-lokata-nowe-srodki", "bnp-paribas", "deposit", "https://www.bnpparibas.pl/klienci-indywidualni/oszczednosci-i-inwestycje/lokata-na-nowe-srodki", "bnpLokataNoweSrodki", bnpLokataNoweSrodki),
  official("pko-lokata-nowe-srodki", "pko-bank-polski", "deposit", "https://www.pkobp.pl/klient-indywidualny/oszczedzanie-inwestycje/lokata-na-nowe-srodki", "pkoLokataNoweSrodki", pkoLokataNoweSrodki),
  official("pocztowy-lokaty", "bank-pocztowy", "deposit", "https://www.pocztowy.pl/indywidualni/inwestycje-i-oszczednosci/lokaty-terminowe", "pocztowyLokaty", pocztowyLokaty),
  official("alior-konto-max", "alior-bank", "savings", "https://www.aliorbank.pl/klienci-indywidualni/oszczednosci/konto-max-oszczednosciowe.html", "aliorKontoMax", aliorKontoMax),
  official("velo-konto-oszczednosciowe", "velobank", "savings", "https://www.velobank.pl/klienci-indywidualni/oszczednosci/konto-oszczednosciowe.html", "veloKonto", veloKonto),
  official("pko-konto-oszczednosciowe-plus", "pko-bank-polski", "savings", "https://www.pkobp.pl/klient-indywidualny/konta/konto-oszczednosciowe", "pkoKontoPlus", pkoKontoPlus),
  official("pekao-konto-oszczednosciowe", "bank-pekao", "savings", "https://www.pekao.com.pl/klient-indywidualny/oszczedzam-i-inwestuje/programy-oszczednosciowe/konto-oszczednosciowe.html", "pekaoKonto", pekaoKonto),
  official("millennium-konto-profit", "bank-millennium", "savings", "https://www.bankmillennium.pl/klienci-indywidualni/produkty-oszczednosciowe/rachunki-oszczednosciowe/konto-oszczednosciowe-profit", "millenniumProfit", millenniumProfit),
  secondary("rankomat-savings", "savings", "https://rankomat.pl/finanse/poradniki/ranking-kont-oszczednosciowych-bez-konta-osobistego/", "rankingOffers", rankingOffers("savings")),
  secondary("rankomat-deposits-12m", "deposit", "https://rankomat.pl/finanse/poradniki/ranking-lokat-na-12-miesiecy/", "rankingOffers", rankingOffers("deposit"), { termMonths: 12 }),
  secondary("totalmoney-cash-loans", "loan", "https://www.totalmoney.pl/kredyty_gotowkowe", "loanRanking", loanRanking("loan-cash")),
  secondary("totalmoney-mortgages", "loan", "https://www.totalmoney.pl/kredyty_hipoteczne", "loanRanking", loanRanking("loan-mortgage")),
];
/** Adapters by name (tests and the coverage report). */
export const ADAPTERS = { toyotaDeposit, toyotaIndexed, vwPlusKonto, ingOkoBonus, inbankLokata, scbLokataNoweSrodki, bnpLokataNoweSrodki, pkoLokataNoweSrodki,
  pocztowyLokaty, aliorKontoMax, veloKonto, pkoKontoPlus, pekaoKonto, millenniumProfit, rankingOffers, loanRanking };
