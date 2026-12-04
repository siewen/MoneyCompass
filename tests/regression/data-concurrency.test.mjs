// MC-DATA-01 concurrency, profile lifecycle and transactional restore tests (Node, no browser). Two app windows are two instances of core.js
// (imported under different URLs) working on the same IndexedDB test double; BroadcastChannel is absent on purpose, so what protects the data here is
// the revision check inside the storage transaction alone. Real browser tabs are covered by tests/browser/data-concurrency.spec.mjs. Synthetic data only.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { resetStorage } from "../helpers/node-env.mjs";
import { stored, storedRecord, storedIds, setStored, recoveryRecords, failCommits, faults } from "../helpers/idb-storage.mjs";
import * as A from "../../docs/app/js/core.js";
import { closeDb } from "../../docs/app/js/db.js";
const B = await import("../../docs/app/js/core.js?window=B");

const exp = (id, amount = 5, d = "SYNTH-" + id) => ({ Id: id, Date: "2026-11-01T00:00:00", Amount: amount, Category: "Food", Description: d, Essential: true });
const ids = d => d.Expenses.map(e => e.Id);
const both = async () => { await A.startStorage(); await B.startStorage(); };
beforeEach(async () => { resetStorage(); closeDb(); await A.startStorage(); A.State.data.Expenses.push(exp("base", 1)); await A.save(); await B.startStorage(); });

// MC-DATA-01 Rev2 adaptation: automatic merging was removed (independent review: one change can alter the meaning of another, TC-CON-026).
// TC-CON-001, 018, 019 and 025 asserted merged results; they now assert the same data-integrity guarantee - nothing is lost, nothing is
// overwritten silently - through an explicit conflict that keeps both versions.
test("TC-CON-001 DATA-006 two windows add different entries at the same moment: the first is stored, the second becomes a conflict, nothing is lost", async () => {
  A.State.data.Expenses.push(exp("fromA")); B.State.data.Expenses.push(exp("fromB"));
  const [ra, rb] = await Promise.all([A.save(), B.save()]);
  assert.equal(ra, true); assert.equal(rb, false, "the later save must not report success: nothing is combined automatically");
  const s = JSON.parse(stored(A.State.id));
  assert.deepEqual(ids(s).sort(), ["base", "fromA"], "the stored version is exactly the first window's");
  assert.equal(A.saveStatus(), "saved"); assert.equal(B.saveStatus(), "conflict");
  assert.deepEqual(B.State.conflict.conflicts, ["changed in another window"]);
  const kept = recoveryRecords().find(r => r.reason === "conflict" && r.status === "unresolved");
  assert.ok(kept, "the second window's version is kept"); assert.deepEqual(ids(JSON.parse(kept.text)).sort(), ["base", "fromB"]);
  assert.deepEqual(ids(B.State.data).sort(), ["base", "fromB"], "the second window still shows its own data until the user decides");
});

test("TC-CON-002 DATA-006 both windows change the SAME entry differently: no silent last-writer-wins; the second version is kept and the user decides", async () => {
  A.State.data.Expenses[0].Amount = 100; B.State.data.Expenses[0].Amount = 200;
  assert.equal(await A.save(), true);
  const afterA = stored(A.State.id);
  assert.equal(await B.save(), false, "the conflicting save must not report success");
  assert.equal(stored(A.State.id), afterA, "the stored data is not overwritten");
  assert.equal(B.saveStatus(), "conflict");
  assert.deepEqual(B.State.conflict?.conflicts, ["changed in another window"]);
  const kept = recoveryRecords().find(r => r.reason === "conflict");
  assert.ok(kept, "the losing version is kept"); assert.equal(kept.status, "unresolved");
  assert.equal(JSON.parse(kept.text).Expenses[0].Amount, 200);
  B.State.data.Expenses.push(exp("more")); assert.equal(await B.save(), false, "no further writes until the conflict is resolved");
});

