// MoneyCompass web: data, storage, translations, money maths and advice.
// The data shape is fixed: profile files saved earlier must keep opening.
import { TABLE } from "./lang-table.js";
import { EXTRA } from "./lang-extra.js";
import { NEW } from "./lang-new.js";
import { ADV } from "./lang-advisors.js";
import { openDb, closeDb, run, getOne, getEntries } from "./db.js";
import { TAX } from "./tax-rates.js";

// ---------------------------------------------------------------- storage helpers

const store = {
  get(key) { try { return localStorage.getItem(key); } catch { return null; } },
  set(key, value) { try { localStorage.setItem(key, value); return true; } catch { return false; } },
  remove(key) { try { localStorage.removeItem(key); } catch { /* ignore */ } },
  /** Like get(), but tells "nothing stored" ({ ok: true, value: null }) from "the browser refused to answer" ({ ok: false }). */
  read(key) { try { return { ok: true, value: localStorage.getItem(key) }; } catch (error) { return { ok: false, value: null, error }; } },
  /** Every stored key, or null when the browser refuses to list them. */
  keys() { try { const out = []; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k !== null) out.push(k); } return out; } catch { return null; } },
};
export { store };

export const uuid = () => (crypto.randomUUID ? crypto.randomUUID()
  : "xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx".replace(/[xy]/g, c => {
      const r = Math.random() * 16 | 0; return (c === "x" ? r : (r & 3 | 8)).toString(16);
    }));

// ---------------------------------------------------------------- dates (saved as "2026-10-31T00:00:00", local time, no zone)

export function today() { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), d.getDate()); }
/** A saved date ("2026-10-31T00:00:00", local calendar day, no zone) → Date. An EMPTY value means today (long-standing rule for
 *  optional dates). MC-CALC-01: a value that is not a real calendar date ("31.12.2026", "2026-02-31", "2026-13-01") is NOT replaced
 *  by today or rolled into the next month: it gives an invalid Date, which every comparison treats as "no date". */
