// Backup-file regression tests (Node). Covers the file formats and the cryptographic behaviour of crypt.js.
// Honest scope: these tests exercise the file TEXT produced and parsed by the app. They do not write physical files and do not exercise
// the File System Access picker (see tests/browser/backup-fsa.spec.mjs for the browser-side tests, which use the browser's private file system).
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage, raw } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";

const fx = async n => readFile(new URL("../fixtures/" + n, import.meta.url), "utf8");
const sample = () => core.normalise({ Incomes: [{ Id: "i1", Name: "SYNTH pay", Amount: 5000, Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true }],
  Expenses: [{ Id: "e1", Date: "2026-11-02T00:00:00", Amount: 12.34, Category: "Food", Description: "SYNTH", Essential: true }], Holdings: [], Settings: { ProfileName: "SYNTH-BACKUP", Language: "en" } });
beforeEach(() => { resetStorage(); core.loadCurrent(); });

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
  const stored = JSON.parse(raw("mc-filekey:" + core.State.id));
  let opened = false;
  try {
    const k = await crypto.subtle.importKey("raw", Buffer.from(stored.key, "base64"), "AES-GCM", false, ["decrypt"]);
    await crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(x.Iv, "base64") }, k, Buffer.from(x.Data, "base64")); opened = true;
  } catch { opened = false; }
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
  const x = JSON.parse(await crypt.backupFileText(sample()));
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
  core.State.data.Expenses.push({ Id: "junk", Date: "2026-11-09T00:00:00", Amount: 1, Category: "Food", Description: "to be replaced", Essential: false }); core.save();
  core.replaceData(await crypt.openBuiltin(x));
  assert.deepEqual(core.State.data.Expenses.map(e => e.Id), ["e1"]);
  assert.deepEqual(core.State.data.Incomes.map(e => e.Id), ["i1"]);
  assert.equal(core.State.data.Loans.length, 1);
  assert.equal(JSON.parse(raw("mc-p:" + core.State.id)).Expenses.length, 1, "the restored data is persisted");
});

test("TC-BAK-009 a file password is per file: two backups of the same data differ (fresh IV) and both decrypt", async () => {
  await crypt.setFilePassword("synthetic-password-123");
  const a = JSON.parse(await crypt.profileFileText(sample())), b = JSON.parse(await crypt.profileFileText(sample()));
  assert.notEqual(a.Iv, b.Iv); assert.notEqual(a.Data, b.Data);
  assert.ok(await crypt.decryptFile(a, "synthetic-password-123")); assert.ok(await crypt.decryptFile(b, "synthetic-password-123"));
});
