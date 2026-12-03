// MC-DATA-HF-01 regression tests (Node, no browser): unreadable-profile protection (DATA-001), profile-index recovery (DATA-002),
// safe restoration (DATA-016) and reading of backup files. Production modules are imported unmodified. Synthetic data only.
// MC-DATA-01: the financial data now lives in IndexedDB (tests/helpers/fake-idb.mjs, read through tests/helpers/idb-storage.mjs); the
// localStorage test double (tests/helpers/node-env.mjs) still holds the LEGACY records, which the DATA-002 tests use as migration input.
// Every adapted test keeps its id and the property it protects; the mechanism changes are marked "MC-DATA-01 adaptation".
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage, failEnumeration, raw, setRaw, rawKeys } from "../helpers/node-env.mjs";
import { stored, storedRecord, storedIds, setStored, removeStored, recoveryRecords, meta, failCommits, failOpen, faults } from "../helpers/idb-storage.mjs";
import { poke } from "../helpers/fake-idb.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";

const exp = (id, d = id) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-" + d, Essential: true });
const fx = async n => readFile(new URL("../fixtures/" + n, import.meta.url), "utf8");
const events = [];
globalThis.dispatchEvent = e => { events.push(e.type); return true; };
/** Start from empty browser storage. Anything still being saved is finished first (T() can apply the language, which saves). */
const reset = async () => { await core.flush(); resetStorage(); events.length = 0; };
beforeEach(async () => { await reset(); await core.startStorage(); });
afterEach(() => core.flush());

/** Make the current profile a named one with one expense and save it; returns its id. */
const seed = async (name, ...ids) => { core.State.data.Settings.ProfileName = name; core.State.data.Expenses = ids.map(i => exp(i)); assert.equal(await core.save(), true); return core.State.id; };
const key = id => "mc-p:" + id;                                   // the LEGACY localStorage key of a profile
const copyRec = rid => recoveryRecords().find(c => c.rid === rid);
const copyText = rid => copyRec(rid)?.text ?? null;
const snapshotAll = () => Object.fromEntries(storedIds().map(id => [id, stored(id)]));
/** Damage the stored record of the current profile and start again, the way a page load does. Returns the damaged text. */
const damageAndReload = async (how = s => s.slice(0, s.length - 30)) => { const id = core.State.id, bad = how(stored(id)); setStored(id, bad); await core.startStorage(); return bad; };
/** Make the single-store read of a profile record fail (the browser refuses to answer), leaving every other transaction alone. */
const failRecordReads = on => { faults.commit = on ? (stores, mode) => (mode === "readonly" && stores.length === 1 && stores[0] === "profiles" ? "UnknownError" : null) : null; };
/** After the next committed write of profile `id` whose text matches `when`, the stored text is not what was written (truncated). */
const truncateAfterCommit = (id, when) => {
  faults.afterCommit = (stores, mode) => {
    if (mode !== "readwrite" || !stores.includes("profiles")) return;
    const r = storedRecord(id); if (r && when(r.text)) { poke("moneycompass", "profiles", id, { ...r, text: r.text.slice(0, r.text.length - 5) }); faults.afterCommit = null; }
  };
};

// ---------------------------------------------------------------- DATA-001: an unreadable profile is never replaced

test("TC-REC-001 DATA-001 truncated JSON stays byte-identical through start-up, language, settings, explicit saves and a repeated load", async () => {
  const id = await seed("TRUNC", "a1", "a2"), bad = await damageAndReload();
  assert.equal(core.State.recovery?.kind, "unreadable");
  assert.equal(core.State.recovery.raw, bad);
  core.lang(); await core.flush();                               // start-up applies the language, which used to save
  core.State.data.Settings.Currency = "EUR"; await core.save();  // a settings change
  core.State.data.Settings.Design = "dark"; assert.equal(await core.save(), false);
  assert.equal(await core.saveQuiet(), false);
  await core.startStorage();                                     // the page is reloaded
  assert.equal(stored(id), bad, "the stored bytes were changed");
  assert.equal(core.State.recovery?.kind, "unreadable", "the recovery state must persist until the user acts");
});

test("TC-REC-002 DATA-001 invalid JSON, an empty value and valid JSON that is not a profile are each preserved and distinguished", async () => {
  for (const [bad, kind] of [["{not json", "unreadable"], ["", "unreadable"], ["[]", "invalid"], ["null", "invalid"], ["\"text\"", "invalid"], ["{\"Settings\":{}}", "invalid"], ["{\"a\":1}", "invalid"]]) {
    await reset(); await core.startStorage(); const id = await seed("X", "x1"); setStored(id, bad); await core.startStorage();
    core.lang(); await core.save();
    assert.equal(core.State.recovery?.kind, kind, JSON.stringify(bad));
    assert.equal(stored(id), bad, "changed: " + JSON.stringify(bad));
  }
});

