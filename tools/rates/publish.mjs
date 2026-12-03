// Builds the candidate banking dataset from this run's source results and the previous dataset (MC-RATES-01).
// Rules: a source that answered and parsed refreshes ONLY its own offers; a source that failed keeps its previous offers with
// their previous timestamps (never "re-verified" by someone else's success); every record is validated before it is published;
// rejected records are quarantined with a reason; an expired offer is not published; every change is logged.
import { SCHEMA_VERSION, validateOffer, validateDataset, warsawDate, POLICY } from "../../docs/app/js/offers.js";
import { missingOf, bankOf } from "./sources.mjs";

const CRITICAL = ["Rate", "Rrso", "RateKind", "StandardRate", "PromoRate", "MinAmount", "MaxAmount", "MaxAmountUnlimited", "TermMonths", "PromoMonths", "PromoDays", "ValidFrom", "ValidTo",
  "NewCustomers", "NewFunds", "AccountRequired", "Promotion", "Conditions", "ConditionsStatus", "OfficialUrl"];
const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
/** Fields on which two official records of the same product must agree (rate and material conditions, MC-RATES-01 Rev2 R04).
 *  A value stated by one source and not by the other also counts: the record would otherwise be completed from a guess. */
const CONFLICT_FIELDS = ["Rate", "Rrso", "RateKind", "StandardRate", "PromoRate", "MinAmount", "MaxAmount", "MaxAmountUnlimited", "TermMonths", "PromoMonths", "PromoDays", "ValidFrom", "ValidTo",
  "NewCustomers", "NewFunds", "AccountRequired", "Promotion", "Conditions"];
const norm = (k, v) => k === "Conditions" ? JSON.stringify((v || []).map(c => String(c).replace(/\s+/g, " ").trim().toLowerCase())) : JSON.stringify(v ?? null);
/** Fixed field order, so that the same content always produces the same bytes. */
const ORDER = ["Id", "BankId", "Bank", "Product", "Type", "Currency", "Rate", "Rrso", "RateKind", "StandardRate", "PromoRate", "MinAmount", "MaxAmount", "MaxAmountUnlimited", "TermMonths",
  "PromoMonths", "PromoDays", "ValidFrom", "ValidTo", "NewCustomers", "NewFunds", "AccountRequired", "Promotion", "Conditions", "ConditionsStatus", "OfficialUrl", "SourceUrl", "SourceId", "SourceClass",
  "RetrievedAt", "VerifiedAt", "Verification", "Missing", "Notes"];
const ordered = o => Object.fromEntries([...ORDER.filter(k => k in o).map(k => [k, o[k]]), ...Object.keys(o).filter(k => !ORDER.includes(k)).sort().map(k => [k, o[k]])]);

/**
 * @param previous   the dataset currently published (may be legacy or empty)
 * @param results    [{ source, fetch: {ok, kind, status, error, attempts}, offers?: [...], parseError?: {kind, message} }]
 * @param nowIso     this run's time (UTC ISO)
 */
