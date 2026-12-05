// MC-UX-01: the four interface modes (Classic, Modern, Workspace, Simple) over ONE application.
// Node, synthetic data only. What is checked here: the mode preference (default Classic, device-level, never in a profile), the navigation models
// (every page the user may open stays reachable in every mode, nothing is added that the user's entitlements/modules do not allow), the mode layer
// neither stores nor calculates, the Polish texts, and that the new files are precached. The modes in a real Chromium page:
// tests/browser/ux-modes.spec.mjs (TC-BRW-200…).
import "../helpers/node-env.mjs";
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resetStorage, rawKeys, raw } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import * as modes from "../../docs/app/js/ux/modes.js";

const src = async f => (await readFile(new URL("../../docs/app/" + f, import.meta.url), "utf8")).replace(/\r\n/g, "\n");
const CLASSIC_FREE = ["overview", "optcenter", "income", "expenses", "emergency", "portfolio", "networth", "savings", "reports"];
const PRO_MODULES = ["loans", "budget", "calendar", "taxes", "investments"];
/** Every combination of the Pro module pages on/off, inserted where the classic menu has them (after Net Worth). */
const combos = () => Array.from({ length: 1 << PRO_MODULES.length }, (_, m) => { const on = PRO_MODULES.filter((_, i) => m & (1 << i)); return [...CLASSIC_FREE.slice(0, 7), ...on, ...CLASSIC_FREE.slice(7)]; });
beforeEach(async () => { resetStorage(); await core.startStorage(); });

test("TC-UX-001 mode preference: no choice keeps Classic (existing installations are never moved); unknown values are refused; the choice is a device preference, not profile data", async () => {
  assert.equal(modes.uiMode(), "classic", "no stored choice → Classic");
  assert.equal(modes.hasModeChoice(), false);
  core.store.set("mc-ui-mode", "fancy");
  assert.equal(modes.uiMode(), "classic", "an unknown stored value is not a mode");
  assert.equal(modes.storeMode("fancy"), false, "an unknown mode is refused");
  const before = JSON.stringify(core.State.data);
  for (const m of modes.MODES) { assert.equal(modes.storeMode(m), true); assert.equal(modes.uiMode(), m); assert.equal(raw("mc-ui-mode"), m); }
  assert.equal(JSON.stringify(core.State.data), before, "choosing a mode changes nothing in the open profile");
  assert.deepEqual(rawKeys().filter(k => k.includes("ui")), ["mc-ui-mode"], "one device-level key, next to mc-theme");
  assert.deepEqual(modes.MODES, ["classic", "modern", "workspace", "simple"], "exactly four modes");
  assert.equal(modes.SUGGESTED, "simple", "new installations are offered Simple (offered, not applied)");
});

test("TC-UX-002 navigation: in every mode and every module combination each page the user may open stays reachable, and no page is added beyond the shared Transactions view", () => {
  for (const avail of combos()) for (const m of modes.MODES) {
    assert.deepEqual(modes.unreachable(m, avail), [], `${m} with ${avail.join(",")}: every page reachable`);
    const model = modes.navModel(m, avail);
    if (m === "classic") { assert.equal(model, null, "Classic keeps its own menu"); continue; }
    const shown = model.flatMap(g => g.routes);
    for (const r of avail) assert.ok(shown.includes(r), `${m}: ${r} (allowed for this user) is in the menu`);   // against the user's pages, not the mode's own list (UMUT-04)
    assert.deepEqual(shown.filter(r => !avail.includes(r)), m === "modern" ? [] : ["transactions"], `${m}: nothing is added except the shared Transactions view of Workspace and Simple (a view of existing records)`);
    assert.equal(new Set(shown).size, shown.length, `${m}: no page appears twice in the menu`);
    assert.ok(model.every(g => g.routes.length), `${m}: no empty group`);
    for (const r of PRO_MODULES) if (!avail.includes(r)) assert.ok(!shown.includes(r), `${m}: the Pro/module page ${r} is not offered when it is off`);
  }
});

test("TC-UX-003 navigation structure: Modern and Workspace use the owner's four menu categories (MC-RELEASE-01 visual correction), Simple keeps its hubs", () => {
  const all = [...CLASSIC_FREE.slice(0, 7), ...PRO_MODULES, ...CLASSIC_FREE.slice(7)];
  const CATS = ["Overview", "Money management", "Financial planning", "Analysis & tools"];
  const ws = modes.navModel("workspace", all);
  assert.deepEqual(ws.map(g => g.label), CATS);
  assert.deepEqual(ws.map(g => g.routes), [["overview"], ["income", "expenses", "transactions", "budget", "calendar"], ["emergency", "portfolio", "loans", "networth"], ["optcenter", "savings", "taxes", "investments", "reports"]]);
  const mo = modes.navModel("modern", all);
  assert.deepEqual(mo.map(g => g.label), CATS);
  assert.deepEqual(mo.map(g => g.routes), [["overview"], ["income", "expenses", "budget", "calendar"], ["emergency", "portfolio", "loans", "networth"], ["optcenter", "savings", "taxes", "investments", "reports"]], "Modern: the same categories, without the Workspace-only Transactions view");
  // a Free user: the module pages are not offered, every category still has entries
  assert.deepEqual(modes.navModel("modern", CLASSIC_FREE).map(g => g.routes), [["overview"], ["income", "expenses"], ["emergency", "portfolio", "networth"], ["optcenter", "savings", "reports"]]);
  // no empty category is shown
  assert.deepEqual(modes.navModel("modern", ["overview", "income"]).map(g => g.label), ["Overview", "Money management"]);
  // a menu the user arranged (Pro) keeps its order inside each category; without an arrangement the categories keep the owner's order
  const own = ["reports", "overview", "expenses", "networth", "income", "savings", "optcenter", "portfolio", "emergency"];
  assert.deepEqual(modes.navModel("workspace", own, true).map(g => g.routes), [["overview"], ["expenses", "transactions", "income"], ["networth", "portfolio", "emergency"], ["reports", "savings", "optcenter"]]);
  assert.deepEqual(modes.navModel("workspace", own, false).map(g => g.routes), [["overview"], ["income", "expenses", "transactions"], ["emergency", "portfolio", "networth"], ["optcenter", "savings", "reports"]]);
  const si = modes.navModel("simple", all);
  assert.deepEqual(si.map(h => h.label), ["Home", "My Money", "Plan Ahead", "Savings & Goals", "Tools", "Reports"]);
  assert.deepEqual(si.find(h => h.id === "money").routes, ["income", "expenses", "transactions"]);
  // a Free user (no module pages): Plan Ahead has nothing to offer and is left out; nothing else disappears
  assert.deepEqual(modes.navModel("simple", CLASSIC_FREE).map(h => h.id), ["home", "money", "save", "tools", "reports"]);
  assert.equal(modes.hubOf("transactions", si).id, "money");
});

