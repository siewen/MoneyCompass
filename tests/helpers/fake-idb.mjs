// Test-only, in-memory IndexedDB for Node (MC-DATA-01). It implements the part of the API MoneyCompass uses, with the semantics that matter for
// data safety: versioned open with upgrade / blocked / versionchange, transactions that apply ALL their writes at commit or NONE of them (abort),
// readwrite transactions with overlapping scopes that run one after another, requests that complete asynchronously in order, structured cloning,
// and auto-commit when a transaction has no pending request after its callbacks ran. It is NOT a full implementation (no indexes, no key ranges).
// Failure injection (faults) lets tests make opening, a write, a commit or a whole transaction fail deterministically. Nothing here is shipped.
const dbs = new Map();          // name -> { version, stores: Map(name -> { keyPath, data: Map }) }
const conns = new Set();
let active = [];                // transactions that are running or waiting, in creation order
export const faults = {
  open: null,                   // null | error name ("QuotaExceededError", "UnknownError", "VersionError" ...): indexedDB.open fails
  upgradeBlocked: false,        // other connections never close: the open stays blocked
  write: null,                  // (storeName, value, key) => error name | null: that put/add/delete request fails and the transaction aborts
  commit: null,                 // (storeNames:string[], mode) => error name | null: the transaction aborts when it would commit (e.g. quota at commit)
  afterCommit: null,            // (storeNames, mode) => void: called after a commit was applied (tests use it to "terminate" at a precise step)
  getAll: null,                 // (storeName) => error name | null
  openHang: false,              // MC-DATA-01 Rev2: indexedDB.open gives no answer at all while true (then it goes on normally)
  holdComplete: null,           // O-13: (storeNames, mode) => Promise | null. With a promise, the transaction is finished at once (later transactions run) but
                                // its complete event - the moment the app receives what it read - is delivered only when the promise resolves
};
export function resetIdb() { for (const c of [...conns]) c._closed = true; conns.clear(); dbs.clear(); active = []; Object.assign(faults, { open: null, upgradeBlocked: false, write: null, commit: null, afterCommit: null, getAll: null, openHang: false, holdComplete: null }); }
/** The stored value of a key, outside any transaction (for assertions). */
export function peek(dbName, store, key) { const s = dbs.get(dbName)?.stores.get(store); return s && s.data.has(key) ? structuredClone(s.data.get(key)) : undefined; }
export function peekAll(dbName, store) { const s = dbs.get(dbName)?.stores.get(store); return s ? [...s.data.entries()].map(([k, v]) => [k, structuredClone(v)]) : []; }
export function poke(dbName, store, key, value) { const s = dbs.get(dbName)?.stores.get(store); if (!s) throw new Error("no store " + store); s.data.set(key, structuredClone(value)); }
export function unpoke(dbName, store, key) { const s = dbs.get(dbName)?.stores.get(store); if (s) s.data.delete(key); }
export const dbVersion = name => dbs.get(name)?.version ?? 0;
/** Close every connection as a browser does when the page goes away (tests: "the tab was closed"). */
export function closeAll() { for (const c of [...conns]) c.close(); }

const later = fn => setImmediate(fn);       // (setTimeout(0) has a ~15 ms granularity on Windows)
const domErr = (name, msg) => Object.assign(new Error(msg || name), { name });
const fire = (target, type, ev = {}) => { const h = target["on" + type]; if (typeof h === "function") h.call(target, { target, type, ...ev }); };

class Req { constructor(source, tx) { this.source = source; this.transaction = tx; this.result = undefined; this.error = null; this.readyState = "pending"; this.onsuccess = this.onerror = null; } }

