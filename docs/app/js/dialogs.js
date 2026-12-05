// Pop-up windows: profile & license, Settings, Help, Delete data, Import, Export.
import { resetHints } from "./page-hints.js";
import {
  T, State, save, license, LANGS, lang, currentName, initials, picture, setPicture, profiles, switchTo, createProfile, deleteProfile,
  replaceData, normalise, looksLikeProfile, profileProblem, recoveryCopies, recoveryCopyData, readRecoveryCopy, restoreFromCopy, startEmptyProfile, keepScreenData, resolveConflict, deleteRecoveryCopy, storageReady, summary, reset, MODULES, setModule, moduleOn, Calc, Advisor, ChartData, pln, rate, fmtDate,
  parseDate, categoryLabel, monthName, ONE_TIME, store,
  markFileBase, savingsRateText, convertProfile, plnRate, unreadableFields, isMoneyField, correctAmounts, num } from "./core.js";
import { esc, card, heading, hint, row, field, textInput, numInput, select, check, button, values, popup, confirmBox, alertBox, promptBox, toast, pickFile, download, stamp } from "./ui.js";
import { App, requirePro } from "./app.js";
import { hasPin, lock, pinDialog, bioAvailable, bioOn, enableBio, removeBio } from "./lock.js";
import { fileProtected, setFilePassword, passwordBeingSet, removeFilePassword, profileFileText, backupFileText, readBackupText, unlockFilePassword, needsFilePassword, fileProtectionProblem, legacyKeyStored } from "./crypt.js";
import { Rates } from "./rates.js";
import { autoSupported, folderSupported, backupInfo, backupLine, chooseBackup, chooseBackupFile, chooseBackupFolder, setKeep, KEEP_MIN, KEEP_MAX, stopBackup, forgetBackup, drawBackupBar } from "./backup.js";
import { openBankImport } from "./pages-pro.js";
import { ico } from "./nw.js";
import { MODES, MODE_INFO, uiMode } from "./ux/modes.js";
import { switchMode, openModePicker } from "./ux/picker.js";
import { settingsCategories, profileLinks } from "./ux/settings.js";
/** MC-UX-01 (§41): the automatic backup in words – "Enabled" only when it really runs; paused and failed are named as such. */
const bkWord = () => ({ on: "Enabled", paused: "Paused", error: "Failed" })[backupInfo().status] || "Off";

const D = () => State.data;
const COLORS_AVATAR = ["#0F766E", "#1D4ED8", "#C2410C", "#7E22CE", "#BE123C", "#0E7490", "#4338CA", "#15803D"];
export const avatarColor = name => COLORS_AVATAR[[...name].reduce((s, c) => s + c.charCodeAt(0), 0) % COLORS_AVATAR.length];
export function avatar(size = 36) {
  const pic = picture(), name = currentName();
  return pic ? `<img class="avatar" src="${pic}" alt="" style="width:${size}px;height:${size}px">`
    : `<span class="avatar" style="width:${size}px;height:${size}px;background:linear-gradient(135deg,#34D399,#0F8F66);color:#06231A;font-weight:700;font-size:${size * 0.4}px">${esc(initials(name))}</span>`;
}

// ================================================================= Profile (name, picture, license, profiles)

export function openProfile() {
  const p = popup("", { width: 1000, cls: "profile-panel nw-win nw-prof" });
  const draw = () => {
    const l = license.current, pro = license.isPro;
    const list = profiles(), bk = backupInfo(), bkOn = bk.status === "on";
    const ok = `<span class="nw-ok">✓</span>`;
    const tile = (i, a, b) => `<div class="nw-tile">${ico(i, "big")}<small>${esc(a)}</small><b>${esc(b)}</b></div>`;
    const bio = bioAvailable();
    p.el.innerHTML = `<div class="nw-hd"><span class="nw-hi">${ico("shield")}</span><h2>${esc(T("Profile & Security"))}</h2><button class="nw-x" data-close aria-label="Close">✕</button></div>
      <div class="nw-ph"><div class="nw-av">${avatar(96)}</div><div class="nw-pn"><h2>${esc(currentName())}</h2>${l?.email ? `<div class="hint">${esc(l.email)}</div>` : ""}
        ${pro ? `<div class="nw-ver">${ok} ${esc(T("Pro licence active"))}</div>` : ""}
        <div class="nw-pa"><a href="#" class="nw-pill" data-a="pic">${ico("cam")}${esc(T("Change picture"))}</a><a href="#" class="nw-pill" data-a="rename">${ico("pen")}${esc(T("Change name"))}</a>${picture() ? `<a href="#" class="nw-pill" data-a="nopic">${esc(T("Remove picture"))}</a>` : ""}</div></div>
        <div class="nw-tiles">${tile(pro ? "gem" : "user", T("Plan"), pro ? "MoneyCompass Pro" : T("Free version"))}${tile("shield", T("Security"), hasPin() ? T("Protected") : T("No PIN"))}${tile("user", T("Profiles"), T("{0} Active", list.length))}${tile("cloud", T("Backup"), T(bkWord()))}</div></div>
      <div class="nw-g2 p">
        <div class="nw-card"><div class="nw-ch">${ico("crown", "gold")}<h3>MoneyCompass ${pro ? "Pro" : ""}</h3></div>
          ${pro ? `<div class="nw-pro">${ico("gem", "gem")}<div><p><span>${esc(T("Status"))}</span><em class="nw-tag">${esc(T("Active"))}</em></p><p><span>${esc(T("Licensed to"))}</span><b>${esc(l?.name || currentName())}</b></p><p>${ok} ${esc(T("Thank you! All features are unlocked."))}</p></div></div>
            <p class="hint">${esc(license.status)}</p>${button(esc(T("Remove license from this browser")), "remove-license", "nw-wide second small")}`
          : `${l ? `<p class="bad">${esc(license.status)}</p>` : ""}${hint(T("Pro unlocks: Optimize my finances with current rates, Compare offers, Import bank statement, own categories with icons, the Modules and unlimited exports (the free version has {0}).", 0))}
            ${field(T("License key"), `<textarea name="key" rows="2" placeholder="MC1-…" data-nofocus></textarea>`)}${button(ico("crown") + esc(T("Activate")), "activate", "nw-wide main")}`}</div>
        <div class="nw-card"><div class="nw-ch">${ico("shield", "cy")}<h3>${esc(T("Security Center"))}</h3></div>
          <p class="nw-sr">${ico("lock")}<span>${esc(T("PIN"))}</span>${hasPin() ? ok : ""}<em>${esc(hasPin() ? T("Enabled") : T("Off"))}</em></p>
          ${bio ? `<p class="nw-sr">${ico("finger")}<span>${esc(T("Fingerprint or face"))}</span><label class="nw-sw"><input type="checkbox" data-bio${bioOn() ? " checked" : ""}><i></i></label></p>` : ""}
          <p class="nw-sr">${ico("shield")}<span>${esc(T("Screen lock"))}</span>${hasPin() ? ok : ""}<em>${esc(hasPin() ? T("PIN set") : T("No PIN"))}</em></p>
          ${button(ico("shield") + esc(hasPin() ? T("Change or remove PIN…") : T("Set a PIN…") + (pro ? "" : " 🔒")), "pin", "nw-wide main")}</div>
      </div>
      <div class="nw-g3 q">
        <div class="nw-card"><div class="nw-ch">${ico("user")}<h3>${esc(T("Profiles"))}</h3></div>
          <div class="nw-pl">${list.map(x => `<div class="nw-pr${x.current ? " current" : ""}" data-switch="${x.id}"><span class="nw-mini">${esc(initials(x.name))}</span><div><b>${esc(x.name)}</b><small>${x.current ? esc(T("in use")) : ""}</small></div>${x.current ? `<span class="nw-tag">${esc(T("Active Profile"))}</span>` : `<button class="icon-btn danger" data-del-profile="${x.id}">🗑</button>`}</div>`).join("")}</div>
          <div class="nw-bt">${button(ico("plus") + esc(T("New profile")), "new-profile", "nw-sm")}${button(ico("save") + esc(T("Save profile")), "save-file", "nw-sm")}${fileProtected() ? "" : button(ico("lock") + esc(T("Protect backups with a password")), "protect-backups", "nw-sm")}${button(ico("folder") + esc(T("Load a profile…")), "load-file", "nw-sm")}${State.copyCount || State.recovery ? button(ico("shield") + esc(T("Recovery copies")), "recovery", "nw-sm") : ""}</div></div>
        <div class="nw-card"><div class="nw-ch">${ico("cloud", "cy")}<h3>${esc(T("Automatic Backup"))}</h3></div>
          <p class="hint">${esc(backupLine())}</p>
          <p class="nw-sr s">${ico("check")}<span>${esc(T("Automatic Backup"))}</span><em>${esc(T(bkWord()))}</em></p>
          ${bk.file ? `<p class="nw-sr s">${ico("doc")}<span>${esc(T("Backup File"))}</span><em class="f">${esc(bk.file)}</em></p>` : ""}
          <div class="nw-bt">${button(ico("gear") + esc(T("Settings")), "to-settings", "nw-sm")}</div></div>
        <div class="nw-card"><div class="nw-ch">${ico("bars", "cy")}<h3>${esc(T("Activity & Privacy"))}</h3></div>
          <ul class="nw-ul s">${[[fileProtected(), fileProtected() ? "Profile files and backups are encrypted with your file password" : "Profile files and backups are not password-protected"],
            [false, "Data in this browser is not encrypted; a PIN only locks the screen"], [hasPin(), hasPin() ? "Screen lock (PIN) enabled" : "No screen lock"],
            [bkOn, bkOn ? "Automatic backups enabled" : bk.status === "paused" ? "Automatic backup is paused" : bk.status === "error" ? "The last automatic backup failed" : "Automatic backup is off"], [true, "No personal data shared"]].map(([good, x]) => `<li>${good ? ok : `<span class="nw-ok">–</span>`}<span>${esc(T(x))}</span></li>`).join("")}</ul></div>
      </div>
      <div class="nw-foot">${ico("shield", "big")}<div><b>${esc(T("Account Health"))}</b><small>${esc(T("Your MoneyCompass data stays only on this device."))}</small></div>
        <div class="nw-fs"><small>${esc(T("Security"))}</small><b>${esc(hasPin() ? T("Protected") : T("No PIN"))}</b></div><div class="nw-fs"><small>${esc(T("Backup"))}</small><b>${esc(T(bkWord()))}</b></div>
        <button class="btn main" data-close>${esc(T("Close"))}</button></div>`;
    bind();
    profileLinks(p.el, openOptions, () => p.close());   // MC-UX-01: new modes only
  };
  const bind = () => {
    const on = (sel, fn) => { const x = p.el.querySelector(sel); if (x) x.onclick = ev => { ev.preventDefault(); fn(); }; };
    on('[data-a="rename"]', async () => {
      const n = await promptBox(T("Change name"), T("Name"), currentName());
      if (n && n.trim()) { D().Settings.ProfileName = n.trim(); save(); draw(); App.rebuild(); }
    });
    on('[data-a="pic"]', async () => {
      const f = await pickFile("image/*"); if (!f) return;
      const url = await shrinkPicture(f);
      if (url) { setPicture(url); draw(); App.rebuild(); }
    });
    on('[data-a="nopic"]', () => { setPicture(null); draw(); App.rebuild(); });
    on('[data-action="pin"]', async () => { if (!hasPin() && !(await requirePro(T("PIN")))) return; pinDialog(draw); });
    const bx = p.el.querySelector("[data-bio]");
    if (bx) bx.onchange = async () => {
      if (!bx.checked) { removeBio(); toast(T("Fingerprint or face unlock turned off."), "good"); return; }
      if (!(await requirePro(T("Unlock with fingerprint or face")))) { bx.checked = false; return; }
      bx.disabled = true;
      const ok = await enableBio(); bx.disabled = false;
      if (ok) toast(T("Fingerprint or face unlock is on for this device."), "good");
      else { bx.checked = false; toast(T("Fingerprint or face could not be set up on this device."), "bad"); }
    };
    on('[data-action="activate"]', async () => {
      const err = await license.activate(p.el.querySelector("textarea").value);
      if (err) { toast(err, "bad"); return; }
      await alertBox(T("MoneyCompass Pro"), T("Thank you! MoneyCompass Pro is now unlocked.\n{0}", license.status));
      draw(); App.rebuild();
    });
    on('[data-action="remove-license"]', async () => {
      if (await confirmBox(T("Remove license?"), T("MoneyCompass goes back to the free version. Keep your key, so you can enter it again later."), T("Remove"), T("Cancel"), true)) {
        license.remove(); draw(); App.rebuild();
      }
    });
    p.el.querySelectorAll("[data-switch]").forEach(x => x.onclick = async ev => {
      if (ev.target.closest("[data-del-profile]") || x.classList.contains("current")) return;
      let r = await switchTo(x.dataset.switch);
      if (!r.ok && r.error === "unsaved") {                       // never switch silently over changes that could not be saved (MC-DATA-01)
        if (!(await confirmBox(T("Leave unsaved changes?"), T("Your latest changes to this profile could not be saved. If you switch now, they are kept as a recovery copy (Profile & Security → Recovery copies) instead of in the profile."), T("Switch anyway"), T("Stay here"), true))) return;
        r = await switchTo(x.dataset.switch, { discard: true });
      }
      if (!r.ok) { toast(T("The profile was not changed. Nothing was lost."), "bad"); return; }
      p.close(); App.rebuild();
      if (hasPin()) lock();
    });
    p.el.querySelectorAll("[data-del-profile]").forEach(b => b.onclick = async () => {
      const x = profiles().find(y => y.id === b.dataset.delProfile);
      if (await confirmBox(T("Delete profile?"), T("All entries of \"{0}\" are deleted from this browser.", x.name), T("Delete"), T("Cancel"), true)) { if (!(await deleteProfile(x.id))) { toast(T("The profile could not be deleted. Nothing was changed."), "bad"); return; } forgetBackup(x.id); App.rebuild(); draw(); }
    });
    on('[data-action="new-profile"]', async () => {
      if (!license.isPro && profiles().length >= 1) { await requirePro(T("More profiles")); return; }
      const n = await promptBox(T("New profile"), T("Name"), "");
      if (!n || !n.trim()) return;
      if (!(await createProfile(n.trim()))) { toast(T("The new profile could not be stored by the browser, so nothing was changed."), "bad"); return; }
      p.close(); App.rebuild();
    });
    on('[data-action="to-settings"]', () => { p.close(); openOptions(); });
    on('[data-action="save-file"]', saveProfileFile);
    if (p.el.querySelector('[data-action="protect-backups"]')) on('[data-action="protect-backups"]', async () => { if (await protectFiles()) draw(); });
    on('[data-action="load-file"]', async () => { if (await loadProfileFile()) p.close(); });
    on('[data-action="recovery"]', () => { p.close(); openRecovery(); });
  };
  draw();
}
function shrinkPicture(file) {
  return new Promise(resolve => {
    const img = new Image();
    img.onload = () => {
      const s = 160, c = document.createElement("canvas"); c.width = c.height = s;
      const k = Math.max(s / img.width, s / img.height), w = img.width * k, h = img.height * k;
      c.getContext("2d").drawImage(img, (s - w) / 2, (s - h) / 2, w, h);
      resolve(c.toDataURL("image/jpeg", 0.85)); URL.revokeObjectURL(img.src);
    };
    img.onerror = () => resolve(null);
    img.src = URL.createObjectURL(file);
  });
}

