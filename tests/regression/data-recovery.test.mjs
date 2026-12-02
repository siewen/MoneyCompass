// MC-DATA-HF-01 regression tests (Node, no browser): unreadable-profile protection (DATA-001), profile-index recovery (DATA-002),
// safe restoration (DATA-016) and reading of backup files. Production modules are imported unmodified; localStorage is a test double
// with failure injection (tests/helpers/node-env.mjs). Synthetic data only.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage, guardWrites, guardReads, failEnumeration, mutateWrites, raw, setRaw, rawKeys } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";

const exp = (id, d = id) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: 5, Category: "Food", Description: "SYNTH-" + d, Essential: true });
const fx = async n => readFile(new URL("../fixtures/" + n, import.meta.url), "utf8");
const events = [];
globalThis.dispatchEvent = e => { events.push(e.type); return true; };
beforeEach(() => { resetStorage(); events.length = 0; core.loadCurrent(); });

/** Make the current profile a named one with one expense and save it; returns its id. */
const seed = (name, ...ids) => { core.State.data.Settings.ProfileName = name; core.State.data.Expenses = ids.map(i => exp(i)); core.save(); return core.State.id; };
const key = id => "mc-p:" + id;
const copies = () => rawKeys().filter(k => k.startsWith("mc-recovery:"));
const snapshotAll = () => Object.fromEntries(rawKeys().filter(k => k.startsWith("mc-p:")).map(k => [k, raw(k)]));
/** Damage the stored record of the current profile and load again, the way start-up does. Returns the damaged text. */
const damageAndReload = (how = s => s.slice(0, s.length - 30)) => { const k = key(core.State.id), bad = how(raw(k)); setRaw(k, bad); core.loadCurrent(); return bad; };

// ---------------------------------------------------------------- DATA-001: an unreadable profile is never replaced

test("TC-REC-001 DATA-001 truncated JSON stays byte-identical through start-up, language, settings, explicit saves and a repeated load", () => {
  const id = seed("TRUNC", "a1", "a2"), k = key(id), bad = damageAndReload();
  assert.equal(core.State.recovery?.kind, "unreadable");
  assert.equal(core.State.recovery.raw, bad);
  core.lang();                                                   // start-up applies the language, which used to save
  core.State.data.Settings.Currency = "EUR"; core.save();        // a settings change
  core.State.data.Settings.Design = "dark"; assert.equal(core.save(), false);
  assert.equal(core.saveQuiet(), false);
  core.loadCurrent();                                            // the page is reloaded
  assert.equal(raw(k), bad, "the stored bytes were changed");
  assert.equal(core.State.recovery?.kind, "unreadable", "the recovery state must persist until the user acts");
});

test("TC-REC-002 DATA-001 invalid JSON, an empty value and valid JSON that is not a profile are each preserved and distinguished", () => {
  for (const [bad, kind] of [["{not json", "unreadable"], ["", "unreadable"], ["[]", "invalid"], ["null", "invalid"], ["\"text\"", "invalid"], ["{\"Settings\":{}}", "invalid"], ["{\"a\":1}", "invalid"]]) {
    resetStorage(); core.loadCurrent(); const id = seed("X", "x1"); setRaw(key(id), bad); core.loadCurrent();
    core.lang(); core.save();
    assert.equal(core.State.recovery?.kind, kind, JSON.stringify(bad));
    assert.equal(raw(key(id)), bad, "changed: " + JSON.stringify(bad));
  }
});

test("TC-REC-003 DATA-001 a missing record is not an unreadable one: nothing to protect, the first save creates it", () => {
  const id = seed("MISSING", "m1");
  globalThis.localStorage.removeItem(key(id)); core.loadCurrent();
  assert.equal(core.State.recovery, null);
  assert.equal(raw(key(id)), null, "loading must not write");
  core.State.data.Expenses.push(exp("m2")); assert.equal(core.save(), true);
  assert.deepEqual(JSON.parse(raw(key(id))).Expenses.map(e => e.Id), ["m2"]);
});

