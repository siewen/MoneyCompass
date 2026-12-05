// MC-PRIVACY-01: "Privacy & Data" – one place that says where the data is, what leaves the device and how to export or delete it.
// It reuses the existing workflows (profile file, export window, Delete data, profile deletion, file password) and adds only what was missing:
// a switch for the crypto prices, a machine-readable export of everything stored for a profile, and deleting all MoneyCompass data of this browser.
// Free and Pro: every function here is available without a licence (essential data protection, MC-TECH-01 Rev2 R02).
import { T, State, store, save, lang, license, profiles, deleteProfile, deleteRecoveryCopiesOf, recoveryCopies, eraseAllLocalData, profileJSON, picture, currentName } from "./core.js";
import { esc, popup, confirmBox, alertBox, toast, download, stamp } from "./ui.js";
import { ico } from "./nw.js";
import { fileProtected, forgetFileKeys } from "./crypt.js";
import { backupInfo, forgetBackup } from "./backup.js";
import { WEB_VERSION, WEB_BUILD } from "./version.js";

const D = () => State.data;

/** Every connection the app makes, what it sends and how it is controlled (shown in the app; the privacy policy says the same). */
export const CONNECTIONS = [
  { id: "site", host: "siewen.github.io (GitHub Pages)", what: "The program, its updates and the public file of rates and bank offers.",
    when: "When the app is opened and when it looks for an update. The rates file only while current rates are on (at most once an hour).",
    sends: "Your IP address and browser details, as with any website. None of your entries.", control: "Needed to run and update the app. The rates file: the switch below." },
  { id: "nbp", host: "api.nbp.pl (National Bank of Poland)", what: "Euro and dollar exchange rates.",
    when: "While current rates are on: when the app is opened (at most once an hour) and when a Nexo file is imported without known rates.",
    sends: "Your IP address and browser details. None of your entries.", control: "Switch: Rates and bank offers.", setting: "OnlineRates" },
  { id: "coingecko", host: "api.coingecko.com (CoinGecko)", what: "Prices of crypto assets you entered.",
    when: "Only if you entered crypto assets: on the Investments page (at most every 10 minutes), when you save such an entry or import a Nexo file.",
    sends: "The names of your coins (for example bitcoin) and the currency PLN, with your IP address and browser details. No amounts, no names.", control: "Switch: Crypto prices.", setting: "OnlinePrices" },
  { id: "google", host: "calendar.google.com (Google)", what: "Opens the event form of Google Calendar.",
    when: "Only when you press \"Open Google Calendar\" in the calendar export.",
    sends: "Date and title; names, categories, accounts and amounts only if you switch them on (off each time). Google processes them in your Google account.", control: "Your click, each time." },
  { id: "links", host: "Banks, authorities, investment platforms", what: "Websites you open from a link.",
    when: "Only when you click a link.", sends: "Your visit (IP address, browser details). None of your entries.", control: "Your click." },
];
/** Privacy statements of the organisations above (they decide how they process what they receive). */
export const THIRD_PARTY = [
  ["GitHub (GitHub Pages)", "https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement"],
  ["National Bank of Poland (NBP)", "https://nbp.pl/ochrona-danych-osobowych/", "https://nbp.pl/en/personal-data-protection/"],
  ["CoinGecko", "https://www.coingecko.com/en/privacy"],
  ["Google", "https://policies.google.com/privacy"],
];
export const policyUrl = () => "../privacy.html#" + (lang() === "pl" ? "pl" : "en");

