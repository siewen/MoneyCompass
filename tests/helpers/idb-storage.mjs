// Test-only view of the authoritative financial storage (IndexedDB "moneycompass", MC-DATA-01) for the Node regression tests.
// Before MC-DATA-01 the profiles lived in localStorage ("mc-p:<id>", "mc-index", "mc-recovery:*") and the tests read them with raw()/setRaw().
// These helpers are their IndexedDB equivalents, so the adapted tests keep asserting the SAME property on the store that is now authoritative.
// The legacy helpers (raw/setRaw in node-env.mjs) remain for tests of the migration from the legacy records.
import { peek, peekAll, poke, unpoke, faults, closeAll } from "./fake-idb.mjs";
const DB = "moneycompass";

/** The stored text of a profile (exactly as stored), or null. */
export const stored = id => peek(DB, "profiles", id)?.text ?? null;
/** The stored record { id, rev, text, savedAt } of a profile, or undefined. */
export const storedRecord = id => peek(DB, "profiles", id);
/** Ids of every stored profile. */
export const storedIds = () => peekAll(DB, "profiles").map(([k]) => k);
/** Replace what is stored for a profile, as another window or a damaged write would (the revision moves on, so the change is detectable). */
export function setStored(id, text) {
  const cur = peek(DB, "profiles", id);
  poke(DB, "profiles", id, { id, rev: (cur?.rev | 0) + 1, text, savedAt: new Date().toISOString() });
}
/** Remove a profile record behind the app's back. */
export const removeStored = id => unpoke(DB, "profiles", id);
/** Every recovery record (values), newest first. */
export const recoveryRecords = () => peekAll(DB, "recovery").map(([, v]) => v).sort((a, b) => (b.at || 0) - (a.at || 0));
/** A meta record ("schema", "active"). */
export const meta = key => peek(DB, "meta", key);

/**
 * Make storage transactions fail at commit (as a full disk / quota does): nothing of the transaction is applied.
 * which: "profiles" (readwrite transactions that include the profiles store), "recovery", "all" (every readwrite transaction), or null to stop.
 */
export function failCommits(which, error = "QuotaExceededError") {
  faults.commit = which ? (stores, mode) => (mode === "readwrite" && (which === "all" || stores.includes(which)) ? error : null) : null;
}
/** Make every IndexedDB open fail with the given error name (null to stop). */
export function failOpen(error) { faults.open = error || null; }
/** "The page was closed": every connection goes away (the next startStorage() is a new page load). */
export const closePage = () => closeAll();
export { faults };
