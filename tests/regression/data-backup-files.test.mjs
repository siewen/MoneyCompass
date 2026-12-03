// Backup-file regression tests (Node). Covers the file formats and the cryptographic behaviour of crypt.js.
// Honest scope: these tests exercise the file TEXT produced and parsed by the app. They do not write physical files and do not exercise
// the File System Access picker (see tests/browser/backup-fsa.spec.mjs for the browser-side tests, which use the browser's private file system).
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage, raw, rawKeys, setRaw, guardReads, guardRemoves } from "../helpers/node-env.mjs";
import { stored } from "../helpers/idb-storage.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";

const fx = async n => readFile(new URL("../fixtures/" + n, import.meta.url), "utf8");
const sample = () => core.normalise({ Incomes: [{ Id: "i1", Name: "SYNTH pay", Amount: 5000, Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true }],
  Expenses: [{ Id: "e1", Date: "2026-11-02T00:00:00", Amount: 12.34, Category: "Food", Description: "SYNTH", Essential: true }], Holdings: [], Settings: { ProfileName: "SYNTH-BACKUP", Language: "en" } });
// MC-DATA-01 adaptation: start-up is asynchronous (startStorage); the restored profile is read from IndexedDB (stored) instead of "mc-p:<id>".
beforeEach(async () => { resetStorage(); await core.startStorage(); });

test("TC-BAK-001 DATA-003 an automatic backup file cannot be opened by anyone who has only the public application source", async () => {
  const x = JSON.parse(await crypt.backupFileText(sample()));
  const opened = await crypt.openBuiltin(x);
  assert.equal(opened, null, "DATA-003: the built-in backup key opens the file without any user secret");
});

test("TC-BAK-002 password-protected file round trip restores identical records; wrong password is rejected", async () => {
  await crypt.setFilePassword("synthetic-password-123");
  const d = sample();
  const x = JSON.parse(await crypt.profileFileText(d));
  assert.equal(crypt.isEncryptedFile(x), true);
  assert.equal(x.Kdf, "PBKDF2-SHA256");
  assert.deepEqual(await crypt.decryptFile(x, "synthetic-password-123"), JSON.parse(JSON.stringify(d)));
  assert.equal(await crypt.decryptFile(x, "synthetic-password-124"), null, "a wrong password must be rejected");
  assert.equal(await crypt.decryptFile(x, ""), null);
});

test("TC-BAK-003 DATA-008 the key that protects a password file is not kept in browser storage", async () => {
  await crypt.setFilePassword("synthetic-password-123");
  const x = JSON.parse(await crypt.profileFileText(sample()));
  // MC-DATA-01 adaptation: the baseline stored the key under "mc-filekey:<id>"; once it is no longer stored there, every stored value is tried as the key
  // (a missing key used to make this test throw instead of reporting the property).
  const candidates = [];
  for (const k of rawKeys()) { try { const v = JSON.parse(raw(k)); if (v && typeof v.key === "string") candidates.push(v.key); } catch { /* not JSON */ } }
  let opened = false;
  for (const c of candidates) {
    try {
      const k = await crypto.subtle.importKey("raw", Buffer.from(c, "base64"), "AES-GCM", false, ["decrypt"]);
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(x.Iv, "base64") }, k, Buffer.from(x.Data, "base64")); opened = true;
    } catch { /* not the key */ }
  }
  assert.equal(opened, false, "DATA-008: the file was decrypted with the key stored in localStorage, without the password");
});

test("TC-BAK-004 a file without a password is plain JSON that is recognised as a profile", async () => {
  const text = await crypt.profileFileText(sample());
  assert.equal(crypt.fileProtected(), false);
  assert.equal(core.looksLikeProfile(JSON.parse(text)), true);
});

test("TC-BAK-005 legacy built-in-key backup fixture (baseline format) still opens with the original records", async () => {
  const x = JSON.parse(await fx("legacy-backup-builtin.mcbak"));
  assert.equal(crypt.isBuiltinFile(x), true);
  const d = await crypt.openBuiltin(x);
  assert.equal(core.looksLikeProfile(d), true);
  assert.deepEqual(d.Expenses.map(e => e.Id), ["le1", "le2"]);
  assert.equal(d.Settings.ProfileName, "SYNTH Legacy");
});