class Store {
  constructor(tx, name) { this._tx = tx; this.name = name; }
  _def() { return this._tx._work.get(this.name); }
  _op(kind, fn, meta) {
    const tx = this._tx;
    if (tx._state !== "active") throw domErr("TransactionInactiveError", "The transaction is not active");
    if (kind === "w" && tx.mode === "readonly") throw domErr("ReadOnlyError", "readonly transaction");
    const r = new Req(this, tx); tx._pending.push({ r, fn, kind, meta, store: this.name }); tx._kick(); return r;
  }
  _key(value, key) { const kp = dbs.get(this._tx.db._name).stores.get(this.name).keyPath; if (kp) return value[kp]; if (key === undefined) throw domErr("DataError", "no key"); return key; }
  get(key) { return this._op("r", () => { const d = this._def().data; return d.has(key) ? structuredClone(d.get(key)) : undefined; }); }
  getAll() { return this._op("r", () => [...this._def().data.values()].map(v => structuredClone(v)), { getAll: true }); }
  getAllKeys() { return this._op("r", () => [...this._def().data.keys()]); }
  count() { return this._op("r", () => this._def().data.size); }
  put(value, key) { const k = this._key(value, key), v = structuredClone(value); return this._op("w", () => { this._def().data.set(k, v); return k; }, { value: v, key: k }); }
  add(value, key) { const k = this._key(value, key), v = structuredClone(value); return this._op("w", () => { const d = this._def().data; if (d.has(k)) throw domErr("ConstraintError", "key exists"); d.set(k, v); return k; }, { value: v, key: k }); }
  delete(key) { return this._op("w", () => { this._def().data.delete(key); }, { key }); }
  clear() { return this._op("w", () => { this._def().data.clear(); }, {}); }
  openCursor() {
    const r = this._op("r", () => null), tx = this._tx, self = this;
    let keys = null, i = 0;
    const step = () => {
      if (!keys) keys = [...self._def().data.keys()];
      if (i >= keys.length) return null;
      const key = keys[i++];
      return { key, value: structuredClone(self._def().data.get(key)), continue() { const p = { r, fn: step, kind: "r", cursor: true, store: self.name }; tx._pending.push(p); tx._kick(); } };
    };
    tx._pending[tx._pending.length - 1].fn = step;
    return r;
  }
}

class Tx {
  constructor(db, names, mode) {
    this.db = db; this.mode = mode; this.objectStoreNames = names; this.error = null;
    this.oncomplete = this.onerror = this.onabort = null;
    this._state = "active"; this._pending = []; this._running = false; this._started = false;
    this._work = null;      // working copies of the stores (copy-on-start): committed all at once, or dropped on abort
    active.push(this);
    later(() => this._tryStart());
  }
  _overlaps(o) { return o !== this && o._state !== "done" && o.db._name === this.db._name && (this.mode !== "readonly" || o.mode !== "readonly") && o.objectStoreNames.some(n => this.objectStoreNames.includes(n)); }
  _tryStart() {
    if (this._started || this._state === "done") return;
    const before = active.slice(0, active.indexOf(this));
    if (before.some(o => this._overlaps(o))) return;                       // wait for earlier overlapping transactions
    this._started = true;
    const real = dbs.get(this.db._name).stores;
    this._work = new Map(this.objectStoreNames.map(n => { const s = real.get(n); return [n, { keyPath: s.keyPath, data: new Map(s.data) }]; }));
    this._kick();
  }
  _kick() { if (!this._started || this._running) return; this._running = true; later(() => this._run()); }
  _run() {
    this._running = false;
    if (this._state !== "active" && this._state !== "committing") return;
    const p = this._pending.shift();
    if (!p) { if (this._state === "active") this._commit(); return; }
    const { r } = p;
    try {
      if (p.kind === "w" && faults.write) { const e = faults.write(p.store, p.meta?.value, p.meta?.key); if (e) throw domErr(e, "simulated " + e); }
      if (p.meta?.getAll && faults.getAll) { const e = faults.getAll(p.store); if (e) throw domErr(e, "simulated " + e); }
      r.result = p.fn(); r.readyState = "done";
      fire(r, "success");
    } catch (e) {
      r.error = e; r.readyState = "done";
      // IndexedDB spec: the request's error event bubbles to the transaction; unless a handler cancels it (preventDefault), the transaction aborts
      let canceled = false; const ev = { preventDefault() { canceled = true; } };
      fire(r, "error", ev); fire(this, "error", ev);
      if (this._state === "active" && !canceled) { this.error = e; this._abort(e, true); return; }
    }
    if (this._state === "active") this._kick();
  }
  _commit() {
    const e = faults.commit && faults.commit(this.objectStoreNames, this.mode);
    if (e) { this._abort(domErr(e, "simulated " + e + " at commit")); return; }
    if (this.mode !== "readonly") { const real = dbs.get(this.db._name).stores; for (const [n, w] of this._work) real.get(n).data = w.data; }
    this._finish();
    const held = faults.holdComplete && faults.holdComplete(this.objectStoreNames, this.mode);
    const deliver = () => { fire(this, "complete"); if (faults.afterCommit) faults.afterCommit(this.objectStoreNames, this.mode); };
    if (held) held.then(deliver); else deliver();
  }
  _abort(err, bubbled = false) {
    if (this._state === "done") return;
    this.error = err || null;
    for (const p of this._pending) { p.r.error = domErr("AbortError"); p.r.readyState = "done"; }
    this._pending = []; this._finish();
    if (err && !bubbled) fire(this, "error", { preventDefault() {} });
    fire(this, "abort");
  }
  _finish() { this._state = "done"; active = active.filter(t => t !== this); for (const t of [...active]) t._tryStart(); }
  objectStore(name) { if (!this.objectStoreNames.includes(name)) throw domErr("NotFoundError", "store not in scope: " + name); return new Store(this, name); }
  abort() { if (this._state === "done") throw domErr("InvalidStateError", "finished"); this._abort(null); }
  commit() { this._commit(); }
}