/** MC-RELEASE-01 (FR-14): set the file password, from Settings, the profile window, the backup question or the backup bar. True when the files are protected. */
export async function protectFiles() {
  if (fileProtected()) return true;
  // MC-TECH-01 Rev2 (R02, owner decision): password protection of profile files and backups is essential data protection, free for everyone
  const pw = await passwordBox(T("Password for profile files"), T("At least 8 characters. Every profile file you save from now on is encrypted with it.") + " " + T("The password is never saved and can't be recovered."), true);
  if (!pw) return false;
  if (!(await setFilePassword(pw))) { toast(T("The browser could not store the password, so your profile files are NOT protected. Free some space and try again."), "bad"); return false; }
  toast("🔒 " + T("Profile files are now protected."), "good");
  if (legacyKeyStored()) toast("⚠️ " + T("An older MoneyCompass key for your protected files could not be removed from this browser. Anyone who can use this browser profile could still open files protected with it. Try again later; clearing this site's data removes it too (save your profile to a file first)."), "bad");
  return true;
}
/** Before the first backup without a password: the choice, once per profile. True = go on (protected or not), false = cancelled.
 *  A password that was set or removed on purpose in Settings is not asked about again. Only the answer "without" is remembered, never a password. */
export async function backupChoice() {
  if ((await passwordBeingSet()) === false) return false;   // a password entered a moment ago counts for this file; when it could not be stored, nothing is written unprotected instead
  const s = D().Settings;
  if (fileProtected() || s.PlainBackupChosen || D().Settings.IsDemo) return true;
  const answer = await new Promise(resolve => {
    const p = popup(`<div class="box-head"><span class="box-icon">🔒</span><h2>${esc(T("Protect your backup with a password?"))}</h2></div>
      <p class="popup-text">${esc(T("A backup holds your whole profile: income, expenses, savings and loans."))}</p>
      <ul class="bk-choice"><li><b>${esc(T("With a password"))}</b>: ${esc(T("the file is encrypted. If you forget the password, nobody can open it, not even you."))}</li>
        <li><b>${esc(T("Without a password"))}</b>: ${esc(T("anyone who can open the file can read your data, for example on a shared computer, a USB stick or in a cloud folder."))}</li></ul>
      <p class="hint">${esc(T("You can change this at any time in Settings → Backup & Restore."))}</p>
      <div class="box-buttons"><button type="button" class="btn main" data-bkc="protect">🔒 ${esc(T("Protect backups with a password"))}</button><button type="button" class="btn second" data-bkc="plain">${esc(T("Continue without a password"))}</button><button type="button" class="btn second" data-close>${esc(T("Cancel"))}</button></div>`,
      { width: 520, cls: "box bkc-box", onClose: resolve });
    p.el.querySelectorAll("[data-bkc]").forEach(b => b.onclick = () => p.close(b.dataset.bkc));
  });
  if (answer === "protect") return protectFiles();
  if (answer !== "plain") return false;
  s.PlainBackupChosen = true; save(); return true;
}
export async function saveProfileFile() {
  // Saving a profile file is essential data protection and is free for everyone; so is the file password (MC-TECH-01 Rev2, owner decision R02)
  if (State.recovery || !storageReady()) { await alertBox(T("Profile not saved"), T("The data of this profile could not be read, so there is nothing reliable to save. Use \"Recover…\" to restore your data first.")); return false; }
  if (!(await backupChoice())) return false;   // FR-14: nothing is written and nothing is marked as saved when the question is cancelled
  const locked = fileProtected();
  if (locked && needsFilePassword() && !(await askFilePassword())) return false;   // asked BEFORE anything is marked as saved (cancelled: nothing is written, nothing recorded)
  const now = new Date(); D().Settings.LastProfileSaved = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 19);  // local time
  save();
  // MC-TECH-01 (DATA-003): encrypted with the file password when one is set; otherwise an ordinary readable file that is marked "not encrypted"
  // (there is no built-in key any more: it was public, so it only looked like protection).
  const text = await protectedText(D(), "manual"); if (text === null) return false;     // protected, and the password was not entered: nothing is written unprotected instead
  download(`MoneyCompass-profile-${stamp()}${locked ? "-protected" : ""}.mcbak`, text, "application/octet-stream");
  markFileBase(); drawBackupBar(saveProfileFile);
  toast(locked ? "🔒 " + T("Profile saved, protected with your password") : T("Profile saved. The file is not password-protected: anyone who can open it can read your data."));
  return true;
}
/** Enter the file password for this session (MC-DATA-01, DATA-008: it is never stored). True when it is right. */
export async function askFilePassword() {
  if (fileProtectionProblem()) { toast("🔒 " + T("The password check stored in this browser for this profile cannot be read, so protected files and the automatic backup are paused: nothing is written without your password protection. Set the file password again (Change password…) to continue."), "bad"); return false; }   // no password can be checked against unreadable metadata
  for (let retry = false; ; retry = true) {
    if (retry) toast(T("Wrong password – try again."), "bad");
    const pw = await passwordBox(T("Password for profile files"), T("Your profile files and backups are protected. Enter the file password: MoneyCompass keeps it only until you close it, never in the browser's storage."));
    if (pw === null || pw === undefined) return false;
    if (await unlockFilePassword(pw)) { if (legacyKeyStored()) toast("⚠️ " + T("An older MoneyCompass key for your protected files could not be removed from this browser. Anyone who can use this browser profile could still open files protected with it. Try again later; clearing this site's data removes it too (save your profile to a file first)."), "bad"); return true; }
  }
}
App.askFilePassword = askFilePassword; App.protectFiles = protectFiles; App.backupChoice = backupChoice;
/** The backup text of data; asks for the file password first when this session does not have it yet. null when cancelled. */
async function protectedText(data, kind = "single") {
  let text = await backupFileText(data, undefined, { kind });
  if (text === null && await askFilePassword()) text = await backupFileText(data, undefined, { kind });
  return text;
}
/** Ask for a password in a box with hidden letters: the text, or null when cancelled. */
function passwordBox(title, text, twice = false) {
  return new Promise(resolve => {
    let result = null;
    const p = popup(`<div class="box-head"><span class="box-icon">🔒</span><h2>${esc(title)}</h2></div><p class="hint">${esc(text)}</p>
      <form class="pin-form"><label class="field"><span>${esc(T("Password"))}</span><input type="password" name="pw" autocomplete="new-password"></label>
      ${twice ? `<label class="field"><span>${esc(T("Repeat the password"))}</span><input type="password" name="pw2" autocomplete="new-password"></label>` : ""}<button type="submit" hidden></button></form>
      <div class="box-buttons"><button class="btn main" data-ok>${esc(T("OK"))}</button><button class="btn second" data-close>${esc(T("Cancel"))}</button></div>`,
      { width: 440, cls: "box", onClose: () => resolve(result) });
    const f = p.el.querySelector("form"), ok = () => {
      const a = f.elements.pw.value;
      if (twice) {
        if (a.length < 8) { toast(T("Use at least 8 characters."), "bad"); return; }
        if (a !== f.elements.pw2.value) { toast(T("The two passwords are not the same."), "bad"); return; }
      } else if (!a) return;
      result = a; p.close();
    };
    f.onsubmit = e => { e.preventDefault(); ok(); };
    p.el.querySelector("[data-ok]").onclick = ok;
    setTimeout(() => f.elements.pw.focus(), 50);
  });
}
/** Read the text of a profile or backup file: { data } for a profile, { error } with a message for the user, or null when the user cancelled the password. */
export async function openProfileText(text) {
  const r = await readBackupText(text, async retry => {
    if (retry) toast(T("Wrong password – the file could not be opened."), "bad");
    return passwordBox(T("Protected profile file"), T("This profile file is protected. Enter its password to open it."));
  });
  if (r.cancelled) return null;
  if (r.data) return { data: r.data };
  return { error: { "not-a-profile": T("This file is not a MoneyCompass profile."), unsupported: T("This file was made by a different version of MoneyCompass and cannot be opened here."),
    damaged: T("This backup file is damaged and could not be read.") }[r.error] || T("This profile file is damaged: some of its entries are not stored in the expected form, so it was not loaded. Your current data was not changed.") };
}
const restoreError = e => ({
  invalid: T("This profile file is damaged: some of its entries are not stored in the expected form, so it was not loaded. Your current data was not changed."),
  "unreadable-copy": T("This recovery copy is not a complete MoneyCompass profile, so it was not restored. Nothing was changed."),
  "target-changed": T("The stored data of this profile changed while you were deciding (another window or a program changed it), so nothing was replaced. The recovery window shows what is stored now; look at it and decide again."),
  "rollback-failed": T("The new data could not be stored correctly and the previous data could not be put back with certainty. A safety copy of the previous data was kept (Recovery copies). Saving is paused: save the copy to a file before you close this window."),
  "recovery-copy": T("MoneyCompass could not keep a safety copy of your current data (the browser storage may be full), so nothing was changed. Save your profile to a file first or free some space, then try again."),
  storage: T("The browser did not let MoneyCompass read its stored data, so nothing was changed."),
  unsaved: T("Your latest changes could not be saved, so nothing was replaced. Try again, or save your profile to a file first."),
  verify: T("The restored data could not be read back correctly. Saving is paused; a safety copy of the previous data was kept (Recovery copies)."),
}[e] || T("The browser could not store the restored data. Nothing was changed: your previous data is still there."));
/** What to do with a valid profile file: "replace" (this profile), "new" (a new profile) or null (cancel). */
function restoreChoice(n) {
  return new Promise(resolve => {
    let result = null;
    const into = State.recovery ? T("Restore into this profile") : T("Replace this profile");
    const note = State.recovery ? T("The unreadable data stays in this browser as a recovery copy.") : T("Before anything is replaced, MoneyCompass keeps a safety copy of your current data (Profile & Security → Recovery copies).");
    const p = popup(`<div class="box-head"><span class="box-icon">?</span><h2>${esc(T("Load this profile?"))}</h2></div>
      <p class="popup-text">${esc(T("It contains: {0}.", summary(n))).replace(/\n/g, "<br>")}<br><br>${esc(note)}</p>
      <div class="box-buttons"><button class="btn main" data-r="replace">${esc(into)}</button><button class="btn second" data-r="new">${esc(T("Add as a new profile"))}</button><button class="btn second" data-r="">${esc(T("Cancel"))}</button></div>`,
      { width: 480, cls: "box", onClose: () => resolve(result) });
    p.el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => { result = b.dataset.r || null; p.close(); });
  });
}
export async function loadProfileFile() {
  const f = await pickFile(".json,.mcbak,application/json");
  if (!f) return false;
  const read = await openProfileText(await f.text());
  if (!read) return false;
  if (read.error) { await alertBox(T("Profile not loaded"), read.error); return false; }
  const n = normalise(read.data);
  const choice = await restoreChoice(n);
  if (!choice) return false;
  if (choice === "new") {
    if (!license.isPro && profiles().length >= 1) { await requirePro(T("More profiles")); return false; }
    const name = (n.Settings.ProfileName || T("Restored profile")).trim();
    if (!(await createProfile(name, n))) { await alertBox(T("Profile not loaded"), T("The new profile could not be stored by the browser, so nothing was changed.")); return false; }
    markFileBase(); App.rebuild(); toast(T("The profile was added as a new profile."), "good"); return true;
  }
  const r = await replaceData(n);
  if (!r.ok) { await alertBox(T("Profile not loaded"), restoreError(r.error)); return false; }
  markFileBase(); App.rebuild(); toast(T("Profile restored. A safety copy of the previous data was kept."), "good"); return true;
}