export function buildOffers(previous, results, nowIso) {
  const now = Date.parse(nowIso), today = warsawDate(now);
  const prevOffers = previous?.SchemaVersion === SCHEMA_VERSION && Array.isArray(previous.Offers) ? previous.Offers : [];
  const prevBySource = new Map();
  for (const o of prevOffers) { if (!prevBySource.has(o.SourceId)) prevBySource.set(o.SourceId, []); prevBySource.get(o.SourceId).push(o); }
  const prevById = new Map(prevOffers.map(o => [o.Id, o]));
  const offers = [], changes = [], quarantine = [], sources = [], retained = new Map();

  for (const r of results) {
    const s = r.source;
    if (r.skipped) {
      // MC-RATES-02: a source not run in this run (switched off, or not selected for a partial run) keeps its records unchanged,
      // with their own verification times, and its last status; nothing marks it as attempted or refreshed now.
      const prevStatus = (previous?.Sources || []).find(x => x.Id === s.id);
      for (const o of prevBySource.get(s.id) || []) { offers.push(o); retained.set(o.SourceId + "|" + o.Id, "not refreshed in this run (" + r.skipped + ")"); }
      sources.push({ Id: s.id, Category: s.category, Url: s.url, SourceClass: s.sourceClass, AttemptedAt: prevStatus?.AttemptedAt ?? null, Attempts: 0,
        Status: "not-run", Problem: r.skipped, LastSuccessAt: prevStatus?.LastSuccessAt ?? null, Accepted: 0, Rejected: 0 });
      continue;
    }
    const ok = r.fetch.ok && !r.parseError && r.offers?.length > 0;
    const status = { Id: s.id, Category: s.category, Url: s.url, SourceClass: s.sourceClass, AttemptedAt: nowIso, Attempts: r.fetch.attempts ?? 1,
      Status: ok ? "ok" : "failed", Problem: ok ? (r.review ? "promotion rules not applied: " + r.review : null) : r.parseError ? `${r.parseError.kind}: ${r.parseError.message}` : `${r.fetch.kind}: ${r.fetch.error}`,
      LastSuccessAt: ok ? nowIso : (previous?.Sources || []).find(x => x.Id === s.id)?.LastSuccessAt ?? null, Accepted: 0, Rejected: 0 };
    if (!ok) {
      // Last-known-good: keep what this source published before, unchanged (its VerifiedAt does not move).
      for (const o of prevBySource.get(s.id) || []) { offers.push(o); retained.set(o.SourceId + "|" + o.Id, "source failed: " + status.Problem); }
      sources.push(status); continue;
    }
    const seen = new Set();
    for (const raw of r.offers) {
      const rec = { ...raw, Missing: missingOf(raw), RetrievedAt: nowIso,
        VerifiedAt: s.sourceClass === "official" || s.sourceClass === "provider" ? nowIso : null,
        Verification: s.sourceClass === "official" || s.sourceClass === "provider" ? "verified" : "secondary-only" };
      const problems = validateOffer(rec);
      if (!problems.length && seen.has(rec.Id)) problems.push("duplicate Id within the source");
      if (problems.length) {
        status.Rejected++; quarantine.push({ Id: rec.Id ?? null, SourceId: s.id, Reasons: problems, Rate: rec.Rate ?? null });
        // A product that this run could not read correctly keeps its last record from the same source, with its old timestamps.
        const old = (prevBySource.get(s.id) || []).find(o => o.Id === rec.Id);
        if (old && !seen.has(old.Id)) { offers.push(old); seen.add(old.Id); retained.set(old.SourceId + "|" + old.Id, "new record rejected: " + problems.join("; ")); }
        continue;
      }
      seen.add(rec.Id); status.Accepted++; offers.push(rec);
    }
    sources.push(status);
  }

  // Offers whose stated validity has ended are not published (RATES-002); the log says so.
  let list = offers.filter(o => { if (o.ValidTo && today > o.ValidTo) { changes.push({ Id: o.Id, Change: "expired", Reason: "valid until " + o.ValidTo }); return false; } return true; });

  // The same product from an official source and a ranking: the official record is kept; a disagreement on the rate is noted.
  // Rankings name products slightly differently ("Plus Konto" / "Plus Konto Oszczędnościowe"): same bank, type and term, and one
  // product name containing the other, is the same product. Two official records with the same Id but different rates
  // cannot both be right: both become "conflicting".
  const official = list.filter(o => o.SourceClass !== "secondary"), key = o => o.Id.slice(o.BankId.length + 1).replace(/-(savings|deposit|loan-cash|loan-mortgage)(-\d+m)?$/, "");
  const groupId = o => {
    if (o.SourceClass !== "secondary") return o.Id;
    const twin = official.find(x => x.BankId === o.BankId && x.Type === o.Type && (x.TermMonths ?? null) === (o.TermMonths ?? null) && (key(x).includes(key(o)) || key(o).includes(key(x))));
    return twin ? twin.Id : o.Id;
  };
  const byId = new Map();
  for (const o of list) { const g = groupId(o); if (!byId.has(g)) byId.set(g, []); byId.get(g).push(o); }
  list = [];
  for (const [id, group] of byId) {
    const off = group.filter(o => o.SourceClass === "official" || o.SourceClass === "provider").sort((a, b) => a.SourceId < b.SourceId ? -1 : a.SourceId > b.SourceId ? 1 : 0),
      sec = group.filter(o => o.SourceClass === "secondary");
    // MC-RATES-01 Rev2 (R04): official records of one product that disagree on the rate or on any material condition cannot both
    // be right, and choosing one (for example the higher rate) would be a guess. The product is QUARANTINED: no record of it is
    // published (so no duplicate id and nothing "verified"), each source's values are kept in the quarantine as evidence, and the
    // other products are published normally.
    const differ = off.length > 1 ? CONFLICT_FIELDS.filter(k => new Set(off.map(o => norm(k, o[k]))).size > 1) : [];
    if (differ.length) {
      for (const o of off) quarantine.push({ Id: id, SourceId: o.SourceId, Reasons: ["official sources disagree on: " + differ.join(", ")], Rate: o.Rate ?? null,
        Values: Object.fromEntries(differ.map(k => [k, o[k] ?? null])), SourceUrl: o.SourceUrl, RetrievedAt: o.RetrievedAt });
      changes.push({ Id: id, Change: "conflicting", Reason: "official sources disagree on: " + differ.join(", ") + " (" + off.map(o => o.SourceId).join(", ") + "); quarantined, not published" });
      for (const o of off) retained.delete(o.SourceId + "|" + o.Id);
      continue;
    }
    if (off.length) {
      const keep = { ...off[0] };
      for (const x of sec) if (x.Rate !== keep.Rate) keep.Notes = [...keep.Notes, `${x.SourceId} lists ${x.Rate}% (ranking; the official page prevails)`];
      list.push(keep);
      if (sec.length) changes.push({ Id: id, Change: "duplicate-dropped", Reason: sec.map(x => x.SourceId).join(", ") + " lists the same product" });
      continue;
    }
    list.push(sec[0]);
    if (sec.length > 1) changes.push({ Id: id, Change: "duplicate-dropped", Reason: "listed more than once" });
  }
  // Guard: whatever happened above, two records with one id never reach the dataset (it would be refused as a whole).
  const ids = list.map(o => o.Id), dupIds = new Set(ids.filter((x, i) => ids.indexOf(x) !== i));
  if (dupIds.size) {
    for (const o of list.filter(o => dupIds.has(o.Id))) quarantine.push({ Id: o.Id, SourceId: o.SourceId, Reasons: ["duplicate id after merging"], Rate: o.Rate ?? null });
    for (const id of dupIds) changes.push({ Id: id, Change: "conflicting", Reason: "duplicate id after merging; quarantined, not published" });
    list = list.filter(o => !dupIds.has(o.Id));
  }
  // Why each published record is what it is, compared with the previously published record of the same product.
  for (const o of list) {
    const rk = o.SourceId + "|" + o.Id; if (retained.has(rk)) { changes.push({ Id: o.Id, Change: "retained", Reason: retained.get(rk) }); continue; }
    const old = prevById.get(o.Id);
    if (!old) { changes.push({ Id: o.Id, Change: "new" }); continue; }
    const diff = [...CRITICAL, "SourceId"].filter(k => !same(old[k], o[k]));
    changes.push(diff.length ? { Id: o.Id, Change: "updated", Fields: diff, From: Object.fromEntries(diff.map(k => [k, old[k] ?? null])), To: Object.fromEntries(diff.map(k => [k, o[k] ?? null])) }
      : { Id: o.Id, Change: o.Verification === "verified" ? "reverified" : "seen-again" });
  }
  const logged = new Set(changes.map(c => c.Id));
  for (const o of prevOffers) if (!list.some(x => x.Id === o.Id) && !logged.has(o.Id)) changes.push({ Id: o.Id, Change: "withdrawn", Reason: "no longer listed by " + o.SourceId });
  list = list.map(ordered).sort((a, b) => a.Id < b.Id ? -1 : a.Id > b.Id ? 1 : 0);
  changes.sort((a, b) => a.Id < b.Id ? -1 : a.Id > b.Id ? 1 : a.Change < b.Change ? -1 : 1);

  // Category metadata: each category succeeds or fails on its own sources only.
  const categories = {};
  for (const cat of [...new Set(results.map(r => r.source.category))]) {
    const ss = sources.filter(s => s.Category === cat && s.Status !== "not-run");
    // A category none of whose sources ran keeps its previous metadata (it was not attempted in this run).
    if (!ss.length) { if (previous?.Categories?.[cat]) categories[cat] = previous.Categories[cat]; continue; }
    const okN = ss.filter(s => s.Status === "ok").length, offN = ss.filter(s => s.Status === "ok" && s.SourceClass !== "secondary").length;
    const prevCat = previous?.Categories?.[cat];
    categories[cat] = { AttemptedAt: nowIso, Status: okN === ss.length ? "ok" : okN ? "partial" : "failed", SourcesOk: okN, Sources: ss.length,
      LastSuccessAt: okN ? nowIso : prevCat?.LastSuccessAt ?? null, LastOfficialSuccessAt: offN ? nowIso : prevCat?.LastOfficialSuccessAt ?? null };
  }
  return { offers: list, changes, quarantine, sources, categories };
}

/** Assembles and validates the candidate dataset. Throws when it must not replace the published one. */
export function assemble(previous, market, built, nowIso) {
  const d = {
    SchemaVersion: SCHEMA_VERSION,
    GeneratedAt: nowIso,
    Policy: { CurrentHours: POLICY.currentHours, AgingHours: POLICY.agingHours, TimeZone: POLICY.timeZone },
    ...market,
    Categories: built.categories, Sources: built.sources, Offers: built.offers, Changes: built.changes, Quarantine: built.quarantine,
  };
  const v = validateDataset(d, Date.parse(nowIso));
  if (!v.ok) throw new Error("candidate dataset invalid: " + v.problems.join("; "));
  if (v.rejected.length) throw new Error("candidate dataset contains invalid offers: " + v.rejected.map(r => r.Id + " (" + r.reasons.join(", ") + ")").join("; "));
  const before = previous?.SchemaVersion === SCHEMA_VERSION ? (previous.Offers || []).length : (previous?.SavingsOffers?.length || 0) + (previous?.DepositOffers?.length || 0);
  if (before > 0 && d.Offers.length === 0) throw new Error("candidate dataset is unexpectedly empty (previous had " + before + " offers)");
  return d;
}
export { bankOf };
