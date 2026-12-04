// MC-TECH-01 Rev2 (R02): password protection of profile files and backups is FREE for Free and Pro users (owner decision of Rev2, superseding the earlier
// "file password = Pro"). The entitlement was changed explicitly (the one Pro gate on setting the file password was removed); no licence is bypassed or
// fabricated: every test here runs WITHOUT a licence (license.isPro === false), which is exactly the Free user. The cryptography is unchanged
// (PBKDF2-SHA-256 600 000 rounds + AES-256-GCM, no universal key, no stored password or extractable key, fail-closed metadata, no silent downgrade).
// Pro equivalence: the crypto and backup modules read no licence at all (static check below), so a Pro user runs the very same code paths.
// Node, synthetic data only. The Free user in a real Chromium page: tests/browser/tech-rev2.spec.mjs, TC-BRW-160…162.
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { execSync } from "node:child_process";
import { resetStorage, rawKeys, raw, setRaw } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";

const PW = "synthetic-free-password-r02";
const MARKER = "SYNTH-R02-MARKER-91c2";
const sample = () => core.normalise({ Expenses: [{ Id: "e1", Date: "2026-11-02T00:00:00", Amount: 42.5, Category: "Food", Description: MARKER, Essential: true }],
  Settings: { ProfileName: "SYNTH-FREE", Language: "en" } });
