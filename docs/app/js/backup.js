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
// MC-TECH-01 (DATA-009): where the browser can open a FOLDER (showDirectoryPicker), the backup is kept as GENERATIONS in a folder the user chooses: every
// backup is a new file, read back and checked before anything older is removed, and the newest KEEP_DEFAULT (7) generations of each profile are kept
// (7: a week of daily changes, or the last seven sessions, at a few hundred KB each; adjustable from KEEP_MIN to KEEP_MAX). Only files that are
// recognisably this profile's MoneyCompass generations (name AND content mark) are ever removed; never the only valid one, never anything else.
// A setup from an earlier version (one file, replaced after every change) keeps working as it is; the user can move to a folder at any time and the
// old file is never moved, renamed or deleted. A password-protected backup is never overwritten by, or pruned in favour of, an unprotected one.
// Review corrections (Rev2): a failed look-up of the file handle is not the same as "no handle" and never erases the settings; a file that
// another profile already uses is refused (isSameEntry); turning the backup off or deleting the profile cancels what is still pending.
import { T, State, store, fmtDate, markFileBase, profileExists, readStoredProfile, saveQuiet } from "./core.js";
import { esc, toast } from "./ui.js";
import { backupFileText, needsFilePassword, fileProtectionProblem, fileProtected, fileFormat, markProblem, profileTag, MARK, MAX_FILE_BYTES } from "./crypt.js";
import { App } from "./app.js";
import { run } from "./db.js";

/** Can this browser keep an automatic backup at all (a file or a folder chosen by the user)? */
export const autoSupported = () => (typeof window.showSaveFilePicker === "function" || typeof window.showDirectoryPicker === "function") && window.isSecureContext;
/** Can it keep generations in a folder (MC-TECH-01, DATA-009)? Chrome and Edge on a computer; verified in Chromium only. */
export const folderSupported = () => typeof window.showDirectoryPicker === "function" && window.isSecureContext;
export const KEEP_DEFAULT = 7, KEEP_MIN = 2, KEEP_MAX = 30;
const metaKey = id => "mc-backup:" + id, laterKey = id => "mc-backup-later:" + id;
/** The bookkeeping of a profile's backup, told apart: "none" (genuinely absent), "ok", "damaged" (stored but unreadable) or "unavailable" (the browser did not answer). */
function metaRead(id) {
  const r = store.read(metaKey(id));
  if (!r.ok) return { state: "unavailable" };
  if (r.value === null || r.value === undefined) return { state: "none" };
  let m = null; try { m = JSON.parse(r.value); } catch { /* damaged */ }
  return m && typeof m === "object" && !Array.isArray(m) && typeof m.file === "string" ? { state: "ok", m } : { state: "damaged" };
}
const meta = (id = State.id) => metaRead(id).m || null;
const keepOf = id => { const k = meta(id)?.keep; return Number.isInteger(k) && k >= KEEP_MIN && k <= KEEP_MAX ? k : KEEP_DEFAULT; };
/** Store (or, with null, remove) the bookkeeping of a profile's backup. True when it was stored as given. */
const setMeta = (id, m) => { if (!m) { store.remove(metaKey(id)); return true; } const t = JSON.stringify(m); return store.set(metaKey(id), t) && store.get(metaKey(id)) === t; };

// ---------- IndexedDB: the store "handles" of the one MoneyCompass database (db.js), key = profile id ----------
// (MC-DATA-01: this used to open the database itself at version 1, which fails once the database is at version 2)
async function idb(mode, fn) {
  const r = await run(["handles"], mode, t => { const q = fn(t.objectStore("handles")); return () => q?.result; });
  if (!r.ok) throw r.error || new Error("IndexedDB transaction failed: " + (r.reason || ""));
  return r.value;
}
/** The stored link to the backup file of a profile: { ok: true, handle } (handle null: the store answered and holds none) or { ok: false } (the store did not answer). */
const lookupHandle = id => idb("readonly", s => s.get(id)).then(h => ({ ok: true, handle: h || null }), error => ({ ok: false, handle: null, error }));
const putHandle = (id, h) => idb("readwrite", s => s.put(h, id));
const delHandle = id => idb("readwrite", s => s.delete(id)).then(() => true, () => false);
/** Every stored link: [{ id, handle }]. Rejects when the store does not answer. */
async function allHandles() {
  const r = await run(["handles"], "readonly", t => {
    const out = [], q = t.objectStore("handles").openCursor();
    q.onsuccess = () => { const c = q.result; if (c) { out.push({ id: c.key, handle: c.value }); c.continue(); } };
    return () => out;
  });
  if (!r.ok) throw r.error || new Error("IndexedDB transaction failed");
  return r.value;
}