test("TC-CON-003 resolving a conflict with 'mine' stores this window's version and keeps the other as a recovery copy", async () => {
  A.State.data.Expenses[0].Amount = 100; B.State.data.Expenses[0].Amount = 200;
  await A.save(); await B.save();
  assert.equal(await B.resolveConflict("mine"), true);
  assert.equal(JSON.parse(stored(B.State.id)).Expenses[0].Amount, 200);
  assert.ok(recoveryRecords().some(r => r.reason === "conflict-replaced" && JSON.parse(r.text).Expenses[0].Amount === 100));
  assert.equal(B.saveStatus(), "saved");
});

test("TC-CON-004 resolving with 'theirs' shows the stored version; the window's own version stays recoverable", async () => {
  A.State.data.Expenses[0].Amount = 100; B.State.data.Expenses[0].Amount = 200;
  await A.save(); await B.save();
  assert.equal(await B.resolveConflict("theirs"), true);
  assert.equal(B.State.data.Expenses[0].Amount, 100);
  assert.equal(B.State.conflict, null);
  assert.ok(recoveryRecords().some(r => r.reason === "conflict" && JSON.parse(r.text).Expenses[0].Amount === 200));
  B.State.data.Expenses.push(exp("after")); assert.equal(await B.save(), true);
});

test("TC-CON-005 'mine' is refused when the stored version changed again after the conflict was shown", async () => {
  A.State.data.Expenses[0].Amount = 100; B.State.data.Expenses[0].Amount = 200;
  await A.save(); await B.save();
  A.State.data.Expenses[0].Amount = 300; await A.save();
  assert.equal(await B.resolveConflict("mine"), false);
  assert.equal(JSON.parse(stored(A.State.id)).Expenses[0].Amount, 300);
});

test("TC-CON-006 a profile deleted in another window is not silently re-created by a save; 'theirs' continues with another profile", async () => {
  assert.equal(await A.createProfile("OTHER"), true);
  await B.startStorage(); assert.equal((await B.switchTo(A.State.id)).ok, true);   // B looks at OTHER too
  const other = A.State.id;
  assert.equal(await A.deleteProfile(other), true);
  B.State.data.Expenses.push(exp("late")); assert.equal(await B.save(), false);
  assert.equal(B.State.conflict?.deleted, true);
  assert.ok(!storedIds().includes(other), "the deleted profile is not re-created");
  assert.equal(await B.resolveConflict("theirs"), true);
  assert.notEqual(B.State.id, other); assert.ok(storedIds().includes(B.State.id));
  assert.ok(recoveryRecords().some(r => r.reason === "conflict" && r.profileId === other), "the late change is kept");
});

test("TC-CON-007 switching profiles is refused when the unsaved changes cannot be stored; nothing changes", async () => {
  assert.equal(await A.createProfile("SECOND"), true); const second = A.State.id;
  await A.switchTo(storedIds().find(i => i !== second)); const first = A.State.id;
  A.State.data.Expenses.push(exp("unsaved"));
  failCommits("profiles");
  const r = await A.switchTo(second);
  assert.equal(r.ok, false); assert.equal(r.error, "unsaved");
  assert.equal(A.State.id, first, "still on the same profile");
  assert.ok(ids(A.State.data).includes("unsaved"), "the unsaved change is still on the screen");
  failCommits(null);
});

test("TC-CON-008 switching anyway after a failed save keeps the unsaved changes as an unresolved recovery copy first", async () => {
  assert.equal(await A.createProfile("SECOND"), true); const second = A.State.id;
  await A.switchTo(storedIds().find(i => i !== second));
  A.State.data.Expenses.push(exp("unsaved-kept"));
  failCommits("profiles");
  const r = await A.switchTo(second, { discard: true });
  failCommits(null);
  assert.equal(r.ok, true); assert.equal(A.State.id, second);
  const c = recoveryRecords().find(x => x.reason === "unsaved");
  assert.ok(c && JSON.parse(c.text).Expenses.some(e => e.Id === "unsaved-kept")); assert.equal(c.status, "unresolved");
});

