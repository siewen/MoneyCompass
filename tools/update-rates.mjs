// Downloads the public rates for the MoneyCompass web app and writes docs/app/rates.json (schema 2, MC-RATES-01).
// Runs on GitHub (.github/workflows/rates.yml) and locally:  node tools/update-rates.mjs
//   MC_RATES_OUT=<file>   write somewhere else (local checks; the repository file is then untouched)
//   MC_RATES_NOW=<ISO>    fixed clock (deterministic tests only)
// Exchange rates, the NBP reference rate and treasury bonds are public market data. Bank offers come from the sources in
// tools/rates/sources.mjs: official bank pages are the authority; ranking sites are kept only as unverified discovery data.
// The candidate dataset is validated before it replaces the published file, and it is replaced atomically.
import { writeFileSync, readFileSync, existsSync, renameSync, appendFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { retrieve, pool } from "./rates/fetch.mjs";
import { SOURCES, SourceError } from "./rates/sources.mjs";
import { buildOffers, assemble } from "./rates/publish.mjs";
import { checkDocuments, applyReview } from "./rates/reviews.mjs";
import { warsawDate } from "../docs/app/js/offers.js";

const OUT = process.env.MC_RATES_OUT || fileURLToPath(new URL("../docs/app/rates.json", import.meta.url));
const NOW = process.env.MC_RATES_NOW || new Date().toISOString();
//   MC_RATES_ONLY=<ids>   refresh only these sources / institutions / categories ("market" for the market data); the others keep
//                         their published records and verification times (MC-RATES-02)
const ONLY = process.env.MC_RATES_ONLY ? process.env.MC_RATES_ONLY.split(",").map(s => s.trim()).filter(Boolean) : null;
const decode = s => s.replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/&#x([0-9a-f]+);/gi, (m, n) => String.fromCharCode(parseInt(n, 16)));
const num = s => { const v = parseFloat(String(s ?? "").replace(",", ".")); return Number.isFinite(v) ? v : null; };
let old = {};
try { old = existsSync(OUT) ? JSON.parse(readFileSync(OUT, "utf8")) : {}; } catch (e) { console.log("previous dataset unreadable, starting empty:", e.message); }

const BOND_CODES = ["OTS", "ROR", "DOR", "TOS", "COI", "EDO", "ROS", "ROD"];
function parseBonds(html) {
  let text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ");
  text = decode(text.replace(/<[^>]+>/g, " ")).replace(/\s+/g, " ");
  const find = re => {
    const found = [];
    for (const m of text.matchAll(re)) {
      const code = m[2].toUpperCase();
      if (!BOND_CODES.includes(code) || found.some(b => b.Code === code)) continue;
      const rate = num(m[1]);
      if (rate > 0 && rate < 30) found.push({ Code: code, Rate: rate });
    }
    return found;
  };
  let f = find(/(\d{1,2}[,.]\d{1,2})\s?%\s{0,5}Obligacje.{0,900}?symbol:?\s*([A-Za-z]{3})/gis);
  if (f.length < 4) f = find(/(\d{1,2}[,.]\d{1,2})\s?%(?:(?!\d{1,2}[,.]\d{1,2}\s?%).){0,900}?symbol:?\s*([A-Za-z]{3})/gis);
  return f.sort((a, b) => BOND_CODES.indexOf(a.Code) - BOND_CODES.indexOf(b.Code));
}

// ---------------------------------------------------------------- market data (NBP, bonds): each part keeps its old value on failure
const MARKET = { usd: "https://api.nbp.pl/api/exchangerates/rates/a/usd/?format=json", eur: "https://api.nbp.pl/api/exchangerates/rates/a/eur/?format=json",
  ref: "https://static.nbp.pl/dane/stopy/stopy_procentowe.xml", bonds: "https://www.obligacjeskarbowe.pl/" };
const got = {};
if (!ONLY || ONLY.includes("market"))
  await Promise.all(Object.entries(MARKET).map(async ([k, u]) => { got[k] = await retrieve(u, { expect: k === "bonds" ? "html" : "data", minBytes: 20 }); }));
else for (const k of Object.keys(MARKET)) got[k] = { ok: false, text: "" };
const market = { Usd: old.Usd ?? null, Eur: old.Eur ?? null, ExchangeDate: old.ExchangeDate ?? null, ReferenceRate: old.ReferenceRate ?? null, ReferenceSince: old.ReferenceSince ?? null,
  Bonds: Array.isArray(old.Bonds) ? old.Bonds : [], MarketCheckedAt: old.MarketCheckedAt ?? null };
const marketOk = [];
try {
  const u = JSON.parse(got.usd.text).rates[0], e = JSON.parse(got.eur.text).rates[0];
  if (u.mid > 0.5 && u.mid < 50 && e.mid > 0.5 && e.mid < 50 && /^\d{4}-\d{2}-\d{2}$/.test(u.effectiveDate)) { market.Usd = u.mid; market.Eur = e.mid; market.ExchangeDate = u.effectiveDate; marketOk.push("fx"); }
} catch { /* keep */ }
try {
  const m = /<pozycja[^>]*id="ref"[^>]*>/i.exec(got.ref.text || "");
  const rr = m ? num(/oprocentowanie="([^"]+)"/.exec(m[0])?.[1]) : null;
  if (rr !== null && rr >= 0 && rr < 30) { market.ReferenceRate = rr; market.ReferenceSince = /obowiazuje_od="([^"]+)"/.exec(m[0])?.[1] || null; marketOk.push("reference rate"); }
} catch { /* keep */ }
try { const b = parseBonds(got.bonds.text || ""); if (b.length >= 4) { market.Bonds = b; marketOk.push("bonds"); } } catch { /* keep */ }
if (marketOk.length) market.MarketCheckedAt = NOW;

