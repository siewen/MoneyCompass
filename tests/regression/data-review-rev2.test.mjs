// MC-DATA-HF-01 Rev2 (independent review corrections MC-HF-R01 … R04): deterministic regression tests, Node, no browser.
// Production modules are imported unmodified. Synthetic data only. Every test here was first run against commit 00e5129 (Rev1) to show the
// defect, then against the correction.
// MC-DATA-01: the financial data now lives in IndexedDB (tests/helpers/fake-idb.mjs, read through tests/helpers/idb-storage.mjs); the
// localStorage test double (tests/helpers/node-env.mjs) still holds the LEGACY records, which the MC-HF-R03 tests use as migration input.
// Every adapted test keeps its id and the property it protects; the mechanism changes are marked "MC-DATA-01 adaptation".
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage, guardWrites, failEnumeration, raw, setRaw, rawKeys } from "../helpers/node-env.mjs";
import { stored, storedRecord, storedIds, setStored, removeStored, recoveryRecords, meta, failCommits, failOpen, faults } from "../helpers/idb-storage.mjs";
import { poke } from "../helpers/fake-idb.mjs";
import * as core from "../../docs/app/js/core.js";

const exp = (id, d = id) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-" + d, Essential: true });
const events = [];
globalThis.dispatchEvent = e => { events.push(e.type); return true; };
/** Start from empty browser storage. Anything still being saved is finished first (T() can apply the language, which saves). */
const reset = async () => { await core.flush(); resetStorage(); events.length = 0; };
beforeEach(async () => { await reset(); await core.startStorage(); });
afterEach(() => core.flush());

const key = id => "mc-p:" + id;                                   // the LEGACY localStorage key of a profile
const copyRec = rid => recoveryRecords().find(c => c.rid === rid);
const copyText = rid => copyRec(rid)?.text ?? null;
const snapshotAll = () => Object.fromEntries(storedIds().map(id => [id, stored(id)]));
const seed = async (name, ...ids) => { core.State.data.Settings.ProfileName = name; core.State.data.Expenses = ids.map(i => exp(i)); assert.equal(await core.save(), true); return core.State.id; };
/** A valid profile as a plain object, with some of its parts changed. */
const profile = (name, mutate) => { const d = core.newData(); d.Settings.ProfileName = name; d.Incomes = [{ Id: "i1", Name: "SYNTH income", Amount: 100 }]; d.Expenses = [exp("e1")]; d.Holdings = [{ Id: "h1", Name: "SYNTH", Amount: 7, History: [] }]; mutate?.(d); return d; };
/** Store `d` as the record of a new profile (a second, third … profile). */
const addStored = async (name, mutate) => { const before = core.State.id; assert.equal(await core.createProfile(name), true); const id = core.State.id; setStored(id, JSON.stringify(profile(name, mutate))); assert.equal((await core.switchTo(before)).ok, true); return id; };
const threeProfiles = async () => { const A = await seed("ALPHA", "a1"); const B = await addStored("BETA"), C = await addStored("GAMMA"); await core.startStorage(); return { A, B, C, before: snapshotAll() }; };
const reachable = () => core.profiles().filter(p => !p.broken).map(p => p.id).sort();
/** Make the single-store read of a profile record fail (the browser refuses to answer), leaving every other transaction alone. */
const failRecordReads = on => { faults.commit = on ? (stores, mode) => (mode === "readonly" && stores.length === 1 && stores[0] === "profiles" ? "UnknownError" : null) : null; };
/** After the next committed write of profile `id` whose text matches `when`, the stored text is not what was written (truncated). */
const truncateAfterCommit = (id, when) => {
  faults.afterCommit = (stores, mode) => {
    if (mode !== "readwrite" || !stores.includes("profiles")) return;
    const r = storedRecord(id); if (r && when(r.text)) { poke("moneycompass", "profiles", id, { ...r, text: r.text.slice(0, r.text.length - 5) }); faults.afterCommit = null; }
  };
};

// The legacy layout (before MC-DATA-01): localStorage "mc-p:<id>" records and the "mc-index" list. Used as migration input.
const legacyAll = () => Object.fromEntries(rawKeys().filter(k => k.startsWith("mc-p:")).map(k => [k, raw(k)]));
const migratedAll = () => Object.fromEntries(storedIds().map(id => [key(id), stored(id)]));
/** Three valid legacy profiles (ALPHA, BETA, GAMMA), nothing in IndexedDB yet. index: the "mc-index" text, null for none. */
const legacyThree = async (index = "default") => {
  await reset();
  const A = "legacy-a", B = "legacy-b", C = "legacy-c";
  setRaw(key(A), JSON.stringify(profile("ALPHA"))); setRaw(key(B), JSON.stringify(profile("BETA"))); setRaw(key(C), JSON.stringify(profile("GAMMA")));
  if (index === "default") setRaw("mc-index", JSON.stringify({ current: A, ids: [A, B, C] })); else if (index !== null) setRaw("mc-index", index);
  return { A, B, C };
};

