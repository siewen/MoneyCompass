// MC-UX-01: choosing the interface mode (Settings, the profile menu and the first start), and switching safely.
import { T, save, State } from "../core.js";
import { esc, popup, confirmBox, toast } from "../ui.js";
import { App } from "../app.js";
import { MODES, MODE_INFO, SUGGESTED, uiMode, storeMode } from "./modes.js";

// Small schematic previews (no data): what the layout of each mode looks like.
const R = (x, y, w, h, o = 1, r = 2) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="currentColor" opacity="${o}"/>`;
const PREVIEW = {
  classic: R(0, 0, 34, 100, .16, 0) + [10, 20, 30, 40, 50, 60].map(y => R(6, y, 22, 4, .45)).join("") + R(40, 6, 114, 18, .28) + [40, 69, 98, 127].map(x => R(x, 28, 26, 12, .5)).join("") + R(40, 44, 114, 22, .22) + R(40, 70, 55, 26, .3) + R(99, 70, 55, 26, .3),
  modern: R(0, 0, 30, 100, .12, 0) + [12, 22, 32, 42, 52].map(y => R(6, y, 18, 4, .4)).join("") + [36, 66, 96, 126].map(x => R(x, 6, 27, 16, .55)).join("") + R(36, 28, 117, 8, .2) + R(36, 40, 72, 56, .3) + R(112, 40, 41, 56, .22),
  workspace: R(0, 0, 34, 100, .14, 0) + [8, 34, 60].map(y => R(5, y, 14, 3, .7)).join("") + [14, 20, 40, 46, 52, 66, 72].map(y => R(8, y, 20, 3.5, .4)).join("") + R(40, 6, 114, 9, .5) + [20, 29, 38, 47, 56, 65, 74, 83].map(y => R(40, y, 114, 6, y % 2 ? .18 : .3)).join(""),
  simple: R(0, 0, 160, 12, .14, 0) + [10, 40, 70, 100, 130].map(x => R(x + 4, 4, 20, 4, .45)).join("") + [10, 58, 106].map(x => R(x, 20, 44, 26, .5, 4)).join("") + R(10, 52, 68, 12, .65, 6) + R(82, 52, 68, 12, .65, 6) + R(10, 70, 140, 26, .22, 4),
};
export const preview = m => `<svg class="ux-prev" viewBox="0 0 160 100" aria-hidden="true" focusable="false">${PREVIEW[m]}</svg>`;

/** The mode cards (radio buttons): name, description, preview and the current choice. */
export function modeCards(selected, { suggest = false } = {}) {
  return `<div class="ux-modes" role="radiogroup" aria-label="${esc(T("Interface mode"))}">${MODES.map(m => `<button type="button" class="ux-mode${m === selected ? " on" : ""}" role="radio" aria-checked="${m === selected}" data-ux-mode="${m}">
    ${preview(m)}<span class="ux-mode-t"><b>${esc(T(MODE_INFO[m].name))}</b>${m === uiMode() ? ` <em class="ux-tag">${esc(T("Current"))}</em>` : ""}${suggest && m === SUGGESTED ? ` <em class="ux-tag good">${esc(T("Suggested"))}</em>` : ""}</span>
    <small>${esc(T(MODE_INFO[m].desc))}</small></button>`).join("")}</div>`;
}
function bindCards(root, onPick) {
  const cards = [...root.querySelectorAll("[data-ux-mode]")];
  const pick = b => { cards.forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-checked", String(x === b)); x.tabIndex = x === b ? 0 : -1; }); onPick(b.dataset.uxMode); };
  cards.forEach((b, i) => {
    b.tabIndex = b.classList.contains("on") ? 0 : -1;
    b.onclick = () => pick(b);
    b.onkeydown = e => { const d = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key]; if (!d) return; e.preventDefault(); const n = cards[(i + d + cards.length) % cards.length]; n.focus(); pick(n); };
  });
  if (!cards.some(c => c.tabIndex === 0) && cards[0]) cards[0].tabIndex = 0;
}

/** Entries typed on the page or in an open form that are not saved yet (switching redraws the page, so they would be lost). */
export function pendingEdits() {
  const roots = [document.getElementById("page"), ...[...document.querySelectorAll(".popup-back.open")].filter(p => !p.querySelector(".ux-modes, .st-g"))].filter(Boolean);
  for (const r of roots) for (const x of r.querySelectorAll("input, textarea, select")) {
    if (x.type === "search" || x.closest("[data-ux-tx], .ux-filters") || x.disabled || x.type === "hidden") continue;
    if (x.type === "checkbox" || x.type === "radio") { if (x.checked !== x.defaultChecked) return true; }
    else if (x.tagName === "SELECT") { if ([...x.options].some(o => o.selected !== o.defaultSelected) && x.options.length && ![...x.options].every(o => !o.defaultSelected)) return true; }
    else if (x.type !== "date" && x.value !== x.defaultValue) return true;
  }
  return false;
}
/** Switch the interface: only the presentation preference of this device changes (no record, setting, licence, module or backup). */
export async function switchMode(m) {
  if (!MODES.includes(m) || m === uiMode()) return true;
  if (pendingEdits() && !(await confirmBox(T("Unsaved entries"), T("This page has entries you have not saved yet. Switching the interface redraws the page, so they would be lost. Save them first, or switch anyway."), T("Switch anyway"), T("Stay here")))) return false;
  if (!storeMode(m)) { toast(T("The browser did not allow MoneyCompass to remember this choice."), "bad"); return false; }
  App.rebuild();
  toast(T("Interface: {0}. Your data and settings are unchanged.", T(MODE_INFO[m].name)), "good");
  return true;
}
/** The picker dialog (Settings → Interface, profile menu → Interface mode). */
export function openModePicker() {
  let sel = uiMode();
  const p = popup(`<div class="box-head"><span class="box-icon">🧭</span><h2>${esc(T("Interface mode"))}</h2></div>
    <p class="hint">${esc(T("Choose how MoneyCompass looks and is organised. All modes use the same data, calculations and settings; you can switch at any time."))}</p>
    ${modeCards(sel)}
    <div class="box-buttons"><button type="button" class="btn main" data-ux-apply>${esc(T("Use this interface"))}</button><button type="button" class="btn second" data-close>${esc(T("Cancel"))}</button></div>`, { width: 760, cls: "box ux-picker" });
  bindCards(p.el, m => { sel = m; });
  p.el.querySelector("[data-ux-apply]").onclick = async () => { if (await switchMode(sel)) p.close(); };
  setTimeout(() => p.el.querySelector('[data-ux-mode].on')?.focus(), 60);
}

/** First start (after the terms): how to begin, and which interface to use. Skip keeps everything as before. */
export function gettingStarted(done) {
  let sel = SUGGESTED, finished = false;
  const finish = r => { if (finished) return; finished = true; done(r); };
  const p = popup(`<div class="box-head"><span class="box-icon go">👋</span><h2>${esc(T("Getting started"))}</h2></div>
    <p class="hint">${esc(T("Choose an interface. Simple is suggested for a first start; you can change it any time in Settings."))}</p>
    ${modeCards(sel, { suggest: true })}
    <h3 class="ux-gs-h">${esc(T("How would you like to begin?"))}</h3>
    <div class="ux-gs">
      <button type="button" class="ux-gs-b" data-ux-start="setup"><b>${esc(T("Set up my finances"))}</b><small>${esc(T("A short guide for income and expenses. Every step can be skipped."))}</small></button>
      <button type="button" class="ux-gs-b" data-ux-start="demo"><b>${esc(T("Explore with sample data"))}</b><small>${esc(T("A separate demo profile with made-up numbers. Your own data is not touched."))}</small></button>
      <button type="button" class="ux-gs-b" data-ux-start="empty"><b>${esc(T("Start with an empty profile"))}</b><small>${esc(T("No guide; add what you want, when you want."))}</small></button>
    </div>
    <div class="box-buttons"><button type="button" class="btn second" data-ux-skip>${esc(T("Skip for now"))}</button></div>`, { width: 780, cls: "box ux-picker ux-start", onClose: () => finish({ start: "skip" }) });
  bindCards(p.el, m => { sel = m; });
  p.el.querySelectorAll("[data-ux-start]").forEach(b => b.onclick = () => {
    storeMode(sel);
    if (b.dataset.uxStart === "empty") { State.data.Settings.GuideHidden = true; save(); }   // the user chose no guide (it can be switched on again in Settings)
    finish({ start: b.dataset.uxStart, mode: sel }); p.close();
  });
  p.el.querySelector("[data-ux-skip]").onclick = () => { finish({ start: "skip" }); p.close(); };
}