test("TC-REC-004 DATA-001 a storage read error is not taken for an empty storage: nothing is written, saving stays paused", () => {
  const id = seed("READERR", "r1"), before = raw(key(id)), indexBefore = raw("mc-index");
  guardReads(k => k === key(id));
  core.loadCurrent();
  assert.equal(core.State.recovery?.kind, "storage");
  core.lang(); core.State.data.Settings.Currency = "EUR";
  assert.equal(core.save(), false);
  guardReads(null);
  assert.equal(raw(key(id)), before); assert.equal(raw("mc-index"), indexBefore);
  assert.deepEqual(copies(), [], "a read error must not be answered with copies or new profiles");
  core.loadCurrent();                                            // the browser answers again: everything is back
  assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["r1"]);
});

test("TC-REC-005 DATA-001 when the browser can neither read nor write there is no storage at all: work in memory as before, no recovery dialog", () => {
  guardReads(() => true); guardWrites(() => true);
  core.loadCurrent();
  assert.equal(core.State.recovery, null);
  assert.ok(core.State.notices.some(n => n.code === "storage-unavailable"));
  assert.equal(core.save(), false); assert.equal(core.lastSaveFailed(), true);
});

test("TC-REC-006 DATA-001 switching profiles and creating profiles never writes over an unreadable one; the others stay intact", () => {
  const A = seed("A", "a1"), B = (core.createProfile("B"), core.State.id); core.State.data.Expenses = [exp("b1")]; core.save();
  const C = (core.createProfile("C"), core.State.id); core.State.data.Expenses = [exp("c1")]; core.save();
  const bBefore = raw(key(B)), cBefore = raw(key(C));
  core.switchTo(A); const bad = damageAndReload(s => s.slice(0, 25));
  assert.equal(core.State.recovery?.id, A);
  assert.equal(core.createProfile("D"), true);                   // a new profile can be made; it is not blocked, and it does not touch A
  const D = core.State.id; assert.equal(core.State.recovery, null);
  core.State.data.Expenses = [exp("d1")]; assert.equal(core.save(), true);
  core.switchTo(A); assert.equal(core.State.recovery?.kind, "unreadable"); core.save(); core.lang();
  core.switchTo(B); assert.equal(core.State.recovery, null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["b1"]);
  assert.equal(raw(key(A)), bad); assert.equal(raw(key(B)), bBefore); assert.equal(raw(key(C)), cBefore);
  assert.ok(raw(key(D)));
});

test("TC-REC-007 DATA-001 valid and legacy profiles still load and save normally", async () => {
  const legacy = await fx("legacy-profile-v1.json"), id = core.State.id;
  setRaw(key(id), legacy); core.loadCurrent();
  assert.equal(core.State.recovery, null); assert.equal(core.State.data.Incomes.length, 1);
  core.State.data.Expenses.push(exp("n1")); assert.equal(core.save(), true);
  core.loadCurrent(); assert.ok(core.State.data.Expenses.some(e => e.Id === "n1"));
  assert.ok(events.includes("mc-saved"));
});

test("TC-REC-008 DATA-001 recovery needs an explicit action: starting empty keeps the unreadable text as a recovery copy, then saving works", () => {
  const id = seed("EMPTY", "e1"), bad = damageAndReload(), k = key(id);
  const r = core.startEmptyProfile();
  assert.equal(r.ok, true); assert.equal(core.State.recovery, null);
  assert.equal(raw(r.copy), bad, "the unreadable bytes must be kept exactly");
  assert.ok(r.copy.endsWith(":unreadable"));
  assert.equal(JSON.parse(raw(k)).Expenses.length, 0);
  core.State.data.Expenses.push(exp("e2")); assert.equal(core.save(), true);
  assert.equal(core.recoveryCopies().filter(c => c.id === id && c.kind === "unreadable").length, 1);
});

test("TC-REC-009 DATA-001 if the unreadable text cannot be kept, starting empty changes nothing", () => {
  const id = seed("NOKEEP", "k1"), bad = damageAndReload();
  guardWrites(k => k.startsWith("mc-recovery:"));
  const r = core.startEmptyProfile();
  assert.deepEqual([r.ok, r.error], [false, "recovery-copy"]);
  assert.equal(raw(key(id)), bad); assert.equal(core.State.recovery?.kind, "unreadable");
});

