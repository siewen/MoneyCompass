// MC-DATA-HF-01 Rev2 (independent review corrections MC-HF-R01 … R04): deterministic regression tests, Node, no browser.
// Production modules are imported unmodified; localStorage is the test double of tests/helpers/node-env.mjs (failure injection).
// Synthetic data only. Every test here was first run against commit 00e5129 (Rev1) to show the defect, then against the correction.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage, guardWrites, guardReads, failEnumeration, failWrites, mutateWrites, raw, setRaw, rawKeys } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";

const exp = (id, d = id) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-" + d, Essential: true });
const events = [];
globalThis.dispatchEvent = e => { events.push(e.type); return true; };
beforeEach(() => { resetStorage(); events.length = 0; core.loadCurrent(); });

const key = id => "mc-p:" + id;
const copies = () => rawKeys().filter(k => k.startsWith("mc-recovery:"));
const snapshotAll = () => Object.fromEntries(rawKeys().filter(k => k.startsWith("mc-p:")).map(k => [k, raw(k)]));
const seed = (name, ...ids) => { core.State.data.Settings.ProfileName = name; core.State.data.Expenses = ids.map(i => exp(i)); core.save(); return core.State.id; };
/** A valid profile as a plain object, with some of its parts changed. */
const profile = (name, mutate) => { const d = core.newData(); d.Settings.ProfileName = name; d.Incomes = [{ Id: "i1", Name: "SYNTH income", Amount: 100 }]; d.Expenses = [exp("e1")]; d.Holdings = [{ Id: "h1", Name: "SYNTH", Amount: 7, History: [] }]; mutate?.(d); return d; };
/** Store `d` as the record of a new profile (a second, third … profile registered in the index). */
const addStored = (name, mutate) => { const before = core.State.id; core.createProfile(name); const id = core.State.id; setRaw(key(id), JSON.stringify(profile(name, mutate))); core.switchTo(before); return id; };
const threeProfiles = () => { const A = seed("ALPHA", "a1"); const B = addStored("BETA"), C = addStored("GAMMA"); core.loadCurrent(); return { A, B, C, before: snapshotAll() }; };
const reachable = () => core.profiles().map(p => p.id).sort();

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

test("TC-REC-037 MC-HF-R01 a partially malformed stored profile is not loaded as an empty one: byte-identical through start-up, edits, saves and reload", () => {
  for (const [name, how] of Object.entries(MALFORMED)) {
    resetStorage(); events.length = 0; core.loadCurrent();
    const id = core.State.id, text = malformedText(how);
    setRaw(key(id), text); core.loadCurrent();
    assert.equal(core.State.recovery?.kind, "invalid", name);
    core.lang(); core.State.data.Settings.Currency = "EUR";
    assert.equal(core.save(), false, name); assert.equal(core.saveQuiet(), false, name);
    core.loadCurrent();
    assert.equal(raw(key(id)), text, "the stored bytes were changed: " + name);
    assert.deepEqual(copies(), [], "loading must not write copies: " + name);
  }
});

test("TC-REC-038 MC-HF-R01 a profile that becomes malformed after start-up is not overwritten by the next save (every kind)", () => {
  for (const [name, how] of Object.entries(MALFORMED)) {
    resetStorage(); events.length = 0; core.loadCurrent();
    const id = seed("LIVE", "l1"), text = malformedText(how); events.length = 0;
    setRaw(key(id), text);                                       // another tab / a crash / manual editing
    core.State.data.Expenses.push(exp("l2"));
    assert.equal(core.save(), false, name);
    assert.equal(raw(key(id)), text, "overwritten: " + name);
    assert.equal(core.State.recovery?.kind, "changed", name);
    assert.ok(events.includes("mc-recovery"), name);
    assert.ok(!events.includes("mc-saved"), "no success event: " + name);
  }
});

