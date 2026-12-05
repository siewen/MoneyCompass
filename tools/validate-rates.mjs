// Independent check of a rates dataset before it may be committed or published (MC-RATES-01).
// Usage: node tools/validate-rates.mjs [file]   (default docs/app/rates.json). Exit 0 = valid, 1 = invalid (reasons printed).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { validateDataset, freshness, SCHEMA_VERSION } from "../docs/app/js/offers.js";

const file = process.argv[2] || fileURLToPath(new URL("../docs/app/rates.json", import.meta.url));
const problems = [];
let d = null;
try { d = JSON.parse(readFileSync(file, "utf8")); } catch (e) { problems.push("not readable JSON: " + e.message); }
if (d) {
  const v = validateDataset(d);
  problems.push(...v.problems, ...v.rejected.map(r => `offer ${r.Id}: ${r.reasons.join(", ")}`));
  if (d.SchemaVersion === SCHEMA_VERSION) {
    for (const k of ["Usd", "Eur"]) if (d[k] !== null && !(d[k] > 0.5 && d[k] < 50)) problems.push(k + " out of range");
    if (d.ReferenceRate !== null && !(d.ReferenceRate >= 0 && d.ReferenceRate < 30)) problems.push("ReferenceRate out of range");
    if (!Array.isArray(d.Bonds) || d.Bonds.some(b => !(b.Rate > 0 && b.Rate < 30))) problems.push("Bonds");
    if (!Array.isArray(d.Sources) || !d.Categories) problems.push("Sources or Categories missing");
    const now = Date.parse(d.GeneratedAt);
    for (const o of v.offers) if (freshness(o, now) === "expired") problems.push(`offer ${o.Id} is already expired when published`);
    if (v.offers.some(o => o.SourceClass === "historical")) problems.push("historical example data must not be published as offers");
  }
}
if (problems.length) { console.error(`INVALID ${file}\n- ` + problems.join("\n- ")); process.exit(1); }
const by = d.Offers.reduce((a, o) => (a[o.Type + "/" + o.Verification] = (a[o.Type + "/" + o.Verification] || 0) + 1, a), {});
console.log(`VALID ${file}: schema ${d.SchemaVersion}, ${d.Offers.length} offers ${JSON.stringify(by)}, generated ${d.GeneratedAt}`);