export function parseDate(v) {
  if (!v) return today();
  if (v instanceof Date) return isNaN(v) ? new Date(NaN) : new Date(v.getFullYear(), v.getMonth(), v.getDate());
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/.exec(String(v).trim());
  if (!m) return new Date(NaN);
  const y = +m[1], mo = +m[2] - 1, day = +m[3], d = new Date(y, mo, day);
  return d.getFullYear() === y && d.getMonth() === mo && d.getDate() === day ? d : new Date(NaN);
}
/** Is this a real calendar date (empty counts as no)? */
export const validDate = v => !!v && !isNaN(parseDate(v));
const pad = n => String(n).padStart(2, "0");
const okDate = d => d instanceof Date && !isNaN(d);
/** Invalid dates are never written back as "NaN-NaN-NaN": they give "". */
export const isoDate = d => okDate(d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T00:00:00` : "";
export const inputDate = d => okDate(d) ? `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` : "";
export const fmtDate = d => { d = parseDate(d); return okDate(d) ? `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}` : "–"; };
export const monthStart = d => new Date(d.getFullYear(), d.getMonth(), 1);
export function addMonths(d, n) {
  // The 31st becomes the last day of a shorter month
  const y = d.getFullYear(), m = d.getMonth() + n;
  const last = new Date(y, m + 1, 0).getDate();
  return new Date(y, m, Math.min(d.getDate(), last));
}
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
export const sameDay = (a, b) => a.getTime() === b.getTime();

// ---------------------------------------------------------------- the data (same as Models.cs)

export function newSettings() {
  return {
    MonthlyEssentials: 0, YearlyCosts: 0, EmergencyMonths: 3, BufferPercent: 10, UsdToPln: 0, EurToPln: 0, Currency: "PLN",
    HelpButtonX: 0, HelpButtonY: 0, Language: "", AutoSaveProfile: true, CloseChoice: "", AskOnStart: true,
    MenuPosition: "top", ExportCharts: true, Design: "light", OnlineRates: true, OnlinePrices: false,
    LastUpdateCheck: null, AutoExchangeRates: true, LicenseKey: "", Modules: [], CardOrder: {},
    LayoutIncluded: true, FreeExportsUsed: 0, LastProfileSaved: null, ProfileName: "", ProfilePicture: "", GuideHidden: false, NewsHidden: false, HintsOff: false, HintsHidden: [],
  };
}
export function newData() {
  return { Incomes: [], Expenses: [], Holdings: [], Offers: [], Loans: [], Goals: [], Received: [],
           Transfers: [], Categories: [], Budgets: [], Recurring: [], Deleted: [], SavingsChecks: [], Investments: [], Settings: newSettings() };
}
/** Fills in anything missing (older profile files). */
export const COLLECTIONS = ["Incomes", "Expenses", "Holdings", "Offers", "Loans", "Goals", "Received", "Transfers", "Categories", "Budgets", "Recurring", "Deleted", "SavingsChecks", "Investments"];
// MC-DATA-01, DATA-015: JSON.parse makes "__proto__" an ordinary own key; Object.assign would then CHANGE THE PROTOTYPE of the result. Such keys are dropped.
function dropProtoKeys(v) {
  if (Array.isArray(v)) { for (const x of v) dropProtoKeys(x); return v; }
  if (v && typeof v === "object") {
    if (Object.prototype.hasOwnProperty.call(v, "__proto__")) delete v["__proto__"];
    for (const k of Object.keys(v)) dropProtoKeys(v[k]);
  }
  return v;
}
// MC-DATA-01, DATA-010: amounts and rates that arrive as text ("1200.50", "1 200,50") become numbers; values that are not numbers at all become 0, so that
// no total turns into NaN. Only these money and rate fields are touched (an Id that looks like a number stays text).
const NUMERIC = new Set(["Amount", "Rate", "RatePercent", "Remaining", "MonthlyPayment", "MonthlyLimit", "Target", "TargetAmount", "Saved", "SavedAmount", "Balance",
  "Price", "Quantity", "Units", "Fee", "StandardRate", "MaxAmount", "MinAmount", "Principal", "Interest", "Value", "Cost", "Original"]);
// MC-TECH-01 (L-12) and Rev2: a stored amount that is NOT a number (unreadable text, true/false, a list or object, "Infinity") is UNKNOWN. It is
// neither turned into 0 nor forgotten:
//  * the ORIGINAL value is kept, unchanged, in the entry's "Unreadable" record ({ <field>: <original> }) and saved with the profile;
//  * in memory the field holds NaN ("unknown"), so every total that depends on it is unknown as well and is shown as "–" (pln(), savingsRateText())
//    instead of a complete-looking figure: an unreadable expense can never make "left over" larger, an unreadable income never gives a savings rate.
//    Saved, the field is written as null (JSON has no NaN) next to its record; profiles of MC-TECH-01 Rev1 stored 0 there: both mean "still unknown";
//  * it stays unknown until the user enters a number for it (a form shows "?" in the field and saves nothing until a number is typed, or
//    "Correct amounts"). Only a saved number clears the record (profileJSON below drops it when the value is a number), so a correction to a genuine
//    0 is possible and is told apart from an unreadable value; a save that fails leaves the stored original and its record as they were.
// A genuine 0 has no record. An empty text ("") counts as an empty optional field (0), as before; a missing (undefined) or null field without a record
// is left as it is (missing optional information).
export const UNREADABLE = "Unreadable";
// The money settings follow the same rule; other number settings (help button position, exports used) keep the MC-TECH-01 rule (0, record kept).
const MONEY_SETTINGS = new Set(["MonthlyEssentials", "YearlyCosts", "EmergencyMonths", "BufferPercent", "UsdToPln", "EurToPln"]);
const isMoney = k => NUMERIC.has(k) || MONEY_SETTINGS.has(k);
// Build 317: a field name is an amount only where it holds one. "Saved" is the saved amount of a savings goal, but in an imported transfer it is the
// yes/no marker "moved to savings" and in a savings check the time the check was saved. Those are never turned into numbers or reported as unreadable;
// a value that 3.1 (builds 315-316) wrongly recorded as unreadable there is put back from its record, unchanged.
const NOT_AMOUNT = { Transfers: new Set(["Saved"]), SavingsChecks: new Set(["Saved"]) };
const numericIn = (coll, k) => NUMERIC.has(k) && !NOT_AMOUNT[coll]?.has(k);
const recordOf = e => e && e[UNREADABLE] && typeof e[UNREADABLE] === "object" && !Array.isArray(e[UNREADABLE]) ? e[UNREADABLE] : null;
const finite = v => typeof v === "number" && Number.isFinite(v);
/** The number a stored value stands for, or null when it is not a number at all. */
function readNumberValue(v) {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") { const t = v.trim().replace(/[\s ]/g, ""); if (t === "") return 0; const n = Number(t.replace(",", ".")); return Number.isFinite(n) ? n : null; }
  return null;
}
function toNumber(v) { const n = readNumberValue(v); return n === null ? 0 : n; }
/** A field recorded as unreadable earlier: a stored number other than 0 is the user's correction (record dropped); null (Rev2) or 0 (Rev1) or anything
 *  unreadable means it is still unknown (NaN). True when it is still unknown. */
function stillUnknown(e, k, bad) {
  const n = e[k] === null || e[k] === undefined ? null : readNumberValue(e[k]);
  if (n !== null && n !== 0) { e[k] = n; delete bad[k]; return false; }
  e[k] = NaN; return true;
}
function numericFields(e, coll) {
  if (!e || typeof e !== "object") return;
  let bad = recordOf(e);
  if (e[UNREADABLE] !== undefined && !bad) delete e[UNREADABLE];                  // not a record of ours: dropped (it never carries amounts)
  if (bad) for (const k of Object.keys(bad)) if (numericIn(coll, k)) stillUnknown(e, k, bad);
    else { if (NUMERIC.has(k) && (e[k] === null || e[k] === undefined || Number.isNaN(e[k]))) e[k] = bad[k]; delete bad[k]; }   // Build 317: the kept original back
  for (const k of Object.keys(e)) {
    if (!numericIn(coll, k) || (bad && k in bad) || e[k] === null || e[k] === undefined || finite(e[k])) continue;
    const n = readNumberValue(e[k]);
    if (n === null) { bad = bad || {}; bad[k] = e[k]; e[k] = NaN; } else e[k] = n;
  }
  if (bad && Object.keys(bad).length) e[UNREADABLE] = bad; else delete e[UNREADABLE];
}
/** JSON.stringify replacer: a record of a money field that holds a number again (corrected, also to 0) is not written; the rest is written as it is. */
function settled(key, value) {
  if (key !== UNREADABLE || !recordOf({ [UNREADABLE]: value }) || !this || typeof this !== "object") return value;
  const keep = {};
  for (const [f, o] of Object.entries(value)) if (!(isMoney(f) && finite(this[f]))) keep[f] = o;
  return Object.keys(keep).length ? keep : undefined;
}
/** The text of a profile as it is stored and written to files: an unknown amount as null next to its record, a corrected one without it. */
export const profileJSON = (d, space) => JSON.stringify(d, settled, space);
/** Every stored amount of a profile that is still unknown (could not be read, not corrected yet): [{ where: "Expenses" | "Settings", id, field, original,
 *  entry }] (entry: the object holding the field). The other number settings are listed while their record exists (MC-TECH-01 rule). */
export function unreadableFields(d) {
  const out = [];
  for (const k of COLLECTIONS) for (const e of Array.isArray(d?.[k]) ? d[k] : []) for (const [field, original] of Object.entries(recordOf(e) || {})) if (!finite(e[field])) out.push({ where: k, id: e.Id ?? "", field, original, entry: e });
  const s = d?.Settings;
  for (const [field, original] of Object.entries(recordOf(s) || {})) if (!MONEY_SETTINGS.has(field) || !finite(s[field])) out.push({ where: "Settings", id: "", field, original, entry: s });
  return out;
}
export const isMoneyField = isMoney;
/** True when every stored amount of the profile is known (totals are complete). */
export const amountsKnown = (d = State.data) => !unreadableFields(d).some(f => isMoney(f.field));
/**
 * MC-TECH-01 Rev2 (L-12): the user's explicit corrections of unknown amounts, [{ entry, field, value }] (entry/field from unreadableFields of the open
 * profile; value a finite number, 0 included). Applied together and saved; true only once the save COMMITTED (then the stored record is gone). When the
 * save does not commit, the fields are unknown again in this window, so what is shown matches what is stored: the original value and its record.
 */
export async function correctAmounts(changes) {
  const open = unreadableFields(State.data);
  const ok = Array.isArray(changes) && changes.length > 0 && changes.every(c => finite(c?.value) && Math.abs(c.value) <= NUM_LIMIT && open.some(f => f.entry === c.entry && f.field === c.field && isMoney(f.field)));
  if (!ok || !writable()) return false;
  for (const c of changes) c.entry[c.field] = c.value;
  if (await save()) return true;
  for (const c of changes) if (c.entry[c.field] === c.value) c.entry[c.field] = NaN;   // not stored: still unknown (unless changed again meanwhile)
  return false;
}
export function normalise(d) {
  const base = newData();
  const out = Object.assign(base, dropProtoKeys(d) || {});
  for (const k of COLLECTIONS)
    if (!Array.isArray(out[k])) out[k] = [];
    else for (const e of out[k]) numericFields(e, k);
  out.Settings = Object.assign(newSettings(), out.Settings || {});
  const defaults = newSettings(), sb = out.Settings[UNREADABLE] && typeof out.Settings[UNREADABLE] === "object" && !Array.isArray(out.Settings[UNREADABLE]) ? out.Settings[UNREADABLE] : {};
  for (const k of Object.keys(defaults)) if (typeof defaults[k] === "number") {
    if (MONEY_SETTINGS.has(k) && k in sb) { stillUnknown(out.Settings, k, sb); continue; }   // Rev2: still unknown, or corrected since
    const v = out.Settings[k];
    if (finite(v)) continue;
    if (v === null || v === undefined) { out.Settings[k] = defaults[k]; continue; }             // missing: the default, not "unreadable"
    const n = readNumberValue(v);
    if (n === null) { if (!(k in sb)) sb[k] = v; out.Settings[k] = MONEY_SETTINGS.has(k) ? NaN : 0; } else out.Settings[k] = n;   // L-12: kept and reported, as for entries
  }
  for (const k of Object.keys(sb)) if (!(typeof defaults[k] === "number" && (MONEY_SETTINGS.has(k) || out.Settings[k] === 0))) delete sb[k];
  if (Object.keys(sb).length) out.Settings[UNREADABLE] = sb; else delete out.Settings[UNREADABLE];
  if (!Array.isArray(out.Settings.Modules)) out.Settings.Modules = [];
  // Savings goals are now part of the Budget plan: whoever used goals gets the Budget plan ("goals" is kept so that older profile files stay compatible)
  if (out.Settings.Modules.includes("goals") && !out.Settings.Modules.includes("budget")) out.Settings.Modules.push("budget");
  // Older loans had a "Last payment" typed in by hand: now it is worked out from the amount, payment and interest
  for (const l of out.Loans) if (!l.Planned && l.Remaining > 0) planLoan(l);
  return out;
}
export const looksLikeProfile = d => d && typeof d === "object" && d.Settings && typeof d.Settings === "object"
  && ["Incomes", "Expenses", "Holdings"].some(k => Array.isArray(d[k]));
const isObj = v => v !== null && typeof v === "object" && !Array.isArray(v);
/**
 * Why profile data must not replace anything: "" (fine), "not-a-profile", "bad-collection:<name>", "bad-entry:<name>", "bad-settings:<name>" or "bad-history".
 * This is the ONE definition used by every path that could overwrite data (loading, saving, index reconstruction, recovery copies, restoring, replaceData).
 * Something that is PRESENT but malformed is refused, because normalise() would silently replace it by an empty value and the next save would erase it.
 * Something that is ABSENT is fine (older profile files do not have every collection or setting).
 */
export function profileProblem(d) {
  if (!looksLikeProfile(d)) return "not-a-profile";
  if (Array.isArray(d.Settings)) return "bad-settings:Settings";
  for (const k of COLLECTIONS) if (k in d) {
    if (!Array.isArray(d[k])) return "bad-collection:" + k;
    if (!d[k].every(isObj)) return "bad-entry:" + k;
  }
  const s = d.Settings;
  for (const k of ["Modules", "HintsHidden"]) if (s[k] != null && !Array.isArray(s[k])) return "bad-settings:" + k;
  if (s.CardOrder != null && !isObj(s.CardOrder)) return "bad-settings:CardOrder";
  if (Array.isArray(d.Holdings) && d.Holdings.some(h => h.History != null && !Array.isArray(h.History))) return "bad-history";
  return "";
}

// ---------------------------------------------------------------- profiles in this browser (MC-DATA-01)

// Storage model (MC-DATA-01; see the audit document 01_STORAGE_MIGRATION_AND_RECOVERY.md):
//  * IndexedDB (db.js) is the ONE authoritative store of financial data: one record per profile { id, rev, text, savedAt }. "text" is the profile JSON exactly
//    as written, so a migrated profile is byte-identical to what localStorage held, and a stored text can be compared with what a window last saw.
//  * Every write is one transaction that first checks the revision this window's data is based on. If another window saved meanwhile, the save is a
//    conflict (MC-DATA-01 Rev2: changes are never combined automatically, because one change can alter the meaning of another, e.g. a currency
//    conversion and an expense typed in the old currency): nothing is overwritten, this window's version is kept as a recovery copy in the same
//    transaction, and the user decides. Success is reported only after the transaction has completed.
//  * localStorage keeps only non-financial preferences, the picture, and the LEGACY records ("mc-p:*", "mc-index", "mc-recovery:*") which the migration
//    copies once, verifies, and then never writes again: they stay as an identified recovery source (no automatic deletion in MC-DATA-01).
//  * Nothing that cannot be read is ever replaced by an empty profile; a store that cannot be opened stops all financial writes (State.storage).
const LEGACY_INDEX = "mc-index", LEGACY_RECOVERY = "mc-recovery:", SCHEMA_VERSION = 2;
export const KEEP_ROUTINE_COPIES = 5;   // per profile: older routine copies of REPLACED or abandoned data are removed; damaged, conflicting and deleted data never automatically

export const State = { data: newData(), id: "", listeners: [], recovery: null, conflict: null, notices: [], list: [], copyCount: 0, storage: { state: "starting", reason: "" } };

// The open profile in this window
let rev = 0;              // the revision this window's data is based on (0: no record yet)
let baseText = null;      // the stored text of that revision (what this window's changes are based on)
let dirty = false;        // changes in memory that are not committed yet
let screenBase = "";     // the data on screen when it was last loaded or committed (JSON): a change made in memory without save() still counts as unsaved
let saving = 0;           // commits in progress
let queue = Promise.resolve(true);
let saveFailed = false, retryTimer = null;
let channel = null;
const TAB = uuid();

const say = (type, detail) => { try { window.dispatchEvent(detail === undefined ? new Event(type) : new CustomEvent(type, { detail })); } catch { /* not in a browser */ } };
export const storageReady = () => State.storage.state === "ready";
const writable = () => storageReady() && !State.recovery && !State.conflict && !!State.id;
/** Can the open profile be saved right now (storage ready, no recovery view, no unresolved conflict)? */
export const canSave = () => writable();
/** "saved" | "unsaved" | "saving" | "failed" | "conflict" | "recovery" | "unavailable" (no usable storage) | "starting". */
export function saveStatus() {
  if (State.storage.state === "starting" || State.storage.state === "migrating") return "starting";
  if (!storageReady()) return "unavailable";
  if (State.conflict) return "conflict";
  if (State.recovery) return "recovery";
  if (saveFailed) return "failed";
  if (saving) return "saving";
  return dirty ? "unsaved" : "saved";
}
const status = () => say("mc-save-state", saveStatus());
const snapshot = () => { screenBase = State.id ? profileJSON(State.data) : ""; };
export const hasUnsavedChanges = () => dirty || saving > 0 || (!!State.id && storageReady() && profileJSON(State.data) !== screenBase);
export const lastSaveFailed = () => saveFailed;

const record = (id, r, text) => ({ id, rev: r, text, savedAt: new Date().toISOString() });
/** A recovery record. status: "routine" (an older version that was replaced on purpose: the oldest are removed beyond KEEP_ROUTINE_COPIES per profile),
 *  "kept" (a deleted profile: never removed automatically), "unresolved" (damaged, conflicting or unsaved data: never removed automatically). */
function copyRecord(profileId, reason, text, status) {
  const c = classify(text);
  return { rid: uuid(), profileId, at: Date.now(), reason, status, valid: c.kind === "ok", name: c.kind === "ok" ? (c.data.Settings.ProfileName || "") : "", text };
}
/** What a stored text is: kind "ok" (with data), "missing", "unreadable" (not JSON) or "invalid" (JSON but not a profile: the strict check). */
function classify(text) {
  if (text === null || text === undefined) return { kind: "missing" };
  let parsed;
  try { parsed = JSON.parse(text); } catch { return { kind: "unreadable", raw: text }; }
  if (profileProblem(parsed)) return { kind: "invalid", raw: text };     // nothing malformed is "repaired" by normalise()
  try { return { kind: "ok", data: normalise(parsed), raw: text }; } catch { return { kind: "invalid", raw: text }; }
}
/** What is stored for a profile: { kind: "ok" | "missing" | "unreadable" | "invalid" | "storage", data?, raw?, rev? }. */
export async function readStoredProfile(id) {
  const r = await getOne("profiles", id);
  if (!r.ok) return { kind: "storage", reason: r.reason };
  if (!r.value) return { kind: "missing", rev: 0 };
  return { ...classify(r.value.text), rev: r.value.rev | 0 };
}

function enterRecovery(id, kind, raw, r = rev) {
  State.recovery = { id, kind, raw: raw ?? null, rev: r };
  status(); say("mc-recovery");
}

// ---------- start-up ----------
const fnv = s => { let h = 0x811c9dc5; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 0x01000193); } return (h >>> 0).toString(16) + ":" + s.length; };
const isProfileKey = k => k.startsWith("mc-p:") && k.length > 5;

/** Everything the older versions kept in localStorage, read without changing anything; null when the browser refuses to answer. */
function legacySnapshot() {
  const keys = store.keys(); if (keys === null) return null;
  const ir = store.read(LEGACY_INDEX); if (!ir.ok) return null;
  let idx = { current: "", ids: [] }, idxState = ir.value === null ? "missing" : "damaged";
  if (ir.value !== null) try { const i = JSON.parse(ir.value); if (i && Array.isArray(i.ids)) { idx = { current: typeof i.current === "string" ? i.current : "", ids: [...new Set(i.ids.filter(x => typeof x === "string" && x))] }; idxState = "ok"; } } catch { /* damaged */ }
  const profiles = new Map(), copies = [];
  for (const k of keys) {
    if (!isProfileKey(k) && !k.startsWith(LEGACY_RECOVERY)) continue;
    const r = store.read(k); if (!r.ok) return null;
    if (r.value === null) continue;
    if (isProfileKey(k)) profiles.set(k.slice(5), r.value); else copies.push({ key: k, text: r.value });
  }
  return { idx, idxState, idxRaw: ir.value, profiles, copies };
}
/** Which legacy records become which profile records. Ids are kept; nothing is dropped except list entries that point to no record. */
function planMigration(snap) {
  const records = [], notices = [], fingerprints = {};
  const listed = snap.idx.ids.filter(id => snap.profiles.has(id));
  const unlisted = [...snap.profiles.keys()].filter(id => !listed.includes(id));
  const nameOf = id => { const c = classify(snap.profiles.get(id)); return c.kind === "ok" ? (c.data.Settings.ProfileName || "") : ""; };
  unlisted.sort((a, b) => nameOf(a).localeCompare(nameOf(b)) || a.localeCompare(b));
  const broken = [];
  for (const id of [...listed, ...unlisted]) {
    const text = snap.profiles.get(id), kind = classify(text).kind;
    records.push({ id, text, kind }); fingerprints[id] = fnv(text);
    if (kind !== "ok") broken.push(id);
  }
  const dropped = snap.idx.ids.filter(id => !snap.profiles.has(id));
  const copies = snap.copies.map(c => {
    const [id, at, kind] = c.key.slice(LEGACY_RECOVERY.length).split(":");
    const r = copyRecord(id, kind || "legacy", c.text, kind === "replaced" ? "routine" : "unresolved");
    return { ...r, rid: "legacy:" + c.key, at: +at || 0, legacyKey: c.key };
  });
  if (snap.idxState === "damaged") copies.push({ ...copyRecord("index", "damaged-index", snap.idxRaw, "unresolved"), rid: "legacy:index-text", valid: false });
  let current = snap.idx.current && snap.profiles.has(snap.idx.current) ? snap.idx.current : "";
  if (!current) current = (records.find(r => r.kind === "ok") || records[0])?.id || "";
  if (snap.idxState !== "ok" && records.length) notices.push({ code: "index-rebuilt", recovered: records.length, state: snap.idxState });
  else if (unlisted.length && snap.idxState === "ok") notices.push({ code: "index-rebuilt", recovered: unlisted.length, state: "ok" });
  if (dropped.length) notices.push({ code: "index-stale", ids: dropped });
  if (broken.length) notices.push({ code: "unreadable-profiles", ids: broken });
  fingerprints["\u0000index"] = snap.idxRaw === null ? "" : fnv(snap.idxRaw);
  return { records, copies, current, notices, fingerprints };
}
/**
 * Copy the legacy records into IndexedDB. Restartable and idempotent: (1) one transaction clears what an interrupted attempt left and writes every record
 * exactly as it was stored (text unchanged), with the state "written"; (2) a SEPARATE transaction reads everything back, compares it with the legacy
 * records, and only then marks the migration "complete" (in the same transaction as that check). Until (2) commits, localStorage stays the source;
 * after it, IndexedDB is. The legacy records are never changed or deleted.
 */
async function migrate() {
  const s0 = await getOne("meta", "schema");
  if (!s0.ok) return { ok: false, reason: s0.reason || "error" };
  if (s0.value?.migration?.state === "complete") return { ok: true, already: true };       // another window finished meanwhile
  const snap = legacySnapshot();
  if (!snap) return { ok: false, reason: "legacy-unreadable" };                             // cannot tell what is stored: decide nothing
  const plan = planMigration(snap), token = uuid(), startedAt = new Date().toISOString();
  const w = await run(["profiles", "meta", "recovery"], "readwrite", t => {
    const P = t.objectStore("profiles"), M = t.objectStore("meta"), R = t.objectStore("recovery"); let out = "";
    const g = M.get("schema");
    g.onsuccess = () => {
      if (g.result?.migration?.state === "complete") { out = "already"; return; }
      const old = R.getAllKeys();
      old.onsuccess = () => {
        for (const k of old.result) if (String(k).startsWith("legacy:")) R.delete(k);
        P.clear();
        for (const c of plan.copies) R.put(c, c.rid);
        for (const r of plan.records) P.put({ ...record(r.id, 1, r.text), origin: "legacy" }, r.id);
        M.put({ version: SCHEMA_VERSION, migration: { state: "written", token, startedAt, count: plan.records.length, fingerprints: plan.fingerprints } }, "schema");
        out = "written";
      };
    };
    return () => out;
  });
  if (!w.ok) return { ok: false, reason: w.reason || "error", step: "write" };
  if (w.value === "already") return { ok: true, already: true };
  if (w.value !== "written") return { ok: false, reason: "error", step: "write" };
  const v = await run(["profiles", "meta"], "readwrite", t => {
    const P = t.objectStore("profiles"), M = t.objectStore("meta"); let out = { ok: false, why: "" };
    const all = P.getAll();
    all.onsuccess = () => {
      const g = M.get("schema");
      g.onsuccess = () => {
        const s = g.result;
        if (s?.migration?.state === "complete") { out = { ok: true, already: true }; return; }
        const got = new Map((all.result || []).map(x => [x.id, x]));
        if (got.size !== plan.records.length) { out = { ok: false, why: `count ${got.size} != ${plan.records.length}` }; return; }
        for (const r of plan.records) {
          const x = got.get(r.id);
          if (!x || x.text !== r.text || x.rev !== 1) { out = { ok: false, why: "record " + r.id }; return; }
        }
        if (!s || s.migration?.state !== "written") { out = { ok: false, why: "state" }; return; }
        M.put({ ...s, migration: { ...s.migration, state: "complete", completedAt: new Date().toISOString(), verified: plan.records.length } }, "schema");
        if (plan.current) M.put({ id: plan.current }, "active");
        out = { ok: true };
      };
    };
    return () => out;
  });
  if (!v.ok) return { ok: false, reason: v.reason || "error", step: "verify" };
  if (!v.value?.ok) return { ok: false, reason: "verification-failed", detail: v.value?.why, step: "verify" };
  return { ok: true, already: !!v.value.already, count: plan.records.length, notices: v.value.already ? [] : plan.notices };
}
/** After the migration an OLDER MoneyCompass (an old cached copy in another window) may still write the legacy records. Such a change is never lost and
 *  never applied silently: it is kept as an unresolved recovery copy (once per change) and reported. */
async function checkLegacy(schema) {
  const fp = schema.migration?.fingerprints || {}, snap = legacySnapshot(); if (!snap) return;
  const changed = [];
  for (const [id, text] of snap.profiles) if (fp[id] !== fnv(text)) changed.push({ id, text, f: fnv(text) });
  if (!changed.length) return;
  const r = await run(["recovery"], "readwrite", t => {
    const R = t.objectStore("recovery"); let added = 0;
    for (const c of changed) {
      const rid = "legacy-changed:" + c.id + ":" + c.f, g = R.get(rid);
      g.onsuccess = () => { if (!g.result) { R.put({ ...copyRecord(c.id, "legacy-changed", c.text, "unresolved"), rid }, rid); added++; } };
    }
    return () => added;
  });
  if (r.ok && r.value) State.notices.push({ code: "legacy-changed", ids: changed.map(c => c.id) });
}
const withLock = (name, fn) => { try { if (globalThis.navigator?.locks?.request) return navigator.locks.request(name, fn); } catch { /* no Web Locks */ } return fn(); };

async function refreshList() {
  const r = await run(["profiles", "recovery"], "readonly", t => {
    const P = t.objectStore("profiles"), k = P.getAllKeys(), v = P.getAll(), n = t.objectStore("recovery").count();
    return () => ({ entries: (k.result || []).map((key, i) => [key, v.result[i]]), copies: n.result | 0 });
  });
  if (!r.ok) return false;
  State.copyCount = r.value.copies;
  State.list = r.value.entries.map(([id, x]) => { const c = classify(x.text); return { id, name: c.kind === "ok" ? (c.data.Settings.ProfileName || "") : "", broken: c.kind === "ok" ? "" : c.kind, rev: x.rev | 0 }; });
  return true;
}
function failStorage(reason, detail = "") {
  State.storage = { state: reason === "blocked" ? "blocked" : "failed", reason, detail };
  State.id = ""; State.data = newData(); rev = 0; baseText = null; dirty = false;
  markFileBase(); status(); say("mc-storage", State.storage);
}
/**
 * Open the store, migrate the legacy records if that has not been completed, and open the active profile. Every page load (and a test that simulates
 * one) starts here. Never shows an empty profile as if it were the user's data when the store cannot be used: State.storage says what is wrong.
 */
export async function startStorage() {
  closeDb(); try { channel?.close(); } catch { /* closed */ } channel = null;
  queue = Promise.resolve(true); dirty = false; saving = 0; saveFailed = false; rev = 0; baseText = null; clearTimeout(retryTimer);
  State.recovery = null; State.conflict = null; State.notices = []; State.list = []; State.id = ""; State.data = newData();
  State.storage = { state: "starting", reason: "" };
  coordination = await holdAccess();                                  // PRIV-02: waits while another page deletes everything
  // never silently without it: a page whose lock request FAILED (the browser offers Web Locks but refused them) would be invisible to "delete
  // everything" in another page, so it does not open the storage at all. Without Web Locks ("unsupported") every page of this browser runs as
  // before and deleting everything is not offered anywhere.
  if (coordination === "failed") return failStorage("coordination");
  const o = await openDb();
  if (!o.ok) return failStorage(o.reason);
  const s = await getOne("meta", "schema");
  if (!s.ok) return failStorage(s.reason || "error");
  if (s.value && s.value.version > SCHEMA_VERSION) return failStorage("newer");
  if (s.value?.migration?.state !== "complete") {
    State.storage = { state: "migrating", reason: "" }; say("mc-storage", State.storage);
    const m = await withLock("mc-migrate", migrate);
    if (!m.ok) return failStorage("migration", m.reason + (m.detail ? ": " + m.detail : ""));
    if (!m.already) { State.notices.push(...m.notices); if (m.count) State.notices.push({ code: "migrated", count: m.count }); }
  } else await checkLegacy(s.value);
  if (!(await refreshList())) return failStorage("error");
  const a = await getOne("meta", "active");
  let id = a.ok ? a.value?.id : "";
  if (!State.list.some(p => p.id === id)) id = (State.list.find(p => !p.broken) || State.list[0])?.id || "";
  if (!id) {                                                         // nothing stored at all: the first, empty profile
    id = uuid();
    const d = newData(), text = JSON.stringify(d);
    const c = await run(["profiles", "meta"], "readwrite", t => {     // only when the store is still empty: windows starting together create ONE profile
      const P = t.objectStore("profiles"), k = P.getAllKeys(); let out = id;
      k.onsuccess = () => { if (k.result.length) { out = k.result[0]; return; } P.add(record(id, 1, text), id); t.objectStore("meta").put({ id }, "active"); };
      return () => out;
    });
    if (!c.ok) return failStorage(c.reason || "error");
    id = c.value; await refreshList();
  }
  State.storage = { state: "ready", reason: "" };
  listen();
  await openProfile(id);
  say("mc-storage", State.storage);
}
/** The profile to open is gone (deleted in another window): open another one, or a new empty one when none is left (MC-DATA-01).
 *  An empty profile is never shown under the id of a deleted one: its first save would re-create the deleted profile. */
async function openAnother(gone, announce = true) {
  await refreshList();
  let next = (State.list.find(p => p.id !== gone && !p.broken) || State.list.find(p => p.id !== gone))?.id;
  if (!next) {
    next = uuid(); const d = newData(); d.Settings.Language = State.data.Settings.Language;
    const n = await run(["profiles", "meta"], "readwrite", t => { t.objectStore("profiles").add(record(next, 1, profileJSON(d)), next); t.objectStore("meta").put({ id: next }, "active"); });
    if (!n.ok) { failStorage(n.reason || "error"); return false; }
    await refreshList();
  } else await setActive(next);
  if (announce) say("mc-profile-gone", { id: gone });
  return openProfile(next, true);
}
let loads = 0;            // O-13: every openProfile() call is numbered, so a reload whose read was overtaken by a later load can tell
async function openProfile(id, fallback = false, stillValid = null) {
  // read FIRST: until the record is here, State.id and State.data still belong together (the previous profile), so nothing can be saved under the wrong id
  const seq = ++loads;
  const rec = await readStoredProfile(id);
  if (stillValid && !stillValid(seq)) return null;  // O-13: this window changed while the record was read: applying it would discard that change
  if (rec.kind === "missing" && !fallback) return openAnother(id);
  State.recovery = null; State.conflict = null; dirty = false; saveFailed = false; State.id = id;
  if (rec.kind === "ok") {
    State.data = rec.data; rev = rec.rev; baseText = rec.raw;
    const bad = unreadableFields(rec.data); State.notices = State.notices.filter(n => n.code !== "unreadable-numbers");
    if (bad.length) State.notices.push({ code: "unreadable-numbers", fields: bad.map(b => ({ where: b.where, id: b.id, field: b.field })) });   // L-12 (never the values themselves)
  }
  else if (rec.kind === "storage" || rec.kind === "missing") { State.data = newData(); rev = 0; baseText = null; enterRecovery(id, "storage", null, 0); }
  else { State.data = newData(); rev = rec.rev; baseText = rec.raw; enterRecovery(id, rec.kind, rec.raw, rec.rev); }   // the stored text stays exactly as it is
  markFileBase(); snapshot(); status();
  return true;
}
/** Read the open profile again from storage (after another window changed it). Only when nothing unsaved would be lost. */
export async function reloadCurrent() {
  if (!storageReady() || hasUnsavedChanges()) return false;
  // O-13: the read is asynchronous. Its result is applied only if, when it arrives, this window is exactly as it was when the reload started: the same
  // profile, revision, data and recovery view, nothing unsaved or being saved, no conflict, and no later load started. Otherwise nothing is applied:
  // what is on screen stays, and its next save goes through the revision check (a conflict with a recovery copy, never a merge).
  const id = State.id, r0 = rev, b0 = baseText, rc0 = State.recovery, mem = profileJSON(State.data);
  const still = seq => seq === loads && storageReady() && State.id === id && rev === r0 && baseText === b0 && State.recovery === rc0
    && !State.conflict && !hasUnsavedChanges() && profileJSON(State.data) === mem;
  if ((await openProfile(id, false, still)) === null) return false;
  await refreshList(); return true;
}
const setActive = id => run(["meta"], "readwrite", t => { t.objectStore("meta").put({ id }, "active"); });

// ---------- other windows ----------
function listen() {
  try { channel = new BroadcastChannel("mc-data"); channel.onmessage = e => onRemote(e.data); } catch { channel = null; }   // optional: without it, conflicts are still caught by the revision check
}
const broadcast = m => { try { channel?.postMessage({ ...m, tab: TAB }); } catch { /* closed */ } };
async function onRemote(m) {
  if (!m || m.tab === TAB) return;
  if (m.type === "erased") { State.storage = { state: "erased", reason: "" }; dirty = false; clearTimeout(retryTimer); say("mc-erased"); return; }   // never saved again
  if (!storageReady()) return;
  if (m.type === "profiles") { await refreshList(); say("mc-profiles-changed"); return; }
  if (m.type === "commit" && m.id === State.id && m.rev > rev) say("mc-remote-change", { id: m.id, rev: m.rev });   // main.js reloads when no dialog is open; otherwise the next save is a conflict
}

// ---------- saving ----------
/**
 * Commit what is in memory for the open profile. Returns a promise of true once the transaction has COMPLETED, false otherwise (refused, conflict,
 * failure). Callers may ignore it: the state is announced ("mc-save-state", "mc-saved" only after success, "mc-save-failed", "mc-conflict").
 */
function persist(announce) {
  if (!writable()) {
    if (State.storage.state !== "starting" && State.storage.state !== "migrating" && !State.recovery && !State.conflict) say("mc-save-refused");
    return Promise.resolve(false);
  }
  dirty = true; status();
  const id = State.id, next = () => commit(id, announce);
  return (queue = queue.then(next, next));
}
export const save = () => persist(true);
/** Like save(), without announcing it to the rest of the app (the backup uses it after stamping the time of the last backup). */
export const saveQuiet = () => persist(false);
/** Wait until everything saved so far is committed: true when nothing is left unsaved. */
export async function flush() { let q; do { q = queue; await q; } while (q !== queue); return !dirty && !saving && !saveFailed; }

async function commit(id, announce) {
  if (!dirty) return !saveFailed;                                    // an earlier commit already took these changes
  if (State.id !== id || !writable()) return false;
  noteHoldingAmounts();
  const text = profileJSON(State.data), base = baseText, baseRev = rev;
  dirty = false; saving++; status();
  const r = await run(["profiles", "recovery"], "readwrite", t => {
    const P = t.objectStore("profiles"); let out = null;
    const g = P.get(id);
    g.onsuccess = () => {
      const cur = g.result, curRev = cur ? cur.rev | 0 : 0;
      if (cur && cur.text === text) { out = { ok: true, rev: curRev, text, same: true }; return; }   // what is stored is exactly this window's data: nothing to write
      if (curRev === baseRev && (cur ? cur.text === base : base === null)) { P.put(record(id, baseRev + 1, text), id); out = { ok: true, rev: baseRev + 1, text }; return; }
      // another window saved (or deleted) this profile since this window last loaded or saved it: never overwrite that, and never combine the two
      let theirs = null; try { theirs = cur ? JSON.parse(cur.text) : null; } catch { /* damaged */ }
      const valid = !!theirs && !profileProblem(theirs);
      if (valid && base !== null && text === base) { out = { ok: true, rev: curRev, text: cur.text, adopted: true, sent: text }; return; }   // this window changed nothing: show the stored version
      const conflicts = !cur ? ["deleted"] : !valid ? ["stored data is damaged"] : base === null ? ["created in another window"] : ["changed in another window"];
      const copy = copyRecord(id, "conflict", text, "unresolved");   // this window's version is kept, in the same transaction
      t.objectStore("recovery").put(copy, copy.rid);
      out = { conflict: true, theirsRev: curRev, theirsText: cur ? cur.text : null, rid: copy.rid, conflicts, deleted: !cur, mine: text };
    };
    return () => out;
  });
  saving--;
  const v = r.ok ? r.value : null;
  if (v?.ok) {
    if (State.id === id) {
      const now = v.adopted ? profileJSON(State.data) : null;
      if (v.adopted && now !== v.sent) {                             // the stored version changed AND something was typed here meanwhile: a conflict, never combined
        const k = copyRecord(id, "conflict", now, "unresolved");      // what was typed meanwhile is kept before the user decides
        const kept = await run(["recovery"], "readwrite", t => { t.objectStore("recovery").put(k, k.rid); });
        if (kept.ok) State.copyCount++;                               // (not kept: mine stays null, so leaving or "use the stored version" tries again first)
        State.conflict = { theirsRev: v.rev, theirsText: v.text, rid: kept.ok ? k.rid : null, conflicts: ["changed in another window"], mine: kept.ok ? now : null }; dirty = true;
        status(); say("mc-conflict", State.conflict); return false;
      } else {
        rev = v.rev; baseText = v.text; saveFailed = false; clearTimeout(retryTimer); screenBase = v.sent || v.text;
        if (v.adopted) { State.data = normalise(JSON.parse(v.text)); snapshot(); say("mc-reloaded", { id }); }   // nothing of this window's was lost
      }
    }
    broadcast({ type: "commit", id, rev: v.rev });
    if (announce) say("mc-saved");
    status();
    if (State.conflict) say("mc-conflict", State.conflict);
    else if (dirty && State.id === id) persist(announce);
    return true;
  }
  if (v?.conflict) {
    State.copyCount++;
    if (State.id === id) { State.conflict = { theirsRev: v.theirsRev, theirsText: v.theirsText, rid: v.rid, conflicts: v.conflicts, deleted: v.deleted, mine: v.mine }; dirty = true; }
    status(); say("mc-conflict", State.conflict); return false;
  }
  // the transaction did not complete (quota, abort, connection closed): nothing was written; the changes stay in memory and are tried again
  if (State.id === id) dirty = true;
  saveFailed = true; status(); say("mc-save-failed", { reason: r.reason || "error" });
  if (r.reason === "newer") State.storage = { state: "failed", reason: "newer", detail: "" };
  else { clearTimeout(retryTimer); retryTimer = setTimeout(() => { if (dirty && writable()) persist(false); }, 5000); }
  return false;
}
/**
 * After a conflict: "theirs" = continue with what is stored (this window's version stays as a recovery copy), "mine" = store this window's version
 * (what is stored is kept as a recovery copy first; refused when it changed again in the meantime). True when done.
 */
export async function resolveConflict(choice) {
  const c = State.conflict; if (!c || !storageReady()) return false;
  const id = State.id;
  if (choice === "theirs") {
    if (!(await keepChangedScreen())) return false;                  // changes made after the conflict copy are kept too, or nothing happens
    await refreshList();
    if (c.deleted && !profileExists(id)) return (await openAnother(id, false)) !== false;   // the other window deleted it: continue with another profile
    await openProfile(id); return true;
  }
  const text = profileJSON(State.data);
  const r = await run(["profiles", "recovery"], "readwrite", t => {
    const P = t.objectStore("profiles"), R = t.objectStore("recovery"); let out = false;
    const g = P.get(id);
    g.onsuccess = () => {
      const cur = g.result;
      if ((cur ? cur.rev | 0 : 0) !== c.theirsRev || (cur ? cur.text : null) !== c.theirsText) { out = "changed"; return; }
      if (cur) { const k = copyRecord(id, "conflict-replaced", cur.text, "unresolved"); R.put(k, k.rid); }
      P.put(record(id, c.theirsRev + 1, text), id); out = true;
    };
    return () => out;
  });
  if (!r.ok || r.value !== true) {
    if (r.ok && r.value === "changed") { const now = await getOne("profiles", id); if (now.ok) State.conflict = { ...c, theirsRev: now.value ? now.value.rev | 0 : 0, theirsText: now.value ? now.value.text : null }; }
    say("mc-conflict", State.conflict); return false;
  }
  State.conflict = null; rev = c.theirsRev + 1; baseText = text; dirty = false; saveFailed = false; screenBase = text;
  await refreshList(); broadcast({ type: "commit", id, rev }); say("mc-saved"); status(); return true;
}

// Each savings entry keeps the amounts it had over time (one per day, the last one counts) for the Savings chart
function noteHoldingAmounts() {
  const d = State.data; if (!d || !Array.isArray(d.Holdings)) return;
  const t = new Date(), day = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}T00:00:00`;
  for (const h of d.Holdings) {
    const hs = Array.isArray(h.History) ? h.History : (h.History = []);
    const last = hs[hs.length - 1];
    if (!Number.isFinite(h.Amount)) continue;                         // MC-TECH-01 Rev2 (L-12): an unknown amount is not part of the history
    if (last && last.Amount === h.Amount) continue;
    if (last && last.Date === day) last.Amount = h.Amount; else hs.push({ Date: day, Amount: h.Amount });
    if (hs.length > 400) hs.splice(0, hs.length - 400);
  }
}