/** The "Privacy & Data" card of Settings (Classic shows it among the cards; the new modes in the category "Privacy & Data"). */
export function privacyCard() {
  const s = D().Settings, prot = fileProtected();
  const row = (i, label, val, cls = "") => `<div class="st-row">${ico(i)}<span class="st-l">${esc(label)}</span><span class="st-v ${cls}" ${label === T("Kept by the browser") ? "data-persist" : ""}>${esc(val)}</span></div>`;
  return `<div class="nw-card st-c st-priv" data-privacy>
    <div class="st-h">${ico("shield")}<h3>${esc(T("Privacy & Data"))}</h3></div>
    <p class="hint">${esc(T("Your entries are stored in this browser on this device. MoneyCompass has no server and no copy of them, and cannot restore them for you."))}</p>
    ${row("db", T("Where your data is"), T("This browser, this device"))}
    ${row("lock", T("Encryption in the browser"), T("None (browser storage)"), "warn")}
    ${row("lock", T("Backup files"), prot ? T("Encrypted with your password") : T("Not encrypted"), prot ? "good" : "warn")}
    ${row("folder", T("Kept by the browser"), T("Checking…"))}
    <div class="st-sub">${esc(T("Internet connections"))}</div>
    <label class="check"><input type="checkbox" name="online"${s.OnlineRates ? " checked" : ""}><span>${esc(T("Rates and bank offers (this website, NBP)"))}</span></label>
    <label class="check"><input type="checkbox" name="online-prices"${s.OnlinePrices !== false ? " checked" : ""}><span>${esc(T("Crypto prices (CoinGecko): sends the names of your coins"))}</span></label>
    <p class="hint">${esc(T("Your entries are never sent. Opening the app and looking for updates always contacts this website. These switches apply to this profile."))}</p>
    <details class="pv-conn"><summary>${esc(T("What leaves this device"))}</summary>${connectionTable()}</details>
    <div class="st-btns"><button type="button" class="btn second" data-pv="export">${ico("down")} ${esc(T("Export my data…"))}</button><button type="button" class="btn second" data-pv="delete">🗑 ${esc(T("Delete data…"))}</button></div>
    <p class="hint"><a href="${esc(policyUrl())}" target="_blank" rel="noopener">${esc(T("Privacy policy"))} ↗</a></p>
  </div>`;
}
function connectionTable() {
  return `<div class="pv-list">${CONNECTIONS.map(c => `<div class="pv-c" data-conn="${c.id}"><b>${esc(T(c.host))}</b><span>${esc(T(c.what))}</span>
      <small><b>${esc(T("When"))}:</b> ${esc(T(c.when))}</small><small><b>${esc(T("What is sent"))}:</b> ${esc(T(c.sends))}</small><small><b>${esc(T("Control"))}:</b> ${esc(T(c.control))}</small></div>`).join("")}</div>
    <p class="hint">${esc(T("Calendar files, reports and imported bank statements are made and read on this device; nothing is sent by them. What other organisations receive is processed under their own privacy terms:"))}</p>
    <p class="hint pv-tp">${THIRD_PARTY.map(([n, u, en]) => `<a href="${esc(lang() !== "pl" && en ? en : u)}" target="_blank" rel="noopener noreferrer">${esc(T(n))} ↗</a>`).join(" · ")}</p>`;
}
/** Handlers of the card (the "online" switch keeps its existing handler in Settings). */
export function bindPrivacyCard(el, { close } = {}) {
  const c = el.querySelector("[data-privacy]"); if (!c) return;
  c.querySelector('input[name="online-prices"]').onchange = e => { D().Settings.OnlinePrices = e.target.checked; save(); };
  c.querySelector('[data-pv="export"]').onclick = () => openPrivacyExport();
  c.querySelector('[data-pv="delete"]').onclick = () => { close?.(); openPrivacyDelete(); };
  const p = c.querySelector("[data-persist]");
  Promise.resolve(navigator.storage?.persisted?.()).then(v => { if (p) p.textContent = v === true ? T("Kept: the browser agreed") : v === false ? T("Not guaranteed: the browser may clear it") : T("Unknown in this browser"); p.classList.toggle("good", v === true); p.classList.toggle("warn", v !== true); }).catch(() => { if (p) p.textContent = T("Unknown in this browser"); });
}

