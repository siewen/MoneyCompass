// Password-protected profile files (web app only): AES-256-GCM, key from the password with PBKDF2-SHA-256 (300 000 rounds).
// The password is never saved. This browser keeps only the derived key (per profile, not in the profile itself),
// so saving a file doesn't ask for the password every time. Opening a protected file anywhere needs the password.
import { State, store, profileProblem } from "./core.js";

const ROUNDS = 300000, MAGIC = "MoneyCompassEncrypted";
const enc = new TextEncoder(), dec = new TextDecoder();
const b64 = buf => { const a = new Uint8Array(buf); let s = ""; for (let i = 0; i < a.length; i += 8192) s += String.fromCharCode(...a.subarray(i, i + 8192)); return btoa(s); };
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
// The key of a profile's file password. Backups pass the id of the profile they are made for, so that a profile switch
// during an asynchronous backup can never pick up another profile's password (MC-DATA-HF-01, DATA-004).
const keyName = (id = State.id) => "mc-filekey:" + id;

async function derive(password, salt) {
  const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ROUNDS }, base, { name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
}
/** Is this profile's file protected with a password? */
export const fileProtected = (id = State.id) => !!store.get(keyName(id));

/** The backup of the profile has to be written again: its protection changed (backup.js listens). */
const announceKey = id => { try { window.dispatchEvent(new CustomEvent("mc-filekey", { detail: { id } })); } catch { /* not in a browser */ } };
/** Protect the files of the current profile with a password. True only when the key was stored (a failed write must not be reported as "protected"). */
export async function setFilePassword(password) {
  const id = State.id;                                  // the profile the user was looking at, not whichever is current when the (slow) key derivation ends
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const key = await derive(password, salt);
  const text = JSON.stringify({ salt: b64(salt), key: b64(await crypto.subtle.exportKey("raw", key)) });
  const ok = store.set(keyName(id), text) && store.get(keyName(id)) === text;
  if (ok) announceKey(id);
  return ok;
}
export function removeFilePassword(id = State.id) { store.remove(keyName(id)); announceKey(id); return !store.get(keyName(id)); }

/** The text of the profile file: encrypted when a password is set, plain JSON otherwise. */
export async function profileFileText(data, id = State.id) {
  const json = JSON.stringify(data, null, 2), saved = store.get(keyName(id));   // data and key are both taken before the first await
  if (!saved) return json;
  const { salt, key } = JSON.parse(saved);
  const k = await crypto.subtle.importKey("raw", unb64(key), "AES-GCM", false, ["encrypt"]);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, k, enc.encode(json));
  return JSON.stringify({ [MAGIC]: 1, Kdf: "PBKDF2-SHA256", Rounds: ROUNDS, Salt: salt, Iv: b64(iv), Data: b64(ct) }, null, 1);
}

// Automatic backup file (.mcbak): always encrypted. With a file password set, with that password (real protection).
// Without one, with a key built into MoneyCompass: the file can't be read in Notepad or another program, and it doesn't depend on
// anything kept in the browser, so it still opens after the browser data is deleted. It is not a secret against someone who studies the app.
const BUILTIN = Uint8Array.from("4d43a7f2c91e5b08d63af1729e0c84b5173ad96e2fb4c80e5a91d3762cf0b84e".match(/../g), h => parseInt(h, 16));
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
    const k = await crypto.subtle.importKey("raw", BUILTIN, "AES-GCM", false, ["decrypt"]);
    return JSON.parse(dec.decode(await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.Iv) }, k, unb64(x.Data))));
  } catch { return null; }
}

export const isEncryptedFile = x => !!(x && typeof x === "object" && x[MAGIC]);
/** An encrypted file this version cannot open (another format version, or fields missing). Files made by every earlier version of MoneyCompass are supported. */
export const unsupportedFile = x => isEncryptedFile(x) && !(x[MAGIC] === 1 && x.Iv && x.Data && (x.Kdf === "builtin" || x.Salt));
/**
 * Read the text of a profile or backup file (before anything stored is touched).
 * Returns { data } for a valid profile, { error: "not-a-profile" | "unsupported" | "damaged" | "bad-collection" }, or { cancelled: true } when no password was given.
 * askPassword(retry) is asked for a password of a protected file again until it is right or the user gives up (returns null).
 */
export async function readBackupText(text, askPassword) {
  let data;
  try { data = JSON.parse(text); } catch { return { error: "not-a-profile" }; }
  if (unsupportedFile(data)) return { error: "unsupported" };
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
/** Open a protected file with its password: the profile object, or null when the password is wrong. */
export async function decryptFile(x, password) {
  try {
    const salt = unb64(x.Salt);
    const base = await crypto.subtle.importKey("raw", enc.encode(password), "PBKDF2", false, ["deriveKey"]);
    const key = await crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: x.Rounds || ROUNDS }, base, { name: "AES-GCM", length: 256 }, false, ["decrypt"]);
    const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: unb64(x.Iv) }, key, unb64(x.Data));
    return JSON.parse(dec.decode(pt));
  } catch { return null; }
}
