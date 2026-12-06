// MoneyCompass web: the window, the tabs and starting up.
import "./glossary.js";
import "./alive.js";
import { store, T, State, startStorage, reloadCurrent, saveStatus, storageReady, hasUnsavedChanges, flush, license, moduleOn, MODULES, lang, currentName, save, lastSaveFailed, summary, fmtDate, changedSinceFile, LANGS } from "./core.js";
import { esc, popup, toast } from "./ui.js";
import { Calc, pln, restoreFromBin, binLabel, categoryLabel, today, addDays, parseDate, unreadableFields, isMoneyField } from "./core.js";
import { startLock, lock, hasPin } from "./lock.js";
import { startBackup, drawBackupBar, backupProfileChanged, backupInfo } from "./backup.js";
import { smartImport, openImportCenter } from "./import.js";
import { Reports } from "./reports.js";
import { openSavingsCheck } from "./savings-check.js";
import { linkCards } from "./card-links.js";
import { maybeHint } from "./page-hints.js";
import { App } from "./app.js";
import { Rates } from "./rates.js";
import { WEB_VERSION, WEB_BUILD, WEB_DATE } from "./version.js";
import { ico } from "./nw.js";
import { openGuide, shouldShowGuide } from "./guide.js";
import { openTour, shouldTour } from "./tour.js";
import { hasNews, openNews } from "./news.js";
import { Overview, Income, Expenses, Emergency, Portfolio, bindBin, manageCategories } from "./pages-main.js";
import { Savings, Goals, Loans, Budget, openOptimize, openBankImport } from "./pages-pro.js";
import { Calendar } from "./calendar.js";
import { Taxes } from "./taxes.js";
import { OptCenter } from "./optcenter.js";
import { NetWorth } from "./networth.js";
import { Investments } from "./investments.js";
import { remindAtStart, reminders, openReminder } from "./advice.js";
import { openSearch } from "./search.js";
import { advisorPanelHtml } from "./assessment.js";
import { startDemo, leaveDemo, isDemo } from "./demo.js";
import { uiMode, navModel, routeLabel, hubOf, hasModeChoice } from "./ux/modes.js";
import { decorate, Transactions, setRouteSource, backupStatus } from "./ux/views.js";
import { openModePicker, gettingStarted } from "./ux/picker.js";
import { openProfile, openOptions, openHelp, openExport, openImport, openDelete, avatar, loadProfileFile, saveProfileFile, openLanguage, setLanguage, openRecovery, openConflict, openAmountFix } from "./dialogs.js";

const ACCENT = { overview: "#0F766E", optcenter: "#0891B2", networth: "#7C3AED", income: "#1D4ED8", expenses: "#C2410C", emergency: "#B45309", portfolio: "#15803D", goals: "#0E7490", loans: "#BE123C", budget: "#4338CA", calendar: "#0369A1", taxes: "#0F766E", investments: "#CA8A04", reports: "#0E7490", savings: "#7E22CE", transactions: "#0E7490" };
const MODULE_PAGES = { goals: Goals, loans: Loans, budget: Budget, calendar: Calendar, taxes: Taxes, investments: Investments };
let current = "overview";

function tabs() {
  const list = [Overview, OptCenter, Income, Expenses, Emergency, Portfolio, NetWorth];
  // Savings goals are part of the Budget plan (Pro), not a tab of their own
  for (const m of MODULES) if (moduleOn(m.code) && m.code !== "goals") list.push(MODULE_PAGES[m.code]);
  list.push(Savings, Reports);
  if (uiMode() === "workspace" || uiMode() === "simple") list.push(Transactions);   // MC-UX-01: a view of the recorded entries (no data of its own)
  // Pro: your own menu order (pages not in it keep their usual place)
  const order = license.isPro && Array.isArray(State.data.Settings.TabOrder) ? State.data.Settings.TabOrder : null;
  if (!order) return list;
  const known = list.filter(t => order.includes(t.route)).sort((a, b) => order.indexOf(a.route) - order.indexOf(b.route));
  const out = [...known];
  list.forEach((t, i) => { if (!order.includes(t.route)) out.splice(Math.min(i, out.length), 0, t); });
  return out;
}
/** Move a page in the menu (Pro): to the place of another page, or one up/down. */
export function moveTab(route, target) {
  const routes = tabs().map(t => t.route), from = routes.indexOf(route);
  let to = typeof target === "number" ? from + target : routes.indexOf(target);
  if (from < 0 || to < 0 || to >= routes.length || from === to) return;
  routes.splice(to, 0, routes.splice(from, 1)[0]);
  State.data.Settings.TabOrder = routes; save(); buildShell();
}