// ================================================================= Recovery (an unreadable profile, and copies kept before data was replaced)

const COPY_KIND = { unreadable: "Unreadable data", replaced: "Replaced by a restore", deleted: "Deleted profile", damaged: "Damaged profile list", "damaged-index": "Damaged profile list",
  conflict: "Your version from a save conflict", "conflict-replaced": "The other window's version (replaced)", unsaved: "Unsaved changes you left", "legacy-changed": "Changed by an older MoneyCompass" };
let recoveryBox = null;
export function openRecovery() {
  if (recoveryBox && !recoveryBox.closed) return recoveryBox;   // one window is enough, however many times the problem is detected
  const copies = () => recoveryCopies();
  const copyRow = c => `<div class="rc-row"><span><b>${esc(T(COPY_KIND[c.kind] || c.kind))}</b>${c.status === "unresolved" ? " · " + esc(T("needs your decision")) : ""} · ${esc(new Date(c.at).toLocaleString())} · ${Math.max(1, Math.round(c.size / 1024))} KB${c.id === State.id ? "" : " · " + esc(c.name || c.id.slice(0, 8))}</span>
    <span>${c.id === State.id && c.valid ? `<button class="btn second small" data-restore="${esc(c.key)}">${esc(T("Restore"))}</button>` : ""}<button class="btn second small" data-save="${esc(c.key)}">${esc(T("Save to file"))}</button><button class="btn second small" data-forget="${esc(c.key)}">${esc(T("Delete"))}</button></span></div>`;
  const p = recoveryBox = popup("", { width: 640, cls: "box" });
  const draw = async () => {
    const r = State.recovery, list = await copies(), screenHasData = ["Incomes", "Expenses", "Holdings", "Loans", "Goals", "Offers", "Received"].some(k => State.data[k]?.length);
    const text = !r ? T("This profile can be read normally. Recovery copies kept in this browser are listed below.")
      : r.kind === "storage" ? T("The browser did not let MoneyCompass read its stored data. Nothing was changed, and saving is paused so that nothing is overwritten. Reload the page; if this continues, restart the browser.")
      : r.kind === "changed" ? T("The stored data of this profile was changed outside this window and can no longer be read. Nothing was overwritten, and saving is paused. What you see on the screen has not been lost: you can keep it.")
      : r.kind === "stale" ? T("This profile has stored data that this window did not load (it could not be read when the window opened, or another window changed it). Nothing was overwritten, and saving is paused. Reload the page to continue with the stored data.")
      : T("The saved data of this profile could not be read. Nothing was changed or overwritten, and saving is paused for this profile. Your original data is still in this browser.");
    p.el.innerHTML = `<div class="box-head"><span class="box-icon ${r ? "danger" : ""}">${r ? "!" : "i"}</span><h2>${esc(r ? T("Recover your data") : T("Recovery copies"))}</h2></div>
      <p class="popup-text">${esc(text)}</p>
      <div class="box-buttons rc-btns">
        ${r && r.kind !== "storage" ? `<button class="btn main" data-rc="file">${esc(T("Restore from a backup file…"))}</button>` : ""}
        ${r && (r.kind === "changed" || (r.kind === "stale" && screenHasData)) ? `<button class="btn ${r.kind === "changed" ? "main" : "second"}" data-rc="screen">${esc(T("Keep what is on the screen"))}</button>` : ""}
        ${r && r.raw !== null && r.kind !== "stale" ? `<button class="btn second" data-rc="raw">${esc(T("Save the unreadable data to a file"))}</button>` : ""}
        ${r && r.kind !== "storage" && r.kind !== "changed" && r.kind !== "stale" ? `<button class="btn second" data-rc="empty">${esc(T("Start with an empty profile…"))}</button>` : ""}
        ${r && (r.kind === "storage" || r.kind === "stale") ? `<button class="btn main" data-rc="reload">${esc(T("Reload the page"))}</button>` : ""}</div>
      ${list.length ? `<h3 class="rc-h">${esc(T("Recovery copies"))}</h3><div class="rc-list">${list.map(copyRow).join("")}</div>` : ""}
      <div class="box-buttons"><button class="btn second" data-close>${esc(T("Close"))}</button></div>`;
    const on = (sel, fn) => p.el.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
    const done = async r2 => { if (!r2.ok) { await alertBox(T("Profile not restored"), restoreError(r2.error)); draw(); return; } markFileBase(); App.rebuild(); p.close(); toast(T("Your data was restored. The previous data was kept as a recovery copy."), "good"); };
    on('[data-rc="file"]', async () => { if (await loadProfileFile()) p.close(); });
    on('[data-rc="screen"]', async () => { await done(await keepScreenData()); });
    on('[data-rc="raw"]', () => download(`MoneyCompass-unreadable-data-${stamp()}.txt`, State.recovery.raw, "text/plain"));
    on('[data-rc="reload"]', () => location.reload());
    on('[data-rc="empty"]', async () => {
      if (!(await confirmBox(T("Start with an empty profile?"), T("The unreadable data stays in this browser as a recovery copy, so it is not lost. From now on MoneyCompass saves the new, empty profile."), T("Start empty"), T("Cancel"), true))) return;
      await done(await startEmptyProfile());
    });
    on("[data-restore]", async b => { if (await confirmBox(T("Restore this copy?"), T("Your current data is kept as a recovery copy first."), T("Restore"), T("Cancel"))) await done(await restoreFromCopy(b.dataset.restore)); });
    on("[data-save]", async b => download(`MoneyCompass-recovery-copy-${stamp()}.txt`, (await readRecoveryCopy(b.dataset.save)) || "", "text/plain"));
    on("[data-forget]", async b => { if (await confirmBox(T("Delete this recovery copy?"), T("The copy is removed from this browser permanently. Save it to a file first if you might need it."), T("Delete"), T("Cancel"), true)) { await deleteRecoveryCopy(b.dataset.forget); draw(); } });
  };
  draw(); return p;
}
App.openRecovery = openRecovery;