// Changes since the profile was opened or last saved as a file (layout and settings don't count):
// used to ask before the window is closed with the X
const fingerprint = () => { const { Settings, ...rest } = State.data; return State.id + profileJSON(rest); };
let fileBase = "";
export const markFileBase = () => { fileBase = fingerprint(); };
export const changedSinceFile = () => fileBase !== "" && fileBase !== fingerprint();

// ---------- the list of profiles ----------
export const profileExists = id => !!id && State.list.some(p => p.id === id);
export function profiles() {
  return State.list.map(p => ({ id: p.id, name: p.id === State.id ? currentName() : (p.name || (p.broken ? T("Profile that needs recovery") : T("My profile"))), current: p.id === State.id, broken: p.broken }))
    .sort((a, b) => a.name.localeCompare(b.name));
}
/** Before the open profile is left: everything is committed, or the user has decided to leave unsaved changes (they are kept as a recovery copy). */
async function leaveCurrent(discard) {
  if (!State.id) return true;
  if (State.recovery) return State.recovery.kind === "stale" || State.recovery.kind === "changed" ? keepUnsaved() : true;   // the screen holds the user's data: keep it
  if (State.conflict) return keepChangedScreen();                    // this window's version is kept already, unless it was changed after the conflict
  if (writable()) save();                                            // whatever is on screen is committed (an unchanged profile writes nothing)
  if (await flush()) return true;
  if (!discard) return false;
  return keepUnsaved();
}
/** During a conflict: keep what is on screen as a recovery copy unless the conflict copy already holds exactly that. */
const keepChangedScreen = async () => State.conflict && profileJSON(State.data) === State.conflict.mine ? true : keepUnsaved();
/** Keep what is on screen as a recovery copy (unsaved changes the user chose to leave). */
async function keepUnsaved() {
  const c = copyRecord(State.id, "unsaved", profileJSON(State.data), "unresolved");
  const r = await run(["recovery"], "readwrite", t => { t.objectStore("recovery").put(c, c.rid); });
  if (r.ok) State.copyCount++;
  return r.ok;
}
/**
 * Open another profile. Unsaved changes are committed first; if that fails the switch is refused ({ ok: false, error: "unsaved" }) and nothing changes,
 * unless opts.discard (the user decided to leave them: they are kept as a recovery copy first). Returns { ok, error? }.
 */
export async function switchTo(id, opts = {}) {
  if (!storageReady()) return { ok: false, error: "storage" };
  if (!profileExists(id)) return { ok: false, error: "missing" };
  if (!(await leaveCurrent(!!opts.discard))) { say("mc-switch-refused"); return { ok: false, error: "unsaved" }; }
  const a = await setActive(id);
  await openProfile(id); await refreshList();
  broadcast({ type: "active" });
  return { ok: true, activeStored: a.ok };
}
/** Create a profile (from `data`, or empty) and open it: one transaction for the record and the active profile. */
export async function createProfile(name, data) {
  if (!storageReady()) return false;
  if (data && profileProblem(data) !== "") return false;
  if (!(await leaveCurrent(false))) return false;
  const id = uuid();
  const d = normalise(data ? JSON.parse(profileJSON(data)) : newData());
  if (!data) { d.Settings.Language = State.data.Settings.Language; d.Settings.Design = State.data.Settings.Design; }
  d.Settings.ProfileName = name;
  const r = await run(["profiles", "meta"], "readwrite", t => { t.objectStore("profiles").add(record(id, 1, profileJSON(d)), id); t.objectStore("meta").put({ id }, "active"); });
  if (!r.ok) { saveFailed = true; status(); return false; }
  await openProfile(id); await refreshList(); broadcast({ type: "profiles" }); return true;
}
/** Delete a profile: in ONE transaction its stored data is kept as a recovery copy, the record and its backup link are removed. */
export async function deleteProfile(id) {
  if (!storageReady()) return false;
  if (id !== State.id && !(await leaveCurrent(false))) return false;
  const r = await run(["profiles", "recovery", "handles", "meta"], "readwrite", t => {
    const P = t.objectStore("profiles"); let out = false;
    const g = P.get(id);
    g.onsuccess = () => {
      const cur = g.result; if (!cur) return;
      const k = copyRecord(id, "deleted", cur.text, classify(cur.text).kind === "ok" ? "kept" : "unresolved");
      t.objectStore("recovery").put(k, k.rid); P.delete(id); t.objectStore("handles").delete(id);
      out = true;
    };
    return () => out;
  });
  if (!r.ok || !r.value) return false;
  for (const k of ["mc-pic:", "mc-filekey:", "mc-fileprot:", "mc-bio:", "mc-backup:", "mc-backup-later:"]) store.remove(k + id);   // per-profile preferences (not financial data)
  await refreshList(); broadcast({ type: "profiles" });
  if (id === State.id || !profileExists(State.id)) {
    let next = (State.list.find(p => !p.broken) || State.list[0])?.id;
    if (!next) {
      next = uuid(); const d = newData(); d.Settings.Language = State.data.Settings.Language;
      const c = await run(["profiles", "meta"], "readwrite", t => { t.objectStore("profiles").add(record(next, 1, profileJSON(d)), next); t.objectStore("meta").put({ id: next }, "active"); });
      if (!c.ok) return true;
      await refreshList();
    } else await setActive(next);
    dirty = false; await openProfile(next);
  }
  return true;
}

// ---------- recovery copies and replacing stored data ----------
/** Recovery copies kept in this browser, newest first: { key, id, at, kind, status, valid, name, size }. */
export async function recoveryCopies() {
  const r = await getEntries("recovery"); if (!r.ok) return [];
  return r.value.map(([key, c]) => ({ key, id: c.profileId, at: c.at || 0, kind: c.reason || "", status: c.status || "", valid: !!c.valid, name: c.name || "", size: (c.text || "").length }))
    .sort((a, b) => b.at - a.at);
}
export async function readRecoveryCopy(key) { const r = await getOne("recovery", key); return r.ok && r.value ? r.value.text : null; }
/** The profile data held in a recovery copy, or null when the copy is not a readable profile. */
export async function recoveryCopyData(key) {
  const raw = await readRecoveryCopy(key); if (raw === null) return null;
  try { const d = JSON.parse(raw); return profileProblem(d) === "" ? d : null; } catch { return null; }
}
// ---------- MC-PRIVACY-01: exclusive access, and deleting all MoneyCompass data in this browser ----------
// PRIV-02 (fail safe). Every MoneyCompass page holds the Web Lock "mc-access" in SHARED mode, taken BEFORE it opens the storage and kept until the
// page is closed. Deleting everything needs the same lock in EXCLUSIVE mode, and only if it is free at that moment: so the deletion is refused while
// any other MoneyCompass page is open, and a page opened during the deletion waits before it touches the storage until the deletion has finished
// (it then starts empty, it cannot write the deleted records back). Without Web Locks nothing can guarantee this: deleting everything is then not
// offered at all (canEraseAll), and an error of the lock manager refuses it. The revision check of every save stays in force as before.
// Final deletion safety (MC-PRIVACY-01 Rev2): the result of taking the lock is never ignored. "held": as described; "unsupported" (no Web Locks):
// the page works as before, deleting everything is not offered; "failed" (Web Locks present, the request refused or thrown, also after one retry):
// the page does not open the storage (startStorage), and a page that does not hold the lock never deletes everything.
// Older versions: a page of Build 317 or earlier knows nothing of this lock. Shown with the real files (tests/compat/cross-version-erase.mjs): when
// such a page is still open (without a service worker, or after a hard reload of the other tab) it saves the deleted data again, as a recovery copy,
// after the deletion. This version cannot detect such a page reliably, so deleting everything at once is NOT OFFERED (eraseAllUnavailable); the
// operation itself stays as it is, unchanged and tested, until a later version can offer it safely.
const OLDER_VERSIONS_SAFE = false;
const ACCESS = "mc-access";
let access = null;                                                       // { release, done } while this page holds the shared lock
let coordination = "";                                                   // the result of this page's last attempt: "held" | "unsupported" | "failed"
const lockManager = () => globalThis.navigator?.locks;
/** True when this browser can guarantee exclusive access (Web Locks with query): only then is "delete everything" offered. */
export const canEraseAll = () => typeof lockManager()?.request === "function" && typeof lockManager()?.query === "function";
/** Take the shared lock of an open MoneyCompass page (waits while a deletion holds it exclusively): "held", "unsupported" (no Web Locks in this
 *  browser) or "failed" (the browser refused the request, also when asked once more). */
async function holdAccess() {
  if (access) return "held";
  if (!canEraseAll()) return "unsupported";
  for (let attempt = 0; attempt < 2; attempt++) if (await requestShared()) return "held";
  return "failed";
}
function requestShared() {
  return new Promise(resolve => {
    try {
      const me = { release: null, done: null }, held = new Promise(r => { me.release = r; });
      // (the callback may run before request() returns: it must not use the promise request() returns)
      me.done = lockManager().request(ACCESS, { mode: "shared" }, () => { access = me; resolve(true); return held; });
      me.done.then(() => resolve(false), () => {
        resolve(false);
        if (access === me) { access = null; coordination = "failed"; if (storageReady()) failStorage("coordination"); }   // the browser took the lock away: never go on without it
      });
    } catch { resolve(false); }
  });
}
/** Why deleting everything at once is not offered on this page: "unsupported" (no Web Locks), "coordination" (this page could not take part in
 *  the coordination), "older-versions" (pages of older versions cannot be detected, see above); "" when it is offered. */
export function eraseAllUnavailable() { return !canEraseAll() ? "unsupported" : !access ? "coordination" : OLDER_VERSIONS_SAFE ? "" : "older-versions"; }
async function dropAccess() { const a = access; if (!a) return; access = null; a.release(); try { await a.done; } catch { /* released anyway */ } }
/** The number of OTHER MoneyCompass pages open in this browser (holders of the shared lock); null when the browser cannot tell. */
export async function otherPages() {
  if (!canEraseAll()) return null;
  try { const q = await lockManager().query(); return Math.max(0, (q.held || []).filter(l => l.name === ACCESS).length - (access ? 1 : 0)); }
  catch { return null; }
}
/** MoneyCompass's own caches: exactly the names its service worker gives them ("moneycompass-v<number>"); never another cache of the website. */
export const APP_CACHE = /^moneycompass-v\d+$/;
/** PRIV-03: remove the offline copy of MoneyCompass only: its version caches, and only the service worker registered for the app's own folder with
 *  the app's own script (other applications of the same website keep theirs). Returns what was removed. */
export async function removeAppFiles(base = globalThis.location?.href) {
  const out = { caches: [], registrations: [] };
  try { for (const k of await caches.keys()) if (APP_CACHE.test(k) && (await caches.delete(k))) out.caches.push(k); } catch { /* no Cache Storage */ }
  try {
    const scope = new URL("./", base).href, script = new URL("sw.js", base).href;
    for (const reg of await navigator.serviceWorker.getRegistrations()) {
      const url = (reg.active || reg.waiting || reg.installing)?.scriptURL;
      if (reg.scope === scope && url === script && (await reg.unregister())) out.registrations.push(reg.scope);
    }
  } catch { /* no service worker */ }
  return out;
}
/**
 * Delete ALL MoneyCompass data of this website in this browser: every profile, every recovery copy, the links to backup files, and every
 * MoneyCompass setting in the local storage (preferences, licence key, profile pictures, downloaded rates and prices, older copies of the data).
 * With appFiles, also the offline copy of the program (removeAppFiles). Files outside the browser (backups, exports) are NOT touched.
 * Only with exclusive access (see above); refused otherwise. After it, this page saves nothing any more; the caller reloads it.
 * onLocked: called once exclusive access is held, before anything is deleted (tests use it to open another page at that moment).
 * Result: { ok: true, keys, appFiles } or { ok: false, error: "unsupported" | "coordination" | "other-pages" (count, or null) | "storage" }.
 */
export async function eraseAllLocalData({ appFiles = false, onLocked = null } = {}) {
  if (!canEraseAll()) return { ok: false, error: "unsupported" };
  if (!access) return { ok: false, error: "coordination" };             // this page does not hold its shared lock: it cannot take part safely
  const was = State.storage;
  State.storage = { state: "erasing", reason: "" };                      // no new save starts (writable() is false from here)
  clearTimeout(retryTimer); try { await queue; } catch { /* a failed save stays failed */ }
  const undo = async r => {                                               // nothing deleted: this page goes on as before, once it holds its lock again
    State.storage = was;
    if ((coordination = await holdAccess()) !== "held") { failStorage("coordination"); return r; }   // never without it (the page asks to be reloaded)
    if (dirty && writable()) persist(false); return r;
  };
  const others = await otherPages();
  if (others === null) return undo({ ok: false, error: "coordination" });
  if (others > 0) return undo({ ok: false, error: "other-pages", count: others });
  await dropAccess();
  let result;
  try {
    result = await lockManager().request(ACCESS, { mode: "exclusive", ifAvailable: true }, async lock => {
      if (!lock) return { ok: false, error: "other-pages", count: null };   // another page took the lock in the meantime
      if (onLocked) await onLocked();
      const r = await run(["profiles", "recovery", "handles", "meta"], "readwrite", t => {
        const M = t.objectStore("meta"), g = M.get("schema");
        g.onsuccess = () => { const schema = g.result; for (const n of ["profiles", "recovery", "handles", "meta"]) t.objectStore(n).clear(); if (schema) M.put(schema, "schema"); };
      });
      if (!r.ok) return { ok: false, error: "storage" };                    // the transaction failed as a whole: nothing was deleted
      State.storage = { state: "erased", reason: "" }; dirty = false;
      const keys = (store.keys() || []).filter(k => k.startsWith("mc-")); keys.forEach(k => store.remove(k));   // the migration-complete mark stays in the database: old copies are never imported again
      broadcast({ type: "erased" });
      return { ok: true, keys: keys.length, appFiles: appFiles ? await removeAppFiles() : null };
    });
  } catch { result = { ok: false, error: "coordination" }; }
  return result?.ok ? result : undo(result || { ok: false, error: "coordination" });
}
/** How many recovery copies of a profile are kept in this browser; null when they cannot be read. */
export async function recoveryCopiesLeft(id) { const r = await getEntries("recovery"); return r.ok ? r.value.filter(([, c]) => c?.profileId === id).length : null; }
/** PRIV-01: delete all recovery copies of one profile (the user's explicit choice). { ok: true } only when the transaction completed AND none of
 *  that profile's copies is left; left = how many are still there (null: could not be checked). Copies of other profiles are never touched. */
export async function deleteRecoveryCopiesOf(id) {
  const r = await run(["recovery"], "readwrite", t => { const R = t.objectStore("recovery"), all = R.getAll(); all.onsuccess = () => all.result.filter(c => c?.profileId === id).forEach(c => R.delete(c.rid)); });
  await refreshList();
  const left = await recoveryCopiesLeft(id);
  return { ok: !!r.ok && left === 0, left };
}
/** Remove one recovery copy (the user's explicit choice). */
export async function deleteRecoveryCopy(key) { const r = await run(["recovery"], "readwrite", t => { t.objectStore("recovery").delete(key); }); await refreshList(); return r.ok; }
/** Remove the oldest ROUTINE copies of a profile beyond KEEP_ROUTINE_COPIES; never "kept" or "unresolved" ones. Reports storage that is nearly full. */
async function pruneRoutine(id) {
  await run(["recovery"], "readwrite", t => {
    const R = t.objectStore("recovery"), all = R.getAll();
    all.onsuccess = () => all.result.filter(c => c.profileId === id && c.status === "routine").sort((a, b) => b.at - a.at).slice(KEEP_ROUTINE_COPIES).forEach(c => R.delete(c.rid));
  });
  try {
    const e = await navigator.storage?.estimate?.();
    if (e && e.quota && e.usage / e.quota > 0.8) say("mc-storage-nearly-full", { usage: e.usage, quota: e.quota });
  } catch { /* not supported */ }
}
/**
 * Replace the stored data of the open profile (restoring a file or a recovery copy, starting empty after a failed load, keeping the screen after a conflict).
 * (1) the data is validated here, whatever the caller did; (2) unsaved changes are committed first (a replacement never silently drops them);
 * (3) ONE transaction checks that the record is still the revision and text the user decided about, keeps a copy of exactly that text, and writes the
 * new data — all of it or nothing; (4) the result is read back. Returns { ok: true, copy } or { ok: false, error, copy? } with error "no-profile" |
 * "invalid" | "storage" | "unsaved" | "target-changed" | "write" | "verify".
 */
