// MC-DATA-01 migration tests (Node, no browser): the one-time move of the financial records from localStorage (the layout of every earlier version:
// "mc-index", "mc-p:<id>", "mc-recovery:<id>:<at>:<kind>") into the IndexedDB store. Production modules are imported unmodified; localStorage and
// IndexedDB are in-memory test doubles with failure injection (tests/helpers/node-env.mjs, fake-idb.mjs). Synthetic data only.
// The properties: nothing is lost or changed (texts are copied byte for byte), the legacy records are never changed or deleted, the switch to IndexedDB
// happens only after an independent verification, every interruption is restartable, repeated runs are idempotent, failures are reported, never hidden.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage, setRaw, raw, rawKeys, guardReads } from "../helpers/node-env.mjs";
import { stored, storedRecord, storedIds, recoveryRecords, meta, failCommits, faults } from "../helpers/idb-storage.mjs";
import { fakeIndexedDB, peek, poke, closeAll } from "../helpers/fake-idb.mjs";
import * as core from "../../docs/app/js/core.js";
import { closeDb, openDb, setOpenTimeout } from "../../docs/app/js/db.js";

const exp = (id, amount = 5) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: "SYNTH-" + id, Essential: true });
const profile = (name, ...expenses) => { const d = core.newData(); d.Settings.ProfileName = name; d.Expenses.push(...expenses); return d; };
/** The legacy layout of the earlier versions. */
function legacy(profiles, current = Object.keys(profiles)[0], extra = {}) {
  for (const [id, d] of Object.entries(profiles)) setRaw("mc-p:" + id, typeof d === "string" ? d : JSON.stringify(d));
  if (extra.index !== undefined) setRaw("mc-index", extra.index);
  else setRaw("mc-index", JSON.stringify({ current, ids: extra.ids || Object.keys(profiles) }));
}
const legacySnapshot = () => Object.fromEntries(rawKeys().filter(k => k.startsWith("mc-p:") || k === "mc-index" || k.startsWith("mc-recovery:")).map(k => [k, raw(k)]));
const schema = () => meta("schema");
const noticeCodes = () => core.State.notices.map(n => n.code);
/** Fail the verification transaction of the migration (profiles + meta, without recovery) once. */
const failVerifyOnce = (error = "AbortError") => { let done = false; faults.commit = stores => (!done && stores.length === 2 && stores.includes("profiles") && stores.includes("meta") ? (done = true, error) : null); };

beforeEach(() => { resetStorage(); closeDb(); });

test("TC-MIG-001 no legacy data: a first, empty profile is created; the migration is recorded as complete with 0 records; no legacy key is created", async () => {
  await core.startStorage();
  assert.equal(core.storageReady(), true);
  assert.equal(storedIds().length, 1);
  assert.equal(schema()?.migration?.state, "complete");
  assert.equal(schema().migration.verified, 0);
  assert.deepEqual(rawKeys().filter(k => k.startsWith("mc-p:") || k === "mc-index"), [], "nothing financial is written to localStorage any more");
});

test("TC-MIG-002 a single legacy profile is copied byte for byte, opened, and the legacy record stays unchanged", async () => {
  legacy({ p1: profile("SYNTH-ONE", exp("e1", 12.34)) });
  const before = legacySnapshot();
  await core.startStorage();
  assert.equal(core.State.id, "p1");
  assert.equal(stored("p1"), before["mc-p:p1"], "the stored text must be exactly the legacy text");
  assert.equal(storedRecord("p1").rev, 1);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Amount), [12.34]);
  assert.deepEqual(legacySnapshot(), before, "the legacy records must not change");
  assert.ok(noticeCodes().includes("migrated"));
  assert.equal(meta("active")?.id, "p1");
});

test("TC-MIG-003 several legacy profiles: all are migrated with their ids; the current profile stays current; counts match", async () => {
  legacy({ a: profile("A", exp("a1")), b: profile("B", exp("b1"), exp("b2")), c: profile("C") }, "b");
  const before = legacySnapshot();
  await core.startStorage();
  assert.deepEqual(storedIds().sort(), ["a", "b", "c"]);
  for (const id of ["a", "b", "c"]) assert.equal(stored(id), before["mc-p:" + id]);
  assert.equal(core.State.id, "b");
  assert.equal(schema().migration.count, 3); assert.equal(schema().migration.verified, 3);
  assert.equal(core.profiles().length, 3);
});