// ---------------------------------------------------------------- MC-HF-R01: one strict validation for every destructive path

/** Profiles that are valid JSON and look like a profile, but have a part that is present and malformed. Each used to be "repaired" by normalise() and then overwritten. */
const MALFORMED = {
  "valid Incomes, Expenses is an object": d => { d.Expenses = { a: 1 }; },
  "valid Expenses, Holdings is a string": d => { d.Holdings = "none"; },
  "Loans is a number": d => { d.Loans = 5; },
  "Goals is an object": d => { d.Goals = { Name: "x" }; },
  "Transfers is null": d => { d.Transfers = null; },
  "Budgets is a string": d => { d.Budgets = "x"; },
  "Recurring is a number": d => { d.Recurring = 0; },
  "Deleted is an object": d => { d.Deleted = {}; },
  "an entry of Expenses is a number": d => { d.Expenses = [exp("e1"), 7]; },
  "an entry of Incomes is null": d => { d.Incomes = [null]; },
  "an entry of Loans is a list": d => { d.Loans = [[1, 2]]; },
  "Settings is a list": d => { d.Settings = [1]; },
  "Settings.Modules is a string": d => { d.Settings.Modules = "budget"; },
  "Settings.HintsHidden is a number": d => { d.Settings.HintsHidden = 3; },
  "Settings.CardOrder is a list": d => { d.Settings.CardOrder = []; },
  "a holding's History is an object": d => { d.Holdings[0].History = { 0: 1 }; },
};
const malformedText = how => { const d = profile("MALFORMED"); how(d); return JSON.stringify(d); };

test("TC-REC-036 MC-HF-R01 every kind of partially malformed profile is refused by the validator, a valid one and a legacy one are not", () => {
  for (const [name, how] of Object.entries(MALFORMED)) {
    const d = JSON.parse(malformedText(how));
    assert.notEqual(core.profileProblem(d), "", "must be refused: " + name);
  }
  assert.equal(core.profileProblem(profile("OK")), "");
  const legacy = { Settings: { ProfileName: "OLD" }, Incomes: [], Expenses: [exp("x")], Holdings: [] };   // optional collections are simply absent
  assert.equal(core.profileProblem(legacy), "", "absent optional collections are legitimate (older profile files)");
  const noModules = { Settings: {}, Expenses: [], Incomes: [], Holdings: [] };
  assert.equal(core.profileProblem(noModules), "", "absent Settings values are legitimate");
});

test("TC-REC-037 MC-HF-R01 a partially malformed stored profile is not loaded as an empty one: byte-identical through start-up, edits, saves and reload", async () => {
  for (const [name, how] of Object.entries(MALFORMED)) {
    await reset(); await core.startStorage();
    const id = core.State.id, text = malformedText(how);
    setStored(id, text); await core.startStorage();
    assert.equal(core.State.recovery?.kind, "invalid", name);
    core.lang(); core.State.data.Settings.Currency = "EUR";
    assert.equal(await core.save(), false, name); assert.equal(await core.saveQuiet(), false, name);
    await core.startStorage();
    assert.equal(stored(id), text, "the stored bytes were changed: " + name);
    assert.deepEqual(recoveryRecords(), [], "loading must not write copies: " + name);
  }
});

test("TC-REC-038 MC-HF-R01 a profile that becomes malformed after start-up is not overwritten by the next save (every kind)", async () => {
  // MC-DATA-01 adaptation: the "changed" recovery state -> the save conflict: the revision check inside the save transaction finds stored data
  // that another party changed and that is not a valid profile; nothing is written over it and no success is announced.
  for (const [name, how] of Object.entries(MALFORMED)) {
    await reset(); await core.startStorage();
    const id = await seed("LIVE", "l1"), text = malformedText(how); events.length = 0;
    setStored(id, text);                                         // another tab / a crash / manual editing
    core.State.data.Expenses.push(exp("l2"));
    assert.equal(await core.save(), false, name);
    assert.equal(stored(id), text, "overwritten: " + name);
    assert.ok(core.State.conflict?.conflicts.includes("stored data is damaged"), name);
    assert.ok(events.includes("mc-conflict"), name);
    assert.ok(!events.includes("mc-saved"), "no success event: " + name);
  }
});

test("TC-REC-039 MC-HF-R01 index reconstruction does not register a partially malformed record, leaves its bytes alone and reports it", async () => {
  // MC-DATA-01 adaptation: index reconstruction -> migration of the legacy records with a damaged legacy index.
  const { A, B, C } = await legacyThree("{garbage");
  const text = malformedText(MALFORMED["valid Expenses, Holdings is a string"]); setRaw(key(C), text);
  await core.startStorage();
  assert.deepEqual(reachable(), [A, B].sort(), "the malformed record must not be registered as a usable profile");
  assert.equal(core.profiles().find(p => p.id === C)?.broken, "invalid", "it is listed only as needing recovery");
  assert.equal(stored(C), text); assert.equal(raw(key(C)), text);
  assert.deepEqual(core.State.notices.find(n => n.code === "unreadable-profiles")?.ids, [C]);
  assert.equal(core.State.recovery, null);
});

