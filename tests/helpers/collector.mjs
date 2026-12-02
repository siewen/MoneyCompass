// Runs an UNMODIFIED COPY of tools/update-rates.mjs in a throw-away directory with a closed test network.
// The repository's rates.json, the production collector and the workflow are never touched; no live website is contacted.
import { mkdtempSync, mkdirSync, copyFileSync, writeFileSync, readFileSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = fileURLToPath(new URL(".", import.meta.url));
const SOURCE = fileURLToPath(new URL("../../tools/update-rates.mjs", import.meta.url));
export const URLS = {
  usd: "https://api.nbp.pl/api/exchangerates/rates/a/usd/?format=json",
  eur: "https://api.nbp.pl/api/exchangerates/rates/a/eur/?format=json",
  ref: "https://static.nbp.pl/dane/stopy/stopy_procentowe.xml",
  bonds: "https://www.obligacjeskarbowe.pl/",
  savings: "https://rankomat.pl/finanse/rankingi/ranking-kont-oszczednosciowych/",
  deposits: "https://rankomat.pl/finanse/rankingi/ranking-lokat-na-12-miesiecy/",
  mortgages: "https://www.totalmoney.pl/kredyty_hipoteczne",
  cashLoans: "https://www.totalmoney.pl/kredyty_gotowkowe",
};
export const sha256 = f => createHash("sha256").update(readFileSync(f)).digest("hex");

/** @param fixtures map key(usd|eur|ref|bonds|savings|deposits|mortgages|cashLoans) -> {body,status?,throw?}; @param seed rates.json to start from */
export function runCollector(fixtures, seed = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mc-collector-"));
  try {
    mkdirSync(join(dir, "tools")); mkdirSync(join(dir, "docs", "app", ""), { recursive: true });
    copyFileSync(SOURCE, join(dir, "tools", "update-rates.mjs"));
    const out = join(dir, "docs", "app", "rates.json");
    writeFileSync(out, JSON.stringify(seed, null, 1) + "\n");
    const map = {}; for (const [k, v] of Object.entries(fixtures)) map[URLS[k]] = v;
    const fx = join(dir, "fixtures.json"), log = join(dir, "requests.log"); writeFileSync(fx, JSON.stringify(map)); writeFileSync(log, "");
    const r = spawnSync(process.execPath, ["--import", pathToFileURL(join(here, "fetch-stub.mjs")).href, join(dir, "tools", "update-rates.mjs")],
      { cwd: dir, encoding: "utf8", timeout: 60000, env: { ...process.env, MC_FETCH_FIXTURES: fx, MC_FETCH_LOG: log } });
    return { code: r.status, stdout: r.stdout, stderr: r.stderr, data: existsSync(out) ? JSON.parse(readFileSync(out, "utf8")) : null,
      seed, requests: readFileSync(log, "utf8").split("\n").filter(Boolean) };
  } finally { rmSync(dir, { recursive: true, force: true }); }
}

// ---- synthetic source documents (invented banks; NOT copies of third-party pages) ----
export const nbp = mid => ({ body: JSON.stringify({ rates: [{ mid, effectiveDate: "2026-12-01" }] }) });
export const refXml = (rate, since = "2026-01-01") => ({ body: `<?xml version="1.0"?><stopy><pozycja id="ref" oprocentowanie="${rate}" obowiazuje_od="${since}"/></stopy>` });
export const bondsPage = list => ({ body: "<html><body>" + list.map(([rate, code]) => `<div><span>${rate} %</span> Obligacje test <p>symbol: ${code}</p></div>`).join("\n") + "</body></html>" });
/** rows: [bank, product, rate, details] */
export const ranking = rows => ({ body: "<html><body><table>" + rows.map(([bank, name, rate, details, href], i) =>
  `<tr><td>${i + 1}.</td><td>${bank}</td><td>${name}</td><td>${rate} % ${details}</td><td>${href ? `<a href="${href}">Otwórz</a>` : "Otwórz"}</td></tr>`).join("\n") + "</table></body></html>" });
export const loansPage = rows => ({ body: "<html><body>" + rows.map(([bank, rrso, nominal, kind]) => `<div>${bank} <span>RRSO ${rrso}%</span> <span>oprocentowanie ${nominal}%</span> <span>${kind}</span></div>`).join("\n") + "</body></html>" });

export const SAVINGS6 = [["Alfa Bank", "Konto A", "5,00", "do 100 tys. zł · 3 miesiące"], ["Beta Bank", "Konto B", "4,80", "do 50 tys. zł · 90 dni"], ["Gamma Bank", "Konto G", "4,50", "do 200 tys. zł · 3 miesiące"],
  ["Delta Bank", "Konto D", "4,10", "do 80 tys. zł · 90 dni"], ["Epsilon Bank", "Konto E", "3,90", "do 30 tys. zł · 3 miesiące"], ["Zeta Bank", "Konto Z", "3,60", "do 60 tys. zł · 90 dni"]];
export const DEPOSITS6 = [["Alfa Bank", "Lokata A", "5,10", "1 000 - 100 000 zł · 12 miesięcy"], ["Beta Bank", "Lokata B", "4,90", "1 000 - 50 000 zł · 12 miesięcy"], ["Gamma Bank", "Lokata G", "4,60", "500 - 200 000 zł · 12 miesięcy"],
  ["Delta Bank", "Lokata D", "4,20", "1 000 - 80 000 zł · 12 miesięcy"], ["Epsilon Bank", "Lokata E", "4,00", "1 000 - 30 000 zł · 12 miesięcy"], ["Zeta Bank", "Lokata Z", "3,70", "1 000 - 60 000 zł · 12 miesięcy"]];
export const LOANS4 = [["PKO Bank Polski", "8,10", "7,50", "stałe"], ["mBank", "9,20", "8,60", "zmienne"], ["Bank Pekao", "10,00", "9,30", "stałe"], ["Santander", "9,90", "9,20", "zmienne"]];
export const allSources = (over = {}) => ({ usd: nbp(4.05), eur: nbp(4.30), ref: refXml("3,75"), bonds: bondsPage([["5,00", "OTS"], ["5,60", "ROR"], ["5,70", "DOR"], ["5,90", "TOS"], ["6,10", "COI"]]),
  savings: ranking(SAVINGS6), deposits: ranking(DEPOSITS6), mortgages: loansPage(LOANS4), cashLoans: loansPage(LOANS4.map(l => [l[0], (+l[1].replace(",", ".") + 6).toFixed(2).replace(".", ","), (+l[2].replace(",", ".") + 6).toFixed(2).replace(".", ","), l[3]])), ...over });
export const SEED = { Usd: 3.9, Eur: 4.2, ExchangeDate: "2026-11-01", ReferenceRate: 4, ReferenceSince: "2025-01-01", Bonds: [{ Code: "OTS", Rate: 1 }, { Code: "ROR", Rate: 2 }, { Code: "DOR", Rate: 3 }, { Code: "TOS", Rate: 4 }],
  SavingsOffers: [{ Url: "", Bank: "Old Bank", Name: "Old", Rate: 1, MaxAmount: 0, Days: 90, Details: "old" }], DepositOffers: [{ Url: "", Bank: "Old Bank", Name: "OldD", Rate: 1, MaxAmount: 0, Days: 365, Details: "old" }],
  OffersChecked: "2026-11-01T00:00:00.000Z", Updated: "2026-11-01T00:00:00.000Z" };
