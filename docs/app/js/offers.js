// Banking offers (MC-RATES-01): the one place that defines the offer schema, validates records and datasets, and decides
// freshness and comparison eligibility. Pure module (no DOM, no storage, no network): imported by the browser app
// (rates.js) and by the collector (tools/update-rates.mjs), so both apply exactly the same rules.
// Unknown stays null — never 0, never "unlimited", never a guessed duration or expiry.

export const SCHEMA_VERSION = 2;
/** Freshness policy: proposed engineering defaults (MC-QA-01 O-06), not an external standard. Change them here only. */
export const POLICY = Object.freeze({ currentHours: 36, agingHours: 72, futureSkewMinutes: 10, timeZone: "Europe/Warsaw" });

export const TYPES = ["savings", "deposit", "loan-cash", "loan-mortgage"];
/** Source classes, strongest first: official bank page / table / document; an authorised data provider; a comparison or ranking
 *  site (discovery only, never "verified"); historical or built-in example data. */
export const SOURCE_CLASSES = ["official", "provider", "secondary", "historical"];
/** verified = an official or provider source was retrieved and every critical field was parsed and validated in that run.
 *  secondary-only = seen only on a ranking site. conflicting = sources disagree on a critical field. unverified = the last
 *  verification attempt did not succeed and nothing earlier verified it. historical = example data with no verification. */
export const VERIFICATION = ["verified", "secondary-only", "conflicting", "unverified", "historical"];
export const RATE_KINDS = ["fixed", "variable", "promotional", "conditional"];
/** verified: the conditions were read from the source; partial: some were read, others may exist; unavailable: none could be read
 *  (never means "no conditions"); none-confirmed: the source states explicitly that there are no additional conditions. */
export const CONDITION_STATUS = ["verified", "partial", "unavailable", "none-confirmed"];
export const STATUSES = ["current", "aging", "stale", "expired", "unverified", "conflicting", "invalid"];

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/, DAY = /^\d{4}-\d{2}-\d{2}$/, SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const isIso = v => typeof v === "string" && ISO.test(v) && !Number.isNaN(Date.parse(v));
const isDay = v => typeof v === "string" && DAY.test(v) && new Date(v + "T00:00:00Z").toISOString().slice(0, 10) === v;
const fin = v => typeof v === "number" && Number.isFinite(v);
const https = v => { try { return new URL(v).protocol === "https:"; } catch { return false; } };
const nullOr = (v, ok) => v === null || ok(v);
const bool3 = v => v === null || v === true || v === false;

/** Stable identity: bank + product + type (+ term for deposits). Never the rate, so a changed rate keeps its identity. */
export const slug = s => String(s || "").normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/ł/g, "l").replace(/Ł/g, "L")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
export const offerId = (bankId, product, type, termMonths = null) => [slug(bankId), slug(product), type, termMonths ? termMonths + "m" : ""].filter(Boolean).join("-");