test("TC-REC-039 MC-HF-R01 index reconstruction does not register a partially malformed record, leaves its bytes alone and reports it", () => {
  const { A, B, C } = threeProfiles();
  const text = malformedText(MALFORMED["valid Expenses, Holdings is a string"]); setRaw(key(C), text);
  setRaw("mc-index", "{garbage"); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B].sort(), "the malformed record must not be registered as a profile");
  assert.equal(raw(key(C)), text);
  assert.deepEqual(core.State.notices.find(n => n.code === "unreadable-profiles")?.ids, [C]);
  assert.equal(core.State.recovery, null);
  assert.equal(JSON.parse(raw("mc-index")).ids.includes(C), false);
});

test("TC-REC-040 MC-HF-R01 a malformed recovery copy is not offered and not restored; the stored data is untouched", () => {
  const id = seed("CURRENT", "c1"), before = raw(key(id));
  const bad = malformedText(MALFORMED["Loans is a number"]), k = `mc-recovery:${id}:${Date.now()}:replaced`;
  setRaw(k, bad);
  assert.equal(core.recoveryCopyData(k), null);
  const r = core.restoreFromCopy(k);
  assert.deepEqual([r.ok, r.error], [false, "unreadable-copy"]);
  assert.equal(raw(key(id)), before); assert.equal(raw(k), bad); assert.equal(core.State.recovery, null);
});

test("TC-REC-041 MC-HF-R01 replaceData validates its own input: malformed data passed directly is refused before anything is touched", () => {
  const id = seed("CURRENT", "c1"), before = raw(key(id));
  for (const [name, how] of Object.entries(MALFORMED)) {
    const r = core.replaceData(JSON.parse(malformedText(how)));
    assert.deepEqual([r.ok, r.error], [false, "invalid"], name);
  }
  for (const nothing of [null, undefined, 5, "x", [], {}, { Settings: {} }]) assert.equal(core.replaceData(nothing).ok, false);
  assert.equal(raw(key(id)), before); assert.deepEqual(copies(), [], "refusing the input must not leave copies behind");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"]);
});

test("TC-REC-042 MC-HF-R01 legacy profiles with legitimately absent optional collections load, save and restore normally", () => {
  const id = core.State.id;
  const legacy = { Settings: { ProfileName: "LEGACY" }, Incomes: [{ Id: "i", Name: "SYNTH", Amount: 1 }], Expenses: [exp("x")] };   // no Holdings, Loans, Goals, Offers … at all
  setRaw(key(id), JSON.stringify(legacy)); core.loadCurrent();
  assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["x"]);
  assert.equal(core.State.data.Loans.length, 0, "absent collections become empty ones in memory");
  core.State.data.Expenses.push(exp("y")); assert.equal(core.save(), true);
  const r = core.replaceData(legacy); assert.equal(r.ok, true);
});

// ---------------------------------------------------------------- MC-HF-R02: a storage read that fails never authorises a write

test("TC-REC-043 MC-HF-R02 reads fail after a valid load, writes still work: the save is refused, bytes unchanged, failure reported, no success event", () => {
  const id = seed("READFAIL", "r1"), k = key(id), before = raw(k);
  events.length = 0; core.State.data.Expenses.push(exp("r2"));
  guardReads(x => x === k);
  assert.equal(core.save(), false);
  assert.equal(core.saveQuiet(), false);
  guardReads(null);
  assert.equal(raw(k), before, "a failed read must not authorise a write");
  assert.equal(core.lastSaveFailed(), true, "the failure must be visible to the interface");
  assert.ok(events.includes("mc-save-refused"), "the refusal must be announced");
  assert.ok(!events.includes("mc-saved"), "a refused save must not announce success");
  assert.equal(core.State.recovery, null, "a read that fails now may work next time: this is not a permanent recovery state");
  assert.equal(core.save(), true, "when the browser answers again, saving works");
  assert.deepEqual(JSON.parse(raw(k)).Expenses.map(e => e.Id), ["r1", "r2"]);
  assert.equal(core.lastSaveFailed(), false); assert.ok(events.includes("mc-saved"));
});

