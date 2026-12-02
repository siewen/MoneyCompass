// Test-only environment for importing MoneyCompass modules in Node WITHOUT modifying them.
// It supplies the few browser globals the modules touch at import time. Nothing here is shipped with the app.
const mem = new Map();
const storage = {
  getItem: k => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => { storage.__failWrites ? (() => { throw Object.assign(new Error("QuotaExceededError (simulated)"), { name: "QuotaExceededError" }); })() : mem.set(k, String(v)); },
  removeItem: k => { mem.delete(k); },
  clear: () => mem.clear(),
  key: i => [...mem.keys()][i] ?? null,
  get length() { return mem.size; },
  __failWrites: false,
};
globalThis.localStorage = storage;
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
export const resetStorage = () => { storage.__failWrites = false; mem.clear(); };
export const failWrites = on => { storage.__failWrites = !!on; };
export const rawKeys = () => [...mem.keys()];
export const raw = k => storage.getItem(k);
export const setRaw = (k, v) => mem.set(k, v);
