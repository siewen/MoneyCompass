// MC-RELEASE-01 (FR-05): the search of the top bar. One window with the recorded entries that match (expenses, money received, transfers to savings),
// the same in every interface mode. It uses the filter of the Transactions page and reads the open profile only.
import { T, State, pln, fmtDate, today, currentName } from "./core.js";
import { esc, popup } from "./ui.js";
import { App } from "./app.js";
import { txRows, txMatches, KIND_TEXT } from "./ux/views.js";
import { openExpenseEdit, showInfo } from "./pages-main.js";

const STEP = 50;
let openBox = null;

/** The entries that match a search text, newest first. */
export const searchEntries = (text, d = State.data) => { const q = text.trim(); return q ? txRows(d).filter(r => txMatches(r, q)) : []; };

function resultsHtml(text, limit) {
  const q = text.trim(), list = searchEntries(q);
  if (!q) return `<p class="hint">${esc(T("Type a shop, a category, a description or an amount."))}</p>`;
  if (!list.length) return `<div class="search-none" data-search-none><b>${esc(T("No entry matches “{0}”.", q))}</b>
    <p class="hint">${esc(T("Searched: {0} recorded entries of the profile “{1}” (expenses, money received, transfers). Goals, loans and settings are not searched.", txRows().length, currentName()))}</p></div>`;
  const sign = r => r.kind === "expense" ? "−" : r.kind === "received" ? "+" : "";
  return `<table class="rate-table search-table"><caption class="sr-only">${esc(T("Search results"))}</caption>
    <thead><tr><th scope="col">${esc(T("Date"))}</th><th scope="col">${esc(T("Description"))}</th><th scope="col">${esc(T("Category"))}</th><th scope="col">${esc(T("Amount"))}</th></tr></thead>
    <tbody>${list.slice(0, limit).map(r => `<tr data-search-row><td>${esc(fmtDate(r.t))}${r.t > today() ? ` <small>${esc(T("planned"))}</small>` : ""}</td>
      <td><button type="button" class="search-open" data-hit="${esc(r.kind)}:${esc(r.id)}" title="${esc(r.kind === "expense" ? T("Change") : T("Details"))}">${esc(r.name)}</button></td>
      <td>${esc(r.catText)}<small>${esc(T(KIND_TEXT[r.kind]))}</small></td><td>${sign(r)}${esc(Number.isFinite(r.amount) ? pln(r.amount) : "–")}</td></tr>`).join("")}</tbody></table>
    ${list.length > limit ? `<button type="button" class="btn second small" data-search-more>${esc(T("Show {0} more", Math.min(STEP, list.length - limit)))}</button>` : ""}`;
}

/** Opens the search window (or searches again in the open one). */
export function openSearch(text = "") {
  if (openBox && !openBox.closed) { const i = openBox.el.querySelector("input"); i.value = text; i.dispatchEvent(new Event("input")); i.focus(); return openBox; }
  let limit = STEP;
  const box = popup(`<div class="box-head"><span class="box-icon">🔍</span><h2>${esc(T("Search"))}</h2><button type="button" class="nw-x" data-close aria-label="${esc(T("Close"))}">✕</button></div>
    <label class="search-in"><span class="sr-only">${esc(T("Search expenses and transactions"))}</span><input type="search" name="search-text" value="${esc(text)}" placeholder="${esc(T("Search expenses and transactions"))}" autocomplete="off"></label>
    <p class="hint" role="status" aria-live="polite" data-search-count></p><div data-search-results></div>`, { width: 820, cls: "box search-box", onClose: () => { App.refresh = refresh; openBox = null; } });
  const input = box.el.querySelector("input"), out = box.el.querySelector("[data-search-results]"), count = box.el.querySelector("[data-search-count]");
  const draw = () => {
    const n = searchEntries(input.value).length;
    count.textContent = input.value.trim() ? (n === 1 ? T("1 entry found") : T("{0} entries found", n)) : "";
    out.innerHTML = resultsHtml(input.value, limit);
    out.querySelectorAll("[data-hit]").forEach(b => b.onclick = () => { const [k, id] = b.dataset.hit.split(":"); if (k === "expense") openExpenseEdit(id); else showInfo(k, id); });
    const more = out.querySelector("[data-search-more]"); if (more) more.onclick = () => { limit += STEP; draw(); };
  };
  // An entry changed or deleted from here: the results follow
  const refresh = App.refresh; App.refresh = (...a) => { refresh(...a); if (openBox === box && !box.closed) draw(); };
  input.oninput = () => { limit = STEP; draw(); };
  openBox = box; draw();
  return box;
}
