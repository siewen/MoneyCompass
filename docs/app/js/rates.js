// Current rates. A daily job on GitHub writes rates.json (NBP, treasury bonds, bank offers), because a browser may not read
// those websites directly. Exchange rates also come straight from the NBP API.
// MC-RATES-01: bank offers arrive as schema-2 records (js/offers.js). Every screen gets its offers from here, and here they pass
// ONE eligibility gate: only verified, unexpired, complete offers whose verification is at most 72 hours old are compared, and
// only those verified within 36 hours count as "current". Freshness is recalculated from each offer's own verification time
// whenever it is read, so data from the browser's storage or the offline cache can never look newer than it is.
// There are no built-in example offers any more: without verified data, the app says so.
import { State, save, store, today } from "./core.js";
import { validateDataset, mergeOffers, eligibility, rateDays, SCHEMA_VERSION } from "./offers.js";

// Typical interest rates for new loans in Poland, to compare your loans with (checked by hand on the date shown with them; sources:
// finwire.pl – mortgages October 2026, totalmoney.pl – cash loans October/November 2026). Historical reference, not current offers.
export const LOAN_MARKET = {
  checked: "2026-11-01",
  mortgage: { rate: 5.75, note: "variable: index about 3.55–3.9% + margin about 1.8–2.2%; fixed about 6.2%" },
  cash: { rate: 7.8, note: "best cash loan offers about 7.6–8.8% (RRSO about 7.9–9.2%)" },
  car: { rate: 8.5, note: "about like cash loans" },
  card: { rate: null, note: "most cards charge the legal maximum: 2 × (NBP reference rate + 3.5%)" },
  links: { mortgage: "https://www.bankier.pl/kredyty-hipoteczne/porownaj-oferty", cash: "https://www.totalmoney.pl/ranking-kredytow-gotowkowych", car: "https://www.totalmoney.pl/ranking-kredytow-gotowkowych" },
};
/** Loan rankings (comparison sites): where loan offers are listed. MoneyCompass does not verify them with the banks. */
export const LOAN_RANKINGS = { mortgage: "https://www.totalmoney.pl/kredyty_hipoteczne", cash: "https://www.totalmoney.pl/kredyty_gotowkowe" };
/** The legal maximum interest in Poland: 2 × (reference rate + 3.5 percentage points). */
export const maxLegalRate = () => 2 * ((Rates.data.ReferenceRate || 3.75) + 3.5);

export const BOND_CODES = ["OTS", "ROR", "DOR", "TOS", "COI", "EDO", "ROS", "ROD"];
export const BONDS_WEBSITE = "https://www.obligacjeskarbowe.pl/";
/** Comparison sites that list more offers than MoneyCompass verifies (links only). */
export const SAVINGS_RANKING = "https://rankomat.pl/finanse/poradniki/ranking-kont-oszczednosciowych-bez-konta-osobistego/";
export const DEPOSITS_RANKING = "https://rankomat.pl/finanse/poradniki/ranking-lokat-na-12-miesiecy/";

function load() { try { return JSON.parse(store.get("mc-rates")) || {}; } catch { return {}; } }
const okNum = (v, lo, hi) => typeof v === "number" && Number.isFinite(v) && v > lo && v < hi;

/** What a screen needs from an eligible offer. MaxAmount 0 means "no limit" ONLY because the source says so (MaxAmountUnlimited);
 *  an unknown limit never gets here (eligibility excludes it). */
function view(o, e) {
  return {
    Id: o.Id, Bank: o.Bank, Name: o.Product, Type: o.Type, Rate: o.Rate, Rrso: o.Rrso ?? null, RateKind: o.RateKind, StandardRate: o.StandardRate ?? null,
    MaxAmount: o.MaxAmountUnlimited ? 0 : o.MaxAmount, MinAmount: o.MinAmount ?? null, TermMonths: o.TermMonths ?? null, PromoMonths: o.PromoMonths ?? null,
    Days: rateDays(o), Details: o.Conditions.join(" · "), Conditions: o.Conditions, ConditionsStatus: o.ConditionsStatus, Missing: o.Missing, Notes: o.Notes,
    ValidTo: o.ValidTo ?? null, NewCustomers: o.NewCustomers ?? null, NewFunds: o.NewFunds ?? null, AccountRequired: o.AccountRequired ?? null,
    Url: o.OfficialUrl, SourceUrl: o.SourceUrl, VerifiedAt: o.VerifiedAt, Status: e.status, Current: e.best, Caveats: e.caveats,
  };
}

