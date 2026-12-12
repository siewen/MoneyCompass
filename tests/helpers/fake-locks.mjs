// Test-only Web Locks (navigator.locks) for the Node tests: shared and exclusive modes, ifAvailable, FIFO waiting per lock name, query(), and
// failure injection. Two core.js instances using it behave like two pages of one browser. Nothing here is shipped with the app.
export function fakeLocks() {
  const held = [], waiting = []; let fail = null;
  const free = (name, mode) => { const h = held.filter(x => x.name === name); return mode === "shared" ? !h.some(x => x.mode === "exclusive") : h.length === 0; };
  const release = lock => { const i = held.indexOf(lock); if (i >= 0) held.splice(i, 1); pump(); };
  function grant(q) {
    const lock = { name: q.name, mode: q.mode }; held.push(lock);
    Promise.resolve().then(() => q.cb(lock)).then(v => { release(lock); q.resolve(v); }, e => { release(lock); q.reject(e); });
  }
  function pump() {
    for (let i = 0; i < waiting.length; i++) {
      const q = waiting[i];
      if (waiting.slice(0, i).some(p => p.name === q.name)) continue;   // first come, first served per name: a waiting exclusive request blocks later ones
      if (free(q.name, q.mode)) { waiting.splice(i, 1); i--; grant(q); }
    }
  }
  return {
    request(name, a, b) {
      const opts = typeof a === "function" ? {} : a || {}, cb = typeof a === "function" ? a : b;
      if (fail) return Promise.reject(Object.assign(new Error(fail), { name: fail }));
      return new Promise((resolve, reject) => {
        const q = { name, mode: opts.mode || "exclusive", cb, resolve, reject };
        if (opts.ifAvailable) {
          if (free(name, q.mode) && !waiting.some(p => p.name === name)) grant(q);
          else Promise.resolve().then(() => cb(null)).then(resolve, reject);
          return;
        }
        waiting.push(q); pump();
      });
    },
    async query() { if (fail) throw Object.assign(new Error(fail), { name: fail }); return { held: held.map(h => ({ name: h.name, mode: h.mode })), pending: waiting.map(q => ({ name: q.name, mode: q.mode })) }; },
    /** Make every request and query fail (an error of the lock manager); null to stop. */
    failWith(error) { fail = error || null; },
    /** Locks held now: [{ name, mode }]. */
    held: () => held.map(h => ({ name: h.name, mode: h.mode })),
  };
}
/** Install a fresh fake lock manager as navigator.locks (or remove Web Locks with null). Returns it. */
export function installLocks(locks = fakeLocks()) {
  const nav = { ...(globalThis.navigator || {}) }; if (locks) nav.locks = locks; else delete nav.locks;
  Object.defineProperty(globalThis, "navigator", { value: nav, configurable: true, writable: true });
  return locks;
}