test("TC-BAK-006 legacy password backup fixture (baseline format) opens only with the right password", async () => {
  const x = JSON.parse(await fx("legacy-backup-password.mcbak"));
  assert.equal(crypt.isEncryptedFile(x), true); assert.equal(crypt.isBuiltinFile(x), false);
  assert.equal(await crypt.decryptFile(x, "synthetic-fixture-pw-2"), null);
  const d = await crypt.decryptFile(x, "synthetic-fixture-pw-1");
  assert.deepEqual(d.Incomes.map(i => i.Id), ["li1"]);
});

test("TC-BAK-007 invalid and tampered backup files are rejected without throwing and without partial data", async () => {
  assert.equal(crypt.isEncryptedFile(null), false); assert.equal(crypt.isEncryptedFile("x"), false); assert.equal(crypt.isEncryptedFile({}), false);
  assert.equal(await crypt.openBuiltin({ MoneyCompassEncrypted: 1, Kdf: "builtin", Iv: "AAAA", Data: "AAAA" }), null);
  assert.equal(await crypt.openBuiltin({}), null);
  // MC-TECH-01 adaptation (DATA-003): new backups are no longer encrypted with the built-in key, so the tamper checks of that format run on the
  // legacy built-in-key fixture (files of earlier versions are still read); the same checks for the new unprotected format are in TC-BAK-101.
  const x = JSON.parse(await fx("legacy-backup-builtin.mcbak"));
  const bytes = Buffer.from(x.Data, "base64"); bytes[5] ^= 0xff;                       // flip one ciphertext byte
  assert.equal(await crypt.openBuiltin({ ...x, Data: bytes.toString("base64") }), null, "authenticated encryption must reject a modified file");
  assert.equal(await crypt.openBuiltin({ ...x, Data: x.Data.slice(0, 20) }), null, "a truncated file must be rejected");
  await crypt.setFilePassword("synthetic-password-123");
  const p = JSON.parse(await crypt.profileFileText(sample()));
  assert.equal(await crypt.decryptFile({ ...p, Data: p.Data.slice(0, 20) }, "synthetic-password-123"), null);
  assert.equal(await crypt.decryptFile({ ...p, Salt: "!!!" }, "synthetic-password-123"), null);
});

test("TC-BAK-008 restoring a backup brings back every synthetic record through the app's own replaceData", async () => {
  const d = sample(); d.Loans.push({ Id: "l1", Name: "SYNTH loan", Kind: "other", Remaining: 1000, MonthlyPayment: 100, RatePercent: 6 });
  const x = JSON.parse(await crypt.backupFileText(d));
  // MC-TECH-01 adaptation (DATA-003): the backup is read with the app's own reader (readBackupText) instead of the built-in-key decryption
  const opened = (await crypt.readBackupText(JSON.stringify(x), async () => assert.fail("an unprotected backup needs no password"))).data;
  core.State.data.Expenses.push({ Id: "junk", Date: "2026-11-09T00:00:00", Amount: 1, Category: "Food", Description: "to be replaced", Essential: false }); await core.save();
  assert.equal((await core.replaceData(opened)).ok, true);
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["e1"]);
  assert.deepEqual(core.State.data.Incomes.map(e => e.Id), ["i1"]);
  assert.equal(core.State.data.Loans.length, 1);
  assert.equal(JSON.parse(stored(core.State.id)).Expenses.length, 1, "the restored data is persisted");
});

test("TC-BAK-009 a file password is per file: two backups of the same data differ (fresh IV) and both decrypt", async () => {
  await crypt.setFilePassword("synthetic-password-123");
  const a = JSON.parse(await crypt.profileFileText(sample())), b = JSON.parse(await crypt.profileFileText(sample()));
  assert.notEqual(a.Iv, b.Iv); assert.notEqual(a.Data, b.Data);
  assert.ok(await crypt.decryptFile(a, "synthetic-password-123")); assert.ok(await crypt.decryptFile(b, "synthetic-password-123"));
});

test("TC-BAK-010 DATA-012 the backup reminder counts income entries (the collection is 'Incomes')", async () => {
  const { reminderEntries } = await import("../../docs/app/js/backup.js");
  const d = core.newData();
  for (let i = 0; i < 4; i++) d.Incomes.push({ Id: "i" + i, Name: "SYNTH", Amount: 100, Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true });
  assert.equal(reminderEntries(d), 4, "DATA-012: income entries are not counted by the backup reminder");
});