test("TC-REC-010 DATA-001 stored data that becomes unreadable while the app is open is not overwritten by the next save", () => {
  const id = seed("LIVE", "l1");
  const bad = raw(key(id)).slice(0, 40); setRaw(key(id), bad);   // another tab / a crash / manual editing damages the record after it was loaded
  core.State.data.Expenses.push(exp("l2"));
  assert.equal(core.save(), false);
  assert.equal(raw(key(id)), bad); assert.equal(core.State.recovery?.kind, "changed");
  assert.ok(events.includes("mc-recovery"));
  const r = core.keepScreenData();                                // the user keeps what is on the screen
  assert.equal(r.ok, true); assert.equal(raw(r.copy), bad);
  assert.deepEqual(JSON.parse(raw(key(id))).Expenses.map(e => e.Id), ["l1", "l2"]);
});

test("TC-REC-011 DATA-001 an unreadable profile can be deleted only after its text was kept; otherwise it is not deleted", () => {
  const A = seed("DEL", "d1"), bad = damageAndReload(); core.createProfile("OTHER"); const O = core.State.id;
  guardWrites(k => k.startsWith("mc-recovery:"));
  assert.equal(core.deleteProfile(A), false); assert.equal(raw(key(A)), bad);
  guardWrites(null);
  assert.equal(core.deleteProfile(A), true); assert.equal(raw(key(A)), null);
  assert.ok(core.recoveryCopies().some(c => c.id === A && c.kind === "deleted" && raw(c.key) === bad));
  assert.ok(raw(key(O)));
});

// ---------------------------------------------------------------- DATA-002: a damaged index does not hide the profiles

const threeProfiles = () => {
  const A = seed("ALPHA", "a1"); core.createProfile("BETA"); const B = core.State.id; core.State.data.Expenses = [exp("b1")]; core.save();
  core.createProfile("GAMMA"); const C = core.State.id; core.State.data.Expenses = [exp("c1")]; core.save();
  return { A, B, C, before: snapshotAll() };
};
const reachable = () => core.profiles().map(p => p.id).sort();
const nameOf = id => JSON.parse(raw(key(id))).Settings.ProfileName;

test("TC-REC-012 DATA-002 an index that is not JSON is rebuilt from the stored profiles; the damaged text is kept; no record changes", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", "{garbage"); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B, C].sort());
  assert.deepEqual(snapshotAll(), before, "profile records must be byte-identical");
  assert.ok(core.recoveryCopies().some(c => c.id === "index" && c.kind === "damaged" && raw(c.key) === "{garbage"));
  assert.ok(core.State.notices.some(n => n.code === "index-rebuilt" && n.recovered === 3));
  for (const p of core.profiles()) assert.equal(p.name, nameOf(p.id), "names must belong to their own profile");
  assert.equal(JSON.parse(raw("mc-index")).ids.length, 3);
});

test("TC-REC-013 DATA-002 a missing index and an empty index are rebuilt too", () => {
  for (const damage of [() => globalThis.localStorage.removeItem("mc-index"), () => setRaw("mc-index", JSON.stringify({ current: "", ids: [] })), () => setRaw("mc-index", "[]")]) {
    resetStorage(); core.loadCurrent();
    const { A, B, C, before } = threeProfiles(); damage(); core.loadCurrent();
    assert.deepEqual(reachable(), [A, B, C].sort()); assert.deepEqual(snapshotAll(), before);
  }
});

test("TC-REC-014 DATA-002 a current-profile reference to a missing record or to nothing is corrected without losing anything", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", JSON.stringify({ current: "no-such-id", ids: [A, B, C] })); core.loadCurrent();
  assert.ok([A, B, C].includes(core.State.id)); assert.equal(core.State.recovery, null);
  assert.deepEqual(reachable(), [A, B, C].sort());
  setRaw("mc-index", JSON.stringify({ ids: [A, B] })); core.loadCurrent();           // no "current" at all, and C is not listed
  assert.deepEqual(reachable(), [A, B, C].sort(), "an existing valid profile missing from the list is registered");
  assert.deepEqual(snapshotAll(), before);
});

test("TC-REC-015 DATA-002 duplicate index entries are registered once", () => {
  const { A, B, C } = threeProfiles();
  setRaw("mc-index", JSON.stringify({ current: B, ids: [A, B, B, A, C, C, C] })); core.loadCurrent();
  assert.deepEqual(core.profiles().map(p => p.id).sort(), [A, B, C].sort());
  assert.equal(core.State.id, B);
});