export const Rates = {
  data: Object.assign({ Usd: 0, Eur: 0, ExchangeDate: null, ReferenceRate: 0, Bonds: [], Offers: [], OfferMeta: null, Updated: null }, load()),
  updating: false, failed: false, listeners: [],
  /** Last refresh attempt (ISO), whether the last download came from the offline copy, and why a dataset was refused. */
  lastAttempt: null, offline: false, problem: null,
  /** The clock used for freshness (tests replace it). */
  now: () => Date.now(),

  /** Every stored offer with its eligibility right now. */
  assessed() { const now = this.now(); return (Array.isArray(this.data.Offers) ? this.data.Offers : []).map(o => ({ o, e: eligibility(o, now) })); },
  eligible(type) { return this.assessed().filter(x => x.e.ok && x.o.Type === type).map(x => view(x.o, x.e)).sort((a, b) => b.Rate - a.Rate || (a.Id < b.Id ? -1 : 1)); },
  /** Verified savings accounts and deposits that may be compared (current or aging, complete, unexpired). */
  get savings() { return this.eligible("savings"); },
  get deposits() { return this.eligible("deposit"); },
  /** Offers that are stored but may not be compared, with the reason (shown as a count and a reason, never as current). */
  get excluded() { return this.assessed().filter(x => !x.e.ok).map(x => ({ Id: x.o.Id, Bank: x.o.Bank, Name: x.o.Product, Type: x.o.Type, Status: x.e.status, Reasons: x.e.reasons, Source: x.o.SourceClass, Rate: x.o.Rate, Url: x.o.OfficialUrl || null })); },
  /** Most recent successful verification among the comparable offers (ISO) or null. */
  get checked() { const v = [...this.savings, ...this.deposits].map(o => o.VerifiedAt).sort(); return v.length ? v[v.length - 1] : null; },
  /** Oldest verification among the comparable offers (ISO) or null: "verified between {oldest} and {newest}". */
  get checkedOldest() { const v = [...this.savings, ...this.deposits].map(o => o.VerifiedAt).sort(); return v[0] || null; },
  /** Verified loan offers that may be compared (cheapest RRSO first). None of today's sources can verify loans, so this is
   *  usually empty, and no refinancing comparison is made from unverified ranking data. */
  loanOffers(kind) {
    const t = kind === "mortgage" ? "loan-mortgage" : "loan-cash";
    return this.eligible(t).sort((a, b) => a.Rrso - b.Rrso || (a.Id < b.Id ? -1 : 1));
  },
  /** Loan offers listed by a ranking site (not verified): shown only as such, ranked on RRSO alone. */
  rankingLoans(kind) {
    const t = kind === "mortgage" ? "loan-mortgage" : "loan-cash";
    return (this.data.Offers || []).filter(o => o.Type === t && o.SourceClass === "secondary").sort((a, b) => a.Rrso - b.Rrso || (a.Id < b.Id ? -1 : 1));
  },
  get loansChecked() { const v = (this.data.Offers || []).filter(o => o.Type.startsWith("loan-")).map(o => o.RetrievedAt).sort(); return v.length ? v[v.length - 1] : null; },
  bond(code) { return this.data.Bonds?.find(b => b.Code === code)?.Rate; },
  /** The highest rate among offers verified within the current window; null when there is none (never an older offer). */
  bestOffer() { return [...this.savings, ...this.deposits].filter(o => o.Current).sort((a, b) => b.Rate - a.Rate)[0] || null; },
  /** The bank's own page for the offer (no generic or ranking fallback). */
  link(o) { return o.Url || ""; },
  /** Banks whose offers can be compared right now. */
  get bankCount() { return new Set([...this.savings, ...this.deposits].map(o => o.Bank)).size; },

  async refresh(force = false) {
    if (!State.data.Settings.OnlineRates || this.updating) return;
    // Throttle: at most one download an hour. A stored time that is unreadable or in the future (damaged storage, a changed
    // clock) does not block refreshing (MC-RATES-01 Rev2, R03).
    const age = Date.now() - Date.parse(this.data.Updated);
    if (!force && age >= 0 && age < 3600_000) { this.applyExchange(); return; }
    this.updating = true; this.lastAttempt = new Date().toISOString(); this.problem = null; this.notify();
    try { await this.download(); }
    catch (e) { this.failed = true; this.problem = this.problem || "refresh error: " + (e?.message || e); }   // never left "updating"
    finally { this.updating = false; this.applyExchange(); this.notify(); }
  },
  /** One refresh. Each component succeeds or fails on its own: the rates file (bank offers, bonds, reference rate) and the NBP
   *  exchange rates. `failed` describes the rates file (the bank offers): exchange rates that arrived do not make the offers
   *  look refreshed, and `Updated` moves only when the rates file was adopted (MC-RATES-01 Rev2). */
  async download() {
    let fileOk = false, exchangeOk = false;
    const [file, usd, eur] = await Promise.allSettled([
      fetch("rates.json?t=" + Date.now()).then(async r => { if (!r.ok) throw new Error("HTTP " + r.status); return { json: await r.json(), offline: r.headers.get("X-MC-Offline") === "1" }; }),
      fetch("https://api.nbp.pl/api/exchangerates/rates/a/usd/?format=json").then(r => r.json()),
      fetch("https://api.nbp.pl/api/exchangerates/rates/a/eur/?format=json").then(r => r.json()),
    ]);
    if (file.status === "fulfilled") {
      const f = file.value.json, v = validateDataset(f, this.now()), held = this.data.OfferMeta?.GeneratedAt;
      const heldMs = Date.parse(held), olderThanHeld = Number.isFinite(heldMs) && heldMs <= this.now() + 600_000 && Date.parse(f?.GeneratedAt) < heldMs;
      if (!v.ok) this.problem = v.problems.join("; ");                 // unsupported or broken: nothing from this file is used
      else if (olderThanHeld) this.problem = "the file is older than the offers already on this device";   // e.g. an old cached copy
      else {
        const m = mergeOffers(this.data.Offers, v);
        if (m.refused) this.problem = m.refused;                       // offers kept as they were; the market data below may still be used
        // Market data: each value only when it is plausible (RATES-016); otherwise the previous value stays.
        if (okNum(f.Usd, 0.5, 50) && okNum(f.Eur, 0.5, 50)) { this.data.Usd = f.Usd; this.data.Eur = f.Eur; if (f.ExchangeDate) this.data.ExchangeDate = f.ExchangeDate; }
        if (okNum(f.ReferenceRate, -0.01, 30)) { this.data.ReferenceRate = f.ReferenceRate; this.data.ReferenceSince = f.ReferenceSince || null; }
        if (Array.isArray(f.Bonds) && f.Bonds.length >= 4 && f.Bonds.every(b => BOND_CODES.includes(b?.Code) && okNum(b.Rate, 0, 30))) this.data.Bonds = f.Bonds;
        if (!m.refused) {
          // Offers: valid records of the new file; a record it sent broken keeps its previous version (own, older verification time).
          this.data.Offers = m.offers;
          this.data.OfferMeta = { SchemaVersion: SCHEMA_VERSION, GeneratedAt: f.GeneratedAt, Categories: f.Categories || {}, Rejected: v.rejected.length, Kept: m.kept,
            Sources: (f.Sources || []).map(s => ({ Id: s.Id, Category: s.Category, SourceClass: s.SourceClass, Status: s.Status, LastSuccessAt: s.LastSuccessAt ?? null, Url: s.Url })) };
          fileOk = true;
        }
        this.offline = !!file.value.offline;
      }
    } else if (file.reason instanceof SyntaxError) this.problem = "rates.json is not valid JSON";
    if (usd.status === "fulfilled" && eur.status === "fulfilled") {
      try {
        const u = usd.value.rates[0], e = eur.value.rates[0];
        if (okNum(u.mid, 0.5, 50) && okNum(e.mid, 0.5, 50)) { this.data.Usd = u.mid; this.data.Eur = e.mid; this.data.ExchangeDate = u.effectiveDate; this.data.ExchangeCheckedAt = new Date().toISOString(); exchangeOk = true; }
      } catch { /* keep the old */ }
    }
    if (fileOk) this.data.Updated = new Date().toISOString();
    if (fileOk || exchangeOk) store.set("mc-rates", JSON.stringify(this.data));
    this.failed = !fileOk; this.exchangeFailed = !exchangeOk;
  },
  applyExchange() {
    const s = State.data.Settings;
    if (!(this.data.Usd > 0) || !(this.data.Eur > 0)) return;
    // A rate that was never set (0) is always filled in; your own rates are only replaced with automatic rates on
    if (!s.AutoExchangeRates) { if (!(s.UsdToPln > 0) || !(s.EurToPln > 0)) { s.UsdToPln ||= this.data.Usd; s.EurToPln ||= this.data.Eur; save(); } return; }
    if (s.UsdToPln === this.data.Usd && s.EurToPln === this.data.Eur) return;
    s.UsdToPln = this.data.Usd; s.EurToPln = this.data.Eur; save();
  },
  notify() { this.listeners.forEach(f => f()); },
  /** A verified offer as an entry in Compare offers. A rate after the promotion that the bank does not state stays empty
   *  (null): it is never turned into 0% (RATES-007); the user is asked to enter it. */
  toCompare(o, amt) {
    return {
      Id: crypto.randomUUID ? crypto.randomUUID() : String(Math.random()),
      Name: o.Name ? `${o.Bank} – ${o.Name}` : o.Bank,
      Amount: o.MaxAmount > 0 ? Math.min(amt, o.MaxAmount) : amt,
      PromoRate: o.Rate, PromoLimit: o.MaxAmount || 0, PromoDays: Math.min(Math.max(o.Days || 365, 1), 365),
      StandardRate: o.StandardRate ?? null, PeriodDays: 365, ApplyTax: true,
      SourceUrl: o.Url || "", VerifiedAt: o.VerifiedAt || null,
    };
  },
};
export const todayIso = () => today().toISOString();
