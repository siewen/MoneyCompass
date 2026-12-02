// Automatic backup (web app). Browsers don't let a website write files on their own, so the user picks the backup file once;
// after that MoneyCompass updates it by itself a few seconds after every change. The file is the normal profile file
// (encrypted when a file password is set), so "Load a profile…" restores it.
// Browsers without this (Firefox, Safari, phones) get a reminder to save the profile file instead.
// The file handle is kept in IndexedDB of this browser (it can't go into localStorage). Browsers show only the file name, never the folder.
//
// Isolation rules (MC-DATA-HF-01): every backup job is bound to the profile id it was started for. Its handle, data, password key and
// bookkeeping are all looked up by that id, never by "whichever profile is current now". Jobs of one profile run one after another
// (a queue per profile), and a job reads the profile's data when it is about to write, so an older job can't put older data over a newer file.
// Backup is available to every user (it is essential data protection, not a Pro feature).
import { T, State, store, fmtDate, markFileBase, profileExists, readStoredProfile, saveQuiet } from "./core.js";
import { esc, toast } from "./ui.js";
import { backupFileText } from "./crypt.js";
import { App } from "./app.js";

export const autoSupported = () => typeof window.showSaveFilePicker === "function" && window.isSecureContext;
const metaKey = id => "mc-backup:" + id, laterKey = id => "mc-backup-later:" + id;
const meta = (id = State.id) => { try { return JSON.parse(store.get(metaKey(id)) || "null"); } catch { return null; } };
const setMeta = (id, m) => m ? store.set(metaKey(id), JSON.stringify(m)) : store.remove(metaKey(id));

// ---------- IndexedDB: one store "handles", key = profile id ----------
function db() {
  return new Promise((res, rej) => {
    const r = indexedDB.open("moneycompass", 1);
    r.onupgradeneeded = () => r.result.createObjectStore("handles");
    r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
  });
}
async function idb(mode, fn) {
  const d = await db();
  return new Promise((res, rej) => { const t = d.transaction("handles", mode); const q = fn(t.objectStore("handles")); t.oncomplete = () => res(q?.result); t.onerror = () => rej(t.error); });
}
const getHandle = id => idb("readonly", s => s.get(id)).catch(() => null);
const putHandle = (id, h) => idb("readwrite", s => s.put(h, id));
const delHandle = id => idb("readwrite", s => s.delete(id)).catch(() => {});

// ---------- state, one entry per profile ----------
// status: off | on | paused (the browser wants permission again: needs the user) | error (the last write failed: MoneyCompass tries again by itself, a bounded number of times)
// fail:   { kind: "write" | "unavailable", count, at } while the last attempt failed; the time of the last GOOD backup is meta.at and is only ever set by a successful write
const live = new Map();
const OFF = { status: "off", fail: null };
const stateOf = id => live.get(id) || OFF;
let onChange = () => {};
const RETRY_AFTER = [30000, 120000, 600000];   // automatic retries after the 1st, 2nd and 3rd failure in a row; after that only a new change or the "Try again" button
/** Automatic backup of the current profile: { status, file, at (last successful backup), failure, failures }. */
export function backupInfo() { const id = State.id, s = stateOf(id), m = meta(id); return { status: s.status, file: m?.file || "", at: m?.at || "", failure: s.fail?.kind || "", failures: s.fail?.count || 0 }; }

async function refresh(id = State.id) {
  const m = meta(id);
  if (!m || !autoSupported()) { live.set(id, OFF); return; }
  const h = await getHandle(id);
  if (!h) { live.set(id, OFF); setMeta(id, null); return; }
  let perm; try { perm = await h.queryPermission({ mode: "readwrite" }); } catch { perm = "prompt"; }
  const fail = m.fail || null;
  live.set(id, perm !== "granted" ? { status: "paused", fail } : fail ? { status: "error", fail } : { status: "on", fail: null });
  if (perm === "granted" && fail) retryLater(id, fail.count);   // a failure that was still open when the app was closed: try again now
}

// ---------- one queue and one timer per profile ----------
const chains = new Map(), timers = new Map();
function enqueue(id, job) {
  const next = (chains.get(id) || Promise.resolve()).catch(() => {}).then(job);
  chains.set(id, next);
  next.catch(() => {}).finally(() => { if (chains.get(id) === next) chains.delete(id); });
  return next;
}
function schedule(id, ms) { clearTimeout(timers.get(id)); timers.set(id, setTimeout(() => { timers.delete(id); runBackup(id); }, ms)); }
const retryLater = (id, count) => { if (count >= 1 && count <= RETRY_AFTER.length) schedule(id, RETRY_AFTER[count - 1]); };

