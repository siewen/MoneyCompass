// MC-PRIVACY-01 final deletion safety (Build 318, Rev2). Node, IndexedDB and Web Locks test doubles, synthetic data only.
//   The result of taking the shared lock "mc-access" is never ignored: a page whose request fails (rejected or thrown, also after one retry) does not
//   open the storage; a page that loses the lock stops writing; a refused deletion that cannot take the lock again stops the page; without Web Locks
//   the page works as before and deleting everything is not offered. Deleting everything at once is not offered in Build 318 (older versions).
// The same rules in a real page: tests/browser/privacy-corrections.spec.mjs. Build 317 against Build 318 with the real files: TC-BRW-254
// (tests/compat/cross-version-erase.mjs). Starting, opening a tab during the deletion, an isolated deletion and restarting after it: TC-PRV-014..016.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, storedIds } from "../helpers/idb-storage.mjs";
import { installLocks } from "../helpers/fake-locks.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";

let locks = installLocks(), pages = 0;
const { State, save, eraseAllLocalData } = core;
const exp = (id, amount = 12.5) => ({ Id: id, Date: "2026-11-03T00:00:00", Amount: amount, Category: "Food & groceries", Description: "SYNTH " + id, Essential: true });
const tick = (n = 5) => new Promise(r => setTimeout(r, n));
/** Another MoneyCompass page of the same browser (a separate instance of core.js on the same storage and lock manager). */
const anotherPage = () => import("../../docs/app/js/core.js?page=" + ++pages);
const FAILED = { state: "failed", reason: "coordination", detail: "" };
const shared = () => locks.held().filter(l => l.name === "mc-access" && l.mode === "shared").length;

beforeEach(async () => { resetStorage(); closeDb(); locks = installLocks(); await core.startStorage(); State.data.Expenses.push(exp("a1")); assert.equal(await save(), true); });
afterEach(async () => { await tick(30); locks.failWith?.(null); });

test("TC-PRV-021 holdAccess() fails (the lock request is REJECTED, also on the retry): the new page does not open the storage, says why, writes nothing and cannot delete; a request that fails once and then works starts normally", async () => {
  const before = stored(State.id), ids = storedIds();
  locks.failWith("AbortError");
  const B = await anotherPage(); await B.startStorage();
  assert.deepEqual(B.State.storage, FAILED, "never silently on without the lock");
  assert.equal(B.State.id, "", "no profile opened"); assert.equal(B.eraseAllUnavailable(), "coordination");
  locks.failWith(null);
  assert.deepEqual(await B.eraseAllLocalData(), { ok: false, error: "coordination" }, "a page without its lock never deletes");
  B.State.data.Expenses.push(exp("uncoordinated")); assert.equal(await B.save(), false, "and never writes");
  assert.deepEqual(storedIds(), ids); assert.equal(stored(State.id), before, "the stored data is untouched");
  assert.equal(shared(), 1, "only the first page holds the lock");
  // the first attempt fails, the retry works: the page starts as usual and is counted
  const real = locks.request; let n = 0;
  locks.request = (...a) => (n++ === 0 ? Promise.reject(Object.assign(new Error("SYNTH refused once"), { name: "AbortError" })) : real(...a));
  const C = await anotherPage(); await C.startStorage();
  locks.request = real;
  assert.equal(n, 2, "asked once more"); assert.equal(C.State.storage.state, "ready"); assert.ok(C.profiles().length >= 1);
  assert.equal(shared(), 2, "the second page holds its lock");
  assert.deepEqual(await eraseAllLocalData(), { ok: false, error: "other-pages", count: 1 }, "and the first page sees it");
});

test("TC-PRV-022 holdAccess() fails because the lock request THROWS: the same, nothing opened, nothing written", async () => {
  const before = stored(State.id);
  const real = locks.request; locks.request = () => { throw new TypeError("SYNTH broken lock manager"); };
  const B = await anotherPage(); await B.startStorage();
  locks.request = real;
  assert.deepEqual(B.State.storage, FAILED); assert.equal(B.eraseAllUnavailable(), "coordination");
  assert.deepEqual(await B.eraseAllLocalData(), { ok: false, error: "coordination" });
  assert.equal(stored(State.id), before);
});