export async function replaceData(d) {
  const id = State.id;
  if (!storageReady()) return { ok: false, error: "storage" };
  if (!id) return { ok: false, error: "no-profile" };
  if (profileProblem(d) !== "") return { ok: false, error: "invalid" };    // malformed data never reaches normalise(), which would quietly empty what is wrong with it
  const incoming = normalise(JSON.parse(profileJSON(d)));
  if (!incoming.Settings.ProfileName) incoming.Settings.ProfileName = State.data.Settings.ProfileName;
  const text = profileJSON(incoming);
  const rec = State.recovery, conf = State.conflict;
  if (rec && rec.kind === "storage") return { ok: false, error: "storage" };
  if (!rec && !conf) { if (hasUnsavedChanges()) save(); if (!(await flush())) return { ok: false, error: "unsaved" }; }
  const expectRev = rec ? rec.rev : conf ? conf.theirsRev : rev, expectText = rec ? rec.raw : conf ? conf.theirsText : baseText;
  const r = await run(["profiles", "recovery"], "readwrite", t => {
    const P = t.objectStore("profiles"); let out = null;
    const g = P.get(id);
    g.onsuccess = () => {
      const cur = g.result, curText = cur ? cur.text : null;
      if ((cur ? cur.rev | 0 : 0) !== (expectRev | 0) || curText !== (expectText ?? null)) { out = { changed: true, curText, curRev: cur ? cur.rev | 0 : 0 }; return; }
      let copy = null;
      if (curText !== null) {
        const readable = classify(curText).kind === "ok";
        const k = copyRecord(id, rec ? (readable ? "replaced" : "unreadable") : conf ? "conflict-replaced" : "replaced", curText, !readable ? "unresolved" : conf ? "kept" : "routine");
        t.objectStore("recovery").put(k, k.rid); copy = k.rid;
      }
      P.put(record(id, (expectRev | 0) + 1, text), id);
      out = { ok: true, copy, rev: (expectRev | 0) + 1 };
    };
    return () => out;
  });
  if (!r.ok) return { ok: false, error: "write", reason: r.reason, rolledBack: true };   // the transaction did not complete: nothing was changed
  const v = r.value;
  if (v?.changed) {                                                  // it changed since the user decided: show what is stored now, replace nothing
    const k = classify(v.curText);
    if (v.curText === null) {                                        // the record went away (another window deleted it): what the user was shown is kept first
      const shown = rec?.raw ?? null;
      if (shown !== null) { const k = copyRecord(id, rec.kind === "invalid" ? "invalid" : "unreadable", shown, "unresolved"); await run(["recovery"], "readwrite", t => { t.objectStore("recovery").put(k, k.rid); }); }
      const w = copyRecord(id, "not-restored", text, "unresolved");   // what was about to be written (a file, a copy or the screen) is not lost either
      const kw = await run(["recovery"], "readwrite", t => { t.objectStore("recovery").put(w, w.rid); }); if (kw.ok) State.copyCount++;
      State.recovery = null; State.conflict = null; await openProfile(id);
    }
    else enterRecovery(id, k.kind === "ok" ? "stale" : (k.kind === "missing" ? "unreadable" : k.kind), v.curText, v.curRev);
    return { ok: false, error: "target-changed" };
  }
  const back = await getOne("profiles", id);
  if (!back.ok || back.value?.text !== text) { enterRecovery(id, "changed", back.ok ? back.value?.text ?? null : null, back.ok ? back.value?.rev | 0 : 0); return { ok: false, error: "verify", copy: v.copy }; }
  State.recovery = null; State.conflict = null; State.data = incoming; rev = v.rev; baseText = text; dirty = false; saveFailed = false; snapshot();
  await pruneRoutine(id); await refreshList();
  broadcast({ type: "commit", id, rev }); say("mc-saved"); status();
  return { ok: true, copy: v.copy };
}
/** After a failed load: an empty profile with the same language, theme and name (the unreadable text is kept as a recovery copy). */
export function startEmptyProfile() {
  const d = newData(), s = State.data.Settings;
  Object.assign(d.Settings, { Language: s.Language, Design: s.Design, ProfileName: s.ProfileName });
  return replaceData(d);
}
/** Put a recovery copy back as the open profile (what is stored now is kept as a recovery copy first). */
export async function restoreFromCopy(key) {
  const d = await recoveryCopyData(key); if (!d) return { ok: false, error: "unreadable-copy" };
  return replaceData(d);
}
/** Write what is on screen to storage after a "stale"/"changed" recovery or a conflict (what is stored is kept as a recovery copy). */
export const keepScreenData = () => replaceData(State.data);

export const picture = () => store.get("mc-pic:" + State.id);
export const setPicture = url => url ? store.set("mc-pic:" + State.id, url) : store.remove("mc-pic:" + State.id);

export function currentName() {
  const n = (State.data.Settings.ProfileName || "").trim();
  if (n) return n;
  return license.current?.name || T("My profile");   // MC-RELEASE-01 (FR-15): was "Demo User"; the demo profile has its own name
}
export function initials(name) {
  const w = name.split(" ").filter(Boolean);
  if (!w.length) return "?";
  if (w.length === 1) return w[0].slice(0, 2).toUpperCase();
  return (w[0][0] + w[w.length - 1][0]).toUpperCase();
}

// ---------------------------------------------------------------- translations

export const LANGS = [["en", "English"], ["pl", "Polski"]];
export function lang() {
  const s = State.data.Settings;
  if (!LANGS.some(l => l[0] === s.Language)) {
    let pick = "";
    try { pick = store.get("mc-lang") || ""; } catch { /* none */ }
    if (!LANGS.some(l => l[0] === pick)) pick = (navigator.language || "en").slice(0, 2).toLowerCase();
    s.Language = LANGS.some(l => l[0] === pick) ? pick : "pl";   // made for Poland: Polish unless the browser speaks English
    save();
  }
  return s.Language;
}
export function T(english, ...args) {
  const l = lang();
  let text = english;
  if (l !== "en") text = (TABLE[l] && TABLE[l][english]) || (EXTRA[l] && EXTRA[l][english]) || (NEW[l] && NEW[l][english]) || (ADV[l] && ADV[l][english]) || english;
  if (text.includes("zł")) text = withCurrency(text);
  return args.length ? text.replace(/\{(\d+)\}/g, (m, i) => (args[i] ?? m)) : text;
}
// ---------- Main currency of the profile (Settings): PLN, EUR or USD. All amounts without their own currency are in it. ----------
export const CURRENCY_NAMES = { PLN: "złoty", EUR: "euro", USD: "dollars" };
export const mainCur = () => State.data?.Settings?.Currency || "PLN";
const SYMBOL = { PLN: "zł", EUR: "€", USD: "$" };
/** Texts written for złoty: "(zł)" and "złoty" follow the main currency. */
function withCurrency(text) {
  const c = mainCur(); if (c === "PLN") return text;
  return text.replace(/\(zł\)/g, "(" + SYMBOL[c] + ")").replace(/złotych|złote|złoty|Złoty/g, CURRENCY_NAMES[c]);
}
/** 1 unit of a currency in złoty (NBP rates); 0 when not known yet, and 0 for a currency the app has no rate for (MC-CALC-01: was 1). */
export const plnRate = (cur, s = State.data?.Settings || {}) => { const r = cur === "PLN" ? 1 : cur === "USD" ? +s.UsdToPln : cur === "EUR" ? +s.EurToPln : 0; return Number.isFinite(r) && r > 0 ? r : 0; };
/** A fixed amount in złoty (Polish limits and rules, bank offers) in the main currency; null when that currency's rate is not known
 *  (MC-CALC-01: was the złoty amount unchanged, i.e. an assumed rate of 1). */
export const fromPln = v => { const r = plnRate(mainCur()); return r > 0 ? v / r : null; };
export function monthsCount(n) {
  switch (lang()) {
    case "pl": return n === 1 ? "1 miesiąc" : (n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14)) ? `${n} miesiące` : `${n} miesięcy`;
    default: return n === 1 ? "1 month" : `${n} months`;
  }
}
const locales = { en: "en-GB", pl: "pl-PL" };
export const locale = () => locales[lang()];
export const monthName = d => { d = parseDate(d); if (isNaN(d)) return "–"; const s = d.toLocaleDateString(locale(), { month: "long", year: "numeric" }); return s.charAt(0).toUpperCase() + s.slice(1); };
export const monthShort = d => { d = parseDate(d); return isNaN(d) ? "–" : d.toLocaleDateString(locale(), { month: "short" }).replace(".", ""); };

// ---------------------------------------------------------------- numbers

const nf = new Intl.NumberFormat("pl-PL", { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: "always" });
const round2 = v => Math.round((v + Number.EPSILON) * 100) / 100;
/** MC-CALC-01 rounding policy: amounts are kept as entered or calculated (binary floating point), every money amount shown is rounded
 *  half away from zero to the grosz here; a non-finite amount (NaN, ±Infinity) is never shown as a number: "–". Empty (null/undefined) is 0. */
const bad = v => typeof v === "number" && !Number.isFinite(v);
export const pln = v => { if (bad(v)) return "–"; const n = nf.format(round2(v || 0)).replace(/ /g, " "), c = mainCur(); return c === "EUR" ? n + " €" : c === "USD" ? (n.startsWith("-") ? "-$" + n.slice(1) : "$" + n) : n + " zł"; };
export const rate = v => bad(v) ? "–" : (v || 0).toFixed(2).replace(".", ",") + "%";
export function amount(v, cur) {
  if (bad(v)) return "–";
  const n = nf.format(round2(v || 0)).replace(/ /g, " ");
  return cur === "USD" ? "$" + n : cur === "EUR" ? "€" + n : cur === "PLN" ? n + " zł" : n + " " + cur;
}
/** MC-CALC-01 numeric input policy. Typed numbers follow the screen language:
 *   English: "," groups thousands, "." is the decimal mark ("1,234" = 1234; "1.234" = 1.234).
 *   Polish:  "," is the decimal mark, spaces (also no-break spaces) and "." group thousands ("1,234" = 1.234; "1 234,50" = 1234.5).
 *   In both: a mark that cannot group thousands (not followed by exactly 3 digits, or after more than 3 digits or a leading 0) is the
 *   decimal mark ("12,5", "1234,567", "0,125"); with both marks the last one is the decimal mark and the other must group by 3 digits.
 *   Polish "1.234" (a dot before exactly 3 digits) could mean 1234 or 1.234: it is AMBIGUOUS and is not read (status "ambiguous").
 *   Letters, exponents, "Infinity", broken grouping and amounts beyond ±1e12 are INVALID. Nothing invalid becomes 0.
 *   mode "data": files written by programs (broker and crypto exports): "." is always the decimal mark, "," groups thousands.
 *  Returns { value, status: "ok" | "empty" | "invalid" | "ambiguous" }. */
export const NUM_LIMIT = 1e12;
export function readNumber(text, mode) {
  if (text === null || text === undefined) return { value: null, status: "empty" };
  if (typeof text === "number") return Number.isFinite(text) && Math.abs(text) <= NUM_LIMIT ? { value: text, status: "ok" } : { value: null, status: "invalid" };
  const loc = mode || (State.data?.Settings ? lang() : "pl");
  let s = String(text).replace(/[\u00a0\u202f\u2007\t]/g, " ").trim().replace(/\s*(zł|%)$/i, "").trim();
  if (!s) return { value: null, status: "empty" };
  const invalid = { value: null, status: "invalid" };
  let sign = 1;
  if (/^[-−+]/.test(s)) { sign = s[0] === "+" ? 1 : -1; s = s.slice(1).trim(); }
  if (!/^[\d., ]+$/.test(s) || !/\d/.test(s)) return invalid;
  let intPart = s, frac = "";
  const groups = (str, ch) => new RegExp(`^\\d{1,3}(?:\\${ch}\\d{3})+$`).test(str);
  if (s.includes(" ")) {   // spaces only group thousands: 1 234 567 or 1 234,50
    const m = /^(\d{1,3}(?: \d{3})+)([.,]\d+)?$/.exec(s);
    if (!m) return invalid;
    intPart = m[1].replace(/ /g, ""); frac = m[2] ? m[2].slice(1) : "";
  } else if (/^[.,]|[.,]$|[.,]{2}/.test(s)) {
    if (!/^[.,]\d+$/.test(s)) return invalid;   // ",5" / ".5" = 0.5
    intPart = "0"; frac = s.slice(1);
  } else {
    const seps = s.replace(/\d/g, "");
    if (new Set(seps).size === 2) {
      const at = Math.max(s.lastIndexOf(","), s.lastIndexOf(".")), dec = s[at], grp = dec === "," ? "." : ",", head = s.slice(0, at);
      if (s.indexOf(dec) !== at || !groups(head, grp)) return invalid;
      intPart = head.split(grp).join(""); frac = s.slice(at + 1);
    } else if (seps.length > 1) {
      if (!groups(s, seps[0])) return invalid;
      intPart = s.split(seps[0]).join("");
    } else if (seps.length === 1) {
      const ch = seps[0], [a, b] = s.split(ch);
      const couldGroup = b.length === 3 && a.length <= 3 && a[0] !== "0";
      if (!couldGroup) { intPart = a; frac = b; }
      else if (loc === "pl") { if (ch === ",") { intPart = a; frac = b; } else return { value: null, status: "ambiguous" }; }
      else if (ch === ",") intPart = a + b;   // English and data: "1,234" = 1234
      else { intPart = a; frac = b; }
    }
  }
  const n = sign * Number(intPart + (frac ? "." + frac : ""));
  if (!Number.isFinite(n) || Math.abs(n) > NUM_LIMIT) return invalid;
  return { value: n === 0 ? 0 : n, status: "ok" };
}
/** A typed number → number, or null when it is empty, invalid or ambiguous (see readNumber). */
export const num = (text, mode) => readNumber(text, mode).value;
/** Why a typed number cannot be used, in the screen language; "" when it can (or is empty). */
export function numberProblem(text, mode) {
  const r = readNumber(text, mode), t = String(text ?? "").trim();
  if (t === UNKNOWN_SHOWN) return T("The stored amount could not be read. Type the correct amount (0 if it really is zero).");
  if (r.status === "ambiguous") return T("“{0}” is unclear: it could be {1} or {2}. Type it without the dot ({1}) or with a decimal comma ({2}).", t, t.replace(".", ""), t.replace(".", ","));
  if (r.status === "invalid") return T("“{0}” is not a number this app can read. Use digits with one decimal mark, e.g. 1,234.56.", t);
  return "";
}
/** Loan interest rate as typed: "" when usable (empty = 0 %), otherwise why not. 100 % a year or more is treated as a typing mistake
 *  (MC-CALC-01 plausibility rule, CALC-013; it is not a legal limit). */
/** MC-CALC-01 Rev2: the yearly nominal loan rates this calculator SUPPORTS. An engineering policy awaiting owner confirmation, not a legal
 *  or mathematical limit:
 *  - below 0 %: possible in principle, but not modelled here → refused as unsupported;
 *  - from 100 % a year: mathematically possible, but far outside loans the app is meant for and almost always a typing error → refused;
 *  - above the Polish legal maximum interest (rates.js maxLegalRate) but below 100 %: accepted, and the debt advice warns about it.
 *  Mathematically impossible is only a monthly rate of −100 % or less (−1 200 % a year), inside the refused range. An entered rate is never
 *  clamped or changed: the user is told why it cannot be used and corrects it. */
export const LOAN_RATE_SUPPORTED = { min: 0, below: 100 };
export function loanRateProblem(text, mode) {
  const p = numberProblem(text, mode); if (p) return p;
  const v = num(text, mode);
  if (v === null) return "";
  if (v < LOAN_RATE_SUPPORTED.min) return T("A negative interest rate ({0}%) is not supported by this calculator. Enter the yearly rate from your loan agreement.", String(text).trim());
  if (v >= LOAN_RATE_SUPPORTED.below) return T("{0}% a year is outside the range this calculator supports (0 to below {1}%). Check the number and enter the yearly rate from your loan agreement.", String(text).trim(), LOAN_RATE_SUPPORTED.below);
  return "";
}
// MC-TECH-01 Rev2 (L-12): an amount that could not be read (NaN) is shown in a form as "?", which the number check refuses: the form cannot save it as 0 or
// as empty; the user types the right amount (0 when it really is zero).
export const UNKNOWN_SHOWN = "?";
export const plain = v => typeof v === "number" && Number.isNaN(v) ? UNKNOWN_SHOWN : (v === 0 || v) ? String(Math.round(v * 100) / 100).replace(".", ",") : "";

// ---------------------------------------------------------------- license

const PUBLIC_KEY = "MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE13kV127//P+BWPUsOX3hN2RZLj+EKAP2ANQYpknXmmsCAH2Bfb6osIz6+ro1qe7t+fZCXUuZrL1bRKu5CIvhEA==";
const ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
const EPOCH = Date.UTC(2020, 0, 1);

function fromBase32(text) {
  const out = []; let buffer = 0, bits = 0;
  for (const raw of text) {
    const c = raw === "I" || raw === "L" ? "1" : raw === "O" ? "0" : raw;
    const v = ALPHABET.indexOf(c);
    if (v < 0) return null;
    buffer = ((buffer << 5) | v) & 0xffffff; bits += 5;
    if (bits >= 8) { out.push((buffer >> (bits - 8)) & 0xff); bits -= 8; }
  }
  return new Uint8Array(out);
}
const dayToDate = days => { const d = new Date(EPOCH + days * 86400000); return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); };

function readPayload(p) {
  if (p.length < 7 || (p[0] !== 1 && p[0] !== 2)) return null;
  const u16 = i => p[i] | (p[i + 1] << 8);
  const issued = dayToDate(u16(1)), expDays = u16(3), pro = (p[5] & 1) === 1, len = p[6];
  const dec = new TextDecoder();
  const expires = expDays === 0 ? null : dayToDate(expDays);
  if (p[0] === 1) {
    if (p.length !== 7 + len) return null;
    return { name: dec.decode(p.slice(7, 7 + len)), pro, issued, expires, email: "" };
  }
  if (p.length < 8 + len) return null;
  const elen = p[7 + len];
  if (p.length !== 8 + len + elen) return null;
  return { name: dec.decode(p.slice(7, 7 + len)), pro, issued, expires, email: dec.decode(p.slice(8 + len, 8 + len + elen)) };
}

let publicKey = null;
export async function verifyKey(key) {
  try {
    if (!key || !key.trim()) return null;
    const clean = key.toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!clean.startsWith("MC1")) return null;
    const bytes = fromBase32(clean.slice(3));
    if (!bytes || bytes.length <= 64 + 7) return null;
    const payload = bytes.slice(0, bytes.length - 64), sig = bytes.slice(bytes.length - 64);
    if (!publicKey) {
      const raw = Uint8Array.from(atob(PUBLIC_KEY), c => c.charCodeAt(0));
      publicKey = await crypto.subtle.importKey("spki", raw, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    }
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, publicKey, sig, payload);
    return ok ? readPayload(payload) : null;
  } catch { return null; }
}

export const license = {
  current: null,
  get expired() { return !!(this.current && this.current.expires && today() > this.current.expires); },
  get isPro() { return !!(this.current && this.current.pro && !this.expired); },
  async load() { this.current = await verifyKey(store.get("mc-license") || ""); },
  async activate(key) {
    const info = await verifyKey(key);
    if (!info) return T("This license key is not valid. Please check that you copied all of it.");
    if (info.expires && today() > info.expires) return T("This license key ended on {0}.", fmtDate(info.expires));
    store.set("mc-license", key.trim()); this.current = info; return null;
  },
  remove() { store.remove("mc-license"); this.current = null; },
  get status() {
    const l = this.current;
    if (!l) return T("Free version");
    if (this.expired) return T("Pro license of {0} ended on {1}", l.name, fmtDate(l.expires));
    return l.expires ? T("Pro – licensed to {0}, valid until {1}", l.name, fmtDate(l.expires)) : T("Pro – licensed to {0}", l.name);
  },
};
export const FREE_EXPORTS = 3;
export const freeExportsLeft = () => Math.max(0, FREE_EXPORTS - (State.data.Settings.FreeExportsUsed || 0));

// ---------------------------------------------------------------- modules

/** Filled in by other files at start (avoids circular imports): investmentsTotal(d) from investments.js. */
export const Hooks = { investmentsTotal: null };
export const MODULES = [
  { code: "loans", name: "Loans & debts", description: "Credits and loans: what is left to pay, monthly payments and when you are debt-free." },
  { code: "budget", name: "Budget plan", description: "Monthly limits per expense category and your savings goals: how much to set aside each month." },
  { code: "calendar", name: "Calendar", description: "Everything that comes back every month – salary, bills, subscriptions, savings – in a calendar, with a preview of the next 1 to 12 months." },
  { code: "taxes", name: "Taxes & Payroll", description: "A rough estimate of gross and net pay in Poland: insurance, income tax and the tax bracket you are in. Rates are kept in one file and updated each year." },
  { code: "investments", name: "Investments", description: "Crypto platforms and brokers in one place: what you hold, how it is spread, what it costs and how healthy the portfolio is. Beta." },
];
/** What is saved for a goal: the balance of its linked savings account, or the amount typed in. */
export function goalSaved(g, d = State.data) {
  const h = g.HoldingId && d.Holdings.find(x => x.Id === g.HoldingId);
  return h ? Calc.toPln(h.Amount, h.Currency, d.Settings) : (g.Saved || 0);   // null: the account's currency has no rate yet
}
/** What a goal needs a month: (target − saved) ÷ whole calendar months until the target month (at least 1; overdue → 1, the whole rest now).
 *  perMonth is null when it cannot be known (saved amount in a currency without a rate, missing or invalid target date or target). */
export function goalMonthly(g, d = State.data) {
  const saved = goalSaved(g, d), t = parseDate(g.TargetDate || null), target = +g.Target;
  if (saved === null || !g.TargetDate || isNaN(t) || !Number.isFinite(target) || !Number.isFinite(saved)) return { perMonth: null, months: null, saved, overdue: false };
  const diff = (t.getFullYear() - today().getFullYear()) * 12 + t.getMonth() - today().getMonth(), months = Math.max(1, diff);
  return { perMonth: saved >= target ? 0 : (target - saved) / months, months, saved, overdue: diff < 0 };
}
/** Savings rate as text: below −100% the number means nothing (you spend many times what comes in), so it says so. */
export const savingsRateText = (left, income) => { if (!(income > 0) || !Number.isFinite(income) || !Number.isFinite(left)) return "–";   // MC-CALC-01: no income → not available (was Infinity/NaN)
  const r = Math.round(left / income * 100); return r < -100 ? "< −100%" : r + "%"; };
export const moduleOn = code => license.isPro && State.data.Settings.Modules.includes(code);
export function setModule(code, on) {
  const list = State.data.Settings.Modules.filter(m => m !== code);
  if (on) list.push(code);
  State.data.Settings.Modules = list; save();
}

// ---------------------------------------------------------------- categories