test("TC-CON-009 a restore is refused when the stored data changed after the user decided (revision check inside the transaction)", async () => {
  const incoming = A.newData(); incoming.Expenses.push(exp("restored"));
  B.State.data.Expenses.push(exp("other-window")); await B.save();       // A has not seen this
  const before = stored(A.State.id);
  A.State.recovery = null;
  const r = await A.replaceData(incoming);
  assert.equal(r.ok, false); assert.equal(r.error === "target-changed" || r.error === "unsaved", true, JSON.stringify(r));
  assert.ok(JSON.parse(stored(A.State.id)).Expenses.some(e => e.Id === "other-window"), "the other window's change is not overwritten");
  assert.equal(stored(A.State.id) === before || JSON.parse(stored(A.State.id)).Expenses.every(e => e.Id !== "restored"), true);
});

test("TC-CON-010 a restore that fails at commit changes nothing: no data replaced, no recovery copy left behind", async () => {
  const before = stored(A.State.id), copies = recoveryRecords().length;
  const incoming = A.newData(); incoming.Expenses.push(exp("restored"));
  failCommits("profiles");
  const r = await A.replaceData(incoming);
  failCommits(null);
  assert.equal(r.ok, false); assert.equal(r.error, "write");
  assert.equal(stored(A.State.id), before);
  assert.equal(recoveryRecords().length, copies, "the copy and the replacement are one transaction");
  assert.ok(ids(A.State.data).includes("base"), "the screen still shows the data that is stored");
});

test("TC-CON-011 a successful restore keeps a copy of exactly the replaced text, in the same transaction", async () => {
  const before = stored(A.State.id);
  const incoming = A.newData(); incoming.Expenses.push(exp("restored"));
  const r = await A.replaceData(incoming);
  assert.equal(r.ok, true);
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))), ["restored"]);
  const c = recoveryRecords().find(x => x.rid === r.copy);
  assert.equal(c.text, before); assert.equal(c.reason, "replaced");
});

test("TC-CON-012 recovery-copy retention: routine copies are bounded per profile; unresolved and kept copies are never removed automatically", async () => {
  B.State.data.Expenses[0].Amount = 999; A.State.data.Expenses[0].Amount = 111;
  await A.save(); await B.save();                                       // one unresolved conflict copy
  await B.resolveConflict("theirs");
  assert.equal(A.KEEP_ROUTINE_COPIES, 5, "the documented retention policy: the newest five routine copies per profile");
  for (let i = 0; i < 8; i++) { const d = A.newData(); d.Expenses.push(exp("r" + i)); assert.equal((await A.replaceData(d)).ok, true, "restore " + i); }
  const mine = recoveryRecords().filter(r => r.profileId === A.State.id);
  assert.equal(mine.filter(r => r.status === "routine").length, 5);
  assert.ok(mine.some(r => r.status === "unresolved"), "the unresolved copy survives the pruning");
});

test("TC-CON-013 deleting a profile is one transaction: a failure at commit deletes nothing and keeps no stray copy; success keeps a copy", async () => {
  assert.equal(await A.createProfile("DOOMED"), true); const doomed = A.State.id; A.State.data.Expenses.push(exp("d1")); await A.save();
  const text = stored(doomed), copies = recoveryRecords().length;
  failCommits("profiles");
  assert.equal(await A.deleteProfile(doomed), false);
  failCommits(null);
  assert.equal(stored(doomed), text); assert.equal(recoveryRecords().length, copies);
  assert.equal(await A.deleteProfile(doomed), true);
  assert.equal(stored(doomed), null);
  const c = recoveryRecords().find(r => r.reason === "deleted" && r.profileId === doomed);
  assert.equal(c.text, text); assert.equal(c.status, "kept");
  assert.ok(storedIds().includes(A.State.id), "another profile is open afterwards");
});

