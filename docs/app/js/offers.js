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
export const STATUSES = ["current", "aging", "stale", "expired", "not-yet-active", "unverified", "conflicting", "invalid"];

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
  // MC-RATES-02: a promotion the bank states in days ("przez 90 dni") is kept in days, never rounded to months (optional field).
  if (!nullOr(o.PromoDays ?? null, v => Number.isInteger(v) && v >= 1 && v <= 1830)) p.push("PromoDays");
  if (o.PromoMonths != null && o.PromoDays != null) p.push("PromoMonths and PromoDays both set");
  for (const k of ["ValidFrom", "ValidTo"]) if (!nullOr(o[k] ?? null, isDay)) p.push(k);
  if (isDay(o.ValidFrom) && isDay(o.ValidTo) && o.ValidFrom > o.ValidTo) p.push("ValidFrom after ValidTo");
  for (const k of ["NewCustomers", "NewFunds", "AccountRequired"]) if (!bool3(o[k] ?? null)) p.push(k);
  // MC-RATES-02 Rev2 (§2): optional; true = the source presents the offer as a promotion even though its rate is fixed or variable
  if (!bool3(o.Promotion ?? null)) p.push("Promotion");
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

/** Freshness of one offer at instant `now` (ms). The published validity wins over a recent verification.
 *  Both dates are calendar days in Poland and both are INCLUSIVE: the bank pages state "ważna do 18.12.2026" (valid up to and
 *  including 18 December) and "od 16.10.2026" (from 16 October), so an offer is available from 00:00 on ValidFrom until 24:00 on
 *  ValidTo, Warsaw time (MC-RATES-01 Rev2, R01). A missing date stays unknown and restricts nothing. */
export function freshness(o, now) {
  if (validateOffer(o).length) return "invalid";
  const day = warsawDate(now);
  if (o.ValidTo && day > o.ValidTo) return "expired";
  if (o.ValidFrom && day < o.ValidFrom) return "not-yet-active";                // published, but not available yet
  if (o.Verification === "conflicting") return "conflicting";
  if (o.Verification !== "verified" || !o.VerifiedAt) return "unverified";
  const v = Date.parse(o.VerifiedAt);
  if (v > now + POLICY.futureSkewMinutes * 60000) return "invalid";          // a verification "in the future" cannot be trusted
  const h = (now - v) / 3600000;
  return h <= POLICY.currentHours ? "current" : h <= POLICY.agingHours ? "aging" : "stale";
}

/** Information a valid comparison needs. Missing items EXCLUDE the offer from every comparison (they are never filled in with
 *  assumptions); the record itself is kept unchanged and listed as "not compared" with these reasons.
 *  MC-RATES-01 Rev2 (R02) – what is material:
 *  - always: the rate type, the deposit term, the maximum amount (or a stated "no limit"), readable conditions, the official link;
 *  - for a PROMOTIONAL or CONDITIONAL rate the conditions decide whether the advertised rate is paid at all, so also: conditions
 *    read completely (not "partial"), the promotion length, the rate after the promotion (savings), and who may get it
 *    (new customers only? new money only? an account needed?). An official page that leaves any of these open does not make the
 *    offer comparable. */
/** MC-RATES-02 Rev2 (§2): rate STABILITY (RateKind) and promotional ELIGIBILITY are separate questions. A fixed-rate deposit is
 *  still a promotion when only new money, only new customers, or only those who meet the offer's terms may get it: who may get
 *  the rate then decides whether it is paid at all, exactly as for a promotional rate. Such an offer is one whose RateKind is
 *  promotional/conditional, or whose source marks it as a promotion (Promotion: true), or that is limited to new funds or new
 *  customers. Loans are not affected (no promotional-eligibility rules for loans). */
export function promotionalTerms(o) {
  if (["promotional", "conditional"].includes(o.RateKind)) return true;
  return !String(o.Type || "").startsWith("loan-") && (o.Promotion === true || o.NewFunds === true || o.NewCustomers === true);
}

export function materialGaps(o) {
  const g = [], promo = ["promotional", "conditional"].includes(o.RateKind), terms = promotionalTerms(o);
  if (!o.RateKind) g.push("rate type");
  if (o.Type === "deposit" && !o.TermMonths) g.push("term");
  if (promo && !o.PromoMonths && !o.PromoDays && o.Type !== "deposit") g.push("promotion length");
  if (!o.Type.startsWith("loan-") && o.MaxAmount == null && o.MaxAmountUnlimited !== true) g.push("maximum amount");
  if (o.ConditionsStatus === "unavailable") g.push("conditions");
  if (!o.OfficialUrl) g.push("official link");
  if (terms) {
    // a fixed rate does not make incompletely read promotion terms harmless: the terms decide who is paid the rate (§2)
    if (o.ConditionsStatus === "partial") g.push(promo ? "complete conditions of the promotional rate" : "complete conditions of the promotion");
    if (promo && o.Type === "savings" && o.StandardRate == null) g.push("standard rate after the promotion");
    if (o.NewCustomers == null) g.push("new-customer requirement");
    if (o.NewFunds == null) g.push("new-funds requirement");
    if (o.AccountRequired == null) g.push("account requirement");
  }
  // MC-RATES-02 (brief §18): a fixed or variable rate is paid whatever else the page says, but only to customers who may open the
  // product at all. When the source establishes NOTHING about who may open it (no new-customer, new-funds or account requirement
  // known, conditions not read completely and no explicit "no additional conditions"), the offer is not compared: unknown
  // eligibility is never read as "available to everyone". One established fact is enough; the rest stay caveats shown with it.
  if (!terms && o.RateKind && !o.Type.startsWith("loan-") && o.NewCustomers == null && o.NewFunds == null && o.AccountRequired == null
    && !["verified", "none-confirmed"].includes(o.ConditionsStatus)) g.push("eligibility (who may open it)");
  return g;
}