test("TC-MIG-004 a large legacy profile (about 1 MB) is copied exactly", async () => {
  const big = profile("SYNTH-BIG", ...Array.from({ length: 6000 }, (_, i) => exp("x" + i, i / 100)));
  legacy({ big });
  const text = raw("mc-p:big");
  assert.ok(text.length > 700000, "the fixture is large: " + text.length);
  await core.startStorage();
  assert.equal(stored("big"), text);
  assert.equal(core.State.data.Expenses.length, 6000);
});

test("TC-MIG-005 optional and unknown fields are preserved exactly by the migration (no destructive normalisation)", async () => {
  const d = JSON.parse(JSON.stringify(profile("SYNTH-FIELDS", exp("e1"))));
  d.FutureCollection = [{ Id: "f1", Something: true }]; d.Expenses[0].FutureField = "kept"; d.Settings.FutureSetting = 7;
  delete d.Investments;                                        // an optional collection an older version did not have
  legacy({ p: d });
  const text = raw("mc-p:p");
  await core.startStorage();
  assert.equal(stored("p"), text, "the stored text keeps unknown and missing fields exactly as they were");
  assert.equal(core.State.data.Expenses[0].FutureField, "kept");
});

test("TC-MIG-006 a malformed legacy profile (valid JSON, not a profile) is copied unchanged and opens in recovery, never as an empty profile", async () => {
  legacy({ bad: JSON.stringify({ Settings: "not an object", Expenses: 5 }) });
  const text = raw("mc-p:bad");
  await core.startStorage();
  assert.equal(stored("bad"), text);
  assert.equal(core.State.recovery?.kind, "invalid");
  assert.equal(core.saveStatus(), "recovery");
  assert.equal(await core.save(), false, "nothing may be written over it");
  assert.equal(stored("bad"), text);
  assert.ok(noticeCodes().includes("unreadable-profiles"));
});

test("TC-MIG-007 corrupted JSON is copied unchanged and opens in recovery; the legacy text is untouched", async () => {
  legacy({ c: '{"Settings":{"ProfileName":"SYNTH"},"Expenses":[{"Id":"e1"' });
  const before = legacySnapshot();
  await core.startStorage();
  assert.equal(stored("c"), before["mc-p:c"]);
  assert.equal(core.State.recovery?.kind, "unreadable");
  assert.deepEqual(legacySnapshot(), before);
});

test("TC-MIG-008 a damaged legacy index: every stored profile is migrated, the damaged index text is kept as an unresolved recovery record", async () => {
  legacy({ a: profile("A"), b: profile("B") }, "", { index: "{garbage" });
  await core.startStorage();
  assert.deepEqual(storedIds().sort(), ["a", "b"]);
  const copy = recoveryRecords().find(r => r.reason === "damaged-index");
  assert.ok(copy, "the damaged index is kept"); assert.equal(copy.text, "{garbage"); assert.equal(copy.status, "unresolved");
  assert.ok(noticeCodes().includes("index-rebuilt"));
  assert.equal(raw("mc-index"), "{garbage");
});

test("TC-MIG-009 orphans and stale index entries: unlisted records are migrated; ids without records create no empty profile", async () => {
  legacy({ listed: profile("L"), orphan: profile("O") }, "listed", { ids: ["listed", "ghost"] });
  await core.startStorage();
  assert.deepEqual(storedIds().sort(), ["listed", "orphan"]);
  assert.ok(!storedIds().includes("ghost"));
  assert.ok(noticeCodes().includes("index-stale"));
  assert.ok(noticeCodes().includes("index-rebuilt"));
});

test("TC-MIG-010 legacy recovery copies are migrated as recovery records (exact text) and the legacy copies stay", async () => {
  legacy({ p: profile("P", exp("now")) });
  const old = JSON.stringify(profile("P", exp("before")));
  setRaw("mc-recovery:p:1700000000000:replaced", old);
  setRaw("mc-recovery:p:1700000000001:unreadable", "{broken");
  await core.startStorage();
  const recs = recoveryRecords().filter(r => r.legacyKey);
  assert.equal(recs.length, 2);
  const rep = recs.find(r => r.reason === "replaced"), unr = recs.find(r => r.reason === "unreadable");
  assert.equal(rep.text, old); assert.equal(rep.status, "routine"); assert.equal(rep.valid, true);
  assert.equal(unr.text, "{broken"); assert.equal(unr.status, "unresolved"); assert.equal(unr.valid, false);
  assert.equal(raw("mc-recovery:p:1700000000000:replaced"), old);
});