test("TC-REC-044 MC-HF-R02 storage that could not be read at start-up and is readable and writable later: the empty in-memory fallback does not overwrite existing data", () => {
  const id = seed("EXISTING", "x1", "x2"), k = key(id), before = raw(k), indexBefore = raw("mc-index");
  guardReads(x => x === k); guardWrites(() => true);                // the record cannot be read and nothing can be written at start-up
  core.loadCurrent();
  assert.ok(core.State.notices.some(n => n.code === "storage-unavailable"));
  assert.equal(core.State.id, id); assert.deepEqual(core.State.data.Expenses, []);
  guardReads(null); guardWrites(null);                              // the browser recovers
  core.State.data.Settings.Currency = "EUR";
  assert.equal(core.save(), false, "the fallback must not be written over what is stored");
  assert.equal(core.saveQuiet(), false);
  assert.equal(raw(k), before); assert.equal(raw("mc-index"), indexBefore);
  assert.ok(core.State.recovery, "the user must be told: reloading is the way back to the stored data");
  core.loadCurrent();
  assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["x1", "x2"]);
});

test("TC-REC-045 MC-HF-R02 the index and the record both unreadable at start-up, later readable: existing profiles are not overwritten or orphaned", () => {
  const { A, B, C, before } = threeProfiles(); const indexBefore = raw("mc-index");
  guardReads(() => true); guardWrites(() => true);
  core.loadCurrent();
  assert.ok(core.State.notices.some(n => n.code === "storage-unavailable"));
  guardReads(null); guardWrites(null);
  core.State.data.Expenses.push(exp("memory"));
  core.save();
  assert.deepEqual(Object.fromEntries(Object.entries(snapshotAll()).filter(([k]) => [A, B, C].some(i => key(i) === k))), before, "no existing profile may change");
  assert.equal(raw("mc-index"), indexBefore);
  core.loadCurrent(); assert.deepEqual(reachable().filter(i => [A, B, C].includes(i)), [A, B, C].sort());
});

test("TC-REC-046 MC-HF-R02 a failed write is not announced as saved", () => {
  const id = seed("NOSUCCESS", "s1"), before = raw(key(id));
  events.length = 0; core.State.data.Expenses.push(exp("s2"));
  failWrites(true);
  assert.equal(core.save(), false); assert.equal(core.lastSaveFailed(), true);
  failWrites(false);
  assert.ok(!events.includes("mc-saved"), "mc-saved means the data is stored; it must not fire after a failed write");
  assert.equal(raw(key(id)), before);
});

test("TC-REC-047 MC-HF-R02 a profile that was missing at start-up but has appeared since is not overwritten by the empty one in memory", () => {
  const id = seed("LATE", "z1"), k = key(id), text = raw(k);
  globalThis.localStorage.removeItem(k); core.loadCurrent();       // missing at start-up: nothing to protect
  assert.equal(core.State.recovery, null);
  setRaw(k, text);                                                  // …and another tab stores a profile under that id before the first save here
  core.State.data.Settings.Currency = "EUR";
  assert.equal(core.save(), false); assert.equal(raw(k), text);
  assert.ok(core.State.recovery);
});

// ---------------------------------------------------------------- MC-HF-R03: the profile list is checked against the stored records

test("TC-REC-048 MC-HF-R03 the current profile is listed but its record is missing while other valid profiles exist: one of those is opened, no empty profile is registered", () => {
  const { A, B, C, before } = threeProfiles();
  core.switchTo(B); globalThis.localStorage.removeItem(key(B)); delete before[key(B)];
  core.loadCurrent();
  assert.ok([A, C].includes(core.State.id), "a stored profile must be opened, not an empty replacement of the missing one");
  assert.equal(core.State.recovery, null);
  assert.deepEqual(reachable(), [A, C].sort(), "the stale entry is removed, the valid profiles are kept");
  assert.equal(raw(key(B)), null, "no empty record may be created for the missing profile");
  assert.deepEqual(snapshotAll(), before, "valid records must be byte-identical");
  core.lang(); core.save();
  assert.equal(raw(key(B)), null, "saving must not bring the missing profile back as an empty one");
  assert.ok(core.State.notices.some(n => n.code === "index-stale"), "the user is told that an entry of the list pointed to nothing");
});

test("TC-REC-049 MC-HF-R03 a valid index that omits another valid stored profile registers it; ids and bytes stay stable", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", JSON.stringify({ current: A, ids: [A, B] })); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.equal(core.State.id, A);
  assert.deepEqual(snapshotAll(), before);
  assert.deepEqual(JSON.parse(raw("mc-index")).ids.slice(0, 2), [A, B], "ids already listed keep their place");
});

