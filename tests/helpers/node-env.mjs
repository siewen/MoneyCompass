// Test-only environment for importing MoneyCompass modules in Node WITHOUT modifying them.
// It supplies the few browser globals the modules touch at import time. Nothing here is shipped with the app.
import { fakeIndexedDB, resetIdb } from "./fake-idb.mjs";
const mem = new Map();
// Failure injection (all reset by resetStorage): refuse writes (quota), refuse reads (security error), refuse key listing, alter what a write stores
let writeGuard = null, readGuard = null, enumFails = false, writeMutator = null, removeGuard = null;
const quota = () => Object.assign(new Error("QuotaExceededError (simulated)"), { name: "QuotaExceededError" });
const storage = {
  getItem: k => { if (readGuard && readGuard(k)) throw Object.assign(new Error("SecurityError (simulated)"), { name: "SecurityError" }); return mem.has(k) ? mem.get(k) : null; },
  setItem: (k, v) => {
    if (storage.__failWrites || (writeGuard && writeGuard(k, String(v)))) throw quota();
    mem.set(k, writeMutator ? writeMutator(k, String(v)) : String(v));
  },
  removeItem: k => { if (removeGuard && removeGuard(k)) throw Object.assign(new Error("SecurityError (simulated)"), { name: "SecurityError" }); mem.delete(k); },
  clear: () => mem.clear(),
  key: i => [...mem.keys()][i] ?? null,
  get length() { if (enumFails) throw Object.assign(new Error("SecurityError (simulated)"), { name: "SecurityError" }); return mem.size; },
  __failWrites: false,
};
globalThis.localStorage = storage;
// IndexedDB (MC-DATA-01): an in-memory implementation with failure injection (fake-idb.mjs). BroadcastChannel is left out on purpose: the app must
// work without it (it is an optional coordination aid; the revision check in the storage transaction is what protects the data).
globalThis.indexedDB = fakeIndexedDB;
globalThis.BroadcastChannel = undefined;
const noop = () => {};
const el = () => new Proxy(function () {}, { get: (t, p) => (p === Symbol.toPrimitive ? () => "" : p === "length" ? 0 : el()), apply: () => el(), set: () => true });
globalThis.document = el();
globalThis.window = globalThis;
globalThis.addEventListener ??= noop;
globalThis.dispatchEvent ??= noop;
class Obs { observe() {} disconnect() {} unobserve() {} }
globalThis.ResizeObserver = Obs; globalThis.MutationObserver = Obs; globalThis.IntersectionObserver = Obs;
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });

/** Empty browser storage (every test starts from here). */
export const resetStorage = () => { resetIdb(); storage.__failWrites = false; writeGuard = readGuard = writeMutator = removeGuard = null; enumFails = false; mem.clear(); };
export const failWrites = on => { storage.__failWrites = !!on; };
/** Refuse the writes for which fn(key, value) is true (a quota error). Pass null to stop. */
export const guardWrites = fn => { writeGuard = fn; };
/** Make reads of the keys for which fn(key) is true throw a SecurityError. Pass null to stop. */
export const guardReads = fn => { readGuard = fn; };
/** Make listing the stored keys (length / key(i)) throw. */
export const failEnumeration = on => { enumFails = !!on; };
/** MC-DATA-01 Rev2: make removing the keys for which fn(key) is true throw (the browser refuses); the value stays. Pass null to stop. */
export const guardRemoves = fn => { removeGuard = fn; };
/** Store fn(key, value) instead of the written value (simulates a write the browser did not keep as written). Pass null to stop. */
export const mutateWrites = fn => { writeMutator = fn; };
export const rawKeys = () => [...mem.keys()];
export const raw = k => mem.has(k) ? mem.get(k) : null;   // never throws, even while reads are being refused
export const setRaw = (k, v) => mem.set(k, v);
