// The one IndexedDB database of MoneyCompass in this browser (MC-DATA-01).
// "moneycompass", version 2. Stores:
//   handles   key = profile id  -> the FileSystemFileHandle of the profile's automatic backup (since version 1)
//   profiles  key = profile id  -> { id, rev, text, savedAt, origin? }   (the authoritative financial data: the exact stored JSON text; origin "legacy" = migrated)
//   meta      key = name        -> "schema" { version, migration }, "active" { id }
//   recovery  key = recovery id -> { rid, profileId, at, reason, status: "routine" | "kept" | "unresolved", valid, name, text, legacyKey? }
// Every financial change is one transaction; success is reported only when the transaction COMPLETES (not when a request succeeds).
export const DB_NAME = "moneycompass", DB_VERSION = 2;
export const STORES = ["handles", "profiles", "meta", "recovery"];

let conn = null;          // the open connection
let opening = null;       // the promise of the open in progress
let lost = "";            // why the connection went away ("versionchange" | "closed"), "" while it is fine
// MC-DATA-01 Rev2: some browsers (a known WebKit defect) can leave indexedDB.open without any answer. After this long the open is reported as
// "timeout" (the page explains it instead of "Opening your data…" forever); nothing is written meanwhile. The open itself goes on: if it still
// succeeds, "mc-db-ready" is announced and the page starts again from the stored data (as after "blocked").
let openTimeoutMs = 15000;
/** Tests shorten the wait. */
export const setOpenTimeout = ms => { openTimeoutMs = ms; };
const say = (type, detail) => { try { window.dispatchEvent(new CustomEvent(type, { detail })); } catch { /* not in a browser */ } };

const reasonOf = e => {
  const n = e?.name || "";
  if (n === "QuotaExceededError") return "quota";
  if (n === "VersionError") return "newer";            // a newer MoneyCompass already upgraded this database: this version must not write to it
  if (n === "InvalidStateError" || n === "SecurityError") return "unavailable";   // e.g. private mode / storage disabled
  return "error";
};

/**
 * Open (and if needed create or upgrade) the database.
 * { ok: true, db } or { ok: false, reason: "unsupported" | "blocked" | "timeout" | "newer" | "quota" | "unavailable" | "error", error }.
 * "blocked": another tab with an older MoneyCompass keeps the database open; "timeout": the browser has not answered within openTimeoutMs.
 * In both cases the open goes on waiting, every later call gets the same answer (so nothing is written), and "mc-db-ready" is announced if it succeeds.
 */
export function openDb() {
  if (conn) return Promise.resolve({ ok: true, db: conn });
  if (opening) return opening;
  opening = new Promise(resolve => {
    let settled = false, timer = null; const done = v => { clearTimeout(timer); if (!settled) { settled = true; resolve(v); } };
    timer = setTimeout(() => done({ ok: false, reason: "timeout" }), openTimeoutMs);
    let r;
    try {
      if (!globalThis.indexedDB) { done({ ok: false, reason: "unsupported" }); return; }
      r = indexedDB.open(DB_NAME, DB_VERSION);
    } catch (error) { done({ ok: false, reason: reasonOf(error), error }); return; }
    r.onupgradeneeded = () => {
      const d = r.result;
      for (const s of STORES) if (!d.objectStoreNames.contains(s)) d.createObjectStore(s);
    };
    r.onblocked = () => done({ ok: false, reason: "blocked" });
    r.onerror = () => { opening = null; done({ ok: false, reason: reasonOf(r.error), error: r.error }); };
    r.onsuccess = () => {
      const d = r.result;
      d.onversionchange = () => { d.close(); if (conn === d) conn = null; lost = "versionchange"; say("mc-db-lost", { reason: lost }); };
      d.onclose = () => { if (conn === d) conn = null; lost = "closed"; say("mc-db-lost", { reason: lost }); };
      conn = d; lost = ""; opening = null;
      if (settled) say("mc-db-ready"); else done({ ok: true, db: d });
    };
  });
  return opening;
}
export const connectionLost = () => lost;
/** Close the connection (start-up from scratch, and tests that simulate a new page). */
export function closeDb() { try { conn?.close(); } catch { /* already closed */ } conn = null; opening = null; lost = ""; }

/**
 * Run one transaction. fn(t) issues requests with callbacks (no awaits inside: a transaction ends when it has nothing left to do) and returns
 * a function that gives the result once the transaction has COMPLETED. fn may call t.abort() on purpose (e.g. a revision conflict).
 * Resolves { ok: true, value } after "complete", { ok: false, value, aborted: true, error } after an abort, { ok: false, reason } when there is no database.
 */
export async function run(stores, mode, fn) {
  const o = await openDb();
  if (!o.ok) return { ok: false, reason: o.reason, error: o.error };
  return new Promise(resolve => {
    let t, get;
    try { t = o.db.transaction(stores, mode, mode === "readwrite" ? { durability: "strict" } : undefined); get = fn(t); }
    catch (error) {
      if (error?.name === "InvalidStateError") { conn = null; lost = lost || "closed"; }
      try { t?.abort(); } catch { /* not started */ }
      resolve({ ok: false, aborted: true, error, reason: reasonOf(error) }); return;
    }
    const value = () => { try { return typeof get === "function" ? get() : get; } catch { return undefined; } };
    t.oncomplete = () => resolve({ ok: true, value: value() });
    t.onabort = () => resolve({ ok: false, aborted: true, value: value(), error: t.error || null, reason: t.error ? reasonOf(t.error) : "aborted" });
    // A failed request must abort the whole transaction (nothing of it is applied). Its error event is NOT cancelled (preventDefault would stop the abort
    // and let the rest of the transaction commit); the abort that follows reports it through onabort.
  });
}
/** Read one value: { ok, value }. */
export const getOne = (store, key) => run([store], "readonly", t => { const q = t.objectStore(store).get(key); return () => q.result; });
/** Read every [key, value] of a store: { ok, value: [[key, value], ...] }. */
export const getEntries = store => run([store], "readonly", t => {
  const s = t.objectStore(store), k = s.getAllKeys(), v = s.getAll();
  return () => (k.result || []).map((key, i) => [key, v.result[i]]);
});