test("TC-REC-003 DATA-001 a missing record is not an unreadable one: nothing to protect, the first save creates it", async () => {
  // MC-DATA-01 adaptation: "record missing behind a valid mc-index" -> the record is gone from the profiles store (there is no separate index any
  // more: a profile without a record no longer exists). Start-up must not treat it as unreadable, must not recreate it, and saving works.
  const id = await seed("MISSING", "m1");
  removeStored(id); await core.startStorage();
  assert.equal(core.State.recovery, null);
  assert.equal(stored(id), null, "loading must not write the missing record back");
  core.State.data.Expenses.push(exp("m2")); assert.equal(await core.save(), true);
  assert.deepEqual(JSON.parse(stored(core.State.id)).Expenses.map(e => e.Id), ["m2"]);
});

test("TC-REC-004 DATA-001 a storage read error is not taken for an empty storage: nothing is written, saving stays paused", async () => {
  // MC-DATA-01 adaptation: localStorage getItem throwing for the record -> the IndexedDB read of the record does not complete.
  const id = await seed("READERR", "r1"), before = stored(id), activeBefore = meta("active");
  failRecordReads(true);
  await core.startStorage();
  assert.equal(core.State.recovery?.kind, "storage");
  core.lang(); core.State.data.Settings.Currency = "EUR";
  assert.equal(await core.save(), false);
  failRecordReads(false);
  assert.equal(stored(id), before); assert.deepEqual(meta("active"), activeBefore);
  assert.deepEqual(recoveryRecords(), [], "a read error must not be answered with copies or new profiles");
  assert.deepEqual(storedIds(), [id], "no new profile may be created");
  await core.startStorage();                                     // the browser answers again: everything is back
  assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["r1"]);
});

test("TC-REC-005 DATA-001 when the browser can neither read nor write there is no storage at all: work in memory as before, no recovery dialog", async () => {
  // MC-DATA-01 adaptation: localStorage reads and writes all throwing -> IndexedDB cannot be opened. The storage state says so
  // (it replaces the "storage-unavailable" notice); no recovery dialog, no profile is presented as the user's data, saves report failure.
  failOpen("InvalidStateError");
  await core.startStorage();
  assert.equal(core.State.recovery, null);
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "unavailable"]);
  assert.equal(core.State.id, "", "an empty profile must not be presented as the user's data");
  assert.equal(await core.save(), false); assert.equal(core.saveStatus(), "unavailable");
  assert.ok(events.includes("mc-save-refused"), "the refused save is announced");
});

test("TC-REC-006 DATA-001 switching profiles and creating profiles never writes over an unreadable one; the others stay intact", async () => {
  const A = await seed("A", "a1");
  assert.equal(await core.createProfile("B"), true); const B = core.State.id; core.State.data.Expenses = [exp("b1")]; await core.save();
  assert.equal(await core.createProfile("C"), true); const C = core.State.id; core.State.data.Expenses = [exp("c1")]; await core.save();
  const bBefore = stored(B), cBefore = stored(C);
  assert.equal((await core.switchTo(A)).ok, true); const bad = await damageAndReload(s => s.slice(0, 25));
  assert.equal(core.State.recovery?.id, A);
  assert.equal(await core.createProfile("D"), true);             // a new profile can be made; it is not blocked, and it does not touch A
  const D = core.State.id; assert.equal(core.State.recovery, null);
  core.State.data.Expenses = [exp("d1")]; assert.equal(await core.save(), true);
  await core.switchTo(A); assert.equal(core.State.recovery?.kind, "unreadable"); await core.save(); core.lang(); await core.flush();
  await core.switchTo(B); assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["b1"]);
  assert.equal(stored(A), bad); assert.equal(stored(B), bBefore); assert.equal(stored(C), cBefore);
  assert.ok(stored(D));
});