export const OTHER = "Other";
export const BANK_FEES = "Bank fees";
const BUILT_IN = [
  ["Housing / rent", true, "🏠"], ["Electricity, gas, water, heating", true, "💡"], ["Internet & phone", true, "📱"],
  ["Food & groceries", true, "🛒"], ["Transport / fuel", true, "⛽"], ["Car insurance & service", true, "🚗"],
  ["Health & medicine", true, "💊"], ["Insurance", true, "🛡️"], ["Loan payments", true, "🏦"],
  ["Restaurants & takeaway", false, "🍽️"], ["Subscriptions", false, "📺"], ["Hobbies & leisure", false, "🎮"],
  ["Shopping", false, "🛍️"], ["Travel", false, "✈️"], [BANK_FEES, false, "🧾"],
].map(([Name, Essential, Icon]) => ({ Name, Essential, Icon, Custom: false }));
const OTHER_CAT = { Name: OTHER, Essential: false, Icon: "📦", Custom: false };
export const ICON_CHOICES = ["🏠", "💡", "📱", "🛒", "⛽", "🚗", "💊", "🛡️", "🏦", "🍽️", "📺", "🎮", "🛍️", "✈️", "📦",
  "👶", "🐶", "🐱", "🎓", "📚", "💇", "👗", "👟", "🎁", "🎉", "🏋️", "⚽", "🎵", "🎬", "🍺",
  "☕", "🚌", "🚲", "🅿️", "🔧", "🧾", "💼", "💻", "🖨️", "🌱", "🧹", "🏥", "🦷", "👓", "💰", "🚬",
  "👨‍👩‍👧", "👪", "🧒", "🧸", "💍", "🎂", "👵", "🏡", "🐾", "🐟", "🐦", "🐴", "🐰", "🦜",
  "👦", "👧", "📈", "💹", "🪙", "💳", "🏧", "💵", "💶"];

export const categories = () => [...BUILT_IN, ...State.data.Categories.map(c => ({ ...c, Custom: true })), OTHER_CAT];
export function findCategory(name) {
  if (name === OTHER) return OTHER_CAT;
  return BUILT_IN.find(c => c.Name === name) || (State.data.Categories.find(c => c.Name === name) ? { ...State.data.Categories.find(c => c.Name === name), Custom: true } : null);
}
export const categoryIcon = name => license.isPro ? (findCategory(name)?.Icon || "") : "";
export const categoryLabel = name => { const i = categoryIcon(name); return i ? `${i}  ${T(name)}` : T(name); };
export function addCategory(name, essential, icon) {
  name = (name || "").trim();
  if (!name) return T("Please enter a name.");
  if (name.length > 40) return T("Please use a shorter name (up to 40 letters).");
  const lower = s => s.toLowerCase();
  if (categories().some(c => lower(c.Name) === lower(name) || lower(T(c.Name)) === lower(name))) return T("This category already exists.");
  const stem = s => s.trim().toLowerCase().replace(/s+$/, "");
  const similar = categories().find(c => stem(c.Name) === stem(name) || stem(T(c.Name)) === stem(name));
  if (similar) return T("A very similar category already exists: {0}", T(similar.Name));
  State.data.Categories.push({ Name: name, Essential: !!essential, Icon: icon || "" }); save();
  return null;
}
/** Change one of your own categories: name, icon and essential. A new name follows everywhere (expenses, budget,
 *  regular payments, learned shops); "essential" is also applied to the expenses already in it. Returns an error text or null. */
export function updateCategory(oldName, name, essential, icon) {
  const d = State.data, c = d.Categories.find(x => x.Name === oldName);
  if (!c) return T("This category no longer exists.");
  name = (name || "").trim();
  if (!name) return T("Please enter a name.");
  if (name.length > 40) return T("Please use a shorter name (up to 40 letters).");
  const lower = s => s.toLowerCase();
  if (lower(name) !== lower(oldName) && categories().some(x => x.Name !== oldName && (lower(x.Name) === lower(name) || lower(T(x.Name)) === lower(name)))) return T("This category already exists.");
  Object.assign(c, { Name: name, Essential: !!essential, Icon: icon || "" });
  for (const e of d.Expenses) if (e.Category === oldName) { e.Category = name; e.Essential = !!essential; }
  for (const b of d.Budgets) if (b.Category === oldName) b.Category = name;
  for (const r of d.Recurring || []) if (r.Category === oldName) r.Category = name;
  for (const r of d.Settings.CategoryRules || []) if (r.Category === oldName) r.Category = name;
  save();
  return null;
}
/** Change the main currency of a profile: every amount that has no currency of its own is converted once at today's NBP rate
 *  (expenses, inflows, transfers, loans, goals, budget limits, regular payments, offers, emergency fund costs, statement analyses,
 *  the bin). Savings entries and income sources keep their own currency and are shown converted. Returns an error text or null. */
/** Changes the main currency and converts every amount kept in it. Resolves to null only once the converted profile is STORED
 *  (MC-CALC-01 Rev2); otherwise to the reason, and this window shows the original amounts again. */
export async function convertProfile(d, to) {
  const s = d.Settings, from = s.Currency || "PLN";
  if (to === from) return null;
  const a = plnRate(from, s), b = plnRate(to, s);
  if (!(a > 0) || !(b > 0)) return T("The exchange rates are not known yet. Connect to the internet (NBP rates) or enter them in Savings → Exchange rates.");
  // MC-CALC-01 Rev2: not started when the profile cannot be saved now (recovery view, unresolved conflict, storage not ready)
  if (d !== State.data || !writable()) return T("Your profile cannot be saved right now, so the main currency was not changed.");
  // MC-TECH-01 Rev2 (L-12): an amount that cannot be read has no known value to convert (its original text is in the old currency)
  if (!amountsKnown(d)) return T("Some stored amounts cannot be read, so the main currency was not changed. Correct them first (Correct amounts).");
  noteHoldingAmounts();                                              // (what the save would add anyway, so the comparison below is exact)
  // MC-CALC-01: converted on a copy and adopted only when every amount stays a finite number (all-or-nothing; nothing half-converted)
  const live = d; d = JSON.parse(JSON.stringify(live));
  const original = JSON.parse(JSON.stringify(live));
  const s2 = d.Settings; let broken = false;
  const f = a / b, r = v => { if (typeof v !== "number") return v; const x = Math.round(v * f * 100) / 100; if (!Number.isFinite(x)) broken = true; return x; };
  const fix = (o, keys) => { if (o) for (const k of keys) if (typeof o[k] === "number") o[k] = r(o[k]); };
  const byKind = {
    expense: o => fix(o, ["Amount"]), received: o => fix(o, ["Amount"]), transfer: o => fix(o, ["Amount"]),
    loan: o => { fix(o, ["Remaining", "MonthlyPayment", "Original", "InterestPaid"]); (o.Extra || []).forEach(e => fix(e, ["Amount"])); },
    goal: o => fix(o, ["Target", "Saved"]), budget: o => fix(o, ["MonthlyLimit"]), recurring: o => fix(o, ["Amount"]),
    offer: o => fix(o, ["Amount", "PromoLimit"]),
    check: o => { fix(o, ["Opening", "Closing", "Average", "Deposits", "Withdrawals", "Interest", "Tax", "Fees"]);
      (o.Months || []).forEach(m => fix(m, ["End", "Average", "Interest", "Fees", "Credits", "Debits"])); (o.Types || []).forEach(t => fix(t, ["Interest"])); },
  };
  d.Expenses.forEach(byKind.expense); d.Received.forEach(byKind.received); (d.Transfers || []).forEach(byKind.transfer);
  d.Loans.forEach(byKind.loan); d.Goals.forEach(byKind.goal); d.Budgets.forEach(byKind.budget); (d.Recurring || []).forEach(byKind.recurring);
  d.Offers.forEach(byKind.offer); (d.SavingsChecks || []).forEach(byKind.check);
  for (const x of d.Deleted || []) byKind[x.Kind]?.(x.Item);
  fix(s2, ["MonthlyEssentials", "YearlyCosts"]);
  if (s2.SavingsHistory) for (const k in s2.SavingsHistory) s2.SavingsHistory[k] = r(s2.SavingsHistory[k]);
  if (broken) return T("The amounts cannot be converted with these exchange rates (a result would not be a valid number). Nothing was changed.");
  s2.Currency = to;
  const adopt = src => { for (const k of Object.keys(live)) if (!(k in src)) delete live[k]; Object.assign(live, src); };
  adopt(d);
  const converted = JSON.stringify(live);
  if (await save()) return null;                                     // the storage transaction committed the converted profile
  // Not stored: a failed transaction wrote nothing (the stored amounts are the original ones); a conflict kept the converted version as a
  // recovery copy in the same transaction. This window goes back to the original amounts, unless something was typed meanwhile (then the
  // converted data and that change stay in this window, and saving is tried again as for any change).
  const untouched = JSON.stringify(live) === converted;
  if (untouched) adopt(original);
  if (State.conflict) return T("This profile was changed in another window, so the main currency was not changed. The converted version is kept in Recovery copies.");
  return untouched ? T("The converted amounts could not be saved, so the main currency was not changed. Your amounts are as before.")
    : T("The converted amounts could not be saved yet. They stay in this window and saving is tried again.");
}
export function removeCategory(name) {
  const d = State.data;
  d.Categories = d.Categories.filter(c => c.Name !== name);
  d.Expenses.forEach(e => { if (e.Category === name) e.Category = OTHER; });
  d.Budgets = d.Budgets.filter(b => b.Category !== name);
  for (const r of d.Recurring || []) if (r.Category === name) r.Category = OTHER;
  d.Settings.CategoryRules = (d.Settings.CategoryRules || []).filter(r => r.Category !== name);   // shops learned for it: forgotten
  save();
}

// ---------------------------------------------------------------- money maths (Calc.cs)

export const BELKA = 0.19;
export const LOAN_CATEGORY = "Loan payments";
export const ONE_TIME = "One-time";
export const FREQUENCIES = [["Monthly", 1], ["Every 2 weeks", 26 / 12], ["Weekly", 52 / 12], ["Daily", 365.25 / 12], ["Quarterly", 1 / 3],
  ["Twice a year", 1 / 6], ["Yearly", 1 / 12], [ONE_TIME, 0]];
// Your own repeat: "Every:3:d" = every 3 days, "Every:2:w" = every 2 weeks, "Every:5:m" = every 5 months
const CUSTOM = /^Every:(\d{1,3}):([dwm])$/;
export const customFrequency = (n, unit) => `Every:${Math.max(1, Math.min(999, Math.round(n) || 1))}:${unit}`;
export const parseCustom = f => { const m = CUSTOM.exec(f || ""); return m ? { n: +m[1], unit: m[2] } : null; };
/** How a repeat is shown: "Monthly", "Every 3 days"… */
export function freqLabel(f) {
  const c = parseCustom(f);
  if (!c) return T(f || "Monthly");
  return T(c.unit === "d" ? (c.n === 1 ? "Daily" : "Every {0} days") : c.unit === "w" ? (c.n === 1 ? "Weekly" : "Every {0} weeks") : (c.n === 1 ? "Monthly" : "Every {0} months"), c.n);
}
export const RECEIVED = { income: "income", salary: "salary", none: "none" };

/** Is this expense the regular payment r on day n (already imported, so it must not be counted twice)?
 *  Within 5 days and about the same amount – and the same category, or the name in the description, or the exact amount.
 *  So a 42 zł gym membership is not mistaken for a 42,50 zł shopping trip a day later. */