// ---------------------------------------------------------------- export
export function openPrivacyExport() {
  const opt = (k, title, text, btn) => `<div class="pv-opt"><div><b>${esc(title)}</b><p class="hint">${esc(text)}</p></div><button type="button" class="btn second" data-x="${k}">${esc(btn)}</button></div>`;
  const p = popup(`<div class="nw-hd"><span class="nw-hi">${ico("down")}</span><div><h2>${esc(T("Export my data"))}</h2><p class="nw-sub">${esc(T("Profile: {0}", currentName()))}</p></div><button class="nw-x" data-close aria-label="Close">✕</button></div>
    <div class="sc-body pv-body">
      ${opt("backup", T("Complete backup (to restore)"), T("Everything of this profile in one file that MoneyCompass can load again. Encrypted when you set a file password; otherwise readable by anyone who opens it."), T("Save a backup…"))}
      ${opt("json", T("All my data, machine-readable (JSON)"), T("Everything stored for this profile, plus its browser settings, profile picture and licence details, in an open JSON format for other programs. This file is NOT encrypted."), T("Download JSON…"))}
      ${opt("report", T("Reports and selected entries"), T("Excel, Word, PDF or CSV of the periods and entries you choose. A report is a summary: it does not contain everything that is stored."), T("Open export…"))}
      <p class="hint">${esc(T("Other profiles: open each profile and export it the same way. Files you export are not managed by MoneyCompass: keep them safe and delete them yourself when you no longer need them."))}</p>
    </div><div class="nw-ft"><button class="btn second" data-close>${esc(T("Close"))}</button></div>`, { width: 620, cls: "nw-win sc-win pv-win" });
  p.el.querySelector('[data-x="backup"]').onclick = async () => { const d = await import("./dialogs.js"); if (await d.saveProfileFile()) p.close(); };
  p.el.querySelector('[data-x="json"]').onclick = async () => { if (await exportMyData()) p.close(); };
  p.el.querySelector('[data-x="report"]').onclick = async () => { p.close(); (await import("./dialogs.js")).openExport(); };
}
/** Everything stored for the open profile, as plain JSON (data portability). Asks first, because the file is not encrypted. */
export async function exportMyData({ ask = true } = {}) {
  if (ask && !(await confirmBox(T("Download all data as JSON?"), T("The file is NOT encrypted: anyone who can open it can read your financial data. Keep it in a safe place."), T("Download"), T("Cancel")))) return false;
  const text = JSON.stringify(myData(), null, 1);
  download(`MoneyCompass-my-data-${stamp()}.json`, text, "application/json");
  toast(T("Your data was exported. The file is not encrypted."));
  return true;
}
/** The content of the JSON export (also used by the tests). */
export function myData() {
  const L = license.current;
  return {
    MoneyCompassDataExport: { format: 1, created: new Date().toISOString(), app: `MoneyCompass ${WEB_VERSION} (build ${WEB_BUILD})`, profileId: State.id,
      notice: "NOT ENCRYPTED: anyone who can open this file can read the financial data in it.",
      contents: "Profile = every entry and setting stored for this profile (amounts that could not be read are null, with the original text in 'Unreadable'). BrowserPreferences = what this browser remembers for MoneyCompass. Licence = the details contained in the licence key. Not included: recovery copies kept in this browser, other profiles." },
    Profile: JSON.parse(profileJSON(D())),
    BrowserPreferences: { language: store.get("mc-lang"), theme: store.get("mc-theme"), interfaceMode: store.get("mc-ui-mode"), profilePicture: picture() || null },
    Licence: L ? { name: L.name || "", email: L.email || "", pro: !!L.pro, issued: L.issued ?? null, expires: L.expires ?? null } : null,
  };
}