test("TC-REC-007 DATA-001 valid and legacy profiles still load and save normally", async () => {
  // MC-DATA-01 adaptation: the legacy profile is put where the earlier versions kept it (localStorage) and arrives through the migration.
  const legacy = await fx("legacy-profile-v1.json");
  await reset();
  setRaw("mc-index", JSON.stringify({ current: "legacy-1", ids: ["legacy-1"] })); setRaw(key("legacy-1"), legacy);
  await core.startStorage();
  assert.equal(core.State.id, "legacy-1");
  assert.equal(core.State.recovery, null); assert.equal(core.State.data.Incomes.length, 1);
  core.State.data.Expenses.push(exp("n1")); assert.equal(await core.save(), true);
  await core.startStorage(); assert.ok(core.State.data.Expenses.some(e => e.Id === "n1"));
  assert.ok(events.includes("mc-saved"));
  assert.equal(raw(key("legacy-1")), legacy, "the legacy record is never written");
});

test("TC-REC-008 DATA-001 recovery needs an explicit action: starting empty keeps the unreadable text as a recovery copy, then saving works", async () => {
  const id = await seed("EMPTY", "e1"), bad = await damageAndReload();
  const r = await core.startEmptyProfile();
  assert.equal(r.ok, true); assert.equal(core.State.recovery, null);
  assert.equal(copyText(r.copy), bad, "the unreadable bytes must be kept exactly");
  assert.equal(copyRec(r.copy).reason, "unreadable");
  assert.equal(JSON.parse(stored(id)).Expenses.length, 0);
  core.State.data.Expenses.push(exp("e2")); assert.equal(await core.save(), true);
  assert.equal((await core.recoveryCopies()).filter(c => c.id === id && c.kind === "unreadable").length, 1);
});

test("TC-REC-009 DATA-001 if the unreadable text cannot be kept, starting empty changes nothing", async () => {
  // MC-DATA-01 adaptation: the copy and the replacement are ONE transaction; a failing copy write aborts all of it (error "write", formerly "recovery-copy").
  const id = await seed("NOKEEP", "k1"), bad = await damageAndReload();
  faults.write = store => (store === "recovery" ? "QuotaExceededError" : null);
  const r = await core.startEmptyProfile();
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(stored(id), bad); assert.equal(core.State.recovery?.kind, "unreadable");
  assert.deepEqual(recoveryRecords(), []);
});

test("TC-REC-010 DATA-001 stored data that becomes unreadable while the app is open is not overwritten by the next save", async () => {
  // MC-DATA-01 adaptation: the "changed" recovery state -> the save conflict (the revision check in the save transaction finds damaged stored
  // data); this window's version is kept as an unresolved recovery copy in the same transaction; the user keeps what is on the screen.
  const id = await seed("LIVE", "l1"); events.length = 0;
  const bad = stored(id).slice(0, 40); setStored(id, bad);       // another tab / a crash / manual editing damages the record after it was loaded
  core.State.data.Expenses.push(exp("l2"));
  assert.equal(await core.save(), false);
  assert.equal(stored(id), bad); assert.ok(core.State.conflict?.conflicts.includes("stored data is damaged"));
  assert.ok(events.includes("mc-conflict")); assert.ok(!events.includes("mc-saved"));
  assert.ok(recoveryRecords().some(c => c.reason === "conflict" && c.status === "unresolved" && c.text.includes("SYNTH-l2")), "this window's version is kept");
  const r = await core.keepScreenData();                          // the user keeps what is on the screen
  assert.equal(r.ok, true); assert.equal(copyText(r.copy), bad);
  assert.deepEqual(JSON.parse(stored(id)).Expenses.map(e => e.Id), ["l1", "l2"]);
});

test("TC-REC-011 DATA-001 an unreadable profile can be deleted only after its text was kept; otherwise it is not deleted", async () => {
  const A = await seed("DEL", "d1"), bad = await damageAndReload(); await core.createProfile("OTHER"); const O = core.State.id;
  faults.write = store => (store === "recovery" ? "QuotaExceededError" : null);
  assert.equal(await core.deleteProfile(A), false); assert.equal(stored(A), bad);
  faults.write = null;
  assert.equal(await core.deleteProfile(A), true); assert.equal(stored(A), null);
  assert.ok((await core.recoveryCopies()).some(c => c.id === A && c.kind === "deleted" && copyText(c.key) === bad));
  assert.ok(stored(O));
});

// ---------------------------------------------------------------- DATA-002: a damaged index does not hide the profiles
// MC-DATA-01 adaptation (TC-REC-012 … 019, 021): after the migration there is no profile index (the profiles store is the list). The damaged,
// missing or stale legacy index (localStorage "mc-index") is now MIGRATION input: the same damage is set up in the legacy records before the
// first start of MC-DATA-01, and the same properties are asserted on the migrated store. The legacy records are never changed.