class Skip extends Error {}   // nothing to write for this profile (it is gone, or its data cannot be read): not a failure of the backup
/** The data of profile `id` right now: the live data when it is the current profile, otherwise what is stored (switching saves first). */
function snapshotOf(id) {
  if (State.id === id) return State.recovery ? null : State.data;
  const r = readStoredProfile(id); return r.kind === "ok" ? r.data : null;
}
/** Write one backup of profile `id` into handle `h`. createWritable() keeps the old file until close() succeeds, so a failed write leaves the previous backup in place. */
async function writeOnce(id, h) {
  if (!profileExists(id)) throw new Skip("the profile was deleted");
  const data = snapshotOf(id); if (!data) throw new Skip("the profile cannot be read");
  const text = await backupFileText(data, id);          // data, password key and id are fixed here, before any further await
  const w = await h.createWritable();
  try { await w.write(text); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
  if (!profileExists(id)) return;                        // deleted while writing: don't recreate its bookkeeping
  const n = new Date(), at = new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 19);  // local time
  setMeta(id, { file: h.name, at });
  if (State.id === id && !State.recovery) { State.data.Settings.LastProfileSaved = at; saveQuiet(); markFileBase(); }
}
function failureKind(e) {
  if (e?.name === "NotAllowedError" || e?.name === "SecurityError") return "permission";
  if (e?.name === "NotFoundError" || e?.name === "NoModificationAllowedError" || e?.name === "InvalidStateError") return "unavailable";
  return "write";
}
function noteFailure(id, e) {
  const kind = failureKind(e), count = (stateOf(id).fail?.count || 0) + 1, fail = { kind: kind === "permission" ? "write" : kind, count, at: new Date().toISOString() };
  if (kind === "permission") { live.set(id, { status: "paused", fail: null }); return; }   // the browser took the permission back: only the user can renew it
  live.set(id, { status: "error", fail });
  const m = meta(id); if (m) setMeta(id, { ...m, fail });   // survives a restart; m.at (the last good backup) stays as it was
  if (count === 1 && State.id === id) toast(T("The automatic backup could not be written. MoneyCompass will try again."), "bad");
  retryLater(id, count);
}
/** One backup of profile `id`. interactive = started by a click, so the browser may ask for permission. Returns "ok" | "paused" | "error" | "skipped" | "off". */
function runBackup(id, { interactive = false } = {}) {
  return enqueue(id, async () => {
    try {
      const h = await getHandle(id); if (!h) { live.set(id, OFF); return "off"; }
      const perm = interactive ? await h.requestPermission({ mode: "readwrite" }) : await h.queryPermission({ mode: "readwrite" });
      if (perm !== "granted") { live.set(id, { status: "paused", fail: stateOf(id).fail }); return "paused"; }
      await writeOnce(id, h);
      live.set(id, { status: "on", fail: null });
      return "ok";
    } catch (e) {
      if (e instanceof Skip) return "skipped";
      noteFailure(id, e); return stateOf(id).status === "paused" ? "paused" : "error";
    } finally { onChange(); }
  });
}

/** Pick the backup file (needs a click). True when the backup is on. */
export async function chooseBackupFile() {
  if (!autoSupported() || State.recovery) return false;
  const id = State.id, name = State.data.Settings.ProfileName || "profile";   // the profile the user is looking at when they click
  let h;
  try {
    h = await window.showSaveFilePicker({ suggestedName: `MoneyCompass-${name.replace(/[^\p{L}\p{N} _-]/gu, "")}-backup.mcbak`,
      startIn: "documents", types: [{ description: "MoneyCompass backup", accept: { "application/octet-stream": [".mcbak"] } }] });
  } catch { return false; }  // cancelled
  const ok = await enqueue(id, async () => {
    try { await writeOnce(id, h); await putHandle(id, h); live.set(id, { status: "on", fail: null }); store.remove(laterKey(id)); return true; }
    catch (e) { if (!(e instanceof Skip)) noteFailure(id, e); return false; }
  });
  onChange(); return ok;
}
/** Ask again for permission after a browser restart, or try again after a failure (needs a click). */
export async function resumeBackup() {
  if (State.recovery) return false;
  const id = State.id, h = await getHandle(id); if (!h) return chooseBackupFile();
  return (await runBackup(id, { interactive: true })) === "ok";
}
export async function stopBackup() { const id = State.id; clearTimeout(timers.get(id)); timers.delete(id); await delHandle(id); setMeta(id, null); live.set(id, OFF); onChange(); }
export function forgetBackup(id) { clearTimeout(timers.get(id)); timers.delete(id); live.delete(id); delHandle(id); store.remove(metaKey(id)); store.remove(laterKey(id)); }

/** Called after every save: the backup is written a few seconds later (several changes in a row = one write). */
export function backupSoon() {
  const id = State.id; if (!id || State.recovery) return;
  const s = stateOf(id);
  if (s.status !== "on" && s.status !== "error") return;   // off = not set up; paused = waiting for the user's permission
  schedule(id, (s.fail?.count || 0) >= RETRY_AFTER.length ? 60000 : 3000);   // many failures in a row: at most one attempt a minute
}

// ---------- the reminder bar (top of the page) ----------
const entries = () => { const d = State.data; return ["Expenses", "Received", "Income", "Holdings", "Loans", "Recurring", "Offers", "Goals"].reduce((n, k) => n + (Array.isArray(d[k]) ? d[k].length : 0), 0); };
const daysSince = iso => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : Infinity;
const later = () => { const l = store.get(laterKey(State.id)); return l && daysSince(l) < 7; };
const lastGood = b => b.at ? fmtDate(b.at) + " " + b.at.slice(11, 16) : T("none yet");