const src = async f => (await readFile(new URL("../../docs/app/js/" + f, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const gatesIn = text => (text.match(/requirePro\(T\("[^"]+"\)\)/g) || []).sort();
const free = () => { assert.equal(core.license.current, null, "no licence is loaded"); assert.equal(core.license.isPro, false, "this is a Free user"); };
beforeEach(async () => { resetStorage(); await core.startStorage(); crypt.forgetFileKeys(); core.license.current = null; });

test("TC-ENT-001 R02 entitlement: the only Pro gate removed is the one on the file password; every other Pro gate of the app is unchanged", async () => {
  const files = execSync("git ls-files docs/app/js", { encoding: "utf8" }).trim().split("\n").filter(f => f.endsWith(".js"));
  const now = [], before = [];
  for (const f of files) {
    now.push(...gatesIn(await src(f.replace("docs/app/js/", ""))).map(g => f + " " + g));
    let old = ""; try { old = execSync(`git show 91e4b5a:${f}`, { encoding: "utf8", maxBuffer: 1e8, stdio: ["ignore", "pipe", "ignore"] }).replace(/\r\n/g, "\n"); } catch { /* new file */ }
    before.push(...gatesIn(old).map(g => f + " " + g));
  }
  const removed = before.filter(g => !now.includes(g)), added = now.filter(g => !before.includes(g));
  assert.deepEqual(removed, ['docs/app/js/dialogs.js requirePro(T("Password for profile files"))'], "exactly one gate removed");
  // MC-RELEASE-01 (FR-10): the calendar export is new and belongs to the calendar, which is Pro already; it is the only gate that was added
  assert.deepEqual(added, ['docs/app/js/calendar-export.js requirePro(T("Calendar"))'], "no new Pro gate on anything that was free");
  // the unrelated Pro features named in the brief keep their gates
  for (const g of ["PIN", "Unlock with fingerprint or face", "More profiles", "Automatic lock", "Menu order", "Export report", "Import bank statement", "Reports", "Optimize my finances"])
    assert.ok(now.some(x => x.endsWith(`requirePro(T("${g}"))`)), g + " stays Pro");
  // the file-password button carries no Pro lock any more; setting, changing, entering and turning off the password check no licence
  const dlg = await src("dialogs.js");
  assert.ok(!/Protect with a password…"\) \+ \(license\.isPro/.test(dlg), "no 🔒 Pro mark on 'Protect with a password…'");
  const handler = dlg.slice(dlg.indexOf(`el.querySelector('[data-action="file-pw"]').onclick`), dlg.indexOf(`el.querySelector('[data-action="bk-on"]')`));
  assert.ok(handler.length > 200 && !/requirePro|isPro|license/.test(handler), "the file-password handlers (set, change, enter, turn off) are licence-free");
  for (const f of ["crypt.js", "backup.js"]) assert.ok(!/requirePro|isPro|license/.test(await src(f)), f + " reads no licence: Free and Pro run the same protection code");
  // askFilePassword (resume after a restart, restore of a protected file) and saveProfileFile are licence-free
  const ask = dlg.slice(dlg.indexOf("export async function askFilePassword()"), dlg.indexOf("App.askFilePassword"));
  assert.ok(ask.length > 100 && !/requirePro|isPro|license/.test(ask));
  assert.ok(!/requirePro/.test(dlg.slice(dlg.indexOf("export async function saveProfileFile()"), dlg.indexOf("/** Ask for a password"))));
});

test("TC-ENT-002 R02 a Free user sets the file password and gets a genuinely protected manual backup and generation (PBKDF2-SHA-256 600 000 + AES-GCM) that restores", async () => {
  free();
  assert.equal(await crypt.setFilePassword(PW), true);
  assert.equal(crypt.fileProtected(), true); assert.equal(crypt.needsFilePassword(), false);
  for (const info of [{ kind: "manual" }, { kind: "generation", gen: "a1b2c3d4e5f60718", created: "2026-12-03T10:00:00.000Z" }]) {
    const text = await crypt.backupFileText(sample(), undefined, info), x = JSON.parse(text);
    assert.equal(x.MoneyCompassBackup.protection, "password", info.kind); assert.equal(x.MoneyCompassBackup.kind, info.kind);
    assert.equal(x.Kdf, "PBKDF2-SHA256"); assert.equal(x.Rounds, 600000); assert.ok(x.Iv && x.Salt && x.Data);
    assert.ok(!text.includes(MARKER) && !text.includes("SYNTH-FREE") && !text.includes("42.5"), "no content in the clear");
    const r = await crypt.readBackupText(text, async () => PW);
    assert.equal(r.format, "v2-password"); assert.equal(r.data.Expenses[0].Description, MARKER);
    let n = 0; assert.deepEqual(await crypt.readBackupText(text, async () => (n++ ? null : "wrong-password-r02")), { cancelled: true }, "a wrong password never opens it");
  }
  // the profile file (Save your profile) is protected the same way
  assert.equal(JSON.parse(await crypt.profileFileText(sample())).Kdf, "PBKDF2-SHA256");
  free();
});

test("TC-ENT-003 R02 Free user, browser restarted: nothing is written until the password is entered (no silent downgrade); then protected again; wrong password refused", async () => {
  free();
  await crypt.setFilePassword(PW); crypt.forgetFileKeys();
  assert.equal(crypt.needsFilePassword(), true);
  assert.equal(await crypt.backupFileText(sample(), undefined, { kind: "generation", gen: "0f1e2d3c4b5a6978", created: "2026-12-03T11:00:00.000Z" }), null, "no unprotected generation");
  assert.equal(await crypt.backupFileText(sample(), undefined, { kind: "manual" }), null, "no unprotected manual backup");
  assert.equal(await crypt.profileFileText(sample()), null, "no unprotected profile file");
  assert.equal(await crypt.unlockFilePassword("wrong-password-r02"), false); assert.equal(crypt.needsFilePassword(), true);
  assert.equal(await crypt.unlockFilePassword(PW), true);
  assert.equal(JSON.parse(await crypt.backupFileText(sample())).MoneyCompassBackup.protection, "password");
});

test("TC-ENT-004 R02 Free user: damaged or unreadable protection metadata fails closed (counted as protected, nothing written unprotected)", async () => {
  free();
  await crypt.setFilePassword(PW); crypt.forgetFileKeys();
  setRaw("mc-fileprot:" + core.State.id, "{damaged");
  assert.equal(crypt.fileProtectionProblem(), "damaged"); assert.equal(crypt.fileProtected(), true);
  assert.equal(await crypt.backupFileText(sample()), null, "a damaged check record never turns into an unprotected backup");
  assert.equal(await crypt.unlockFilePassword(PW), false, "the password cannot be checked against a damaged record");
});

test("TC-ENT-005 R02 Free user: no plaintext password and no usable key in browser storage; a password change protects new files only with the new password", async () => {
  free();
  await crypt.setFilePassword(PW); const a = JSON.parse(await crypt.backupFileText(sample()));
  const values = rawKeys().map(k => String(raw(k)));
  assert.ok(!values.some(v => v.includes(PW)), "no plaintext password stored");
  for (const v of values.flatMap(v => v.match(/[A-Za-z0-9+/]{43}=/g) || [])) {
    const k32 = Buffer.from(v, "base64"); if (k32.length !== 32) continue;
    const k = await crypto.subtle.importKey("raw", k32, "AES-GCM", false, ["decrypt"]);
    await assert.rejects(crypto.subtle.decrypt({ name: "AES-GCM", iv: Buffer.from(a.Iv, "base64") }, k, Buffer.from(a.Data, "base64")), "a stored value opened the backup");
  }
  await crypt.setFilePassword(PW + "-new"); const b = JSON.parse(await crypt.backupFileText(sample()));
  assert.equal(await crypt.decryptFile(b, PW), null); assert.ok(await crypt.decryptFile(b, PW + "-new")); assert.ok(await crypt.decryptFile(a, PW));
});

test("TC-ENT-006 R02 Free user: turning the password off is explicit; new files are then marked NOT ENCRYPTED (never presented as protected)", async () => {
  free();
  await crypt.setFilePassword(PW); assert.equal(crypt.removeFilePassword(), true);
  const x = JSON.parse(await crypt.backupFileText(sample()));
  assert.equal(x.MoneyCompassBackup.protection, "none"); assert.match(x.MoneyCompassBackup.notice, /NOT ENCRYPTED/);
  assert.match(x.MoneyCompassBackup.integrity.note, /not authentication/, "the SHA-256 value is described as accidental-damage detection only");
});