test("TC-REC-040 MC-HF-R01 a malformed recovery copy is not offered and not restored; the stored data is untouched", async () => {
  // MC-DATA-01 adaptation: the copy is a record of the recovery store (formerly a "mc-recovery:" key); it even claims to be valid.
  const id = await seed("CURRENT", "c1"), before = stored(id);
  const bad = malformedText(MALFORMED["Loans is a number"]), rid = "synthetic-bad-copy";
  poke("moneycompass", "recovery", rid, { rid, profileId: id, at: Date.now(), reason: "replaced", status: "routine", valid: true, name: "", text: bad });
  assert.equal(await core.recoveryCopyData(rid), null);
  const r = await core.restoreFromCopy(rid);
  assert.deepEqual([r.ok, r.error], [false, "unreadable-copy"]);
  assert.equal(stored(id), before); assert.equal(copyText(rid), bad); assert.equal(core.State.recovery, null);
});

test("TC-REC-041 MC-HF-R01 replaceData validates its own input: malformed data passed directly is refused before anything is touched", async () => {
  const id = await seed("CURRENT", "c1"), before = stored(id);
  for (const [name, how] of Object.entries(MALFORMED)) {
    const r = await core.replaceData(JSON.parse(malformedText(how)));
    assert.deepEqual([r.ok, r.error], [false, "invalid"], name);
  }
  for (const nothing of [null, undefined, 5, "x", [], {}, { Settings: {} }]) assert.equal((await core.replaceData(nothing)).ok, false);
  assert.equal(stored(id), before); assert.deepEqual(recoveryRecords(), [], "refusing the input must not leave copies behind");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"]);
});

test("TC-REC-042 MC-HF-R01 legacy profiles with legitimately absent optional collections load, save and restore normally", async () => {
  const id = core.State.id;
  const legacy = { Settings: { ProfileName: "LEGACY" }, Incomes: [{ Id: "i", Name: "SYNTH", Amount: 1 }], Expenses: [exp("x")] };   // no Holdings, Loans, Goals, Offers … at all
  setStored(id, JSON.stringify(legacy)); await core.startStorage();
  assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["x"]);
  assert.equal(core.State.data.Loans.length, 0, "absent collections become empty ones in memory");
  core.State.data.Expenses.push(exp("y")); assert.equal(await core.save(), true);
  const r = await core.replaceData(legacy); assert.equal(r.ok, true);
});

// ---------------------------------------------------------------- MC-HF-R02: a storage read that fails never authorises a write

test("TC-REC-043 MC-HF-R02 reads fail after a valid load, writes still work: the save is refused, bytes unchanged, failure reported, no success event", async () => {
  // MC-DATA-01 adaptation: the read of the stored revision and the write are ONE transaction; when that transaction cannot complete nothing is
  // written and the save is reported as failed ("mc-save-failed", formerly "mc-save-refused"); it is not a permanent recovery state.
  const id = await seed("READFAIL", "r1"), before = stored(id);
  events.length = 0; core.State.data.Expenses.push(exp("r2"));
  failCommits("profiles", "UnknownError");
  assert.equal(await core.save(), false);
  assert.equal(await core.saveQuiet(), false);
  failCommits(null);
  assert.equal(stored(id), before, "a failed read must not authorise a write");
  assert.equal(core.lastSaveFailed(), true, "the failure must be visible to the interface");
  assert.equal(core.saveStatus(), "failed");
  assert.ok(events.includes("mc-save-failed"), "the failure must be announced");
  assert.ok(!events.includes("mc-saved"), "a refused save must not announce success");
  assert.equal(core.State.recovery, null, "a read that fails now may work next time: this is not a permanent recovery state");
  assert.equal(await core.save(), true, "when the browser answers again, saving works");
  assert.deepEqual(JSON.parse(stored(id)).Expenses.map(e => e.Id), ["r1", "r2"]);
  assert.equal(core.lastSaveFailed(), false); assert.ok(events.includes("mc-saved"));
});

test("TC-REC-044 MC-HF-R02 storage that could not be read at start-up and is readable and writable later: the empty in-memory fallback does not overwrite existing data", async () => {
  // MC-DATA-01 adaptation: "nothing readable or writable at start-up" -> IndexedDB cannot be opened at start-up. No empty profile is presented
  // (State.id is empty, the storage state says why) and nothing is written once the browser recovers; reloading is the way back.
  const id = await seed("EXISTING", "x1", "x2"), before = stored(id), activeBefore = meta("active");
  failOpen("UnknownError");
  await core.startStorage();
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "error"]);
  assert.equal(core.State.id, ""); assert.deepEqual(core.State.data.Expenses, []);
  failOpen(null);                                                   // the browser recovers
  core.State.data.Settings.Currency = "EUR";
  assert.equal(await core.save(), false, "the fallback must not be written over what is stored");
  assert.equal(await core.saveQuiet(), false);
  assert.equal(stored(id), before); assert.deepEqual(meta("active"), activeBefore); assert.deepEqual(storedIds(), [id]);
  assert.equal(core.saveStatus(), "unavailable", "the user must be told: reloading is the way back to the stored data");
  await core.startStorage();
  assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["x1", "x2"]);
});

