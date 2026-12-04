// Owner request 2026-12-04 (MC-UX-01 follow-up): the Compare Offers page names every stored savings account and deposit that is NOT
// compared, by bank, with the plain reason. The MC-RATES eligibility rule itself is unchanged; these tests prove the list shows its
// result completely and truthfully. Frozen dataset (MC-RATES-02 live run, 2026-12-03 15:27 UTC) and a fixed clock: no drift, no network.
import "../helpers/node-env.mjs";
import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resetStorage } from "../helpers/node-env.mjs";
import * as core from "../../docs/app/js/core.js";
import { Rates } from "../../docs/app/js/rates.js";
import { eligibility } from "../../docs/app/js/offers.js";
import { notCompared, excludedReason, STATUS_WHY, GAP_WHAT } from "../../docs/app/js/advice.js";
import { NEW } from "../../docs/app/js/lang-new.js";
const ROOT = new URL("../../", import.meta.url), read = p => readFileSync(new URL(p, ROOT), "utf8");
const DATA = JSON.parse(read("tests/fixtures/rates/live-dataset-2026-12-03-rates02.json"));
const CLOCK = Date.parse(DATA.GeneratedAt) + 3 * 3600_000;
beforeEach(async () => { resetStorage(); await core.startStorage(); Rates.data = structuredClone(DATA); Rates.now = () => CLOCK; });
afterEach(async () => { await core.flush(); await new Promise(r => setTimeout(r, 10)); });   // as in rates-dataset.test.mjs: let storage settle before the next reset
const SD = o => o.Type === "savings" || o.Type === "deposit";

test("TC-UX-007 Compare Offers names every left-out savings account and deposit once, by bank, with a plain reason; compared offers are not in it", () => {
  const left = DATA.Offers.filter(o => SD(o) && !eligibility(o, CLOCK).ok), kept = DATA.Offers.filter(o => SD(o) && eligibility(o, CLOCK).ok);
  assert.ok(left.length > 0 && kept.length > 0, "the frozen dataset has both compared and left-out offers");
  const groups = notCompared(), listed = groups.flatMap(g => g.offers);
  assert.deepEqual(listed.map(o => o.Id).sort(), left.map(o => o.Id).sort(), "exactly the left-out savings/deposit offers, each once");
  for (const o of kept) assert.ok(!listed.some(x => x.Id === o.Id), `${o.Id} is compared and must not be listed as left out`);
  assert.ok(!listed.some(o => !SD(o)), "loans are not part of this list");
  for (const g of groups) assert.ok(g.offers.every(o => o.Bank === g.bank), `${g.bank}: grouped by bank`);
  assert.deepEqual(groups.map(g => g.bank), [...groups.map(g => g.bank)].sort((a, b) => a.localeCompare(b, "pl")), "banks A-Z");
  for (const o of listed) {
    assert.ok(o.why && o.why.length > 10, `${o.Id}: a reason is shown`);
    assert.doesNotMatch(o.why, /\bmissing\b|undefined|null/, `${o.Id}: no internal code in the reason: ${o.why}`);
    if (o.Source === "secondary") assert.match(o.why, /comparison sites/, `${o.Id}: a secondary-only offer says so`);
    for (const r of o.Reasons.filter(r => r.startsWith("missing "))) assert.ok(o.why.includes(GAP_WHAT[r.slice(8)]), `${o.Id}: names "${r}"`);
  }
});

test("TC-UX-008 every reason the eligibility rule can give has a plain text and a Polish translation", () => {
  const gaps = [...read("docs/app/js/offers.js").matchAll(/g\.push\((?:promo \? )?"([^"]+)"(?: : "([^"]+)")?\)/g)].flatMap(m => [m[1], m[2]]).filter(Boolean);
  assert.ok(gaps.length >= 12, "gap names found in offers.js: " + gaps.length);
  for (const g of gaps) assert.ok(GAP_WHAT[g], `no plain text for the gap "${g}"`);
  for (const s of ["unverified", "stale", "expired", "not-yet-active", "conflicting", "invalid"]) assert.ok(STATUS_WHY[s], `no plain text for status ${s}`);
  const pl = NEW.pl, texts = [...Object.values(STATUS_WHY), ...Object.values(GAP_WHAT), "the bank's page does not state: {0}", "Not compared: {0}.", "Not compared: {0} offers from {1} banks",
    "These offers are stored but left out of the comparison and the ranking above, because something that changes the result is not confirmed on the bank's own website. MoneyCompass does not guess missing facts. Check the bank's own page."];
  for (const t of texts) assert.ok(pl[t], `no Polish entry for "${t}"`);
  assert.equal(excludedReason({ Reasons: ["missing standard rate after the promotion"] }), "the bank's page does not state: the rate after the promotion");
  assert.equal(excludedReason({ Reasons: ["unverified"] }), "found only on comparison sites, not confirmed on the bank's own website");
});

test("TC-UX-009 the Compare Offers page counts banks as banks: 'Compared Banks' is the number of different banks, not of offers", () => {
  const src = read("docs/app/js/pages-pro.js");
  assert.match(src, /T\("Compared Banks"\), v: String\(new Set\(bankRows\.map\(x => x\.o\.Bank\)\)\.size\)/);
  assert.match(src, /\$\{bestCard\}\$\{exclCard\}<\/div>/, "the not-compared card is drawn on the page");
  const banks = new Set([...Rates.savings, ...Rates.deposits].map(o => o.Bank)).size, offers = Rates.savings.length + Rates.deposits.length;
  assert.ok(offers > banks, "with this data the two numbers differ, so a wrong count would be visible");
});
