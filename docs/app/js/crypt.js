// Password-protected profile and backup files (web app only): AES-256-GCM, key from the password with PBKDF2-SHA-256.
// MC-DATA-01 (DATA-008): the password and the key derived from it are NEVER stored. This browser keeps only a check record per profile
// ("mc-fileprot:<id>": the salt, the number of rounds and a short text encrypted with the key), which tells whether a password typed later is the right one.
// The key itself lives in memory for this session only: after MoneyCompass is opened again, protected files and automatic backups need the password once.
// Earlier versions stored the derived key itself ("mc-filekey:<id>"). Such a key is still used (so nothing stops working after the update) until the user
// enters the password once; then the check record replaces it and the stored key is removed.
// MC-DATA-01 (DATA-003): without a file password, backups are scrambled with a key that is part of MoneyCompass (it is in the public source). That keeps a
// file from being read in a text editor; it is NOT confidentiality, and the app says so. Only a file password protects the content.
import { State, store, profileProblem } from "./core.js";

const ROUNDS = 600000, MAGIC = "MoneyCompassEncrypted";
const MIN_ROUNDS = 100000, MAX_ROUNDS = 5000000;     // what a file header may ask for (an absurd count would freeze the page)
export const MAX_FILE_BYTES = 64 * 1024 * 1024;      // larger files are refused before they are parsed
const CHECK_TEXT = "MoneyCompass file password check v2";
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => { const a = new Uint8Array(buf); let s = ""; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// Backups pass the id of the profile they are made for, so that a profile switch during an asynchronous backup can never pick up another profile's password.
const protName = (id = State.id) => "mc-fileprot:" + id;
const legacyName = (id = State.id) => "mc-filekey:" + id;
const session = new Map();                           // profile id -> { key: CryptoKey (not extractable), salt: base64, rounds }

async function derive(password, salt, rounds, extractable = false) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: rounds }, base, { name: "AES-GCM", length: 256 }, extractable, ["encrypt", "decrypt"]);
}
// MC-DATA-01 Rev2: protection metadata is read so that "nothing stored" is told apart from "stored but unreadable" and "the browser did not answer".
// Only genuinely absent metadata means "not protected". Damaged or unreadable metadata counts as protected (fail closed): files and backups then wait for
// a key derived from the password and are never written with the built-in key instead.
function metaOf(k, valid) {
  const r = store.read(k);
  if (!r.ok) return { state: "unavailable" };
  if (r.value === null || r.value === undefined) return { state: "none" };
  let v = null; try { v = JSON.parse(r.value); } catch { /* damaged */ }
  return valid(v) ? { state: "ok", rec: v } : { state: "damaged" };
}
const protMeta = id => metaOf(protName(id), r => !!(r && r.v === 2 && r.salt && r.iv && r.check));
const legacyMeta = id => metaOf(legacyName(id), r => !!(r && r.salt && r.key));
const protRecord = id => protMeta(id).rec || null;
const legacyRecord = id => legacyMeta(id).rec || null;
/** "" when this profile's protection metadata is readable or genuinely absent; "damaged" or "unavailable" otherwise (its files then count as protected). */
export function fileProtectionProblem(id = State.id) {
  const s = [protMeta(id).state, legacyMeta(id).state];
  return s.includes("unavailable") ? "unavailable" : s.includes("damaged") ? "damaged" : "";
}

/** Is this profile's file protected with a password? True as well when its protection metadata exists but cannot be read (fail closed). */
export const fileProtected = (id = State.id) => protMeta(id).state !== "none" || legacyMeta(id).state !== "none";
/** Can protected files of this profile be written right now (the password was entered in this session, or an older version's stored key is still there)? */
export const fileUnlocked = (id = State.id) => session.has(id) || (protMeta(id).state === "none" && !!legacyRecord(id));
/** Protected, and the password has to be entered before a protected file can be written. */
export const needsFilePassword = (id = State.id) => fileProtected(id) && !fileUnlocked(id);
/** An older version's extractable key may still be stored (DATA-008): true when it is there, or when the browser does not say whether it is. */
export const legacyKeyStored = (id = State.id) => { const s = legacyMeta(id).state; return s === "ok" || s === "unavailable"; };
/** Remove an older version's stored key and check that it is really gone (true), instead of trusting the removal. */
const removeLegacyKey = id => { store.remove(legacyName(id)); return legacyMeta(id).state === "none"; };