/** Non-material gaps of a comparable offer: a fixed or variable rate that is paid whatever the remaining conditions are, but the
 *  page does not state everything about who may open it. The offer may be compared, always with these points shown next to it
 *  ("check on the bank's page"); they are never hidden and never assumed to be "no restriction". */
export function caveats(o) {
  const c = [];
  if (o.ConditionsStatus === "partial") c.push("complete conditions");
  if (o.NewCustomers == null) c.push("new-customer requirement");
  if (o.NewFunds == null) c.push("new-funds requirement");
  if (o.AccountRequired == null) c.push("account requirement");
  return c;
}

/** The single comparison gate: only current or aging offers without a material gap may enter any comparison or optimisation.
 *  `best` is true only for current offers: aging offers are shown with a warning and never called "best" or "current".
 *  `caveats` lists what a comparable offer leaves open (shown with it). */
export function eligibility(o, now) {
  const status = freshness(o, now), reasons = [];
  if (!["current", "aging"].includes(status)) reasons.push(status);
  else reasons.push(...materialGaps(o).map(g => "missing " + g));
  const ok = reasons.length === 0;
  return { ok, status, best: ok && status === "current", reasons, caveats: ok ? caveats(o) : [] };
}

/** Validates a whole dataset. Returns the usable offers, the rejected ones with reasons, and dataset-level problems
 *  (an unsupported schema or an unreadable structure means nothing from the dataset may be used). */
export function validateDataset(d, now = Date.now()) {
  const problems = [];
  if (!d || typeof d !== "object" || Array.isArray(d)) return { ok: false, problems: ["not a JSON object"], offers: [], rejected: [] };
  if (d.SchemaVersion !== SCHEMA_VERSION) return { ok: false, problems: ["unsupported schema " + JSON.stringify(d.SchemaVersion ?? null)], offers: [], rejected: [] };
  // Critical metadata (MC-RATES-01 Rev2, R03): a dataset that cannot say when it was made, or claims to come from the future,
  // cannot be ordered against the data already held, so nothing from it is used.
  if (!Array.isArray(d.Offers)) problems.push("Offers is not a list");
  if (!isIso(d.GeneratedAt)) problems.push("GeneratedAt");
  else if (Date.parse(d.GeneratedAt) > now + POLICY.futureSkewMinutes * 60000) problems.push("GeneratedAt in the future");
  if (d.Categories != null && (typeof d.Categories !== "object" || Array.isArray(d.Categories))) problems.push("Categories");
  if (d.Sources != null && !(Array.isArray(d.Sources) && d.Sources.every(s => s && typeof s === "object" && typeof s.Id === "string"))) problems.push("Sources");
  const offers = [], rejected = [], seen = new Set();
  for (const o of Array.isArray(d.Offers) ? d.Offers : []) {
    const p = validateOffer(o);
    if (!p.length && seen.has(o.Id)) p.push("duplicate Id");
    if (p.length) rejected.push({ Id: typeof o?.Id === "string" ? o.Id : null, reasons: p }); else { seen.add(o.Id); offers.push(o); }
  }
  // Records were sent but none is usable: a broken file, not a market without offers.
  if (rejected.length && !offers.length) problems.push("no valid offer record (" + rejected.length + " rejected)");
  return { ok: problems.length === 0, problems, offers, rejected };
}

/** MC-RATES-01 Rev2 (R03): the offers the app keeps after a VALID dataset arrived. `previous` = the records held so far.
 *  - a record the new file sends but that is invalid: the previously held record of the same product stays (last-known-good,
 *    with its own older verification time; it ages out by itself);
 *  - a product the new file no longer lists: withdrawn by the collector (which never publishes an unexpectedly empty file), dropped;
 *  - a file with no offers at all while offers are held: not a plausible market, so nothing is replaced (`refused`).
 *  Returns { offers, kept: [ids kept from before], refused: reason|null }. */
export function mergeOffers(previous, v) {
  const prev = (Array.isArray(previous) ? previous : []).filter(o => !validateOffer(o).length);
  if (!v.offers.length && prev.length) return { offers: prev, kept: prev.map(o => o.Id), refused: "the new file contains no offers" };
  const out = [...v.offers], have = new Set(out.map(o => o.Id)), kept = [];
  for (const r of v.rejected) {
    const old = r.Id && !have.has(r.Id) ? prev.find(o => o.Id === r.Id) : null;
    if (old) { out.push(old); have.add(old.Id); kept.push(old.Id); }
  }
  return { offers: out, kept, refused: null };
}

/** Days an offer's headline rate is paid, for the comparison: the deposit term, the promotion length, or the whole period
 *  for a non-promotional rate. Only called for eligible offers, so nothing here is guessed. */
export function rateDays(o, period = 365) {
  const m = o.Type === "deposit" ? o.TermMonths : o.PromoMonths;
  if (m) return Math.min(period, Math.round(m * 365 / 12));
  if (o.Type !== "deposit" && o.PromoDays) return Math.min(period, o.PromoDays);
  return period;
}
