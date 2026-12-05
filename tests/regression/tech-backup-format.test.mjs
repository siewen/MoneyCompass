// MC-TECH-01 (DATA-003): backup and profile files in format 2. No key built into MoneyCompass is used for writing any more: a backup is either
// password-protected (AES-256-GCM, key from the password with PBKDF2-SHA-256) or an ordinary readable file that is explicitly marked unprotected,
// with a SHA-256 integrity value that detects accidental damage (not authentication). Files of every earlier version stay readable.
// Node, synthetic data only. The folder generations (DATA-009) are tested in a real Chromium page: tests/browser/tech-backup.spec.mjs.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage, rawKeys, raw } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";

const fx = async n => readFile(new URL("../fixtures/" + n, import.meta.url), "utf8");
const MARKER = "SYNTH-SECRET-MARKER-7f3a";
const sample = () => core.normalise({ Incomes: [{ Id: "i1", Name: "SYNTH pay", Amount: 5000, Currency: "PLN", Frequency: "Monthly", Date: "2026-11-01T00:00:00", Active: true }],
  Expenses: [{ Id: "e1", Date: "2026-11-02T00:00:00", Amount: 12.34, Category: "Food", Description: MARKER, Essential: true }], Holdings: [], Settings: { ProfileName: "SYNTH-TECH", Language: "en" } });
const askNever = async () => assert.fail("no password should be asked");
const read = (text, pw) => crypt.readBackupText(text, pw === undefined ? askNever : async () => pw);
beforeEach(async () => { resetStorage(); await core.startStorage(); crypt.forgetFileKeys(); });

test("TC-BAK-101 DATA-003 without a file password the backup is explicitly UNPROTECTED (no built-in key), restores exactly, and accidental damage is detected", async () => {
  const text = await crypt.backupFileText(sample(), undefined, { kind: "generation", gen: "0123456789abcdef", created: "2026-12-03T18:00:00.000Z" });
  const x = JSON.parse(text), m = x.MoneyCompassBackup;
  assert.equal(Object.keys(x)[0], "MoneyCompassBackup", "the mark comes first in the file");
  assert.equal(m.format, 2); assert.equal(m.protection, "none"); assert.match(m.notice, /NOT ENCRYPTED/);
  assert.equal(m.integrity.alg, "SHA-256"); assert.match(m.integrity.note, /not authentication/);
  assert.equal(x.Kdf, undefined); assert.equal(x.MoneyCompassEncrypted, undefined, "no encryption that only looks like protection");
  assert.equal(await crypt.openBuiltin(x), null);
  const r = await read(text);
  assert.equal(r.format, "v2-none"); assert.deepEqual(r.data, JSON.parse(JSON.stringify(sample())), "the restored profile is identical");
  assert.equal(r.data.MoneyCompassBackup, undefined, "the mark is not part of the restored profile");
  // accidental damage: a changed amount, a removed entry, a truncated file
  assert.deepEqual(await read(text.replace("12.34", "12.35")), { error: "damaged" });
  assert.deepEqual(await read(JSON.stringify({ ...x, Expenses: [] })), { error: "damaged" });
  assert.deepEqual(await read(text.slice(0, -20)), { error: "not-a-profile" });
  // an earlier MoneyCompass version (rollback) can still load it: it is a complete profile file
  assert.equal(core.profileProblem(x), ""); assert.equal(core.looksLikeProfile(x), true);
});

test("TC-BAK-102 DATA-003 with a file password the backup is genuinely encrypted: content unreadable, wrong password refused, right password restores", async () => {
  assert.equal(await crypt.setFilePassword("synthetic-password-tech-1"), true);
  const text = await crypt.backupFileText(sample(), undefined, { kind: "generation", gen: "fedcba9876543210", created: "2026-12-03T18:00:00.000Z" });
  const x = JSON.parse(text);
  assert.equal(x.MoneyCompassBackup.protection, "password"); assert.equal(x.Kdf, "PBKDF2-SHA256"); assert.equal(x.Rounds, 600000);
  assert.ok(!text.includes(MARKER) && !text.includes("SYNTH-TECH") && !text.includes("12.34"), "no profile content in the clear");
  assert.equal(x.MoneyCompassBackup.integrity, undefined, "the authenticated encryption itself protects the content");
  const asked = []; let answers = ["wrong-password", "synthetic-password-tech-1"];
  const r = await crypt.readBackupText(text, async retry => { asked.push(retry); return answers.shift(); });
  assert.deepEqual(asked, [false, true]); assert.equal(r.format, "v2-password"); assert.equal(r.data.Expenses[0].Description, MARKER);
  assert.deepEqual(await crypt.readBackupText(text, async () => null), { cancelled: true });
});

