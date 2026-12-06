// MC-PRIVACY-01 final targeted corrections (Build 318). Node, IndexedDB and Web Locks test doubles, synthetic data only.
//   PRIV-01 deleting recovery copies is reported as done only when it is done; failures and partial results say what is left, and can be retried
//   PRIV-02 deleting everything fails safe: exclusive access via Web Locks, or nothing is deleted
//   PRIV-03 removing the offline copy touches only MoneyCompass's own service worker and caches
//   PRIV-05 crypto prices are off without a recorded choice; a missing price is never counted as 0
// Real browser pages are covered by tests/browser/privacy-corrections.spec.mjs.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, storedIds, recoveryRecords, meta, faults, failCommits } from "../helpers/idb-storage.mjs";
import { poke } from "../helpers/fake-idb.mjs";
import { installLocks, fakeLocks } from "../helpers/fake-locks.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";
import { removeProfile, removalMessage } from "../../docs/app/js/privacy.js";
import { loadPrices, positionValue, investmentsTotal, unpriced } from "../../docs/app/js/investments.js";

let locks = installLocks();
const { State, save, createProfile, eraseAllLocalData, deleteRecoveryCopiesOf, store } = core;
const exp = (id, amount = 12.5) => ({ Id: id, Date: "2026-11-03T00:00:00", Amount: amount, Category: "Food & groceries", Description: "SYNTH " + id, Essential: true });
const onlyRecovery = (stores, mode) => mode === "readwrite" && stores.length === 1 && stores[0] === "recovery";
const realFetch = globalThis.fetch; let fetched = [];
const tick = (n = 5) => new Promise(r => setTimeout(r, n));
/** Two profiles A (open) and B with recovery copies of each; returns their ids. */
async function twoProfilesWithCopies() {
  State.data.Expenses.push(exp("a1")); await save(); const a = State.id;
  State.data.Expenses.push(exp("a2")); await save();
  assert.equal(await createProfile("SYNTH B"), true); const b = State.id;
  State.data.Expenses.push(exp("b1")); await save();
  // a recovery copy of A and an extra one of B, as earlier replacements would have left them
  poke("moneycompass", "recovery", "rA", { rid: "rA", profileId: a, reason: "replaced", status: "routine", at: 1, text: stored(a) });
  poke("moneycompass", "recovery", "rB", { rid: "rB", profileId: b, reason: "replaced", status: "routine", at: 2, text: stored(b) });
  return { a, b };
}
beforeEach(async () => {
  resetStorage(); closeDb(); fetched = [];
  globalThis.fetch = async url => { fetched.push(String(url)); return new Response(JSON.stringify({ bitcoin: { pln: 400000 } }), { status: 200 }); };
  locks = installLocks();                                           // a fresh lock manager per test: pages of earlier tests do not count
  await core.startStorage();
});
afterEach(async () => { await tick(30);                            // let background saves and list refreshes finish before the storage is reset
  globalThis.fetch = realFetch; failCommits(null); faults.afterCommit = null; locks.failWith?.(null); });

// ---------------------------------------------------------------- PRIV-01
test("TC-PRV-008 PRIV-01 deleting a profile with its recovery copies: success is reported only when none of its copies is left; the other profile and its copies stay", async () => {
  const { a, b } = await twoProfilesWithCopies();
  const r = await removeProfile(b, { copies: true });
  assert.deepEqual(r, { profile: "deleted", copies: "deleted", left: 0 });
  assert.equal(removalMessage(r, "SYNTH B").kind, "good");
  assert.deepEqual(recoveryRecords().filter(c => c.profileId === b), []);
  assert.deepEqual(storedIds(), [a]); assert.ok(recoveryRecords().some(c => c.rid === "rA"), "the copy of the other profile stays");
});

test("TC-PRV-009 PRIV-01 when deleting the recovery copies fails, the result and the message say so (never success), what is left is counted, and a retry deletes only this profile's copies", async () => {
  const { a, b } = await twoProfilesWithCopies();
  faults.commit = (stores, mode) => (onlyRecovery(stores, mode) ? "QuotaExceededError" : null);   // the profile deletion works, deleting the copies does not
  const r = await removeProfile(b, { copies: true });
  assert.equal(r.profile, "deleted"); assert.equal(r.copies, "failed"); assert.equal(r.left, 2, "the copy made on deleting plus the older one are still there");
  const m = removalMessage(r, "SYNTH B");
  assert.equal(m.kind, "bad"); assert.match(m.text, /could not be deleted: 2 still in this browser/); assert.doesNotMatch(m.text, /recovery copies deleted\./);
  assert.equal(recoveryRecords().filter(c => c.profileId === b).length, 2, "nothing was claimed that did not happen");
  faults.commit = null;
  assert.deepEqual(await deleteRecoveryCopiesOf(b), { ok: true, left: 0 }, "the retry succeeds once the browser allows it");
  assert.ok(recoveryRecords().some(c => c.rid === "rA") && stored(a).includes("SYNTH a1"), "profile A and its copy are untouched");
});

