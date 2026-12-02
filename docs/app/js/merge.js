// Three-way merge of one profile's data (MC-DATA-01, DATA-006): used only when another window saved the same profile since this window last
// loaded or saved it. "base" is what this window last had from storage, "mine" is what it wants to save, "theirs" is what is stored now.
// Independent changes are combined: entries are matched by their Id, settings by their name. A change that both windows made to the SAME entry or
// setting in different ways is a conflict: nothing is merged, and the caller keeps both versions for the user to decide. Never guesses.
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const keyOf = e => (e && typeof e === "object" && !Array.isArray(e)) ? (typeof e.Id === "string" || typeof e.Id === "number" ? "i:" + e.Id : typeof e.Name === "string" ? "n:" + e.Name : null) : null;

function keyed(list) {
  const m = new Map();
  for (const e of list) { const k = keyOf(e); if (k === null || m.has(k)) return null; m.set(k, e); }
  return m;
}
function mergeList(name, b, m, t, conflicts) {
  const B = keyed(b || []), M = keyed(m || []), T = keyed(t || []);
  if (!B || !M || !T) { conflicts.push(name); return t; }            // entries without a unique Id: only a change made on one side can be taken
  const out = [], seen = new Set();
  const decide = k => {
    const bi = B.get(k), mi = M.get(k), ti = T.get(k);
    if (same(mi, ti)) return mi;
    if (same(bi, mi)) return ti;                                       // only the other window changed (or removed) it
    if (same(bi, ti)) return mi;                                       // only this window changed (or removed) it
    conflicts.push(name + ":" + k.slice(2)); return ti;
  };
  for (const [k] of T) { seen.add(k); const v = decide(k); if (v !== undefined) out.push(v); }    // the stored order first
  for (const [k] of M) if (!seen.has(k)) { seen.add(k); const v = decide(k); if (v !== undefined) out.push(v); }   // then what only this window added
  return out;
}
function mergeObject(prefix, b, m, t, conflicts, depth) {
  const out = {}, keys = new Set([...Object.keys(t || {}), ...Object.keys(m || {}), ...Object.keys(b || {})]);
  for (const k of keys) {
    const bv = b?.[k], mv = m?.[k], tv = t?.[k];
    let v;
    if (same(mv, tv)) v = mv;
    else if (same(bv, mv)) v = tv;
    else if (same(bv, tv)) v = mv;
    else if (depth === 0 && Array.isArray(mv) && Array.isArray(tv) && (bv === undefined || Array.isArray(bv))) v = mergeList(prefix + k, bv, mv, tv, conflicts);
    else if (depth === 0 && k === "Settings" && mv && tv && typeof mv === "object" && typeof tv === "object") v = mergeObject("Settings.", bv || {}, mv, tv, conflicts, 1);
    else { conflicts.push(prefix + k); v = tv; }
    if (v !== undefined) out[k] = v;
  }
  return out;
}
/** { ok: true, data } with both windows' independent changes, or { ok: false, conflicts: ["Expenses:<id>", "Settings.Currency", ...] }. Inputs are not changed. */
export function mergeProfiles(base, mine, theirs) {
  const conflicts = [];
  const data = mergeObject("", base || {}, mine || {}, theirs || {}, conflicts, 0);
  return conflicts.length ? { ok: false, conflicts } : { ok: true, data };
}
