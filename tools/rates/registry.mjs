// Polish banking institutions known to the rates collector (MC-RATES-02). The ONE place that says who an institution is: its id,
// current name, the names under which comparison sites list it, its official website and what MoneyCompass knows about its
// sources. The source list (sources.mjs) refers to institutions by id, the ranking parsers resolve names through `aliases`, and
// the coverage report (tools/rates/coverage.mjs) is built from this list and the published dataset.
//
// Scope (inventory of 2026-12-03): the priority institutions of the MC-RATES-02 brief and every institution that appears in the
// dataset. It is NOT a register of all banks in Poland: about 500 cooperative banks with regional offers, corporate-only and
// private-banking institutions are out of scope. `status` describes the outcome of the MC-RATES-02 investigation:
//   integrated   – at least one official source is collected
//   inaccessible – the official website refused automated access (HTTP 403 or a block page); never worked around
//   not-static   – the official product pages do not carry rates in their HTML (filled in by scripts); not collected
//   no-retail    – no consumer savings/deposit offer from this institution (sold, corporate-only, or brand discontinued)
//   not-attempted – listed for completeness; not investigated in MC-RATES-02
// `findings` (optional) records the outcome for a product category that has no source, e.g. loan pages that were examined.
export const INSTITUTIONS = [
  { id: "pko-bank-polski", name: "PKO Bank Polski", aliases: /pko/i, website: "https://www.pkobp.pl/", kind: "commercial bank", status: "integrated" },
  { id: "bank-pekao", name: "Bank Pekao", aliases: /pekao/i, website: "https://www.pekao.com.pl/", kind: "commercial bank", status: "integrated" },
  { id: "erste-bank-polska", name: "Erste Bank Polska", aliases: /erste|santander(?! consumer)/i, website: "https://www.erste.pl/", kind: "commercial bank", status: "not-static",
    note: "santander.pl redirects to erste.pl (Santander Bank Polska now trades as Erste Bank Polska); the deposit and savings pages load their rates with scripts, the HTML carries only banner texts",
    findings: { loan: "loan pages show only banner RRSO values without a nominal rate or the loan's terms; not integrated (no nominal rate is ever inferred)" } },
  { id: "ing-bank-slaski", name: "ING Bank Śląski", aliases: /\bING\b/, website: "https://www.ing.pl/", kind: "commercial bank", status: "integrated" },
  { id: "mbank", name: "mBank", aliases: /mbank/i, website: "https://www.mbank.pl/", kind: "commercial bank", status: "not-static",
    note: "the savings pages answer with a 225-byte script shell or 404 to a plain request; the rate page /pomoc/oprocentowanie/ links to documents without rates in its HTML; MC-RATES-02 Rev2: /pomoc/oprocentowanie/oferta-indywidualna/ (HTTP 200) links only archived 2012-2013 rate documents in its static HTML" },
  { id: "bank-millennium", name: "Bank Millennium", aliases: /millennium/i, website: "https://www.bankmillennium.pl/", kind: "commercial bank", status: "integrated" },
  { id: "bnp-paribas", name: "BNP Paribas Bank Polska", aliases: /bnp/i, website: "https://www.bnpparibas.pl/", kind: "commercial bank", status: "integrated" },
  { id: "alior-bank", name: "Alior Bank", aliases: /alior/i, website: "https://www.aliorbank.pl/", kind: "commercial bank", status: "integrated" },
  { id: "credit-agricole", name: "Credit Agricole Bank Polska", aliases: /credit agricole/i, website: "https://www.credit-agricole.pl/", kind: "commercial bank", status: "not-static",
    note: "the savings overview states headline rates (e.g. 'nawet 7%') but no product page with the full rate and conditions was found in the HTML; not collected" },
  { id: "citi-handlowy", name: "Citi Handlowy", aliases: /citi/i, website: "https://www.citibank.pl/", kind: "commercial bank", status: "no-retail",
    note: "citibank.pl redirects to the corporate site citihandlowy.pl/corporate; no consumer savings or deposit page found" },
  { id: "velobank", name: "VeloBank", aliases: /velo/i, website: "https://www.velobank.pl/", kind: "commercial bank", status: "integrated" },
  { id: "nest-bank", name: "Nest Bank", aliases: /nest/i, website: "https://nestbank.pl/", kind: "commercial bank", status: "not-static",
    note: "the home page carries no savings links in its HTML; the product addresses tried answer 404; MC-RATES-02 Rev2: the official rate table is a PDF (tabela oprocentowania, in force from 03.11.2026) with a tiered, condition-dependent savings rate; not integrated: the collector has no PDF parser and no tiered rate model" },
  { id: "bank-pocztowy", name: "Bank Pocztowy", aliases: /pocztowy/i, website: "https://www.pocztowy.pl/", kind: "commercial bank", status: "integrated",
    findings: { loan: "the official rate page (/indywidualni/oprocentowanie/) states a nominal rate, an RRSO and a representative example; not integrated: the app would rank a representative example as a comparable borrowing rate, which needs a qualified display first (brief §17)" } },
  { id: "bos-bank", name: "BOŚ Bank", aliases: /bo[sś] ?bank|ochrony środowiska/i, website: "https://www.bosbank.pl/", kind: "commercial bank", status: "inaccessible",
    note: "HTTP 403 to the collector's identified request; not retried, not worked around" },
  { id: "toyota-bank", name: "Toyota Bank", aliases: /toyota/i, website: "https://www.toyotabank.pl/", kind: "commercial bank (captive)", status: "integrated" },
  { id: "volkswagen-bank", name: "Volkswagen Bank", aliases: /volkswagen|vw ?bank|vwfs/i, website: "https://www.vwfs.pl/", kind: "branch of a foreign bank (captive)", status: "integrated" },
  { id: "santander-consumer-bank", name: "Santander Consumer Bank", aliases: /santander consumer/i, website: "https://www.santanderconsumer.pl/", kind: "commercial bank", status: "integrated" },
  { id: "plus-bank", name: "Plus Bank", aliases: /plus ?bank/i, website: "https://plusbank.pl/", kind: "commercial bank", status: "not-static",
    note: "the deposit page /oferta-dla-ciebie/lokaty carries no rate in its HTML (21 kB script shell)" },
  { id: "inbank", name: "Inbank", aliases: /inbank/i, website: "https://inbank.pl/", kind: "branch of a foreign bank (Estonia)", status: "integrated",
    note: "deposits are guaranteed by the Estonian fund (Tagatisfond), not by the Polish BFG, as the bank's page states" },
  { id: "raiffeisen-digital-bank", name: "Raiffeisen Digital Bank", aliases: /raiffeisen/i, website: "https://www.raiffeisendigital.pl/", kind: "branch of a foreign bank", status: "inaccessible",
    note: "answers with a block/challenge page to the collector's identified request; not worked around" },
  { id: "renault-bank", name: "Renault Bank (RCI Banque)", aliases: /renault|rci banque/i, website: "https://www.rcibank.pl/", kind: "branch of a foreign bank (captive)", status: "inaccessible",
    note: "network error at https://www.rcibank.pl/ (address may have changed); the correct official address was not established" },
  { id: "bff-banking-group", name: "BFF Banking Group (Facto)", aliases: /facto|bff/i, website: "https://www.bff.com/pl/", kind: "branch of a foreign bank", status: "inaccessible",
    note: "https://www.bff.com/pl/ answers 404; the official Polish deposit page was not established" },
  { id: "unicredit", name: "UniCredit", aliases: /unicredit/i, website: null, kind: "unknown", status: "not-attempted", note: "listed by a ranking site only; official Polish retail site not established" },
];
const BY_ID = new Map(INSTITUTIONS.map(i => [i.id, i]));
export const institution = id => { const i = BY_ID.get(id); if (!i) throw new Error("unknown institution " + id); return i; };
/** The institution a ranking site's name refers to, or null when the name matches no known institution (first match in list
 *  order). "Santander Consumer Bank" contains "Santander": Erste's alias excludes it with a lookahead, so it reaches its own entry. */
export function institutionOf(name) {
  const s = String(name || "");
  return INSTITUTIONS.find(i => i.aliases.test(s)) || null;
}
