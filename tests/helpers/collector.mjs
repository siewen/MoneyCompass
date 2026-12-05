// Runs an UNMODIFIED COPY of the rates collector (tools/update-rates.mjs, tools/rates/*, docs/app/js/offers.js) in a throw-away
// directory with a closed test network and a fixed clock. The repository's rates.json, the production collector and the workflow
// are never touched; no live website is contacted. MC-RATES-01: schema-2 collector with official and ranking sources.
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, existsSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { REVIEWS } from "../../tools/rates/reviews.mjs";

const here = fileURLToPath(new URL(".", import.meta.url));
const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const URLS = {
  usd: "https://api.nbp.pl/api/exchangerates/rates/a/usd/?format=json",
  eur: "https://api.nbp.pl/api/exchangerates/rates/a/eur/?format=json",
  ref: "https://static.nbp.pl/dane/stopy/stopy_procentowe.xml",
  bonds: "https://www.obligacjeskarbowe.pl/",
  toyotaPlus: "https://www.toyotabank.pl/lokata-plus",
  toyotaStandard: "https://www.toyotabank.pl/lokata-standard",
  toyotaIko: "https://www.toyotabank.pl/indeksowane-konto-oszczednosciowe",
  vw: "https://www.vwfs.pl/klienci-indywidualni/oszczednosci/rachunek-oszczednosciowy-4,5-bez-limitu.html",
  ing: "https://www.ing.pl/indywidualni/inwestycje-i-oszczednosci/otwarte-konto-oszczednosciowe-bonus",
  savings: "https://rankomat.pl/finanse/poradniki/ranking-kont-oszczednosciowych-bez-konta-osobistego/",
  deposits: "https://rankomat.pl/finanse/poradniki/ranking-lokat-na-12-miesiecy/",
  cashLoans: "https://www.totalmoney.pl/kredyty_gotowkowe",
  mortgages: "https://www.totalmoney.pl/kredyty_hipoteczne",
  // MC-RATES-02 official sources (keys = source ids)
  "inbank-lokata-bankowa": "https://inbank.pl/lokaty/lokata-bankowa",
  "scb-lokata-nowe-srodki": "https://www.santanderconsumer.pl/oszczednosci/lokaty-przez-internet",
  "bnp-lokata-nowe-srodki": "https://www.bnpparibas.pl/klienci-indywidualni/oszczednosci-i-inwestycje/lokata-na-nowe-srodki",
  "pko-lokata-nowe-srodki": "https://www.pkobp.pl/klient-indywidualny/oszczedzanie-inwestycje/lokata-na-nowe-srodki",
  "pocztowy-lokaty": "https://www.pocztowy.pl/indywidualni/inwestycje-i-oszczednosci/lokaty-terminowe",
  "alior-konto-max": "https://www.aliorbank.pl/klienci-indywidualni/oszczednosci/konto-max-oszczednosciowe.html",
  "velo-konto-oszczednosciowe": "https://www.velobank.pl/klienci-indywidualni/oszczednosci/konto-oszczednosciowe.html",
  "pko-konto-oszczednosciowe-plus": "https://www.pkobp.pl/klient-indywidualny/konta/konto-oszczednosciowe",
  "pekao-konto-oszczednosciowe": "https://www.pekao.com.pl/klient-indywidualny/oszczedzam-i-inwestuje/programy-oszczednosciowe/konto-oszczednosciowe.html",
  "millennium-konto-profit": "https://www.bankmillennium.pl/klienci-indywidualni/produkty-oszczednosciowe/rachunki-oszczednosciowe/konto-oszczednosciowe-profit",
};
/** MC-RATES-02 source ids served from MINIMIZED excerpts of the official pages retrieved on 2026-12-03 (tests/fixtures/rates/sources). */
export const MC02 = Object.keys(URLS).filter(k => k.includes("-"));
/** MC-RATES-02 Rev2: the official promotion rules (PDF) that tools/rates/reviews.mjs binds to sources by SHA-256; key "doc:<source id>[:n]". */
export const DOCS = Object.fromEntries(Object.entries(REVIEWS).flatMap(([id, r]) => r.documents.map((d, i) => ["doc:" + id + (i ? ":" + i : ""), d.url])));
Object.assign(URLS, DOCS);
/** SYNTHETIC stand-in for an official PDF: a PDF header and invented filler, not a bank document. Its SHA-256 differs from every
 *  reviewed one, so by default the collector treats each document as "changed since the review" (rules not applied). */