test("TC-PRV-010 PRIV-01 partial result: the transaction completes but a copy of the profile is still there afterwards; this is reported with the number left, not as success", async () => {
  const { b } = await twoProfilesWithCopies();
  faults.afterCommit = (stores, mode) => { if (onlyRecovery(stores, mode)) { faults.afterCommit = null; poke("moneycompass", "recovery", "late", { rid: "late", profileId: b, reason: "conflict", status: "unresolved", at: 9, text: "{}" }); } };
  const r = await removeProfile(b, { copies: true });
  assert.deepEqual(r, { profile: "deleted", copies: "failed", left: 1 });
  assert.match(removalMessage(r, "SYNTH B").text, /1 still in this browser/);
});

test("TC-PRV-011 PRIV-01 when the copies cannot even be counted the message says so; a failed profile deletion changes nothing and is reported", async () => {
  const { b } = await twoProfilesWithCopies();
  assert.match(removalMessage({ profile: "deleted", copies: "failed", left: null }, "SYNTH B").text, /could not check how many/);
  failCommits("profiles");
  const r = await removeProfile(b, { copies: true });
  assert.equal(r.profile, "failed"); assert.equal(removalMessage(r, "SYNTH B").kind, "bad");
  failCommits(null); assert.ok(storedIds().includes(b), "the profile is still there");
});

// ---------------------------------------------------------------- PRIV-02
test("TC-PRV-012 PRIV-02 without Web Locks deleting everything is not available and deletes nothing; the page keeps working", async () => {
  State.data.Expenses.push(exp("a1")); await save();
  installLocks(null);
  try {
    assert.equal(core.canEraseAll(), false);
    assert.deepEqual(await eraseAllLocalData(), { ok: false, error: "unsupported" });
    assert.ok(stored(State.id).includes("SYNTH a1")); State.data.Expenses.push(exp("a2")); assert.equal(await save(), true);
  } finally { locks = installLocks(); await core.startStorage(); }
});

test("TC-PRV-013 PRIV-02 an error of the lock manager refuses the deletion (fail safe): nothing deleted, a pending change is still saved afterwards", async () => {
  State.data.Expenses.push(exp("a1")); await save();
  State.data.Expenses.push(exp("pending"));                        // not saved yet
  locks.failWith("AbortError");
  assert.deepEqual(await eraseAllLocalData(), { ok: false, error: "coordination" });
  locks.failWith(null);
  assert.ok(stored(State.id).includes("SYNTH a1"), "nothing deleted");
  assert.equal(await save(), true); assert.ok(stored(State.id).includes("SYNTH pending"), "the pending change was not dropped");
});

test("TC-PRV-014 PRIV-02 a page opened DURING the deletion waits before it touches the storage and then starts empty; it cannot bring the deleted records back", async () => {
  State.data.Expenses.push(exp("a1")); await save(); const a = State.id;
  const B = await import("../../docs/app/js/core.js?window=late");
  let bStart = null, bStateDuring = null;
  const r = await eraseAllLocalData({ onLocked: async () => { bStart = B.startStorage(); await tick(30); bStateDuring = B.State.storage.state; } });
  assert.equal(r.ok, true);
  assert.equal(bStateDuring, "starting", "the new page waited for the deletion");
  await bStart;
  assert.equal(B.State.storage.state, "ready");
  assert.ok(!storedIds().includes(a), "the deleted profile did not come back");
  assert.equal(storedIds().length, 1, "only the new page's empty start profile"); assert.ok(!stored(storedIds()[0]).includes("SYNTH"));
  B.State.data.Expenses.push(exp("b-new")); assert.equal(await B.save(), true, "the new page works normally");
  assert.equal(State.storage.state, "erased"); State.data.Expenses.push(exp("old-page")); assert.equal(await save(), false, "the deleting page writes nothing");
});

