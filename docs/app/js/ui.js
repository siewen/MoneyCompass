// Small UI helpers: escaping, cards, fields, pop-up windows, messages.
import { T, State, save, numberProblem } from "./core.js";

export const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/** A card. A long explanation right under the card title becomes a small ⓘ next to the title (hover or tap to read it):
 *  the cards stay short, and the numbers come first. Short lines (dates, periods) stay visible. */
const INTRO = /^(\s*(?:<form[^>]*>\s*)?<h3>[\s\S]{0,400}?)<\/h3>\s*<p class="hint\s*">([^<]{110,})<\/p>/;
export const card = (inner, cls = "") => {
  const m = INTRO.exec(inner);
  if (m && !m[1].includes("i-tip")) inner = inner.replace(INTRO, (all, head, text) => `${head} <span class="i-tip" data-tip="${text}" tabindex="0" role="button" aria-label="${text}">ⓘ</span></h3>`);
  return `<section class="card ${cls}">${inner}</section>`;
};
// Card headings are plain text (calm, like banking apps): emoji icons are no longer drawn; an SVG icon still is.
export const heading = (text, icon = "") => `<h3>${icon && icon.startsWith("<svg") ? `<span class="h-icon">${icon}</span>` : ""}${esc(text)}</h3>`;
/** Heading with a small ⓘ: the explanation shows on hover (computer) or on tap (phone) instead of a paragraph in the card. */
export const headingTip = (text, tip) => `<h3>${esc(text)}${tip ? ` <span class="i-tip" data-tip="${esc(tip)}" tabindex="0" role="button" aria-label="${esc(tip)}">ⓘ</span>` : ""}</h3>`;
/** An ⓘ on its own, for lines that are not headings. */
export const infoTip = tip => tip ? `<span class="i-tip" data-tip="${esc(tip)}" tabindex="0" role="button" aria-label="${esc(tip)}">ⓘ</span>` : "";
// Line icons (same style as the menu)
const SV = d => `<svg class="${d.startsWith('<path d="M9 18h6M10 21h4"/>') ? "gold-ic" : ""}" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICONS = {
  bolt: SV('<path d="M13 2L4 14h7l-1 8 9-12h-7z"/>'),
  trend: SV('<path d="M3 17l6-6 4 4 8-8"/><path d="M15 7h6v6"/>'),
  bulb: SV('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-4 10.5c.8.8 1 1.5 1 2.5h6c0-1 .2-1.7 1-2.5A6 6 0 0 0 12 3z"/>'),
  clock: SV('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
  shield: SV('<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>'),
  coins: SV('<ellipse cx="9" cy="7" rx="6" ry="3"/><path d="M3 7v4c0 1.7 2.7 3 6 3s6-1.3 6-3V7"/><path d="M9 14v3c0 1.7 2.7 3 6 3s6-1.3 6-3v-4c0-1.6-2.4-2.9-5.5-3"/>'),
  chart: SV('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/>'),
  alert: SV('<path d="M12 3l9.5 17h-19z"/><path d="M12 10v4M12 17.5v.01"/>'),
};
export const hint = (text, cls = "") => `<p class="hint ${cls}">${esc(text)}</p>`;
export const row = (label, value, cls = "") => `<div class="row ${cls}"><span>${esc(label)}</span><b>${value}</b></div>`;

export function field(label, input, cls = "") { return `<label class="field ${cls}"><span>${esc(label)}</span>${input}</label>`; }
export const textInput = (name, value = "", placeholder = "", attrs = "") =>
  `<input name="${name}" value="${esc(value)}" placeholder="${esc(placeholder)}" ${attrs}>`;
export const numInput = (name, value = "", placeholder = "") =>
  `<input name="${name}" inputmode="decimal" value="${esc(value)}" placeholder="${esc(placeholder)}" autocomplete="off">`;
export const dateInput = (name, value) => `<input type="date" name="${name}" value="${value}">`;
export function select(name, options, selected) {
  return `<select name="${name}">${options.map(o => {
    const [v, l] = Array.isArray(o) ? o : [o, o];
    return `<option value="${esc(v)}"${String(v) === String(selected) ? " selected" : ""}>${esc(l)}</option>`;
  }).join("")}</select>`;
}
export const check = (name, label, on) => `<label class="check"><input type="checkbox" name="${name}"${on ? " checked" : ""}><span>${esc(label)}</span></label>`;
export const button = (text, action, cls = "second", extra = "") => `<button type="button" class="btn ${cls}" data-action="${action}" ${extra}>${text}</button>`;

/** Form values by name. */
export function values(root) {
  const v = {};
  root.querySelectorAll("input[name],select[name],textarea[name]").forEach(el => {
    v[el.name] = el.type === "checkbox" ? el.checked : el.value;
  });
  return v;
}

// ---------------------------------------------------------------- pop-up windows (same pop style as the app)

const stack = [];
// MC-RELEASE-01 (FR-13): the window on top holds the keyboard focus. Everything behind it is "inert" (no focus, no click, not read out), Tab and Shift+Tab go
// round inside the window, and after closing the focus returns to the control that opened it – also when the page was drawn again meanwhile.
const FOCUSABLE = 'a[href],button,input,select,textarea,summary,[tabindex]:not([tabindex="-1"]),[contenteditable="true"]';
const canFocus = el => !el.disabled && el.type !== "hidden" && el.tabIndex >= 0 && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.closest("[inert]");
/** The controls Tab stops at, in order (of a radio group only the chosen one, or the first). */
const tabStops = box => [...box.querySelectorAll(FOCUSABLE)].filter(canFocus).filter((el, i, all) => el.type !== "radio" || !el.name || el.checked
  || (!all.some(x => x.type === "radio" && x.name === el.name && x.form === el.form && x.checked) && all.find(x => x.type === "radio" && x.name === el.name && x.form === el.form) === el));
function syncInert() {
  const top = stack[stack.length - 1]?.back || null;
  for (const el of document.body.children) {
    if (el.id === "toast" || el.matches("script,.cat-pop")) continue;
    if (el.matches(".lock-screen") && !(top && el.compareDocumentPosition(top) & Node.DOCUMENT_POSITION_FOLLOWING)) { el.inert = false; continue; }   // the screen lock stays usable over windows that were open before it
    const want = !!top && el !== top && !(el.classList.contains("popup-back") && el.classList.contains("closing"));
    if (want && !el.inert) { el.inert = true; el.dataset.behind = "1"; } else if (!want && el.dataset.behind) { el.inert = false; delete el.dataset.behind; }
  }
}
/** How to find a control again after the page was drawn anew: its id, or its name and data attributes. */
const signature = el => {
  if (el.id) return "#" + CSS.escape(el.id);
  const at = [...el.attributes].filter(a => (a.name.startsWith("data-") && !/^data-(behind|prev)$/.test(a.name)) || a.name === "name").map(a => `[${a.name}="${CSS.escape(a.value)}"]`);
  return at.length ? el.tagName.toLowerCase() + at.join("") : "";
};
let lastInPage = null, returnTo = null;   // the control last used outside a window (a menu that opened the window is gone by then); where the focus goes back to
document.addEventListener("focusin", e => { if (e.target instanceof Element && e.target.closest("#app")) lastInPage = { el: e.target, sel: signature(e.target) }; });
function openerNow() {
  const a = document.activeElement, w = a?.closest?.(".popup-back");
  if (w?.classList.contains("closing")) return returnTo;             // one window after another: both go back to where the first one was opened
  if (a && a !== document.body && a.closest("#app, .popup-back")) return { el: a, sel: signature(a), box: w };
  return returnTo || lastInPage;
}
function giveBack(to) {
  returnTo = to;
  setTimeout(() => {
    if (returnTo !== to) return; returnTo = null;
    const a = document.activeElement; if (a && a !== document.body && a.isConnected && !a.closest(".popup-back.closing")) return;   // something else has the focus already
    const scope = stack.length ? stack[stack.length - 1].el : document.getElementById("app"); if (!scope) return;
    const el = [to?.el?.isConnected && scope.contains(to.el) ? to.el : null, ...(to?.sel ? scope.querySelectorAll(to.sel) : [])].find(x => x && canFocus(x));
    if (el) el.focus({ preventScroll: true }); else if (stack.length) { scope.tabIndex = -1; scope.focus({ preventScroll: true }); } else { const p = document.getElementById("page"); if (p) { p.tabIndex = -1; p.focus({ preventScroll: true }); } }
  }, 60);
}
function trapTab(e, box) {
  if (e.key !== "Tab" || e.altKey || e.ctrlKey || e.metaKey || e.defaultPrevented || stack[stack.length - 1]?.el !== box) return;
  const stops = tabStops(box), a = document.activeElement, i = stops.indexOf(a);
  if (!stops.length) { e.preventDefault(); box.focus(); return; }
  if (e.shiftKey ? i <= 0 && (i === 0 || a === box || !box.contains(a)) : i === stops.length - 1 || !box.contains(a)) { e.preventDefault(); stops[e.shiftKey ? stops.length - 1 : 0].focus(); }
}

export function popup(html, { width = 560, onClose, cls = "", anchor = "", beforeClose = null } = {}) {
  const back = document.createElement("div");
  back.className = "popup-back" + (anchor ? " anchor-" + anchor : "");
  back.innerHTML = `<div class="popup ${cls}" role="dialog" aria-modal="true" style="max-width:${width}px">${html}</div>`;
  const opener = openerNow(); returnTo = null;
  document.body.appendChild(back);
  const box = back.firstElementChild; box.tabIndex = -1;
  requestAnimationFrame(() => back.classList.add("open"));
  const api = {
    el: box, back,
    close(result, force = false) {
      if (api.closed || api.asking) return;
      // beforeClose (e.g. "not saved yet – close anyway?"): only closes when it answers yes
      if (!force && beforeClose) { api.asking = true; Promise.resolve(beforeClose()).then(ok => { api.asking = false; if (ok) api.close(result, true); }); return; }
      api.closed = true;
      back.classList.remove("open"); back.classList.add("closing");
      setTimeout(() => back.remove(), 180);
      const i = stack.indexOf(api); if (i >= 0) stack.splice(i, 1);
      syncInert(); giveBack(opener);
      onClose && onClose(result);
    },
  };
  back.addEventListener("mousedown", e => { if (e.target === back) api.close(); });
  box.addEventListener("click", e => { if (e.target.closest("[data-close]")) api.close(); });
  back.addEventListener("keydown", e => trapTab(e, box));
  stack.push(api); syncInert();
  // The first field as before; a window without a field gets the focus itself, so that the keyboard and a screen reader start inside it
  setTimeout(() => {
    if (api.closed || stack[stack.length - 1] !== api || box.contains(document.activeElement)) return;
    if (!box.hasAttribute("aria-label") && !box.hasAttribute("aria-labelledby")) { const h = box.querySelector("h1,h2,h3"); if (h) box.setAttribute("aria-label", h.textContent.trim()); }
    const first = box.querySelector("input:not([type=checkbox]):not([type=hidden]),select,textarea");
    (first && !first.matches("[data-nofocus]") && canFocus(first) ? first : box).focus({ preventScroll: first ? false : true });
  }, 60);
  return api;
}
document.addEventListener("keydown", e => { if (e.key === "Escape" && stack.length) stack[stack.length - 1].close(); });

export function confirmBox(title, text, ok = T("OK"), cancel = T("Cancel"), danger = false, icon = null) {
  return new Promise(resolve => {
    const ic = icon || (danger ? "!" : cancel ? "?" : "i");
    const p = popup(`<div class="box-head"><span class="box-icon${danger ? " danger" : ""}">${esc(ic)}</span><h2>${esc(title)}</h2></div>
      <p class="popup-text">${esc(text).replace(/\n/g, "<br>")}</p>
      <div class="box-buttons"><button class="btn ${danger ? "danger" : "main"}" data-r="1">${esc(ok)}</button>${cancel ? `<button class="btn second" data-r="0">${esc(cancel)}</button>` : ""}</div>`,
      { width: 440, cls: "box", onClose: r => resolve(!!r) });
    p.el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => p.close(b.dataset.r === "1"));
  });
}
export const alertBox = (title, text) => confirmBox(title, text, T("OK"), null);

/** "＋ New category…" at the end of every category list: choosing it asks for a name and creates the category. */
export const NEW_CAT = () => ["__new__", "＋ " + T("New category…")];
document.addEventListener("change", async e => {
  const sel = e.target;
  if (!(sel instanceof HTMLSelectElement) || sel.value !== "__new__") return;
  const prev = sel.dataset.prev ?? sel.options[0]?.value ?? "";
  const { addCategory, categoryLabel, ICON_CHOICES } = await import("./core.js");
  const got = await categoryBox(ICON_CHOICES);
  const err = got === null ? "" : addCategory(got.name, got.essential, got.icon);
  if (got === null || err) { if (err) toast(err, "bad"); sel.value = prev; return; }
  const clean = got.name.trim();
  // Add the new category to every category list on screen, and choose it here
  document.querySelectorAll("select").forEach(s => {
    const n = s.querySelector('option[value="__new__"]');
    if (!n || s.querySelector(`option[value="${CSS.escape(clean)}"]`)) return;
    const o = document.createElement("option"); o.value = clean; o.textContent = categoryLabel(clean); s.insertBefore(o, n);
  });
  sel.value = clean; sel.dataset.prev = clean;
  sel.dispatchEvent(new Event("change", { bubbles: true }));
  toast(T("Added: {0}.", clean));
}, true);
document.addEventListener("focusin", e => { if (e.target instanceof HTMLSelectElement && e.target.value !== "__new__") e.target.dataset.prev = e.target.value; });

// ---------- Category lists with a search box ----------
// Every category list (it has "＋ New category…") opens a small picker instead of the plain list: type to filter, ↑↓ and Enter to choose.
const isCatSelect = el => el instanceof HTMLSelectElement && !el.disabled && !!el.querySelector('option[value="__new__"]');
let coreMod = null; import("./core.js").then(m => { coreMod = m; });
/** Make the list match the categories that exist now: add new ones (also ones created in "Edit categories…" meanwhile), drop deleted ones. */
function syncCatSelect(sel) {
  if (!coreMod) return;
  const names = coreMod.categories().map(c => c.Name), nw = sel.querySelector('option[value="__new__"]');
  [...sel.options].forEach(o => { if (o.value !== "__new__" && !names.includes(o.value) && o.value !== sel.value) o.remove(); });
  names.forEach(n => { if (!sel.querySelector(`option[value="${CSS.escape(n)}"]`)) { const o = document.createElement("option"); o.value = n; o.textContent = coreMod.categoryLabel(n); sel.insertBefore(o, nw); } });
}
function openCatPicker(sel) {
  document.querySelector(".cat-pop")?.remove();
  syncCatSelect(sel);
  sel.dataset.prev = sel.value;
  const r = sel.getBoundingClientRect(), opts = [...sel.options];
  const pop = document.createElement("div"); pop.className = "cat-pop";
  const w = Math.max(r.width, 260), below = window.innerHeight - r.bottom > 300 || r.top < 300;
  Object.assign(pop.style, { left: Math.min(r.left, window.innerWidth - w - 8) + "px", width: w + "px",
    ...(below ? { top: r.bottom + 4 + "px" } : { bottom: window.innerHeight - r.top + 4 + "px" }) });
  pop.innerHTML = `<input type="search" class="cat-search" placeholder="${esc(T("Search…"))}" autocomplete="off"><div class="cat-list"></div>
    <button type="button" class="cat-opt cat-edit">✎ ${esc(T("Edit categories…"))}</button>`;
  document.body.appendChild(pop);
  const input = pop.querySelector("input"), list = pop.querySelector(".cat-list");
  let shown = [], active = 0;
  const plain = s => s.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  const draw = () => {
    const q = plain(input.value.trim());
    const own = new Set((coreMod?.State.data.Categories || []).map(c => c.Name));
    shown = opts.filter(o => o.value === "__new__" || !q || plain(o.textContent).includes(q));
    // Your own categories first, so a new one is right at the top
    shown = [...shown.filter(o => own.has(o.value)), ...shown.filter(o => !own.has(o.value))];
    active = Math.max(0, Math.min(active, shown.length - 1));
    list.innerHTML = shown.map((o, i) => `<button type="button" class="cat-opt${o.value === sel.value ? " cur" : ""}${i === active ? " act" : ""}${o.value === "__new__" ? " new" : ""}" data-i="${i}">${esc(o.textContent)}</button>`).join("");
    list.querySelector(".act")?.scrollIntoView({ block: "nearest" });
  };
  const close = () => { pop.remove(); document.removeEventListener("pointerdown", outside, true); sel.focus({ preventScroll: true }); };
  const pick = o => {
    close(); if (!o) return;
    if (o.value === "__new__") { sel.value = "__new__"; sel.dispatchEvent(new Event("change", { bubbles: true })); return; }
    if (sel.value !== o.value) { sel.value = o.value; sel.dataset.prev = o.value; sel.dispatchEvent(new Event("change", { bubbles: true })); sel.dispatchEvent(new Event("input", { bubbles: true })); }
  };
  const outside = e => { if (!pop.contains(e.target) && e.target !== sel) close(); };
  list.onclick = e => { const b = e.target.closest("[data-i]"); if (b) pick(shown[+b.dataset.i]); };
  pop.querySelector(".cat-edit").onclick = async () => { close(); (await import("./pages-main.js")).manageCategories(); };
  pop.querySelector(".cat-edit").dataset.sel = "1";
  input.oninput = () => { active = 0; draw(); };
  input.onkeydown = e => {
    if (e.key === "ArrowDown") { active = Math.min(shown.length - 1, active + 1); draw(); e.preventDefault(); }
    else if (e.key === "ArrowUp") { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
    else if (e.key === "Enter") { pick(shown[active]); e.preventDefault(); }
    else if (e.key === "Escape" || e.key === "Tab") { close(); e.preventDefault(); e.stopPropagation(); }
  };
  active = 0;
  draw();
  setTimeout(() => { document.addEventListener("pointerdown", outside, true); input.focus(); }, 0);
}
document.addEventListener("mousedown", e => { if (isCatSelect(e.target) && e.button === 0) { e.preventDefault(); openCatPicker(e.target); } }, true);
// Phones and tablets: a tap (not a scroll that starts on the list) opens the picker instead of the phone's own list
let touchAt = null;
document.addEventListener("touchstart", e => { touchAt = isCatSelect(e.target) ? [e.touches[0].clientX, e.touches[0].clientY] : null; }, { passive: true, capture: true });
document.addEventListener("touchend", e => {
  if (!touchAt || !isCatSelect(e.target)) return;
  const t = e.changedTouches[0], moved = Math.hypot(t.clientX - touchAt[0], t.clientY - touchAt[1]); touchAt = null;
  if (moved < 10) { e.preventDefault(); openCatPicker(e.target); }
}, { passive: false, capture: true });
document.addEventListener("keydown", e => {
  if (isCatSelect(e.target) && (e.key === " " || e.key === "Enter" || (e.altKey && e.key === "ArrowDown") || (e.key.length === 1 && /\p{L}/u.test(e.key)))) {
    e.preventDefault(); openCatPicker(e.target);
    if (e.key.length === 1 && e.key !== " ") { const i = document.querySelector(".cat-pop input"); if (i) { i.value = e.key; i.dispatchEvent(new Event("input")); } }
  }
}, true);

/** New category (or edit one: pass { name, icon, essential }): name, icon and essential. Resolves to { name, icon, essential } or null. */
export function categoryBox(icons, init = null) {
  return new Promise(resolve => {
    let icon = init?.icon || "📦", ess = !!init?.essential;
    const FREQ = ["🏠", "🛒", "🚗", "🍽️", "🎓", "💊", "🐾", "✈️", "🎁", "🎬", "🏋️"].filter(i => icons.includes(i) || true);
    if (!FREQ.includes(icon)) FREQ[FREQ.length - 1] = icon;
    const editing = init && !init.isNew;
    const tick = `<span class="cb-tick"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M5 12.500l4.500 4.500L19 7.500"/></svg></span>`;
    const pick = i => `<button type="button" class="cb-ic${i === icon ? " on" : ""}" data-icon="${i}">${i}</button>`;
    const p = popup(`<button class="pm-x pm-x-abs" data-r="0" aria-label="${esc(T("Close"))}">✕</button>
      <div class="pg-title cb-head"><span class="pg-ic"><svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M3 12.500V4.500A1.500 1.500 0 014.500 3h8l8.500 8.500-9 9z"/><circle cx="8" cy="8" r="1.400"/></svg></span>
        <div><h2>${esc(editing ? T("Edit Category") : T("Create Category"))}</h2><p>${esc(T("Create a custom category to organize your transactions, budgets and reports."))}</p></div></div>
      <div class="nw-card cb-prev"><b>${esc(T("Category Preview"))}</b><div class="cb-pv"><span class="cb-pi" data-pi>${icon}</span><div class="cb-pn"><b data-pn>${esc(init?.name || T("Category name"))}</b><small>${esc(T("Custom Category"))}</small></div><span class="cb-opt" data-po>${esc(ess ? T("Essential") : T("Optional"))}</span></div></div>
      <h3 class="cb-h">${esc(T("Category Name"))}</h3>${textInput("v", init?.name || "", T("e.g. {0}", T("Pets")))}<small class="cb-sub">${esc(T("Choose a short and descriptive category name."))}</small>
      <h3 class="cb-h">${esc(T("Choose an Icon"))}</h3>
      <div class="cb-tabs"><span class="cb-tab">★ ${esc(T("Frequently Used"))}</span><button type="button" class="cb-more" data-more>${esc(T("More Icons"))} ⌄</button></div>
      <div class="cb-grid" data-grid>${FREQ.map(pick).join("")}<button type="button" class="cb-ic cb-dots" data-more>⋯</button></div>
      <div class="cb-grid cb-all" data-all hidden>${icons.map(pick).join("")}</div>
      <h3 class="cb-h">${esc(T("Category Priority"))}</h3>
      <div class="cb-pri"><button type="button" class="cb-pc${ess ? " on" : ""}" data-pri="1"><span class="cb-pico">🛡️</span><div><b>${esc(T("Essential Category"))}</b><small>${esc(T("Must be paid even during financial difficulties."))}</small><small>${esc(T("Examples: Rent, Utilities, Insurance, Loan Payments"))}</small></div><i class="cb-rad">${tick}</i></button>
        <button type="button" class="cb-pc${ess ? "" : " on"}" data-pri="0"><span class="cb-pico">⭐</span><div><b>${esc(T("Optional Category"))}</b><small>${esc(T("Can be reduced or postponed."))}</small><small>${esc(T("Examples: Entertainment, Travel, Shopping"))}</small></div><i class="cb-rad">${tick}</i></button></div>
      <input type="checkbox" name="ess" hidden${ess ? " checked" : ""}>
      <div class="cb-use"><span class="cb-i">i</span><div><b>${esc(T("Category Usage"))}</b><small>${esc(T("This category will be available in:"))}</small><div class="cb-ul">${[T("Expenses"), T("Budget Plan"), T("Savings Goals"), T("Reports")].map(x => `${tick}<span>${esc(x)}</span>`).join("")}</div></div></div>
      <div class="cb-foot"><button class="sv-btn cb-ok" data-r="1">✓ ${esc(editing ? T("Save changes") : T("Create Category"))}</button><button class="sv-btn ghost cb-cancel" data-r="0">${esc(T("Cancel"))}</button></div>`,
      { width: 860, cls: "nw-win pm-win cb-win", onClose: r => resolve(r) });
    const input = p.el.querySelector('input[name="v"]'), chk = p.el.querySelector('input[name="ess"]');
    const sync = () => {
      p.el.querySelector("[data-pi]").textContent = icon; p.el.querySelector("[data-pn]").textContent = input.value.trim() || T("Category name");
      p.el.querySelector("[data-po]").textContent = ess ? T("Essential") : T("Optional"); chk.checked = ess;
      p.el.querySelectorAll("[data-icon]").forEach(x => x.classList.toggle("on", x.dataset.icon === icon));
      p.el.querySelectorAll("[data-pri]").forEach(x => x.classList.toggle("on", (x.dataset.pri === "1") === ess));
    };
    p.el.querySelectorAll("[data-icon]").forEach(b => b.onclick = () => { icon = b.dataset.icon; sync(); });
    p.el.querySelectorAll("[data-pri]").forEach(b => b.onclick = () => { ess = b.dataset.pri === "1"; sync(); });
    p.el.querySelectorAll("[data-more]").forEach(b => b.onclick = () => { const all = p.el.querySelector("[data-all]"); all.hidden = !all.hidden; fit(); });
    input.addEventListener("input", sync);
    const done = ok => p.close(ok ? { name: input.value, icon, essential: ess } : null);
    p.el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => done(b.dataset.r === "1"));
    input.addEventListener("keydown", e => { if (e.key === "Enter") done(true); });
    const fit = () => {
      p.el.style.maxHeight = "none"; p.el.style.overflow = "hidden"; p.el.style.zoom = 1; let z = 1; const avail = window.innerHeight * 0.95 - 20;
      for (let i = 0; i < 4 && z > 0.5; i++) { const h = p.el.getBoundingClientRect().height; if (h <= avail) break; z = Math.max(0.5, z * avail / h * 0.99); p.el.style.zoom = z; }
    };
    fit(); setTimeout(() => input.focus(), 50);
  });
}