test("TC-MIG-011 interrupted after the copy, before the verification: storage is NOT switched; the restart completes it exactly", async () => {
  legacy({ a: profile("A", exp("a1")), b: profile("B") });
  const before = legacySnapshot();
  failVerifyOnce();
  await core.startStorage();
  assert.equal(core.storageReady(), false, "an unverified copy must not become the authoritative store");
  assert.equal(core.State.storage.reason, "migration");
  assert.equal(schema()?.migration?.state, "written", "the state records how far it got");
  assert.equal(core.State.id, ""); assert.equal(await core.save(), false);
  faults.commit = null;
  await core.startStorage();
  assert.equal(core.storageReady(), true);
  assert.equal(schema().migration.state, "complete");
  for (const id of ["a", "b"]) assert.equal(stored(id), before["mc-p:" + id]);
  assert.deepEqual(legacySnapshot(), before);
});

test("TC-MIG-012 an abort while writing (one record refused) writes nothing at all: the copy is atomic", async () => {
  legacy({ a: profile("A"), b: profile("B"), c: profile("C") });
  faults.write = (store, value) => (store === "profiles" && value?.id === "b" ? "UnknownError" : null);
  await core.startStorage();
  assert.equal(core.storageReady(), false);
  assert.deepEqual(storedIds(), [], "no partial copy may remain");
  assert.equal(schema(), undefined);
  faults.write = null;
  await core.startStorage();
  assert.deepEqual(storedIds().sort(), ["a", "b", "c"]);
});

test("TC-MIG-013 quota exceeded while migrating: reported as a migration failure, nothing written, legacy unchanged, later retry works", async () => {
  legacy({ a: profile("A", exp("a1")) });
  const before = legacySnapshot();
  failCommits("profiles");
  await core.startStorage();
  assert.equal(core.State.storage.state, "failed"); assert.equal(core.State.storage.reason, "migration");
  assert.match(core.State.storage.detail, /quota/);
  assert.equal(core.saveStatus(), "unavailable");
  assert.deepEqual(storedIds(), []);
  assert.deepEqual(legacySnapshot(), before);
  failCommits(null);
  await core.startStorage();
  assert.equal(core.storageReady(), true); assert.equal(stored("a"), before["mc-p:a"]);
});

test("TC-MIG-014 the independent verification detects a copy that differs from the legacy record and refuses to switch", async () => {
  legacy({ a: profile("A", exp("a1")) });
  const before = legacySnapshot();
  let tampered = false;
  faults.afterCommit = stores => {                        // after the copy committed, change the copy behind the migration's back
    if (!tampered && stores.includes("recovery") && stores.includes("profiles")) { tampered = true; const r = peek("moneycompass", "profiles", "a"); poke("moneycompass", "profiles", "a", { ...r, text: r.text.replace("A", "Z") }); }
  };
  await core.startStorage();
  assert.equal(core.storageReady(), false);
  assert.match(core.State.storage.detail, /verification-failed/);
  assert.notEqual(schema()?.migration?.state, "complete");
  faults.afterCommit = null;
  await core.startStorage();                              // the restart copies again from the unchanged legacy records
  assert.equal(core.storageReady(), true); assert.equal(stored("a"), before["mc-p:a"]);
});

test("TC-MIG-015 the page is closed between the copy and the verification: the next page load completes the migration", async () => {
  legacy({ a: profile("A") });
  let once = false;
  faults.afterCommit = stores => { if (!once && stores.includes("recovery") && stores.includes("profiles")) { once = true; closeAll(); } };
  await core.startStorage();
  assert.equal(core.storageReady(), false);
  faults.afterCommit = null;
  await core.startStorage();
  assert.equal(core.storageReady(), true); assert.equal(schema().migration.state, "complete"); assert.equal(storedIds().length, 1);
});

test("TC-MIG-016 after completion a restart does not migrate again: nothing is rewritten and the legacy records stay", async () => {
  legacy({ a: profile("A", exp("a1")) });
  await core.startStorage();
  core.State.data.Expenses.push(exp("a2")); assert.equal(await core.save(), true);
  const rec = storedRecord("a"), sch = schema(), before = legacySnapshot();
  await core.startStorage();
  assert.deepEqual(storedRecord("a"), rec, "a completed migration must never overwrite newer data with the legacy copy");
  assert.deepEqual(schema(), sch);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["a1", "a2"]);
  assert.deepEqual(legacySnapshot(), before);
});