export const syntheticPdf = (tag = "") => ({ body: "%PDF-1.4\n% synthetic MoneyCompass test document " + tag + "\n" + "0".repeat(1200) + "\n%%EOF\n" });
export const sha256Of = s => createHash("sha256").update(s).digest("hex");
export const excerpt = id => ({ body: readFileSync(new URL("../fixtures/rates/sources/" + id + ".html", import.meta.url), "utf8") });
export const NOW = "2026-12-03T09:00:00.000Z";
export const sha256 = f => createHash("sha256").update(readFileSync(f)).digest("hex");

/** @param fixtures key -> {body,status?,throw?,hang?}; @param seed dataset to start from (object, string or null = no file);
 *  @param now fixed clock (ISO); @param env extra environment; @param append file (relative to the copy) -> code appended to THAT COPY
 *  only (MC-RATES-02: e.g. a registry entry switched off); the repository files are never changed.
 *  Returns the written dataset (or null), exit code, output and every requested URL. */
export function runCollector(fixtures, seed = {}, now = NOW, env = {}, append = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-collector-"));
  try {
    for (const d of ["tools/rates", "docs/app/js"]) mkdirSync(join(dir, d), { recursive: true });
    copyFileSync(join(ROOT, "tools/update-rates.mjs"), join(dir, "tools/update-rates.mjs"));
    copyFileSync(join(ROOT, "tools/validate-rates.mjs"), join(dir, "tools/validate-rates.mjs"));
    for (const f of readdirSync(join(ROOT, "tools/rates"))) copyFileSync(join(ROOT, "tools/rates", f), join(dir, "tools/rates", f));
    copyFileSync(join(ROOT, "docs/app/js/offers.js"), join(dir, "docs/app/js/offers.js"));
    for (const [rel, code] of Object.entries(append)) writeFileSync(join(dir, rel), readFileSync(join(dir, rel), "utf8") + "\n" + code + "\n");
    const out = join(dir, "docs", "app", "rates.json");
    if (seed !== null) writeFileSync(out, typeof seed === "string" ? seed : JSON.stringify(seed, null, 1) + "\n");
    const before = existsSync(out) ? readFileSync(out, "utf8") : null;
    const map = {}; for (const [k, v] of Object.entries(fixtures)) map[URLS[k] || k] = v;
    const fx = join(dir, "fixtures.json"), log = join(dir, "requests.log"); writeFileSync(fx, JSON.stringify(map)); writeFileSync(log, "");
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(join(here, "fetch-stub.mjs")).href, join(dir, "tools", "update-rates.mjs")],
      { cwd: dir, encoding: "utf8", timeout: 60000, env: { ...process.env, MC_FETCH_FIXTURES: fx, MC_FETCH_LOG: log, MC_RATES_NOW: now, MC_RATES_TIMEOUT_MS: "300", MC_RATES_BACKOFF_MS: "5", MC_RATES_HOST_GAP_MS: "5", GITHUB_STEP_SUMMARY: "", ...env } });
    const after = existsSync(out) ? readFileSync(out, "utf8") : null;
    let data = null; try { data = after ? JSON.parse(after) : null; } catch { data = "UNPARSABLE"; }
    const v = spawnSync(process.execPath, [join(dir, "tools", "validate-rates.mjs"), out], { encoding: "utf8" });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, data, raw: after, unchanged: before === after, tmpLeft: existsSync(out + ".tmp"), valid: v.status === 0, validation: v.stdout + v.stderr,
      seed, requests: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- SYNTHETIC source documents. Rates, limits and dates are INVENTED test values; the markup only reproduces the structure each