test("TC-BAK-011 DATA-008 after a restart a protected profile needs its password: nothing is written unprotected, a wrong password is refused", async () => {
  await crypt.setFilePassword("synthetic-password-123");
  crypt.forgetFileKeys();                                                        // MoneyCompass was closed and opened again
  assert.equal(crypt.fileProtected(), true);
  assert.equal(crypt.needsFilePassword(), true);
  assert.equal(await crypt.backupFileText(sample()), null, "a protected profile must never fall back to an unprotected backup");
  assert.equal(await crypt.unlockFilePassword("synthetic-password-124"), false);
  assert.equal(await crypt.unlockFilePassword("synthetic-password-123"), true);
  const x = JSON.parse(await crypt.backupFileText(sample()));
  assert.equal(x.Kdf, "PBKDF2-SHA256");
  assert.ok(await crypt.decryptFile(x, "synthetic-password-123"));
  for (const k of rawKeys()) assert.ok(!/"key"\s*:/.test(raw(k) || ""), "no stored value holds a key: " + k);
});

test("TC-BAK-012 DATA-008 a key stored by an earlier version keeps working and is replaced by a check record once the password is entered", async () => {
  // what versions before MC-DATA-01 stored: the derived key itself
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode("synthetic-legacy-pw"), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 300000 }, base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const k64 = Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64"), s64 = Buffer.from(salt).toString("base64");
  globalThis.localStorage.setItem("mc-filekey:" + core.State.id, JSON.stringify({ salt: s64, key: k64 }));
  crypt.forgetFileKeys();
  assert.equal(crypt.legacyKeyStored(), true); assert.equal(crypt.needsFilePassword(), false, "backups keep working after the update");
  const before = JSON.parse(await crypt.backupFileText(sample()));
  assert.ok(await crypt.decryptFile(before, "synthetic-legacy-pw"), "files written with the old key open with the password");
  assert.equal(await crypt.unlockFilePassword("wrong-legacy-pw"), false);
  assert.equal(crypt.legacyKeyStored(), true, "a wrong password changes nothing");
  assert.equal(await crypt.unlockFilePassword("synthetic-legacy-pw"), true);
  assert.equal(crypt.legacyKeyStored(), false, "the stored key is removed once the password was proven");
  assert.equal(raw("mc-filekey:" + core.State.id), null);
  assert.ok(raw("mc-fileprot:" + core.State.id));
  crypt.forgetFileKeys();
  assert.equal(crypt.needsFilePassword(), true);
  assert.equal(await crypt.unlockFilePassword("synthetic-legacy-pw"), true, "the same password opens the converted protection");
});

test("TC-BAK-013 file headers are validated before use: absurd round counts, unknown formats, broken fields and oversized files are refused", async () => {
  await crypt.setFilePassword("synthetic-password-123");
  const p = JSON.parse(await crypt.profileFileText(sample()));
  const ask = async () => "synthetic-password-123";
  assert.equal((await crypt.readBackupText(JSON.stringify({ ...p, Rounds: 2e9 }), ask)).error, "damaged");
  assert.equal((await crypt.readBackupText(JSON.stringify({ ...p, Kdf: "scrypt-unknown" }), ask)).error, "unsupported");
  assert.equal((await crypt.readBackupText(JSON.stringify({ ...p, MoneyCompassEncrypted: 2 }), ask)).error, "unsupported");
  assert.equal((await crypt.readBackupText(JSON.stringify({ ...p, Iv: "AAAA" }), ask)).error, "damaged");
  assert.equal((await crypt.readBackupText("x".repeat(crypt.MAX_FILE_BYTES + 1), ask)).error, "too-large");
  assert.ok((await crypt.readBackupText(JSON.stringify(p), ask)).data, "the valid file still opens");
});

test("TC-BAK-014 DATA-008 deleting a profile removes its file-password check record (no orphaned protection data stays behind)", async () => {
  const first = core.State.id;
  assert.equal(await core.createProfile("SYNTH-DELETE-ME"), true);
  const gone = core.State.id;
  assert.equal(await crypt.setFilePassword("synthetic-password-123"), true);
  assert.notEqual(raw("mc-fileprot:" + gone), null, "the check record exists while the profile exists");
  assert.equal((await core.switchTo(first)).ok, true);
  assert.equal(await core.deleteProfile(gone), true);
  assert.equal(raw("mc-fileprot:" + gone), null, "the check record of a deleted profile must be removed");
  assert.equal(raw("mc-filekey:" + gone), null);
});