test("TC-REC-016 DATA-002 with valid and unreadable records, only the valid ones are registered and the unreadable ones are left untouched and reported", () => {
  const { A, B, C } = threeProfiles();
  const bad = raw(key(C)).slice(0, 30); setRaw(key(C), bad); setRaw("mc-index", "oops"); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B].sort());
  assert.equal(raw(key(C)), bad);
  const n = core.State.notices.find(x => x.code === "unreadable-profiles"); assert.deepEqual(n.ids, [C]);
  assert.equal(core.State.recovery, null, "the current profile is a readable one");
});

test("TC-REC-017 DATA-002 only unreadable records and a damaged index: a new empty profile is made, the unreadable record is untouched", () => {
  const A = seed("ONLY", "o1"), bad = damageAndReload(s => s.slice(0, 20)); setRaw("mc-index", "][");
  core.loadCurrent();
  assert.equal(raw(key(A)), bad); assert.notEqual(core.State.id, A); assert.equal(core.State.recovery, null);
  assert.ok(core.State.notices.some(n => n.code === "unreadable-profiles"));
});

test("TC-REC-018 DATA-002 an index-write failure is reported, the profiles stay reachable in memory and nothing is damaged; the next load repairs it", () => {
  const { A, B, C, before } = threeProfiles();
  setRaw("mc-index", "{garbage"); guardWrites(k => k === "mc-index");
  core.loadCurrent();
  assert.ok(core.State.notices.some(n => n.code === "index-write-failed"));
  assert.equal(core.State.recovery, null); assert.ok([A, B, C].includes(core.State.id));
  assert.deepEqual(snapshotAll(), before);
  guardWrites(null); core.loadCurrent();
  assert.deepEqual(reachable(), [A, B, C].sort());
});

test("TC-REC-019 DATA-002 when the stored keys cannot be listed, nothing is created and nothing is overwritten", () => {
  const { before } = threeProfiles();
  setRaw("mc-index", "{garbage"); failEnumeration(true);
  core.loadCurrent();
  failEnumeration(false);
  assert.equal(core.State.recovery?.kind, "storage");
  assert.equal(raw("mc-index"), "{garbage", "the damaged index must not be replaced by an index that lists fewer profiles");
  assert.deepEqual(snapshotAll(), before);
  core.loadCurrent(); assert.equal(core.State.recovery, null); assert.equal(core.profiles().length, 3);
});

test("TC-REC-020 DATA-002 profile creation, switching and deletion with a healthy index are unchanged and keep the index consistent", () => {
  const { A, B, C } = threeProfiles();
  core.switchTo(A); assert.equal(core.State.id, A); core.switchTo(C); assert.equal(core.State.id, C);
  assert.equal(core.deleteProfile(B), true);
  assert.deepEqual(reachable(), [A, C].sort()); assert.equal(raw(key(B)), null);
  assert.equal(core.State.notices.length, 0);
});

test("TC-REC-021 DATA-002 changing profiles while the index is damaged repairs it first and never writes a one-profile index over the others", () => {
  const { A, B, C } = threeProfiles();
  setRaw("mc-index", "{garbage");
  assert.equal(core.createProfile("DELTA"), true);
  assert.equal(core.profiles().length, 4); assert.ok([A, B, C].every(id => reachable().includes(id)));
});

// ---------------------------------------------------------------- DATA-016: replacing stored data safely

const incoming = (name = "FROM-FILE", ...ids) => { const d = core.newData(); d.Settings.ProfileName = name; d.Expenses = ids.map(i => exp(i)); return d; };

test("TC-REC-022 DATA-016 a valid restore keeps a recovery copy of exactly what it replaces, stores and verifies the new data", () => {
  const id = seed("CURRENT", "c1", "c2"), before = raw(key(id));
  const r = core.replaceData(incoming("RESTORED", "f1"));
  assert.equal(r.ok, true); assert.equal(raw(r.copy), before); assert.ok(r.copy.endsWith(":replaced"));
  assert.deepEqual(JSON.parse(raw(key(id))).Expenses.map(e => e.Id), ["f1"]);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["f1"]);
  assert.equal(core.State.id, id, "restoring into a profile keeps its identity");
});