test("TC-REC-045 MC-HF-R02 the index and the record both unreadable at start-up, later readable: existing profiles are not overwritten or orphaned", async () => {
  // MC-DATA-01 adaptation: as TC-REC-044, with three profiles: the database cannot be opened at start-up.
  const { A, B, C, before } = await threeProfiles(); const activeBefore = meta("active");
  failOpen("UnknownError");
  await core.startStorage();
  assert.equal(core.State.storage.state, "failed");
  failOpen(null);
  core.State.data.Expenses.push(exp("memory"));
  assert.equal(await core.save(), false);
  assert.deepEqual(snapshotAll(), before, "no existing profile may change"); assert.deepEqual(meta("active"), activeBefore);
  await core.startStorage(); assert.deepEqual(reachable(), [A, B, C].sort());
});

test("TC-REC-046 MC-HF-R02 a failed write is not announced as saved", async () => {
  const id = await seed("NOSUCCESS", "s1"), before = stored(id);
  events.length = 0; core.State.data.Expenses.push(exp("s2"));
  failCommits("profiles");
  assert.equal(await core.save(), false); assert.equal(core.lastSaveFailed(), true);
  failCommits(null);
  assert.ok(!events.includes("mc-saved"), "mc-saved means the data is stored; it must not fire after a failed write");
  assert.ok(events.includes("mc-save-failed"));
  assert.equal(stored(id), before);
});

test("TC-REC-047 MC-HF-R02 a profile that was missing at start-up but has appeared since is not overwritten by the empty one in memory", async () => {
  // MC-DATA-01 adaptation: a record missing at start-up -> a listed profile whose record is gone when it is opened (switching to it); another
  // tab then stores a profile under that id. MC-DATA-01 review fix (stronger): a record that is gone is never opened as an empty profile at all;
  // another stored profile is opened instead, so there is no empty profile in memory that could ever be written under that id.
  const A = await seed("HERE", "h1"); const B = await addStored("LATE"); const text = stored(B);
  removeStored(B);
  await core.switchTo(B);                                           // missing when opened
  assert.notEqual(core.State.id, B, "no empty profile is opened under the id of a missing record");
  assert.equal(core.State.id, A); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["h1"]);
  setStored(B, text);                                               // …and another tab stores a profile under that id
  core.State.data.Settings.Currency = "EUR";
  assert.equal(await core.save(), true); assert.equal(stored(B), text, "the profile that appeared is not touched");
});

// ---------------------------------------------------------------- MC-HF-R03: the profile list is checked against the stored records
// MC-DATA-01 adaptation (TC-REC-048 … 057): after the migration there is no profile index (the profiles store is the list). The stale,
// incomplete or damaged legacy index ("mc-index") is now MIGRATION input; the same properties are asserted on the migrated store, and the
// legacy records are never changed.

test("TC-REC-048 MC-HF-R03 the current profile is listed but its record is missing while other valid profiles exist: one of those is opened, no empty profile is registered", async () => {
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-b", ids: ["legacy-a", "legacy-b", "legacy-c"] }));
  globalThis.localStorage.removeItem(key(B)); const before = legacyAll();
  await core.startStorage();
  assert.ok([A, C].includes(core.State.id), "a stored profile must be opened, not an empty replacement of the missing one");
  assert.equal(core.State.recovery, null);
  assert.deepEqual(reachable(), [A, C].sort(), "the stale entry is removed, the valid profiles are kept");
  assert.equal(stored(B), null, "no empty record may be created for the missing profile");
  assert.deepEqual(migratedAll(), before, "valid records must be byte-identical");
  core.lang(); await core.save();
  assert.equal(stored(B), null, "saving must not bring the missing profile back as an empty one");
  assert.ok(core.State.notices.some(n => n.code === "index-stale"), "the user is told that an entry of the list pointed to nothing");
  assert.deepEqual(legacyAll(), before);
});

test("TC-REC-049 MC-HF-R03 a valid index that omits another valid stored profile registers it; ids and bytes stay stable", async () => {
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-a", ids: ["legacy-a", "legacy-b"] })); const before = legacyAll(), indexBefore = raw("mc-index");
  await core.startStorage();
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.equal(core.State.id, A);
  assert.deepEqual(migratedAll(), before);
  assert.ok(core.State.notices.some(n => n.code === "index-rebuilt" && n.recovered === 1 && n.state === "ok"), "the omitted profile is reported as added");
  assert.equal(raw("mc-index"), indexBefore, "the legacy index keeps its order and text");
});