// ---------------------------------------------------------------- delete
export function openPrivacyDelete() {
  const opt = (k, title, text, btn, danger = false) => `<div class="pv-opt"><div><b>${esc(title)}</b><p class="hint">${esc(text)}</p></div>${btn ? `<button type="button" class="btn ${danger ? "danger" : "second"}" data-x="${k}">${esc(btn)}</button>` : ""}</div>`;
  const p = popup(`<div class="nw-hd"><span class="nw-hi dl-hi">🗑</span><div><h2>${esc(T("Delete data"))}</h2><p class="nw-sub">${esc(T("What MoneyCompass can delete, and what you delete yourself."))}</p></div><button class="nw-x" data-close aria-label="Close">✕</button></div>
    <div class="sc-body pv-body">
      ${opt("entries", T("Single entries or groups of entries"), T("Delete one entry on its page. To delete groups (for example all expenses) of this profile, choose them here."), T("Choose what to delete…"))}
      ${opt("profile", T("This profile"), T("Deletes \"{0}\" from this browser. You can also delete the recovery copies kept of it.", currentName()), T("Delete this profile…"), true)}
      ${opt("all", T("All MoneyCompass data in this browser"), T("Every profile, every recovery copy, the licence key and all settings of MoneyCompass in this browser."), T("Delete everything…"), true)}
      ${opt("files", T("Files outside the browser"), T("Backup files, exported reports and calendar files are files on your device or in your cloud folder. MoneyCompass does not delete them: delete them in your file manager. Turning off the automatic backup does not delete its files."), "")}
      ${opt("others", T("Information held by others"), T("Events you added to Google Calendar or another calendar are deleted there. MoneyCompass cannot delete what other services received."), "")}
    </div><div class="nw-ft"><button class="btn second" data-close>${esc(T("Close"))}</button></div>`, { width: 640, cls: "nw-win sc-win pv-win" });
  p.el.querySelector('[data-x="entries"]').onclick = async () => { p.close(); (await import("./dialogs.js")).openDelete(); };
  p.el.querySelector('[data-x="profile"]').onclick = async () => { if (await deleteProfileFlow(State.id)) { p.close(); (await import("./app.js")).App.rebuild(); } };
  p.el.querySelector('[data-x="all"]').onclick = () => { p.close(); openEraseAll(); };
}
/** Delete one profile after a clear question; optionally also its recovery copies. True when it was deleted. Used by Profile and Privacy & Data. */
export async function deleteProfileFlow(id) {
  const x = profiles().find(y => y.id === id); if (!x) return false;
  const copies = (await recoveryCopies()).filter(c => c.id === id).length;
  const ok = await new Promise(res => {
    const p = popup(`<div class="nw-hd"><span class="nw-hi dl-hi">🗑</span><div><h2>${esc(T("Delete profile?"))}</h2></div><button class="nw-x" data-close aria-label="Close">✕</button></div>
      <div class="sc-body pv-body"><p>${esc(T("All entries of \"{0}\" are deleted from this browser. A recovery copy of it is kept in this browser until you delete it.", x.name))}</p>
      <label class="check"><input type="checkbox" name="copies"><span>${esc(T("Also delete its recovery copies in this browser ({0} now, plus the one made on deleting)", copies))}</span></label>
      <p class="hint">${esc(T("Backup files outside the browser are not deleted. Save a backup first if you may need the data again."))}</p></div>
      <div class="nw-ft"><button class="btn second" data-close>${esc(T("Cancel"))}</button><button class="btn danger" data-go>${esc(T("Delete"))}</button></div>`, { width: 560, cls: "nw-win sc-win", onClose: () => res(null) });
    p.el.querySelector("[data-go]").onclick = () => { const c = p.el.querySelector('input[name="copies"]').checked; res({ copies: c }); p.close(); };
  });
  if (!ok) return false;
  if (!(await deleteProfile(id))) { toast(T("The profile could not be deleted. Nothing was changed."), "bad"); return false; }
  forgetBackup(id);
  if (ok.copies && !(await deleteRecoveryCopiesOf(id))) toast(T("The recovery copies could not be deleted. You can delete them in Profile & Security → Recovery copies."), "bad");
  toast(ok.copies ? T("Profile and its recovery copies deleted.") : T("Profile deleted. Its recovery copy stays in this browser until you delete it."));
  return true;
}
/** Delete ALL MoneyCompass data in this browser: scope shown, a backup offered, typed confirmation, refused while other MoneyCompass pages are open. */
export async function openEraseAll() {
  const list = profiles(), copies = (await recoveryCopies()).length, word = T("DELETE");
  const bk = backupInfo();
  const p = popup(`<div class="nw-hd"><span class="nw-hi dl-hi">⚠</span><div><h2>${esc(T("Delete all MoneyCompass data in this browser?"))}</h2><p class="nw-sub">${esc(T("This cannot be undone. MoneyCompass has no copy of your data."))}</p></div><button class="nw-x" data-close aria-label="Close">✕</button></div>
    <div class="sc-body pv-body">
      <p><b>${esc(T("Deleted in this browser:"))}</b></p>
      <ul class="pv-scope" data-scope>
        <li>${esc(T("{0} profile(s): {1}", list.length, list.map(x => x.name).join(", ")))}</li>
        <li>${esc(T("{0} recovery copies", copies))}</li>
        <li>${esc(T("All MoneyCompass settings of this browser: language, theme, interface, profile pictures, downloaded rates and prices"))}</li>
        ${license.current ? `<li>${esc(T("The licence key: you need to enter it again to use Pro"))}</li>` : ""}
        ${bk.status !== "off" ? `<li>${esc(T("The link to the automatic backup ({0}); the backup files themselves stay", bk.file || "–"))}</li>` : ""}
      </ul>
      <p><b>${esc(T("Not deleted:"))}</b> ${esc(T("backup files and other files you saved, events in other calendars, and the installed app itself (remove it in your browser or system settings)."))}</p>
      <div class="pv-opt"><div><b>${esc(T("Save a backup first"))}</b><p class="hint">${esc(T("Saves \"{0}\". For other profiles: open each one and save it.", currentName()))}</p></div><button type="button" class="btn main" data-x="backup">${ico("down")} ${esc(T("Save a backup…"))}</button></div>
      <label class="check"><input type="checkbox" name="appfiles"><span>${esc(T("Also delete the offline copy of the app (it is downloaded again the next time you open MoneyCompass online)"))}</span></label>
      <label class="check"><input type="checkbox" name="sure"><span>${esc(T("I understand that all MoneyCompass data in this browser is deleted for good"))}</span></label>
      <label class="field"><span>${esc(T("Type {0} to confirm", word))}</span><input type="text" name="word" autocomplete="off" spellcheck="false"></label>
    </div>
    <div class="nw-ft"><button class="btn second" data-close>${esc(T("Cancel"))}</button><button class="btn danger" data-go disabled>${esc(T("Delete everything"))}</button></div>`, { width: 640, cls: "nw-win sc-win pv-win" });
  const go = p.el.querySelector("[data-go]"), sure = p.el.querySelector('input[name="sure"]'), w = p.el.querySelector('input[name="word"]');
  const upd = () => { go.disabled = !(sure.checked && w.value.trim().toLocaleUpperCase() === word.toLocaleUpperCase()); };
  sure.onchange = upd; w.oninput = upd;
  p.el.querySelector('[data-x="backup"]').onclick = async () => (await import("./dialogs.js")).saveProfileFile();
  go.onclick = async () => {
    go.disabled = true;
    const r = await eraseAllLocalData({ appFiles: p.el.querySelector('input[name="appfiles"]').checked });
    if (!r.ok) {
      upd();
      await alertBox(T("Nothing was deleted"), r.error === "other-pages" ? T("MoneyCompass is open in {0} other tab(s) or window(s). Close them first: they could otherwise save their data again.", r.count) : T("The browser did not allow the deletion. Nothing was deleted."));
      return;
    }
    forgetFileKeys(); p.close();
    toast(T("All MoneyCompass data in this browser was deleted."));
    setTimeout(() => location.reload(), 900);
  };
}