test("TC-PRV-015 PRIV-02 a page that takes the lock between the check and the deletion makes it refuse and a save started meanwhile is kept; when the deletion runs, a save started just before it writes nothing afterwards", async () => {
  State.data.Expenses.push(exp("a1")); await save();
  State.data.Expenses.push(exp("during-refused")); const p1 = save();
  // another page grabs the shared lock just before the exclusive request: ifAvailable must refuse
  const realQuery = locks.query; let grabbed = null;
  locks.query = async () => { const q = await realQuery(); grabbed = locks.request("mc-access", { mode: "shared" }, () => new Promise(() => {})); await tick(); return q; };
  assert.deepEqual(await eraseAllLocalData(), { ok: false, error: "other-pages", count: null });
  locks.query = realQuery; void grabbed;
  await p1; await tick(20);
  assert.ok(stored(State.id).includes("SYNTH a1") && stored(State.id).includes("SYNTH during-refused"), "nothing deleted, the change made meanwhile is saved");
  // a fresh lock manager for the rest (the grabbed lock is never released)
  locks = installLocks(); await core.startStorage();
  State.data.Expenses.push(exp("in-flight")); const pending = save();
  const r = await eraseAllLocalData();
  assert.equal(r.ok, true); assert.equal(typeof (await pending), "boolean", "the save settles (it is not left hanging)");
  assert.deepEqual(storedIds(), [], "whether it ran before the deletion or was stopped by it, nothing is left");
  await tick(20); assert.deepEqual(storedIds(), []);
});

test("TC-PRV-016 PRIV-02 after a failed deletion the locks are released and a later deletion succeeds; restarting after it starts empty without importing old copies", async () => {
  State.data.Expenses.push(exp("a1")); await save();
  store.set("mc-p:legacy-id", JSON.stringify({ Incomes: [], Expenses: [exp("LEGACY")], Settings: { ProfileName: "SYNTH legacy" } }));
  failCommits("all");
  assert.deepEqual(await eraseAllLocalData(), { ok: false, error: "storage" });
  failCommits(null);
  assert.deepEqual(locks.held().filter(l => l.name === "mc-access"), [{ name: "mc-access", mode: "shared" }], "only this page's shared lock again");
  assert.equal((await eraseAllLocalData()).ok, true);
  assert.deepEqual(locks.held().filter(l => l.name === "mc-access"), [], "no lock is left behind");
  closeDb(); await core.startStorage();                             // the application starts again
  assert.equal(State.storage.state, "ready"); assert.equal(storedIds().length, 1);
  assert.ok(!stored(State.id).includes("SYNTH"), "empty: nothing deleted came back, no legacy copy was imported");
  assert.ok(meta("schema"), "the migration mark is still there");
});

// ---------------------------------------------------------------- PRIV-03
function fakeOrigin(origin) {
  const caches = new Set(["moneycompass-v425", "moneycompass-v424", "lumora-v3", "moneycompass-notes", "siewenwebsite-pages"]);
  const regs = [
    { scope: origin + "/MoneyCompass/app/", script: origin + "/MoneyCompass/app/sw.js" },          // MoneyCompass
    { scope: origin + "/MoneyCompass/", script: origin + "/MoneyCompass/sw.js" },                  // a parent scope on the same site: not MoneyCompass's
    { scope: origin + "/Lumora/", script: origin + "/Lumora/sw.js" },                              // another Siewen application
    { scope: origin + "/MoneyCompass/app/", script: origin + "/MoneyCompass/app/other-sw.js" },     // same folder, another script
  ].map(r => ({ ...r, gone: false }));
  globalThis.caches = { keys: async () => [...caches], delete: async k => caches.delete(k) };
  const nav = globalThis.navigator;
  Object.defineProperty(globalThis, "navigator", { value: { ...nav, serviceWorker: { getRegistrations: async () => regs.filter(r => !r.gone).map(r => ({ scope: r.scope, active: { scriptURL: r.script }, unregister: async () => (r.gone = true) })) } }, configurable: true, writable: true });
  return { caches, regs };
}
test("TC-PRV-017 PRIV-03 removing the offline copy deletes only MoneyCompass's versioned caches and its own service worker (GitHub Pages path), never other registrations or caches of the site", async () => {
  const o = fakeOrigin("https://siewen.github.io");
  const r = await core.removeAppFiles("https://siewen.github.io/MoneyCompass/app/#overview");
  assert.deepEqual(r.caches.sort(), ["moneycompass-v424", "moneycompass-v425"]);
  assert.deepEqual([...o.caches].sort(), ["lumora-v3", "moneycompass-notes", "siewenwebsite-pages"], "other caches survive, also one that only starts with the name");
  assert.deepEqual(r.registrations, ["https://siewen.github.io/MoneyCompass/app/"]);
  assert.deepEqual(o.regs.filter(x => !x.gone).map(x => x.script), ["https://siewen.github.io/MoneyCompass/sw.js", "https://siewen.github.io/Lumora/sw.js", "https://siewen.github.io/MoneyCompass/app/other-sw.js"]);
});