test("TC-REC-050 MC-HF-R03 stale ids that point to no record are removed; listed profiles that exist are kept even when unreadable", async () => {
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-a", ids: ["legacy-a", "ghost-1", "legacy-b", "legacy-c", "ghost-2"] }));
  const bad = raw(key(C)).slice(0, 30); setRaw(key(C), bad); const before = legacyAll();
  await core.startStorage();
  assert.deepEqual(storedIds().sort(), [A, B, C].sort(), "unreadable-but-present is not stale; ghosts are");
  assert.deepEqual(core.State.notices.find(n => n.code === "index-stale")?.ids, ["ghost-1", "ghost-2"]);
  assert.deepEqual(migratedAll(), before);
});

test("TC-REC-051 MC-HF-R03 a lone listed profile whose record is missing keeps its id (nothing else to open); the first save creates it", async () => {
  // MC-DATA-01 adaptation: a listed id without a record is not migrated (there is nothing to keep under it); start-up makes the one empty
  // profile, which is usable at once (no recovery) and stored by the first save.
  await reset(); setRaw("mc-index", JSON.stringify({ current: "legacy-lone", ids: ["legacy-lone"] }));
  await core.startStorage();
  assert.equal(core.State.recovery, null); assert.equal(core.profiles().length, 1); assert.equal(core.profiles()[0].id, core.State.id);
  assert.ok(core.State.notices.some(n => n.code === "index-stale"));
  core.State.data.Expenses.push(exp("first")); assert.equal(await core.save(), true); assert.ok(stored(core.State.id).includes("SYNTH-first"));
});

test("TC-REC-052 MC-HF-R03 a mixture of valid, malformed and unreadable records with an incomplete index: only valid ones are registered, nothing is touched", async () => {
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-a", ids: ["legacy-a", "legacy-b"] }));
  const D = "legacy-d", E = "legacy-e", F = "legacy-f";
  setRaw(key(D), malformedText(MALFORMED["Goals is an object"])); setRaw(key(E), JSON.stringify(profile("ECHO")).slice(0, 20)); setRaw(key(F), JSON.stringify(profile("FOXTROT")));
  const before = legacyAll();
  await core.startStorage();
  assert.deepEqual(reachable(), [A, B, C, F].sort());
  assert.deepEqual(migratedAll(), before); assert.deepEqual(legacyAll(), before);
  assert.deepEqual(core.State.notices.find(n => n.code === "unreadable-profiles").ids.sort(), [D, E].sort());
});

test("TC-REC-053 MC-HF-R03 a damaged index whose recovery copy cannot be kept is NOT overwritten; profiles stay reachable; nothing claims success", async () => {
  // MC-DATA-01 adaptation: the copy of the damaged index is written in the migration's write transaction; when it cannot be stored nothing is
  // migrated (all or nothing), the storage state says so, profile changes are refused, and the next start completes the migration.
  const { A, B, C } = await legacyThree("{garbage"); const before = legacyAll();
  faults.write = store => (store === "recovery" ? "QuotaExceededError" : null);
  await core.startStorage();
  assert.equal(raw("mc-index"), "{garbage", "the damaged text may only be replaced after it was kept");
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "migration"]);
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"), "the repair did not happen, so it must not be reported");
  assert.equal(core.State.recovery, null); assert.deepEqual(storedIds(), []);
  assert.deepEqual(legacyAll(), before);
  // changing profiles must not write anything either
  assert.equal(await core.createProfile("DELTA"), false); assert.equal((await core.switchTo(B)).ok, false);
  assert.equal(raw("mc-index"), "{garbage"); assert.deepEqual(storedIds(), []);
  faults.write = null; await core.startStorage();
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.ok((await core.recoveryCopies()).some(c => c.id === "index" && c.kind === "damaged-index" && copyText(c.key) === "{garbage"));
});

test("TC-REC-054 MC-HF-R03 a reconstructed index that cannot be persisted is reported as failed, never as rebuilt; profiles stay intact; the next load repairs it", async () => {
  // MC-DATA-01 adaptation: the migration is written (step 1) but the transaction that verifies it and marks it complete fails (step 2): the
  // migration is reported as failed, never as complete; the next start runs it again from the beginning and completes it.
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-a", ids: ["legacy-a"] })); const before = legacyAll();
  faults.commit = (stores, mode) => (mode === "readwrite" && stores.length === 2 && stores.includes("profiles") && stores.includes("meta") ? "QuotaExceededError" : null);
  await core.startStorage();
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "migration"]);
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"));
  assert.equal(meta("schema")?.migration?.state, "written", "written but not verified: not complete");
  assert.deepEqual(legacyAll(), before);
  faults.commit = null; await core.startStorage();
  assert.equal(meta("schema").migration.state, "complete");
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.ok(core.State.notices.some(n => n.code === "index-rebuilt"));
  assert.deepEqual(migratedAll(), before);
});

