// MC-UX-01: the four interface modes (Classic, Modern, Workspace, Simple).
// A mode is a PRESENTATION preference of this device, stored like the theme ("mc-ui-mode" next to "mc-theme"). It is never part of a financial
// profile: switching it changes no record, setting, licence, module or backup. All four modes show the same pages, the same calculations and the same
// dialogs; they differ only in navigation, page composition, density and how much detail is open at first.
import { store, T } from "../core.js";

export const MODES = ["classic", "modern", "workspace", "simple"];
export const MODE_INFO = {
  classic: { name: "Classic", desc: "The MoneyCompass interface you know: every page with its full analysis, exactly as before." },
  modern: { name: "Modern", desc: "The same pages and analysis, refined: key figures first, calmer cards, more room for your numbers." },
  workspace: { name: "Workspace", desc: "Manage first, analyse second: a grouped menu, transaction tables with search and filters, quick actions." },
  simple: { name: "Simple", desc: "The essentials in plain words: money in, money out, what is left. More details whenever you want them." },
};
const KEY = "mc-ui-mode";
/** The chosen mode; an installation without a choice keeps Classic (existing users are never moved to another interface). */
export const uiMode = () => { const v = store.get(KEY); return MODES.includes(v) ? v : "classic"; };
export const hasModeChoice = () => MODES.includes(store.get(KEY));
export function storeMode(m) { if (!MODES.includes(m)) return false; store.set(KEY, m); return true; }
/** The mode suggested to a new installation (offered, never applied without the user's choice). */
export const SUGGESTED = "simple";

// ---------- navigation models (pure: they only arrange the routes that the app already offers to this user) ----------
// `available`: the routes of the classic menu for this user, in the classic order (module visibility and Pro entitlements already applied).
// A route that is not available is never added; a group without available routes is left out.
const LABELS = {
  overview: "Overview", transactions: "Transactions", income: "Income", expenses: "Expenses", budget: "Budget", calendar: "Calendar",
  portfolio: "Savings", emergency: "Emergency Fund", loans: "Loans & Debts", networth: "Net Worth", investments: "Investments",
  optcenter: "Financial Insights", savings: "Bank Offers", taxes: "Taxes & Payroll", reports: "Reports",
};
/** The menu name of a page in the new modes (Classic keeps its own names). */
export const routeLabel = (route, mode = uiMode()) => mode === "simple" && route === "overview" ? T("Home") : (mode === "modern" || mode === "workspace") && route === "portfolio" ? T("My Savings") : T(LABELS[route] || route);

// MC-RELEASE-01 visual correction (owner, 2026-12-05): Modern and Workspace share one categorised menu. Category headings are labels, not entries.
// Workspace also lists the shared Transactions view under Money management.
export const NAV_CATEGORIES = [
  { id: "overview", label: "Overview", routes: ["overview"] },
  { id: "money", label: "Money management", routes: ["income", "expenses", "transactions", "budget", "calendar"] },
  { id: "planning", label: "Financial planning", routes: ["emergency", "portfolio", "loans", "networth"] },
  { id: "analysis", label: "Analysis & tools", routes: ["optcenter", "savings", "taxes", "investments", "reports"] },
];
export const WORKSPACE_GROUPS = NAV_CATEGORIES;
export const SIMPLE_HUBS = [
  { id: "home", label: "Home", routes: ["overview"] },
  { id: "money", label: "My Money", routes: ["income", "expenses", "transactions"] },
  { id: "plan", label: "Plan Ahead", routes: ["budget", "calendar", "loans"] },
  { id: "save", label: "Savings & Goals", routes: ["portfolio", "emergency", "networth", "investments"] },
  { id: "tools", label: "Tools", routes: ["optcenter", "savings", "taxes"] },
  { id: "reports", label: "Reports", routes: ["reports"] },
];
/** Routes each mode offers: Classic and Modern = the pages of the classic menu; Workspace and Simple add the shared Transactions view (a view of existing records). */
export function modeRoutes(mode, available) {
  return mode === "workspace" || mode === "simple" ? [...available, "transactions"] : [...available];
}
/** Navigation of a mode: null for Classic (its own menu is kept), else categories/hubs restricted to the available routes.
 *  customOrder: the user has arranged the menu (Pro); the entries then keep that order inside each category. Empty categories are left out. */
export function navModel(mode, available, customOrder = false) {
  const have = new Set(modeRoutes(mode, available));
  const pos = r => r === "transactions" ? available.indexOf("expenses") + 0.5 : available.indexOf(r);
  const pick = (list, sort) => list.map(g => ({ ...g, routes: g.routes.filter(r => have.has(r)).sort(sort ? (x, y) => pos(x) - pos(y) : () => 0) })).filter(g => g.routes.length);
  if (mode === "modern" || mode === "workspace") return pick(NAV_CATEGORIES, customOrder);
  if (mode === "simple") return pick(SIMPLE_HUBS, false);
  return null;
}
/** The Simple hub a route belongs to. */
export const hubOf = (route, hubs) => hubs.find(h => h.routes.includes(route)) || hubs[0];
/** Every available route must be reachable in every mode (feature preservation). Returns the routes a model would lose (expected: none). */
export function unreachable(mode, available) {
  const m = navModel(mode, available); if (!m) return [];
  const all = new Set(m.flatMap(g => g.routes));
  return modeRoutes(mode, available).filter(r => !all.has(r));
}