test("TC-CON-014 windows starting together on empty storage create exactly one first profile", async () => {
  resetStorage(); closeDb();
  await Promise.all([A.startStorage(), B.startStorage()]);
  if (!A.storageReady()) await A.startStorage();
  if (!B.storageReady()) await B.startStorage();
  assert.equal(storedIds().length, 1); assert.equal(A.State.id, B.State.id);
});

test("TC-CON-015 save() reports success only after the transaction completed; a failure is reported and retried data is not lost", async () => {
  A.State.data.Expenses.push(exp("x1"));
  let committed = false; faults.afterCommit = (stores, mode) => { if (mode === "readwrite" && stores.includes("profiles")) committed = true; };
  const p = A.save();
  assert.equal(committed, false, "nothing is committed synchronously");
  assert.equal(A.saveStatus(), "unsaved");
  assert.equal(await p, true); assert.equal(committed, true);
  faults.afterCommit = null;
  assert.ok(ids(JSON.parse(stored(A.State.id))).includes("x1"));
});

test("TC-CON-016 saving unchanged data writes nothing (the revision does not move, other windows are not disturbed)", async () => {
  const rec = storedRecord(A.State.id);
  assert.equal(await A.save(), true);
  assert.deepEqual(storedRecord(A.State.id), rec);
  B.State.data.Expenses.push(exp("b-after")); assert.equal(await B.save(), true);
});

test("TC-CON-017 a change written behind the app's back (damaged record) is detected at the next save: nothing is overwritten", async () => {
  setStored(A.State.id, "{damaged");
  A.State.data.Expenses.push(exp("late")); assert.equal(await A.save(), false);
  assert.equal(stored(A.State.id), "{damaged");
  assert.ok(A.State.conflict, "the window knows its version was not stored");
  assert.ok(recoveryRecords().some(r => r.reason === "conflict" && JSON.parse(r.text).Expenses.some(e => e.Id === "late")));
});

test("TC-CON-018 settings changed in two windows are never combined, even different ones: a conflict keeps both versions", async () => {
  A.State.data.Settings.Currency = "EUR"; B.State.data.Settings.Language = "pl";
  await A.save(); assert.equal(await B.save(), false);
  const s = JSON.parse(stored(A.State.id)).Settings; assert.equal(s.Currency, "EUR"); assert.notEqual(s.Language, "pl", "the second window's change is not written");
  assert.ok(recoveryRecords().some(r => r.reason === "conflict" && JSON.parse(r.text).Settings.Language === "pl" && JSON.parse(r.text).Settings.Currency !== "EUR"));
  assert.equal(await B.resolveConflict("theirs"), true);
  assert.equal(B.State.data.Settings.Currency, "EUR", "after choosing, the window shows the stored version");
});

test("TC-CON-019 DATA-006 an edit still in memory (save() not called yet) is never replaced when another window's change is loaded", async () => {
  B.State.data.Expenses.push(exp("remote")); await B.save();
  A.State.data.Expenses.push(exp("in-memory"));                         // not saved yet
  assert.equal(A.hasUnsavedChanges(), true);
  assert.equal(await A.reloadCurrent(), false, "the reload must be refused while something is unsaved");
  assert.ok(ids(A.State.data).includes("in-memory"));
  assert.equal(await A.save(), false);                                    // the next save is a conflict (never combined)
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))).sort(), ["base", "remote"], "the other window's version is not overwritten");
  assert.ok(recoveryRecords().some(r => r.reason === "conflict" && ids(JSON.parse(r.text)).includes("in-memory")), "the edit is kept");
  assert.ok(ids(A.State.data).includes("in-memory"), "and still shown");
});