test("TC-REC-055 MC-HF-R03 the index is verified after it was written: a write the browser did not keep as written is reported", async () => {
  // MC-DATA-01 adaptation: the migration's independent verification (step 2) finds a migrated record that is not what was written.
  const { A, B, C } = await legacyThree("[]"); const before = legacyAll();
  faults.afterCommit = (stores, mode) => {
    if (mode !== "readwrite" || !stores.includes("recovery") || !stores.includes("meta")) return;   // the migration's write transaction
    const r = storedRecord(A); poke("moneycompass", "profiles", A, { ...r, text: r.text.slice(0, r.text.length - 4) }); faults.afterCommit = null;
  };
  await core.startStorage();
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "migration"]);
  assert.match(core.State.storage.detail, /verification-failed/);
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"));
  assert.notEqual(meta("schema")?.migration?.state, "complete");
  await core.startStorage(); assert.deepEqual(reachable(), [A, B, C].sort()); assert.deepEqual(migratedAll(), before);
});

test("TC-REC-056 MC-HF-R03 enumeration that fails now: with a usable index nothing is rebuilt, written or lost; the next load completes the check", async () => {
  // MC-DATA-01 adaptation: before the migration, records that cannot be listed stop the migration (nothing written, nothing decided); after the
  // migration, listing the legacy keys is not needed at all and a failure there changes nothing.
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-a", ids: ["legacy-a", "legacy-b"] })); const before = legacyAll(), indexBefore = raw("mc-index");
  failEnumeration(true); await core.startStorage(); failEnumeration(false);
  assert.deepEqual([core.State.storage.state, core.State.storage.reason], ["failed", "migration"]); assert.equal(core.State.recovery, null);
  assert.equal(raw("mc-index"), indexBefore, "an index that could not be checked is not rewritten");
  assert.deepEqual(legacyAll(), before); assert.deepEqual(storedIds(), []);
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"));
  await core.startStorage(); assert.deepEqual(reachable(), [A, B, C].sort());
  failEnumeration(true); await core.startStorage(); failEnumeration(false);
  assert.equal(core.State.id, A); assert.equal(core.State.recovery, null); assert.deepEqual(reachable(), [A, B, C].sort());
  assert.deepEqual(migratedAll(), before);
});

test("TC-REC-057 MC-HF-R03 changing profiles repairs an incomplete index first, so the written index lists every valid profile", async () => {
  const { A, B, C } = await legacyThree(JSON.stringify({ current: "legacy-a", ids: ["legacy-a"] }));
  await core.startStorage();
  assert.equal((await core.switchTo(B)).ok, true);
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.equal(core.State.id, B);
});

// ---------------------------------------------------------------- MC-HF-R04: the replacement target is re-read, and the copy is of what is really there

const startRecovery = async () => { const id = await seed("TARGET", "t1"), bad = stored(id).slice(0, 40); setStored(id, bad); await core.startStorage(); assert.equal(core.State.recovery?.kind, "unreadable"); return { id, bad }; };

test("TC-REC-058 MC-HF-R04 the stored text changes (still unreadable) after recovery began: the replacement is refused and the NEW text is not overwritten", async () => {
  const { id } = await startRecovery(); const other = "{\"changed\": by another tab";
  setStored(id, other);
  const r = await core.startEmptyProfile();
  assert.deepEqual([r.ok, r.error], [false, "target-changed"]);
  assert.equal(stored(id), other, "bytes that appeared after recovery began must survive");
  assert.deepEqual(recoveryRecords(), [], "nothing is replaced, so no copy is needed");
  assert.ok(core.State.recovery, "still in recovery"); assert.equal(core.State.recovery.raw, other, "recovery now shows what is really stored");
});

test("TC-REC-059 MC-HF-R04 the target became readable again after recovery began: not overwritten", async () => {
  const { id } = await startRecovery();
  const good = JSON.stringify(profile("RESTORED-BY-ANOTHER-TAB", d => { d.Expenses = [exp("fixed")]; })); setStored(id, good);
  const r = await core.replaceData(profile("FROM-FILE"));
  assert.deepEqual([r.ok, r.error], [false, "target-changed"]);
  assert.equal(stored(id), good); assert.equal(core.State.recovery.raw, good); assert.equal(core.State.id, id);
});

test("TC-REC-060 MC-HF-R04 the target can no longer be read at all (storage refuses) after recovery began: nothing is replaced", async () => {
  // MC-DATA-01 adaptation: the target is re-read INSIDE the replacement transaction; when the browser refuses, the transaction does not
  // complete and nothing is replaced (error "write": the transaction did not complete, formerly "storage").
  const { id, bad } = await startRecovery();
  failCommits("profiles", "UnknownError");
  const r = await core.startEmptyProfile();
  failCommits(null);
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(stored(id), bad); assert.deepEqual(recoveryRecords(), []);
  assert.equal((await core.startEmptyProfile()).ok, true, "once the browser answers again the user can go on");
});

test("TC-REC-061 MC-HF-R04 the read fails right before the replacement (after the copy was made): nothing is replaced and the copy stays", async () => {
  // MC-DATA-01 adaptation: copy and replacement are one transaction: a failure after the copy request aborts both (stronger than "the copy stays").
  const { id, bad } = await startRecovery();
  faults.write = store => (store === "profiles" ? "UnknownError" : null);   // the copy request succeeds, the next step of the transaction fails
  const r = await core.startEmptyProfile();
  faults.write = null;
  assert.equal(r.ok, false); assert.equal(r.error, "write");
  assert.equal(stored(id), bad, "no replacement without a confirmed unchanged target");
  assert.ok(recoveryRecords().every(c => c.text === bad), "any copy that was made holds exactly the original text");
  assert.deepEqual(recoveryRecords(), [], "all or nothing: the aborted transaction leaves no copy either");
  assert.equal(core.State.recovery?.kind, "unreadable");
});