test("TC-PRV-018 PRIV-03 the same on a local development server (/app/ at the root) and through deleting everything with the offline copy", async () => {
  const o = fakeOrigin("http://127.0.0.1:8767");
  o.regs.push({ scope: "http://127.0.0.1:8767/app/", script: "http://127.0.0.1:8767/app/sw.js", gone: false });
  const r = await core.removeAppFiles("http://127.0.0.1:8767/app/");
  assert.deepEqual(r.registrations, ["http://127.0.0.1:8767/app/"]);
  assert.equal(o.regs.filter(x => !x.gone).length, 4, "the four registrations of other folders or scripts stay");
  globalThis.location = { href: "https://siewen.github.io/MoneyCompass/app/" };
  const o2 = fakeOrigin("https://siewen.github.io");
  const e = await eraseAllLocalData({ appFiles: true });
  assert.equal(e.ok, true); assert.deepEqual(e.appFiles.registrations, ["https://siewen.github.io/MoneyCompass/app/"]);
  assert.ok(o2.caches.has("lumora-v3") && o2.caches.has("moneycompass-notes") && !o2.caches.has("moneycompass-v425"));
  delete globalThis.location;
});

// ---------------------------------------------------------------- PRIV-05
test("TC-PRV-019 PRIV-05 crypto prices: no request without a recorded choice, one after switching on, none again after switching off; the choice is stored with the profile", async () => {
  assert.equal(State.data.Settings.OnlinePrices, false, "a new profile starts with prices off");
  assert.equal(await loadPrices(["BTC"], true), false); assert.deepEqual(fetched, []);
  delete State.data.Settings.OnlinePrices;                          // settings without the choice at all (for example written by an older build): still no request
  assert.equal(await loadPrices(["BTC"], true), false); assert.deepEqual(fetched, []);
  State.data.Settings.OnlinePrices = true; await save();
  assert.equal(await loadPrices(["BTC"], true), true); assert.equal(fetched.length, 1);
  State.data.Settings.OnlinePrices = false; await save();
  assert.equal(await loadPrices(["BTC"], true), false); assert.equal(fetched.length, 1, "withdrawal stops further requests");
  assert.equal(JSON.parse(stored(State.id)).Settings.OnlinePrices, false, "the choice persists");
  closeDb(); await core.startStorage(); assert.equal(State.data.Settings.OnlinePrices, false, "after a restart");
});

test("TC-PRV-020 PRIV-05 without any price a coin counts with what was paid, never 0; an entered total value is used as before; prices downloaded while switched on are kept after switching off", async () => {
  const eth = { Broker: "nexo", Assets: [{ Coin: "ETH", Amount: 1, Cost: 500 }], Currency: "PLN" };          // the price stub never knows ETH
  assert.equal(positionValue(eth), 500, "what was paid, not 0"); assert.equal(unpriced(eth), true);
  assert.equal(positionValue({ ...eth, Value: 1800 }), 1800, "the total value the user entered");
  State.data.Investments = [eth]; assert.equal(investmentsTotal(State.data), 500);
  State.data.Settings.OnlinePrices = true; await loadPrices(["BTC"], true);                                // BTC price downloaded while on
  State.data.Settings.OnlinePrices = false; const before = fetched.length;
  const mixed = { Broker: "nexo", Assets: [{ Coin: "BTC", Amount: 0.01, Cost: 1000 }, { Coin: "ETH", Amount: 1, Cost: 500 }], Currency: "PLN" };
  assert.equal(positionValue(mixed), 0.01 * 400000 + 500, "the last downloaded price, and what was paid for the coin without a price");
  assert.equal(unpriced(mixed), false); await loadPrices(["BTC", "ETH"], true); assert.equal(fetched.length, before, "no request while off");
});
