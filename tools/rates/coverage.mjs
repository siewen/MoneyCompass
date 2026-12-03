// Banking coverage report (MC-RATES-02): one CSV row per institution of the registry (tools/rates/registry.mjs), combined with the
// sources (sources.mjs) and a published dataset. It reports what was collected; it does not contact any website.
//   node tools/rates/coverage.mjs [dataset.json] [at-ISO]   > coverage.csv
// `at` (default: the dataset's GeneratedAt) is the clock used for "comparable now" (docs/app/js/offers.js eligibility rules).
// Scope: the institutions in the registry, not every bank in Poland (see the registry's header).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { INSTITUTIONS } from "./registry.mjs";
import { SOURCES } from "./sources.mjs";
import { eligibility } from "../../docs/app/js/offers.js";

export function coverage(dataset, at = Date.parse(dataset.GeneratedAt)) {
  const offers = dataset.Offers || [], status = new Map((dataset.Sources || []).map(s => [s.Id, s]));
  return INSTITUTIONS.map(i => {
    const src = SOURCES.filter(s => s.institution === i.id), mine = offers.filter(o => o.BankId === i.id);
    const off = mine.filter(o => o.SourceClass === "official" && o.Verification === "verified"), sec = mine.filter(o => o.SourceClass === "secondary");
    const n = (l, t) => l.filter(o => (t === "loan" ? o.Type.startsWith("loan-") : o.Type === t)).length;
    const comparable = off.filter(o => eligibility(o, at).ok);
    return {
      institution_id: i.id, institution: i.name, kind: i.kind, official_website: i.website || "", status: i.status,
      official_sources: src.map(s => s.id).join(" "), source_results: src.map(s => s.id + "=" + (status.get(s.id)?.Status || "absent")).join(" "),
      categories: [...new Set(src.map(s => s.category))].join(" "),
      verified_savings: n(off, "savings"), verified_deposits: n(off, "deposit"), verified_loans: n(off, "loan"),
      comparable_savings: n(comparable, "savings"), comparable_deposits: n(comparable, "deposit"),
      secondary_records: sec.length, latest_verification: off.map(o => o.VerifiedAt).sort().at(-1) || "",
      limitations: [i.note, ...src.map(s => s.limitations).filter(Boolean)].filter(Boolean).join(" | "),
    };
  });
}

const cell = v => { const s = String(v ?? ""); return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
export const toCsv = rows => [Object.keys(rows[0]).join(","), ...rows.map(r => Object.values(r).map(cell).join(","))].join("\n") + "\n";

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const file = process.argv[2] || fileURLToPath(new URL("../../docs/app/rates.json", import.meta.url));
  const data = JSON.parse(readFileSync(file, "utf8"));
  process.stdout.write(toCsv(coverage(data, process.argv[3] ? Date.parse(process.argv[3]) : undefined)));
}