test("TC-MIG-017 repeated interrupted runs are idempotent: no duplicate records or duplicate recovery copies", async () => {
  legacy({ a: profile("A"), b: profile("B") });
  setRaw("mc-recovery:a:1700000000000:replaced", JSON.stringify(profile("A0")));
  for (let i = 0; i < 3; i++) { failVerifyOnce(); await core.startStorage(); assert.equal(core.storageReady(), false); }
  faults.commit = null;
  await core.startStorage(); await core.startStorage();
  assert.deepEqual(storedIds().sort(), ["a", "b"]);
  assert.equal(recoveryRecords().filter(r => r.legacyKey).length, 1);
});

test("TC-MIG-018 records left by an interrupted attempt (stale or partial) are replaced by an exact copy", async () => {
  legacy({ a: profile("A", exp("a1")) });
  // an earlier attempt that wrote something else and stopped before verifying
  const db = await new Promise(res => { const r = fakeIndexedDB.open("moneycompass", 2); r.onupgradeneeded = () => { for (const s of ["handles", "profiles", "meta", "recovery"]) r.result.createObjectStore(s); }; r.onsuccess = () => res(r.result); });
  db.close();
  poke("moneycompass", "profiles", "a", { id: "a", rev: 1, text: "{partial", savedAt: "" });
  poke("moneycompass", "profiles", "zombie", { id: "zombie", rev: 1, text: "{}", savedAt: "" });
  poke("moneycompass", "meta", "schema", { version: 2, migration: { state: "written", token: "old", count: 2 } });
  await core.startStorage();
  assert.equal(core.storageReady(), true);
  assert.deepEqual(storedIds(), ["a"]);
  assert.equal(stored("a"), raw("mc-p:a"));
});

test("TC-MIG-019 two windows starting at the same moment migrate once: same records, one completed migration", async () => {
  legacy({ a: profile("A", exp("a1")), b: profile("B") }, "a");
  const second = await import("../../docs/app/js/core.js?window=2");
  await Promise.all([core.startStorage(), second.startStorage()]);
  // the shared test connection is reopened by whichever window needs it; both must end ready on the same data
  if (!core.storageReady()) await core.startStorage();
  if (!second.storageReady()) await second.startStorage();
  assert.equal(core.storageReady() && second.storageReady(), true);
  assert.deepEqual(storedIds().sort(), ["a", "b"]);
  assert.equal(stored("a"), raw("mc-p:a"));
  assert.equal(schema().migration.state, "complete");
  assert.equal(core.State.id, "a"); assert.equal(second.State.id, "a");
});

test("TC-MIG-020 an older version's open connection blocks the upgrade: reported as 'blocked', nothing written; it continues once released", async () => {
  legacy({ a: profile("A") });
  const old = await new Promise(res => { const r = fakeIndexedDB.open("moneycompass", 1); r.onupgradeneeded = () => r.result.createObjectStore("handles"); r.onsuccess = () => res(r.result); });
  poke("moneycompass", "handles", "a", { name: "SYNTH-backup.mcbak" });   // the earlier version's backup link
  faults.upgradeBlocked = true;
  await core.startStorage();
  assert.equal(core.State.storage.state, "blocked");
  assert.equal(core.saveStatus(), "unavailable");
  assert.equal(await core.save(), false);
  faults.upgradeBlocked = false; old.close();
  await new Promise(r => setTimeout(r, 30));
  await core.startStorage();
  assert.equal(core.storageReady(), true);
  assert.equal(stored("a"), raw("mc-p:a"));
  assert.deepEqual(peek("moneycompass", "handles", "a"), { name: "SYNTH-backup.mcbak" }, "the backup links of version 1 survive the upgrade");
});

test("TC-MIG-021 a database already upgraded by a newer version: this version refuses to write ('newer'), nothing changes", async () => {
  legacy({ a: profile("A") });
  const db = await new Promise(res => { const r = fakeIndexedDB.open("moneycompass", 3); r.onupgradeneeded = () => r.result.createObjectStore("profiles"); r.onsuccess = () => res(r.result); });
  db.close();
  await core.startStorage();
  assert.equal(core.State.storage.reason, "newer");
  assert.equal(await core.save(), false);
  assert.deepEqual(storedIds(), []);
});