// ---- parser relies on (a table, a sentence). They are not copies of the banks' or ranking sites' pages.
export const nbp = mid => ({ body: JSON.stringify({ rates: [{ mid, effectiveDate: "2026-12-01" }] }) });
export const refXml = (rate, since = "2026-01-01") => ({ body: `<?xml version="1.0"?><stopy><pozycja id="ref" oprocentowanie="${rate}" obowiazuje_od="${since}"/></stopy>` });
export const bondsPage = list => ({ body: "<html><body>" + list.map(([rate, code]) => `<div><span>${rate} %</span> Obligacje test <p>symbol: ${code}</p></div>`).join("\n") + "</body></html>" + " ".repeat(200) });
const page = body => ({ body: `<html><head><title>Synthetic test page</title></head><body>${body}</body></html>` + "<!--" + " ".repeat(300) + "-->" });
/** Toyota-style deposit page: a term header row and one rate row. */
export const toyotaDepositPage = ({ product = "Lokata Plus", months = [1, 3, 6, 12], rates = ["3,10", "3,20", "3,30", "3,40"], header = "Okres (w miesiącach)", fixedInTable = true,
  limit = "Na lokatę możesz wpłacić od 2 do 100 tys. zł", rule = "Lokata dostępna dla posiadaczy dowolnego konta w Toyota Bank.", since = "" } = {}) => page(`<h1>${product}</h1>
  <p>${limit}</p><p>${rule}</p><table class="table"><tbody>${fixedInTable ? `<tr><td>${product}</td><td colspan="7">Oprocentowanie (stałe)</td></tr>` : ""}
  <tr><td>${header}</td>${months.map(m => `<td>${m}</td>`).join("")}</tr><tr><td>od 2 000 zł</td>${rates.map(r => `<td>${r}%</td>`).join("")}</tr></tbody></table>${since}`);
export const toyotaIkoPage = ({ rate = "3,40", limit = "400 000", above = "0,40" } = {}) => page(`<h1>Indeksowane Konto Oszczędnościowe</h1>
  <p>Rachunek jest prosty: ${rate} % WIBOR 3M do kwoty ${limit} zł ${above} % WIBOR 3M - 3,00% powyżej kwoty ${limit} zł</p><p>Oprocentowanie obliczone wg stawki WIBOR 3M z dnia 29.09.2026 r.</p>`);
export const vwPage = ({ rate = "4,1", months = "3", until = "18.12.2026", unlimited = true } = {}) => page(`<h1>Plus Konto Oszczędnościowe ${rate}% w skali roku</h1>
  <p>Oferta dostępna dla nowych klientów, którzy przy otwarciu konta wyrażą zgody marketingowe.</p><p>Podwyższone oprocentowanie obowiązuje od dnia zawarcia umowy przez ${months} pełne miesiące kalendarzowe.</p>
  ${unlimited ? "<p>bez limitu kwoty</p>" : ""}<p>Obowiązuje miesięczna kapitalizacja odsetek.</p><p>Oferta dla nowych klientów, ważna do ${until}r.</p>`);
export const ingPage = ({ hi = "4,2", lo = "3,2", limit = "300", months = "3", std = "0,4" } = {}) => page(`<h1>Otwarte Konto Oszczędnościowe Bonus</h1>
  <p>Spełnij wszystkie warunki i zyskaj ${hi}% na OKO Bonus Jeśli nie spełnisz dodatkowych warunków otrzymasz ${lo}% Oferta specjalna na Nowe środki do ${limit} tys. zł przez ${months} miesiące od założenia OKO Bonus</p>
  <p>Aby skorzystać z oprocentowania ${hi}% Wpłać Nowe środki i zapłać kartą 15 razy Aby skorzystać z oprocentowania ${lo}% Wpłać Nowe środki</p><p>Oprocentowanie ${std}% Standardowe oprocentowanie dla pozostałych środków.</p>`);
/** rows: [bank, product, rate, details, href] (ranking table, synthetic banks) */
export const ranking = rows => page("<table>" + rows.map(([bank, name, rate, details, href], i) =>
  `<tr><td>${i + 1}.</td><td>${bank}</td><td>${name}</td><td>${rate} % ${details}</td><td>${href ? `<a href="${href}">Otwórz</a>` : "Otwórz"}</td></tr>`).join("\n") + "</table>");
/** Loan ranking: the bank name only in a logo's alt text, then nominal rate and RRSO. rows: [bank, rrso, nominal, kind] */
export const loansPage = (rows, kind = "gotówkowy") => page(rows.map(([bank, rrso, nominal, fixed]) =>
  `<div><img src="x.png" alt="Kredyt ${kind} ${bank}"><span>Oprocentowanie: </span><span>${nominal} %</span> <span>RRSO: </span><span>${rrso} %</span> <span>${fixed || ""}</span></div>`).join("\n"));