// ---------- state, one entry per profile ----------
// status: off | on | paused (the browser wants permission again: needs the user) | error (the last write failed: MoneyCompass tries again by itself, a bounded number of times)
// fail:   { kind: "write" | "unavailable" | "handlestore" | "nohandle" | "shared", count, at } while the last attempt failed; the time of the last GOOD backup is meta.at and is only ever set by a successful write
// at:     the time of the last good backup known in memory (it is right even when the bookkeeping could not be stored)
const live = new Map();
const OFF = { status: "off", fail: null };
const stateOf = id => live.get(id) || OFF;
let onChange = () => {};
const RETRY_AFTER = [30000, 120000, 600000];   // automatic retries after the 1st, 2nd and 3rd failure in a row; after that only a new change or the "Try again" button
/** Automatic backup of the current profile: { status, file, at (last successful backup), failure, failures }. */
export function backupInfo() {
  const id = State.id, s = stateOf(id), m = meta(id), at = s.at && (!m?.at || s.at > m.at) ? s.at : (m?.at || "");
  return { status: s.status, file: m?.file || "", at, failure: s.fail?.kind || "", failures: s.fail?.count || 0, why: s.why || "",
    mode: m?.mode || (m ? "file" : ""), keep: keepOf(id), last: m?.last || "", protected: fileProtected(id) };
}

// What can go wrong besides the file itself
class Skip extends Error {}          // nothing to write for this profile (it is gone, or its data cannot be read): not a failure of the backup
class StoreFailed extends Error {}   // the browser's store of file handles (IndexedDB) did not answer: the settings are unknown, not gone
class NoHandle extends Error {}      // the store answered: it holds no link to a backup file for this profile
class Shared extends Error { constructor(other) { super("shared"); this.other = other; } }   // another profile uses the same file: { id, unverified }
class NeedsPassword extends Error {}  // the profile is protected and its file password was not entered in this session (MC-DATA-01, DATA-008): never written unprotected
class LooksEmpty extends Error {}
class Downgrade extends Error {}      // the older one-file setup: the file holds a password-protected backup and the profile has no password now (MC-TECH-01)
class VerifyFailed extends Error {}   // a new generation did not read back exactly as written (MC-TECH-01, DATA-009)     // the profile is empty but its last backup was not: an empty state is not written over a good backup (MC-DATA-01, DATA-009)