export function promptBox(title, label, value = "") {
  return new Promise(resolve => {
    const p = popup(`<div class="box-head"><span class="box-icon">✎</span><h2>${esc(title)}</h2></div>${field(label, textInput("v", value))}
      <div class="box-buttons"><button class="btn main" data-r="1">${esc(T("OK"))}</button><button class="btn second" data-r="0">${esc(T("Cancel"))}</button></div>`,
      { width: 440, cls: "box", onClose: r => resolve(r) });
    const input = p.el.querySelector("input");
    const done = ok => p.close(ok ? input.value : null);
    p.el.querySelectorAll("[data-r]").forEach(b => b.onclick = () => done(b.dataset.r === "1"));
    input.addEventListener("keydown", e => { if (e.key === "Enter") done(true); });
  });
}

// ---------- MC-CALC-01: typed numbers that cannot be read (letters, broken grouping, Polish "1.234") ----------
// Every number field (numInput: inputmode="decimal") is checked here, once for the whole app: the field is marked (aria-invalid) with
// the reason under it, its own change/input handlers do not run while it is unreadable (so nothing stores 0 or a stale guess), and a
// save button next to it does nothing until it is fixed. Empty stays allowed (it means "not given").
const NUM_FIELD = 'input[inputmode="decimal"]';
/** Marks or clears one number field; true when it can be used. */
export function checkNumberField(inp, typing = false) {
  const v = inp.value.trim(), msg = typing && /^[-−+]?$|[.,]$/.test(v) ? "" : numberProblem(inp.value);
  let note = inp.nextElementSibling && inp.nextElementSibling.classList.contains("num-err") ? inp.nextElementSibling : null;
  if (msg) {
    if (!note) { note = document.createElement("small"); note.className = "num-err"; note.id = "num-err-" + Math.random().toString(36).slice(2, 9); note.setAttribute("role", "alert"); inp.after(note); }
    note.textContent = msg; inp.setAttribute("aria-invalid", "true"); inp.setAttribute("aria-describedby", note.id);
  } else if (inp.hasAttribute("aria-invalid")) { inp.removeAttribute("aria-invalid"); inp.removeAttribute("aria-describedby"); note?.remove(); }
  return !numberProblem(inp.value);
}
for (const type of ["input", "change"]) document.addEventListener(type, e => {
  const inp = e.target; if (!(inp instanceof HTMLInputElement) || !inp.matches(NUM_FIELD)) return;
  if (!checkNumberField(inp, type === "input")) e.stopImmediatePropagation();   // the field's own handlers wait for a readable number
}, true);
const blockUnreadable = (e, scope) => {
  const bad = [...scope.querySelectorAll(NUM_FIELD)].filter(i => !checkNumberField(i));
  if (!bad.length) return;
  e.preventDefault(); e.stopImmediatePropagation();
  bad[0].focus(); toast(numberProblem(bad[0].value), "bad");
};
document.addEventListener("click", e => {
  const btn = e.target instanceof Element ? e.target.closest('button[data-action^="save"], button[data-action^="add-"], button.btn.main, button[type="submit"]') : null; if (!btn) return;
  blockUnreadable(e, btn.closest(".popup") || btn.closest("form") || btn.closest(".card, section, details") || document.body);
}, true);
document.addEventListener("submit", e => { if (e.target instanceof HTMLFormElement) blockUnreadable(e, e.target); }, true);   // Enter in a field