const legacyText = (name, ...ids) => { const d = core.newData(); d.Settings.ProfileName = name; d.Expenses = ids.map(i => exp(i)); return JSON.stringify(d); };
const legacyAll = () => Object.fromEntries(rawKeys().filter(k => k.startsWith("mc-p:")).map(k => [k, raw(k)]));
/** The legacy layout of three profiles, nothing in IndexedDB yet. index: the text of "mc-index" (null: no index at all). */
const legacyThree = async (index = "default") => {
  await reset();
  const A = "legacy-a", B = "legacy-b", C = "legacy-c";
  setRaw(key(A), legacyText("ALPHA", "a1")); setRaw(key(B), legacyText("BETA", "b1")); setRaw(key(C), legacyText("GAMMA", "c1"));
  if (index === "default") setRaw("mc-index", JSON.stringify({ current: A, ids: [A, B, C] })); else if (index !== null) setRaw("mc-index", index);
  return { A, B, C, before: legacyAll() };
};
/** The migrated records in the legacy key form, to compare byte for byte with the legacy records. */
const migratedAll = () => Object.fromEntries(storedIds().map(id => [key(id), stored(id)]));
const reachable = () => core.profiles().filter(p => !p.broken).map(p => p.id).sort();
const nameOf = id => JSON.parse(stored(id)).Settings.ProfileName;
const threeProfiles = async () => {
  const A = await seed("ALPHA", "a1"); await core.createProfile("BETA"); const B = core.State.id; core.State.data.Expenses = [exp("b1")]; await core.save();
  await core.createProfile("GAMMA"); const C = core.State.id; core.State.data.Expenses = [exp("c1")]; await core.save();
  return { A, B, C, before: snapshotAll() };
};

test("TC-REC-012 DATA-002 an index that is not JSON is rebuilt from the stored profiles; the damaged text is kept; no record changes", async () => {
  const { A, B, C, before } = await legacyThree("{garbage");
  await core.startStorage();
  assert.deepEqual(reachable(), [A, B, C].sort());
  assert.deepEqual(migratedAll(), before, "profile records must be byte-identical");
  assert.deepEqual(legacyAll(), before, "the legacy records are not changed");
  assert.ok((await core.recoveryCopies()).some(c => c.id === "index" && c.kind === "damaged-index" && copyText(c.key) === "{garbage"));
  assert.ok(core.State.notices.some(n => n.code === "index-rebuilt" && n.recovered === 3));
  for (const p of core.profiles()) assert.equal(p.name, nameOf(p.id), "names must belong to their own profile");
  assert.equal(storedIds().length, 3); assert.equal(meta("schema").migration.state, "complete");
  assert.equal(raw("mc-index"), "{garbage", "the legacy index is not rewritten");
});

test("TC-REC-013 DATA-002 a missing index and an empty index are rebuilt too", async () => {
  for (const index of [null, JSON.stringify({ current: "", ids: [] }), "[]"]) {
    const { A, B, C, before } = await legacyThree(index); await core.startStorage();
    assert.deepEqual(reachable(), [A, B, C].sort(), String(index)); assert.deepEqual(migratedAll(), before); assert.deepEqual(legacyAll(), before);
  }
});

test("TC-REC-014 DATA-002 a current-profile reference to a missing record or to nothing is corrected without losing anything", async () => {
  let { A, B, C, before } = await legacyThree(JSON.stringify({ current: "no-such-id", ids: ["legacy-a", "legacy-b", "legacy-c"] }));
  await core.startStorage();
  assert.ok([A, B, C].includes(core.State.id)); assert.equal(core.State.recovery, null);
  assert.deepEqual(reachable(), [A, B, C].sort());
  ({ A, B, C, before } = await legacyThree(JSON.stringify({ ids: ["legacy-a", "legacy-b"] })));   // no "current" at all, and C is not listed
  await core.startStorage();
  assert.deepEqual(reachable(), [A, B, C].sort(), "an existing valid profile missing from the list is registered");
  assert.deepEqual(migratedAll(), before); assert.deepEqual(legacyAll(), before);
});

test("TC-REC-015 DATA-002 duplicate index entries are registered once", async () => {
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-b", ids: ["legacy-a", "legacy-b", "legacy-b", "legacy-a", "legacy-c", "legacy-c", "legacy-c"] }));
  await core.startStorage();
  assert.deepEqual(core.profiles().map(p => p.id).sort(), [A, B, C].sort());
  assert.equal(core.State.id, B);
});