// ================================================================= Save conflict (another window saved the same profile: MC-DATA-01, DATA-006)
let conflictBox = null;
export function openConflict() {
  const c = State.conflict; if (!c) return null;
  if (conflictBox && !conflictBox.closed) return conflictBox;
  const what = c.deleted ? T("Another window deleted this profile while you were changing it here.")
    : T("Another window saved this profile while it was being changed here. The two versions are never combined automatically, because one change can alter the meaning of another (for example a currency conversion).");
  const p = conflictBox = popup(`<div class="box-head"><span class="box-icon danger">!</span><h2>${esc(T("Two versions of this profile"))}</h2></div>
    <p class="popup-text">${esc(what)} ${esc(c.rid ? T("Nothing was overwritten. Your version is kept as a recovery copy until you decide.") : T("Nothing was overwritten. Your version could not be kept as a recovery copy yet: save it to a file before you decide."))}</p>
    <div class="box-buttons rc-btns"><button class="btn main" data-cf="theirs">${esc(c.deleted ? T("Accept the deletion") : T("Use the stored version"))}</button><button class="btn second" data-cf="mine">${esc(c.deleted ? T("Keep this profile") : T("Keep my version"))}</button><button class="btn second" data-cf="file">${esc(T("Save my version to a file"))}</button></div>
    <p class="hint">${esc(T("Whichever you choose, the other version stays in Profile & Security → Recovery copies."))}</p>`, { width: 560, cls: "box" });
  const on = (sel, fn) => p.el.querySelectorAll(sel).forEach(b => b.onclick = () => fn(b));
  on('[data-cf="theirs"]', async () => { if (await resolveConflict("theirs")) { p.close(); App.rebuild(); toast(T("This window now shows the stored version. Your version is in Recovery copies."), "good"); } });
  on('[data-cf="mine"]', async () => { if (await resolveConflict("mine")) { p.close(); App.rebuild(); toast(T("Your version was saved. The other version is in Recovery copies."), "good"); } else toast(T("The stored version changed again. Look at it once more before you decide."), "bad"); });
  on('[data-cf="file"]', async () => { const t = await protectedText(D(), "manual"); if (t !== null) download(`MoneyCompass-my-version-${stamp()}.mcbak`, t, "application/octet-stream"); });
  return p;
}
App.openConflict = openConflict;

// ================================================================= Amounts that could not be read (MC-TECH-01 Rev2, L-12)
/** One row per stored amount that is not a number, with its original value. The user types the right amount (0 allowed); fields left empty stay
 *  unknown. The correction counts only once it is saved: until then nothing changes and the original value stays stored. */
export function openAmountFix() {
  const list = unreadableFields(D()).filter(f => isMoneyField(f.field));
  if (!list.length) { toast(T("All stored amounts of this profile can be read."), "good"); return; }
  const data = D();
  const what = f => { const e = f.entry, name = f.where === "Settings" ? "" : String(e.Description || e.Name || e.Bank || e.Category || ""); return [T(f.where), name, e.Date && f.where !== "Settings" ? fmtDate(e.Date) : ""].filter(Boolean).join(" · "); };
  const shown = v => { const t = typeof v === "string" ? v : JSON.stringify(v) ?? String(v); return t.length > 40 ? t.slice(0, 39) + "…" : t; };
  const p = popup(`<div class="box-head"><span class="box-icon danger">!</span><h2>${esc(T("Correct amounts that could not be read"))}</h2></div>
    <p class="popup-text">${esc(T("These stored values are not numbers. Until they are corrected, totals that depend on them are shown as “–”. Type the right amount (0 if it really is zero); a field left empty stays as it is. The original values are kept until the correction is saved."))}</p>
    <form class="amfix">${list.map((f, i) => field(`${what(f)} – ${T(f.field)} (${T("stored: {0}", shown(f.original))})`, numInput("fix" + i, "", ""))).join("")}</form>
    <div class="box-buttons"><button class="btn main" data-fx="save">${esc(T("Save corrections"))}</button><button class="btn second" data-fx="cancel">${esc(T("Cancel"))}</button></div>`, { width: 640, cls: "box" });
  p.el.querySelector('[data-fx="cancel"]').onclick = () => p.close();
  p.el.querySelector('[data-fx="save"]').onclick = async () => {
    if (D() !== data) { p.close(); toast(T("The profile changed in the meantime. Open the correction again."), "bad"); return; }
    const changes = list.map((f, i) => ({ entry: f.entry, field: f.field, value: num(p.el.querySelector(`[name="fix${i}"]`).value) })).filter(c => c.value !== null);
    if (!changes.length) { toast(T("Type at least one amount."), "bad"); return; }
    if (await correctAmounts(changes)) { p.close(); toast(T("Saved. {0} amount(s) corrected.", changes.length), "good"); App.refresh(); }
    else toast(T("The correction could not be saved, so nothing was changed: the original values are still stored. Try again."), "bad");
  };
}

// ================================================================= Settings