export function isRecurringPayment(e, r, n) {
  if (Math.abs(parseDate(e.Date) - n) > 5 * 86400000) return false;
  const diff = Math.abs(e.Amount - r.Amount);
  if (!(diff <= r.Amount * 0.05)) return false;        // MC-RELEASE-01 (FR-03): an unknown amount (NaN) matches nothing
  if (e.Category === (r.Category || OTHER) || diff < 0.005) return true;
  const word = matchKey(r.Name).split(" ").find(w => w.length >= 3);
  return !!word && matchKey(e.Description).includes(word);
}
// MC-RELEASE-01 (FR-01): when the records of a profile begin. Carried (in memory only) by data limited to a period, so that a chosen month is not
// mistaken for the month in which recording started.
const SINCE = Symbol("recorded since");
const DAY = 86400000, MONTH_DAYS = 365.25 / 12;
const daysFrom = (a, b) => Math.round((b - a) / DAY);
/** How a monthly amount is estimated when no calendar month is complete yet (Calc.coverage): from this many days on … */
export const ESTIMATE_MIN_DAYS = 7;
/** … and only for categories with entries on at least this many different days; everything else counts once, as recorded. */
export const ESTIMATE_MIN_ENTRIES = 3;
export const Calc = {
  /** How many of the latest months with outflows count as "your data" (3 normally; the Overview period picker changes it for one render). */
  maxMonths: 3,
  /** Overview period: "all", "n2", "n3", "n6" (latest months) or "m:<year*12+month>" (one month). Returns the data limited to it. */
  scope(d, period) {
    const months = this.groupMonths(this.countedExpenses(d)), since = this.recordedSince(d);
    let from = null, to = null, n = 3, label = "";
    // MC-RELEASE-01 (FR-01): "the last n months" are complete months; the running month is used only when there is no complete one yet
    const whole = months.filter(m => this.isWholeMonth(m.start, since)), last = k => (whole.length ? whole : months).slice(0, k);
    const limit = k => { const m = last(k); if (m.length) from = m[m.length - 1].start; if (whole.length) to = monthStart(today()); label = T("Last {0} months", k); };
    if (period === "all") { n = 999; label = T("All data"); }
    else if (/^n\d+$/.test(period)) { n = +period.slice(1); limit(n); }
    else if (period.startsWith("m:")) { const m = months.find(x => x.key === +period.slice(2)); n = 1; if (m) { from = m.start; to = addMonths(m.start, 1); label = monthName(m.start); } }
    else limit(3);
    const inR = x => { const t = parseDate(x.Date); return (!from || t >= from) && (!to || t < to); };
    return { data: from || to ? { ...d, [SINCE]: since, Expenses: d.Expenses.filter(inR), Received: d.Received.filter(inR), Transfers: d.Transfers.filter(inR) } : d, n, label, months };
  },
  emergency(s) {
    // MC-TECH-01 Rev2 (L-12): "?? 0", not "|| 0": an unknown (NaN) setting keeps the result unknown instead of counting as 0
    const monthly = (s.MonthlyEssentials ?? 0) + (s.YearlyCosts ?? 0) / 12;
    const buffer = 1 + (s.BufferPercent ?? 0) / 100;
    return { monthly, three: monthly * 3 * buffer, six: monthly * 6 * buffer, target: monthly * (s.EmergencyMonths ?? 0) * buffer };
  },
  /** MC-RELEASE-01 (O-11): what is known about the emergency fund, in words. MoneyCompass knows a target (from the costs the user entered) and which savings
   *  are marked "safe money". It does not know which savings are really kept for emergencies, so savings alone are never called an emergency fund. */
  emergencyState(d) {
    const p = this.portfolio(d), target = this.emergency(d.Settings).target;
    if (target > 0) return { key: "target", target, safe: p.safe, title: "", text: T("Counted are all savings you marked as safe money ({0}). MoneyCompass does not know which of them you really keep for emergencies.", pln(p.safe)) };
    const title = T("No emergency fund target set");
    if (Number.isNaN(p.safe)) return { key: "unknown", target: 0, safe: NaN, title, text: T("The amount of your safe savings is not known.") };
    if (p.safe > 0) return { key: "savings", target: 0, safe: p.safe, title, text: T("You have recorded {0} of safe savings. Whether that is your emergency fund depends on how much you want to keep for emergencies: set a target to see how far it reaches.", pln(p.safe)) };
    if (d.Holdings.some(h => h.Amount > 0)) return { key: "unsafe", target: 0, safe: p.safe, title, text: T("You have recorded savings, but none of them is marked as safe money.") };
    return { key: "none", target: 0, safe: 0, title, text: T("No savings are recorded yet.") };
  },
  groupMonths(expenses) {
    const map = new Map();
    for (const e of expenses) {
      const d = parseDate(e.Date); if (isNaN(d)) continue;   // MC-CALC-01: an entry without a real date belongs to no month (was: today's month)
      const key = d.getFullYear() * 12 + d.getMonth();
      if (!map.has(key)) map.set(key, { key, start: monthStart(d), items: [] });
      map.get(key).items.push(e);
    }
    return [...map.values()].sort((a, b) => b.key - a.key);
  },
  /** The day of the oldest expense, money received or transfer: from here on the profile is being recorded. */
  recordedSince(d) { return d[SINCE] || ChartData.firstDate(d); },
  /** A calendar month is complete when it is over and recording had begun by its 5th day. That the last entry is on the 20th says nothing: most
   *  months have no entry on their last days. */
  isWholeMonth(start, since) { return start < monthStart(today()) && !!since && daysFrom(start, since) <= 4; },
  /** MC-RELEASE-01 (FR-01): what the amounts "per month" are based on. One rule for every page:
   *  1. "whole": the latest complete calendar months with outflows (up to maxMonths). Average = their total / their number. The running month and a first
   *     month that began part-way are left out. A month without any outflow is not counted as 0: it is left out and named in "gaps".
   *  2. No complete month yet – "recorded" (fewer than ESTIMATE_MIN_DAYS days): the amounts as entered, nothing is projected;
   *     "estimate": categories with entries on at least ESTIMATE_MIN_ENTRIES days are converted to a month by the days covered, everything else
   *     (a rent, an insurance, any payment marked 🔁 that comes once a month or less) counts once.
   *  weight(e) turns one entry into its part of the amount per month. */
  coverage(d) {
    const thisMonth = monthStart(today()), since = this.recordedSince(d);
    let all = this.groupMonths(this.countedExpenses(d));
    const none = { months: [], units: 0, days: 0, partial: false, short: false, basis: "", from: null, to: null, gaps: [], weight: () => 0 };
    if (!all.length) return none;
    const known = all.filter(m => m.start <= thisMonth); if (known.length) all = known;      // only dated in the future: used as entered
    const whole = all.filter(m => this.isWholeMonth(m.start, since)).slice(0, this.maxMonths);
    if (whole.length) {
      const n = whole.length, from = whole[n - 1].start, to = addDays(addMonths(whole[0].start, 1), -1), have = new Set(whole.map(m => m.key)), gaps = [];
      for (let m = from; m < whole[0].start; m = addMonths(m, 1)) if (!have.has(m.getFullYear() * 12 + m.getMonth())) gaps.push(m);
      const days = whole.reduce((s, m) => s + daysFrom(m.start, addMonths(m.start, 1)), 0);
      return { months: whole, units: n, days, partial: false, short: false, basis: "whole", from, to, gaps, weight: () => 1 / n };
    }
    const months = all.slice(0, this.maxMonths), first = months[months.length - 1].start, lastEnd = addDays(addMonths(months[0].start, 1), -1);
    const from = since && daysFrom(first, since) > 4 ? since : first, to = lastEnd < today() ? lastEnd : today() < from ? from : today();
    const days = daysFrom(from, to) + 1, factor = MONTH_DAYS / days, items = months.flatMap(m => m.items);
    const seen = new Map(); for (const e of items) { if (!seen.has(e.Category)) seen.set(e.Category, new Set()); seen.get(e.Category).add(+parseDate(e.Date)); }
    const rare = new Set(d.Expenses.filter(e => e.Repeat && this.perMonth(e.Repeat) <= 1).map(seriesKey));
    const often = e => (seen.get(e.Category)?.size || 0) >= ESTIMATE_MIN_ENTRIES && !rare.has(seriesKey(e));
    const estimate = days >= ESTIMATE_MIN_DAYS;
    return { months, units: days / MONTH_DAYS, days, partial: true, short: days < 21, basis: estimate ? "estimate" : "recorded", from, to, gaps: [],
      weight: e => !estimate ? (first > thisMonth ? 1 / months.length : 1) : factor <= 1 || often(e) ? factor : 1 };
  },
  averages(expenses, maxMonths = 3, weight = null) {
    const months = this.groupMonths(expenses).slice(0, maxMonths);
    if (!months.length) return { essential: 0, nonEssential: 0, monthsUsed: 0, label: "" };
    let ess = 0, other = 0;
    const part = weight || (() => 1 / months.length);
    for (const m of months) for (const e of m.items) (e.Essential ? (ess += e.Amount * part(e)) : (other += e.Amount * part(e)));
    const label = [...months].reverse().map(m => `${pad(m.start.getMonth() + 1)}.${m.start.getFullYear()}`).join(", ");
    return { essential: ess, nonEssential: other, monthsUsed: months.length, label };
  },
  receivedIn(d, month) {
    const start = monthStart(month), end = addMonths(start, 1);
    return d.Received.filter(r => r.Kind === RECEIVED.income && parseDate(r.Date) >= start && parseDate(r.Date) < end).reduce((s, r) => s + r.Amount, 0);
  },
  /** Money in during one month: salary as really received (or as planned from your income sources) + extra income received. */
  monthIncome(d, start, end) {
    const inMonth = r => { const t = parseDate(r.Date); return t >= start && t <= end; };
    const salary = d.Received.filter(r => r.Kind === RECEIVED.salary && inMonth(r)).reduce((s, r) => s + r.Amount, 0);
    const planned = this.upcoming(d, start, end).reduce((s, p) => s + p.amount, 0);
    const extra = d.Received.filter(r => r.Kind === RECEIVED.income && inMonth(r)).reduce((s, r) => s + r.Amount, 0);
    const paid = Number.isNaN(salary) ? NaN : salary > 0 ? salary : planned;   // Rev2 (L-12): an unknown received salary is not replaced by the planned one
    return { salary: paid, extra, total: paid + extra };
  },
  /** Income per month for the same months as the expense averages (your imported or entered period).
   *  Without expenses yet: your regular income from the income sources. */
  periodIncome(d) {
    const cov = this.coverage(d), months = cov.months;
    if (!months.length) return { perMonth: this.income(d).monthlyTotal, salary: this.income(d).monthlyTotal, extra: 0, months: 0 };
    let salary = 0, extra = 0;
    for (const m of months) {
      const start = monthStart(m.start), end = addDays(addMonths(start, 1), -1);
      const x = this.monthIncome(d, start, end);
      salary += x.salary; extra += x.extra;
    }
    // Salary is paid once a month; extra income is turned into "per month" by the days really covered
    // MC-CALC-01 (CALC-006): extra income received in a calendar month is that month's income, like the salary: both are divided by the
    // number of months. (Dividing by the covered fraction of a month inflated it up to 31× when only a few days had data.)
    salary /= months.length; extra /= months.length;
    return { perMonth: salary + extra, salary, extra, months: months.length };
  },
  totalIncome(d) { return this.periodIncome(d).perMonth; },
  loanPayments(d, month) {
    if (!moduleOn("loans")) return 0;
    const start = monthStart(month || today());
    const on = d.Loans.filter(l => (l.Remaining > 0 || Number.isNaN(l.Remaining)) && parseDate(l.EndDate) >= start);   // Rev2 (L-12): a loan whose remaining amount is unknown is not left out
    return on.some(l => !Number.isFinite(l.Remaining) || !Number.isFinite(l.MonthlyPayment)) ? NaN : on.reduce((s, l) => s + l.MonthlyPayment, 0);
  },
  loansCounted(d) { return this.loanPayments(d) > 0; },
  countedExpenses(d) { return this.loansCounted(d) ? d.Expenses.filter(e => e.Category !== LOAN_CATEGORY) : d.Expenses; },
  /** Regular payments added in the Calendar that fall in this month and are NOT already among your
   *  expenses (same amount within 5%, within 5 days) – e.g. paid from a bank you don't import. */
  recurringIn(d, start, end) {
    if (!moduleOn("calendar")) return [];
    const out = [];
    for (const r of (d.Recurring || []).filter(r => r.Active !== false && r.Kind !== "saving" && (r.Amount > 0 || Number.isNaN(r.Amount)))) {   // Rev2 (L-12): an unknown amount is counted (as unknown), not dropped
      const last = r.EndDate ? parseDate(r.EndDate) : null;
      let next = this.nextPayment(r, start), guard = 0;
      while (next && next <= end && (!last || next <= last) && guard++ < 62) {
        const n = next;
        const known = d.Expenses.some(e => isRecurringPayment(e, r, n));
        if (!known) out.push({ category: r.Category || OTHER, amount: r.Amount, essential: !!findCategory(r.Category)?.Essential });
        if (r.Frequency === ONE_TIME) break;
        next = this.nextPayment(r, addDays(next, 1));
      }
    }
    return out;
  },
  /** The same months as the expense averages (or this month when there are no expenses yet). */
  basisMonths(d) {
    const months = this.coverage(d).months.map(m => m.start);
    return months.length ? months : [monthStart(today())];
  },
  recurringPerMonth(d) {
    const months = this.basisMonths(d), list = [];
    // Regular payments count once per month – they are known monthly amounts, so no estimate is needed
    for (const m of months) list.push(...this.recurringIn(d, m, addDays(addMonths(m, 1), -1)));
    const per = { essential: 0, other: 0, byCategory: new Map() };
    for (const x of list) {
      per[x.essential ? "essential" : "other"] += x.amount / months.length;
      per.byCategory.set(x.category, (per.byCategory.get(x.category) || 0) + x.amount / months.length);
    }
    return per;
  },
  /** MC-RELEASE-01 (FR-20): usual spending per month that is NOT already on the calendar: the average above without the loan instalments, the series
   *  marked 🔁 and the expenses that are one of the regular payments. Only from complete months, or from at least 21 days of an estimate;
   *  otherwise available is false and no figure is given. */
  ordinarySpending(d) {
    const cov = this.coverage(d), ok = cov.basis === "whole" || (cov.basis === "estimate" && cov.days >= 21);
    if (!ok) return { available: false, perMonth: null, basis: cov.basis, days: cov.days, from: cov.from, to: cov.to, months: cov.months.length };
    const series = new Set(d.Expenses.filter(e => e.Repeat).map(seriesKey));
    const regular = moduleOn("calendar") ? (d.Recurring || []).filter(r => r.Active !== false && r.Kind !== "saving") : [];
    // The payment day nearest to the expense, also before the first payment of the entry (it may have been entered only now)
    const isRegular = e => regular.some(r => { const t = parseDate(e.Date), rule = { Date: r.Date, Frequency: r.Frequency }, n = this.nextPayment(rule, addDays(t, -5)); return !!n && isRecurringPayment(e, r, n); });
    const perMonth = cov.months.flatMap(m => m.items).filter(e => !series.has(seriesKey(e)) && !isRegular(e)).reduce((s, e) => s + e.Amount * cov.weight(e), 0);
    return { available: Number.isFinite(perMonth), perMonth: Number.isFinite(perMonth) ? perMonth : null, unknown: Number.isNaN(perMonth), basis: cov.basis, days: cov.days, from: cov.from, to: cov.to, months: cov.months.length };
  },
  spending(d) {
    const cov = this.coverage(d);
    const avg = { ...this.averages(cov.months.flatMap(m => m.items), Infinity, cov.weight), estimate: cov.partial, basis: cov.basis, days: cov.days, from: cov.from, to: cov.to };
    const loans = this.loanPayments(d), rec = this.recurringPerMonth(d);
    if (loans <= 0 && rec.essential + rec.other <= 0) return avg;
    return { ...avg, essential: avg.essential + loans + rec.essential, nonEssential: avg.nonEssential + rec.other, monthsUsed: Math.max(1, avg.monthsUsed) };
  },
  savings(o) {
    // MC-CALC-01: an input that is present but not a usable number (text, NaN, ±Infinity, negative rate) gives no result at all
    const fin = (v, min = 0) => { if (v === undefined || v === null || v === "") return true; const x = typeof v === "number" ? v : typeof v === "string" && /\d/.test(v) ? Number(v) : NaN; return Number.isFinite(x) && x >= min; };   // numeric strings from imported JSON still count
    if (!fin(o.Amount, -Infinity) || !fin(o.PeriodDays, -Infinity) || !fin(o.PromoDays, -Infinity) || !fin(o.PromoRate) || !fin(o.StandardRate) || !fin(o.PromoLimit))
      return { promo: null, after: null, gross: null, tax: null, net: null, effective: null, invalid: true };
    if (!(o.Amount > 0) || !(o.PeriodDays > 0)) return { promo: 0, after: 0, gross: 0, tax: 0, net: 0, effective: 0 };
    const promoDays = Math.min(Math.max(o.PromoDays || 0, 0), o.PeriodDays);
    const afterDays = o.PeriodDays - promoDays;
    const inPromo = o.PromoLimit > 0 ? Math.min(o.Amount, o.PromoLimit) : o.Amount;
    const over = o.Amount - inPromo;
    const promo = inPromo * (o.PromoRate || 0) / 100 * promoDays / 365 + over * (o.StandardRate || 0) / 100 * promoDays / 365;
    const after = o.Amount * (o.StandardRate || 0) / 100 * afterDays / 365;
    const gross = promo + after;
    const tax = o.ApplyTax ? round2(gross * BELKA) : 0;
    const net = gross - tax;
    return { promo, after, gross, tax, net, effective: net / o.Amount * 365 / o.PeriodDays * 100 };
  },
  // An amount in its own currency → the main currency of the profile (the name stays "toPln": PLN is the default)
  toPln(value, currency, s) {
    const main = s?.Currency || "PLN", cur = currency || main;
    if (cur === main) return value;
    const a = plnRate(cur, s), b = plnRate(main, s);
    return a > 0 && b > 0 ? value * a / b : null;   // MC-CALC-01: unknown, not 0 and not the unconverted amount (CALC-004)
  },
  rateMissing(currency, s) { const m = s?.Currency || "PLN"; return (currency || m) !== m && (!(plnRate(currency, s) > 0) || !(plnRate(m, s) > 0)); },
  stepN(start, freq, n) {
    switch (freq) {
      case "Daily": return addDays(start, n);
      case "Weekly": return addDays(start, 7 * n);
      case "Every 2 weeks": return addDays(start, 14 * n);
      case "Quarterly": return addMonths(start, 3 * n);
      case "Twice a year": return addMonths(start, 6 * n);
      case "Yearly": return addMonths(start, 12 * n);
      default: {
        const c = parseCustom(freq);
        if (c) return c.unit === "d" ? addDays(start, c.n * n) : c.unit === "w" ? addDays(start, 7 * c.n * n) : addMonths(start, c.n * n);
        return addMonths(start, n);
      }
    }
  },
  /** The next payment on or after this day. MC-RELEASE-01 (FR-09): never before the first payment (StartDate) when the entry has one; an entry
   *  without it (every older profile) runs from its date in both directions, as before. */
  nextPayment(i, from) {
    const start = parseDate(i.Date), first = i.StartDate ? parseDate(i.StartDate) : null;
    if (first && first > from) from = first;
    if (i.Frequency === ONE_TIME) return start >= from ? start : null;
    let n = 0;
    if (start >= from) { while (this.stepN(start, i.Frequency, n - 1) >= from) n--; }
    else { while (this.stepN(start, i.Frequency, n) < from) n++; }
    return this.stepN(start, i.Frequency, n);
  },
  /** The first and last payment of an income source (optional): nothing is counted before or after them. */
  incomeSpan(i) {
    const a = i.StartDate ? parseDate(i.StartDate) : null, b = i.EndDate ? parseDate(i.EndDate) : null;
    return { start: a && !isNaN(a) ? a : null, end: b && !isNaN(b) ? b : null };
  },
  /** The next payment of an income source from this day on, within its first and last payment. */
  nextIncome(i, from) {
    const { start, end } = this.incomeSpan(i);
    const n = this.nextPayment(i, start && start > from ? start : from);
    return n && (!end || n <= end) ? n : null;
  },
  upcoming(d, from, to) {
    const list = [];
    for (const i of d.Incomes.filter(x => x.Active)) {
      const amt = this.toPln(i.Amount, i.Currency, d.Settings);
      const { end } = this.incomeSpan(i);
      let next = this.nextIncome(i, from), guard = 0;
      while (next && next <= to && (!end || next <= end) && guard++ < 500) {
        list.push({ source: i, date: next, amount: amt });
        if (i.Frequency === ONE_TIME) break;
        next = this.nextPayment(i, addDays(next, 1));
      }
    }
    return list.sort((a, b) => a.date - b.date);
  },
  /** MC-RELEASE-01 (FR-02, FR-03, FR-04): everything that belongs to a period, for the reports. Two kinds of rows, never mixed up:
   *  - recorded: expenses and money received with a date in the period (up to today);
   *  - planned: regular income, regular payments and loan instalments that were due in the period, up to today, and have no entry of their own.
   *  "upcoming" holds what is still to come after today, up to "until"; it is in no total.
   *  A planned item counts from its first payment (StartDate). Without one it counts from its own date, or from the first recorded month when that is
   *  earlier (the rule of older profiles); it never reaches back into months before anything was recorded.
   *  Amounts that are unknown stay unknown (NaN), so does every total they belong to; "unknown" names them. */
  periodFlows(d, from, to, until = null) {
    const now = today(), day = x => new Date(x.getFullYear(), x.getMonth(), x.getDate());
    from = day(from); to = day(to);
    const end = to < now ? to : now, stop = until && day(until) > to ? day(until) : to, first = this.recordedSince(d), from0 = first ? monthStart(first) : null;
    const rows = [], upcoming = [], money = v => typeof v === "number" && Number.isFinite(v) ? v : NaN;
    const put = x => { if (x.date < from || x.date > stop) return; if (x.date <= end) rows.push(x); else if (x.date > now) upcoming.push({ ...x, planned: true }); };
    for (const e of d.Expenses) { const t = parseDate(e.Date); if (!isNaN(t)) put({ dir: "out", date: t, category: e.Category || OTHER, name: e.Description || T(e.Category || OTHER), amount: money(e.Amount), planned: false, entry: e }); }
    const salary = new Set();
    for (const r of d.Received) {
      const t = parseDate(r.Date); if (isNaN(t) || (r.Kind !== RECEIVED.income && r.Kind !== RECEIVED.salary)) continue;
      if (r.Kind === RECEIVED.salary && !(r.Amount === 0)) salary.add(t.getFullYear() * 12 + t.getMonth());
      put({ dir: "in", date: t, category: r.Kind, name: r.Description || T("Money received"), amount: money(r.Amount), planned: false, entry: r });
    }
    // Planned items: the days between their first payment and their last one
    const days = (item, startDate, endDate) => {
      const own = parseDate(item.Date), lo = startDate ? parseDate(startDate) : from0 && from0 < own ? from0 : own, hi = endDate ? parseDate(endDate) : null, out = [];
      let next = this.nextPayment(item, lo > from ? lo : from), guard = 0;
      while (next && next <= stop && (!hi || next <= hi) && guard++ < 4000) { out.push(next); if (item.Frequency === ONE_TIME) break; next = this.nextPayment(item, addDays(next, 1)); }
      return out;
    };
    for (const i of d.Incomes.filter(x => x.Active)) for (const t of days(i, i.StartDate, i.EndDate)) {
      if (salary.has(t.getFullYear() * 12 + t.getMonth())) continue;                           // the salary of this month was received: it replaces the planned one
      put({ dir: "in", date: t, category: "planned", name: i.Name, amount: money(this.toPln(i.Amount, i.Currency, d.Settings)), planned: true, entry: i });
    }
    // A recorded expense stands for at most one planned payment
    const used = new Set(), take = (list, t, ok) => { const e = list.filter(e => !used.has(e) && Math.abs(daysFrom(t, parseDate(e.Date))) <= 5 && ok(e)).sort((a, b) => Math.abs(parseDate(a.Date) - t) - Math.abs(parseDate(b.Date) - t))[0]; if (e) used.add(e); return !!e; };
    if (moduleOn("loans")) {
      const paid = d.Expenses.filter(e => e.Category === LOAN_CATEGORY), due = [];
      for (const l of d.Loans.filter(l => (l.Remaining > 0 || Number.isNaN(l.Remaining)) && (l.MonthlyPayment > 0 || Number.isNaN(l.MonthlyPayment)))) {
        const base = validDate(l.NextPayment) ? l.NextPayment : l.EndDate; if (!validDate(base)) continue;
        const rule = { Date: base, Frequency: "Monthly" }, seen = validDate(l.NextPayment) || from0 ? null : isoDate(now);
        for (const t of days(rule, seen, l.EndDate)) due.push({ l, t });
      }
      due.sort((a, b) => a.t - b.t);
      const open = due.filter(({ l, t }) => !take(paid, t, e => Math.abs(e.Amount - l.MonthlyPayment) <= l.MonthlyPayment * 0.05));
      for (const { l, t } of open) if (!take(paid, t, () => true)) put({ dir: "out", date: t, category: LOAN_CATEGORY, name: l.Name, amount: money(l.MonthlyPayment), planned: true, entry: l });
    }
    if (moduleOn("calendar"))
      for (const r of (d.Recurring || []).filter(r => r.Active !== false && r.Kind !== "saving" && (r.Amount > 0 || Number.isNaN(r.Amount)))) for (const t of days(r, r.StartDate, r.EndDate))
        if (!take(d.Expenses, t, e => isRecurringPayment(e, r, t))) put({ dir: "out", date: t, category: r.Category || OTHER, name: r.Name, amount: money(r.Amount), planned: true, entry: r });
    const by = (a, b) => a.date - b.date; rows.sort(by); upcoming.sort(by);
    const sum = f => rows.filter(f).reduce((s, x) => s + x.amount, 0);
    // Every calendar month of the period, also one without entries
    const months = [];
    for (let m = monthStart(from); m <= end; m = addMonths(m, 1)) {
      const mEnd = addDays(addMonths(m, 1), -1), mine = rows.filter(x => x.date >= m && x.date <= mEnd), s = f => mine.filter(f).reduce((a, x) => a + x.amount, 0);
      months.push({ start: m, month: monthShort(m), income: s(x => x.dir === "in"), expenses: s(x => x.dir === "out"), plannedIn: s(x => x.dir === "in" && x.planned), plannedOut: s(x => x.dir === "out" && x.planned),
        items: mine.length, recorded: mine.filter(x => !x.planned).length, current: +m === +monthStart(now), whole: m >= from && mEnd <= end && mine.length > 0 && (!first || this.isWholeMonth(m, first)) });
    }
    if (months.length && months[0].start.getFullYear() !== now.getFullYear()) months.forEach(m => { m.month += " " + String(m.start.getFullYear()).slice(2); });
    return { from, to, end, until: stop, rows, upcoming, months, since: first, inflow: sum(x => x.dir === "in"), outflow: sum(x => x.dir === "out"),
      recordedIn: sum(x => x.dir === "in" && !x.planned), recordedOut: sum(x => x.dir === "out" && !x.planned), plannedIn: sum(x => x.dir === "in" && x.planned), plannedOut: sum(x => x.dir === "out" && x.planned),
      unknown: rows.filter(x => Number.isNaN(x.amount)) };
  },
  perMonth(freq) {
    const f = FREQUENCIES.find(x => x[0] === freq);
    if (f) return f[1];
    const c = parseCustom(freq);
    return c ? (c.unit === "d" ? 365.25 / 12 : c.unit === "w" ? 52 / 12 : 1) / c.n : 1;
  },
  monthlyPln(i, s) { return this.toPln(i.Amount, i.Currency, s) * this.perMonth(i.Frequency); },
  income(d) {
    let total = 0, oneTime = 0, count = 0, missing = false;
    const year = today().getFullYear();
    for (const i of d.Incomes.filter(x => x.Active)) {
      if (this.rateMissing(i.Currency, d.Settings)) missing = true;
      if (i.Frequency === ONE_TIME) { if (parseDate(i.Date).getFullYear() === year) oneTime += this.toPln(i.Amount, i.Currency, d.Settings); continue; }
      // Regular income counts from its first payment until its last one
      const { start, end } = this.incomeSpan(i);
      if ((start && start > addMonths(today(), 1)) || (end && end < today())) continue;
      total += this.monthlyPln(i, d.Settings); count++;
    }
    return { monthlyTotal: total, activeSources: count, oneTimeThisYear: oneTime, missing };
  },
  portfolio(d) {
    let total = 0, safe = 0, risky = 0, yearly = 0, missing = false;
    for (const h of d.Holdings) {
      if (this.rateMissing(h.Currency, d.Settings)) missing = true;
      const v = this.toPln(h.Amount, h.Currency, d.Settings);
      total += v; if (h.Safe) safe += v; else risky += v;
      yearly += v * currentRate(h) / 100;
    }
    // Investments module: the value of your positions counts as risky money
    const invest = moduleOn("investments") && Hooks.investmentsTotal ? Hooks.investmentsTotal(d) : 0;
    total += invest; risky += invest;
    return { total, safe, risky, yearly, missing, invest };
  },
  /** MC-RELEASE-01 (FR-17): the month-end projection of the limited categories, or the reason why there is none. It needs at least 7 days of the month
   *  and entries on at least 3 different days. Payments that come once a month or less (regular payments, 🔁, categories with a single entry)
   *  count once; only the rest is continued at the same pace. */
  budgetPace(d, categoriesWithLimit) {
    const now = today(), start = monthStart(now), n = daysFrom(start, addMonths(start, 1)), day = now.getDate(), cats = new Set(categoriesWithLimit);
    const mine = d.Expenses.filter(e => { const t = parseDate(e.Date); return cats.has(e.Category) && t >= start && t <= now; });
    const regular = this.recurringIn(d, start, now).filter(x => cats.has(x.category)).reduce((s, x) => s + x.amount, 0);
    const spent = mine.reduce((s, e) => s + e.Amount, 0) + regular, entryDays = new Set(mine.map(e => +parseDate(e.Date))).size;
    const rare = new Set(d.Expenses.filter(e => e.Repeat && this.perMonth(e.Repeat) <= 1).map(seriesKey)), count = new Map();
    for (const e of mine) { if (!count.has(e.Category)) count.set(e.Category, new Set()); count.get(e.Category).add(+parseDate(e.Date)); }
    const paced = mine.filter(e => !rare.has(seriesKey(e)) && count.get(e.Category).size > 1).reduce((s, e) => s + e.Amount, 0);
    const later = this.recurringIn(d, addDays(now, 1), addDays(addMonths(start, 1), -1)).filter(x => cats.has(x.category)).reduce((s, x) => s + x.amount, 0);
    const available = day >= ESTIMATE_MIN_DAYS && entryDays >= ESTIMATE_MIN_ENTRIES && Number.isFinite(spent + later);
    return { available, day, days: n, entryDays, spent, projected: available ? spent + paced / day * (n - day) + later : null };
  },
  spentThisMonth(category) {
    const start = monthStart(today()), end = addMonths(start, 1);
    return State.data.Expenses.filter(e => e.Category === category && parseDate(e.Date) >= start && parseDate(e.Date) < end).reduce((s, e) => s + e.Amount, 0)
      + Calc.recurringIn(State.data, start, today()).filter(x => x.category === category).reduce((s, x) => s + x.amount, 0);
  },
};

// ---------------------------------------------------------------- chart numbers (ChartData.cs)

export const COLORS = { income: "#2a78d6", expenses: "#eb6834", leftOver: "#1baf7a", other: "#a3a3a0",
  series: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300"],
  // One colour per category on the Outflows tab (the first six are the usual ones, so the biggest categories keep their colour)
  cats: ["#2a78d6", "#eb6834", "#1baf7a", "#eda100", "#e87ba4", "#008300", "#8b7cf6", "#2bb5c8", "#c2410c", "#a3b827", "#d946ef", "#5b7c99",
    "#f2777a", "#7dd3a8", "#b08968", "#60a5fa", "#fbbf24", "#94a3b8"] };