test("TC-REC-016 DATA-002 with valid and unreadable records, only the valid ones are registered and the unreadable ones are left untouched and reported", async () => {
  // MC-DATA-01 adaptation: the unreadable record is migrated byte for byte and listed as needing recovery (p.broken), never as a usable profile.
  const { A, B, C } = await legacyThree("oops");
  const bad = raw(key(C)).slice(0, 30); setRaw(key(C), bad);
  await core.startStorage();
  assert.deepEqual(reachable(), [A, B].sort());
  assert.equal(core.profiles().find(p => p.id === C)?.broken, "unreadable");
  assert.equal(stored(C), bad); assert.equal(raw(key(C)), bad);
  const n = core.State.notices.find(x => x.code === "unreadable-profiles"); assert.deepEqual(n.ids, [C]);
  assert.equal(core.State.recovery, null, "the current profile is a readable one");
});

test("TC-REC-017 DATA-002 only unreadable records and a damaged index: a new empty profile is made, the unreadable record is untouched", async () => {
  // MC-DATA-01 adaptation: with no readable profile at all, the only profile is opened IN RECOVERY (saving paused, recovery dialog) instead of
  // an empty profile being presented; the unreadable record is untouched and reported.
  await reset();
  const A = "legacy-only", bad = legacyText("ONLY", "o1").slice(0, 20);
  setRaw(key(A), bad); setRaw("mc-index", "][");
  await core.startStorage();
  assert.equal(stored(A), bad); assert.equal(raw(key(A)), bad);
  assert.ok(core.State.notices.some(n => n.code === "unreadable-profiles"));
  assert.equal(core.State.recovery?.kind, "unreadable"); assert.equal(core.State.recovery.raw, bad);
  assert.equal(await core.save(), false); assert.equal(stored(A), bad);
});

test("TC-REC-018 DATA-002 an index-write failure is reported, the profiles stay reachable in memory and nothing is damaged; the next load repairs it", async () => {
  // MC-DATA-01 adaptation: the failing write of the rebuilt mc-index -> the migration's write transaction fails. Nothing is migrated, the
  // storage state says so (no profile is shown as if empty), the legacy records are untouched, and the next start completes the migration.
  const { A, B, C, before } = await legacyThree("{garbage");
  failCommits("all");
  await core.startStorage();
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "migration"]);
  assert.equal(core.State.recovery, null); assert.equal(core.State.id, "");
  assert.deepEqual(legacyAll(), before); assert.deepEqual(storedIds(), []);
  assert.notEqual(meta("schema")?.migration?.state, "complete");
  failCommits(null); await core.startStorage();
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.deepEqual(migratedAll(), before);
});

test("TC-REC-019 DATA-002 when the stored keys cannot be listed, nothing is created and nothing is overwritten", async () => {
  // MC-DATA-01 adaptation: recovery kind "storage" -> the migration refuses to decide anything (storage state "migration"); nothing is created.
  const { before } = await legacyThree("{garbage");
  failEnumeration(true);
  await core.startStorage();
  failEnumeration(false);
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "migration"]);
  assert.equal(raw("mc-index"), "{garbage", "the damaged index must not be replaced by an index that lists fewer profiles");
  assert.deepEqual(legacyAll(), before); assert.deepEqual(storedIds(), [], "nothing is created");
  await core.startStorage(); assert.equal(core.State.recovery, null); assert.equal(core.profiles().length, 3);
});

test("TC-REC-020 DATA-002 profile creation, switching and deletion with a healthy index are unchanged and keep the index consistent", async () => {
  const { A, B, C } = await threeProfiles();
  await core.switchTo(A); assert.equal(core.State.id, A); await core.switchTo(C); assert.equal(core.State.id, C);
  assert.equal(await core.deleteProfile(B), true);
  assert.deepEqual(reachable(), [A, C].sort()); assert.equal(stored(B), null);
  assert.equal(core.State.notices.length, 0);
});

test("TC-REC-021 DATA-002 changing profiles while the index is damaged repairs it first and never writes a one-profile index over the others", async () => {
  const { A, B, C } = await legacyThree("{garbage");
  await core.startStorage();
  assert.equal(await core.createProfile("DELTA"), true);
  assert.equal(core.profiles().length, 4); assert.ok([A, B, C].every(id => reachable().includes(id)));
});

// ---------------------------------------------------------------- DATA-016: replacing stored data safely

const incoming = (name = "FROM-FILE", ...ids) => { const d = core.newData(); d.Settings.ProfileName = name; d.Expenses = ids.map(i => exp(i)); return d; };