export function openOptions(cat) {
  const s = D().Settings;
  const bkOn = backupInfo().status === "on", bkW = T(bkWord()), tl = (i, a, b, c = "") => `<div class="nw-card nw-st">${ico(i, "big")}<span><small>${esc(a)}</small><b>${esc(b)}</b></span></div>`;
  const pinOn = hasPin(), bioNow = bioOn(), lockMin = +s.AutoLockMinutes || 0, ok = `<span class="nw-ok">${ico("check")}</span>`, warnI = `<span class="nw-wn">!</span>`;
  const lastBk = backupInfo().at ? fmtDate(backupInfo().at) + " " + String(backupInfo().at).slice(11, 16) : "–";
  const secOk = pinOn, modsOn = MODULES.filter(m => s.Modules.includes(m.code)).length;
  const hd = (i, t, tip = "") => `<div class="st-h">${ico(i)}<h3>${esc(t)}</h3></div>`;
  const rowI = (i, label, val, good = true) => `<div class="st-row">${ico(i)}<span class="st-l">${esc(label)}</span><span class="st-v ${good ? "good" : ""}">${good ? ok : ""}${esc(val)}</span></div>`;
  const modI = { loans: "bank", budget: "pie", calendar: "cal", taxes: "coins" };
  const tabs = App.tabList();
  const p = popup(`<div class="nw-hd"><span class="nw-hi">${ico("gear")}</span><h2>${esc(T("Settings & Preferences"))}</h2><button class="nw-x" data-close aria-label="Close">✕</button></div>
    <div class="nw-g4 nw-sum">${tl("globe", T("Language"), (LANGS.find(x => x[0] === lang()) || [0, lang()])[1])}${tl("coins", T("Currency"), s.Currency || "PLN")}${tl("shield", T("Security"), pinOn ? T("Protected") : T("No PIN"))}${tl("cloud", T("Backup"), bkW)}</div>
    <div class="nw-g2 st-g">
      <div class="nw-card st-c">${hd("globe", T("Language"))}${select("language", LANGS, lang())}<p class="hint">${esc(T("Your data stays the same; only the texts change."))}</p></div>
      <div class="nw-card st-c">${hd("star", T("Appearance"))}<div class="lang-chips">${[["dark", T("Dark")], ["hell", T("Light")], ["auto", T("Auto (light by day, dark in the evening)")]].map(([c, n]) => `<button class="chip${(["hell", "auto"].includes(store.get("mc-theme")) ? store.get("mc-theme") : "dark") === c ? " on" : ""}" data-theme-pick="${c}">${esc(n)}</button>`).join("")}</div><p class="hint">${esc(T("Choose a light or dark look, like in Windows. It is saved on this device."))}</p></div>
      <div class="nw-card st-c st-ui">${hd("list", T("Interface mode"))}<div class="lang-chips" role="group" aria-label="${esc(T("Interface mode"))}">${MODES.map(m => `<button class="chip${uiMode() === m ? " on" : ""}" data-ui-pick="${m}" aria-pressed="${uiMode() === m}">${esc(T(MODE_INFO[m].name))}</button>`).join("")}</div><p class="hint">${esc(T(MODE_INFO[uiMode()].desc))}</p><button class="btn second st-wide" data-action="ui-compare">${esc(T("Compare the interfaces…"))}</button><p class="hint">${esc(T("Saved on this device, like the appearance. Your data and settings stay the same."))}</p></div>
      <div class="nw-card st-c">${hd("coins", T("Currency"))}${select("maincur", [["PLN", "PLN – złoty"], ["EUR", "EUR – euro"], ["USD", "USD – dollar"]], s.Currency || "PLN")}<p class="hint">${esc(T("Used throughout reports, charts and calculations."))}</p></div>
    </div>
    <div class="nw-g2 st-g">
      <div class="nw-card st-c">${hd("shield", T("Security & Privacy"))}
        <div class="st-row">${ico("lock")}<span class="st-l">${esc(T("Automatic lock"))}</span>${select("autolock", [[0, T("Off")], ...[1, 5, 10, 15, 30, 60].map(m => [m, T("After {0} minutes", m)])], lockMin)}</div>
        ${rowI("shield", T("PIN Protection"), pinOn ? T("Enabled") : T("Not set"), pinOn)}
        ${rowI("finger", T("Biometric unlock"), bioNow ? T("Enabled") : bioAvailable() ? T("Available (not set up)") : T("Not available"), bioNow)}
        ${rowI("shield", T("Security Status"), pinOn ? T("Protected") : T("No PIN"), pinOn)}
        <button class="btn second st-wide" data-action="manage-sec">${ico("shield")} ${esc(T("Manage Security"))}</button></div>
      <div class="nw-card st-c">${hd("cloud", T("Backup & Restore"))}
        ${rowI("cloud", T("Automatic Backup"), bkW, bkOn)}
        ${rowI("clock", T("Last Backup"), lastBk, false)}
        ${rowI("folder", T("Backup Location"), backupInfo().file || "–", false)}
        <div class="st-btns"><button class="btn main" data-action="make-backup">${ico("download")} ${esc(T("Create Backup"))}</button><button class="btn second" data-action="restore-backup">${ico("up")} ${esc(T("Restore Backup"))}</button></div>
        ${fileProtected() ? `<p class="hint">🔒 ${esc(T("Backups are protected with your password."))}</p>` : `<button class="btn second st-wide" data-action="protect-backups">${ico("lock")} ${esc(T("Protect backups with a password"))}</button><p class="hint">${esc(T("Without a password, anyone who can open a backup file can read your data."))}</p>`}</div>
    </div>
    <div class="nw-card st-c st-mods">${hd("cube", T("Modules"))}<div class="st-mg">${MODULES.map(m => `<div class="st-mod"><span class="st-mi">${ico(modI[m.code] || "cube", "big")}</span><span class="st-mt"><b>${esc(T(m.name))}</b><small>${esc(T(m.description))}</small><em class="${s.Modules.includes(m.code) ? "good" : ""}">${esc(T("Status"))}: ${s.Modules.includes(m.code) ? T("Enabled") : T("Off")}</em></span><input type="checkbox" name="mod-${m.code}"${s.Modules.includes(m.code) ? " checked" : ""}${license.isPro ? "" : " disabled"}></div>`).join("")}</div>${license.isPro ? "" : `<p class="hint">${esc(T("Modules are part of MoneyCompass Pro. Enter your license key in your profile (click your name) to use them."))}</p>`}</div>
    <div class="nw-g3 st-g st-b">
      <div class="nw-card st-c">${hd("list", T("Navigation Order"))}
        ${license.isPro ? `<div class="st-nav">${tabs.map((t, i, a) => `<div class="st-ni"><span class="st-n">${i + 1}</span><span class="st-nt">${esc(t.title)}</span><span class="tab-arrows"><button class="icon-btn" data-tab-up="${t.route}"${i === 0 ? " disabled" : ""} title="${esc(T("Up"))}">▲</button><button class="icon-btn" data-tab-down="${t.route}"${i === a.length - 1 ? " disabled" : ""} title="${esc(T("Down"))}">▼</button></span></div>`).join("")}</div>
        <button class="btn second st-small" data-action="reset-tabs">${esc(T("Standard order"))}</button>` : `<button class="btn second" data-action="tabs-pro">${esc(T("Change the menu order"))} 🔒</button>`}</div>
      <div class="nw-card st-c">${hd("trend", T("Financial Data Sources"))}
        <label class="check"><input type="checkbox" name="online"${s.OnlineRates ? " checked" : ""}><span>${esc(T("Download current rates from the internet"))}</span></label>
        ${[T("Exchange rates (NBP)"), T("NBP reference rate"), T("Treasury bond rates"), T("Market reference data")].map(x => `<div class="st-src">${ok}<span>${esc(x)}</span></div>`).join("")}
        <p class="hint">${esc(T("Public numbers are downloaded; your entries are not sent. Only for crypto assets you entered, the names of the coins are sent to CoinGecko to get their prices."))}</p></div>
      <div class="nw-card st-c st-sys ${secOk && bkOn && fileProtected() ? "" : "warn"}">${hd("check", T("System Status"))}
        <p>${esc(secOk && bkOn && fileProtected() ? T("Screen lock, automatic backup and the file password are on.") : T("Not everything is on: {0}.", [secOk ? "" : T("no PIN (screen lock)"), bkOn ? "" : T("automatic backup: {0}", bkW), fileProtected() ? "" : T("no file password")].filter(Boolean).join(", ")))}</p>
        <div class="st-sl">${[[T("Language"), (LANGS.find(x => x[0] === lang()) || [0, lang()])[1]], [T("Currency"), s.Currency || "PLN"], [T("Security"), pinOn ? T("Protected") : T("No PIN")], [T("Automatic Backup"), bkW], [T("Modules"), modsOn === MODULES.length ? T("All Active") : modsOn + "/" + MODULES.length]].map((x, i) => `<div>${[true, true, secOk, bkOn, true][i] ? ok : warnI}<span>${esc(x[0])}: ${esc(x[1])}</span></div>`).join("")}</div>
        <button class="btn main st-wide" data-action="adv-open">${ico("gear")} ${esc(T("Advanced Settings"))}</button></div>
    </div>
    <details class="st-adv" id="st-adv"><summary>${ico("gear")} ${esc(T("Advanced Settings"))}</summary><div class="st-ag">
      <div class="nw-card st-c">${hd("gear", T("General"))}
        <label class="check"><input type="checkbox" name="askstart"${s.AskOnStart ? " checked" : ""}><span>${esc(T("Ask what to do when MoneyCompass starts"))}</span></label>
        <label class="check"><input type="checkbox" name="showguide"${!s.GuideHidden ? " checked" : ""}><span>${esc(T("Show the step-by-step guide when MoneyCompass starts"))}</span></label>
        <label class="check"><input type="checkbox" name="showhints"${!s.HintsOff ? " checked" : ""}><span>${esc(T("Show setup guidance on pages that have no data yet"))}</span></label>
        <label class="check"><input type="checkbox" name="shownews"${!s.NewsHidden ? " checked" : ""}><span>${esc(T("Show what's new after an update"))}</span></label>
        <label class="field"><span>${esc(T("When I close MoneyCompass"))}</span>${select("closechoice", [["", T("Ask every time")], ["with", T("Save profile and close")], ["without", T("Close without saving")]], s.CloseChoice === "none" ? "without" : s.CloseChoice || "")}</label>
        <button class="btn second st-wide" data-action="reset-layout">${ico("list")} ${esc(T("Reset layout"))}</button>
        <p class="hint">${esc(T("Cards you moved go back to their standard order."))}</p></div>
      <div class="nw-card st-c">${hd("cloud", T("Automatic backup"))}
        ${rowI("cloud", T("Status"), bkW, bkOn)}
        <p class="backup-line">${esc(backupLine())}</p>
        <p class="hint">${fileProtected() ? "🔒 " + esc(T("The backup is encrypted with your file password.")) : "⚠️ " + esc(T("Without a file password the backup is NOT encrypted: anyone who can open the backup files can read your data. Set a file password to protect it."))}</p>
        <p class="hint">${esc(backupInfo().mode === "folder" ? T("Every backup is a new file in the folder. The newest ones are kept; an older one is removed only after a new backup was written and checked, and files that MoneyCompass did not make are never touched.")
          : folderSupported() ? T("This setup keeps one file, which is replaced after every change. Choose a backup folder to keep several versions (the file stays where it is).") : T("The automatic backup keeps one file, which is replaced after every change. Save a profile file now and then to keep older versions."))}</p>
        ${backupInfo().mode === "folder" ? `<label class="field"><span>${esc(T("Backups kept per profile"))}</span>${select("bkkeep", Array.from({ length: KEEP_MAX - KEEP_MIN + 1 }, (_, i) => [String(i + KEEP_MIN), String(i + KEEP_MIN)]), String(backupInfo().keep))}</label>` : ""}
        ${autoSupported() ? `<div class="st-btns">${backupInfo().status === "off" ? `<button class="btn main" data-action="bk-on">${ico("folder")} ${esc(T("Choose where to keep it…"))}</button>`
          : `<button class="btn second" data-action="bk-on">${ico("folder")} ${esc(backupInfo().mode === "folder" ? T("Choose another folder…") : T("Choose another file…"))}</button>${backupInfo().mode !== "folder" && folderSupported() ? `<button class="btn second" data-action="bk-folder">${ico("folder")} ${esc(T("Use a backup folder…"))}</button>` : ""}<button class="btn second" data-action="bk-off">${esc(T("Turn off"))}</button>`}</div>` : ""}
        <p class="hint">${esc(T("A copy of your profile is saved in a file on this computer after every change. Choose a folder like Documents or OneDrive."))}</p></div>
      <div class="nw-card st-c">${hd("lock", T("Password for profile files"))}
        ${rowI("lock", T("Status"), fileProtected() ? T("Protected") : T("Off"), fileProtected())}
        <p class="hint">${esc(fileProtected() ? T("Profile files you save are encrypted (AES-256) and open only with the password.") : T("Set a password so that only you can open your profile files."))}</p>
        <p class="hint">${esc(T("The password is never saved and can't be recovered."))}</p>
        ${fileProtectionProblem() ? `<p class="hint">🔒 ${esc(T("The password check stored in this browser for this profile cannot be read, so protected files and the automatic backup are paused: nothing is written without your password protection. Set the file password again (Change password…) to continue."))}</p>` : ""}${legacyKeyStored() && !needsFilePassword() ? `<p class="hint">⚠️ ${esc(T("An older MoneyCompass key for your protected files could not be removed from this browser. Anyone who can use this browser profile could still open files protected with it. Try again later; clearing this site's data removes it too (save your profile to a file first)."))}</p>` : ""}
        ${needsFilePassword() ? `<p class="hint">${esc(T("Enter the password once after opening MoneyCompass to save protected files and to continue the automatic backup."))}</p><div class="st-btns"><button class="btn main" data-action="file-pw-unlock">${ico("lock")} ${esc(T("Enter password…"))}</button></div>` : ""}
        <div class="st-btns">${fileProtected() ? `<button class="btn second" data-action="file-pw">${esc(T("Change password…"))}</button><button class="btn second" data-action="file-pw-off">${esc(T("Turn off"))}</button>`
          : `<button class="btn main" data-action="file-pw">${ico("lock")} ${esc(T("Protect with a password…"))}</button>`}</div></div>
      <div class="nw-card st-c st-danger">${hd("shield", T("Reset"))}
        <p class="hint">${esc(T("Delete all or only some of your entries. Your language and other options stay."))}</p>
        <button class="btn second st-wide" data-action="reset-hints">${esc(T("Restore setup guidance"))}</button>
        <button class="btn danger st-wide" data-action="delete">${esc(T("Choose what to delete…"))}</button></div>
    </div></details>
    <div class="nw-foot"><div></div><button class="btn second" data-close>✕ ${esc(T("Close"))}</button></div>`, { width: 1100, cls: "wide-popup nw-win nw-set", onClose: () => App.rebuild() });
  p.el.querySelector('[data-action="manage-sec"]').onclick = () => { p.close(); openProfile(); };
  p.el.querySelector('[data-action="make-backup"]').onclick = () => saveProfileFile();
  p.el.querySelector('[data-action="protect-backups"]')?.addEventListener("click", async () => { if (await protectFiles()) { p.close(); openOptions(cat); } });
  p.el.querySelector('[data-action="restore-backup"]').onclick = async () => { if (await loadProfileFile()) p.close(); };
  p.el.querySelector('[data-action="adv-open"]').onclick = () => { const d = p.el.querySelector("#st-adv"); d.open = true; d.scrollIntoView({ behavior: "smooth", block: "start" }); };
  const el = p.el;
  el.querySelector('select[name="maincur"]').onchange = async e => {
    const to = e.target.value, from = s.Currency || "PLN";
    const rateText = [from, to].filter(c => c !== "PLN").map(c => `1 ${c} = ${plnRate(c, s).toFixed(4).replace(".", ",")} zł`).join(" · ");
    if (!(await confirmBox(T("Change the main currency to {0}?", to), T("All amounts in this profile are converted from {0} to {1} at today's NBP rate ({2}). Tip: save your profile first, so you can go back exactly.", from, to, rateText), T("Convert"), T("Cancel")))) { e.target.value = from; return; }
    const err = await convertProfile(D(), to);   // MC-CALC-01 Rev2: resolves only after the converted profile is stored
    if (err) { await alertBox(T("Main currency"), err); e.target.value = D().Settings.Currency || "PLN"; return; }
    toast(T("Main currency: {0}. All amounts were converted.", to), "good"); p.close(); App.rebuild(); openOptions();
  };
  el.querySelector('select[name="language"]').onchange = e => { s.Language = e.target.value; store.set("mc-lang", s.Language); save(); p.close(); openOptions(); };
  el.querySelectorAll("[data-ui-pick]").forEach(b => b.onclick = async () => { if (await switchMode(b.dataset.uiPick)) { el.querySelectorAll("[data-ui-pick]").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); }); const h = b.closest(".st-ui")?.querySelector(".hint"); if (h) h.textContent = T(MODE_INFO[b.dataset.uiPick].desc); } });
  el.querySelector('[data-action="ui-compare"]')?.addEventListener("click", openModePicker);
  el.querySelectorAll("[data-theme-pick]").forEach(b => b.onclick = () => { store.set("mc-theme", b.dataset.themePick); App.applyTheme ? App.applyTheme() : (document.documentElement.dataset.theme = b.dataset.themePick === "hell" ? "hell" : "dark"); el.querySelectorAll("[data-theme-pick]").forEach(x => x.classList.toggle("on", x === b)); });
  el.querySelectorAll('input[name^="mod-"]').forEach(c => c.onchange = () => setModule(c.name.slice(4), c.checked));
  el.querySelector('input[name="online"]').onchange = e => { s.OnlineRates = e.target.checked; save(); if (s.OnlineRates) Rates.refresh(true); };
  el.querySelector('select[name="closechoice"]').onchange = e => { s.CloseChoice = e.target.value; save(); };
  el.querySelector('input[name="shownews"]').onchange = e => { s.NewsHidden = !e.target.checked; save(); };
  el.querySelector('input[name="showhints"]').onchange = e => { s.HintsOff = !e.target.checked; save(); };
  el.querySelector('[data-action="reset-hints"]').onclick = () => { resetHints(); const c = el.querySelector('input[name="showhints"]'); if (c) c.checked = true; };
  el.querySelector('input[name="showguide"]').onchange = e => { s.GuideHidden = !e.target.checked; save(); };
  el.querySelector('[data-action="file-pw"]').onclick = async () => {
    if (!fileProtected()) { if (await protectFiles()) { p.close(); openOptions(); } return; }
    const pw = await passwordBox(T("Password for profile files"), T("At least 8 characters. Every profile file you save from now on is encrypted with it."), true);   // change it
    if (!pw) return;
    if (!(await setFilePassword(pw))) { toast(T("The browser could not store the password, so your profile files are NOT protected. Free some space and try again."), "bad"); return; }
    toast("🔒 " + T("Profile files are now protected."), "good"); if (legacyKeyStored()) toast("⚠️ " + T("An older MoneyCompass key for your protected files could not be removed from this browser. Anyone who can use this browser profile could still open files protected with it. Try again later; clearing this site's data removes it too (save your profile to a file first)."), "bad"); p.close(); openOptions();
  };
  el.querySelector('[data-action="file-pw-unlock"]')?.addEventListener("click", async () => { if (await askFilePassword()) { toast("🔒 " + T("Password entered. Protected files can be saved again."), "good"); p.close(); openOptions(); } });
  el.querySelector('[data-action="file-pw-off"]')?.addEventListener("click", async () => {
    if (!(await confirmBox(T("Turn off the password?"), T("New profile files and backups will NOT be encrypted: anyone who can open them can read your data. Files you saved before stay protected with the old password."), T("Turn off"), T("Cancel")))) return;
    if (!removeFilePassword()) { toast(T("The browser could not remove the password. Your profile files are still protected."), "bad"); return; }
    p.close(); openOptions();
  });
  el.querySelector('[data-action="bk-on"]')?.addEventListener("click", async () => {
    if (!(await backupChoice())) return;
    const b = backupInfo(), choose = b.status === "off" ? chooseBackup : b.mode === "folder" ? chooseBackupFolder : chooseBackupFile;
    if (await choose()) { toast(T("Automatic backup is on: {0}", backupInfo().file), "good"); p.close(); openOptions(); }
  });
  el.querySelector('[data-action="bk-folder"]')?.addEventListener("click", async () => {
    if (await chooseBackupFolder()) { toast(T("Automatic backup is on: {0}", backupInfo().file), "good"); p.close(); openOptions(); }
  });
  el.querySelector('select[name="bkkeep"]')?.addEventListener("change", e => { if (!setKeep(+e.target.value)) toast(T("The setting could not be stored in this browser."), "bad"); });
  el.querySelector('[data-action="bk-off"]')?.addEventListener("click", async () => {
    if (!(await confirmBox(T("Turn off the automatic backup?"), T("The backup files stay where they are, but they are no longer updated."), T("Turn off"), T("Cancel")))) return;
    await stopBackup(); p.close(); openOptions();
  });
  el.querySelector('select[name="autolock"]').onchange = async e => {
    const v = +e.target.value;
    // Turning the automatic lock on (or changing it) is Pro; turning it off is always possible
    if (v > 0 && !(await requirePro(T("Automatic lock")))) { e.target.value = String(s.AutoLockMinutes || 0); return; }
    s.AutoLockMinutes = v; save();
  };
  el.querySelector('input[name="askstart"]').onchange = e => { s.AskOnStart = e.target.checked; save(); };
  const redrawOptions = () => { p.close(); openOptions(); };
  el.querySelectorAll("[data-tab-up]").forEach(b => b.onclick = () => { App.moveTab(b.dataset.tabUp, -1); redrawOptions(); });
  el.querySelectorAll("[data-tab-down]").forEach(b => b.onclick = () => { App.moveTab(b.dataset.tabDown, 1); redrawOptions(); });
  el.querySelector('[data-action="reset-tabs"]')?.addEventListener("click", () => { App.resetTabs(); redrawOptions(); });
  el.querySelector('[data-action="tabs-pro"]')?.addEventListener("click", () => requirePro(T("Menu order")));
  el.querySelector('[data-action="reset-layout"]').onclick = () => {
    const o = s.CardOrder || {};
    Object.keys(o).filter(k => k.startsWith("web")).forEach(k => delete o[k]);
    save(); toast(T("All cards are back in their standard order when you close Settings."));
  };
  el.querySelector('[data-action="delete"]').onclick = () => { p.close(); openDelete(); };
  settingsCategories(el, { open: cat, openProfile, close: () => p.close() });   // MC-UX-01: new modes only (Classic unchanged)
}

