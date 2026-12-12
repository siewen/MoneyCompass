// MC-UX-01 §38–40: Settings in categories and a short Profile summary for the new modes (Modern, Workspace, Simple).
// The existing Settings cards are MOVED into one category at a time: the same elements with their existing handlers, so no control is
// duplicated and nothing new is stored. Classic keeps its Settings and Profile exactly as they are (this file is not called there).
import { T, license } from "../core.js";
import { esc } from "../ui.js";
import { uiMode } from "./modes.js";

/** Categories, the existing cards (by their heading) that belong to each, and where the settings apply. */
export const SETTING_CATS = [
  { id: "general", label: "General", scope: "This profile (the language is also remembered by this browser)", cards: ["Language", "Currency", "General"] },
  { id: "appearance", label: "Appearance", scope: "This browser, all profiles", cards: ["Appearance"] },
  { id: "interface", label: "Interface mode", scope: "This browser, all profiles", cards: ["Interface mode"] },
  { id: "security", label: "Security & Privacy", scope: "This profile (fingerprint or face: this device only)", cards: ["Security & Privacy", "Password for profile files"] },
  { id: "backup", label: "Backup & Recovery", scope: "This profile, with a backup file on this device", cards: ["Backup & Restore", "Automatic backup"] },
  { id: "modules", label: "Modules & Navigation", scope: "This profile", cards: ["Modules", "Navigation Order"] },
  { id: "data", label: "Privacy & Data", scope: "This profile, and this browser for deleting everything", cards: ["Privacy & Data", "Financial Data Sources"] },
  { id: "licence", label: "Licence & Activation", scope: "This browser", cards: [] },
  { id: "about", label: "About & status", scope: "", cards: ["System Status"] },
  { id: "advanced", label: "Advanced", scope: "Depends on the option", cards: ["Reset"] },
];
let lastCat = "general";

/** Settings dialog of a new mode: a category list, one category shown at a time. `open` = a category id to show first. */
export function settingsCategories(el, { open, openProfile, close } = {}) {
  if (uiMode() === "classic") return;
  const cards = [...el.querySelectorAll(".nw-card.st-c")];
  const title = c => c.querySelector(".st-h h3")?.textContent.trim() || "";
  const byTitle = new Map(cards.map(c => [title(c), c]));
  const pro = license.isPro;
  const box = document.createElement("div"); box.className = "ux-set";
  box.innerHTML = `<div class="ux-set-nav" role="tablist" aria-orientation="vertical" aria-label="${esc(T("Settings categories"))}">${SETTING_CATS.map(c =>
      `<button type="button" role="tab" id="ux-cat-${c.id}" data-ux-cat="${c.id}" aria-controls="ux-pane-${c.id}">${esc(T(c.label))}</button>`).join("")}</div>
    <div class="ux-set-panes">${SETTING_CATS.map(c => `<section class="ux-set-pane" role="tabpanel" id="ux-pane-${c.id}" aria-labelledby="ux-cat-${c.id}" data-ux-pane="${c.id}" hidden>
      <h3 class="ux-set-h">${esc(T(c.label))}</h3>${c.scope ? `<p class="ux-set-scope">${esc(T("Applies to: {0}", T(c.scope)))}</p>` : ""}<div class="ux-set-cards"></div></section>`).join("")}</div>`;
  const used = new Set();
  for (const c of SETTING_CATS) {
    const dst = box.querySelector(`[data-ux-pane="${c.id}"] .ux-set-cards`);
    for (const t of c.cards) { const card = byTitle.get(T(t)); if (card) { dst.append(card); used.add(card); } }
  }
  // Licence: a summary and the way to the existing licence card in Profile (activation stays in one place)
  box.querySelector('[data-ux-pane="licence"] .ux-set-cards').innerHTML = `<div class="nw-card st-c"><p><b>${esc(pro ? T("MoneyCompass Pro – licence active") : T("Free version"))}</b></p>
    <p class="hint">${esc(pro ? T("Your licence is stored in this browser. You can remove it in Profile.") : T("Pro features stay locked until a licence key is activated. The key is entered in Profile."))}</p>
    <div class="st-btns"><button type="button" class="btn second" data-ux-licence>${esc(T("Open licence & activation…"))}</button></div></div>`;
  box.querySelector("[data-ux-licence]").onclick = () => { close?.(); openProfile?.(); };
  // any card not listed above is kept, in Advanced (nothing is lost if a card is added later)
  const adv = box.querySelector('[data-ux-pane="advanced"] .ux-set-cards');
  cards.filter(c => !used.has(c)).forEach(c => adv.append(c));
  // the old containers: the "Advanced Settings" button and fold are not needed in a category view
  el.querySelector('[data-action="adv-open"]')?.remove();
  const sum = el.querySelector(".nw-sum");
  for (const old of el.querySelectorAll(".st-g, #st-adv")) {
    old.querySelectorAll(":scope > summary").forEach(x => x.remove());
    const rest = [...old.querySelectorAll(":scope > *, :scope > .st-ag > *")].filter(x => !x.classList.contains("st-ag") && x.textContent.trim());
    rest.forEach(x => adv.append(x));
    old.remove();
  }
  (sum || el.querySelector(".nw-hd")).after(box);
  el.classList.add("ux-set-on");
  const tabs = [...box.querySelectorAll("[data-ux-cat]")];
  const show = id => {
    lastCat = id;
    tabs.forEach(b => { const on = b.dataset.uxCat === id; b.setAttribute("aria-selected", String(on)); b.tabIndex = on ? 0 : -1; b.classList.toggle("on", on); });
    box.querySelectorAll("[data-ux-pane]").forEach(p => p.hidden = p.dataset.uxPane !== id);
  };
  tabs.forEach((b, i) => {
    b.onclick = () => show(b.dataset.uxCat);
    b.onkeydown = e => {
      const k = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 }[e.key];
      if (k) { e.preventDefault(); const n = tabs[(i + k + tabs.length) % tabs.length]; n.focus(); show(n.dataset.uxCat); }
      else if (e.key === "Home" || e.key === "End") { e.preventDefault(); const n = tabs[e.key === "Home" ? 0 : tabs.length - 1]; n.focus(); show(n.dataset.uxCat); }
    };
  });
  show(typeof open === "string" && SETTING_CATS.some(c => c.id === open) ? open : lastCat);
}

/** Profile of a new mode: Profile summarises, Settings configures – links to the detailed settings categories. */
export function profileLinks(el, openOptions, close) {
  if (uiMode() === "classic") return;
  const at = el.querySelector(".nw-ph"); if (!at) return;
  const bar = document.createElement("div"); bar.className = "ux-prof-links";
  bar.innerHTML = `<span>${esc(T("Detailed settings:"))}</span>${[["security", "Security & Privacy"], ["backup", "Backup & Recovery"], ["licence", "Licence & Activation"], ["general", "All settings"]].map(([id, l]) =>
    `<button type="button" class="ux-btn small" data-ux-set="${id}">${esc(T(l))}</button>`).join("")}`;
  at.after(bar);
  el.classList.add("ux-prof");
  bar.querySelectorAll("[data-ux-set]").forEach(b => b.onclick = () => { close?.(); openOptions(b.dataset.uxSet); });
}