test("TC-MIG-022 an older version writing the legacy record after the migration: kept as an unresolved copy and reported, never applied", async () => {
  legacy({ a: profile("A", exp("a1")) });
  await core.startStorage();
  const changed = JSON.stringify(profile("A", exp("a1"), exp("OLD-VERSION")));
  setRaw("mc-p:a", changed);                                   // an old cached copy of the app, still writing localStorage
  await core.startStorage();
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["a1"], "the authoritative data is not replaced silently");
  const copies = recoveryRecords().filter(r => r.reason === "legacy-changed");
  assert.equal(copies.length, 1); assert.equal(copies[0].text, changed); assert.equal(copies[0].status, "unresolved");
  assert.ok(noticeCodes().includes("legacy-changed"));
  await core.startStorage();
  assert.equal(recoveryRecords().filter(r => r.reason === "legacy-changed").length, 1, "the same change is kept once");
});

test("TC-MIG-023 localStorage refuses to be read: the migration decides nothing and does not switch storage", async () => {
  legacy({ a: profile("A") });
  guardReads(k => k.startsWith("mc-p:"));
  await core.startStorage();
  assert.equal(core.storageReady(), false);
  assert.match(core.State.storage.detail, /legacy-unreadable/);
  assert.deepEqual(storedIds(), []);
  assert.notEqual(schema()?.migration?.state, "complete");
  guardReads(null);
  await core.startStorage();
  assert.equal(core.storageReady(), true);
});

test("TC-MIG-024 IndexedDB unavailable (private mode / disabled): reported; no empty profile is shown as the user's data", async () => {
  legacy({ a: profile("A", exp("a1")) });
  faults.open = "InvalidStateError";
  await core.startStorage();
  assert.equal(core.State.storage.reason, "unavailable");
  assert.equal(core.State.id, "", "no profile is opened");
  assert.equal(core.saveStatus(), "unavailable");
  assert.equal(raw("mc-p:a") !== null, true);
});

test("TC-MIG-025 rollback compatibility: after migrating and saving, the legacy records still hold the pre-migration data an older version can read", async () => {
  legacy({ a: profile("A", exp("a1")) });
  const before = legacySnapshot();
  await core.startStorage();
  core.State.data.Expenses.push(exp("NEW")); await core.save();
  assert.deepEqual(legacySnapshot(), before, "an older version (rollback) finds its own records unchanged");
  assert.ok(JSON.parse(before["mc-p:a"]).Expenses.every(e => e.Id !== "NEW"));
  assert.ok(JSON.parse(stored("a")).Expenses.some(e => e.Id === "NEW"), "the newer change exists only in the new store (documented in the rollback procedure)");
});

test("TC-MIG-026 Rev2 the browser never answers the database open: after the timeout nothing is shown as the user's data and nothing is written; a late open is handled safely", { timeout: 15000 }, async () => {
  await core.startStorage(); core.State.data.Expenses.push(exp("kept", 7)); assert.equal(await core.save(), true);
  const id = core.State.id, before = storedRecord(id), ids = storedIds();
  closeDb(); setOpenTimeout(60); faults.openHang = true;                  // a new page load; the browser gives no answer to indexedDB.open
  try {
    const started = await Promise.race([core.startStorage().then(() => "returned"), new Promise(r => setTimeout(() => r("still waiting after 3000 ms"), 3000))]);
    assert.equal(started, "returned", "start-up must not wait forever for a database that never answers");
    assert.deepEqual(core.State.storage, { state: "failed", reason: "timeout", detail: "" }, "the page explains instead of waiting forever");
    assert.equal(core.State.id, "", "no profile is presented as the user's data");
    core.State.data.Expenses.push(exp("must-not-be-written"));
    assert.equal(await core.save(), false, "saving is refused while the database is not open");
    assert.equal(await core.createProfile("SYNTH-NEW"), false, "no profile is created");
    assert.equal((await openDb()).reason, "timeout", "every later call gets the same answer: nothing reaches the store");
    faults.openHang = false;                                             // the browser answers late
    let o; for (let i = 0; i < 100 && !(o = await openDb()).ok; i++) await new Promise(r => setTimeout(r, 10));
    assert.equal(o.ok, true, "the late open completes and is kept (the page announces mc-db-ready and starts again)");
    assert.equal(core.State.storage.state, "failed", "a late open alone writes nothing and opens nothing");
    assert.deepEqual(storedRecord(id), before); assert.deepEqual(storedIds(), ids);
    await core.startStorage();                                           // what the page does on mc-db-ready
    assert.equal(core.State.storage.state, "ready");
    assert.equal(core.State.id, id, "the stored profile opens, not a new empty one");
    assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["kept"]);
    assert.deepEqual(storedIds(), ids, "nothing was created");
  } finally { faults.openHang = false; setOpenTimeout(15000); }
});