// ---------------------------------------------------------------- bank offers: every source on its own
// MC-RATES-02: bounded collection (fetch.mjs `pool`), sources switched off in the registry are not contacted, and a run can be
// limited to some sources (MC_RATES_ONLY = comma-separated source ids, institution ids or categories). A source that is not run
// keeps its records and its own verification times; nothing it published is marked as refreshed.
const results = await collect(SOURCES, ONLY);
async function collect(sources, only) {
  const picked = s => !only || only.includes(s.id) || only.includes(s.institution) || only.includes(s.category);
  return pool(sources, s => new URL(s.url).host, async source => {
    if (source.enabled === false) return { source, skipped: "disabled in the source registry" };
    if (!picked(source)) return { source, skipped: "not selected for this run" };
    const fetched = await retrieve(source.url);
    if (!fetched.ok) return { source, fetch: fetched };
    let offers;
    try { offers = source.parse(fetched.text, source); }
    catch (e) { return { source, fetch: fetched, parseError: { kind: e instanceof SourceError ? e.kind : "parser", message: e.message } }; }
    // MC-RATES-02 Rev2: reviewed official promotion rules complete the page's conditions only while the document is unchanged
    // (reviews.mjs); a changed or unreachable document leaves the records as the page states them and is reported here.
    if (!source.review) return { source, fetch: fetched, offers };
    const applied = applyReview(offers, source.review, await checkDocuments(source.review, retrieve, warsawDate(Date.parse(NOW))));
    return { source, fetch: fetched, offers: applied.offers, review: applied.problems.join("; ") || null };
  }, source => ({ source, fetch: { ok: false, kind: "timeout", status: null, error: "run deadline reached before this source was started", attempts: 0 } }));
}
const built = buildOffers(old, results, NOW);
const anyOk = marketOk.length > 0 || built.sources.some(s => s.Status === "ok");
// "Updated" = the last run in which anything was refreshed (RATES-004): a run in which every source failed does not move it.
market.Updated = anyOk ? NOW : old.Updated ?? null;
market.LastRunAt = NOW;

let dataset;
try { dataset = assemble(old, market, built, NOW); }
catch (e) { report(e.message); console.error("NOT PUBLISHED:", e.message); process.exit(2); }
const tmp = OUT + ".tmp";
writeFileSync(tmp, JSON.stringify(dataset, null, 1) + "\n");
JSON.parse(readFileSync(tmp, "utf8"));          // the bytes on disk parse back before they replace the published file
renameSync(tmp, OUT);
report(null);

function report(blocked) {
  const lines = [`## Rates run ${NOW}`, blocked ? `**Dataset NOT replaced:** ${blocked}` : `Dataset written (${built.offers.length} offers).`,
    `Market data refreshed: ${marketOk.join(", ") || "nothing (previous values kept)"}`, "", "| Source | Class | Status | Accepted | Rejected | Problem |", "|---|---|---|---|---|---|",
    ...built.sources.map(s => `| ${s.Id} | ${s.SourceClass} | ${s.Status} | ${s.Accepted} | ${s.Rejected} | ${s.Problem || ""} |`), "",
    "Verified offers by category (official sources, refreshed in this run): " + Object.entries(built.categories).map(([k, c]) => `${k} ${built.offers.filter(o => (o.Type === k || o.Type.startsWith(k)) && o.VerifiedAt === NOW).length} (${c.Status})`).join(", "),
    `Changes: ${Object.entries(built.changes.reduce((a, c) => (a[c.Change] = (a[c.Change] || 0) + 1, a), {})).map(([k, n]) => k + " " + n).join(", ") || "none"}; quarantined ${built.quarantine.length}`];
  console.log(lines.join("\n"));
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join("\n") + "\n");
}