test("TC-REC-050 MC-HF-R03 stale ids that point to no record are removed; listed profiles that exist are kept even when unreadable", () => {
  const { A, B, C, before } = threeProfiles();
  const bad = raw(key(C)).slice(0, 30); setRaw(key(C), bad); before[key(C)] = bad;
  setRaw("mc-index", JSON.stringify({ current: A, ids: [A, "ghost-1", B, C, "ghost-2"] })); core.loadCurrent();
  assert.deepEqual(JSON.parse(raw("mc-index")).ids, [A, B, C], "unreadable-but-present is not stale; ghosts are");
  assert.deepEqual(snapshotAll(), before);
});

test("TC-REC-051 MC-HF-R03 a lone listed profile whose record is missing keeps its id (nothing else to open); the first save creates it", () => {
  const id = core.State.id; globalThis.localStorage.removeItem(key(id));
  core.loadCurrent();
  assert.equal(core.State.id, id); assert.equal(core.State.recovery, null); assert.deepEqual(core.profiles().map(p => p.id), [id]);
  assert.equal(core.save(), true); assert.ok(raw(key(id)));
});

test("TC-REC-052 MC-HF-R03 a mixture of valid, malformed and unreadable records with an incomplete index: only valid ones are registered, nothing is touched", () => {
  const { A, B, C } = threeProfiles();
  const D = addStored("DELTA"), E = addStored("ECHO"), F = addStored("FOXTROT");
  const textD = malformedText(MALFORMED["Goals is an object"]), textE = raw(key(E)).slice(0, 20); setRaw(key(D), textD); setRaw(key(E), textE);
  setRaw("mc-index", JSON.stringify({ current: A, ids: [A, B] })); const before = snapshotAll();
  core.loadCurrent();
  assert.deepEqual(reachable(), [A, B, C, F].sort());
  assert.deepEqual(snapshotAll(), before);
  assert.deepEqual(core.State.notices.find(n => n.code === "unreadable-profiles").ids.sort(), [D, E].sort());
});

test("TC-REC-053 MC-HF-R03 a damaged index whose recovery copy cannot be kept is NOT overwritten; profiles stay reachable; nothing claims success", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", "{garbage"); guardWrites(k => k.startsWith("mc-recovery:"));
  core.loadCurrent();
  assert.equal(raw("mc-index"), "{garbage", "the damaged text may only be replaced after it was kept");
  assert.ok(core.State.notices.some(n => n.code === "index-copy-failed"));
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"), "the repair did not happen, so it must not be reported");
  assert.ok([A, B, C].includes(core.State.id)); assert.equal(core.State.recovery, null);
  assert.deepEqual(snapshotAll(), before);
  // changing profiles must not write a one-profile index over the damaged text either
  assert.equal(core.createProfile("DELTA"), false); assert.equal(core.switchTo(B), false);
  assert.equal(raw("mc-index"), "{garbage");
  guardWrites(null); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.ok(core.recoveryCopies().some(c => c.id === "index" && c.kind === "damaged" && raw(c.key) === "{garbage"));
});

test("TC-REC-054 MC-HF-R03 a reconstructed index that cannot be persisted is reported as failed, never as rebuilt; profiles stay intact; the next load repairs it", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", JSON.stringify({ current: A, ids: [A] })); guardWrites(k => k === "mc-index");
  core.loadCurrent();
  assert.ok(core.State.notices.some(n => n.code === "index-write-failed"));
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"));
  assert.deepEqual(snapshotAll(), before);
  guardWrites(null); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.ok(core.State.notices.some(n => n.code === "index-rebuilt"));
});

test("TC-REC-055 MC-HF-R03 the index is verified after it was written: a write the browser did not keep as written is reported", () => {
  const { A, B, C } = threeProfiles();
  setRaw("mc-index", "[]");
  mutateWrites((k, v) => k === "mc-index" ? v.slice(0, v.length - 4) : v);
  core.loadCurrent();
  assert.ok(core.State.notices.some(n => n.code === "index-write-failed"));
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"));
  mutateWrites(null); core.loadCurrent(); assert.deepEqual(reachable(), [A, B, C].sort());
});