/** The backup of the profile has to be written again: its protection changed (backup.js listens). */
const announceKey = id => { try { window.dispatchEvent(new CustomEvent("mc-filekey", { detail: { id } })); } catch { /* not in a browser */ } };

async function storeProtection(id, password, salt, rounds) {
  const key = await derive(password, salt, rounds);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const check = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, enc.encode(CHECK_TEXT));
  const text = JSON.stringify({ v: 2, salt: b64(salt), rounds, iv: b64(iv), check: b64(check) });
  const ok = store.set(protName(id), text) && store.read(protName(id)).value === text;
  if (!ok) return null;
  return { key, salt: b64(salt), rounds };
}
/** Protect the files of the current profile with a password. True only when the check record was stored (a failed write is never reported as "protected"). */
export async function setFilePassword(password) {
  const id = State.id;                                  // the profile the user was looking at, not whichever is current when the (slow) key derivation ends
  const s = await storeProtection(id, password, crypto.getRandomValues(new Uint8Array(16)), ROUNDS);
  if (!s) return false;
  session.set(id, s);
  removeLegacyKey(id);                                  // an older version's stored key is never kept next to the new protection (legacyKeyStored() reports a failure)
  announceKey(id);
  return true;
}
/** Enter the password of a protected profile for this session. True when it is right. An older version's stored key is replaced by a check record then. */
export async function unlockFilePassword(password, id = State.id) {
  if (!password) return false;
  const p = protRecord(id);
  if (p) {
    const rounds = Number.isInteger(p.rounds) ? p.rounds : ROUNDS;
    try {
      const key = await derive(password, unb64(p.salt), rounds);
      if (dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(p.iv) }, key, unb64(p.check))) !== CHECK_TEXT) return false;
      session.set(id, { key, salt: p.salt, rounds }); announceKey(id); return true;
    } catch { return false; }
  }
  const l = legacyRecord(id);
  if (!l) return false;
  try {
    const legacyRounds = 300000;                        // what every earlier version used
    const raw = await crypto.subtle.exportKey("raw", await derive(password, unb64(l.salt), legacyRounds, true));
    if (b64(raw) !== l.key) return false;
    const s = await storeProtection(id, password, unb64(l.salt), legacyRounds);
    if (!s) { session.set(id, { key: await derive(password, unb64(l.salt), legacyRounds), salt: l.salt, rounds: legacyRounds }); return true; }   // keep working; replace later
    session.set(id, s); removeLegacyKey(id); announceKey(id); return true;          // a key that could not be removed is reported by legacyKeyStored()
  } catch { return false; }
}
export function removeFilePassword(id = State.id) {
  store.remove(protName(id)); store.remove(legacyName(id)); session.delete(id); announceKey(id);
  return protMeta(id).state === "none" && legacyMeta(id).state === "none";   // a browser that does not answer is not "removed"
}
/** Forget the keys of this session (the app is closed; tests simulate a restart). */
export const forgetFileKeys = () => session.clear();

/** The key to encrypt with: { key, salt, rounds }, or null when the password is needed first. */
async function encryptionKey(id) {
  const s = session.get(id); if (s) return s;
  if (protMeta(id).state !== "none") return null;       // set, damaged or unreadable: only the password's key will do
  const l = legacyRecord(id); if (!l) return null;
  return { key: await crypto.subtle.importKey("raw", unb64(l.key), "AES-GCM", false, ["encrypt"]), salt: l.salt, rounds: 300000 };
}
/** The text of the profile file: encrypted when a password is set, plain JSON otherwise; null when it is protected and the password was not entered yet. */
export async function profileFileText(data, id = State.id) {
  const json = JSON.stringify(data, null, 2);           // data and id are both taken before the first await
  if (!fileProtected(id)) return json;
  const k = await encryptionKey(id); if (!k) return null;
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k.key, enc.encode(json));
  return JSON.stringify({ [MAGIC]: 1, Kdf: "PBKDF2-SHA256", Rounds: k.rounds, Salt: k.salt, Iv: b64(iv), Data: b64(ct) }, null, 1);
}