// ================================================================= Delete data

export function openDelete() {
  const d = D();
  const parts = [["incomes", T("Income sources"), d.Incomes.length], ["expenses", T("Expenses, money received and transfers (bank imports)"), d.Expenses.length + d.Received.length + d.Transfers.length], ["holdings", T("Savings"), d.Holdings.length],
    ["offers", T("Saved savings offers"), d.Offers.length], ["emergency", T("Emergency fund settings"), T("monthly costs, yearly costs, months, buffer")],
    ["rates", T("Exchange rates"), ""], ["modules", T("Modules: loans, budget, goals, calendar and taxes"), d.Goals.length + d.Loans.length + d.Budgets.length + (d.Recurring || []).length + (d.Investments || []).length],
    ["categories", T("Your own expense categories"), d.Categories.length || T("none")], ["bin", T("Deleted items"), (d.Deleted || []).length]];
  const ICO = { incomes: "💵", expenses: "🧾", holdings: "🏦", offers: "⭐", emergency: "🛡️", rates: "💱", modules: "🧩", categories: "🏷️", bin: "🗑️" };
  const cnt = x => (x[2] === "" || typeof x[2] !== "number" ? "" : `<span class="dl-n">${esc(String(x[2]))}</span>`);
  const p = popup(`<div class="nw-hd"><span class="nw-hi dl-hi">🗑</span><div><h2>${esc(T("Delete data"))}</h2><p class="nw-sub">${esc(T("Choose exactly what to delete."))}</p></div><button class="nw-x" data-close aria-label="Close">✕</button></div>
    <div class="sc-body dl-body">
      <label class="dl-all"><input type="checkbox" data-all><span><b>${esc(T("Select all"))}</b></span><em data-cnt></em></label>
      <div class="dl-grid">${parts.map(x => `<label class="dl-item${x[2] === 0 ? " zero" : ""}"><input type="checkbox" name="${x[0]}"><span class="dl-ic">${ICO[x[0]] || "•"}</span><span class="dl-t">${esc(x[1])}${x[2] !== "" && typeof x[2] !== "number" ? `<small class="dl-s">${esc(String(x[2]))}</small>` : ""}</span>${cnt(x)}</label>`).join("")}</div>
      <div class="dl-tip"><span>🛡️</span><p>${esc(T("Tip: save your profile first (click your name → Profile), so you can load it again if you change your mind."))}</p></div>
    </div>
    <div class="nw-ft"><button class="btn second" data-close>${esc(T("Cancel"))}</button><button class="btn danger" data-go disabled>${esc(T("Delete"))}</button></div>`, { width: 640, cls: "nw-win sc-win" });
  const boxes = parts.map(x => p.el.querySelector(`input[name="${x[0]}"]`)), all = p.el.querySelector("[data-all]");
  const goBtn = p.el.querySelector("[data-go]"), cntEl = p.el.querySelector("[data-cnt]");
  const upd = () => { const n = boxes.filter(x => x.checked).length; goBtn.disabled = !n; goBtn.textContent = n ? `${T("Delete")} (${n})` : T("Delete"); cntEl.textContent = n ? T("{0} selected", n) : ""; p.el.querySelectorAll(".dl-item").forEach(l => l.classList.toggle("on", l.querySelector("input").checked)); };
  all.onchange = () => { boxes.forEach(b => { b.checked = all.checked; }); upd(); };
  boxes.forEach(b => b.onchange = () => { all.checked = boxes.every(x => x.checked); all.indeterminate = !all.checked && boxes.some(x => x.checked); upd(); });
  p.el.querySelector("[data-go]").onclick = async () => {
    const v = values(p.el); delete v[""];
    if (!Object.values(v).some(Boolean)) { p.close(); return; }
    if (!(await confirmBox(T("Delete?"), T("This cannot be undone."), T("Delete"), T("Cancel"), true))) return;
    reset(v); p.close(); App.rebuild(); toast(T("Deleted."));
  };
}