test("TC-CON-026 Rev2 a currency conversion in one window and an expense typed in the old currency in another are never combined", async () => {
  A.State.data.Settings.EurToPln = 4; A.State.data.Expenses[0].Amount = 400; assert.equal(await A.save(), true);
  await B.startStorage();                                                // both windows show the same PLN profile
  assert.equal(B.State.data.Settings.Currency, "PLN");
  assert.equal(await A.convertProfile(A.State.data, "EUR"), null);             // window A converts to EUR (400 PLN -> 100 EUR) ...
  B.State.data.Expenses.push(exp("typed-in-pln", 100));                  // ... while window B adds 100, meant as PLN
  assert.equal(await A.save(), true);
  assert.equal(await B.save(), false, "the second save must not report success");
  const s = JSON.parse(stored(A.State.id));
  assert.equal(s.Settings.Currency, "EUR");
  assert.ok(!ids(s).includes("typed-in-pln"), "the PLN expense must not be stored inside the EUR profile, where 100 would silently mean 100 EUR");
  assert.equal(s.Expenses.find(e => e.Id === "base").Amount, 100, "the conversion is stored exactly");
  assert.equal(B.saveStatus(), "conflict");
  const kept = recoveryRecords().find(r => r.reason === "conflict" && r.status === "unresolved");
  assert.ok(kept, "the window's version is kept"); const k = JSON.parse(kept.text);
  assert.equal(k.Settings.Currency, "PLN", "the kept version keeps its own currency, so 100 still means 100 PLN");
  assert.equal(k.Expenses.find(e => e.Id === "typed-in-pln").Amount, 100);
  assert.equal(k.Expenses.find(e => e.Id === "base").Amount, 400);
  assert.equal(await B.resolveConflict("theirs"), true);                 // choosing the stored version: the PLN version stays recoverable
  assert.equal(B.State.data.Settings.Currency, "EUR");
  assert.ok(recoveryRecords().some(r => r.id === kept.id || r.rid === kept.rid), "the PLN version stays in Recovery copies");
});

test("TC-CON-027 Rev2 a window that changed nothing shows the stored version on save; a window that typed meanwhile gets a conflict", async () => {
  A.State.data.Expenses.push(exp("fromA")); assert.equal(await A.save(), true);
  assert.equal(await B.save(), true, "nothing of this window's to save");
  assert.deepEqual(ids(B.State.data).sort(), ["base", "fromA"], "it now shows the stored version");
  assert.equal(B.saveStatus(), "saved");
  A.State.data.Expenses.push(exp("fromA2")); assert.equal(await A.save(), true);
  let once = true;                                                      // B types while its (no-change) save transaction is committing
  faults.commit = (stores, mode) => { if (once && mode === "readwrite" && stores.includes("profiles")) { once = false; B.State.data.Expenses.push(exp("typed-in-B")); } return null; };
  assert.equal(await B.save(), false, "typed against the old version while the stored one changed: a conflict"); faults.commit = null;
  assert.equal(B.saveStatus(), "conflict");
  assert.ok(!ids(JSON.parse(stored(A.State.id))).includes("typed-in-B"), "nothing typed against the old version is written over the new one");
  assert.ok(recoveryRecords().some(r => r.reason === "conflict" && ids(JSON.parse(r.text)).includes("typed-in-B")), "what was typed is kept");
});

// ---------------------------------------------------------------- MC-DATA-01 independent diff review (findings 1, 2, 3, 4, 7)

test("TC-CON-020 review-1 a single refused request aborts its whole transaction: a refused profile write is never reported as saved, and a delete whose copy fails deletes nothing", async () => {
  const id = A.State.id, before = storedRecord(id);
  faults.write = store => store === "profiles" ? "QuotaExceededError" : null;
  A.State.data.Expenses.push(exp("refused"));
  assert.equal(await A.save(), false, "a refused write must not be reported as saved");
  assert.deepEqual(storedRecord(id), before, "nothing of the transaction is applied");
  assert.equal(A.saveStatus(), "failed");
  faults.write = null;
  assert.equal(await A.save(), true); assert.ok(ids(JSON.parse(stored(id))).includes("refused"), "stored once the browser accepts it");
  assert.equal(await A.createProfile("DOOMED"), true); const doomed = A.State.id; assert.equal((await A.switchTo(id)).ok, true);
  const copies = recoveryRecords().length;
  faults.write = store => store === "recovery" ? "QuotaExceededError" : null;
  assert.equal(await A.deleteProfile(doomed), false, "without its recovery copy the profile is not deleted");
  faults.write = null;
  assert.ok(storedIds().includes(doomed)); assert.equal(recoveryRecords().length, copies);
});