export const ChartData = {
  inOut(d) {
    const income = Calc.totalIncome(d), avg = Calc.spending(d), spending = avg.essential + avg.nonEssential, left = income - spending;
    return [
      { label: T("Inflows"), value: income, color: COLORS.income, text: pln(income) },
      { label: T("Outflows"), value: spending, color: COLORS.expenses, text: pln(spending) },
      { label: T("Balance"), value: Math.max(0, left), color: COLORS.leftOver, text: pln(left) },
    ];
  },
  hasInOut(d) { return Calc.totalIncome(d) > 0 || Calc.spending(d).monthsUsed > 0; },
  trend(d) {
    const thisMonth = monthStart(today());
    // All months from your oldest entry (typed in or imported) up to today; without entries the last 6 months
    const first0 = this.firstDate(d);
    let first = first0 ? monthStart(first0) : addMonths(thisMonth, -5);
    if (first > thisMonth) first = thisMonth;
    const count = (thisMonth.getFullYear() - first.getFullYear()) * 12 + thisMonth.getMonth() - first.getMonth() + 1;
    const out = [];
    for (let n = 0; n < count; n++) {
      const start = addMonths(first, n), end = addDays(addMonths(start, 1), -1);
      // Past months: salary as really received when imported; the current month: as planned
      const income = start.getTime() === thisMonth.getTime()
        ? Calc.upcoming(d, start, end).reduce((s, p) => s + p.amount, 0) + Calc.receivedIn(d, start)
        : Calc.monthIncome(d, start, end).total;
      const expenses = Calc.countedExpenses(d).filter(e => parseDate(e.Date) >= start && parseDate(e.Date) <= end).reduce((s, e) => s + e.Amount, 0)
        + Calc.loanPayments(d, start) + Calc.recurringIn(d, start, end).reduce((s, x) => s + x.amount, 0);
      out.push({ month: monthShort(start), start, income, expenses, current: start.getTime() === thisMonth.getTime() });
    }
    // Over more than one year the labels get the year too: "Sep 25", "Jan 26"
    if (out.length && out[0].start.getFullYear() !== thisMonth.getFullYear()) out.forEach(m => { m.month += " " + String(m.start.getFullYear()).slice(2); });
    return out;
  },
  /** The date of your oldest expense or money received, or null. */
  firstDate(d) {
    const t = [...d.Expenses, ...d.Received, ...(d.Transfers || [])].map(x => parseDate(x.Date)?.getTime()).filter(Number.isFinite);
    return t.length ? new Date(Math.min(...t)) : null;
  },
  categories(d) {
    const by = Advisor.spendingByCategory(d);
    const total = by.reduce((s, c) => s + c.perMonth, 0);
    // Every category its own colour (no grey "Everything else"): the ring and the list always match
    const slices = by.map((c, n) => ({ label: T(c.category), key: c.category, value: c.perMonth, color: COLORS.cats[n % COLORS.cats.length], text: pln(c.perMonth), icon: categoryIcon(c.category) }));
    return { slices, total, all: by };
  },
  money(p) {
    return [
      { label: T("Safe money"), value: p.safe, color: COLORS.income, text: pln(p.safe) },
      { label: T("Risky money"), value: p.risky, color: COLORS.expenses, text: pln(p.risky) },
    ];
  },
  share(value, total) { return total > 0 ? `${Math.round(value / total * 100)}%` : ""; },
};

// ---------------------------------------------------------------- advice (Advisor.cs)

export const Advisor = {
  analyse(d) {
    const list = [];
    const income = Calc.totalIncome(d), avg = Calc.spending(d);
    const spending = avg.essential + avg.nonEssential, left = income - spending;
    const p = Calc.portfolio(d), target = Calc.emergency(d.Settings).target, missing = target - p.safe;
    const best = this.bestOffer(d);
    const add = (kind, title, text, benefit, route, action) => list.push({ kind, title, text, benefit, route, action });

    if (income <= 0 || avg.monthsUsed === 0)
      add("tip", T("Enter your income and expenses first"), T("The more you enter in the Inflows and Outflows tabs, the better MoneyCompass can suggest how to save. One month of expenses is enough to start."), 0, "income");
    if (income > 0 && avg.monthsUsed > 0 && left < 0)
      add("warning", T("You spend more than you earn"), T("On average you are {0} short every month. Look at the not-essential costs first, before saving or investing.", pln(-left)), -left * 12, "expenses");
    if (target <= 0)
      add("safety", T("Set your emergency fund target"), T("Before investing, keep 3–6 months of essential costs in a safe bank account. Enter your costs in the Emergency fund tab."), 0, "emergency");
    else if (missing > 0) {
      const text = left > 0
        ? T("You still need {0} in safe money. Putting {1} aside every month, you reach your target in about {2} month(s). Keep it in a savings account in złoty, not in crypto.", pln(missing), pln(Math.min(left, missing)), Math.ceil(missing / Math.max(1, left)))
        : T("You still need {0} in safe money. Keep it in a savings account in złoty, not in crypto.", pln(missing));
      add("safety", T("Build your emergency fund first"), text, 0, "emergency");
    }
    if (p.total > 0 && p.risky / p.total > 0.5 && missing > 0)
      add("safety", T("Most of your money is in risky places"), T("{0}% of your money is on crypto platforms or investments, but your emergency fund isn't full. Consider moving {1} to a guaranteed bank account.", Math.round(p.risky / p.total * 100), pln(Math.min(missing, p.risky))), 0, "portfolio");
    if (best) {
      for (const h of d.Holdings.filter(h => h.Safe)) {
        const v = Calc.toPln(h.Amount, h.Currency, d.Settings);
        const movable = best.limit > 0 ? Math.min(v, best.limit) : v;
        const gain = movable * (best.rate - currentRate(h)) / 100 * (1 - BELKA);   // after a promotion: the rate it pays now
        if (v >= 1000 && gain >= 50)
          add("money", T("Move \"{0}\" to a better offer", h.Name), T("It earns {0}. Your best saved offer \"{1}\" pays on average {2} per year (promo and the rate after it together). Check that you meet the offer's conditions (new money, card payments...).", fmtPct(currentRate(h)), best.name, fmtPct(best.rate)), gain, "savings");
      }
    } else {
      const low = d.Holdings.filter(h => h.Safe && currentRate(h) < 2 && Calc.toPln(h.Amount, h.Currency, d.Settings) >= 1000);
      if (low.length)
        add("money", T("Your savings earn almost nothing"), T("{0} sits in accounts paying under 2%. Banks often offer 5–6% for new money. Enter a few offers in the Compare offers tab and MoneyCompass shows you exactly how much you'd gain.", pln(low.reduce((s, h) => s + Calc.toPln(h.Amount, h.Currency, d.Settings), 0))), 0, "savings", T("Compare offers"));
    }
    if (avg.monthsUsed > 0 && avg.nonEssential > 0) {
      const top = this.topNonEssential(d);
      for (let i = 0; i < top.length; i++) {
        const c = top[i];
        if (categoryRule(c.category)) continue;   // these get their own, more specific tip (moreAdvice)
        if (i > 0 && c.perMonth < top[0].perMonth * 0.6) break;
        const cut = c.perMonth * 0.2;
        add("money", T("Spend a little less on \"{0}\"", T(c.category)), i === 0
          ? T("It's your biggest not-essential cost: about {0} per month. Spending 20% less there saves {1} per month.", pln(c.perMonth), pln(cut))
          : T("Another big not-essential cost: about {0} per month. Spending 20% less there saves {1} per month.", pln(c.perMonth), pln(cut)), cut * 12, "expenses");
      }
    }
    // Bank fees: many Polish banks have accounts and cards without fees
    const fees = Advisor.perCategory(d, e => e.Category === BANK_FEES)[0]?.perMonth || 0;
    if (fees >= 5)
      add("money", T("You pay {0} a month in bank fees", pln(fees)), T("Account, card, ATM or transfer fees add up to {0} a year. Many Polish banks have a free account and card if you meet simple conditions (e.g. a monthly salary payment or a few card payments) – check your bank's conditions or switch.", pln(fees * 12)), fees * 12, "expenses");
    if (income > 0 && avg.monthsUsed > 0 && left >= 0) {
      const r = left / income * 100;
      if (r < 20) {
        const needed = income * 0.2 - left;
        add("tip", T("Aim to save 20% of your income"), T("You save {0}% now. To reach 20% you need {1} more per month. A standing order on payday makes it automatic.", Math.round(r), pln(needed)), needed * 12, "expenses");
      }
    }
    if (left > 0 && missing <= 0 && target > 0) {
      const r = best ? best.rate : 0;
      const gain = r > 0 ? left * 12 * r / 100 / 2 * (1 - BELKA) : 0;
      add("money", T("Put your monthly surplus to work"), T("Your emergency fund is complete and {0} is left every month. Long-term money can go to tax-friendly options like IKE/IKZE or Polish treasury bonds (see the options below).", pln(left)), gain, "portfolio");
    }
    moreAdvice(d, add, { income, avg, spending, left, p, target, missing, best });
    const order = k => k === "warning" ? 0 : k === "safety" ? 1 : k === "insight" ? 3 : 2;
    return list.sort((a, b) => order(a.kind) - order(b.kind) || b.benefit - a.benefit);
  },
  bestOffer(d) {
    const best = d.Offers.map(o => ({ o, r: Calc.savings(o) })).filter(x => x.r.effective > 0).sort((a, b) => b.r.effective - a.r.effective)[0];
    if (!best) return null;
    const gross = best.o.ApplyTax ? best.r.effective / (1 - BELKA) : best.r.effective;
    return { name: best.o.Name, rate: Math.round(gross * 100) / 100, limit: best.o.PromoLimit || 0 };
  },
  perCategory(d, filter) {
    const cov = Calc.coverage(d), months = cov.months;
    if (!months.length) return [];
    const map = new Map();
    for (const m of months) for (const e of m.items) if (!filter || filter(e)) map.set(e.Category, (map.get(e.Category) || 0) + e.Amount * cov.weight(e));
    return [...map.entries()].map(([category, perMonth]) => ({ category, perMonth }));
  },
  topNonEssential(d) { return this.perCategory(d, e => !e.Essential).sort((a, b) => b.perMonth - a.perMonth).slice(0, 3); },
  /** The essential part of Calc.spending, per category: what is marked as essential (not what a category usually is), loan instalments and essential regular payments. */
  essentialByCategory(d) {
    const map = new Map(), put = (k, v) => map.set(k, (map.get(k) || 0) + v);
    for (const c of this.perCategory(d, e => e.Essential)) put(c.category, c.perMonth);
    const loans = Calc.loanPayments(d); if (loans > 0) put(LOAN_CATEGORY, loans);
    for (const [category, perMonth] of Calc.recurringPerMonth(d).byCategory) if (findCategory(category)?.Essential) put(category, perMonth);
    return [...map.entries()].map(([category, perMonth]) => ({ category, perMonth })).sort((a, b) => b.perMonth - a.perMonth);
  },
  spendingByCategory(d) {
    const list = this.perCategory(d);
    const loans = Calc.loanPayments(d);
    if (loans > 0) list.push({ category: LOAN_CATEGORY, perMonth: loans });
    // Regular payments from the Calendar that are not in your expenses
    for (const [category, perMonth] of Calc.recurringPerMonth(d).byCategory) {
      const x = list.find(c => c.category === category);
      if (x) x.perMonth += perMonth; else list.push({ category, perMonth });
    }
    return list.sort((a, b) => b.perMonth - a.perMonth);
  },
};
const fmtPct = v => (Math.round((v || 0) * 100) / 100).toString().replace(".", ",") + "%";

// ---------------------------------------------------------------- more analysis for "Your personal plan"

/** Tips for single categories: what it costs per year and concrete ways to spend less. `cut` = the part you could save.
 *  Matches the built-in names and your own categories (e.g. "Cigarettes", "Papierosy"). */
const CATEGORY_RULES = [
  { re: /cigar|papieros|tobac|tyto|zigarett|vape|e-?papieros|iqos|snus/i, cut: 1, min: 20, title: "Smoking costs you {0} a year",
    text: "{0} a month goes on smoking – {1} a year. Stopping is the biggest single saving you can make, and the best for your health. Put the same amount into a savings account instead: after 5 years that is about {2}. Free help: the national quit-smoking line 801 108 108." },
  { re: /alcohol|alkohol|beer|piwo|wine|wino|bier/i, cut: 0.5, min: 50, title: "Alcohol: {0} a year",
    text: "About {0} a month – {1} a year. Drinking half as much saves {3} a year. Tip: alcohol-free weeks, and don't buy for stock at home." },
  { re: /gambl|hazard|lott|lotek|zakład|zaklad|bukmach|casino|kasyno|betting|wett/i, cut: 1, min: 10, title: "Gambling: {0} a year",
    text: "{0} a month – {1} a year – goes on betting or lotteries, and on average you get back less than you pay. Put it into savings instead: after 5 years that is about {2}. If it's hard to stop: free help at the helpline for behavioural addictions 801 889 880 (daily 17:00–22:00)." },
  { re: /^shopping$|zakupy|einkauf/i, cut: 0.25, min: 300, title: "Shopping: {0} a month",
    text: "Shopping is {0} a month ({1} a year). Spending a quarter less saves {3} a year. What works: wait 48 hours before buying anything over 100 zł, shop with a list, unsubscribe from shop newsletters, remove saved cards from shopping apps, and check the lowest price on Ceneo before buying." },
  { re: /^food & groceries$|spożyw|lebensmittel/i, cut: 0.15, min: 800, title: "Groceries: {0} a month",
    text: "Groceries are {0} a month. Saving 15% is realistic and worth {3} a year: plan meals for the week and shop with a list, buy store brands, use the Lidl Plus or Biedronka app coupons, don't shop hungry, and freeze what you won't eat in time." },
  { re: /^restaurants & takeaway$|restaurac|jedzenie na wynos|restaurant/i, cut: 0.4, min: 150, title: "Eating out: {0} a month",
    text: "Restaurants and takeaway cost {0} a month ({1} a year). A meal cooked at home costs about a third. Takeaway once a week instead of several times, and lunch from home for work, saves around {3} a year." },
  { re: /^subscriptions$|subskryp|abonament|abo/i, cut: 0.3, min: 50, title: "Subscriptions: {0} a year",
    text: "{0} a month on subscriptions – {1} a year. Go through them once: cancel what you didn't use last month, share family plans, and switch to yearly payment for what you keep (often 2 months free). Usually about {3} a year less." },
  { re: /^transport \/ fuel$|paliwo|tank|kraftstoff/i, cut: 0.1, min: 300, title: "Transport & fuel: {0} a month",
    text: "Transport is {0} a month. Compare fuel prices in an app (e.g. e-petrol.pl), use the fuel loyalty programmes (Orlen VITAY, BP, Shell), check tyre pressure, and for daily trips in town compare with a monthly public-transport ticket. About {3} a year." },
  { re: /^electricity, gas, water, heating$|prąd|energia|strom/i, cut: 0.1, min: 250, title: "Energy: {0} a month",
    text: "Energy and water cost {0} a month. One degree less heating saves about 6%; LED bulbs, switching devices fully off and, if you use a lot in the evening, the two-zone G12 tariff help too. Around {3} a year." },
  { re: /^internet & phone$|telefon|internet/i, cut: 0.3, min: 120, title: "Internet & phone: {0} a month",
    text: "{0} a month for phone and internet. In Poland a good mobile plan costs about 30–40 zł, and bundles with home internet are cheaper. Ask your operator for a better offer before the contract ends, or switch – about {3} a year." },
  { re: /^car insurance & service$|ubezpiecz|versicher/i, cut: 0.2, min: 100, title: "Car insurance & service: {0} a month",
    text: "{0} a month on car insurance and service. Compare OC/AC every year a few weeks before it renews (e.g. on rankomat.pl) – another insurer is often 20–30% cheaper. About {3} a year." },
  { re: /^clothes|odzież|ubrania|kleidung/i, cut: 0.25, min: 200, title: "Clothes & shoes: {0} a month",
    text: "{0} a month on clothes. Buy in the end-of-season sales, second-hand (e.g. Vinted) and with a list of what you really miss – about {3} a year less." },
  { re: /crypto|krypto|bitcoin|btc/i, cut: 0, min: 50, info: true, title: "Crypto purchases: {0} a month",
    text: "You put {0} a month into crypto ({1} a year). That's fine only with money you can afford to lose: first a full emergency fund in a bank account, then crypto as a small part of your savings – prices can fall by half." },
];
export const categoryRule = name => CATEGORY_RULES.find(r => r.re.test(name || "")) || null;

/** Value after `years` of putting `perMonth` aside at `ratePct` per year (interest after the 19% tax). */
const futureValue = (perMonth, ratePct, years) => { const r = ratePct / 100 * (1 - BELKA) / 12, n = years * 12; return r > 0 ? perMonth * ((1 + r) ** n - 1) / r : perMonth * n; };

function moreAdvice(d, add, { income, avg, spending, left, p, target, missing, best }) {
  if (!(avg.monthsUsed > 0)) return;
  const rateForGrowth = best ? best.rate : 5;
  const cats = Advisor.perCategory(d).sort((a, b) => b.perMonth - a.perMonth);
  // 1. Category tips (cigarettes, shopping, groceries...): the biggest ones first, at most 6
  let n = 0;
  for (const c of cats) {
    const r = categoryRule(c.category); if (!r) continue;
    const min = fromPln(r.min); if (min === null || c.perMonth < min || n >= 6) continue;   // MC-CALC-01: no rate → no złoty threshold → no tip
    const name = T(c.category), year = c.perMonth * 12, save = year * r.cut;
    add(r.info ? "insight" : "money", T(r.title, pln(r.title.includes("a year") ? year : c.perMonth)),
      T(r.text, pln(c.perMonth), pln(year), pln(futureValue(c.perMonth, rateForGrowth, 5)), pln(save)), save, "expenses");
    n++;
  }
  // 2. Spending that went up: the last whole month against the months before
  const months = Calc.groupMonths(Calc.countedExpenses(d)).filter(m => m.start < monthStart(today()));
  if (months.length >= 3) {
    const [lastM, ...before] = months.slice(0, 6);
    const sumBy = m => m.items.reduce((map, e) => map.set(e.Category, (map.get(e.Category) || 0) + e.Amount), new Map());
    const now = sumBy(lastM), prev = before.map(sumBy);
    const ups = [...now.entries()].map(([k, v]) => ({ k, v, was: prev.reduce((s, m) => s + (m.get(k) || 0), 0) / prev.length }))
      .filter(x => x.was > 0 && x.v - x.was >= (fromPln(150) ?? Infinity) && x.v >= x.was * 1.3).sort((a, b) => (b.v - b.was) - (a.v - a.was)).slice(0, 2);
    for (const u of ups) add("insight", T("\"{0}\" went up in {1}", T(u.k), monthName(lastM.start)),
      T("{0} in {1}, against {2} a month on average before (+{3}%). A one-off – or a new habit worth watching?", pln(u.v), monthName(lastM.start), pln(u.was), Math.round((u.v / u.was - 1) * 100)), 0, "expenses");
  }
  // 3. Many small payments ("latte effect")
  const cov = Calc.coverage(d);
  const small = cov.months.flatMap(m => m.items).filter(e => e.Amount > 0 && e.Amount < (fromPln(30) ?? -Infinity) && e.Category !== LOAN_CATEGORY);
  const smallCount = small.reduce((s, e) => s + cov.weight(e), 0), smallSum = small.reduce((s, e) => s + e.Amount * cov.weight(e), 0);
  if (smallCount >= 25 && smallSum >= (fromPln(250) ?? Infinity))
    add("money", T("Small payments add up: {0} a month", pln(smallSum)),
      T("About {0} payments under 30 zł a month – coffee, snacks, small shopping – together {1} a month, {2} a year. Set a weekly limit for them, or take one cash amount per week. A fifth less saves {3} a year.", Math.round(smallCount), pln(smallSum), pln(smallSum * 12), pln(smallSum * 12 * 0.2)), smallSum * 12 * 0.2, "expenses");
  // 4. Too much in "Other": the plan can't see where it goes
  const otherShare = spending > 0 ? (cats.find(c => c.category === OTHER)?.perMonth || 0) / spending : 0;
  if (otherShare >= 0.15)
    add("tip", T("{0}% of your outflows are in \"Other\"", Math.round(otherShare * 100)),
      T("Sort them by shop in one go (Outflows tab). The better your categories, the more precise the tips here – for example on shopping or eating out."), 0, "expenses");
  if (income > 0) {
    // 5. Loan payments compared with income
    const loans = Calc.loanPayments(d), dti = loans / income;
    if (dti >= 0.3)
      add(dti >= 0.45 ? "warning" : "safety", T("Loan payments take {0}% of your income", Math.round(dti * 100)),
        T("{0} a month goes to loans. Above 30% it gets tight, and banks see 40–50% as the limit for new credit. Pay off the most expensive loan first, avoid new instalment purchases – and see the loan tips below.", pln(loans)), 0, "loans");
    // 6. Housing compared with income
    const housing = cats.find(c => c.category === "Housing / rent")?.perMonth || 0;
    if (housing / income >= 0.35)
      add("tip", T("Housing takes {0}% of your income", Math.round(housing / income * 100)),
        T("A common rule is at most 30–35%. Over a few years it can pay to look at a cheaper flat, a flatmate, or – with a mortgage – a refinance (see Loans vs. the market)."), 0, "expenses");
  }
  // 7. Savings goals: is the monthly surplus enough?
  // MC-CALC-01: goals whose need cannot be known (no rate for the linked account, invalid date) are left out instead of counted as 0 saved
  const open = (d.Goals || []).map(g => goalMonthly(g, d)).filter(x => x.perMonth > 0);
  if (open.length) {
    const need = open.reduce((s, x) => s + x.perMonth, 0);
    if (left < need)
      add("safety", T("Your goals need {0} a month", pln(need)),
        T("To reach your savings goals on time you need {0} a month, but only {1} is left after your outflows. Push a date back, lower a target, or find the difference in the tips above.", pln(need), pln(Math.max(0, left))), 0, "budget");
    else add("insight", T("Your goals are on track"), T("They need {0} a month and {1} is left. Set up a standing order for {0} on payday so it happens by itself.", pln(need), pln(left)), 0, "budget");
  }
  // 8. A promotion ends soon
  const due = duePromos(d)[0];
  if (due) add("money", due.p.ended ? T("The promotion at {0} has ended", due.h.Name) : T("The promotion at {0} ends in {1} days", due.h.Name, due.p.daysLeft),
    T("After a promotion banks pay much less. Move the money to the best offer now – see Savings."), 0, "portfolio");
  // 9. Fees on the savings account (statement analysis)
  const chk = (d.SavingsChecks || [])[0];
  if (chk && chk.Fees > 0) add("money", T("Your savings account charges fees"),
    T("{0} paid {1} in fees between {2} and {3}. A savings account should be free – ask the bank or move the money.", chk.Name, pln(chk.Fees), fmtDate(chk.From), fmtDate(chk.To)), chk.Fees * 365 / Math.max(30, chk.Days || 365), "portfolio");
  // 10. More in the emergency fund than needed
  if (target > 0 && p.safe > target * 1.5) {
    const extra = p.safe - target;
    add("money", T("{0} more than your emergency fund needs", pln(extra)),
      T("Your safe money is well above your target. Money you won't need for years can earn more, e.g. in 4- or 10-year inflation-linked treasury bonds (COI, EDO) or an IKE without the 19% tax."), extra * 0.01, "portfolio");
  }
  // 11. IKZE: lower income tax
  if (left > 300 && missing <= 0 && target > 0 && fromPln(11304) !== null) {   // MC-CALC-01: the IKZE limit needs the złoty rate
    const yearly = Math.min(left * 12, fromPln(11304));
    add("money", T("IKZE could lower your tax by about {0} a year", pln(yearly * 0.12)),
      T("Payments into an IKZE are deducted from your taxable income: putting {0} a year in returns about {1} in your tax settlement (12% tax bracket; 32% above 120 000 zł). The money is for retirement.", pln(yearly), pln(yearly * 0.12)), yearly * 0.12, "portfolio");
  }
}