class DB {
  constructor(name) { this._name = name; this._closed = false; this.onversionchange = this.onclose = null; conns.add(this); }
  get version() { return dbs.get(this._name).version; }
  get objectStoreNames() { const s = dbs.get(this._name).stores; return { contains: n => s.has(n), get length() { return s.size; }, *[Symbol.iterator]() { yield* s.keys(); } }; }
  createObjectStore(name, opts = {}) {
    if (!this._upgrading) throw domErr("InvalidStateError", "createObjectStore outside an upgrade");
    dbs.get(this._name).stores.set(name, { keyPath: opts.keyPath || null, data: new Map() });
    return {};
  }
  deleteObjectStore(name) { dbs.get(this._name).stores.delete(name); }
  transaction(names, mode = "readonly") {
    if (this._closed) throw domErr("InvalidStateError", "The database connection is closing.");
    const list = Array.isArray(names) ? names : [names];
    for (const n of list) if (!dbs.get(this._name).stores.has(n)) throw domErr("NotFoundError", "no store " + n);
    return new Tx(this, list, mode);
  }
  close() { if (this._closed) return; this._closed = true; conns.delete(this); }
}

function open(name, version) {
  const r = new Req(null, null); r.onupgradeneeded = r.onblocked = null;
  const go = () => {
    if (faults.openHang) { setTimeout(go, 5); return; }
    if (faults.open) { r.error = domErr(faults.open, "simulated " + faults.open); fire(r, "error"); return; }
    const cur = dbs.get(name);
    const want = version ?? (cur ? cur.version : 1);
    if (cur && want < cur.version) { r.error = domErr("VersionError", "The requested version is less than the existing version"); fire(r, "error"); return; }
    const proceed = () => {
      if (!dbs.has(name)) dbs.set(name, { version: 0, stores: new Map() });
      const meta = dbs.get(name), old = meta.version, db = new DB(name);
      if (want > old) {
        const snapshot = new Map([...meta.stores].map(([k, s]) => [k, { keyPath: s.keyPath, data: new Map(s.data) }]));
        meta.version = want; db._upgrading = true; r.result = db; r.transaction = { objectStore: n => ({ name: n }) };
        try { fire(r, "upgradeneeded", { oldVersion: old, newVersion: want }); }
        catch (e) { meta.version = old; meta.stores = snapshot; db.close(); r.error = e; fire(r, "error"); return; }
        db._upgrading = false; r.transaction = null;
      }
      r.result = db; r.readyState = "done"; fire(r, "success");
    };
    if (cur && want > cur.version) {
      const others = [...conns].filter(c => c._name === name && !c._closed);
      for (const c of others) fire(c, "versionchange", { oldVersion: cur.version, newVersion: want });
      const stillOpen = () => faults.upgradeBlocked || [...conns].some(c => c._name === name && !c._closed);
      if (stillOpen()) {
        fire(r, "blocked", { oldVersion: cur.version, newVersion: want });
        const wait = () => { if (stillOpen()) setTimeout(wait, 5); else proceed(); };
        setTimeout(wait, 5); return;
      }
    }
    proceed();
  };
  later(go);
  return r;
}
export const fakeIndexedDB = { open, deleteDatabase(name) { const r = new Req(null, null); later(() => { dbs.delete(name); fire(r, "success"); }); return r; } };
