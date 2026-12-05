// Banking coverage report (MC-RATES-02, brief §30): one CSV row per investigated institution and product category, from the
// institution registry (tools/rates/registry.mjs), the source list (sources.mjs) and a published dataset. It reports what was
// collected; it contacts no website.
//   node tools/rates/coverage.mjs [dataset.json] [at-ISO]   > coverage.csv
// `at` (default: the dataset's GeneratedAt) is the clock for "currently valid" and "comparable" (docs/app/js/offers.js rules).
// Scope: the institutions in the registry, not every bank in Poland (see the registry's header). Counts are distinct records:
// a ranking record is never counted as verified, an expired or stale record never as valid.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { INSTITUTIONS } from "./registry.mjs";
import { SOURCES } from "./sources.mjs";
import { eligibility } from "../../docs/app/js/offers.js";

const CATEGORIES = ["savings", "deposit", "loan"];
const inCat = (o, c) => (c === "loan" ? o.Type.startsWith("loan-") : o.Type === c);
const ACCESS = { inaccessible: "refused or unreachable", "not-static": "reachable; no rates in the page HTML", "no-retail": "no consumer offer found", "not-attempted": "not attempted" };

/** Categories investigated for an institution: those with an official source, a recorded finding, a ranking record, and for an
 *  institution investigated without success, savings and deposits (what MC-RATES-02 looked for first). */
function categoriesOf(i, src, offers) {
  const c = new Set([...src.map(s => s.category), ...Object.keys(i.findings || {}), ...offers.map(o => (o.Type.startsWith("loan-") ? "loan" : o.Type))]);
  if (i.status !== "integrated" && i.status !== "not-attempted") { c.add("savings"); c.add("deposit"); }
  return CATEGORIES.filter(k => c.has(k));
}

export function coverage(dataset, at = Date.parse(dataset.GeneratedAt)) {
  const offers = dataset.Offers || [], status = new Map((dataset.Sources || []).map(s => [s.Id, s])), rows = [];
  for (const i of INSTITUTIONS) {
    const mine = offers.filter(o => o.BankId === i.id), allSrc = SOURCES.filter(s => s.institution === i.id);
    for (const cat of categoriesOf(i, allSrc, mine)) {
      const src = allSrc.filter(s => s.category === cat), recs = mine.filter(o => inCat(o, cat));
      const off = recs.filter(o => o.SourceClass === "official"), ver = off.filter(o => o.Verification === "verified");
      const ev = ver.map(o => eligibility(o, at)), valid = ev.filter(e => ["current", "aging"].includes(e.status));
      const st = src.map(s => status.get(s.id)), access = src.length
        ? st.map((x, k) => src[k].id + ": " + (!x ? "not in dataset" : x.Status === "ok" ? "ok" : x.Status === "not-run" ? "not run" : (x.Problem || "").split(":")[0])).join("; ")
        : ACCESS[i.status] || (i.status === "integrated" ? "no source in this category" : i.status);
      const parser = src.length ? st.map((x, k) => src[k].id + ": " + (!x ? "-" : x.Status === "ok" ? "ok" : /^structure|^parser/.test(x.Problem || "") ? "structure error" : "not reached")).join("; ") : "none";
      const reason = src.length ? "" : (i.findings?.[cat] || (i.status !== "integrated" ? i.note || i.status : "not investigated in MC-RATES-02"));
      rows.push({
        institution_id: i.id, institution: i.name, kind: i.kind, category: cat, status: i.status, official_website: i.website || "",
        official_source_url: src.map(s => s.url).join(" "), access_outcome: access, parser_status: parser,
        extracted_records: off.length, verified_records: ver.length, currently_valid_records: valid.length, comparable_records: ev.filter(e => e.ok).length,
        incomplete_records: valid.filter(e => !e.ok).length, secondary_only_records: recs.filter(o => o.SourceClass === "secondary").length,
        latest_verification: ver.map(o => o.VerifiedAt).sort().at(-1) || "",
        limitations: [...new Set(src.map(s => s.limitations).filter(Boolean)), ...(i.status === "integrated" && i.note ? [i.note] : [])].join(" | "),
        unsupported_reason: reason,
      });
    }
  }
  return rows;
}

const cell = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCsv = rows => [Object.keys(rows[0]).join(","), ...rows.map(r => Object.values(r).map(cell).join(","))].join("\n") + "\n";

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2] || fileURLToPath(new URL("../../docs/app/rates.json", import.meta.url));
  const data = JSON.parse(readFileSync(file, "utf8"));
  process.stdout.write(toCsv(coverage(data, process.argv[3] ? Date.parse(process.argv[3]) : undefined)));
}