export const SAVINGS6 = [["Alfa Bank", "Konto A", "5,00", "do 100 tys. zł · 3 miesiące"], ["Beta Bank", "Konto B", "4,80", "do 50 tys. zł · 90 dni"], ["Gamma Bank", "Konto G", "4,50", "do 200 tys. zł · 3 miesiące"],
  ["Delta Bank", "Konto D", "4,10", "do 80 tys. zł · 90 dni"], ["Epsilon Bank", "Konto E", "3,90", "do 30 tys. zł · 3 miesiące"], ["Zeta Bank", "Konto Z", "3,60", "do 60 tys. zł · 90 dni"]];
export const DEPOSITS6 = [["Alfa Bank", "Lokata A", "5,10", "1 000 - 100 000 zł · 12 miesięcy"], ["Beta Bank", "Lokata B", "4,90", "1 000 - 50 000 zł · 12 miesięcy"], ["Gamma Bank", "Lokata G", "4,60", "500 - 200 000 zł · 12 miesięcy"],
  ["Delta Bank", "Lokata D", "4,20", "1 000 - 80 000 zł · 12 miesięcy"], ["Epsilon Bank", "Lokata E", "4,00", "1 000 - 30 000 zł · 12 miesięcy"], ["Zeta Bank", "Lokata Z", "3,70", "1 000 - 60 000 zł · 12 miesięcy"]];
export const LOANS4 = [["PKO Bank Polski", "8,10", "7,50", "stałe"], ["mBank", "9,20", "8,60", "zmienne"], ["Bank Pekao", "10,00", "9,30", "stałe"], ["Santander", "9,90", "9,20", "zmienne"]];
export const OFFICIAL = { toyotaPlus: toyotaDepositPage(), toyotaStandard: toyotaDepositPage({ product: "Lokata Standard", header: "Miesiące", fixedInTable: false, rates: ["3,00", "3,10", "3,20", "3,30"],
  limit: "Na jedną lokatę możesz wpłacić od 2 000 zł do 100 000 zł.", rule: "Założenie Lokaty Standard nie wymaga posiadania konta.", since: "<p>Oprocentowanie jest stałe i obowiązuje od 16 października 2026 r.</p>" }),
  toyotaIko: toyotaIkoPage(), vw: vwPage(), ing: ingPage(), ...Object.fromEntries(MC02.map(id => [id, excerpt(id)])),
  ...Object.fromEntries(Object.keys(DOCS).map(k => [k, syntheticPdf(k)])) };
export const allSources = (over = {}) => ({ usd: nbp(4.05), eur: nbp(4.30), ref: refXml("3,75"), bonds: bondsPage([["5,00", "OTS"], ["5,60", "ROR"], ["5,70", "DOR"], ["5,90", "TOS"], ["6,10", "COI"]]),
  ...OFFICIAL, savings: ranking(SAVINGS6), deposits: ranking(DEPOSITS6), cashLoans: loansPage(LOANS4), mortgages: loansPage(LOANS4.map(l => [l[0], l[1], l[2], l[3]]), "hipoteczny"), ...over });
export const down = { throw: "ECONNRESET" };
export const allDown = () => Object.fromEntries(Object.keys(URLS).map(k => [k, down]));
/** A legacy (schema 1) dataset like the one published before MC-RATES-01. */
export const SEED = { Usd: 3.9, Eur: 4.2, ExchangeDate: "2026-11-01", ReferenceRate: 4, ReferenceSince: "2025-01-01", Bonds: [{ Code: "OTS", Rate: 1 }, { Code: "ROR", Rate: 2 }, { Code: "DOR", Rate: 3 }, { Code: "TOS", Rate: 4 }],
  SavingsOffers: [{ Url: "", Bank: "Old Bank", Name: "Old", Rate: 1, MaxAmount: 0, Days: 90, Details: "old" }], DepositOffers: [{ Url: "", Bank: "Old Bank", Name: "OldD", Rate: 1, MaxAmount: 0, Days: 365, Details: "old" }],
  OffersChecked: "2026-11-01T00:00:00.000Z", Updated: "2026-11-01T00:00:00.000Z" };
/** A schema-2 dataset produced by one full successful run at `at`. */
export const seeded = (at = "2026-12-02T09:00:00.000Z", over = {}) => { const r = runCollector(allSources(over), SEED, at); if (r.code !== 0) throw new Error("seed run failed: " + r.stderr + r.stdout); return r.data; };