test("TC-REC-056 MC-HF-R03 enumeration that fails now: with a usable index nothing is rebuilt, written or lost; the next load completes the check", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", JSON.stringify({ current: A, ids: [A, B] })); const indexBefore = raw("mc-index");
  failEnumeration(true); core.loadCurrent(); failEnumeration(false);
  assert.equal(core.State.id, A); assert.equal(core.State.recovery, null);
  assert.equal(raw("mc-index"), indexBefore, "an index that could not be checked is not rewritten");
  assert.deepEqual(snapshotAll(), before);
  assert.ok(!core.State.notices.some(n => n.code === "index-rebuilt"));
  core.loadCurrent(); assert.deepEqual(reachable(), [A, B, C].sort());
});

test("TC-REC-057 MC-HF-R03 changing profiles repairs an incomplete index first, so the written index lists every valid profile", () => {
  const { A, B, C } = threeProfiles();
  setRaw("mc-index", JSON.stringify({ current: A, ids: [A] }));
  assert.equal(core.switchTo(B), true);
  assert.deepEqual(reachable(), [A, B, C].sort()); assert.equal(core.State.id, B);
});

// ---------------------------------------------------------------- MC-HF-R04: the replacement target is re-read, and the copy is of what is really there

const startRecovery = () => { const id = seed("TARGET", "t1"), bad = raw(key(id)).slice(0, 40); setRaw(key(id), bad); core.loadCurrent(); assert.equal(core.State.recovery?.kind, "unreadable"); return { id, k: key(id), bad }; };

test("TC-REC-058 MC-HF-R04 the stored text changes (still unreadable) after recovery began: the replacement is refused and the NEW text is not overwritten", () => {
  const { k } = startRecovery(); const other = "{\"changed\": by another tab";
  setRaw(k, other);
  const r = core.startEmptyProfile();
  assert.deepEqual([r.ok, r.error], [false, "target-changed"]);
  assert.equal(raw(k), other, "bytes that appeared after recovery began must survive");
  assert.deepEqual(copies(), [], "nothing is replaced, so no copy is needed");
  assert.ok(core.State.recovery, "still in recovery"); assert.equal(core.State.recovery.raw, other, "recovery now shows what is really stored");
});

test("TC-REC-059 MC-HF-R04 the target became readable again after recovery began: not overwritten", () => {
  const { id, k } = startRecovery();
  const good = JSON.stringify(profile("RESTORED-BY-ANOTHER-TAB", d => { d.Expenses = [exp("fixed")]; })); setRaw(k, good);
  const r = core.replaceData(profile("FROM-FILE"));
  assert.deepEqual([r.ok, r.error], [false, "target-changed"]);
  assert.equal(raw(k), good); assert.equal(core.State.recovery.raw, good); assert.equal(core.State.id, id);
});

test("TC-REC-060 MC-HF-R04 the target can no longer be read at all (storage refuses) after recovery began: nothing is replaced", () => {
  const { k, bad } = startRecovery();
  guardReads(x => x === k);
  const r = core.startEmptyProfile();
  guardReads(null);
  assert.deepEqual([r.ok, r.error], [false, "storage"]);
  assert.equal(raw(k), bad); assert.deepEqual(copies(), []);
  assert.equal(core.startEmptyProfile().ok, true, "once the browser answers again the user can go on");
});

test("TC-REC-061 MC-HF-R04 the read fails right before the replacement (after the copy was made): nothing is replaced and the copy stays", () => {
  const { k, bad } = startRecovery();
  let n = 0; guardReads(x => x === k && n++ >= 1);                  // the first read of the target works, every later one fails
  const r = core.startEmptyProfile();
  guardReads(null);
  assert.equal(r.ok, false); assert.ok(["storage", "target-changed"].includes(r.error), r.error);
  assert.equal(raw(k), bad, "no replacement without a confirmed unchanged target");
  assert.ok(copies().every(c => raw(c) === bad), "any copy that was made holds exactly the original text");
});