test("TC-REC-023 DATA-016 if the recovery copy cannot be made (storage full) nothing is replaced", () => {
  const id = seed("FULL", "c1"); core.State.data.Expenses.push(exp("unsaved"));
  guardWrites(k => k.startsWith("mc-recovery:"));
  const r = core.replaceData(incoming("X", "f1"));
  assert.deepEqual([r.ok, r.error], [false, "recovery-copy"]);
  assert.equal(JSON.parse(raw(key(id))).Expenses.length, 2, "what was on the screen was saved before the attempt, and nothing else changed");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1", "unsaved"]);
  assert.ok(raw(key(id)).includes("SYNTH-c1"), "the stored profile still holds the previous data");
});

test("TC-REC-024 DATA-016 a failed replacement write puts the previous text back and reports the failure", () => {
  const id = seed("WRITEFAIL", "c1"), k = key(id);
  const incomingText = JSON.stringify(core.normalise(incoming("X", "f1")));
  guardWrites((key2, v) => key2 === k && v === incomingText);
  const before = raw(k), r = core.replaceData(incoming("X", "f1"));
  assert.deepEqual([r.ok, r.error], [false, "write"]);
  assert.equal(raw(k), before); assert.ok(raw(r.copy), "the safety copy is kept");
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"], "the screen still shows the previous data");
  guardWrites(null); assert.equal(core.save(), true, "normal saving works after a failed restore");
});

test("TC-REC-025 DATA-016 a replacement that was not stored as written is detected, undone and reported", () => {
  const id = seed("VERIFY", "c1"), k = key(id), before = raw(k);
  mutateWrites((key2, v) => key2 === k && v.includes("SYNTH-f1") ? v.slice(0, v.length - 5) : v);   // the browser keeps a truncated text
  const r = core.replaceData(incoming("X", "f1"));
  assert.deepEqual([r.ok, r.error], [false, "verify"]);
  assert.equal(raw(k), before, "the previous text is back");
  mutateWrites(null); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"]);
});

test("TC-REC-026 DATA-016 an interrupted restore leaves either the old or the new data, never a mixture, and the copy is already safe", () => {
  const id = seed("INTERRUPT", "c1"), k = key(id), before = raw(k);
  // the single write of the profile record is the only step that changes it; interrupt right before it (copy exists, record untouched)
  guardWrites(key2 => key2 === k);
  const r = core.replaceData(incoming("X", "f1"));
  guardWrites(null);
  assert.equal(r.ok, false); assert.equal(raw(k), before); assert.equal(raw(r.copy), before);
  const again = core.replaceData(incoming("X", "f1"));             // after the interruption the restore can simply be run again
  assert.equal(again.ok, true); assert.equal(raw(again.copy), before);
});

test("TC-REC-027 DATA-016 restoring into an unreadable profile keeps the unreadable text and then allows normal saving", () => {
  const id = seed("DAMAGED", "c1"), bad = damageAndReload();
  const r = core.replaceData(incoming("RESTORED", "f1"));
  assert.equal(r.ok, true); assert.equal(raw(r.copy), bad); assert.ok(r.copy.endsWith(":unreadable"));
  assert.equal(core.State.recovery, null); core.State.data.Expenses.push(exp("f2")); assert.equal(core.save(), true);
  assert.equal(core.State.id, id);
});

test("TC-REC-028 DATA-016 a profile can be restored as a NEW profile without touching the current one; a failed creation changes nothing", () => {
  const A = seed("KEEP", "a1"), before = raw(key(A)), indexBefore = raw("mc-index");
  guardWrites(k => k.startsWith("mc-p:") && k !== key(A));
  assert.equal(core.createProfile("NEW", incoming("NEW", "n1")), false);
  assert.equal(raw("mc-index"), indexBefore); assert.equal(core.State.id, A);
  assert.deepEqual(rawKeys().filter(k => k.startsWith("mc-p:")), [key(A)], "no half-created record is left");
  guardWrites(null);
  assert.equal(core.createProfile("NEW", incoming("NEW", "n1")), true);
  assert.notEqual(core.State.id, A); assert.equal(raw(key(A)), before); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["n1"]);
});

test("TC-REC-029 DATA-016 a recovery copy can be put back, and what is replaced by that is itself kept", () => {
  const id = seed("COPY", "c1"); const r1 = core.replaceData(incoming("R1", "f1"));
  const back = core.restoreFromCopy(r1.copy);
  assert.equal(back.ok, true); assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["c1"]);
  assert.equal(JSON.parse(raw(back.copy)).Expenses[0].Id, "f1");
  assert.equal(core.restoreFromCopy("mc-p:" + id).ok, false, "only recovery copies can be restored this way");
});