/** Key ratios for the health check: { label, value, aim, state: good|warn|bad, tip }. */
export function healthCheck(d) {
  const income = Calc.totalIncome(d), avg = Calc.spending(d);
  if (!(income > 0) || !(avg.monthsUsed > 0)) return [];
  const spending = avg.essential + avg.nonEssential, left = income - spending, p = Calc.portfolio(d), em = Calc.emergency(d.Settings);
  const pc = v => Number.isFinite(v) ? Math.round(v * 100) + "%" : "–";   // Rev2 (L-12): an unknown share is "not available"
  const rows = [];
  const r = left / income;
  rows.push({ label: T("Savings rate"), value: savingsRateText(left, income), aim: T("20% or more"), state: r >= 0.2 ? "good" : r >= 0.1 ? "warn" : "bad" });
  rows.push({ label: T("Essential costs"), value: pc(avg.essential / income), aim: T("up to 50%"), state: avg.essential / income <= 0.5 ? "good" : avg.essential / income <= 0.6 ? "warn" : "bad" });
  rows.push({ label: T("Not essential"), value: pc(avg.nonEssential / income), aim: T("up to 30%"), state: avg.nonEssential / income <= 0.3 ? "good" : avg.nonEssential / income <= 0.4 ? "warn" : "bad" });
  const housing = Advisor.perCategory(d).find(c => c.category === "Housing / rent")?.perMonth || 0;
  if (housing > 0) rows.push({ label: T("Housing"), value: pc(housing / income), aim: T("up to 35%"), state: housing / income <= 0.35 ? "good" : housing / income <= 0.45 ? "warn" : "bad" });
  const loans = Calc.loanPayments(d);
  if (loans > 0) rows.push({ label: T("Loan payments"), value: pc(loans / income), aim: T("up to 30%"), state: loans / income <= 0.3 ? "good" : loans / income <= 0.45 ? "warn" : "bad" });
  const ess = Number.isNaN(em.monthly) ? NaN : em.monthly || avg.essential;   // Rev2 (L-12): unknown essential costs are not replaced by the spending average
  if (ess > 0) { const m = p.safe / ess; rows.push({ label: T("Emergency fund"), value: T("{0} months", (Math.round(m * 10) / 10).toString().replace(".", ",")), aim: T("3–6 months"), state: m >= 3 ? "good" : m >= 1 ? "warn" : "bad" }); }
  if (p.safe > 0) { const yr = p.yearly / Math.max(1, p.total - (p.invest || 0)) * 100; rows.push({ label: T("Interest on your savings"), value: fmtPct(yr), aim: T("about the NBP rate or more"), state: yr >= 4 ? "good" : yr >= 2 ? "warn" : "bad" }); }
  return rows;
}

// ---------------------------------------------------------------- reset (Delete data)

export function reset(parts) {
  const d = State.data;
  if (parts.incomes) d.Incomes = [];
  if (parts.expenses) { d.Expenses = []; d.Received = []; d.Transfers = []; }
  if (parts.holdings) { d.Holdings = []; d.SavingsChecks = []; }
  if (parts.offers) d.Offers = [];
  if (parts.emergency) Object.assign(d.Settings, { MonthlyEssentials: 0, YearlyCosts: 0, EmergencyMonths: 3, BufferPercent: 10 });
  if (parts.rates) Object.assign(d.Settings, { UsdToPln: 0, EurToPln: 0 });
  if (parts.modules) { d.Goals = []; d.Loans = []; d.Budgets = []; d.Recurring = []; d.Investments = []; delete d.Settings.TaxPlan; }
  if (parts.bin) d.Deleted = [];
  if (parts.categories) {
    const own = new Set(d.Categories.map(c => c.Name));
    d.Expenses.forEach(e => { if (own.has(e.Category)) e.Category = OTHER; });
    d.Budgets = d.Budgets.filter(b => !own.has(b.Category));
    d.Categories = [];
  }
  save();
}

export function summary(d) {
  return T("{0} income sources, {1} expenses, {2} savings entries, {3} saved offers", d.Incomes.length, d.Expenses.length, d.Holdings.length, d.Offers.length);
}

// ---------------------------------------------------------------- gross → net salary (Poland, employment contract)

/** Estimate of the monthly net pay from the gross pay for an employment contract (umowa o pracę) in Poland, 2026 rules:
 *  social insurance 13.71%, health insurance 9%, income tax 12% (32% above 120 000 zł a year), tax-free amount
 *  30 000 zł a year (300 zł less tax per month), costs of earning 250 zł per month. Without PPK and the under-26 relief. */
// MC-CALC-01 (CALC-005): the net pay of one month (1 = January … 12 = December) of a year with the same gross every month and one
// employer, as payroll withholds it: each social contribution rounded to the grosz, pension and disability stop at the yearly cap
// (TAX.zusYearLimit), health 9 % of (gross − social), monthly tax base rounded to the złoty, advance = 12 % (32 % for the part of the
// running total above TAX.pit.threshold) − 1/12 of the yearly reduction (PIT-2), rounded to the złoty. Standard costs 250 zł, no PPK,
// no reliefs. All figures from tax-rates.js. Invalid gross or month → null (was 0 and the yearly average); 0 gross → 0.
export function netFromGross(gross, month = 1) {
  if (typeof gross !== "number" || !Number.isFinite(gross) || gross < 0 || !Number.isInteger(month) || month < 1 || month > 12) return null;
  if (gross === 0) return 0;
  const z = TAX.zus, p = TAX.pit, red = p.taxFree * p.low / 12, g2 = v => Math.round(v * 100) / 100;
  let cumGross = 0, cumBase = 0, net = 0;
  for (let m = 1; m <= month; m++) {
    const capped = Math.min(gross, Math.max(0, TAX.zusYearLimit - cumGross)); cumGross += gross;
    const social = g2(capped * z.pension) + g2(capped * z.disability) + g2(gross * z.sickness);
    const health = g2((gross - social) * TAX.health), base = Math.max(0, Math.round(gross - social - TAX.kup.standard));
    const low = Math.max(0, Math.min(base, p.threshold - cumBase)), high = base - low; cumBase += base;
    const advance = Math.max(0, Math.round(low * p.low + high * p.high - red));
    net = g2(gross - social - health - advance);
  }
  return net;
}

// ---------------------------------------------------------------- repeating expenses (🔁)

/** The key that groups the payments of one repeating expense: its description (or its category). */
export const seriesKey = e => ((e.Description || e.Category || "").toLowerCase().replace(/[0-9.,/#*-]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 40)) + "|" + e.Category;

/** Expenses marked "repeats": the most recent payment of each one, which the calendar continues into the future. */
export function repeatingExpenses(d) {
  const latest = new Map();
  for (const e of d.Expenses) {
    if (!e.Repeat) continue;
    const k = seriesKey(e), cur = latest.get(k);
    if (!cur || parseDate(e.Date) > parseDate(cur.Date)) latest.set(k, e);
  }
  return [...latest.values()];
}
/** Money received (not salary) marked 🔁: the newest payment of each series. */
export function repeatingReceived(d) {
  const latest = new Map();
  for (const r of d.Received) {
    if (!r.Repeat || r.Kind === RECEIVED.none || r.Kind === RECEIVED.salary) continue;
    const k = seriesKey(r), cur = latest.get(k);
    if (!cur || parseDate(r.Date) > parseDate(cur.Date)) latest.set(k, r);
  }
  return [...latest.values()];
}
/** Repeat a received payment: the newest one of its series carries the repeat ("" = stop). */
export function setReceivedRepeat(d, r, freq) {
  const k = seriesKey(r), series = d.Received.filter(x => seriesKey(x) === k);
  series.forEach(x => { x.Repeat = ""; });
  if (freq) series.reduce((a, b) => parseDate(a.Date) > parseDate(b.Date) ? a : b).Repeat = freq;
}
export const receivedRepeatOn = (d, r) => { const k = seriesKey(r); return d.Received.find(x => x.Repeat && seriesKey(x) === k)?.Repeat || ""; };
export function setRepeat(d, e, freq) {
  if (freq) e.Repeat = freq;
  else { const k = seriesKey(e); d.Expenses.forEach(x => { if (seriesKey(x) === k) x.Repeat = ""; }); }
}

// ---------------------------------------------------------------- deleted items (can be put back)

const BIN = { expense: "Expenses", income: "Incomes", received: "Received", holding: "Holdings", offer: "Offers", goal: "Goals", loan: "Loans", budget: "Budgets", recurring: "Recurring" };
export function toBin(kind, item) {
  const d = State.data;
  d.Deleted = [{ Id: uuid(), Kind: kind, DeletedAt: new Date().toISOString(), Item: item }, ...(d.Deleted || [])].slice(0, 300);
}
export function restoreFromBin(id) {
  const d = State.data, entry = (d.Deleted || []).find(x => x.Id === id);
  if (!entry) return null;
  const list = d[BIN[entry.Kind]] || (d[BIN[entry.Kind]] = []);
  if (entry.Kind === "budget") { const i = list.findIndex(b => b.Category === entry.Item.Category); if (i >= 0) list.splice(i, 1); }
  list.push(entry.Item);
  d.Deleted = d.Deleted.filter(x => x !== entry);
  save();
  return entry;
}
export function binLabel(entry) {
  const x = entry.Item;
  const name = x.Name || x.Description || (x.Category ? T(x.Category) : "") || "–";
  const value = x.Amount ?? x.Remaining ?? x.Target ?? x.MonthlyLimit;
  return { name, value };
}

// ---------------------------------------------------------------- savings promotions (end date, rate afterwards)

/** A savings promotion: when it ends, how many days are left, the rate that is paid now. */
export function promo(h) {
  if (!h || !h.PromoEnd) return null;
  const end = parseDate(h.PromoEnd);
  if (!end || isNaN(end)) return null;
  const daysLeft = Math.round((end - today()) / 86400000);
  return { end, daysLeft, ended: daysLeft < 0, rateAfter: h.RateAfter ?? null };
}
/** The rate a savings entry pays today: after a promotion has ended, the rate afterwards. */
export function currentRate(h) {
  const p = promo(h);
  if (p && p.ended && p.rateAfter !== null && p.rateAfter !== "") return +p.rateAfter || 0;
  return +h.RatePercent || 0;
}
/** Promotions that end within 14 days, or ended in the last 60 days (and were not dealt with). */
export function duePromos(d) {
  return d.Holdings.map(h => ({ h, p: promo(h) })).filter(x => x.p && x.p.daysLeft <= 14 && x.p.daysLeft >= -60 && x.h.Amount > 0)
    .sort((a, b) => a.p.daysLeft - b.p.daysLeft);
}

/** MC-RELEASE-01 (FR-08): the end of a term (optional, entered by the user; never worked out or guessed). It says nothing about what the bank pays back.
 *  MaturityRemind: how many days before it MoneyCompass reminds (7 when the entry has no own number, -1 = no reminder). */
export const MATURITY_REMIND = 7, MATURITY_CHOICES = [0, 1, 3, 7, 14, 30, -1];
export function maturity(h) {
  if (!h || !validDate(h.MaturityDate)) return null;
  const end = parseDate(h.MaturityDate), daysLeft = Math.round((end - today()) / 86400000), n = h.MaturityRemind;
  return { end, daysLeft, ended: daysLeft < 0, before: Number.isInteger(n) && n >= -1 && n <= 365 ? n : MATURITY_REMIND };
}
/** Terms that end within the reminder period, or ended in the last 60 days (and were not dealt with). */
export function dueMaturities(d) {
  return d.Holdings.map(h => ({ h, p: maturity(h) })).filter(x => x.p && x.p.before >= 0 && x.p.daysLeft <= x.p.before && x.p.daysLeft >= -60 && x.h.MaturityDone !== x.h.MaturityDate)
    .sort((a, b) => a.p.daysLeft - b.p.daysLeft);
}

// ---------------------------------------------------------------- loans: does it add up?

/** Months needed to pay back what is left with this monthly payment (with interest), or Infinity. */
export function loanMonthsNeeded(l) {
  const A = +l.Remaining || 0, P = +l.MonthlyPayment || 0, r = (+l.RatePercent || 0) / 100 / 12;
  if (A <= 0) return 0;
  if (P <= 0) return Infinity;
  if (r <= 0) return Math.ceil(A / P);
  if (P <= A * r) return Infinity;            // the payment doesn't even cover the interest
  return Math.ceil(-Math.log(1 - r * A / P) / Math.log(1 + r));
}
/** The next payment date of a loan: the one entered, or the same day of the month as before, from today on. */
export function loanNextPayment(l) {
  const base = parseDate(l.NextPayment || l.EndDate || isoDate(addMonths(today(), 1)));
  if (!base || isNaN(base)) return addMonths(today(), 1);
  return Calc.nextPayment({ Date: isoDate(base), Frequency: "Monthly" }, today()) || base;
}
/** MC-CALC-01: the first payment of a loan's plan: the date entered when it is a real calendar date, otherwise (none entered, or an
 *  unreadable stored value) the next payment by the rule above. An unreadable date must not become today, nor an invalid Date that
 *  would empty the whole loan schedule. */
const firstPayment = l => validDate(l.NextPayment) ? parseDate(l.NextPayment) : loanNextPayment(l);
/** Worked out from what was left on the day you entered it, the monthly payment and the interest:
 *  the debt-free date, the payments still to go and about how much is left today. */
export function loanPlan(l) {
  const needed = loanMonthsNeeded(l);
  const first = firstPayment(l);
  const end = needed === Infinity || needed <= 0 ? null : addMonths(first, needed - 1);
  // Payments that have already been made since then (on the payment day, every month)
  let done = 0;
  if (needed !== Infinity) while (done < needed && addMonths(first, done) <= today()) done++;
  const P = +l.MonthlyPayment || 0, r = (+l.RatePercent || 0) / 100 / 12;
  let A = +l.Remaining || 0, interest = 0;
  for (let i = 0; i < done; i++) { interest += A * r; A = Math.max(0, A * (1 + r) - P); }
  let B = A, future = 0;
  if (needed !== Infinity) for (let i = done; i < needed; i++) { future += B * r; B = Math.max(0, B * (1 + r) - P); }
  return { needed, left: needed === Infinity ? Infinity : needed - done, done, next: done < needed ? addMonths(first, done) : null, end,
    never: needed === Infinity, remainingNow: needed === Infinity ? +l.Remaining || 0 : Math.round(A * 100) / 100, interest: future,
    // Interest repaid: what you entered from your bank, plus the interest in the payments made since then
    interestRepaid: (+l.InterestPaid || 0) + interest };
}
/** All running loans together, month by month from the first payment you entered to the last one:
 *  outstanding principal, cumulative principal repaid and cumulative interest paid (the lender's income).
 *  Before the first entered payment only what you entered is known (amount borrowed, interest paid so far). */
export function loanSchedule(d) {
  const loans = (d.Loans || []).filter(l => l.Remaining > 0 && l.MonthlyPayment > 0);
  if (!loans.length) return null;
  const per = loans.map(l => {
    const first = monthStart(firstPayment(l)), r = (+l.RatePercent || 0) / 100 / 12, P = +l.MonthlyPayment;
    const n = Math.min(loanMonthsNeeded(l), 600);
    return { first, r, P, n: n === Infinity ? 600 : n, A0: +l.Remaining, prin0: l.Original > l.Remaining ? l.Original - l.Remaining : 0, int0: +l.InterestPaid || 0 };
  });
  const start = new Date(Math.min(...per.map(p => addMonths(p.first, -1).getTime())));
  const endT = Math.max(...per.map(p => addMonths(p.first, p.n - 1).getTime()));
  const months = []; for (let m = new Date(start); m.getTime() <= endT && months.length < 601; m = addMonths(m, 1)) months.push(m);
  const balance = months.map(() => 0), principal = months.map(() => 0), interest = months.map(() => 0);
  for (const p of per) {
    let A = p.A0, cp = p.prin0, ci = p.int0;
    months.forEach((m, i) => {
      const k = Math.round((m - p.first) / (30.44 * 86400000));   // payment number (0 = the first payment you entered)
      if (k >= 0 && k < p.n && A > 0) { const it = A * p.r, pr = Math.min(A, p.P - it); ci += it; cp += pr; A = Math.max(0, A - pr); }
      balance[i] += A; principal[i] += cp; interest[i] += ci;
    });
  }
  const nowIdx = Math.max(0, months.findIndex(m => m > today()) - 1), past = months.findIndex(m => m > today());
  const round = a => a.map(v => Math.round(v * 100) / 100);
  return { months, balance: round(balance), principal: round(principal), interest: round(interest), pastCount: past < 0 ? months.length : Math.max(1, past),
    now: { balance: balance[nowIdx], principal: principal[nowIdx], interest: interest[nowIdx] }, totalInterest: interest[interest.length - 1],
    end: months[months.length - 1] };
}
export function planLoan(l) {
  if (!l.NextPayment) l.NextPayment = isoDate(loanNextPayment(l));
  const p = loanPlan(l);
  l.EndDate = p.end ? isoDate(p.end) : isoDate(addMonths(firstPayment(l), 1200));
  l.Planned = true;
  return p;
}

// ---------- Learned categories: change one expense, and the same shop gets that category everywhere ----------
/** The shop or payee of a description, without card numbers, dates and amounts: "ŻABKA Z1234 SZCZECIN 12.10" → "żabka z szczecin". */
export const matchKey = text => String(text || "").toLowerCase().replace(/[0-9.,/#*:;_()+\-]+/g, " ").replace(/\b[a-z]\b/g, " ").replace(/\s+/g, " ").trim().slice(0, 40);
/** The category you chose earlier for this shop or payee (used for new imports), or null. */
export function ruleFor(d, text) {
  const k = matchKey(text);
  return k ? (d.Settings.CategoryRules || []).find(r => r.Match === k)?.Category || null : null;
}
export function learnCategory(d, text, category) {
  const k = matchKey(text); if (!k) return;
  const rules = d.Settings.CategoryRules || (d.Settings.CategoryRules = []);
  const r = rules.find(x => x.Match === k);
  if (r) r.Category = category; else rules.push({ Match: k, Category: category });
}
/** Other expenses from the same shop or payee. */
export function similarExpenses(d, e) {
  const k = matchKey(e.Description);
  return k ? d.Expenses.filter(x => x !== e && matchKey(x.Description) === k) : [];
}
/** Give a group of expenses a category (and its "essential" default). */
export function setCategory(list, category) {
  const ess = !!findCategory(category)?.Essential;
  for (const x of list) { x.Category = category; x.Essential = ess; x.Edited = true; }
}