/** Text and buttons for the bar, or null when nothing is needed. */
function barContent(saveFile) {
  if (State.recovery) {
    const text = State.recovery.kind === "storage"
      ? T("The browser did not let MoneyCompass read its stored data. Saving is paused so that nothing is overwritten. Reload the page; if this continues, restart the browser.")
      : T("The saved data of this profile could not be read. Nothing was changed or overwritten, and saving is paused for this profile until you choose how to recover.");
    return { text: "⚠️ " + text, btn: T("Recover…"), act: async () => { App.openRecovery(); return false; } };
  }
  const b = backupInfo();
  // The backup is set up, but after a restart the browser asks once more for permission to write the file.
  // In its question, "Allow on every visit" makes this permanent (Chrome and Edge, installed app).
  if (b.status === "paused") return { text: "🛡️ " + T("Automatic backup is on, but your browser needs your permission again after a restart. Click Allow and choose \"Allow on every visit\" – then it won't ask again."), btn: T("Allow"), act: resumeBackup };
  if (b.status === "error") {
    const text = b.failure === "unavailable"
      ? T("The backup file cannot be reached. It may have been moved or deleted, or its drive is disconnected. Your last successful backup: {0}.", lastGood(b))
      : T("The automatic backup could not be written. Your last successful backup: {0}.", lastGood(b));
    return { text: "⚠️ " + text, btn: T("Try again"), act: resumeBackup, alt: { btn: T("Choose the file again"), act: chooseBackupFile } };
  }
  if (b.status === "on" || later() || entries() < 10) return null;
  if (autoSupported()) return { text: "🛡️ " + T("Protect your data: keep an automatic backup on this computer."), btn: T("Choose where to keep it"), act: chooseBackupFile };
  const last = State.data.Settings.LastProfileSaved, d = daysSince(last);
  if (d < 14) return null;
  return { text: "🛡️ " + (last ? T("Last backup: {0} days ago.", d) : T("No backup yet: clearing the browser data would delete your entries.")), btn: T("Save now"), act: saveFile };
}
export function drawBackupBar(saveFile) {
  const el = document.getElementById("backup-bar"); if (!el) return;
  const c = barContent(saveFile);
  el.hidden = !c; if (!c) { el.innerHTML = ""; return; }
  const status = backupInfo().status;
  el.innerHTML = `<span>${esc(c.text)}</span><button class="btn main small" data-bk="go">${esc(c.btn)}</button>${c.alt ? `<button class="btn second small" data-bk="alt">${esc(c.alt.btn)}</button>` : ""}${status === "off" && !State.recovery ? `<button class="btn second small" data-bk="later">${esc(T("Later"))}</button>` : ""}`;
  el.querySelector('[data-bk="go"]').onclick = async () => { const ok = await c.act(); if (ok && backupInfo().status === "on") toast(T("Automatic backup is on: {0}", backupInfo().file), "good"); drawBackupBar(saveFile); };
  el.querySelector('[data-bk="alt"]')?.addEventListener("click", async () => { const ok = await c.alt.act(); if (ok && backupInfo().status === "on") toast(T("Automatic backup is on: {0}", backupInfo().file), "good"); drawBackupBar(saveFile); });
  el.querySelector('[data-bk="later"]')?.addEventListener("click", () => { store.set(laterKey(State.id), new Date().toISOString()); drawBackupBar(saveFile); });
}

/** Start: ask the browser to keep our data, read the backup state, and redraw the bar when it changes. */
export async function startBackup(redraw) {
  onChange = redraw;
  try { if (navigator.storage?.persist && !(await navigator.storage.persisted())) await navigator.storage.persist(); } catch { /* not supported */ }
  await refresh(); onChange();
  window.addEventListener("mc-saved", backupSoon);
  // Permission can come back while the app is open (e.g. granted in the browser's site settings): check again when the window gets focus
  window.addEventListener("focus", async () => { if (stateOf(State.id).status !== "paused") return; await refresh(); if (stateOf(State.id).status === "on") { onChange(); backupSoon(); } });
}
/** After switching profile: read the state of the profile that is now current. Backups already under way for other profiles carry on for their own profile. */
export async function backupProfileChanged() { await refresh(); onChange(); }

/** One line for the profile panel and Settings. */
export function backupLine() {
  const b = backupInfo();
  if (b.status === "on") return T("Automatic backup: on · file {0} · last saved {1}", b.file, fmtDate(b.at) + " " + b.at.slice(11, 16));
  if (b.status === "paused") return T("Automatic backup: on, waiting for the browser's permission · file {0}", b.file);
  if (b.status === "error") return T("Automatic backup: could not write file {0}", b.file) + " · " + T("last successful backup: {0}", lastGood(b));
  return autoSupported() ? T("Automatic backup: off") : T("Automatic backup is not possible in this browser (use Chrome or Edge on a computer). Save your profile regularly.");
}