test("TC-REC-062 MC-HF-R04 a replacement from a recovery state copies the text that is ACTUALLY stored, byte for byte", () => {
  const { id, k, bad } = startRecovery();
  const r = core.startEmptyProfile();
  assert.equal(r.ok, true); assert.equal(raw(r.copy), bad); assert.ok(r.copy.startsWith(`mc-recovery:${id}:`));
  assert.equal(JSON.parse(raw(k)).Expenses.length, 0); assert.equal(core.State.recovery, null);
});

test("TC-REC-063 MC-HF-R04 the record vanished after recovery began: the text recovery was showing is still kept as a copy before the replacement", () => {
  const { k, bad } = startRecovery();
  globalThis.localStorage.removeItem(k);
  const r = core.startEmptyProfile();
  assert.equal(r.ok, true); assert.equal(raw(r.copy), bad, "the unreadable text the user was shown must not be lost");
});

test("TC-REC-064 MC-HF-R04 the recovery copy could not be created in recovery: nothing replaced, recovery state and stored text unchanged", () => {
  const { k, bad } = startRecovery();
  guardWrites(x => x.startsWith("mc-recovery:"));
  const r = core.startEmptyProfile();
  assert.deepEqual([r.ok, r.error], [false, "recovery-copy"]);
  assert.equal(raw(k), bad); assert.equal(core.State.recovery.kind, "unreadable");
});

test("TC-REC-065 MC-HF-R04 a copy that was not stored as written is detected: nothing is replaced and no wrong copy is left behind", () => {
  const id = seed("COPYBAD", "c1"), before = raw(key(id));
  mutateWrites((k, v) => k.startsWith("mc-recovery:") ? v.slice(0, v.length - 3) : v);
  const r = core.replaceData(profile("X"));
  mutateWrites(null);
  assert.deepEqual([r.ok, r.error], [false, "recovery-copy"]);
  assert.equal(raw(key(id)), before); assert.deepEqual(copies(), []);
});

test("TC-REC-066 MC-HF-R04 write failure and verification failure are rolled back and reported as such; the verified copy remains", () => {
  const id = seed("ROLL", "c1"), k = key(id), before = raw(k);
  const newText = JSON.stringify(core.normalise(profile("X")));
  guardWrites((x, v) => x === k && v === newText);
  let r = core.replaceData(profile("X")); guardWrites(null);
  assert.deepEqual([r.ok, r.error, r.rolledBack], [false, "write", true]); assert.equal(raw(k), before); assert.equal(raw(r.copy), before);
  mutateWrites((x, v) => x === k && v.includes("SYNTH-e1") ? v.slice(0, v.length - 5) : v);
  r = core.replaceData(profile("X")); mutateWrites(null);
  assert.deepEqual([r.ok, r.error, r.rolledBack], [false, "verify", true]); assert.equal(raw(k), before); assert.equal(raw(r.copy), before);
});

test("TC-REC-067 MC-HF-R04 when the rollback itself fails the result says so, recovery is entered with what is really stored, and the verified copy remains available", () => {
  const { k, bad: before } = startRecovery();
  mutateWrites((x, v) => x === k ? v.slice(0, v.length - 5) : v);      // the browser keeps every write of this record truncated: the replacement AND the put-back
  const r = core.replaceData(profile("X"));
  mutateWrites(null);
  assert.deepEqual([r.ok, r.error, r.rolledBack], [false, "rollback-failed", false]);
  assert.equal(raw(r.copy), before, "the safety copy holds the original representation exactly");
  assert.ok(core.State.recovery, "what is stored is no longer known to be right: writing stops");
  assert.notEqual(raw(k), before);
  const bad = raw(k); assert.equal(core.save(), false); assert.equal(raw(k), bad, "no further writes over the damaged text");
  assert.ok(core.recoveryCopies().some(c => c.key === r.copy));
});