test("TC-REC-022 DATA-016 a valid restore keeps a recovery copy of exactly what it replaces, stores and verifies the new data", async () => {
  const id = await seed("CURRENT", "c1", "c2"), before = stored(id);
  const r = await core.replaceData(incoming("RESTORED", "f1"));
  assert.equal(r.ok, true); assert.equal(copyText(r.copy), before); assert.equal(copyRec(r.copy).reason, "replaced");
  assert.deepEqual(JSON.parse(stored(id)).Expenses.map(e => e.Id), ["f1"]);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["f1"]);
  assert.equal(core.State.id, id, "restoring into a profile keeps its identity");
});

test("TC-REC-023 DATA-016 if the recovery copy cannot be made (storage full) nothing is replaced", async () => {
  // MC-DATA-01 adaptation: the edit on the screen goes through save() as every edit in the app does (the commit is still on its way when the
  // restore starts); the copy is part of the replacement transaction, so its failure aborts everything (error "write", formerly "recovery-copy").
  const id = await seed("FULL", "c1"); core.State.data.Expenses.push(exp("unsaved")); core.save();
  faults.write = store => (store === "recovery" ? "QuotaExceededError" : null);
  const r = await core.replaceData(incoming("X", "f1"));
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(JSON.parse(stored(id)).Expenses.length, 2, "what was on the screen was saved before the attempt, and nothing else changed");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1", "unsaved"]);
  assert.ok(stored(id).includes("SYNTH-c1"), "the stored profile still holds the previous data");
  assert.deepEqual(recoveryRecords(), []);
});

test("TC-REC-024 DATA-016 a failed replacement write puts the previous text back and reports the failure", async () => {
  // MC-DATA-01 adaptation: there is nothing to put back: the failed write aborts the one transaction, so neither the copy nor the new data is stored.
  const id = await seed("WRITEFAIL", "c1");
  const incomingText = JSON.stringify(core.normalise(incoming("X", "f1")));
  faults.write = (store, value) => (store === "profiles" && value?.text === incomingText ? "QuotaExceededError" : null);
  const before = stored(id), r = await core.replaceData(incoming("X", "f1"));
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(stored(id), before); assert.deepEqual(recoveryRecords(), [], "all or nothing: no copy of a replacement that did not happen");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"], "the screen still shows the previous data");
  faults.write = null; core.State.data.Expenses.push(exp("c2")); assert.equal(await core.save(), true, "normal saving works after a failed restore");
});

test("TC-REC-025 DATA-016 a replacement that was not stored as written is detected, undone and reported", async () => {
  // MC-DATA-01 adaptation: "undone" -> the previous data is safe in the verified-at-commit recovery copy, saving is paused (recovery "changed")
  // and nothing further is written over the wrong text; the screen keeps the previous data.
  const id = await seed("VERIFY", "c1"), before = stored(id);
  truncateAfterCommit(id, t => t.includes("SYNTH-f1"));          // the browser keeps a truncated text
  const r = await core.replaceData(incoming("X", "f1"));
  assert.deepEqual([r.ok, r.error], [false, "verify"]);
  assert.equal(copyText(r.copy), before, "the previous text is kept");
  assert.equal(core.State.recovery?.kind, "changed");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"]);
  const wrong = stored(id); assert.equal(await core.save(), false); assert.equal(stored(id), wrong);
});

test("TC-REC-026 DATA-016 an interrupted restore leaves either the old or the new data, never a mixture, and the copy is already safe", async () => {
  // MC-DATA-01 adaptation: interruption = the replacement transaction does not commit; copy and record are written together or not at all.
  const id = await seed("INTERRUPT", "c1"), before = stored(id);
  failCommits("recovery", "AbortError");
  const r = await core.replaceData(incoming("X", "f1"));
  failCommits(null);
  assert.equal(r.ok, false); assert.equal(stored(id), before); assert.deepEqual(recoveryRecords(), []);
  const again = await core.replaceData(incoming("X", "f1"));     // after the interruption the restore can simply be run again
  assert.equal(again.ok, true); assert.equal(copyText(again.copy), before);
});

test("TC-REC-027 DATA-016 restoring into an unreadable profile keeps the unreadable text and then allows normal saving", async () => {
  const id = await seed("DAMAGED", "c1"), bad = await damageAndReload();
  const r = await core.replaceData(incoming("RESTORED", "f1"));
  assert.equal(r.ok, true); assert.equal(copyText(r.copy), bad); assert.equal(copyRec(r.copy).reason, "unreadable");
  assert.equal(core.State.recovery, null); core.State.data.Expenses.push(exp("f2")); assert.equal(await core.save(), true);
  assert.equal(core.State.id, id);
});