// Line icons for the tabs (shown in the beta design's side menu)
const I = d => `<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" fill-opacity=".16" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const TAB_ICON = {
  networth: I('<path d="M4 20V10M10 20V4M16 20v-7M22 20H2"/><path d="M3 8l5-4 5 3 7-5"/>'),
  optcenter: I('<path d="M9 18h6M10 21h4"/><path d="M12 3a6 6 0 0 0-3.500 10.900c.700.600 1 1.300 1 2.100h5c0-.800.300-1.500 1-2.100A6 6 0 0 0 12 3z"/>'),
  overview: I('<path d="M3 11l9-8 9 8"/><path d="M5 10v10h5v-6h4v6h5V10"/>'),
  income: I('<rect x="3" y="6" width="18" height="14" rx="3"/><path d="M3 10h18"/><circle cx="16.5" cy="15" r="1.2"/>'),
  expenses: I('<path d="M3 4h2l2.5 11h10l2-8H6.500"/><circle cx="9" cy="19.500" r="1.400"/><circle cx="17" cy="19.500" r="1.400"/>'),
  emergency: I('<path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>'),
  portfolio: I('<path d="M5 12a7 5.500 0 0 1 7-5.500c3 0 5 1.200 6 3l2-.5v4l-2 .5c-.5 1-1.300 1.700-2.300 2.200V19h-3v-1.500h-3.400V19H7.300v-3.600C5.800 14.500 5 13.300 5 12z"/><circle cx="15" cy="11" r=".9"/>'),
  goals: I('<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1.500"/>'),
  loans: I('<path d="M3 9l9-5 9 5z"/><path d="M5.500 9v9M10 9v9M14 9v9M18.500 9v9"/><path d="M3 21h18"/>'),
  budget: I('<rect x="5" y="4" width="14" height="17" rx="2.500"/><path d="M9 2.500h6v3H9zM9 11h6M9 15h6"/>'),
  taxes: I('<circle cx="8" cy="8" r="2.500"/><circle cx="16" cy="16" r="2.500"/><path d="M18 5L6 19"/>'),
  calendar: I('<rect x="3" y="5" width="18" height="16" rx="2.500"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M12 14h2M8 17.500h2"/>'),
  investments: I('<path d="M3 17l5-5 4 3 8-8"/><path d="M15 7h5v5"/><path d="M3 21h18"/>'),
  savings: I('<path d="M12 4v16M7 20h10M5 7h14"/><path d="M5 7l-3 7a3 3 0 0 0 6 0zM19 7l-3 7a3 3 0 0 0 6 0z"/>'),
  transactions: I('<path d="M4 6h16M4 12h16M4 18h10"/><circle cx="19" cy="18" r="1.200"/>'),
  reports: I('<rect x="4" y="11" width="4" height="9" rx="1"/><rect x="10" y="5" width="4" height="15" rx="1"/><rect x="16" y="13" width="4" height="7" rx="1"/>'),
};
/** MoneyCompass has one design: Emerald (dark green, side menu on wide screens, bottom bar on phones). */
const beta = () => "emerald";
/** Side menu: "auto" folds to icons and opens when the mouse is on it, "pinned" stays open. */
const side = () => { try { return localStorage.getItem("mc-side") || "pinned"; } catch { return "auto"; } };
function toggleSide() {
  const v = side() === "pinned" ? "auto" : "pinned";
  try { localStorage.setItem("mc-side", v); } catch { /* private window */ }
  document.documentElement.dataset.side = v;
  // Folding: close it right away, even though the mouse is still on it (it opens again once the mouse leaves and comes back)
  const top = document.querySelector(".top");
  if (top) { top.classList.remove("open"); top.dataset.hold = v === "auto" ? "1" : ""; }
  const b = document.querySelector(".side-toggle"); if (b) { b.textContent = v === "pinned" ? "‹" : "›"; b.title = T(v === "pinned" ? "Fold the menu (it opens when you point at it)" : "Keep the menu open"); }
}

function applyTheme() {
  const pick = store.get("mc-theme"), h = new Date().getHours();
  const th = pick === "auto" ? (h >= 7 && h < 19 ? "hell" : "dark") : pick === "hell" ? "hell" : "dark";
  document.documentElement.dataset.theme = th;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", th === "hell" ? "#DCE3E0" : "#121615");
  document.documentElement.dataset.design = "emerald";
  document.documentElement.dataset.side = side();
  document.documentElement.dataset.ui = uiMode();   // MC-UX-01: Classic, Modern, Workspace or Simple (a presentation preference of this device)
}

App.applyTheme = applyTheme;
setInterval(() => { if (store.get("mc-theme") === "auto") applyTheme(); }, 300000);   // Auto: light by day, dark in the evening
let shellProfile = "";
function buildShell() {
  applyTheme();
  document.documentElement.lang = lang();
  document.title = "MoneyCompass";
  const list = tabs();
  if (!list.some(t => t.route === current)) current = "overview";
  // Sidebar like the mockup: the pages, then a line with Reports and Settings at the bottom
  const NAMES = { income: "Income", expenses: "Expenses", emergency: "Emergency Fund", portfolio: "My Savings", loans: "Loans & Debts", budget: "Budget Plan", savings: "Compare Offers" };
  const tabBtn = t => `<button class="tab${t.route === "reports" ? " tab-reports" : ""}" data-tab="${t.route}" style="--accent:${ACCENT[t.route]}"><span class="ti">${TAB_ICON[t.route] || ""}</span><span class="tl">${esc(lang() === "en" && NAMES[t.route] || T(t.title))}${t.route === "investments" ? ` <span class="beta-tag">${esc(T("Beta"))}</span>` : ""}</span></button>`;
  const main = list.filter(t => t.route !== "reports"), foot = list.filter(t => t.route === "reports");
  const mode = uiMode(), model = navModel(mode, list.filter(t => t.route !== "transactions").map(t => t.route), !!(license.isPro && Array.isArray(State.data.Settings.TabOrder)));
  const modeBtn = (r, label, hub = "") => `<button class="tab" data-tab="${r}"${hub ? ` data-hub="${hub}"` : ""} title="${esc(label)}" style="--accent:${ACCENT[r]}"><span class="ti">${TAB_ICON[r] || ""}</span><span class="tl">${esc(label)}${r === "investments" ? ` <span class="beta-tag">${esc(T("Beta"))}</span>` : ""}</span></button>`;
  const navItems = mode === "workspace" || mode === "modern" ? model.map(g => `<div class="nav-group" role="group" aria-label="${esc(T(g.label))}"><span class="nav-gl" aria-hidden="true">${esc(T(g.label))}</span>${g.routes.map(r => modeBtn(r, routeLabel(r, mode))).join("")}</div>`).join("")
    : mode === "simple" ? model.map(h => modeBtn(h.routes[0], T(h.label), h.id)).join("")
    : `${main.map(t => tabBtn(t)).join("")}${foot.map(tabBtn).join("")}`;
  document.getElementById("app").innerHTML = `
    <header class="top">
      <button class="side-toggle" data-act="side" title="${esc(T(side() === "pinned" ? "Fold the menu (it opens when you point at it)" : "Keep the menu open"))}">${side() === "pinned" ? "‹" : "›"}</button>
      <a class="brand" href="../index.html" title="MoneyCompass"><img src="brand.svg" alt=""><span class="bt"><span class="bn"><i>Money</i><b>Compass</b></span></span></a>
      <nav class="tabs" id="tabs" aria-label="${esc(T("Main menu"))}">${navItems}<div class="side-card"><span class="sc-ic">${I('<rect x="5" y="11" width="14" height="10" rx="2.500"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><circle cx="12" cy="16" r="1.300"/>')}</span><b>${esc(T("Your entries are stored on this device"))}</b></div><button class="tab tab-settings" data-act="options" style="--accent:#9AA9A4"><span class="ti">${I('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.100-1.500 1.700 1.700 0 0 0-1.800.3l-.1.1a2 2 0 1 1-2.800-2.800l.1-.1a1.700 1.700 0 0 0 .3-1.800 1.700 1.700 0 0 0-1.500-1H3a2 2 0 1 1 0-4h.1a1.700 1.700 0 0 0 1.500-1.100 1.700 1.700 0 0 0-.3-1.800l-.1-.1a2 2 0 1 1 2.800-2.800l.1.1a1.700 1.700 0 0 0 1.800.3H9a1.700 1.700 0 0 0 1-1.500V3a2 2 0 1 1 4 0v.1a1.700 1.700 0 0 0 1 1.500 1.700 1.700 0 0 0 1.800-.3l.1-.1a2 2 0 1 1 2.800 2.800l-.1.1a1.700 1.700 0 0 0-.3 1.800V9a1.700 1.700 0 0 0 1.500 1H21a2 2 0 1 1 0 4h-.1a1.700 1.700 0 0 0-1.500 1z"/>')}</span><span class="tl">${esc(T("Settings"))}</span></button></nav>
    </header>
    <div class="topbar">
      <label class="tb-search">${I('<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>')}<input type="search" id="tb-search" placeholder="${esc(T("Search expenses and transactions"))}" aria-label="${esc(T("Search expenses and transactions"))}" autocomplete="off"></label>
      <button class="tb-btn tb-find" data-act="search" title="${esc(T("Search expenses and transactions"))}" aria-label="${esc(T("Search expenses and transactions"))}">${I('<circle cx="11" cy="11" r="6.500"/><path d="M16 16l4.500 4.500"/>')}</button>
      <button class="tb-btn" data-act="import" title="${esc(T("Import a bank statement (CSV) – current or savings account. You can also drop the file onto the app."))}">${I('<path d="M12 15V4M7.500 8.500L12 4l4.500 4.500M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4"/>')}<span class="tb-l">${esc(T("Import"))}${license.isPro ? "" : " 🔒"}</span></button>
      <button class="tb-btn" data-act="export" title="${esc(T("Export"))}">${I('<path d="M12 4v11M7.500 10.500L12 15l4.500-4.500M4 15v4a1 1 0 001 1h14a1 1 0 001-1v-4"/>')}<span class="tb-l">${esc(T("Export"))}</span></button>
      <button class="tb-save" id="tb-save" data-act="savestate" role="status" aria-live="polite"></button>
      ${mode === "classic" ? "" : (() => { const [bt, bc] = backupStatus(); return `<span class="tb-net" id="tb-net" role="status" ${navigator.onLine === false ? "" : "hidden"}>${esc(T("Offline"))}</span><button class="tb-bk ${bc}" data-act="options" title="${esc(T("Automatic backup: {0}", T(bt)))}">${I('<path d="M7 18a5 5 0 1 1 1-9.900A6 6 0 0 1 19 10a4 4 0 0 1-1 8z"/>')}<span class="tb-l">${esc(T("Backup: {0}", T(bt)))}</span></button>`; })()}
      <button class="tb-bell" data-act="bell" title="${esc(T("Notifications"))}" aria-label="${esc(T("Notifications"))}">${I('<path d="M6 16V11a6 6 0 0 1 12 0v5l1.500 2h-15z"/><path d="M10 21h4"/>')}<span class="bell-n" id="bell-n" hidden></span></button>
      <button class="me-row profile-btn" data-act="me" title="${esc(T("Profile: {0}", currentName()))}">${avatar(36)}
        <span class="me-text"><b>${esc(currentName())}</b><small class="me-badge ${license.isPro ? "pro" : "demo"}">${esc(license.isPro ? T("Pro Plan") : isDemo() ? T("Demo") : T("Free version"))}</small></span>
        <span class="me-more" aria-hidden="true">⌄</span></button>
    </div>
    ${license.isPro ? "" : `<div class="free-bar">${esc(T("Free web version."))} <a href="#" data-act="profile">${esc(T("Enter license key"))}</a></div>`}
    <div class="page-head"><h1 id="page-title"></h1><button class="btn main small head-import" id="head-import" hidden></button></div>
    <main id="page"></main>
    <div id="amounts-bar" class="backup-bar" hidden></div>
    <div id="backup-bar" class="backup-bar" hidden></div>
    <div id="update-bar" class="backup-bar" hidden></div>
    <button class="help-fab" data-act="help-menu" title="${esc(T("Help & About"))}">?</button>`;
  drawUpdateBar();
  document.querySelectorAll("[data-tab]").forEach(b => b.onclick = () => App.go(b.dataset.tab));
  // Pro: drag a page up or down in the side menu to change the order
  if (license.isPro && matchMedia("(hover: hover)").matches) document.querySelectorAll("#tabs [data-tab]").forEach(b => {
    b.draggable = true;
    b.addEventListener("dragstart", e => { e.dataTransfer.setData("text/mc-tab", b.dataset.tab); e.dataTransfer.effectAllowed = "move"; b.classList.add("dragging-tab"); });
    b.addEventListener("dragend", () => b.classList.remove("dragging-tab"));
    b.addEventListener("dragover", e => { if ([...e.dataTransfer.types].includes("text/mc-tab")) { e.preventDefault(); b.classList.add("drop-tab"); } });
    b.addEventListener("dragleave", () => b.classList.remove("drop-tab"));
    b.addEventListener("drop", e => { const r = e.dataTransfer.getData("text/mc-tab"); b.classList.remove("drop-tab"); if (r) { e.preventDefault(); e.stopPropagation(); moveTab(r, b.dataset.tab); } });
  });
  const acts = { savestate: explainSaveState, import: () => openImportCenter(), options: () => openOptions(), add: addTransaction, bell: bellMenu, search: () => openSearch(), delete: openDelete, export: openExport, profile: openProfile, install, exit: closeApp, lang: () => openLanguage(), data: dataMenu, side: toggleSide, me: meMenu };
  document.querySelectorAll("[data-act]:not(.help-fab)").forEach(b => b.onclick = ev => { ev.preventDefault(); acts[b.dataset.act](); });
  document.querySelectorAll("[data-nav]").forEach(b => b.onclick = () => App.go(b.dataset.nav));
  const sb = document.getElementById("tb-search");
  if (sb) sb.onkeydown = e => { if (e.key !== "Enter" || !sb.value.trim()) return; e.preventDefault(); openSearch(sb.value.trim()); sb.value = ""; };   // FR-05: the results at once, in every mode
  updateBell(); drawSaveState();
  setupHelpButton();
  // Another profile now? Read its backup state; otherwise only draw the bar again
  if (shellProfile !== State.id) { shellProfile = State.id; backupProfileChanged(); } else drawBackupBar(saveProfileFile);
  render();
  fitTabs();
  // Folded side menu: opens while the mouse is on it. On touch screens (phones, the open Z Fold) it opens with the arrow instead,
  // because a tap would leave it open over the page.
  const top = document.querySelector(".top");
  if (top && matchMedia("(hover: hover)").matches) {
    top.addEventListener("mouseenter", () => { if (!top.dataset.hold) top.classList.add("open"); });
    top.addEventListener("mouseleave", () => { top.classList.remove("open"); top.dataset.hold = ""; });
  }
}

/** Top bar "Add Transaction": opens Expenses at the form for a new expense. */
function addTransaction() {
  const go = () => { const f = document.getElementById("expense-form"); if (f) { f.scrollIntoView({ block: "center" }); f.querySelector("input,select")?.focus(); } };
  if (current === "expenses") go(); else { App.go("expenses"); setTimeout(go, 400); }
}
/** The bell: what needs your attention (ended promotions, backup, budget limits, payments due) – plus news and what was deleted. */
const BIN_KIND = { expense: "Expenses", income: "Income", received: "Imported inflows", holding: "Savings", offer: "Compare offers", goal: "Savings goals", loan: "Loans & debts", budget: "Budget limit", recurring: "Regular payments" };
function notices() {
  const out = [], d = State.data;
  for (const r of reminders(d)) out.push({ i: r.icon, t: r.text, k: r.key, reminder: r });   // MC-RELEASE-01 (FR-06, FR-08): promotions and terms that end
  const b = backupInfo();
  if (State.conflict) out.push({ i: "⚠️", t: T("Two versions of this profile: choose which one to keep."), act: "conflict" });
  if (saveStatus() === "failed") out.push({ i: "⚠️", t: T("Your latest changes are not saved yet. MoneyCompass keeps trying."), act: "savestate" });
  if (State.recovery) out.push({ i: "⚠️", t: State.recovery.kind === "stale" ? T("This profile has stored data that this window did not load (it could not be read when the window opened, or another window changed it). Nothing was overwritten, and saving is paused. Reload the page to continue with the stored data.") : T("The saved data of this profile could not be read. Saving is paused until you recover it."), act: "recovery" });
  if (b.status === "paused" || b.status === "error") out.push({ i: "🛡️", t: T(b.status === "paused" ? "Automatic backup is waiting for your browser's permission." : "The automatic backup could not be written."), act: "options" });
  if (moduleOn("budget")) for (const bu of (d.Budgets || []).filter(x => x.MonthlyLimit > 0)) {
    const pc = Math.round(Calc.spentThisMonth(bu.Category) / bu.MonthlyLimit * 100);
    if (pc >= 100) out.push({ i: "🔴", t: T("{0} is over its monthly limit ({1}%)", categoryLabel(bu.Category), pc), go: "budget" });
    else if (pc >= 80) out.push({ i: "🟠", t: T("{0} has used {1}% of its monthly limit", categoryLabel(bu.Category), pc), go: "budget" });
  }
  if (moduleOn("calendar")) for (const r of (d.Recurring || []).filter(r => r.Active !== false && r.Kind !== "saving" && r.Amount > 0)) {
    const n = Calc.nextPayment(r, today()); if (n && n <= addDays(today(), 7) && !(r.EndDate && n > parseDate(r.EndDate))) out.push({ i: "📅", t: T("{0}: {1} due on {2}", r.Name || categoryLabel(r.Category), pln(r.Amount), fmtDate(n)), go: "calendar" });
  }
  if (hasNews(false)) out.push({ i: "✨", t: T("New in MoneyCompass – tap to see what's new"), act: "news" });
  return out;
}
function bellMenu() {
  if (document.querySelector(".bell-menu")) { document.querySelectorAll(".bell-menu, .me-shield").forEach(x => x.remove()); return; }
  const r = document.querySelector(".tb-bell").getBoundingClientRect(), list = notices(); try { localStorage.setItem("mc-bell-seen", JSON.stringify(list.map(x => x.k || x.t))); } catch {} try { localStorage.setItem("mc-bell-del", JSON.stringify((State.data.Deleted || []).map(x => x.Id))); } catch {} setTimeout(updateBell, 0); const del = (State.data.Deleted || []).slice(0, 5);
  const shield = document.createElement("div"); shield.className = "help-shield me-shield";
  const menu = document.createElement("div"); menu.className = "tab-menu data-menu bell-menu";
  const when = x => { const m = Math.round((Date.now() - new Date(x.DeletedAt)) / 60000); return m < 1 ? T("just now") : m < 60 ? T("{0} min ago", m) : m < 1440 ? T("{0} h ago", Math.round(m / 60)) : fmtDate(x.DeletedAt.slice(0, 10)); };
  menu.innerHTML = `<h4>${esc(T("Needs your attention"))}</h4>` + (list.length ? list.map((n, k) => `<button class="bn-row" data-n="${k}"><span>${n.i}</span><span>${esc(n.t)}</span></button>`).join("") : `<p>${esc(T("You're all caught up."))}</p>`)
    + `<h4>${esc(T("Recently deleted"))}</h4>` + (del.length ? del.map(x => `<div class="bn-row del"><span>🗑</span><span><b>${esc(binLabel(x).name)}</b><small>${esc(T(BIN_KIND[x.Kind] || x.Kind))} · ${esc(when(x))}</small></span><button class="bn-undo" data-undo="${x.Id}">${esc(T("Restore"))}</button></div>`).join("") : `<p class="bn-none">${esc(T("Nothing deleted recently."))}</p>`)
    + `<button class="bn-row bn-news" data-n="news"><span>✨</span><span>${esc(T("What's new"))} · build ${WEB_BUILD}</span></button>`;
  document.body.append(shield, menu);
  menu.style.top = (r.bottom + 8) + "px"; menu.style.left = Math.max(8, Math.min(r.right - 340, window.innerWidth - 348)) + "px";
  updateBell();
  const close = () => { shield.remove(); menu.remove(); updateBell(); };
  shield.onclick = close;
  document.addEventListener("keydown", function esc2(e) { if (!menu.isConnected) return document.removeEventListener("keydown", esc2); if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc2); document.querySelector(".tb-bell")?.focus(); } });
  setTimeout(() => menu.querySelector("button")?.focus({ preventScroll: true }), 30);
  menu.querySelectorAll("[data-n]").forEach(b => b.onclick = () => { const n = b.dataset.n === "news" ? { act: "news" } : list[+b.dataset.n]; close();
    if (n.reminder) openReminder(n.reminder); else if (n.go) App.go(n.go); else if (n.act === "options") openOptions(); else if (n.act === "recovery") openRecovery(); else if (n.act === "conflict") openConflict(); else if (n.act === "savestate") explainSaveState(); else if (n.act === "news") openNews(true); });
  menu.querySelectorAll("[data-undo]").forEach(b => b.onclick = () => { const e = restoreFromBin(b.dataset.undo); if (e) { toast(T("Restored: {0}.", binLabel(e).name)); App.refresh(); } close(); updateBell(); });
}
const bellSeen = () => { try { return new Set(JSON.parse(localStorage.getItem("mc-bell-seen") || "[]")); } catch { return new Set(); } };
const delSeen = () => { try { return new Set(JSON.parse(localStorage.getItem("mc-bell-del") || "[]")); } catch { return new Set(); } };
setInterval(() => { try { updateBell(); } catch {} }, 1500);
function updateBell() { const n = document.getElementById("bell-n"); if (!n) return; const seen = bellSeen(), ds = delSeen(), c = notices().filter(x => !seen.has(x.k || x.t)).length + (State.data?.Deleted || []).filter(x => !ds.has(x.Id)).length; n.hidden = !c; n.textContent = c; }

// ---------- The profile row: one small menu for profile, options, language, help and closing ----------
function meMenu() {
  if (document.querySelector(".me-menu")) { document.querySelectorAll(".me-menu, .me-shield").forEach(x => x.remove()); return; }
  const btn = document.querySelector(".me-row"), r = btn.getBoundingClientRect();
  const shield = document.createElement("div"); shield.className = "help-shield me-shield";
  const menu = document.createElement("div"); menu.className = "tab-menu data-menu me-menu";
  const mi = d => `<span class="mi">${I(d)}</span>`;
  menu.innerHTML = `<button data-m="profile">${mi('<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4.400 3.600-7 8-7s8 2.600 8 7"/>')}${esc(T("My Profile"))}</button>
    <button data-m="accounts">${mi('<path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><path d="M15 14h3"/>')}${esc(T("Accounts"))}</button>
    <button data-m="categories">${mi('<path d="M3 4h2l2.500 11h10l2-8H6.500"/><circle cx="9" cy="19.500" r="1.400"/><circle cx="17" cy="19.500" r="1.400"/>')}${esc(T("Categories"))}</button>
    <button data-m="guide">${mi('<path d="M5 19c0-3 1-4 3-5M14 4c4 0 6 2 6 6-2 4-5 6-8 7l-5-5c1-3 3-6 7-8z"/><circle cx="14.500" cy="9.500" r="1.500"/>')}${esc(T("Interactive Onboarding"))}</button>
    <button data-m="interface">${mi('<rect x="3" y="4" width="18" height="16" rx="2.500"/><path d="M9 4v16M13 9h5M13 13h5"/>')}${esc(T("Interface mode"))}</button>
    <button data-m="help">${mi('<circle cx="12" cy="12" r="9"/><path d="M9.500 9.500a2.500 2.500 0 1 1 3.500 2.300c-.7.400-1 .9-1 1.700M12 17h.01"/>')}${esc(T("Help"))}</button>
    <button data-m="about">${mi('<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.500h.01"/>')}${esc(T("About"))}</button>
    <hr>
    <button data-m="signout">${mi('<path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4M15 8l4 4-4 4M19 12H9"/>')}${esc(T("Sign Out"))}</button>`;
  document.body.append(shield, menu);
  const w = menu.offsetWidth, h = menu.offsetHeight, below = r.top < window.innerHeight / 2;
  menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - w - 8)) + "px";
  menu.style.top = (below ? Math.min(r.bottom + 6, window.innerHeight - h - 8) : Math.max(8, r.top - h - 6)) + "px";
  const close = () => { shield.remove(); menu.remove(); };
  shield.onclick = close;
  document.addEventListener("keydown", function esc1(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc1); } });
  const run = { interface: openModePicker, guide: () => openGuide(), profile: openProfile, subscription: openProfile, backup: openProfile, options: openOptions, help: openHelp, about, language: () => openLanguage(), accounts: () => App.go("portfolio"), categories: () => manageCategories(), signout: () => installed() ? closeApp() : lock() };
  menu.querySelectorAll("[data-m]").forEach(b => b.onclick = () => { close(); run[b.dataset.m](); });
  menu.querySelectorAll("[data-lang]").forEach(b => b.onclick = () => { close(); setLanguage(b.dataset.lang); });
}

// ---------- One "Data ▾" menu instead of four buttons: import, export, backup, install, delete ----------
function dataMenu() {
  const btn = document.querySelector('[data-act="data"]'), r = btn.getBoundingClientRect();
  // Data in, data out, and deleting. Profiles (load/save) are in the profile panel, installing in the ? menu.
  const items = [
    ["export", "⬇", T("Export report (Excel, PDF, Word)") + (license.isPro ? "" : " 🔒")],
    ["-"],
    ["delete", "🗑", T("Delete data…")],
  ];
  const shield = document.createElement("div"); shield.className = "help-shield";
  const menu = document.createElement("div"); menu.className = "tab-menu data-menu";
  menu.innerHTML = items.map(([k, i, l]) => k === "-" ? "<hr>" : `<button data-d="${k}"${k === "delete" ? ' class="danger-item"' : ""}><span class="mi">${i}</span>${esc(l)}</button>`).join("");
  document.body.append(shield, menu);
  const w = menu.offsetWidth;
  menu.style.left = Math.max(8, Math.min(r.right - w, window.innerWidth - w - 8)) + "px";
  menu.style.top = Math.max(8, Math.min(r.bottom + 6, window.innerHeight - menu.offsetHeight - 8)) + "px";   // the beta side menu has the button low on the screen
  const close = () => { shield.remove(); menu.remove(); };
  shield.onclick = close;
  document.addEventListener("keydown", function esc1(e) { if (e.key === "Escape") { close(); document.removeEventListener("keydown", esc1); } });
  const run = { csv: () => openBankImport(), load: () => loadProfileFile(), export: openExport, save: saveProfileFile, install, delete: openDelete };
  menu.querySelectorAll("[data-d]").forEach(b => b.onclick = () => { close(); run[b.dataset.d](); });
}

// ---------- Many tabs (more modules later): the ones that don't fit go into "More ▾" ----------
function fitTabs() {
  const nav = document.getElementById("tabs");
  if (!nav) return;
  nav.querySelector(".tab-more")?.remove();
  const tabsEls = [...nav.querySelectorAll("[data-tab]")];
  tabsEls.forEach(t => t.hidden = false);
  if (window.innerWidth >= 720) nav.scrollLeft = 0;
  // The beta design shows all tabs in a side menu on wide screens
  if (beta() && window.innerWidth >= 700) return;
  if (window.innerWidth < (beta() ? 700 : 720) || nav.scrollWidth <= nav.clientWidth + 1) return;
  const more = document.createElement("button");
  more.className = "tab tab-more";
  more.textContent = T("More") + " ▾";   // the label first: measured with its real width
  nav.appendChild(more);
  const hidden = [];
  for (let i = tabsEls.length - 1; i >= 0 && nav.scrollWidth > nav.clientWidth + 1; i--) {
    if (tabsEls[i].classList.contains("active")) continue;
    tabsEls[i].hidden = true; hidden.unshift(tabsEls[i]);
  }
  nav.scrollLeft = 0;
  more.onclick = () => {
    const r = more.getBoundingClientRect();
    const shield = document.createElement("div"); shield.className = "help-shield";
    const menu = document.createElement("div"); menu.className = "tab-menu";
    menu.style.left = Math.min(r.left, window.innerWidth - 230) + "px"; menu.style.top = (r.bottom + 4) + "px";
    menu.innerHTML = hidden.map(t => `<button data-t="${t.dataset.tab}" style="color:${ACCENT[t.dataset.tab]}">${esc(t.textContent)}</button>`).join("");
    document.body.append(shield, menu);
    const close = () => { shield.remove(); menu.remove(); };
    shield.onclick = close;
    menu.querySelectorAll("[data-t]").forEach(b => b.onclick = () => { close(); App.go(b.dataset.t); });
  };
}
window.addEventListener("resize", () => { clearTimeout(fitTabs._t); fitTabs._t = setTimeout(fitTabs, 150); });
// The web font makes the tab names a little wider once it has loaded: measure again then
try { document.fonts?.ready.then(() => fitTabs()); } catch { /* old browser */ }

// ---------- The ? button can be dragged anywhere, like in the app ----------
function helpPos() { try { return JSON.parse(store.get("mc-help-pos")) || null; } catch { return null; } }
function placeHelp(fab, pos) {
  if (!pos) { fab.style.left = fab.style.top = ""; return; }
  const x = Math.min(Math.max(8, pos.x), window.innerWidth - 58), y = Math.min(Math.max(70, pos.y), window.innerHeight - 58);
  fab.style.left = x + "px"; fab.style.top = y + "px"; fab.style.right = fab.style.bottom = "auto";
}
function setupHelpButton() {
  const fab = document.querySelector(".help-fab");
  placeHelp(fab, helpPos());
  fab.title = T("Help & about  (drag to move)");
  fab.onclick = null;
  fab.addEventListener("pointerdown", e => {
    const r = fab.getBoundingClientRect(), dx = e.clientX - r.left, dy = e.clientY - r.top, sx = e.clientX, sy = e.clientY;
    let moved = false;
    fab.setPointerCapture(e.pointerId);
    const move = ev => {
      if (!moved && Math.hypot(ev.clientX - sx, ev.clientY - sy) < 6) return;
      moved = true; closeHelpMenu();
      placeHelp(fab, { x: ev.clientX - dx, y: ev.clientY - dy });
    };
    const up = () => {
      fab.removeEventListener("pointermove", move); fab.removeEventListener("pointerup", up);
      if (moved) store.set("mc-help-pos", JSON.stringify({ x: parseFloat(fab.style.left), y: parseFloat(fab.style.top) }));
      else helpMenu();
    };
    fab.addEventListener("pointermove", move); fab.addEventListener("pointerup", up);
  });
}
App.resetHelpButton = () => { store.remove("mc-help-pos"); placeHelp(document.querySelector(".help-fab"), null); };
window.addEventListener("resize", () => { const f = document.querySelector(".help-fab"); if (f) placeHelp(f, helpPos()); });

function helpMenu() {
  // Small buttons above the round ? button, like the app (not a window in the middle)
  if (document.querySelector(".help-menu")) return closeHelpMenu();
  const shield = document.createElement("div"); shield.className = "help-shield";
  const menu = document.createElement("div"); menu.className = "help-menu";
  const items = [["guide", "🧭  " + T("Guide")], ["about", "ℹ  " + T("About")], ["help", "?  " + T("Help")], ["options", "⚙  " + T("Settings")]];
  if (!installed()) items.push(["install", "📲  " + T("Install app")]);
  items.push(["exit", "⏻  " + T("Close")]);
  menu.innerHTML = items.map(([k, t]) => `<button data-m="${k}">${esc(t)}</button>`).join("");
  document.body.append(shield, menu);
  const r = document.querySelector(".help-fab").getBoundingClientRect();
  const h = menu.offsetHeight, w = menu.offsetWidth;
  // Above the button, else below it, else next to it (small or landscape screens)
  let top = r.top - h - 10, left = Math.min(Math.max(8, r.right - w), window.innerWidth - w - 8);
  if (top < 8) top = r.bottom + 10;
  if (top + h > window.innerHeight - 8) {
    top = Math.max(8, window.innerHeight - h - 8);
    left = r.left - w - 10 >= 8 ? r.left - w - 10 : Math.min(r.right + 10, window.innerWidth - w - 8);
  }
  Object.assign(menu.style, { left: left + "px", top: top + "px", right: "auto", bottom: "auto" });
  requestAnimationFrame(() => menu.classList.add("open"));
  shield.onclick = closeHelpMenu;
  menu.querySelectorAll("[data-m]").forEach(b => b.onclick = () => {
    closeHelpMenu();
    const m = b.dataset.m;
    if (m === "guide") openGuide(); else if (m === "help") openHelp(); else if (m === "options") openOptions(); else if (m === "install") install(); else if (m === "exit") closeApp(); else about();
  });
}
function closeHelpMenu() {
  document.querySelectorAll(".help-menu, .help-shield").forEach(x => x.remove());
}
document.addEventListener("keydown", e => { if (e.key === "Escape") closeHelpMenu(); });

// ---------- Install as an app (iPhone, iPad, Mac, Android, Windows) ----------
let installPrompt = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; });
window.addEventListener("appinstalled", () => { installPrompt = null; buildShell(); toast(T("MoneyCompass is installed. Open it from your home screen or apps.")); });
function installed() {
  return matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
}
async function install() {
  if (installPrompt) {
    installPrompt.prompt();
    try { await installPrompt.userChoice; } catch { /* closed */ }
    installPrompt = null;
    return;
  }
  const ua = navigator.userAgent;
  const ios = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const mac = /Macintosh/.test(ua) && !ios;
  const safari = /Safari/.test(ua) && !/Chrome|Chromium|Edg|Firefox|FxiOS|CriOS/.test(ua);
  let steps;
  if (ios) steps = [T("Open this page in Safari."), T("Tap the Share button (the square with the arrow)."), T("Choose \"Add to Home Screen\", then \"Add\".")];
  else if (mac && safari) steps = [T("In the menu bar choose File → \"Add to Dock…\"."), T("Click \"Add\". MoneyCompass then opens from the Dock like any app.")];
  else steps = [T("Open the browser menu (⋮ or …)."), T("Choose \"Install MoneyCompass\" or \"Add to Home screen\".")];
  popup(`<h2 class="popup-title">📲 ${esc(T("Install app"))}</h2>
    <p>${esc(T("Install MoneyCompass like an app: its own icon, full screen, and it also opens without internet."))}</p>
    <ol>${steps.map(x => `<li>${esc(x)}</li>`).join("")}</ol>
    <p class="hint">${esc(T("On iPhone and iPad the installed app has its own storage: if you already entered data in Safari, save your profile there first and load it in the app."))}</p>
    <div class="popup-buttons"><button class="btn main" data-close>${esc(T("OK"))}</button></div>`, { width: 480 });
}

// ---------- "Welcome back" when MoneyCompass opens ----------
// Shown first, before What's new and reminders; next() runs when it is answered.
function welcome(next = () => {}) {
  const d = State.data, s = d.Settings;
  if (!s.AskOnStart) return next();
  if (d.Incomes.length + d.Expenses.length + d.Received.length + d.Holdings.length + d.Offers.length + d.Loans.length + d.Goals.length === 0) return next();
  let action = "continue";
  let details = T("Your data: {0}.", summary(d));
  if (s.LastProfileSaved) details += "\n" + T("Last saved: {0}", fmtDate(s.LastProfileSaved) + " " + String(s.LastProfileSaved).slice(11, 16));
  const p = popup(`<div class="box-head"><span class="box-icon go">👋</span><h2>${esc(T("Welcome back!"))}</h2></div>
    <p class="hint">${esc(details).replace(/\n/g, "<br>")}</p>
    <div class="box-buttons">
      <button class="btn go" data-w="continue">✔ ${esc(T("Continue with my data"))}</button>
      <button class="btn second" data-w="load">📂 ${esc(T("Load a profile…"))}</button>
      <button class="btn danger" data-w="fresh">🗑 ${esc(T("Start fresh…"))}</button></div>
    <p class="hint">${esc(T("Choose exactly what to delete."))}</p>
    <label class="check"><input type="checkbox" name="dontask"><span>${esc(T("Don't ask again when MoneyCompass starts"))}</span></label>
    <p class="hint">${esc(T("You can switch this question back on in Settings → Backup & restore."))}</p>`, { width: 440, cls: "box",
    onClose: () => { if (action === "continue") setTimeout(next, 250); } });
  p.el.querySelectorAll("[data-w]").forEach(b => b.onclick = async () => {
    if (p.el.querySelector('[name="dontask"]').checked) { s.AskOnStart = false; save(); }
    action = b.dataset.w;
    p.close();
    if (action === "load") { await loadProfileFile(); setTimeout(next, 250); }
    else if (action === "fresh") openDelete();
  });
}

// ---------- Terms of use: accepted once (again when they change) ----------
const TERMS_VERSION = "2026-11-01";
function termsGate(next) {
  const s = State.data.Settings;
  if (s.TermsAccepted === TERMS_VERSION || store.get("mc-terms") === TERMS_VERSION) { s.TermsAccepted = TERMS_VERSION; return next(); }
  const p = popup(`<div class="box-head"><span class="box-icon">📜</span><h2>${esc(T("Before you start"))}</h2></div>
    <p>${esc(T("MoneyCompass helps you keep an overview of your money. Please note:"))}</p>
    <ul class="terms-list">
      <li>${esc(T("It does not give financial, investment, tax or legal advice – all results are estimates for information only."))}</li>
      <li>${esc(T("The figures depend on what you enter and on public data, which can be out of date. Always check the bank's own terms before you decide."))}</li>
      <li>${esc(T("You decide what to do with your money and you are responsible for your decisions and for backups of your data."))}</li>
    </ul>
    <p><a href="../terms.html#${lang()}" target="_blank" rel="noopener">${esc(T("Read the full Terms of use"))}</a> · <a href="../privacy.html#${lang()}" target="_blank" rel="noopener">${esc(T("Privacy policy"))}</a></p>
    <label class="check"><input type="checkbox" name="agree"><span>${esc(T("I have read and accept the Terms of use."))}</span></label>
    <div class="box-buttons"><button class="btn main" data-ok disabled>${esc(T("Continue"))}</button></div>`, { width: 520, cls: "box terms-box", onClose: () => { if (s.TermsAccepted !== TERMS_VERSION) setTimeout(() => termsGate(next), 50); } });
  const cb = p.el.querySelector('[name="agree"]'), ok = p.el.querySelector("[data-ok]");
  p.el.querySelectorAll("[data-close]").forEach(x => x.remove());   // must be answered
  cb.onchange = () => { ok.disabled = !cb.checked; };
  ok.onclick = () => { s.TermsAccepted = TERMS_VERSION; store.set("mc-terms", TERMS_VERSION); save(); p.close(); next(); };
}

// ---------- Closing: the "Save your profile before closing?" box ----------
async function closeApp() {
  const s = State.data.Settings;
  const choice = s.CloseChoice || "";
  if (!license.isPro) return finishClose(false);   // the demo keeps no backups: nothing to save before closing
  if (choice === "with") { if (await saveProfileFile()) return savedThenClose(); return; }
  if (choice === "without" || choice === "none") return finishClose(false);
  const d = State.data, kb = new Blob([JSON.stringify(d)]).size, size = kb > 1048576 ? (kb / 1048576).toFixed(1) + " MB" : Math.max(1, Math.round(kb / 1024)) + " KB";
  const stat = (ic, n, l) => `<div class="bk-st"><span>${ico(ic)}<b>${esc(String(n))}</b></span><small>${esc(l)}</small></div>`;
  const p = popup(`<div class="bk-bar"><img src="brand.svg" alt=""><span>MoneyCompass</span><button class="bk-x" data-c="cancel" aria-label="Close">✕</button></div>
    <div class="bk-main"><span class="bk-ic">${ico("save")}</span><div><h2>${esc(T("Create a Backup Before Closing?"))}</h2>
    <p>${esc(T("Your financial profile is stored locally on this device."))}</p>
    <p>${esc(T("Creating a backup allows you to restore your data later or transfer it securely to another device."))}</p></div></div>
    <div class="bk-prev"><span class="bk-sh">${ico("shield")}</span><div><h3>${esc(T("Backup Preview"))}</h3><div class="bk-sts">
      ${stat("list", d.Expenses.length, T("Transactions"))}${stat("bank", d.Holdings.length, T("Accounts"))}${stat("cal", d.Budgets.length, T("Budgets"))}${stat("trend", d.Investments.length, T("Investment Portfolios"))}${stat("db", size, T("Backup Size"))}
    </div></div></div>
    <label class="cl-rem"><input type="checkbox" name="remember"><i></i><span>${esc(T("Don't show this reminder again"))}</span></label>
    <div class="bk-btns"><button class="btn second" data-c="cancel">${esc(T("Cancel"))}</button>
      <button class="btn second" data-c="without">${esc(T("Close Without Backup"))}</button>
      <button class="btn main" data-c="with">${ico("save")}${esc(T("Create Backup & Close"))}</button></div>`, { width: 760, cls: "nw-win bk-win" });
  p.el.querySelectorAll("[data-c]").forEach(b => b.onclick = () => {
    const c = b.dataset.c;
    p.close();
    if (c === "cancel") return;
    if (p.el.querySelector('[name="remember"]').checked) { s.CloseChoice = c; save(); }
    if (c === "with") { saveProfileFile().then(ok => ok && savedThenClose()); }
    else setTimeout(() => finishClose(false), 200);
  });
}
// The browser must finish the download before the window may close (Edge otherwise asks "Your file is still downloading"):
// so after saving, the user closes with one more click
function savedThenClose() {
  const p = popup(`<div class="box-head"><span class="box-icon go">💾</span><h2>${esc(T("Profile saved"))}</h2></div>
    <p class="hint">${esc(T("Your profile file is in your Downloads folder."))}</p>
    <div class="box-buttons"><button class="btn main" data-x="close">⏻ ${esc(T("Close MoneyCompass"))}</button>
    <button class="btn second" data-close>${esc(T("Stay"))}</button></div>`, { width: 420, cls: "box" });
  const btn = p.el.querySelector('[data-x="close"]');
  btn.disabled = true;
  setTimeout(() => { btn.disabled = false; }, 1500);
  btn.onclick = () => { p.close(); setTimeout(() => finishClose(true), 150); };
}

let closing = false;
async function finishClose(fileSaved) {
  save(); await flush();
  closing = true;
  const tryClose = () => { try { window.close(); } catch { /* not allowed */ } try { window.open("", "_self").close(); } catch { /* not allowed */ } };
  tryClose();
  // A browser only closes windows that a script opened. Then show a clean goodbye screen instead of the lock screen
  setTimeout(() => {
    if (window.closed) return;
    closing = false;
    const g = document.createElement("div");
    g.className = "lock-screen bye-screen";
    g.innerHTML = `<div class="lock-box"><img src="../logo.svg" alt="" class="lock-logo"><h2>${esc(T("Goodbye!"))}</h2>
      <p class="hint">${esc(T("Your data is saved. You can close this window now."))}</p>
      <button class="btn second" data-x>${esc(T("Open MoneyCompass again"))}</button></div>`;
    document.body.classList.add("is-locked"); document.body.appendChild(g);
    g.querySelector("[data-x]").onclick = () => { g.remove(); document.body.classList.remove("is-locked"); };
  }, 400);
}

function about() { import("./about-help.js").then(x => x.openAbout({ install, installed })); }

/** Phone: long pages get shorter. Cards fold behind their title (the first ones stay open) and long lists show only the first few rows. */
function shorten(el) {
  if (!matchMedia("(max-width: 700px)").matches) return;
  const cards = [...el.querySelectorAll(".ox .nwp-grid > .nw-card, .ox .nwp-grid3 > .nw-card, .oa-team")];
  cards.forEach((c, i) => {
    const h = c.querySelector(":scope > .oa-top"); if (!h) return;
    const keep = c.classList.contains("nwp-chart") || (i === 1 && c.closest(".ox"));
    h.classList.add("fold-h"); if (!keep) c.classList.add("folded");
    h.addEventListener("click", () => c.classList.toggle("folded"));
  });
  // every other long page: cards after the first two fold behind their heading
  if (!el.querySelector(".ox")) {
    const all = [...el.querySelectorAll(".nw-card, .card")].filter(c => !c.parentElement.closest(".nw-card, .card") && !c.classList.contains("folded") && !c.classList.contains("oa-main") && !c.classList.contains("oa-score") && !c.classList.contains("oa-next") && !c.classList.contains("adv-panel") && c.querySelector("h3"));
    all.forEach((c, i) => {
      if (i < 2 || c.querySelector(":scope > .fold-h")) return;
      const h3 = c.querySelector("h3"); let h = h3; while (h.parentElement !== c) h = h.parentElement;
      if (h.contains(c.querySelector("input,select,textarea,button:not(.pm-btn)")) ) return;   // headings that carry controls stay open
      h.classList.add("fold-h"); c.classList.add("folded");
      h.addEventListener("click", e => { if (e.target.closest("button,select,input,a")) return; c.classList.toggle("folded"); });
    });
  }
  const more = (rows, n, label) => {
    const hide = rows.slice(n); if (!hide.length) return;
    hide.forEach(r => r.classList.add("more-hidden"));
    const b = document.createElement("button"); b.className = "sv-btn sec more-btn"; b.textContent = T(label, hide.length) + " ↓";
    b.onclick = () => { hide.forEach(r => r.classList.remove("more-hidden")); b.remove(); };
    rows[n - 1].after(b);
  };
  el.querySelectorAll(".adv-panel").forEach(p => more([...p.querySelectorAll(".ap-row")], 2, "Show {0} more"));
  more([...el.querySelectorAll(".ox-card")], 3, "Show {0} more");
}

// MC-TECH-01 Rev2 (L-12): while stored amounts cannot be read, every page says so and offers the correction (totals that depend on them show "–")
function drawAmountsBar() {
  const el = document.getElementById("amounts-bar"); if (!el) return;
  const n = State.recovery ? 0 : unreadableFields(State.data).filter(f => isMoneyField(f.field)).length;
  el.hidden = !n;
  el.innerHTML = n ? `<span>${esc(T("{0} stored amount(s) of this profile could not be read. Totals that depend on them are shown as “–” until you correct them; the original values are kept.", n))}</span><button class="btn main small" data-fix-amounts>${esc(T("Correct amounts…"))}</button>` : "";
  el.querySelector("[data-fix-amounts]")?.addEventListener("click", openAmountFix);
}
function render() {
  drawAmountsBar();
  const page = tabs().find(t => t.route === current) || Overview;
  document.querySelectorAll("[data-tab]").forEach(b => b.classList.toggle("active", b.dataset.tab === page.route));
  document.documentElement.style.setProperty("--accent", ACCENT[page.route]);
  document.documentElement.dataset.page = page.route;
  const pt = document.getElementById("page-title"); if (pt) pt.textContent = uiMode() === "classic" ? T(page.title) : routeLabel(page.route);
  if (uiMode() === "simple") { const hubs = navModel("simple", tabs().filter(t => t.route !== "transactions").map(t => t.route)), hub = hubOf(page.route, hubs); document.querySelectorAll("[data-hub]").forEach(b => { b.classList.toggle("active", b.dataset.hub === hub?.id); if (b.dataset.hub === hub?.id) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }); }
  else document.querySelectorAll("#tabs [data-tab]").forEach(b => { if (b.dataset.tab === page.route) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); });
  // Import right where the data goes: Outflows and Inflows (bank statement), Savings (savings account statement)
  const hi = document.getElementById("head-import");
  if (hi) {
    const lock = license.isPro ? "" : " 🔒";
    const what = { expenses: ["⬆ " + T("Import bank statement") + lock, () => smartImport()], income: ["⬆ " + T("Import bank statement") + lock, () => smartImport()],
      portfolio: ["⬆ " + T("Import savings account statement") + lock, () => openSavingsCheck()],
      investments: ["⬆ " + T("Import CSV") + lock, async () => (await import("./invest-import.js")).openInvestImport()] }[page.route];
    hi.hidden = !what; if (what) { hi.textContent = what[0]; hi.onclick = what[1]; }
  }
  const el = document.getElementById("page");
  const y = window.scrollY;
  if (blockedView(el)) return;
  page.render(el);
  const ADV_PAGE = { portfolio: "savings", loans: "debt", emergency: "safety", networth: "wealth", investments: "investment", budget: "goal" };   // the advisor that speaks at the top of the page
  if (ADV_PAGE[page.route]) { try { el.insertAdjacentHTML("afterbegin", advisorPanelHtml(ADV_PAGE[page.route])); } catch (e) { console.warn(e); } }
  if (isDemo()) el.insertAdjacentHTML("afterbegin", `<div class="demo-bar"><b>🧪 ${esc(T("Demo profile"))}</b><span>${esc(T("Made-up numbers to show how MoneyCompass advises you. Your own data is not touched."))}</span><button class="sv-btn" data-leave-demo>${esc(T("Start with my own data"))} →</button></div>`);
  el.querySelectorAll("[data-demo]").forEach(b => b.onclick = async () => { await startDemo(); App.rebuild(); });
  el.querySelectorAll("[data-leave-demo]").forEach(b => b.onclick = async () => { await leaveDemo(); App.rebuild(); });
  el.querySelectorAll("[data-tour]").forEach(b => b.onclick = () => openTour());
  el.querySelectorAll("[data-import-start]").forEach(b => b.onclick = () => smartImport());
  shorten(el);
  bindBin(el);
  const grid = el.querySelector(".grid");
  if (grid) grid.dataset.key = "web2:" + page.route;   // "web2": the new standard order of the cards (orders saved for the old one are not used)
  try { linkCards(el, page.route); } catch (e) { console.warn(e); }
  el.querySelectorAll("[data-go]").forEach(x => x.addEventListener("click", ev => {
    const inner = ev.target.closest("button,a,input,select,label,[data-cat]");
    if (inner && inner !== x) return;
    if (x.dataset.auto) {   // a card that only got a shortcut: leave anything inside it that does its own thing alone
      for (let n = ev.target; n && n !== x; n = n.parentElement) {
        if (n.getAttribute("role") === "button" || n.hasAttribute("tabindex") || n.tagName === "SUMMARY" || [...n.attributes].some(a => a.name.startsWith("data-") && a.name !== "data-go")) return;
      }
    }
    ev.stopPropagation();
    if (x.dataset.go) App.go(x.dataset.go);
  }));
  // Keyboard: every clickable card can be reached with Tab and opened with Enter or Space
  el.querySelectorAll("[data-go]:not(button):not(a)").forEach(x => {
    x.tabIndex = 0; x.setAttribute("role", "link");
    x.addEventListener("keydown", ev => { if ((ev.key === "Enter" || ev.key === " ") && ev.target === x) { ev.preventDefault(); x.click(); } });
  });
  el.querySelectorAll('[data-action="optimize"]').forEach(b => b.onclick = openOptimize);
  el.querySelectorAll("[data-open-opt]").forEach(b => b.onclick = e => { e.stopPropagation(); openOptimize(); });
  el.querySelectorAll('[data-action="export"]').forEach(b => b.onclick = openExport);
  el.querySelectorAll('[data-action="fix-amounts"]').forEach(b => b.onclick = openAmountFix);
  try { decorate(el, page.route); } catch (e) { console.warn("MoneyCompass interface mode:", e); }   // MC-UX-01 (Classic: nothing changes)
  try { maybeHint(page.route, { smartImport, startDemo, openSavingsCheck }); } catch (e) { console.warn(e); }
  window.scrollTo(0, y);
  if (lastSaveFailed()) toast(T("Could not save in this browser. Save your profile to a file to keep your data."), "bad");
}

// ---------- Storage state (MC-DATA-01): what the user sees when the data cannot be used, and whether the latest changes are stored ----------
/** Why the browser storage cannot be used, in words for the user. */
function storageProblemText(s) {
  return ({
    unsupported: T("This browser does not offer the storage MoneyCompass needs. Nothing was changed. Use a current browser in a normal (not private) window."),
    unavailable: T("The browser does not allow MoneyCompass to store data here (for example in a private window, or with site data turned off). Nothing was changed."),
    blocked: T("MoneyCompass is open in another tab with an older version, which keeps the storage busy. Close the other MoneyCompass tabs; this page continues by itself."),
    timeout: T("The browser has not opened MoneyCompass's storage yet. Nothing was changed and nothing is written meanwhile. This page continues by itself if the browser answers; otherwise reload the page, or restart the browser."),
    newer: T("A newer version of MoneyCompass has already updated the storage in this browser. Reload the page to use the newer version; this copy writes nothing."),
    quota: T("The browser storage is full, so MoneyCompass could not open your data. Nothing was changed. Free some space, then reload the page."),
    coordination: T("MoneyCompass could not coordinate with its other open pages in this browser (the browser refused the lock it needs), so it has not opened your data. Your stored data is unchanged. Reload the page; if this continues, close the other MoneyCompass tabs or restart the browser."),
    migration: T("Your data could not be moved safely to the new storage, so nothing was moved and nothing was deleted: it is unchanged in this browser. Reload the page to try again."),
  })[s.reason] || T("The browser storage could not be opened. Nothing was changed. Reload the page; if this continues, restart the browser.");
}
/** Instead of a page: an explanation, when there is no data that can be shown (never an empty dashboard as if it were the user's data). True when shown. */
function blockedView(el) {
  const s = State.storage, r = State.recovery;
  let title, text, buttons;
  if (s.state === "starting" || s.state === "migrating") { title = T("Opening your data…"); text = s.state === "migrating" ? T("MoneyCompass is moving your data to safer storage in this browser. This happens once; nothing is deleted.") : ""; buttons = ""; }
  else if (!storageReady()) { title = T("Your data is not available right now"); text = storageProblemText(s); buttons = s.reason === "blocked" ? "" : `<button class="btn main" data-bv="reload">${esc(T("Reload the page"))}</button>`; }
  else if (r && r.kind !== "stale" && r.kind !== "changed") { title = T("Recover your data"); text = r.kind === "storage" ? T("The browser did not let MoneyCompass read its stored data. Nothing was changed, and saving is paused so that nothing is overwritten.") : T("The saved data of this profile could not be read. Nothing was changed or overwritten, and saving is paused for this profile. Your original data is still in this browser."); buttons = `<button class="btn main" data-bv="recovery">${esc(T("Recover…"))}</button>`; }
  else return false;
  el.innerHTML = `<div class="storage-block card" role="alert"><h2>${esc(title)}</h2>${text ? `<p>${esc(text)}</p>` : ""}<div class="box-buttons">${buttons}</div></div>`;
  el.querySelector('[data-bv="reload"]')?.addEventListener("click", () => location.reload());
  el.querySelector('[data-bv="recovery"]')?.addEventListener("click", () => openRecovery());
  return true;
}
const SAVE_STATE = { saved: ["✓", "Saved", ""], unsaved: ["…", "Saving…", ""], saving: ["…", "Saving…", ""], failed: ["!", "Not saved", "bad"], conflict: ["!", "Two versions", "bad"],
  recovery: ["!", "Saving paused", "bad"], unavailable: ["!", "Storage unavailable", "bad"], starting: ["…", "Opening…", ""] };
function drawSaveState() {
  const b = document.getElementById("tb-save"); if (!b) return;
  const st = saveStatus(), [ic, label, cls] = SAVE_STATE[st] || SAVE_STATE.saved;
  b.className = "tb-save" + (cls ? " " + cls : ""); b.dataset.state = st;
  b.innerHTML = `<span aria-hidden="true">${ic}</span><span class="tb-l">${esc(T(label))}</span>`;
  b.title = T(label);
}
function explainSaveState() {
  const st = saveStatus();
  if (st === "conflict") return openConflict();
  if (st === "recovery") return openRecovery();
  const text = { saved: T("Your changes are stored in this browser."), unsaved: T("Your latest changes are being stored."), saving: T("Your latest changes are being stored."),
    failed: T("Your latest changes could not be stored by the browser yet. They are still on the screen and MoneyCompass tries again. To be safe, save your profile to a file."),
    unavailable: storageProblemText(State.storage), starting: T("Opening your data…") }[st];
  toast(text, st === "failed" || st === "unavailable" ? "bad" : "");
}

Object.assign(App, {
  go(route) {
    if (route === "goals") route = "budget";
    if (!tabs().some(t => t.route === route)) route = "overview";
    current = route; render(); fitTabs(); window.scrollTo(0, 0);
    try { document.querySelector(".tab.active")?.scrollIntoView({ inline: "center", block: "nearest" }); } catch { /* old browser */ }
    const tab = document.querySelector(`[data-tab="${route}"]`);
    // Phones: the tabs scroll sideways, so bring the chosen one into view. Wider screens: "More ▾" holds the rest,
    // so the tab row must start at the left (otherwise "Overview" ends up half hidden under the logo)
    const nav = document.getElementById("tabs");
    if (window.innerWidth < (beta() ? 700 : 720)) { if (tab) tab.scrollIntoView({ inline: "center", block: "nearest" }); }
    else if (nav) nav.scrollLeft = 0;
    try { history.replaceState(null, "", "#" + route); } catch { /* file */ }
  },
  refresh: render,
  rebuild: buildShell,
  applyTheme,
  openProfile, openOptions, openHelp, openExport, openImport, openDelete, openOptimize, openBankImport, install, openGuide,
  // MC-RELEASE-01: the pages' own dialogs, for buttons on other pages
  addIncome() { App.go("income"); document.querySelector('#page [data-action="inc-add"]')?.click(); },
  addExpense() { App.go("expenses"); document.querySelector('#page [data-action="ex-add"]')?.click(); },
  openAmountFix,
  saveProfile: saveProfileFile,
  tabList: () => tabs().map(t => ({ route: t.route, title: T(t.title) })),
  moveTab, resetTabs: () => { delete State.data.Settings.TabOrder; save(); buildShell(); },
});

// ---------- offline support and updates (MC-TECH-01: SW-003, SW-005, SW-009) ----------
// A new version installs in the background and WAITS: it is used only after "Update now" (or when every MoneyCompass page was closed), and only when no
// other MoneyCompass tab is open, so no page ever runs modules of two versions. Problems are reported instead of swallowed.
export const Offline = { state: "starting", reason: "" };   // "starting" | "ready" | "unsupported" | "failed" (registration) | "install-failed" (a new version)
let updateNotice = null, updating = false;
function drawUpdateBar() {
  const el = document.getElementById("update-bar"); if (!el) return;
  const n = updateNotice; el.hidden = !n;
  el.innerHTML = n ? `<span>${esc(n.text)}</span>${n.btn ? `<button class="btn main small" data-up>${esc(n.btn)}</button>` : ""}` : "";
  el.querySelector("[data-up]")?.addEventListener("click", () => n.act());
}
const notice = n => { updateNotice = n; drawUpdateBar(); };
function startOffline() {
  if (!("serviceWorker" in navigator)) { Offline.state = "unsupported"; return; }
  const sw = navigator.serviceWorker, hadController = !!sw.controller;
  const offer = reg => {
    if (!reg.waiting || !sw.controller) return;               // nothing waiting, or the very first installation (nothing to replace)
    notice({ text: T("A new version of MoneyCompass is ready. It is used after you update; your data stays as it is."), btn: T("Update now"),
      act: async () => { await flush(); updating = true; reg.waiting?.postMessage({ type: "mc-activate" }); } });
  };
  sw.addEventListener("message", e => {
    const m = e.data || {};
    if (m.type === "mc-sw-install-failed") { Offline.state = sw.controller ? "install-failed" : "failed"; Offline.reason = (m.files || []).join(", ");
      toast(sw.controller ? T("A new version of MoneyCompass could not be downloaded completely, so it was not installed. You keep using this version; it is tried again later.")
        : T("MoneyCompass could not be prepared for offline use (some files could not be downloaded). It works online; it is tried again on your next visit."), "bad"); }
    if (m.type === "mc-update-blocked") { updating = false; notice({ text: T("Close the other MoneyCompass tabs or windows first ({0} open), then choose Update now.", Math.max(1, (m.pages || 2) - 1)), btn: T("Update now"), act: updateNotice?.act || (() => {}) }); }
  });
  sw.addEventListener("controllerchange", () => {
    if (updating) { location.reload(); return; }
    if (hadController) notice({ text: T("MoneyCompass was updated in another tab. Reload this tab to continue with the new version."), btn: T("Reload"), act: async () => { await flush(); location.reload(); } });
  });
  sw.register("sw.js", { updateViaCache: "none" }).then(reg => {
    Offline.state = "ready"; offer(reg);
    reg.addEventListener("updatefound", () => { const w = reg.installing; w?.addEventListener("statechange", () => { if (w.state === "installed") offer(reg); }); });
  }).catch(e => { Offline.state = "failed"; Offline.reason = String(e?.message || e); console.warn("MoneyCompass offline support is not available:", Offline.reason); });
}

/** What loadCurrent() found: an unreadable profile (the recovery dialog opens), a repaired profile list, an unreadable profile elsewhere in storage. */
function announceLoad() {
  const say = (t, kind = "bad") => setTimeout(() => toast(t, kind), 600);
  for (const n of State.notices) {
    if (n.code === "index-rebuilt" && n.recovered) say(n.state === "ok" ? T("The list of profiles did not include {0} profile(s) stored in this browser. They were added to it; nothing was deleted.", n.recovered) : T("The list of profiles was damaged or missing. It was rebuilt from the profiles stored in this browser ({0} found); nothing was deleted.", n.recovered), "good");
    else if (n.code === "index-stale") say(T("{0} item(s) in the list of profiles pointed to profiles that are not stored in this browser. They were ignored; no empty profile was made in their place.", n.ids.length));
    else if (n.code === "index-copy-failed") say(T("The list of profiles is damaged and a copy of it could not be kept, so it was left as it is. Your profiles are safe in this browser. Free some space and reload the page."));
    else if (n.code === "unreadable-profiles") say(T("{0} stored profile(s) could not be read. They were left untouched in this browser.", n.ids.length));
    else if (n.code === "index-write-failed") say(T("The repaired list of profiles could not be saved. Your profiles are safe; MoneyCompass will repair the list again next time."));
    else if (n.code === "storage-unavailable") say(T("This browser does not allow MoneyCompass to store data. Save your profile to a file to keep it."));
    else if (n.code === "migrated") say(T("Your data now uses safer storage in this browser ({0} profile(s)). The copy kept by the previous version stays unchanged.", n.count), "good");
    else if (n.code === "unreadable-numbers") {   // MC-TECH-01 (L-12): stored values that are not numbers are reported, never silently taken as 0
      const where = [...new Set(n.fields.map(f => T(f.where) + ": " + T(f.field)))].slice(0, 4).join(", ");
      say(T("{0} stored value(s) of this profile could not be read as numbers ({1}). Totals that depend on them are not available until you correct them (Correct amounts); the original text is kept in the profile.", n.fields.length, where));
    }
    else if (n.code === "legacy-changed") say(T("An older version of MoneyCompass changed data after the update. Those changes were not applied; they are kept in Recovery copies (Profile & Security)."));
  }
  if (State.recovery) setTimeout(openRecovery, 400);
}
/** Runs something once no window is open (looked at every half second, for at most 15 minutes). */
function whenQuiet(run, tries = 1800) { if (!document.querySelector(".popup-back.open")) return run(); if (tries > 0) setTimeout(() => whenQuiet(run, tries - 1), 500); }
async function start() {
  await startStorage();
  await license.load();
  const hash = location.hash.slice(1);
  if (hash) current = hash === "goals" ? "budget" : hash;
  if (hash === "goals") history.replaceState(null, "", "#budget");
  buildShell();
  const d0 = State.data;
  const isNew = d0.Incomes.length + d0.Expenses.length + d0.Holdings.length + d0.Offers.length === 0;
  // MC-UX-01: a NEW installation (terms never accepted, no interface chosen, no data) is offered the interfaces once, Simple suggested; existing installations keep Classic
  const firstStart = isNew && !hasModeChoice() && d0.Settings.TermsAccepted !== TERMS_VERSION && store.get("mc-terms") !== TERMS_VERSION;
  // Link from the website (app/?demo=1): an empty profile starts with the demo profile right away (after the terms)
  let wantDemo = false;
  try { wantDemo = isNew && new URLSearchParams(location.search).get("demo") === "1"; } catch { /* ignore */ }
  // Order at start: Terms (once) → Welcome back (continue, load a profile or start fresh) → What's new → tour → guide, then the reminders.
  // MC-RELEASE-01 (FR-06): the reminders always come, whatever was shown before them; after another window only as a short note (the bell keeps them)
  const afterTerms = () => storageReady() && (firstStart && !wantDemo ? gettingStarted(r => {
      if (r.start === "skip") return welcomeChain();
      App.rebuild();
      if (r.start === "demo") startDemo().then(() => App.rebuild()).catch(() => { /* ignore */ });
      else if (r.start === "setup") openGuide();
    }) : welcomeChain());
  const welcomeChain = () => welcome(() => {
    if (wantDemo) { wantDemo = false; startDemo().then(() => { history.replaceState(null, "", location.pathname + location.hash); App.rebuild(); }).catch(() => { /* ignore */ }); return; }
    const guide = busy => { if (shouldShowGuide()) { openGuide(); busy = true; } whenQuiet(() => remindAtStart(busy)); };
    const afterNews = busy => shouldTour() ? openTour(() => guide(true)) : guide(busy);
    if (hasNews(isNew)) openNews(false, () => afterNews(true)); else afterNews(false);
  });
  setRouteSource(() => tabs().filter(t => t.route !== "transactions").map(t => t.route));
  window.addEventListener("online", () => { const n = document.getElementById("tb-net"); if (n) n.hidden = true; });
  window.addEventListener("offline", () => { const n = document.getElementById("tb-net"); if (n) n.hidden = false; });
  startLock(buildShell);
  startBackup(() => drawBackupBar(saveProfileFile));
  announceLoad();
  window.addEventListener("mc-recovery", () => { drawBackupBar(saveProfileFile); updateBell(); openRecovery(); });
  // A save that was refused because the browser would not say what is stored (nothing was overwritten): tell the user, at most every 10 seconds
  let refusedAt = 0, failedAt = 0, fullShown = false;
  window.addEventListener("mc-save-refused", () => { if (Date.now() - refusedAt < 10000) return; refusedAt = Date.now(); toast(T("Not saved: the browser would not say what is stored, so nothing was overwritten. Your changes are still on the screen; save your profile to a file to be safe."), "bad"); });
  // MC-DATA-01: every outcome of a save is shown; nothing is overwritten silently
  const noDialog = () => !document.querySelector(".popup-back.open");
  window.addEventListener("mc-save-state", drawSaveState);
  window.addEventListener("mc-erased", () => location.reload());   // MC-PRIVACY-01: all data was deleted in another page: this page starts again, empty
  window.addEventListener("mc-save-failed", e => {
    updateBell(); if (Date.now() - failedAt < 10000) return; failedAt = Date.now();
    toast(e.detail?.reason === "quota" ? T("Not saved: the browser storage is full. Your changes are still on the screen. Free some space or save your profile to a file.") : T("Not saved: the browser could not store your latest changes. They are still on the screen and MoneyCompass tries again. Save your profile to a file to be safe."), "bad");
  });
  window.addEventListener("mc-conflict", () => { buildShell(); openConflict(); });
  window.addEventListener("mc-reloaded", () => { if (noDialog()) buildShell(); });
  window.addEventListener("mc-remote-change", async () => { if (noDialog() && !hasUnsavedChanges() && await reloadCurrent()) buildShell(); });   // otherwise the next save is a conflict (never merged)
  window.addEventListener("mc-profiles-changed", () => { if (noDialog()) buildShell(); });
  window.addEventListener("mc-profile-gone", () => { buildShell(); toast(T("This profile was deleted in another window. Another profile is open now; the deleted one is kept in Recovery copies (Profile & Security)."), "bad"); });
  window.addEventListener("mc-storage", () => buildShell());
  window.addEventListener("mc-storage-nearly-full", () => { if (fullShown) return; fullShown = true; toast(T("The browser storage for MoneyCompass is nearly full. Save your profile to a file and remove recovery copies you no longer need."), "bad"); });
  window.addEventListener("mc-db-ready", async () => { await startStorage(); buildShell(); announceLoad(); });   // the other tab that blocked the storage was closed
  window.addEventListener("mc-db-lost", e => { if (e.detail?.reason === "versionchange") toast(T("MoneyCompass was updated in another tab. Reload this page to continue; your stored data is safe."), "bad"); });
  // With a PIN the lock screen comes first
  if (hasPin()) lock(() => termsGate(afterTerms)); else termsGate(afterTerms);
  matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
  Rates.listeners.push(() => { if (!document.querySelector(".popup-back, .dragging")) render(); });
  Rates.refresh();
  startOffline();
  try { navigator.storage?.persist?.(); } catch { /* not supported */ }
  // Closed with the X of the window or tab: a page can't show its own box there, only the browser's
  // "Leave?" question – asked when there are changes that are not in a profile file yet
  window.addEventListener("beforeunload", e => {
    const pending = hasUnsavedChanges() || lastSaveFailed();     // the browser storage is asynchronous: changes still on their way are worth a question
    if (pending) save();
    const c = State.data.Settings.CloseChoice || "";
    if (pending && storageReady()) { e.preventDefault(); e.returnValue = ""; return; }
    if (closing || !license.isPro || c === "without" || c === "none" || !changedSinceFile()) return;
    e.preventDefault(); e.returnValue = "";
  });
  // The financial data is no longer in localStorage, so a change there never reloads the profile (DATA-006). An OLDER MoneyCompass still writing its
  // records in another tab is reported once; its changes are kept as a recovery copy at the next start (never applied silently).
  let olderShown = false;
  window.addEventListener("storage", e => {
    if (olderShown || !e.key || !(e.key.startsWith("mc-p:") || e.key === "mc-index")) return;
    olderShown = true; toast(T("An older version of MoneyCompass is open in another tab and changed data there. Those changes are not used here. Close that tab and reload this page."), "bad");
  });
}
start();