// ================================================================= Import menu

export function openImport() {
  const p = popup(`<h2 class="popup-title">⬆ ${esc(T("Import"))}</h2><div class="buttons col">
    <button class="btn main" data-csv>🏦 ${esc(T("Import bank statement (CSV)…"))}${license.isPro ? "" : " 🔒"}</button>
    <button class="btn second" data-profile>👤 ${esc(T("Load a profile…"))}</button></div>
    <div class="popup-buttons"><button class="btn second" data-close>${esc(T("Close"))}</button></div>`, { width: 460 });
  p.el.querySelector("[data-csv]").onclick = async () => { p.close(); (await import("./import.js")).smartImport(); };
  p.el.querySelector("[data-profile]").onclick = async () => { p.close(); await loadProfileFile(); };
}

// ================================================================= Help & About

export function openHelp(guide = false) {
  if (!guide) { import("./about-help.js").then(m => m.openHelpCenter()); return; }
  const sec = (icon, title, body, cls = "") => `<div class="nw-card hp-c ${cls}"><div class="hp-h"><span class="hp-i">${ico(icon)}</span><h3>${esc(T(title))}</h3></div>${body}</div>`;
  const steps = ["Income: add your salary and any other money that comes in, with its payday – or import your bank statement: MoneyCompass finds the salary and other income by itself.",
    "Expenses: import your current account statement (CSV) – one Import button, or drop the file on the page – or write down what you spend. Give each expense an importance level (Essential, Important, Flexible, Optional) and sort what landed in \"Other\" by shop in one go.",
    "Emergency Fund: enter your essential monthly costs to see how much to keep aside.",
    "My Savings: add your bank accounts, cash and other savings with their interest rate. Import the statement of a savings account to see its real rate after tax and fees.",
    "Overview: the Financial Dashboard shows everything together. Press \"Optimize My Savings\" (green button) for the Financial Optimization Center: your top opportunity, a plan with concrete tips and the best accounts.",
    "Protect your data: turn on the automatic backup and set a file password (Settings, free) – only then are your backups encrypted. A PIN or fingerprint/face unlock in your profile locks the screen. Install MoneyCompass as an app on your phone or computer."];
  const tabs = [["Overview", "The Financial Dashboard: income, spending, surplus, savings rate, net worth chart, health overview and your best opportunity. The yellow ± buttons open a detailed window."],
    ["Income", "Income Intelligence: every source of income (salary, side jobs, bonuses) with amount, frequency, currency and payday, gross → net for a salary, stability and trend. Money from bank imports is listed too."],
    ["Expenses", "What you spend, by category and importance level. Import a bank statement, filter and search the outflow history, edit an expense in its own window. Transfers to your own accounts are listed apart and not counted."],
    ["Emergency Fund", "How much you should keep aside for bad times (3–6 months of essential costs) and how far you are."],
    ["My Savings", "All your savings in one place (bank, crypto, cash) with a balance chart and the real rate after tax and fees."],
    ...MODULES.map(m => [m.name, m.description]),
    ["Compare Offers", "Compare bank offers with promo rate, limit and length, the rate afterwards and the 19% Belka tax. Press Details on an offer for its score, what we like and don't, and similar offers."],
    ["Reports", "Choose the period and what to include, and export to Excel, PDF or Word – with diagrams."]];
  const pro = [["Optimize My Savings", "The Financial Optimization Center: top opportunity, action plan and the best accounts, with current rates from NBP, the Ministry of Finance and bank rankings."], ["Compare Offers", "See which bank offer really pays the most after tax, with offer details and score."],
    ["Smart import", "Current and savings account statements (CSV): one Import button, or drop the file – MoneyCompass recognises which account it is and sorts the payments into categories."], ["Own categories", "Make your own expense categories and importance levels."],
    ["Screen lock", "PIN, fingerprint/face unlock and automatic lock. (Backups and the file password that encrypts them are free for everyone.)"], ["Menu order", "Put the tabs in your own order."],
    ["Modules", "Loans & Debts, Budget Plan and Calendar: switch them on in Settings → Modules. Each adds its own tab; savings goals are in the Budget Plan."],
    ["Reports", "Reports as Excel, PDF or Word."], ["Profiles", "Separate data for each person or household."]];
  // MC-RELEASE-01: how the figures are made, calendars and files, and what is not covered
  const figures = [["Averages per month","They come from your last 1 to 3 complete calendar months: their total divided by their number. The running month and a first month that began part-way are left out, and so is a month without any entry. As long as there is no complete month, you see what you recorded so far or an estimate, and the page says so."],
    ["Recorded, planned and forecast","Recorded means entered or imported. Planned means a regular payment or income that was due but has no entry of its own. The forecast in the Calendar adds your usual spending, as an estimate, to the payments that are scheduled; without one complete month it shows scheduled payments only and says that it is incomplete."],
    ["The period of a report","A report contains exactly the dates you choose, up to today. Planned payments after today are named separately and are not in the totals. If there are no entries, the report says so instead of showing zeros."],
    ["Unknown amounts","An amount that cannot be read, or a currency without an exchange rate, is shown as “–” or “unknown”. Totals that depend on it are unknown too, never 0. Correct the entry to complete the figures."],
    ["First payment of a regular payment","Calendar → edit the payment → First payment. Nothing is counted before that date. Without it the payment is also counted in earlier months."],
    ["End of a savings term","My Savings → edit the deposit → More options → Term ends on. The date appears in the Calendar (Pro) and MoneyCompass reminds you on the day you choose, when it is open."]];
  const files = [["Add payments to another calendar (Pro)","Calendar → Add to calendar, or the calendar button next to a payment. Choose one date, a whole series or a period. MoneyCompass makes a calendar file (.ics) on this device; it works without the internet."],
    ["Google Calendar","One single date can be opened in Google's form: you see what is sent, and the event exists only after you save it there. For several dates import the file on a computer: calendar.google.com → Settings → Import & export."],
    ["Outlook","Import the file. Outlook.com and the new Outlook: Calendar → Add calendar → Upload from file. Classic Outlook: File → Open & Export → Import/Export → Import an iCalendar (.ics) file."],
    ["What your calendar sees","Names and amounts are left out unless you switch them on. Everyone who can see your calendar, and its provider, sees what you export. Nothing is sent just because you open the Calendar page."],
    ["No automatic update","The other calendar does not follow later changes in MoneyCompass. After a change delete the old events and export again, otherwise they can appear twice."],
    ["Reports without the internet","Excel, Word and PDF reports are made on this device, also offline. No report is uploaded."]];
  const limits = [["Bank offers","The list does not contain every bank and every offer, and an offer can change before MoneyCompass checks it again. Each offer shows when it was verified. Always check the bank's own page before you decide."],
    ["Taxes","Tax results are estimates. Some parts are known to be incomplete and have not been checked by a tax specialist; the page names them. They do not replace a tax adviser or your tax return."]];
  const navs = [["start", "check", "Getting started"], ["tabs", "book", "The tabs"], ["figures", "bars", "How the figures are made"], ["files", "cal", "Calendar and report files"], ["pro", "star", "MoneyCompass Pro"], ["data", "shield", "Your data & backup"], ["note", "info", "Please note"]];
  const tiles = a => `<div class="hp-g2">${a.map(t => `<div class="hp-tile"><b>${esc(T(t[0]))}</b><span>${esc(T(t[1]))}</span></div>`).join("")}</div>`;
  const panels = {
    start: `<div class="hp-g2">${steps.map((x, i) => `<div class="hp-step"><b>${i + 1}</b><p>${esc(T(x))}</p></div>`).join("")}</div>` + hint(T("Numbers can be typed with a dot or a comma: 1234.50 or 1234,50.")),
    tabs: `<div class="hp-g3">${tabs.map(t => `<div class="hp-tile"><b>${esc(T(t[0]))}</b><span>${esc(T(t[1]))}</span></div>`).join("")}</div>` + hint(T("Loans & Debts, Budget Plan (with savings goals) and Calendar are modules: switch them on in Settings → Modules.")),
    figures: tiles(figures), files: tiles(files),
    pro: `<p class="hp-p">${esc(T("The free version has all the basics. A license key unlocks:"))}</p><div class="hp-g3">${pro.map(x => `<div class="hp-tile"><b>${esc(T(x[0]))}</b><span>${esc(T(x[1]))}</span></div>`).join("")}</div>` + hint(T("To unlock: click your name → Profile & license, paste your key under Activation and press Activate.")),
    data: `<div class="hp-g1"><div class="hp-tile big"><b>${esc(T("Your data & backup"))}</b><span>${esc(T("Everything you enter is saved automatically, only in this browser on this device. Your entries are not sent to us. The app asks the internet for public rates and, if you entered crypto assets, for the prices of these coins (by name, without amounts). Google receives a payment only when you press “Open Google Calendar”."))}</span><small>${esc(T("Clearing your browser data deletes your entries. Turn on the automatic backup (Settings) or save your profile (click your name → Profile). Set a file password (Settings) so that these files are encrypted; without one they are readable by anyone who opens them. All of this, and loading a profile, is free."))}</small></div></div>`,
    note: tiles(limits) + `<div class="hp-tile big" style="margin-top:10px"><b>${esc(T("Please note"))}</b><span>${esc(T("MoneyCompass helps you keep an overview. All results are estimates based on what you enter. They are not financial, investment or tax advice. Interest rates and offers change - always check the bank's own terms."))}</span><small>${esc(T("© {0} MoneyCompass. All rights reserved.", new Date().getFullYear()))}</small><span><a href="../privacy.html#${lang()}" target="_blank">${esc(T("Privacy policy"))}</a> · <a href="../terms.html#${lang()}" target="_blank">${esc(T("Terms of use"))}</a></span></div>`
  };
  const p = popup(`<div class="nw-hd"><span class="nw-hi">${ico("book")}</span><div><h2>${esc(T("Help"))}</h2><p class="nw-sub">${esc(T("Everything you need to get started and get the most from MoneyCompass."))}</p></div><button class="nw-x" data-close aria-label="Close">✕</button></div>
    <div class="hp-body"><nav class="hp-nav">${navs.map(([k, i, n], j) => `<button type="button" class="hp-n${j === 0 ? " on" : ""}" data-hp="${k}"><span>${ico(i)}</span>${esc(T(n))}</button>`).join("")}</nav>
      <div class="hp-panels">${navs.map(([k, i, n], j) => `<section class="hp-pane" data-hpp="${k}"${j ? " hidden" : ""}><h3>${esc(T(n))}</h3>${panels[k]}</section>`).join("")}</div></div>
    <div class="nw-ft"><span></span><button class="btn main" data-close>${esc(T("Close"))}</button></div>`, { width: 1260, cls: "nw-win hp-win" });
  p.el.querySelectorAll("[data-hp]").forEach(b => b.onclick = () => {
    p.el.querySelectorAll("[data-hp]").forEach(x => x.classList.toggle("on", x === b));
    p.el.querySelectorAll("[data-hpp]").forEach(x => x.hidden = x.dataset.hpp !== b.dataset.hp);
  });
}