test("TC-PRV-023 a browser without Web Locks: the page starts and works as before (its data opens and is saved), deleting everything is not offered and deletes nothing", async () => {
  const id = State.id;
  installLocks(null);
  try {
    const B = await anotherPage(); await B.startStorage();
    assert.equal(B.State.storage.state, "ready"); assert.equal(B.State.id, id); assert.ok(B.State.data.Expenses.some(e => e.Id === "a1"), "the user's data is shown");
    B.State.data.Expenses.push(exp("b-saved")); assert.equal(await B.save(), true, "and saved");
    assert.ok(stored(id).includes("SYNTH b-saved"));
    assert.equal(B.eraseAllUnavailable(), "unsupported");
    assert.deepEqual(await B.eraseAllLocalData(), { ok: false, error: "unsupported" }); assert.ok(stored(id).includes("SYNTH a1"));
  } finally { locks = installLocks(); }
});

test("TC-PRV-024 a page whose lock is taken away by the browser stops writing at once (it never goes on uncoordinated)", async () => {
  let take = null;
  const manual = { request: (name, opts, cb) => new Promise((resolve, reject) => { take = reject; Promise.resolve().then(() => cb({ name, mode: opts.mode })); }), query: async () => ({ held: [], pending: [] }) };
  installLocks(manual);
  try {
    const B = await anotherPage(); await B.startStorage();
    assert.equal(B.State.storage.state, "ready");
    take(Object.assign(new Error("SYNTH stolen"), { name: "AbortError" })); await tick();
    assert.deepEqual(B.State.storage, FAILED);
    B.State.data.Expenses.push(exp("after-loss")); assert.equal(await B.save(), false);
    assert.ok(!stored(State.id).includes("after-loss"));
  } finally { locks = installLocks(); }
});

test("TC-PRV-025 a refused deletion whose page cannot take its lock again does not go on uncoordinated: nothing deleted, the page stops and asks to be reloaded", async () => {
  const id = State.id, before = stored(id);
  // another page takes the lock between the check and the deletion (the deletion is refused) and from then on the browser refuses every request
  const realQuery = locks.query, realRequest = locks.request;
  locks.query = async () => { const q = await realQuery(); realRequest("mc-access", { mode: "shared" }, () => new Promise(() => {})); await tick(); return q; };
  locks.request = (name, opts, cb) => { const p = realRequest(name, opts, cb); if (opts?.mode === "exclusive") locks.failWith("AbortError"); return p; };
  const r = await eraseAllLocalData();
  locks.query = realQuery; locks.request = realRequest; locks.failWith(null);
  assert.deepEqual(r, { ok: false, error: "other-pages", count: null });
  assert.deepEqual(State.storage, FAILED, "the page could not take its lock again: it stops");
  State.data.Expenses.push(exp("after-refusal")); assert.equal(await save(), false);
  assert.equal(stored(id), before, "nothing deleted, nothing written");
  locks = installLocks(); closeDb(); await core.startStorage();       // a reload
});

test("TC-PRV-026 Build 318 does not offer deleting everything at once even with full coordination: pages of older versions cannot be detected (shown with the real Build 317 files in TC-BRW-254)", async () => {
  const B = await anotherPage(); await B.startStorage();
  assert.equal(B.State.storage.state, "ready"); assert.equal(B.canEraseAll(), true); assert.ok(shared() >= 1, "the page holds its shared lock");
  assert.equal(B.eraseAllUnavailable(), "older-versions");
});

test("TC-PRV-027 a lock manager that grants the lock BEFORE request() returns (Node's own Web Locks do): the page holds the lock and starts normally (found while correcting: such a page used to run without the lock, unnoticed)", async () => {
  const held = [];
  const sync = { request(name, opts, cb) { const lock = { name, mode: opts?.mode || "exclusive" }; held.push(lock);
      return Promise.resolve(cb(lock)).finally(() => held.splice(held.indexOf(lock), 1)); },
    async query() { return { held: held.map(l => ({ ...l })), pending: [] }; } };
  installLocks(sync);
  try {
    const B = await anotherPage(); await B.startStorage();
    assert.equal(B.State.storage.state, "ready"); assert.ok(B.State.data.Expenses.some(e => e.Id === "a1"));
    assert.deepEqual(held, [{ name: "mc-access", mode: "shared" }], "the page holds its shared lock");
    assert.equal(B.eraseAllUnavailable(), "older-versions");
  } finally { locks = installLocks(); }
});