test("TC-BAK-103 DATA-003 a file whose mark contradicts its content is refused, never guessed (no silent downgrade on restore)", async () => {
  const plain = JSON.parse(await crypt.backupFileText(sample()));
  // claims a password but carries the profile in the clear
  assert.deepEqual(await read(JSON.stringify({ ...plain, MoneyCompassBackup: { ...plain.MoneyCompassBackup, protection: "password" } })), { error: "damaged" });
  await crypt.setFilePassword("synthetic-password-tech-2");
  const enc = JSON.parse(await crypt.backupFileText(sample()));
  // claims "none" but is encrypted; a "password" file that is really a built-in-key file
  assert.deepEqual(await read(JSON.stringify({ ...enc, MoneyCompassBackup: { ...enc.MoneyCompassBackup, protection: "none", integrity: { alg: "SHA-256", value: "0".repeat(64) } } })), { error: "damaged" });
  const legacy = JSON.parse(await fx("legacy-backup-builtin.mcbak"));
  assert.deepEqual(await read(JSON.stringify({ MoneyCompassBackup: enc.MoneyCompassBackup, ...legacy })), { error: "damaged" });
  // header validation of the mark itself
  for (const [what, m, want] of [["newer format", { ...enc.MoneyCompassBackup, format: 3 }, "unsupported"], ["format 1", { ...enc.MoneyCompassBackup, format: 1 }, "damaged"],
    ["unknown protection", { ...enc.MoneyCompassBackup, protection: "weak" }, "damaged"], ["bad time", { ...enc.MoneyCompassBackup, created: "yesterday" }, "damaged"],
    ["bad generation id", { ...enc.MoneyCompassBackup, gen: "../../x" }, "damaged"], ["not an object", "x", "damaged"], ["missing integrity", { ...plain.MoneyCompassBackup, integrity: undefined }, "damaged"]])
    assert.deepEqual(await read(JSON.stringify({ ...(what === "missing integrity" ? plain : enc), MoneyCompassBackup: m })), { error: want }, what);
  assert.deepEqual(await read("x".repeat(64 * 1024 * 1024 + 1)), { error: "too-large" });
});

test("TC-BAK-104 DATA-003 protected profile: without the password in this session NOTHING is written (never an unprotected file instead)", async () => {
  await crypt.setFilePassword("synthetic-password-tech-3"); crypt.forgetFileKeys();   // the browser was restarted
  assert.equal(crypt.needsFilePassword(), true);
  assert.equal(await crypt.backupFileText(sample(), undefined, { kind: "generation", gen: "00112233445566aa", created: "2026-12-03T18:00:00.000Z" }), null);
  assert.equal(await crypt.backupFileText(sample(), undefined, { kind: "manual" }), null);
  assert.equal(await crypt.unlockFilePassword("synthetic-password-tech-3"), true);
  assert.equal(JSON.parse(await crypt.backupFileText(sample())).MoneyCompassBackup.protection, "password");
});

test("TC-BAK-105 DATA-003 files of earlier versions are still read: built-in-key backup, password backup, plain profile", async () => {
  const b = await read(await fx("legacy-backup-builtin.mcbak")); assert.equal(b.format, "legacy-builtin"); assert.ok(b.data);
  const p = await read(await fx("legacy-backup-password.mcbak"), "synthetic-fixture-pw-1"); assert.equal(p.format, "legacy-password"); assert.deepEqual(p.data.Incomes.map(i => i.Id), ["li1"]);
  const j = await read(await fx("legacy-profile-v1.json")); assert.equal(j.format, "plain"); assert.ok(j.data);
});

test("TC-BAK-106 DATA-003 password change: earlier backups open only with the old password, new ones only with the new password", async () => {
  await crypt.setFilePassword("synthetic-old-password-1"); const before = await crypt.backupFileText(sample());
  await crypt.setFilePassword("synthetic-new-password-2"); const after = await crypt.backupFileText(sample());
  const x = JSON.parse(before), y = JSON.parse(after);
  assert.ok(await crypt.decryptFile(x, "synthetic-old-password-1")); assert.equal(await crypt.decryptFile(x, "synthetic-new-password-2"), null);
  assert.ok(await crypt.decryptFile(y, "synthetic-new-password-2")); assert.equal(await crypt.decryptFile(y, "synthetic-old-password-1"), null);
  assert.notEqual(x.Salt, y.Salt, "a new password gets a new salt");
});

test("TC-BAK-107 DATA-003/DATA-008 neither the password nor a usable key is kept in browser storage", async () => {
  await crypt.setFilePassword("synthetic-password-tech-4"); const text = await crypt.backupFileText(sample()); const x = JSON.parse(text);
  const values = rawKeys().map(k => String(raw(k)));
  assert.ok(!values.some(v => v.includes("synthetic-password-tech-4")), "no plaintext password");
  // every stored base64 value of 32 bytes is tried as an AES key on the backup: none opens it
  for (const v of values.flatMap(v => v.match(/[A-Za-z0-9+/]{43}=/g) || [])) {
    const raw32 = Buffer.from(v, "base64"); if (raw32.length !== 32) continue;
    const k = await crypto.subtle.importKey("raw", raw32, "AES-GCM", false, ["decrypt"]);
    await assert.rejects(crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(x.Iv, "base64") }, k, Buffer.from(x.Data, "base64")));
  }
});

test("TC-BAK-108 DATA-003 static: the built-in key is used only to READ older files; no code path encrypts with it", async () => {
  const src = (await readFile(new URL("../../docs/app/js/crypt.js", import.meta.url), "utf8")).replace(/\r\n/g, "\n");
  const uses = [...src.matchAll(/BUILTIN/g)].map(m => src.slice(Math.max(0, m.index - 80), m.index + 120));
  assert.ok(uses.length >= 2);
  for (const u of uses) assert.ok(!/\["encrypt"\]|encrypt\(/.test(u.replace(/["']decrypt["']/g, "")) || /\["decrypt"\]/.test(u), "BUILTIN near an encryption call: " + u);
  assert.ok(!/importKey\("raw", BUILTIN, "AES-GCM", false, \["encrypt"\]\)/.test(src), "no encryption key is made from the built-in bytes");
  for (const f of ["backup.js", "dialogs.js"]) assert.ok(!/BUILTIN|Kdf: "builtin"/.test(await readFile(new URL("../../docs/app/js/" + f, import.meta.url), "utf8")), f);
});