test("TC-UX-004 the mode layer presents only: it never stores profile data, never calculates its own totals, never checks or changes a licence", async () => {
  const views = await src("js/ux/views.js"), modesSrc = await src("js/ux/modes.js"), picker = await src("js/ux/picker.js");
  const settingsSrc = await src("js/ux/settings.js");
  for (const [name, s] of [["views", views], ["modes", modesSrc], ["settings", settingsSrc]]) {
    assert.doesNotMatch(s, /\bsave\(|flush\(|setRaw|indexedDB|\.put\(/, `${name}: no persistence`);
    assert.doesNotMatch(s, /license\.(activate|current\s*=|isPro\s*=)|requirePro/, `${name}: no licence change or gate`);
  }
  assert.doesNotMatch(views, /State\.data\.[A-Za-z]+(\.[A-Za-z]+)*\s*=[^=]/, "views: no assignment into the profile");
  // the only profile change of the picker: the user's own choice "Start with an empty profile" switches the start guide off (a setting, reversible in Settings)
  assert.deepEqual(picker.match(/State\.data\.[A-Za-z.]+\s*=[^=]/g), ["State.data.Settings.GuideHidden = "]);
  // figures come from the shared engine, not from a formula of the mode
  for (const fn of ["Calc.totalIncome(d)", "Calc.spending(d)", "Calc.portfolio(d)", "collectExtras(dAll)", "Calc.scope(dAll, overviewPeriod())", "amountsKnown(dAll)"]) assert.ok(views.includes(fn), `figures use ${fn}`);
  assert.doesNotMatch(views, /\.reduce\(\(a, r\) => a \+ r\.amount, 0\)[^;]*income/i, "no own income total");
});

test("TC-UX-005 Polish: every text of the mode layer and every mode/menu label has a Polish translation", async () => {
  const root = new URL("../../docs/app/js/", import.meta.url).href;
  const tables = (await Promise.all(["lang-table.js", "lang-extra.js", "lang-new.js", "lang-advisors.js"].map(f => import(root + f)))).flatMap(m => Object.values(m)).map(t => t.pl || {});
  const has = s => tables.some(t => s in t);
  const texts = new Set();
  for (const f of ["js/ux/views.js", "js/ux/picker.js", "js/ux/modes.js", "js/ux/settings.js"]) for (const m of (await src(f)).matchAll(/\bT\(\s*"((?:[^"\\]|\\.)*)"/g)) texts.add(JSON.parse('"' + m[1] + '"'));
  for (const m of modes.MODES) { texts.add(modes.MODE_INFO[m].name); texts.add(modes.MODE_INFO[m].desc); }
  for (const g of [...modes.WORKSPACE_GROUPS, ...modes.SIMPLE_HUBS]) texts.add(g.label);
  for (const c of (await import("../../docs/app/js/ux/settings.js")).SETTING_CATS) { texts.add(c.label); if (c.scope) texts.add(c.scope); }
  core.State.data.Settings.Language = "en";
  for (const r of ["overview", "transactions", "income", "expenses", "budget", "calendar", "portfolio", "emergency", "loans", "networth", "investments", "optcenter", "savings", "taxes", "reports"]) texts.add(modes.routeLabel(r, "workspace"));
  const missing = [...texts].filter(s => !has(s));
  assert.deepEqual(missing, [], "untranslated: " + missing.join(" | "));
  assert.equal(modes.MODE_INFO.workspace.name, "Workspace");
  assert.ok(tables.some(t => t.Workspace === "Obszar roboczy") && tables.some(t => t.Simple === "Prosty") && tables.some(t => t.Modern === "Nowoczesny") && tables.some(t => t.Classic === "Klasyczny"), "the Polish mode names of the brief");
});

test("TC-UX-006 offline: the new files are precached and the stylesheet is linked; Classic stays the default page", async () => {
  const sw = await src("sw.js"), html = await src("index.html");
  for (const f of ["ux.css", "js/ux/modes.js", "js/ux/views.js", "js/ux/picker.js", "js/ux/settings.js"]) assert.ok(sw.includes(`"${f}"`), `${f} precached`);
  assert.ok(html.includes('<link rel="stylesheet" href="ux.css">'));
  const css = await src("ux.css");
  // every rule that changes the shell or the pages is scoped to a new mode; Classic is never addressed
  assert.doesNotMatch(css, /data-ui="classic"/);
  for (const line of css.split("\n").filter(l => /^\s*:root/.test(l))) assert.match(line, /data-ui="(modern|workspace|simple)"|data-theme="hell"\] \.ux-/, "scoped rule: " + line.slice(0, 80));
});