// ================================================================= Export (Pro on the web)

/** Export: the Reports tab (period, parts and format). */
export async function openExport() { (await import("./export-dialog.js")).openExportDialog(); }

// ---------- Language: from the 🌐 button in the top bar and from the guide ----------
export const FLAGS = { en: "🇬🇧", pl: "🇵🇱" };
export function setLanguage(code) {
  const s = State.data.Settings;
  if (s.Language === code) return;
  s.Language = code; store.set("mc-lang", code); save();
  App.rebuild();
}
export function languageChips() {
  return `<div class="lang-chips">${LANGS.map(([c, n]) => `<button class="chip${c === lang() ? " on" : ""}" data-lang="${c}">${FLAGS[c] || ""} ${esc(n)}</button>`).join("")}</div>`;
}
export function openLanguage() {
  let pick = lang();
  const nm = (c, n) => c === "en" ? "English (United Kingdom)" : n;
  const p = popup(`<button class="nw-x cl-x" data-close aria-label="Close">✕</button>
    <div class="cl"><span class="cl-ic">${ico("globe")}</span><div><h2>${esc(T("Language"))}</h2>
    <p>${esc(T("Choose the language used throughout MoneyCompass."))} ${esc(T("Your data stays the same; only the texts change."))}</p></div></div>
    <div class="lg-list">${LANGS.map(([c, n]) => `<button class="lg-opt${c === pick ? " on" : ""}" data-lang="${c}"><span><b>${esc(nm(c, n))}</b><small>${esc(T("Current language"))}</small></span><i>${ico("check")}</i></button>`).join("")}</div>
    <p class="cl-note">${ico("info")}${esc(T("Language changes are applied immediately across the application."))}</p>
    <div class="cl-btns"><button class="btn main" data-apply>${esc(T("Apply language"))}</button><button class="btn second" data-close>${esc(T("Cancel"))}</button></div>`, { width: 600, cls: "nw-win cl-win lg-win" });
  p.el.querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { pick = b.dataset.lang; p.el.querySelectorAll("[data-lang]").forEach(x => x.classList.toggle("on", x === b)); });
  p.el.querySelector("[data-apply]").onclick = () => { p.close(); setLanguage(pick); };
}