test("TC-REC-028 DATA-016 a profile can be restored as a NEW profile without touching the current one; a failed creation changes nothing", async () => {
  const A = await seed("KEEP", "a1"), before = stored(A), activeBefore = meta("active");
  faults.write = (store, value, k) => (store === "profiles" && k !== A ? "QuotaExceededError" : null);
  assert.equal(await core.createProfile("NEW", incoming("NEW", "n1")), false);
  assert.deepEqual(meta("active"), activeBefore); assert.equal(core.State.id, A);
  assert.deepEqual(storedIds(), [A], "no half-created record is left");
  faults.write = null;
  assert.equal(await core.createProfile("NEW", incoming("NEW", "n1")), true);
  assert.notEqual(core.State.id, A); assert.equal(stored(A), before); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["n1"]);
});

test("TC-REC-029 DATA-016 a recovery copy can be put back, and what is replaced by that is itself kept", async () => {
  const id = await seed("COPY", "c1"); const r1 = await core.replaceData(incoming("R1", "f1"));
  const back = await core.restoreFromCopy(r1.copy);
  assert.equal(back.ok, true); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"]);
  assert.equal(JSON.parse(copyText(back.copy)).Expenses[0].Id, "f1");
  assert.equal((await core.restoreFromCopy(id)).ok, false, "only recovery copies can be restored this way");
  assert.equal((await core.restoreFromCopy("mc-p:" + id)).ok, false);
});

test("TC-REC-030 DATA-016 only the newest five copies of replaced data are kept; copies of unreadable or deleted data are never removed", async () => {
  // MC-DATA-01 adaptation: the bounded retention is KEEP_ROUTINE_COPIES (5) per profile, formerly 3.
  const id = await seed("PRUNE", "c1"), bad = await damageAndReload(); await core.startEmptyProfile();   // one "unreadable" copy
  const realNow = Date.now; let t = 1_800_000_000_000;
  try { Date.now = () => (t += 1000); for (let i = 0; i < core.KEEP_ROUTINE_COPIES + 3; i++) assert.equal((await core.replaceData(incoming("R" + i, "f" + i))).ok, true); } finally { Date.now = realNow; }
  const mine = (await core.recoveryCopies()).filter(c => c.id === id);
  assert.equal(core.KEEP_ROUTINE_COPIES, 5);
  assert.equal(mine.filter(c => c.kind === "replaced").length, core.KEEP_ROUTINE_COPIES);
  assert.equal(mine.filter(c => c.kind === "unreadable").length, 1);
  assert.ok(mine.some(c => copyText(c.key) === bad));
  const kept = mine.filter(c => c.kind === "replaced").map(c => JSON.parse(copyText(c.key)).Settings.ProfileName).sort();
  assert.deepEqual(kept, ["R2", "R3", "R4", "R5", "R6"], "the newest copies are the ones kept");
});

// ---------------------------------------------------------------- reading backup files before anything is replaced

const askNever = async () => assert.fail("no password should be asked");
const sample = () => core.normalise({ Incomes: [], Expenses: [exp("s1")], Holdings: [], Settings: { ProfileName: "SYNTH-FILE", Language: "en" } });

test("TC-REC-031 DATA-016 backup files that must not be restored are refused with a precise reason: invalid JSON, corrupted, unsupported format, not a profile, damaged lists", async () => {
  // MC-TECH-01 adaptation (DATA-003): the corrupted-ciphertext and header cases run on the legacy built-in-key fixture (new unprotected backups are not
  // encrypted; their damage detection is TC-BAK-101)
  const good = await fx("legacy-backup-builtin.mcbak");
  assert.deepEqual(await crypt.readBackupText("{not json", askNever), { error: "not-a-profile" });
  assert.deepEqual(await crypt.readBackupText("[1,2]", askNever), { error: "not-a-profile" });
  assert.deepEqual(await crypt.readBackupText(JSON.stringify({ Settings: {} }), askNever), { error: "not-a-profile" });
  const x = JSON.parse(good);
  assert.deepEqual(await crypt.readBackupText(JSON.stringify({ ...x, Data: x.Data.slice(0, -8) }), askNever), { error: "damaged" }, "a corrupted backup must not be restored");
  assert.deepEqual(await crypt.readBackupText(JSON.stringify({ ...x, MoneyCompassEncrypted: 2 }), askNever), { error: "unsupported" });
  assert.deepEqual(await crypt.readBackupText(JSON.stringify({ ...x, Kdf: "SCRYPT" }), askNever), { error: "unsupported" }, "an unknown key-derivation method is not guessed");
  const bad = await crypt.readBackupText(JSON.stringify({ Settings: {}, Expenses: [], Incomes: "nonsense" }), askNever);
  assert.deepEqual(bad, { error: "bad-collection", detail: "bad-collection:Incomes" }, "a list that is not a list would be dropped silently by normalise()");
});