test("TC-CON-021 review-2 changes made after a conflict are kept when the user switches profile or chooses the stored version", async () => {
  A.State.data.Expenses[0].Amount = 100; B.State.data.Expenses[0].Amount = 200;
  assert.equal(await A.save(), true); assert.equal(await B.save(), false); assert.ok(B.State.conflict);
  B.State.data.Expenses.push(exp("after-conflict"));                 // typed while the conflict window was open
  assert.equal(await B.resolveConflict("theirs"), true);
  assert.ok(recoveryRecords().some(r => ids(JSON.parse(r.text)).includes("after-conflict")), "'use the stored version' keeps the later change");
  // the same through a profile switch
  A.State.data.Expenses[0].Amount = 300; assert.equal(await A.save(), true);
  B.State.data.Expenses[0].Amount = 400; assert.equal(await B.save(), false); assert.ok(B.State.conflict);
  B.State.data.Expenses.push(exp("before-switch"));
  assert.equal(await B.createProfile("ELSEWHERE"), true);
  assert.ok(recoveryRecords().some(r => ids(JSON.parse(r.text)).includes("before-switch")), "leaving the profile keeps the later change");
});

test("TC-CON-022 review-2 leaving a profile in a 'stale' recovery keeps what is on screen", async () => {
  const id = A.State.id;
  A.State.data.Expenses.push(exp("on-screen"));
  // another window changes the record right after this window's last commit, before the replacement runs: the replacement finds it stale
  let once = true; faults.afterCommit = (stores, mode) => { if (once && mode === "readwrite" && stores.includes("profiles")) { once = false; setStored(id, JSON.stringify({ ...JSON.parse(stored(id)), Goals: [] })); } };
  const r = await A.replaceData(JSON.parse(JSON.stringify(A.State.data)));
  faults.afterCommit = null;
  assert.equal(r.ok, false); assert.equal(A.State.recovery?.kind, "stale");
  assert.equal(await A.createProfile("NEXT"), true);
  assert.ok(recoveryRecords().some(c => c.reason === "unsaved" && ids(JSON.parse(c.text)).includes("on-screen")), "the screen data is kept");
});

test("TC-CON-023 review-3 while a switch reads the next profile, the profile id and the data shown always belong together", async () => {
  const first = A.State.id; A.State.data.Settings.ProfileName = "FIRST"; assert.equal(await A.save(), true);
  assert.equal(await A.createProfile("SECOND"), true); const second = A.State.id;
  const seen = [], p = A.switchTo(first); let done = false; p.then(() => { done = true; });
  while (!done) { seen.push([A.State.id, A.State.data.Settings.ProfileName]); await new Promise(r => setImmediate(r)); }
  seen.push([A.State.id, A.State.data.Settings.ProfileName]);
  for (const [i, n] of seen) assert.ok((i === first && n === "FIRST") || (i === second && n === "SECOND"), `id ${i} shown with the data of "${n}"`);
});

test("TC-CON-024 review-4 an open profile deleted in another window is not shown empty under its id and not re-created by a save", async () => {
  assert.equal(await A.createProfile("SHORT-LIVED"), true); const gone = A.State.id, keep = storedIds().find(i => i !== gone);
  await B.startStorage(); assert.equal((await B.switchTo(gone)).ok, true);
  assert.equal((await A.switchTo(keep)).ok, true);
  assert.equal(await A.deleteProfile(gone), true);
  assert.equal(await B.reloadCurrent(), true);                       // B reloads (nothing unsaved): the record is gone
  assert.notEqual(B.State.id, gone, "another profile is opened");
  B.State.data.Settings.Currency = "EUR"; await B.save();
  assert.ok(!storedIds().includes(gone), "the deleted profile is not re-created");
});