test("TC-REC-068 MC-HF-R04 recovery copies made within the same millisecond get different keys and never replace one another", () => {
  const id = seed("SAMEMS", "c1"); const realNow = Date.now; Date.now = () => 1_800_000_000_000;
  try {
    const a = core.replaceData(profile("ONE", d => { d.Expenses = [exp("one")]; }));
    const b = core.replaceData(profile("TWO", d => { d.Expenses = [exp("two")]; }));
    assert.equal(a.ok, true); assert.equal(b.ok, true);
    assert.notEqual(a.copy, b.copy, "two copies must not share a key");
    assert.ok(raw(a.copy).includes("SYNTH-c1")); assert.ok(raw(b.copy).includes("SYNTH-one"));
    const parts = b.copy.split(":"); assert.equal(parts.length, 4, "the key keeps its id:time:kind shape"); assert.ok(+parts[2] > 0);
    assert.equal(core.recoveryCopies().filter(c => c.id === id).length, 2);
  } finally { Date.now = realNow; }
});

test("TC-REC-069 MC-HF-R04 the authorised paths still work: restore into an unreadable profile, restore a copy, keep what is on the screen", () => {
  const { id, k, bad } = startRecovery();
  const r = core.replaceData(profile("RESTORED", d => { d.Expenses = [exp("back")]; })); assert.equal(r.ok, true); assert.equal(raw(r.copy), bad);
  const again = core.replaceData(profile("LATER", d => { d.Expenses = [exp("later")]; })); assert.equal(again.ok, true);
  const back = core.restoreFromCopy(again.copy); assert.equal(back.ok, true);
  assert.deepEqual(JSON.parse(raw(k)).Expenses.map(e => e.Id), ["back"]); assert.equal(core.State.id, id);
  setRaw(k, "{oops"); core.State.data.Expenses.push(exp("screen"));
  core.State.data.Expenses = [exp("screen")]; core.save();                       // enters the "changed" recovery
  assert.equal(core.State.recovery?.kind, "changed");
  const keep = core.keepScreenData(); assert.equal(keep.ok, true); assert.equal(raw(keep.copy), "{oops");
});

// ---------------------------------------------------------------- additional safety review: the file password

import * as crypt from "../../docs/app/js/crypt.js";

test("TC-REC-070 additional (file password) the file password is stored for the profile it was set for, even if another profile is current when the key derivation ends", async () => {
  const A = seed("PW-A", "a1"); core.createProfile("PW-B"); const B = core.State.id; core.switchTo(A);
  let open, entered; const gate = new Promise(r => open = r), hit = new Promise(r => entered = r);
  const real = crypto.subtle.deriveKey.bind(crypto.subtle);
  crypto.subtle.deriveKey = async (...a) => { entered(); await gate; return real(...a); };
  try {
    const pending = crypt.setFilePassword("synthetic-password-1");
    await hit; core.switchTo(B); open();                          // the user switches profile while the (slow) derivation runs
    assert.equal(await pending, true);
  } finally { delete crypto.subtle.deriveKey; }
  assert.equal(crypt.fileProtected(A), true, "the password belongs to profile A");
  assert.equal(crypt.fileProtected(B), false, "profile B must not become protected by a password that was set for A");
});

test("TC-REC-071 additional (file password) a file password that the browser could not store is reported as failed, never as protected", async () => {
  const A = seed("PW-FAIL", "a1");
  guardWrites(k => k.startsWith("mc-filekey:"));
  assert.equal(await crypt.setFilePassword("synthetic-password-2"), false);
  guardWrites(null);
  assert.equal(crypt.fileProtected(A), false);
  assert.equal(await crypt.setFilePassword("synthetic-password-2"), true); assert.equal(crypt.fileProtected(A), true);
  guardWrites(k => k.startsWith("mc-filekey:")); // (removal never needs a write)
  assert.equal(crypt.removeFilePassword(), true); assert.equal(crypt.fileProtected(A), false);
});

test("TC-REC-072 additional (file password) setting or removing the file password tells the automatic backup to write the file again", async () => {
  seed("PW-EVENT", "a1"); events.length = 0;
  await crypt.setFilePassword("synthetic-password-3"); assert.ok(events.includes("mc-filekey"), "setting the password");
  events.length = 0; crypt.removeFilePassword(); assert.ok(events.includes("mc-filekey"), "removing the password");
});