test("TC-REC-032 DATA-016 a protected file: a wrong password is refused and asked again, cancelling restores nothing, the right password opens it", async () => {
  const id = core.State.id, before = stored(id);
  await crypt.setFilePassword("synthetic-password-123");
  const text = await crypt.profileFileText(sample()); crypt.removeFilePassword();
  const asked = []; let answers = ["wrong-1", "wrong-2", "synthetic-password-123"];
  const r = await crypt.readBackupText(text, async retry => { asked.push(retry); return answers.shift(); });
  assert.deepEqual(asked, [false, true, true]); assert.equal(r.data.Settings.ProfileName, "SYNTH-FILE");
  assert.deepEqual(await crypt.readBackupText(text, async () => null), { cancelled: true });
  assert.equal(stored(id), before, "reading a file never touches stored data");
  assert.deepEqual(recoveryRecords(), []);
});

test("TC-REC-033 DATA-016 backups written by earlier versions (plain legacy profile, built-in-key backup, password backup) still open", async () => {
  assert.ok((await crypt.readBackupText(await fx("legacy-profile-v1.json"), askNever)).data);
  assert.ok((await crypt.readBackupText(await fx("legacy-backup-builtin.mcbak"), askNever)).data);
  const pw = await crypt.readBackupText(await fx("legacy-backup-password.mcbak"), async () => "synthetic-fixture-pw-1");
  assert.deepEqual(pw.data.Incomes.map(i => i.Id), ["li1"], "the legacy password fixture must open with its documented password");
});

// ---------------------------------------------------------------- the backup context belongs to one profile (crypt side of DATA-004)

test("TC-REC-034 DATA-004 the password key of a backup is taken for the profile the backup was made for, not for the current profile", async () => {
  const A = await seed("PW-A", "a1"); await crypt.setFilePassword("password-for-A-123");
  await core.createProfile("PLAIN-B"); const B = core.State.id;
  assert.equal(crypt.fileProtected(A), true); assert.equal(crypt.fileProtected(B), false); assert.equal(crypt.fileProtected(), false);
  const dataA = JSON.parse(stored(A));
  const x = JSON.parse(await crypt.backupFileText(dataA, A));       // B is current, the backup is for A
  assert.equal(x.Kdf, "PBKDF2-SHA256");
  assert.equal((await crypt.decryptFile(x, "password-for-A-123")).Settings.ProfileName, "PW-A");
  const y = JSON.parse(await crypt.backupFileText(core.State.data, B));
  // MC-TECH-01 adaptation (DATA-003): "not protected" is now an explicitly unprotected file (no built-in key)
  assert.equal(y.MoneyCompassBackup.protection, "none", "B has no password: its backup must not be protected with A's key"); assert.equal(y.Kdf, undefined);
});

test("TC-REC-035 DATA-005 essential backup code paths carry no licence check", async () => {
  const src = async f => (await readFile(new URL("../../docs/app/js/" + f, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const backup = await src("backup.js");
  assert.ok(!/isPro|requirePro|license/.test(backup), "backup.js must not depend on the licence");
  const dlg = await src("dialogs.js");
  const body = (name, next) => dlg.slice(dlg.indexOf(name), dlg.indexOf(next, dlg.indexOf(name)));
  assert.ok(!/requirePro/.test(body("export async function saveProfileFile()", "/** Ask for a password")), "saving a profile file must be free");
  const gates = body("export async function loadProfileFile()", "// ====").match(/requirePro\(T\("[^"]+"\)\)/g) || [];
  assert.deepEqual(gates, ['requirePro(T("More profiles"))'], "restoring into the profile is free; only adding a SECOND profile keeps its existing Pro gate");
  assert.ok(!/requirePro/.test(body("el.querySelector('[data-action=\"bk-on\"]')", "el.querySelector('[data-action=\"bk-off\"]')")), "choosing the backup file must be free");
  // unrelated Pro features keep their gates
  // MC-TECH-01 Rev2 adaptation (R02, owner decision superseding "file password = Pro"): the file password is free now – asserted as NOT gated
  assert.ok(!/requirePro\(T\("Password for profile files"\)\)/.test(dlg), "the file password is free (Rev2)");
  assert.ok(/requirePro\(T\("PIN"\)\)/.test(dlg), "the PIN stays Pro");
  assert.ok(/requirePro\(T\("More profiles"\)\)/.test(dlg), "more than one profile stays Pro");
});