test("TC-CON-025 review-7 flush() also waits for the commit that follows (changes typed and saved while the first commit ran)", async () => {
  // MC-DATA-01 Rev2 adaptation: the follow-up commit used to come from a merge; it now comes from a save() made while the first commit is writing
  A.State.data.Expenses.push(exp("first"));
  let once = true;                                                    // typed and saved (as the app does after every edit) while the first commit is writing
  faults.write = store => { if (once && store === "profiles") { once = false; A.State.data.Expenses.push(exp("typed-meanwhile")); A.save(); } return null; };
  A.save();
  const ok = await A.flush(); faults.write = null;
  assert.equal(ok, true, "flush (called at once, as switching and closing do) waits until everything is stored");
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))).sort(), ["base", "first", "typed-meanwhile"]);
});

// O-13 (MC-UX-01): the automatic reload (main.js "mc-remote-change" -> reloadCurrent) reads the stored profile asynchronously. Whatever happens in this
// window while that read is on its way must not be overwritten when the result arrives. The read is held deterministically in the test IndexedDB
// (faults.holdComplete: the read transaction has finished, its result is not delivered yet) - no timing delays.
const holdNextRead = () => {
  let release, reached; const gate = new Promise(r => { release = r; }), hit = new Promise(r => { reached = r; });
  faults.holdComplete = (stores, mode) => {
    if (mode !== "readonly" || stores.length !== 1 || stores[0] !== "profiles") return null;
    faults.holdComplete = null; reached(); return gate;                   // only the next profile read: everything else runs normally
  };
  return { reached: hit, release };
};

test("TC-CON-028 O-13 an automatic reload that completes after a conflict was detected keeps the conflict, the recovery copy and the user's change", async () => {
  A.State.data.Expenses.push(exp("t1")); assert.equal(await A.save(), true);    // the other window saves
  const h = holdNextRead(), p = B.reloadCurrent(); await h.reached;           // this window's reload has read [base, t1]; the result is on its way
  B.State.data.Expenses.push(exp("t2"));
  assert.equal(await B.save(), false, "this window's save is a conflict (it is based on the older revision)");
  assert.equal(B.saveStatus(), "conflict"); const rid = B.State.conflict?.rid;
  h.release(); assert.equal(await p, false, "the reload must not be applied");
  assert.equal(B.saveStatus(), "conflict", "the conflict stays visible (never 'saved')");
  assert.ok(B.State.conflict && B.State.conflict.rid === rid, "the conflict information is not cleared");
  assert.deepEqual(ids(B.State.data).sort(), ["base", "t2"], "the user's change stays on screen");
  const kept = recoveryRecords().find(r => r.rid === rid);
  assert.ok(kept && kept.status === "unresolved", "the recovery copy is available"); assert.deepEqual(ids(JSON.parse(kept.text)).sort(), ["base", "t2"]);
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))).sort(), ["base", "t1"], "the other window's version is not overwritten, nothing is combined");
  assert.equal(await B.save(), false, "no write until the user decides");
});

test("TC-CON-029 O-13 an automatic reload that completes after an unsaved change does not overwrite it; the next save is a conflict with a recovery copy", async () => {
  A.State.data.Expenses.push(exp("t1")); assert.equal(await A.save(), true);
  const h = holdNextRead(), p = B.reloadCurrent(); await h.reached;
  B.State.data.Expenses.push(exp("t2", 77));                                  // typed, save() not called yet
  h.release(); assert.equal(await p, false, "the reload must not be applied");
  assert.deepEqual(ids(B.State.data).sort(), ["base", "t2"], "the unsaved change is not overwritten");
  assert.equal(B.hasUnsavedChanges(), true, "and still counts as unsaved");
  assert.equal(await B.save(), false, "the next save follows the revision check: a conflict, never a silent success");
  assert.equal(B.saveStatus(), "conflict");
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))).sort(), ["base", "t1"], "nothing is combined");
  const kept = recoveryRecords().find(r => r.rid === B.State.conflict.rid);
  assert.ok(kept && kept.status === "unresolved"); assert.deepEqual(ids(JSON.parse(kept.text)).sort(), ["base", "t2"], "the change is kept as a recovery copy");
});