// Automatic backup file (.mcbak): with a file password set, encrypted with that password (real protection). Without one, scrambled with a key built into
// MoneyCompass: it can't be read in a text editor and it opens after the browser data is deleted, but ANYONE WITH MONEYCOMPASS CAN OPEN IT (DATA-003).
const BUILTIN = Uint8Array.from("4d43a7f2c91e5b08d63af1729e0c84b5173ad96e2fb4c80e5a91d3762cf0b84e".match(/../g), h => parseInt(h, 16));
/** The backup text; null when the profile is protected and the password has to be entered first (nothing is ever written unprotected instead). */
export async function backupFileText(data, id = State.id) {
  if (fileProtected(id)) return profileFileText(data, id);
  const json = JSON.stringify(data);
  const k = await crypto.subtle.importKey("raw", BUILTIN, "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(json));
  return JSON.stringify({ [MAGIC]: 1, Kdf: "builtin", Iv: b64(iv), Data: b64(ct) });
}
/** A backup encrypted with the built-in key (opens without a password). */
export const isBuiltinFile = x => isEncryptedFile(x) && x.Kdf === "builtin";
export async function openBuiltin(x) {
  try {
    if (headerProblem(x)) return null;
    const k = await crypto.subtle.importKey("raw", BUILTIN, "AES-GCM", false, ["decrypt"]);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.Iv) }, k, unb64(x.Data))));
  } catch { return null; }
}

export const isEncryptedFile = x => !!(x && typeof x === "object" && x[MAGIC]);
/** An encrypted file this version cannot open (another format version, or fields missing). Files made by every earlier version of MoneyCompass are supported. */
export const unsupportedFile = x => isEncryptedFile(x) && !(x[MAGIC] === 1 && x.Iv && x.Data && (x.Kdf === "builtin" || x.Salt));
const isB64 = (s, min, max = Infinity) => { if (typeof s !== "string" || !/^[A-Za-z0-9+/]*={0,2}$/.test(s)) return false; try { const n = atob(s).length; return n >= min && n <= max; } catch { return false; } };
/** Why the header of an encrypted file cannot be trusted: "" when it is fine (MC-DATA-01: every field is checked before it is used). */
export function headerProblem(x) {
  if (!isEncryptedFile(x) || x[MAGIC] !== 1) return "version";
  if (x.Kdf !== undefined && x.Kdf !== "builtin" && x.Kdf !== "PBKDF2-SHA256") return "kdf";
  if (!isB64(x.Iv, 12, 12)) return "iv";
  if (!isB64(x.Data, 16)) return "data";
  if (x.Kdf !== "builtin") {
    if (!isB64(x.Salt, 8, 64)) return "salt";
    if (x.Rounds !== undefined && !(Number.isInteger(x.Rounds) && x.Rounds >= MIN_ROUNDS && x.Rounds <= MAX_ROUNDS)) return "rounds";
  }
  return "";
}
/**
 * Read the text of a profile or backup file (before anything stored is touched).
 * Returns { data } for a valid profile, { error: "not-a-profile" | "unsupported" | "damaged" | "bad-collection" | "too-large" }, or { cancelled: true }
 * when no password was given. askPassword(retry) is asked for a password of a protected file again until it is right or the user gives up (returns null).
 */
export async function readBackupText(text, askPassword) {
  if (typeof text !== "string" || text.length > MAX_FILE_BYTES) return { error: "too-large" };
  let data;
  try { data = JSON.parse(text); } catch { return { error: "not-a-profile" }; }
  if (unsupportedFile(data)) return { error: "unsupported" };
  if (isEncryptedFile(data) && headerProblem(data)) return { error: headerProblem(data) === "version" || headerProblem(data) === "kdf" ? "unsupported" : "damaged" };
  if (isBuiltinFile(data)) { data = await openBuiltin(data); if (!data) return { error: "damaged" }; }
  else if (isEncryptedFile(data)) {
    const file = data; data = null;
    for (let retry = false; !data; retry = true) {
      const pw = await askPassword(retry);
      if (pw === null || pw === undefined) return { cancelled: true };
      data = await decryptFile(file, pw);
    }
  }
  const problem = profileProblem(data);
  if (problem === "not-a-profile") return { error: "not-a-profile" };
  if (problem) return { error: "bad-collection", detail: problem };
  return { data };
}
/** Open a protected file with its password: the profile object, or null when the password is wrong (or the header is not valid). */
export async function decryptFile(x, password) {
  try {
    if (headerProblem(x)) return null;
    const key = await derive(password, unb64(x.Salt), x.Rounds || 300000);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.Iv) }, key, unb64(x.Data));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}