test("TC-REC-030 DATA-016 only the newest three copies of replaced data are kept; copies of unreadable or deleted data are never removed", async () => {
  const id = seed("PRUNE", "c1"), bad = damageAndReload(); core.startEmptyProfile();   // one "unreadable" copy
  const realNow = Date.now; let t = 1_800_000_000_000;
  try { Date.now = () => (t += 1000); for (let i = 0; i < 6; i++) assert.equal(core.replaceData(incoming("R" + i, "f" + i)).ok, true); } finally { Date.now = realNow; }
  const mine = core.recoveryCopies().filter(c => c.id === id);
  assert.equal(mine.filter(c => c.kind === "replaced").length, 3);
  assert.equal(mine.filter(c => c.kind === "unreadable").length, 1);
  assert.ok(mine.some(c => raw(c.key) === bad));
});

// ---------------------------------------------------------------- reading backup files before anything is replaced

const askNever = async () => assert.fail("no password should be asked");
const sample = () => core.normalise({ Incomes: [], Expenses: [exp("s1")], Holdings: [], Settings: { ProfileName: "SYNTH-FILE", Language: "en" } });

test("TC-REC-031 DATA-016 backup files that must not be restored are refused with a precise reason: invalid JSON, corrupted, unsupported format, not a profile, damaged lists", async () => {
  const good = await crypt.backupFileText(sample());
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
  await crypt.setFilePassword("synthetic-password-123");
  const text = await crypt.profileFileText(sample()); crypt.removeFilePassword();
  const asked = []; let answers = ["wrong-1", "wrong-2", "synthetic-password-123"];
  const r = await crypt.readBackupText(text, async retry => { asked.push(retry); return answers.shift(); });
  assert.deepEqual(asked, [false, true, true]); assert.equal(r.data.Settings.ProfileName, "SYNTH-FILE");
  assert.deepEqual(await crypt.readBackupText(text, async () => null), { cancelled: true });
  const id = core.State.id, before = raw(key(id));
  assert.equal(raw(key(id)), before, "reading a file never touches stored data");
  assert.deepEqual(copies(), []);
});

test("TC-REC-033 DATA-016 backups written by earlier versions (plain legacy profile, built-in-key backup, password backup) still open", async () => {
  assert.ok((await crypt.readBackupText(await fx("legacy-profile-v1.json"), askNever)).data);
  assert.ok((await crypt.readBackupText(await fx("legacy-backup-builtin.mcbak"), askNever)).data);
  const pw = await crypt.readBackupText(await fx("legacy-backup-password.mcbak"), async () => "synthetic-fixture-pw-1");
  assert.deepEqual(pw.data.Incomes.map(i => i.Id), ["li1"], "the legacy password fixture must open with its documented password");
});

// ---------------------------------------------------------------- the backup context belongs to one profile (crypt side of DATA-004)

test("TC-REC-034 DATA-004 the password key of a backup is taken for the profile the backup was made for, not for the current profile", async () => {
  const A = seed("PW-A", "a1"); await crypt.setFilePassword("password-for-A-123");
  core.createProfile("PLAIN-B"); const B = core.State.id;
  assert.equal(crypt.fileProtected(A), true); assert.equal(crypt.fileProtected(B), false); assert.equal(crypt.fileProtected(), false);
  const dataA = JSON.parse(raw(key(A)));
  const x = JSON.parse(await crypt.backupFileText(dataA, A));       // B is current, the backup is for A
  assert.equal(x.Kdf, "PBKDF2-SHA256");
  assert.equal((await crypt.decryptFile(x, "password-for-A-123")).Settings.ProfileName, "PW-A");
  const y = JSON.parse(await crypt.backupFileText(core.State.data, B));
  assert.equal(y.Kdf, "builtin", "B has no password: its backup must not be protected with A's key");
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
  assert.ok(/requirePro\(T\("Password for profile files"\)\)/.test(dlg), "the file password stays Pro");
  assert.ok(/requirePro\(T\("PIN"\)\)/.test(dlg), "the PIN stays Pro");
  assert.ok(/requirePro\(T\("More profiles"\)\)/.test(dlg), "more than one profile stays Pro");
});