test("TC-CON-030 O-13 an automatic reload that completes while a save is in progress is not applied; the save ends as a conflict", async () => {
  A.State.data.Expenses.push(exp("t1")); assert.equal(await A.save(), true);
  const h = holdNextRead(), p = B.reloadCurrent(); await h.reached;
  B.State.data.Expenses.push(exp("t2"));
  faults.write = () => { h.release(); return null; };                        // the reload's result arrives while the save transaction is writing
  const s = B.save(); assert.equal(await p, false, "the reload must not be applied during a save"); faults.write = null;
  assert.equal(await s, false); assert.equal(B.saveStatus(), "conflict");
  assert.deepEqual(ids(B.State.data).sort(), ["base", "t2"]);
  assert.ok(recoveryRecords().some(r => r.rid === B.State.conflict.rid && ids(JSON.parse(r.text)).includes("t2")));
});

test("TC-CON-031 O-13 overlapping reloads: an older read that arrives after a newer reload was applied is not applied (no stale revision on screen)", async () => {
  A.State.data.Expenses.push(exp("t1")); assert.equal(await A.save(), true);   // revision n+1: [base, t1]
  const h = holdNextRead(), p1 = B.reloadCurrent(); await h.reached;          // the first reload has read n+1
  A.State.data.Expenses = A.State.data.Expenses.filter(e => e.Id !== "t1"); assert.equal(await A.save(), true);   // n+2: [base] again (same data as B shows)
  assert.equal(await B.reloadCurrent(), true, "the newer reload is applied");
  h.release(); assert.equal(await p1, false, "the older read must not be applied over it");
  assert.deepEqual(ids(B.State.data), ["base"], "the screen shows the latest stored version");
  B.State.data.Expenses.push(exp("after")); assert.equal(await B.save(), true, "this window is on the latest revision: its next save is a normal save");
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))).sort(), ["after", "base"]);
});

test("TC-CON-032 O-13 a profile switch while an automatic reload reads: the reload does not re-open the previous profile", async () => {
  const first = B.State.id;
  assert.equal(await B.createProfile("SECOND"), true); const second = B.State.id;
  assert.equal((await B.switchTo(first)).ok, true);
  A.State.data.Expenses.push(exp("t1")); assert.equal(await A.save(), true);
  const h = holdNextRead(), p = B.reloadCurrent(); await h.reached;
  assert.equal((await B.switchTo(second)).ok, true);
  h.release(); assert.equal(await p, false, "the reload of the previous profile must not be applied");
  assert.equal(B.State.id, second, "the profile the user switched to stays open");
  assert.equal(B.State.data.Settings.ProfileName, "SECOND", "with its own data");
  assert.deepEqual(ids(B.State.data), []);
});

test("TC-CON-033 O-13 control: a reload during which nothing changes in this window is applied as before", async () => {
  A.State.data.Expenses.push(exp("t1")); assert.equal(await A.save(), true);
  const h = holdNextRead(), p = B.reloadCurrent(); await h.reached; h.release();
  assert.equal(await p, true);
  assert.deepEqual(ids(B.State.data).sort(), ["base", "t1"]); assert.equal(B.saveStatus(), "saved");
  B.State.data.Expenses.push(exp("t2")); assert.equal(await B.save(), true, "sequential save on the latest revision");
  assert.deepEqual(ids(JSON.parse(stored(A.State.id))).sort(), ["base", "t1", "t2"]);
});