/** Calendar date (YYYY-MM-DD) in Poland for an instant, so that "valid until 18.12.2026" ends at midnight Warsaw time. */
export function warsawDate(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-CA", { timeZone: POLICY.timeZone, year: "numeric", month: "2-digit", day: "2-digit" })
    .formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}`;
}

/** Schema problems of one offer record (empty = structurally valid). Implausible values are problems, never corrected. */
export function validateOffer(o) {
  const p = [], loan = String(o?.Type || "").startsWith("loan-");
  if (!o || typeof o !== "object") return ["not an object"];
  if (!(typeof o.Id === "string" && SLUG.test(o.Id))) p.push("Id");
  if (!(typeof o.BankId === "string" && SLUG.test(o.BankId))) p.push("BankId");
  for (const k of ["Bank", "Product"]) if (!(typeof o[k] === "string" && o[k].trim().length > 1)) p.push(k);
  if (!TYPES.includes(o.Type)) p.push("Type");
  if (!(typeof o.Currency === "string" && /^[A-Z]{3}$/.test(o.Currency))) p.push("Currency");
  // A percentage must be a positive number below 100; anything else is a parsing error, not a rate.
  if (loan ? !nullOr(o.Rate, v => fin(v) && v > 0 && v < 100) : !(fin(o.Rate) && o.Rate > 0 && o.Rate < 100)) p.push("Rate");
  // Exceptional deposit rates are not dropped silently: they need a person to verify them (record quarantined with this reason).
  if (!loan && fin(o.Rate) && o.Rate > 15) p.push("Rate above 15% needs manual verification");
  if (loan && !(fin(o.Rrso) && o.Rrso > 0 && o.Rrso < 100)) p.push("Rrso");
  if (loan && fin(o.Rate) && fin(o.Rrso) && o.Rate > o.Rrso) p.push("Rate above Rrso");
  for (const k of ["StandardRate", "PromoRate"]) if (!nullOr(o[k] ?? null, v => fin(v) && v >= 0 && v < 100)) p.push(k);
  if (!nullOr(o.RateKind ?? null, v => RATE_KINDS.includes(v))) p.push("RateKind");
  for (const k of ["MinAmount", "MaxAmount"]) if (!nullOr(o[k] ?? null, v => fin(v) && v > 0)) p.push(k);
  if (fin(o.MinAmount) && fin(o.MaxAmount) && o.MinAmount > o.MaxAmount) p.push("MinAmount above MaxAmount");
  if (o.MaxAmountUnlimited === true && o.MaxAmount != null) p.push("MaxAmountUnlimited with a MaxAmount");
  if (!nullOr(o.TermMonths ?? null, v => Number.isInteger(v) && v >= 1 && v <= 120)) p.push("TermMonths");
  if (!nullOr(o.PromoMonths ?? null, v => Number.isInteger(v) && v >= 1 && v <= 60)) p.push("PromoMonths");
  for (const k of ["ValidFrom", "ValidTo"]) if (!nullOr(o[k] ?? null, isDay)) p.push(k);
  if (isDay(o.ValidFrom) && isDay(o.ValidTo) && o.ValidFrom > o.ValidTo) p.push("ValidFrom after ValidTo");
  for (const k of ["NewCustomers", "NewFunds", "AccountRequired"]) if (!bool3(o[k] ?? null)) p.push(k);
  if (!(Array.isArray(o.Conditions) && o.Conditions.every(c => typeof c === "string" && c.trim()))) p.push("Conditions");
  if (!CONDITION_STATUS.includes(o.ConditionsStatus)) p.push("ConditionsStatus");
  else if (o.ConditionsStatus === "none-confirmed" ? o.Conditions?.length : ["verified", "partial"].includes(o.ConditionsStatus) && !o.Conditions?.length) p.push("ConditionsStatus does not match Conditions");
  if (!nullOr(o.OfficialUrl ?? null, https)) p.push("OfficialUrl");
  if (!https(o.SourceUrl)) p.push("SourceUrl");
  if (!(typeof o.SourceId === "string" && SLUG.test(o.SourceId))) p.push("SourceId");
  if (!SOURCE_CLASSES.includes(o.SourceClass)) p.push("SourceClass");
  if (!VERIFICATION.includes(o.Verification)) p.push("Verification");
  if (!isIso(o.RetrievedAt)) p.push("RetrievedAt");
  if (!nullOr(o.VerifiedAt ?? null, isIso)) p.push("VerifiedAt");
  if (o.Verification === "verified") {
    if (!["official", "provider"].includes(o.SourceClass)) p.push("verified needs an official or provider source");
    if (!isIso(o.VerifiedAt)) p.push("verified needs VerifiedAt");
    if (!o.OfficialUrl) p.push("verified needs OfficialUrl");
  }
  if (o.SourceClass === "secondary" && o.Verification === "verified") p.push("a secondary source cannot verify");
  if (!(Array.isArray(o.Missing) && o.Missing.every(s => typeof s === "string"))) p.push("Missing");
  if (!(Array.isArray(o.Notes) && o.Notes.every(s => typeof s === "string"))) p.push("Notes");
  return p;
}

/** Freshness of one offer at instant `now` (ms). Expiry wins over a recent verification. */
export function freshness(o, now) {
  if (validateOffer(o).length) return "invalid";
  if (o.ValidTo && warsawDate(now) > o.ValidTo) return "expired";
  if (o.Verification === "conflicting") return "conflicting";
  if (o.Verification !== "verified" || !o.VerifiedAt) return "unverified";
  const v = Date.parse(o.VerifiedAt);
  if (v > now + POLICY.futureSkewMinutes * 60000) return "invalid";          // a verification "in the future" cannot be trusted
  const h = (now - v) / 3600000;
  return h <= POLICY.currentHours ? "current" : h <= POLICY.agingHours ? "aging" : "stale";
}

/** Fields a valid comparison needs. Missing ones exclude the offer (they are never filled in with assumptions). */
export function materialGaps(o) {
  const g = [];
  if (!o.RateKind) g.push("rate type");
  if (o.Type === "deposit" && !o.TermMonths) g.push("term");
  if (["promotional", "conditional"].includes(o.RateKind) && !o.PromoMonths && o.Type !== "deposit") g.push("promotion length");
  if (!o.Type.startsWith("loan-") && o.MaxAmount == null && o.MaxAmountUnlimited !== true) g.push("maximum amount");
  if (o.ConditionsStatus === "unavailable") g.push("conditions");
  if (!o.OfficialUrl) g.push("official link");
  return g;
}

/** The single comparison gate: only current or aging, complete offers may enter any comparison or optimisation.
 *  `best` is true only for current offers: aging offers are shown with a warning and never called "best" or "current". */
export function eligibility(o, now) {
  const status = freshness(o, now), reasons = [];
  if (!["current", "aging"].includes(status)) reasons.push(status);
  else reasons.push(...materialGaps(o).map(g => "missing " + g));
  const ok = reasons.length === 0;
  return { ok, status, best: ok && status === "current", reasons };
}

/** Validates a whole dataset. Returns the usable offers, the rejected ones with reasons, and dataset-level problems
 *  (an unsupported schema or an unreadable structure means nothing from the dataset may be used). */
export function validateDataset(d) {
  const problems = [];
  if (!d || typeof d !== "object" || Array.isArray(d)) return { ok: false, problems: ["not a JSON object"], offers: [], rejected: [] };
  if (d.SchemaVersion !== SCHEMA_VERSION) return { ok: false, problems: ["unsupported schema " + JSON.stringify(d.SchemaVersion ?? null)], offers: [], rejected: [] };
  if (!Array.isArray(d.Offers)) problems.push("Offers is not a list");
  if (!isIso(d.GeneratedAt)) problems.push("GeneratedAt");
  if (d.Categories && typeof d.Categories !== "object") problems.push("Categories");
  const offers = [], rejected = [], seen = new Set();
  for (const o of Array.isArray(d.Offers) ? d.Offers : []) {
    const p = validateOffer(o);
    if (!p.length && seen.has(o.Id)) p.push("duplicate Id");
    if (p.length) rejected.push({ Id: o?.Id ?? null, reasons: p }); else { seen.add(o.Id); offers.push(o); }
  }
  return { ok: problems.length === 0, problems, offers, rejected };
}

/** Days an offer's headline rate is paid, for the comparison: the deposit term, the promotion length, or the whole period
 *  for a non-promotional rate. Only called for eligible offers, so nothing here is guessed. */
export function rateDays(o, period = 365) {
  const m = o.Type === "deposit" ? o.TermMonths : o.PromoMonths;
  if (m) return Math.min(period, Math.round(m * 365 / 12));
  return period;
}