async function refresh(id = State.id) {
  const mr = metaRead(id);
  if (!autoSupported()) { live.set(id, OFF); return; }
  // MC-TECH-01: bookkeeping that exists but cannot be read is NOT "the backup is off": it is reported, nothing is deleted, and the user chooses again
  if (mr.state === "damaged" || mr.state === "unavailable") { live.set(id, { status: "error", fail: { kind: "meta", count: 1, at: new Date().toISOString() }, why: mr.state }); return; }
  const m = mr.m;
  if (!m) { live.set(id, OFF); return; }
  const look = await lookupHandle(id);
  if (!look.ok) { noteFailure(id, new StoreFailed()); return; }       // the settings stay as they are; the status says that they could not be checked
  if (!look.handle) { noteFailure(id, new NoHandle()); return; }      // the backup is not working without its file: say so (and keep what is known)
  const h = look.handle;
  let perm; try { perm = await h.queryPermission({ mode: "readwrite" }); } catch { perm = "prompt"; }
  const fail = m.fail || null;
  if (perm === "granted" && needsFilePassword(id)) { live.set(id, { status: "paused", fail, why: fileProtectionProblem(id) ? "protection" : "password" }); return; }
  if (perm === "granted" && m.paused === "downgrade" && !fileProtected(id)) { live.set(id, { status: "paused", fail, why: "downgrade" }); return; }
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
// Turning the backup off, or deleting the profile, ends what is still pending: a job remembers the generation it was started in and gives up when it changed.
const epochs = new Map(), epochOf = id => epochs.get(id) || 0, endPending = id => { epochs.set(id, epochOf(id) + 1); clearTimeout(timers.get(id)); timers.delete(id); };

/** The data of profile `id` right now: the live data when it is the current profile, otherwise what is stored (switching saves first). */
async function snapshotOf(id) {
  if (State.id === id) return State.recovery ? null : State.data;
  const r = await readStoredProfile(id); return r.kind === "ok" ? r.data : null;
}
/** Does another profile use the same file? null, or { id, unverified }. Two files with the same NAME are different files; only the same entry counts.
 *  When the comparison itself fails, the same name is taken as "possibly the same" and refused (a different name cannot be the same file). */
async function sharedWith(id, h) {
  let all; try { all = await allHandles(); } catch { throw new StoreFailed(); }
  for (const o of all) {
    if (o.id === id || !o.handle) continue;
    if (!profileExists(o.id) && (await readStoredProfile(o.id)).kind === "missing") continue;   // a profile created in another window counts too; only a deleted one does not
    try { if (await h.isSameEntry(o.handle)) return { id: o.id, unverified: false }; }
    catch { if (o.handle.name === h.name) return { id: o.id, unverified: true }; }
  }
  return null;
}
const stamp = () => { const n = new Date(); return new Date(n.getTime() - n.getTimezoneOffset() * 60000).toISOString().slice(0, 19); };   // local time
/** After a good backup: the time goes into the profile's data too (the "last saved" note and the unsaved-changes check). */
function markSaved(id, at) { if (State.id === id && !State.recovery) { State.data.Settings.LastProfileSaved = at; saveQuiet(); markFileBase(); } }
/**
 * Write one backup of profile `id` into handle `h`. createWritable() keeps the old file until close() succeeds, so a failed write leaves the previous backup in place.
 * Returns the time of the backup, or null when it no longer applies (the profile was deleted, or the backup was turned off meanwhile: no bookkeeping is made then).
 * `bookkeeping: false` leaves the bookkeeping to the caller (setting up the file: the settings change only when everything worked).
 */
async function writeOnce(id, h, { stale = () => false, bookkeeping = true, allowEmpty = false, out = {} } = {}) {
  if (!profileExists(id)) throw new Skip("the profile was deleted");
  const folder = h.kind === "directory";
  // never write into a FILE another profile backs up to (a folder may be shared: every generation's name carries its profile's tag)
  if (!folder) { const other = await sharedWith(id, h); if (other) throw new Shared(other); }
  const data = await snapshotOf(id); if (!data) throw new Skip("the profile cannot be read");
  const count = reminderEntries(data), before = meta(id);
  if (count === 0 && before?.n > 0 && !allowEmpty) throw new LooksEmpty();
  const created = new Date().toISOString(), gen = folder ? randomHex(8) : undefined, protectedNow = fileProtected(id);
  const text = await backupFileText(data, id, { kind: folder ? "generation" : "single", created, gen });   // data, password key and id are fixed here, before any further await
  if (text === null) throw new NeedsPassword();
  if (stale()) throw new Skip("the backup was turned off");
  let name = h.name;
  if (folder) { name = await writeGeneration(id, h, text, created, gen, protectedNow, stale); if (name === null) return null; }
  else {
    if (!protectedNow && await holdsProtected(h)) throw new Downgrade();   // a password-protected backup is never replaced by an unprotected one
    const w = await h.createWritable();
    if (stale()) { try { await w.abort(); } catch { /* nothing to undo */ } throw new Skip("the backup was turned off"); }
    try { await w.write(text); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
  }
  if (!profileExists(id) || stale()) return null;        // deleted or turned off while writing: don't recreate its bookkeeping
  const at = stamp(); out.name = name;                      // (the caller that keeps the bookkeeping itself records the written name too)
  if (bookkeeping) { const m = meta(id) || {}; setMeta(id, { ...m, file: h.name, mode: folder ? "folder" : "file", at, n: count, last: name, paused: undefined, fail: undefined }); markSaved(id, at); }   // (when only the bookkeeping cannot be stored, the file IS written: the in-memory state says so)
  return at;
}
const randomHex = n => [...crypto.getRandomValues(new Uint8Array(n))].map(b => b.toString(16).padStart(2, "0")).join("");
/** The single backup file holds a password-protected backup (current or earlier format). An unreadable file is not a usable backup: false. */
async function holdsProtected(h) {
  try { const f = await h.getFile(); if (!f.size || f.size > MAX_FILE_BYTES) return false; const x = JSON.parse(await f.text()); const k = fileFormat(x).format; return k === "v2-password" || k === "legacy-password"; }
  catch { return false; }
}

// ---------- generations in a folder (MC-TECH-01, DATA-009) ----------
// Name: MoneyCompass-backup-<profile tag>-<UTC time to the millisecond>-<16 hex random>.mcbak. The tag is a short piece of the profile id (no name, nothing personal);
// time + 64 random bits make two generations collide practically never, also when two windows write in the same second.
const GEN_RE = /^MoneyCompass-backup-([0-9a-z]{1,12})-(\d{8}T\d{9}Z)-([0-9a-f]{16})\.mcbak$/;
export const generationName = (id, created, gen) => `MoneyCompass-backup-${profileTag(id)}-${created.slice(0, 23).replace(/[-:.]/g, "")}Z-${gen}.mcbak`;
/** Under one browser-wide lock per profile (where Web Locks exist), so that two windows never prune each other's new generation. */
const genLock = (id, fn) => { try { if (globalThis.navigator?.locks?.request) return navigator.locks.request("mc-backup-gen:" + profileTag(id), fn); } catch { /* no Web Locks */ } return fn(); };
/** Write one generation, read it back, then prune. The name of the new generation, or null when the backup was turned off meanwhile. */
function writeGeneration(id, dir, text, created, gen, protectedNow, stale) {
  return genLock(id, async () => {
    const name = generationName(id, created, gen);
    const fh = await dir.getFileHandle(name, { create: true });
    try {
      const w = await fh.createWritable();
      try { await w.write(text); await w.close(); } catch (e) { try { await w.abort(); } catch { /* already closed */ } throw e; }
      const back = await (await fh.getFile()).text();
      if (back !== text) throw new VerifyFailed();
    } catch (e) { try { await dir.removeEntry(name); } catch { /* it may not exist */ } throw e; }   // only the file this attempt created itself
    if (stale()) return null;                                   // turned off meanwhile: the new generation stays (it is valid), nothing is pruned
    await prune(id, dir, name, protectedNow).catch(() => {});   // a failed clean-up never turns a good backup into a failure
    return name;
  });
}
/** This profile's generations in the folder, newest first, each checked by name AND content: [{ name, h, protection }]. Unrecognisable files are left out. */
export async function generations(id, dir) {
  const tag = profileTag(id), out = [];
  for await (const [name, h] of dir.entries()) {
    const m = GEN_RE.exec(name); if (!m || m[1] !== tag || h.kind !== "file") continue;
    let mark = null;
    try { const f = await h.getFile(); if (f.size && f.size <= MAX_FILE_BYTES) mark = JSON.parse(await f.text())?.[MARK]; } catch { /* unreadable: not recognised */ }
    if (markProblem(mark) || mark.kind !== "generation" || mark.gen !== m[3] || mark.profile !== tag) continue;
    out.push({ name, h, stamp: m[2], protection: mark.protection });
  }
  return out.sort((a, b) => b.stamp.localeCompare(a.stamp) || b.name.localeCompare(a.name));
}
/** Keep the newest keepOf(id) generations. Nothing is removed unless the new one is among the recognised ones. An unprotected new generation never
 *  removes a password-protected one (they are counted and pruned only among themselves). */
async function prune(id, dir, newest, protectedNow) {
  const all = await generations(id, dir);
  if (!all.some(g => g.name === newest)) return;
  const pool = protectedNow ? all : all.filter(g => g.protection === "none");
  for (const g of pool.slice(keepOf(id))) if (g.name !== newest) await dir.removeEntry(g.name);
}
function failureKind(e) {
  if (e instanceof Shared) return "shared";
  if (e instanceof StoreFailed) return "handlestore";
  if (e instanceof NoHandle) return "nohandle";
  if (e instanceof VerifyFailed) return "verify";
  if (e?.name === "NotAllowedError" || e?.name === "SecurityError") return "permission";
  if (e?.name === "NotFoundError" || e?.name === "NoModificationAllowedError" || e?.name === "InvalidStateError") return "unavailable";
  return "write";
}
/** What the user is told about a failure (the bar and the first toast). {0} is the time of the last good backup. */
function failureText(kind, last) {
  if (kind === "unavailable") return T("The backup file cannot be reached. It may have been moved or deleted, or its drive is disconnected. Your last successful backup: {0}.", last);
  if (kind === "shared") return T("The backup file is also the backup file of another profile, so nothing is written to it. Choose a different file for this profile. Your last successful backup: {0}.", last);
  if (kind === "handlestore") return T("MoneyCompass could not reach the place in this browser where it keeps the link to your backup file. Your backup settings were kept and it will try again. Your last successful backup: {0}.", last);
  if (kind === "verify") return T("A new backup could not be checked after it was written, so it was removed and no older backup was deleted. MoneyCompass will try again. Your last successful backup: {0}.", last);
  if (kind === "meta") return T("The settings of the automatic backup stored in this browser cannot be read, so the backup is paused. Nothing was deleted. Choose the backup folder or file again to continue. Your last successful backup: {0}.", last);
  if (kind === "nohandle") return T("MoneyCompass no longer has the link to your backup file. Choose the file again to turn the automatic backup back on. Your last successful backup: {0}.", last);
  return T("The automatic backup could not be written. Your last successful backup: {0}.", last);
}
function noteFailure(id, e) {
  const kind = failureKind(e), prev = stateOf(id), count = (prev.fail?.count || 0) + 1, fail = { kind: kind === "permission" ? "write" : kind, count, at: new Date().toISOString() };
  if (kind === "permission") { live.set(id, { status: "paused", fail: null, at: prev.at }); return; }   // the browser took the permission back: only the user can renew it
  live.set(id, { status: "error", fail, at: prev.at });
  const m = meta(id); if (m) setMeta(id, { ...m, fail });   // survives a restart; m.at (the last good backup) stays as it was
  if (count === 1 && State.id === id) toast(["shared", "handlestore", "nohandle"].includes(kind) ? failureText(kind, lastGood({ at: m?.at })) : T("The automatic backup could not be written. MoneyCompass will try again."), "bad");
  if (kind !== "nohandle") retryLater(id, count);           // without its file link only the user can help
}
/** One backup of profile `id`. interactive = started by a click, so the browser may ask for permission. Returns "ok" | "paused" | "error" | "skipped" | "off". */
function runBackup(id, { interactive = false } = {}) {
  const gen = epochOf(id), stale = () => epochOf(id) !== gen;
  return enqueue(id, async () => {
    try {
      if (stale()) return "off";
      const look = await lookupHandle(id);
      if (stale()) return "off";
      if (!look.ok) throw new StoreFailed();
      if (!look.handle) throw new NoHandle();
      const h = look.handle;
      const perm = interactive ? await h.requestPermission({ mode: "readwrite" }) : await h.queryPermission({ mode: "readwrite" });
      if (stale()) return "off";
      if (perm !== "granted") { live.set(id, { status: "paused", fail: stateOf(id).fail, at: stateOf(id).at }); return "paused"; }
      const at = await writeOnce(id, h, { stale });
      if (stale() || at === null) return "off";
      live.set(id, { status: "on", fail: null, at });
      return "ok";
    } catch (e) {
      if (e instanceof Skip) return "skipped";
      if (stale()) return "off";
      if (e instanceof NeedsPassword) { live.set(id, { status: "paused", fail: stateOf(id).fail, at: stateOf(id).at, why: fileProtectionProblem(id) ? "protection" : "password" }); return "paused"; }
      if (e instanceof LooksEmpty) { live.set(id, { status: "paused", fail: stateOf(id).fail, at: stateOf(id).at, why: "empty" }); return "paused"; }
      if (e instanceof Downgrade) { live.set(id, { status: "paused", fail: stateOf(id).fail, at: stateOf(id).at, why: "downgrade" }); const m = meta(id); if (m) setMeta(id, { ...m, paused: "downgrade" }); return "paused"; }
      noteFailure(id, e); return stateOf(id).status === "paused" ? "paused" : "error";
    } finally { onChange(); }
  });
}

/** The text for "this file is used by another profile" (the user picked it, or an older setup already shared it). */
async function sharedRefusal(other) {
  const r = await readStoredProfile(other.id), name = r.kind === "ok" ? (r.data.Settings.ProfileName || "") : "";
  return other.unverified
    ? T("MoneyCompass could not check whether this file is already the backup file of another profile, so it was not used. Choose a different file for this profile.")
    : T("This file is already the backup file of the profile \"{0}\". Choose a different file for this profile, so that neither backup overwrites the other.", name || T("another profile"));
}
/** Setting up a backup file in two windows at the same moment: the check "is this file another profile's?" and storing the link happen under one
 *  browser-wide lock where the browser offers Web Locks (MC-DATA-01). Without it, the check is repeated after the link was stored (see below). */
const destLock = fn => { try { if (globalThis.navigator?.locks?.request) return navigator.locks.request("mc-backup-dest", fn); } catch { /* no Web Locks */ } return fn(); };
/** Pick the backup file (needs a click): the one-file setup of earlier versions, kept for browsers that cannot open a folder and for existing setups.
 *  True when the backup is on. Nothing changes unless the file, the link to it and the bookkeeping were all stored. */
export async function chooseBackupFile() {
  if (typeof window.showSaveFilePicker !== "function" || !window.isSecureContext || State.recovery) return false;
  const id = State.id, name = State.data.Settings.ProfileName || "profile";   // the profile the user is looking at when they click
  let h;
  try {
    h = await window.showSaveFilePicker({ suggestedName: `MoneyCompass-${name.replace(/[^\p{L}\p{N} _-]/gu, "")}-backup.mcbak`,
      startIn: "documents", types: [{ description: "MoneyCompass backup", accept: { "application/octet-stream": [".mcbak"] } }] });
  } catch { return false; }  // cancelled
  return setUp(id, h);
}
/** Pick the backup FOLDER (needs a click; MC-TECH-01, DATA-009): every backup becomes a new generation in it. True when the backup is on.
 *  A file used before stays where it is, untouched (never moved, renamed or deleted). */
export async function chooseBackupFolder() {
  if (!folderSupported() || State.recovery) return false;
  const id = State.id;
  let dir;
  try { dir = await window.showDirectoryPicker({ id: "mc-backup", mode: "readwrite", startIn: "documents" }); } catch { return false; }  // cancelled
  return setUp(id, dir);
}
/** How many generations to keep for the current profile (KEEP_MIN…KEEP_MAX). True when stored. */
export function setKeep(n) {
  const id = State.id, m = meta(id); n = Math.round(+n);
  if (!m || !(n >= KEEP_MIN && n <= KEEP_MAX)) return false;
  return setMeta(id, { ...m, keep: n });
}
/** The best way to set up the backup in this browser: a folder where possible, otherwise one file. */
export const chooseBackup = () => folderSupported() ? chooseBackupFolder() : chooseBackupFile();
async function setUp(id, h) {
  const folder = h.kind === "directory";
  const ok = await enqueue(id, () => destLock(async () => {
    const gen = epochOf(id), stale = () => epochOf(id) !== gen;
    const before = await lookupHandle(id);                  // what is set up now, so that a setup that fails halfway can put it back
    if (!before.ok) { toast(failureText("handlestore", lastGood({ at: meta(id)?.at })), "bad"); return false; }
    try {
      const out = {}, at = await writeOnce(id, h, { stale, bookkeeping: false, allowEmpty: true, out });
      if (at === null) return false;
      try { await putHandle(id, h); } catch { throw new StoreFailed(); }
      const late = folder ? null : await sharedWith(id, h).catch(() => null);   // another window linked the same file meanwhile (possible only without Web Locks)
      if (late) { if (before.handle) await putHandle(id, before.handle).catch(() => {}); else await delHandle(id).catch(() => {}); throw new Shared(late); }
      const keep = meta(id)?.keep;
      if (!setMeta(id, { file: h.name, mode: folder ? "folder" : "file", at, last: out.name, n: reminderEntries(await snapshotOf(id) || {}), ...(Number.isInteger(keep) ? { keep } : {}) })) {   // the link was stored but the settings were not: undo the link
        if (before.handle) await putHandle(id, before.handle).catch(() => {}); else await delHandle(id);
        throw new Error("the backup settings could not be stored");
      }
      markSaved(id, at);
      live.set(id, { status: "on", fail: null, at }); store.remove(laterKey(id)); return true;
    } catch (e) {
      if (e instanceof Shared) { toast(await sharedRefusal(e.other), "bad"); return false; }   // refused: nothing was changed, nothing is reported as failed
      if (e instanceof Downgrade) { toast(T("This file holds a password-protected backup and this profile has no file password, so it was not overwritten. Choose a backup folder or another file, or set the file password again."), "bad"); return false; }
      if (e instanceof NeedsPassword) { toast(T("Enter the file password first: protected backups are never written without it."), "bad"); return false; }
      if (!(e instanceof Skip)) noteFailure(id, e);
      return false;
    }
  }));
  onChange(); return ok;
}
/** Ask again for permission after a browser restart, or try again after a failure (needs a click). */
export async function resumeBackup() {
  if (State.recovery) return false;
  const id = State.id, look = await lookupHandle(id);
  if (look.ok && !look.handle) return chooseBackupFile();        // the store answered: there is no link any more, so the file has to be chosen again
  return (await runBackup(id, { interactive: true })) === "ok";   // (a store that does not answer is reported by the attempt itself)
}
export async function stopBackup() {
  const id = State.id; endPending(id);                            // what is queued or under way for this profile gives up
  live.set(id, OFF); setMeta(id, null); await delHandle(id); onChange();
}
export function forgetBackup(id) { endPending(id); live.delete(id); delHandle(id); store.remove(metaKey(id)); store.remove(laterKey(id)); }

/** Called after every save: the backup is written a few seconds later (several changes in a row = one write). */
export function backupSoon(id = State.id) {
  if (!id || (id === State.id && State.recovery)) return;
  const s = stateOf(id);
  // a pause for the file password ends when it was entered; a pause for an empty profile ends when the profile has entries again
  const resumable = s.status === "paused" && (((s.why === "password" || s.why === "protection") && !needsFilePassword(id)) || (s.why === "empty" && id === State.id && reminderEntries() > 0)
    || (s.why === "downgrade" && fileProtected(id) && !needsFilePassword(id)));
  if (s.status !== "on" && s.status !== "error" && !resumable) return;   // off = not set up; paused = waiting for the user's permission
  if (s.fail?.kind === "nohandle" || s.fail?.kind === "meta") return;   // nothing to write into until the file or folder is chosen again
  schedule(id, (s.fail?.count || 0) >= RETRY_AFTER.length ? 60000 : 3000);   // many failures in a row: at most one attempt a minute
}

// ---------- the reminder bar (top of the page) ----------
/** How many entries the reminder counts (exported for the regression test of DATA-012: the collection is "Incomes", not "Income"). */
export const reminderEntries = (d = State.data) => ["Expenses", "Received", "Incomes", "Holdings", "Loans", "Recurring", "Offers", "Goals"].reduce((n, k) => n + (Array.isArray(d[k]) ? d[k].length : 0), 0);
const entries = () => reminderEntries();
const daysSince = iso => iso ? Math.floor((Date.now() - new Date(iso).getTime()) / 86400000) : Infinity;
const later = () => { const l = store.get(laterKey(State.id)); return l && daysSince(l) < 7; };
const lastGood = b => b.at ? fmtDate(b.at) + " " + b.at.slice(11, 16) : T("none yet");

/** Text and buttons for the bar, or null when nothing is needed. */
function barContent(saveFile) {
  if (State.recovery) {
    const text = State.recovery.kind === "storage"
      ? T("The browser did not let MoneyCompass read its stored data. Saving is paused so that nothing is overwritten. Reload the page; if this continues, restart the browser.")
      : State.recovery.kind === "stale" ? T("This profile has stored data that this window did not load (it could not be read when the window opened, or another window changed it). Nothing was overwritten, and saving is paused. Reload the page to continue with the stored data.")
      : T("The saved data of this profile could not be read. Nothing was changed or overwritten, and saving is paused for this profile until you choose how to recover.");
    return { text: "⚠️ " + text, btn: T("Recover…"), act: async () => { App.openRecovery(); return false; } };
  }
  const b = backupInfo();
  // The backup is set up, but after a restart the browser asks once more for permission to write the file.
  // In its question, "Allow on every visit" makes this permanent (Chrome and Edge, installed app).
  if (b.status === "paused" && b.why === "password") return { text: "🔒 " + T("Backup protection requires your password. The automatic backup is paused until you enter it (MoneyCompass keeps it only until you close it)."), btn: T("Enter password…"), act: async () => (await App.askFilePassword?.()) && resumeBackup() };
  if (b.status === "paused" && b.why === "protection") return { text: "🔒 " + T("The password check stored in this browser for this profile cannot be read, so protected files and the automatic backup are paused: nothing is written without your password protection. Set the file password again (Change password…) to continue."), btn: T("Settings"), act: () => App.openOptions?.() };
  if (b.status === "paused" && b.why === "empty") return { text: "⚠️ " + T("This profile is empty, but its backup file holds entries. The backup was not overwritten. If you really want to back up the empty profile, choose the file again."), btn: T("Choose the file again"), act: chooseAgain };
  if (b.status === "paused" && b.why === "downgrade") return { text: "🔒 " + T("Your backup file is protected with a password, but this profile has no file password now, so the automatic backup did not overwrite it with an unprotected copy. Set the file password again, or choose a backup folder (the protected file stays as it is)."), btn: folderSupported() ? T("Choose a backup folder") : T("Choose another file"), act: chooseBackup };
  if (b.status === "paused") return { text: "🛡️ " + T("Automatic backup is on, but your browser needs your permission again after a restart. Click Allow and choose \"Allow on every visit\" – then it won't ask again."), btn: T("Allow"), act: resumeBackup };
  if (b.status === "error" && b.failure === "meta") return { text: "⚠️ " + failureText(b.failure, lastGood(b)), btn: folderSupported() ? T("Choose a backup folder") : T("Choose the file again"), act: chooseBackup };
  if (b.status === "error") return { text: "⚠️ " + failureText(b.failure, lastGood(b)), btn: T("Try again"), act: resumeBackup, alt: { btn: b.mode === "folder" ? T("Choose the folder again") : T("Choose the file again"), act: chooseAgain } };
  if (b.status === "on" || later() || entries() < 10) return null;
  if (autoSupported()) return { text: "🛡️ " + T("Protect your data: keep an automatic backup on this computer."), btn: T("Choose where to keep it"), act: async () => (await App.backupChoice?.()) !== false && chooseBackup(), ...(fileProtected() ? {} : { alt: { btn: T("Protect backups with a password"), act: async () => { await App.protectFiles?.(); return false; } } }) };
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
  window.addEventListener("mc-saved", () => backupSoon());
  window.addEventListener("mc-filekey", e => backupSoon(e.detail?.id));   // the file password was set or removed: the backup file has to be written again with the new protection
  // Permission can come back while the app is open (e.g. granted in the browser's site settings): check again when the window gets focus
  window.addEventListener("focus", async () => { if (stateOf(State.id).status !== "paused") return; await refresh(); if (stateOf(State.id).status === "on") { onChange(); backupSoon(); } });
}
/** After switching profile: read the state of the profile that is now current. Backups already under way for other profiles carry on for their own profile. */
export async function backupProfileChanged() { await refresh(); onChange(); }

/** One line for the profile panel and Settings. */
/** Choose the destination again in the same way it was set up (a folder stays a folder, an older one-file setup stays a file). */
const chooseAgain = () => backupInfo().mode === "folder" ? chooseBackupFolder() : chooseBackupFile();
/** " · not password-protected" when the backup is written without a file password (MC-TECH-01, DATA-003: said plainly, never implied otherwise). */
const plainNote = b => b.protected ? "" : " · " + T("not password-protected");
export function backupLine() {
  const b = backupInfo();
  if (b.status === "on" && b.mode === "folder") return T("Automatic backup: on · folder {0} · keeps the last {1} backups · last saved {2}", b.file, b.keep, fmtDate(b.at) + " " + b.at.slice(11, 16)) + plainNote(b);
  if (b.status === "on") return T("Automatic backup: on · file {0} · last saved {1}", b.file, fmtDate(b.at) + " " + b.at.slice(11, 16)) + " · " + T("one file, replaced after every change") + plainNote(b);
  if (b.status === "paused" && b.why === "downgrade") return T("Automatic backup: paused, the backup file is password-protected but this profile has no file password · file {0}", b.file);
  if (b.status === "error" && b.failure === "meta") return T("Automatic backup: paused, its settings in this browser cannot be read");
  if (b.status === "paused" && b.why === "password") return T("Automatic backup: paused until you enter the file password · file {0}", b.file);
  if (b.status === "paused" && b.why === "protection") return T("Automatic backup: paused, the file password check cannot be read · file {0}", b.file);
  if (b.status === "paused" && b.why === "empty") return T("Automatic backup: paused, the profile is empty but the backup file is not · file {0}", b.file);
  if (b.status === "paused") return T("Automatic backup: on, waiting for the browser's permission · file {0}", b.file);
  if (b.status === "error") return (b.failure === "write" || b.failure === "unavailable" ? T("Automatic backup: could not write file {0}", b.file) : T("Automatic backup: needs your attention · file {0}", b.file)) + " · " + T("last successful backup: {0}", lastGood(b));
  return autoSupported() ? T("Automatic backup: off") : T("Automatic backup is not possible in this browser (use Chrome or Edge on a computer). Save your profile regularly.");
}