// ---------------------------------------------------------------- MC-DATA-01 Rev2 (independent review): protection metadata failures, legacy key removal
const legacyKeyFor = async (id, password) => {                                  // what versions before MC-DATA-01 stored: the derived, extractable key
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 300000 }, base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  setRaw("mc-filekey:" + id, JSON.stringify({ salt: Buffer.from(salt).toString("base64"), key: Buffer.from(await crypto.subtle.exportKey("raw", key)).toString("base64") }));
};

test("TC-BAK-015 Rev2 damaged or unreadable protection metadata never lets a protected profile's backup be written with the built-in key", async () => {
  const id = core.State.id;
  assert.equal(crypt.fileProtectionProblem(), ""); assert.equal(crypt.fileProtected(), false, "genuinely absent metadata: not protected");
  // MC-TECH-01 adaptation (DATA-003): with no protection metadata the backup is written UNPROTECTED and marked so (no built-in key any more)
  const plainFile = JSON.parse(await crypt.backupFileText(sample()));
  assert.equal(plainFile.MoneyCompassBackup.protection, "none", "only then is the backup written without a password"); assert.equal(plainFile.Kdf, undefined);
  await crypt.setFilePassword("synthetic-password-123"); crypt.forgetFileKeys();      // protected; the app was closed and opened again
  const good = raw("mc-fileprot:" + id);
  for (const [what, damage, undo, problem] of [
    ["malformed check record", () => setRaw("mc-fileprot:" + id, "{broken"), () => setRaw("mc-fileprot:" + id, good), "damaged"],
    ["check record with missing fields", () => setRaw("mc-fileprot:" + id, JSON.stringify({ v: 2, salt: "AAAA" })), () => setRaw("mc-fileprot:" + id, good), "damaged"],
    ["browser refuses to read the check record", () => guardReads(k => k === "mc-fileprot:" + id), () => guardReads(null), "unavailable"],
    ["browser refuses to read the legacy key record", () => guardReads(k => k === "mc-filekey:" + id), () => guardReads(null), "unavailable"],
  ]) {
    damage();
    assert.equal(crypt.fileProtectionProblem(), problem, what);
    assert.equal(crypt.fileProtected(), true, what + ": still treated as protected");
    assert.equal(crypt.needsFilePassword(), true, what);
    assert.equal(await crypt.backupFileText(sample()), null, what + ": the backup must not be written with the built-in key");
    assert.equal(await crypt.profileFileText(sample()), null, what + ": nor a profile file in plain text");
    undo();
  }
  setRaw("mc-filekey:" + id, "not json");                                       // a damaged record of an older version, without a check record
  globalThis.localStorage.removeItem("mc-fileprot:" + id);
  assert.equal(crypt.fileProtectionProblem(), "damaged"); assert.equal(crypt.fileProtected(), true);
  assert.equal(await crypt.backupFileText(sample()), null, "a damaged legacy record also keeps the backup paused");
  assert.equal(await crypt.setFilePassword("synthetic-password-456"), true, "setting the password again is the way out");
  assert.equal(crypt.fileProtectionProblem(), ""); assert.equal(JSON.parse(await crypt.backupFileText(sample())).Kdf, "PBKDF2-SHA256");
});

test("TC-BAK-016 Rev2 removal of an older version's extractable key is verified; a key that could not be removed is reported", async () => {
  const id = core.State.id;
  await legacyKeyFor(id, "synthetic-legacy-pw"); crypt.forgetFileKeys();
  guardRemoves(k => k === "mc-filekey:" + id);                                  // the browser refuses to remove it
  assert.equal(await crypt.unlockFilePassword("synthetic-legacy-pw"), true, "the password is accepted and the check record stored");
  assert.ok(raw("mc-fileprot:" + id));
  assert.notEqual(raw("mc-filekey:" + id), null, "the browser kept the old key");
  assert.equal(crypt.legacyKeyStored(), true, "the remaining risk is reported, not hidden");
  assert.equal(await crypt.setFilePassword("synthetic-password-789"), true);
  assert.equal(crypt.legacyKeyStored(), true, "still reported after a new password");
  assert.equal(crypt.removeFilePassword(), false, "turning the password off is not reported as done while the old key remains");
  guardRemoves(null);
  assert.equal(await crypt.setFilePassword("synthetic-password-789"), true);
  assert.equal(raw("mc-filekey:" + id), null, "removed once the browser allows it");
  assert.equal(crypt.legacyKeyStored(), false);
  guardReads(k => k === "mc-filekey:" + id);
  assert.equal(crypt.legacyKeyStored(), true, "a browser that does not answer is not taken as 'removed'");
  guardReads(null);
});