test("TC-REC-062 MC-HF-R04 a replacement from a recovery state copies the text that is ACTUALLY stored, byte for byte", async () => {
  const { id, bad } = await startRecovery();
  const r = await core.startEmptyProfile();
  assert.equal(r.ok, true); assert.equal(copyText(r.copy), bad); assert.equal(copyRec(r.copy).profileId, id);
  assert.equal(JSON.parse(stored(id)).Expenses.length, 0); assert.equal(core.State.recovery, null);
});

test("TC-REC-063 MC-HF-R04 the record vanished after recovery began: the text recovery was showing is still kept as a copy before the replacement", async () => {
  // MC-DATA-01 adaptation: the replacement is refused as "target changed" when the record vanished (it is no longer what the user decided
  // about); the property kept is that the unreadable text the user was shown is not lost.
  const { id, bad } = await startRecovery();
  removeStored(id);
  await core.startEmptyProfile();
  assert.ok(recoveryRecords().some(c => c.text === bad), "the unreadable text the user was shown must not be lost");
});

test("TC-REC-064 MC-HF-R04 the recovery copy could not be created in recovery: nothing replaced, recovery state and stored text unchanged", async () => {
  // MC-DATA-01 adaptation: the copy is part of the replacement transaction: its failure aborts all of it (error "write", formerly "recovery-copy").
  const { id, bad } = await startRecovery();
  faults.write = store => (store === "recovery" ? "QuotaExceededError" : null);
  const r = await core.startEmptyProfile();
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(stored(id), bad); assert.equal(core.State.recovery.kind, "unreadable");
});

test("TC-REC-065 MC-HF-R04 a copy that was not stored as written is detected: nothing is replaced and no wrong copy is left behind", async () => {
  // MC-DATA-01 adaptation: an IndexedDB value is stored as given (structured clone, no string re-encoding), so the localStorage failure mode of a
  // copy "not kept as written" becomes: the copy cannot be stored -> nothing replaced, no copy left; and a copy that IS stored is exact.
  const id = await seed("COPYBAD", "c1"), before = stored(id);
  faults.write = store => (store === "recovery" ? "QuotaExceededError" : null);
  const r = await core.replaceData(profile("X"));
  faults.write = null;
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(stored(id), before); assert.deepEqual(recoveryRecords(), []);
  const ok = await core.replaceData(profile("X"));
  assert.equal(ok.ok, true); assert.equal(copyText(ok.copy), before, "the copy holds the replaced text byte for byte");
});

test("TC-REC-066 MC-HF-R04 write failure and verification failure are rolled back and reported as such; the verified copy remains", async () => {
  // MC-DATA-01 adaptation: a write failure aborts the one transaction (nothing to roll back, no copy); a verification failure keeps the copy of the
  // previous data (written in the same transaction) and pauses saving (recovery "changed") instead of writing again.
  const id = await seed("ROLL", "c1"), before = stored(id);
  const newText = JSON.stringify(core.normalise(profile("X")));
  faults.write = (store, value) => (store === "profiles" && value?.text === newText ? "QuotaExceededError" : null);
  let r = await core.replaceData(profile("X")); faults.write = null;
  assert.deepEqual([r.ok, r.error, r.rolledBack], [false, "write", true]); assert.equal(stored(id), before); assert.deepEqual(recoveryRecords(), []);
  truncateAfterCommit(id, t => t.includes("SYNTH income"));
  r = await core.replaceData(profile("X"));
  assert.deepEqual([r.ok, r.error], [false, "verify"]); assert.equal(copyText(r.copy), before);
  assert.equal(core.State.recovery?.kind, "changed");
});

test("TC-REC-067 MC-HF-R04 when the rollback itself fails the result says so, recovery is entered with what is really stored, and the verified copy remains available", async () => {
  // MC-DATA-01 adaptation: there is no rollback write any more; the equivalent end state is the verification failure: the copy of the original
  // representation is kept, recovery is entered with what is really stored, and nothing further is written.
  const { id, bad: before } = await startRecovery();
  truncateAfterCommit(id, t => t.includes("SYNTH income"));     // the browser keeps the replacement truncated
  const r = await core.replaceData(profile("X"));
  assert.deepEqual([r.ok, r.error], [false, "verify"]);
  assert.equal(copyText(r.copy), before, "the safety copy holds the original representation exactly");
  assert.ok(core.State.recovery, "what is stored is no longer known to be right: writing stops");
  assert.notEqual(stored(id), before); assert.equal(core.State.recovery.raw, stored(id));
  const bad = stored(id); assert.equal(await core.save(), false); assert.equal(stored(id), bad, "no further writes over the damaged text");
  assert.ok((await core.recoveryCopies()).some(c => c.key === r.copy));
});