let toastTimer;
export function toast(text, kind = "good") {
  let t = document.getElementById("toast");
  if (!t) { t = document.createElement("div"); t.id = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); }
  t.textContent = text; t.className = "show " + kind;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.className = "", 2600);
}

export function pickFile(accept) {
  return new Promise(resolve => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = accept;
    input.onchange = () => resolve(input.files[0] || null);
    input.click();
  });
}
export function download(name, content, type) {
  const blob = content instanceof Blob ? content : new Blob([content], { type });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click();
  setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
}
export const stamp = () => { const d = new Date(), p = n => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`; };

// ---------------------------------------------------------------- card layout like the app (CardBoard)

/** Puts the cards of every .grid in 1, 2 or 3 columns: card 1 left, card 2 middle, card 3 right, then the next row.
 *  On the tabs (grid with data-key) the cards can be moved with their handle ⠿, like in the app. */
// Fixed: tiles and big buttons stay where they are. Wide cards span the whole width but can be moved too.
const isFull = el => el.matches(".tiles, .btn, .tip, .fixed");
const spans = el => el.matches(".tiles, .btn, .tip, .wide, .fixed");
/** A card's name for the saved order: its title (cards without a title: their place among the untitled ones). */
function cardId(card) {
  const h = card.querySelector("h2, h3, .card-title");
  const t = (h?.textContent || "").replace(/⠿/g, "").trim();
  if (t) return t;
  const grid = card.closest(".grid"); const untitled = (grid?._orig || []).filter(c => !(c.querySelector("h2, h3, .card-title")?.textContent || "").trim());
  return "#" + untitled.indexOf(card);
}
function layoutGrid(grid) {
  if (!grid._items) {
    foldHints(grid);
    grid._items = [...grid.children];
    grid._orig = grid._items.filter(x => !isFull(x));
    const key = grid.dataset.key;
    const saved = key && State.data.Settings.CardOrder?.[key];
    // A moved order is kept by card title, so cards that appear or disappear later don't shuffle the others.
    // (Older saved orders by position are ignored – they mixed up the cards.)
    if (saved && Array.isArray(saved.ids)) {
      const ids = grid._orig.map(cardId), ordered = [];
      for (const id of saved.ids) { const i = ids.indexOf(id); if (i >= 0 && !ordered.includes(grid._orig[i])) ordered.push(grid._orig[i]); }
      // Cards not in the saved order (new, or a title that changes like a month name): at their usual place
      grid._orig.forEach((c, i) => { if (!ordered.includes(c)) ordered.splice(Math.min(i, ordered.length), 0, c); });
      let k = 0;
      grid._items = grid._items.map(x => isFull(x) ? x : ordered[k++]);
    }
    if (key) grid._orig.forEach(card => addHandle(grid, card));
  }
  const width = grid.clientWidth || grid.parentElement?.clientWidth || window.innerWidth;
  const n = width >= 1100 ? 3 : width >= 720 ? 2 : 1;
  if (grid._cols === n) { fitCols(grid); return; }
  grid._cols = n;
  // Full-width cards go below the column cards (cards at the very top, like the tiles, stay there):
  // a wide card in the middle would cut the columns into blocks, each ending with an empty gap
  const lead = [], body = [], tail = []; let seen = false;
  for (const item of grid._items) {
    if (!spans(item)) { seen = true; body.push(item); }
    else if (!seen || isFull(item)) (seen ? body : lead).push(item);
    else tail.push(item);
  }
  const parts = [];
  let group = null;
  for (const item of [...lead, ...body, ...tail]) {
    if (spans(item)) { parts.push(item); group = null; continue; }
    if (!group) {
      group = document.createElement("div"); group.className = "cols";
      group.style.gridTemplateColumns = `repeat(${n}, minmax(0, 1fr))`;
      for (let i = 0; i < n; i++) { const c = document.createElement("div"); c.className = "col"; group.appendChild(c); }
      group._count = 0; parts.push(group);
    }
    group._items = group._items || []; group._items.push(item);
  }
  grid.replaceChildren(...parts);
  // Fill the columns evenly: each card goes into the column that is shortest so far (no big empty gaps).
  // While measuring, no card is stretched – otherwise the newest card fills the whole row and every column looks full.
  grid.classList.add("laying");
  for (const g of parts) {
    if (!g._items) continue;
    const cols = [...g.children], h = cols.map(() => 0), cnt = cols.map(() => 0);
    for (const item of g._items) {
      let k = 0;
      for (let j = 1; j < cols.length; j++) if (h[j] < h[k] - 1 || (Math.abs(h[j] - h[k]) <= 1 && cnt[j] < cnt[k])) k = j;
      cols[k].appendChild(item); cnt[k]++;
      h[k] += item.offsetHeight || 0;
    }
    delete g._items;
  }
  grid.classList.remove("laying");
  fitCols(grid);
}
/** Long help texts (more than about two lines) are cut to 2 lines with "…"; a click shows all of it. */
function foldHints(grid) {
  grid.querySelectorAll(".card p.hint").forEach(p => {
    if (p.classList.contains("fold") || p.children.length || (p.textContent || "").length < 140) return;
    p.classList.add("fold"); p.title = T("Click to read more");
    p.addEventListener("click", () => { p.classList.toggle("unfold"); p.title = p.classList.contains("unfold") ? "" : T("Click to read more"); grid._cols = 0; layoutGrid(grid); });
  });
}
/** Columns end level only where it looks right: the last card of a shorter column is stretched to the bottom
 *  when the gap is small. With a big gap (one very long card next to short ones) the card keeps its own height –
 *  a stretched card would just be a big empty box. */
function fitCols(grid) {
  for (const g of grid.querySelectorAll(":scope > .cols")) {
    const cols = [...g.children].filter(c => c.classList.contains("col"));
    const lasts = cols.map(c => c.lastElementChild).filter(Boolean);
    lasts.forEach(x => x.classList.add("no-stretch"));
    const heights = cols.map(c => [...c.children].reduce((s, x) => s + x.offsetHeight, 0) + Math.max(0, c.children.length - 1) * 12);
    const max = Math.max(...heights);
    cols.forEach((c, i) => {
      const last = c.lastElementChild; if (!last) return;
      const gap = max - heights[i];
      if (gap <= Math.max(60, Math.min(220, last.offsetHeight * 0.3))) last.classList.remove("no-stretch");
    });
  }
}

function addHandle(grid, card) {
  if (card.querySelector(":scope > .drag-handle")) return;
  const h = document.createElement("span");
  h.className = "drag-handle"; h.textContent = "⠿"; h.title = T("Drag to move this card");
  card.prepend(h);
  h.addEventListener("click", e => e.stopPropagation());
  // Drag by the handle ⠿ or by the card's title
  card.addEventListener("pointerdown", e => {
    const grip = e.target.closest(".drag-handle") || (e.target.closest("h3") && card.contains(e.target.closest("h3")) ? e.target.closest("h3") : null);
    if (!grip || e.button !== 0) return;
    const sx = e.clientX, sy = e.clientY;
    let started = false, target = null, ghost = null, px = sx, py = sy, raf = 0;
    const findTarget = () => {
      const under = document.elementFromPoint(px, py);
      const t = under && grid._orig.find(c => c !== card && c.contains(under));
      if (t !== target) { target?.classList.remove("drop-target"); target = t || null; target?.classList.add("drop-target"); }
    };
    const tick = () => {
      // Scroll the page when the pointer is near the top or bottom edge
      const edge = 70;
      if (py < edge + 60) window.scrollBy(0, -Math.ceil((edge + 60 - py) / 4));
      else if (py > window.innerHeight - edge) window.scrollBy(0, Math.ceil((py - window.innerHeight + edge) / 4));
      findTarget();
      raf = requestAnimationFrame(tick);
    };
    const move = ev => {
      px = ev.clientX; py = ev.clientY;
      if (!started) {
        if (Math.hypot(px - sx, py - sy) < 6) return;
        started = true;
        document.body.classList.add("is-dragging");
        card.classList.add("dragging");
        ghost = document.createElement("div"); ghost.className = "drag-ghost";
        ghost.textContent = "⠿  " + (card.querySelector("h3")?.textContent || "");
        document.body.appendChild(ghost);
        raf = requestAnimationFrame(tick);
      }
      ghost.style.left = px + 14 + "px"; ghost.style.top = py + 10 + "px";
      ev.preventDefault();
    };
    const up = () => {
      document.removeEventListener("pointermove", move); document.removeEventListener("pointerup", up); document.removeEventListener("pointercancel", up);
      cancelAnimationFrame(raf);
      if (!started) return;
      // The click after a drag must not open the tab behind the card
      const swallow = ev => { ev.stopPropagation(); ev.preventDefault(); };
      window.addEventListener("click", swallow, { capture: true, once: true });
      setTimeout(() => window.removeEventListener("click", swallow, { capture: true }), 50);
      document.body.classList.remove("is-dragging");
      card.classList.remove("dragging"); target?.classList.remove("drop-target"); ghost?.remove();
      if (!target) return;
      const movable = grid._items.filter(x => !isFull(x));
      const from = movable.indexOf(card), to = movable.indexOf(target);
      movable.splice(from, 1); movable.splice(to, 0, card);
      let k = 0;
      grid._items = grid._items.map(x => isFull(x) ? x : movable[k++]);
      const s = State.data.Settings;
      s.CardOrder = s.CardOrder || {};
      s.CardOrder[grid.dataset.key] = { ids: movable.map(cardId) };
      save();
      grid._cols = 0; layoutGrid(grid);
    };
    document.addEventListener("pointermove", move); document.addEventListener("pointerup", up); document.addEventListener("pointercancel", up);
  });
}
const resize = new ResizeObserver(entries => entries.forEach(e => layoutGrid(e.target)));
new MutationObserver(() => {
  document.querySelectorAll(".grid:not([data-laid])").forEach(g => {
    g.dataset.laid = "1"; layoutGrid(g); resize.observe(g);
    // Once more after the page has settled (fonts, charts, the final width): the first heights can be off,
    // which put cards in the wrong column
    const again = () => { if (g.isConnected) { g._cols = 0; layoutGrid(g); } };
    requestAnimationFrame(() => requestAnimationFrame(again));
    document.fonts?.ready?.then(again);
    // A section opened or closed in a card changes its height: spread the cards over the columns again (no big gaps)
    g.addEventListener("toggle", e => { if (e.target.closest(".grid") === g && e.target.closest(".popup") === g.closest(".popup")) { g._cols = 0; layoutGrid(g); } }, true);
  });
}).observe(document.documentElement, { childList: true, subtree: true });

// ---------------------------------------------------------------- small line icons (they take the button's colour)
const svg = d => `<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
export const ICON = {
  trash: svg('<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v6M14 11v6"/>'),
  edit: svg('<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/>'),
  repeat: svg('<path d="M17 2l4 4-4 4"/><path d="M3 11V9a3 3 0 0 1 3-3h15"/><path d="M7 22l-4-4 4-4"/><path d="M21 13v2a3 3 0 0 1-3 3H3"/>'),
};

// ---------------------------------------------------------------- ⓘ on phones (no hover): tap shows the text, the next tap hides it
(() => {
  if (window.matchMedia?.("(hover: hover)").matches) return;
  let pop = null;
  document.addEventListener("click", e => {
    const t = e.target.closest?.(".i-tip");
    pop?.remove(); pop = null;
    if (!t) return;
    e.preventDefault(); e.stopPropagation();
    pop = document.createElement("div"); pop.className = "tip-box i-pop"; pop.textContent = t.dataset.tip;
    document.body.appendChild(pop);
    const r = t.getBoundingClientRect(), w = Math.min(320, innerWidth - 24);
    pop.style.width = w + "px"; pop.style.left = Math.max(12, Math.min(innerWidth - w - 12, r.left - w / 2)) + "px";
    pop.style.top = (r.bottom + 8) + "px"; pop.style.position = "fixed";
  }, true);
  addEventListener("scroll", () => { pop?.remove(); pop = null; }, true);
})();

// ---------------------------------------------------------------- hover details (a styled tooltip instead of the slow browser one)
// Shows for anything with data-tip, a title, or an SVG <title> (chart bars and rings).
(() => {
  if (!window.matchMedia?.("(hover: hover)").matches) return;   // phones: no hover
  const box = document.createElement("div"); box.className = "tip-box"; box.hidden = true;
  document.addEventListener("DOMContentLoaded", () => document.body.appendChild(box));
  if (document.body) document.body.appendChild(box);
  let cur = null;
  const textOf = el => {
    if (el.dataset?.tip) return el.dataset.tip;
    if (el.getAttribute?.("title")) { el.dataset.tip = el.getAttribute("title"); el.removeAttribute("title"); return el.dataset.tip; }
    const t = el.querySelector?.(":scope > title"); return t ? t.textContent : "";
  };
  document.addEventListener("mouseover", e => {
    const el = e.target.closest?.("[data-tip], [title], svg rect, svg circle");
    const text = el ? textOf(el) : "";
    if (!text) { box.hidden = true; cur = null; return; }
    cur = el; box.textContent = text; box.hidden = false;
  });
  document.addEventListener("mousemove", e => {
    if (box.hidden) return;
    const w = box.offsetWidth, h = box.offsetHeight;
    let x = e.clientX + 14, y = e.clientY + 18;
    if (x + w > innerWidth - 8) x = Math.max(8, e.clientX - w - 14);
    if (y + h > innerHeight - 8) y = e.clientY - h - 12;
    box.style.left = x + "px"; box.style.top = y + "px";
  });
  document.addEventListener("mouseout", e => { if (cur && !cur.contains(e.relatedTarget)) { box.hidden = true; cur = null; } });
  document.addEventListener("pointerdown", () => { box.hidden = true; }, true);
})();