test("TC-REC-068 MC-HF-R04 recovery copies made within the same millisecond get different keys and never replace one another", async () => {
  const id = await seed("SAMEMS", "c1"); const realNow = Date.now; Date.now = () => 1_800_000_000_000;
  try {
    const a = await core.replaceData(profile("ONE", d => { d.Expenses = [exp("one")]; }));
    const b = await core.replaceData(profile("TWO", d => { d.Expenses = [exp("two")]; }));
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.notEqual(a.copy, b.copy, "two copies must not share a key");
    assert.ok(copyText(a.copy).includes("SYNTH-c1")); assert.ok(copyText(b.copy).includes("SYNTH-one"));
    // MC-DATA-01 adaptation: the "id:time:kind" key shape -> the same facts as fields of the recovery record
    const c = copyRec(b.copy); assert.deepEqual([c.profileId, c.at, c.reason], [id, 1_800_000_000_000, "replaced"]);
    assert.equal((await core.recoveryCopies()).filter(x => x.id === id).length, 2);
  } finally { Date.now = realNow; }
});

test("TC-REC-069 MC-HF-R04 the authorised paths still work: restore into an unreadable profile, restore a copy, keep what is on the screen", async () => {
  const { id, bad } = await startRecovery();
  const r = await core.replaceData(profile("RESTORED", d => { d.Expenses = [exp("back")]; })); assert.equal(r.ok, true); assert.equal(copyText(r.copy), bad);
  const again = await core.replaceData(profile("LATER", d => { d.Expenses = [exp("later")]; })); assert.equal(again.ok, true);
  const back = await core.restoreFromCopy(again.copy); assert.equal(back.ok, true);
  assert.deepEqual(JSON.parse(stored(id)).Expenses.map(e => e.Id), ["back"]); assert.equal(core.State.id, id);
  setStored(id, "{oops"); core.State.data.Expenses.push(exp("screen"));
  core.State.data.Expenses = [exp("screen")]; assert.equal(await core.save(), false);
  // MC-DATA-01 adaptation: the "changed" recovery -> the save conflict (damaged stored data found by the revision check)
  assert.ok(core.State.conflict?.conflicts.includes("stored data is damaged"));
  const keep = await core.keepScreenData(); assert.equal(keep.ok, true); assert.equal(copyText(keep.copy), "{oops");
});

// ---------------------------------------------------------------- additional safety review: the file password

import * as crypt from "../../docs/app/js/crypt.js";

test("TC-REC-070 additional (file password) the file password is stored for the profile it was set for, even if another profile is current when the key derivation ends", async () => {
  const A = await seed("PW-A", "a1"); await core.createProfile("PW-B"); const B = core.State.id; await core.switchTo(A);
  let open, entered; const gate = new Promise(r => open = r), hit = new Promise(r => entered = r);
  const real = crypto.subtle.deriveKey.bind(crypto.subtle);
  crypto.subtle.deriveKey = async (...a) => { entered(); await gate; return real(...a); };
  try {
    const pending = crypt.setFilePassword("synthetic-password-1");
    await hit; assert.equal((await core.switchTo(B)).ok, true); open();   // the user switches profile while the (slow) derivation runs
    assert.equal(await pending, true);
  } finally { delete crypto.subtle.deriveKey; }
  assert.equal(crypt.fileProtected(A), true, "the password belongs to profile A");
  assert.equal(crypt.fileProtected(B), false, "profile B must not become protected by a password that was set for A");
});

test("TC-REC-071 additional (file password) a file password that the browser could not store is reported as failed, never as protected", async () => {
  // MC-DATA-01 adaptation: the password protection is stored as a check record "mc-fileprot:<id>" (DATA-008: no key is stored any more);
  // the guard refuses writes of both the new record and the legacy "mc-filekey:<id>".
  const A = await seed("PW-FAIL", "a1"), protKeys = k => k.startsWith("mc-filekey:") || k.startsWith("mc-fileprot:");
  guardWrites(protKeys);
  assert.equal(await crypt.setFilePassword("synthetic-password-2"), false);
  guardWrites(null);
  assert.equal(crypt.fileProtected(A), false);
  assert.equal(await crypt.setFilePassword("synthetic-password-2"), true); assert.equal(crypt.fileProtected(A), true);
  guardWrites(protKeys); // (removal never needs a write)
  assert.equal(crypt.removeFilePassword(), true); assert.equal(crypt.fileProtected(A), false);
});

test("TC-REC-072 additional (file password) setting or removing the file password tells the automatic backup to write the file again", async () => {
  await seed("PW-EVENT", "a1"); events.length = 0;
  await crypt.setFilePassword("synthetic-password-3"); assert.ok(events.includes("mc-filekey"), "setting the password");
  events.length = 0; crypt.removeFilePassword(); assert.ok(events.includes("mc-filekey"), "removing the password");
});
