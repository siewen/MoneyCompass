// Consistency checks for the known-failure registry itself (guards against stale, duplicated, unreferenced or vague entries).
// The structural rules live in tests/helpers/registry.mjs and are the SAME code the gate uses, so the two cannot drift apart.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { validateRegistry, matchesSignature, signatureParts } from "../helpers/registry.mjs";

const TESTS = fileURLToPath(new URL("..", import.meta.url));
const doc = JSON.parse(readFileSync(join(TESTS, "known-failures.json"), "utf8")), reg = doc.entries;
const sources = (d => { const out = []; const walk = p => { for (const f of readdirSync(p)) { const q = join(p, f); if (f === ".artifacts" || f === "fixtures") continue; statSync(q).isDirectory() ? walk(q) : /\.(mjs|js)$/.test(f) && out.push(readFileSync(q, "utf8")); } }; walk(d); return out.join("\n"); })(TESTS);

test("TC-GATE-001 the registry passes the gate's own structure and signature-specificity rules", () => {
  assert.ok(reg.length > 0, "the committed registry must not be empty");
  assert.deepEqual(validateRegistry(doc), []);
});
test("TC-GATE-002 test IDs are unique and every registered test exists in the test sources", () => {
  const ids = reg.map(e => e.testId); assert.equal(new Set(ids).size, ids.length, "duplicate testId");
  for (const e of reg) { const m = new RegExp(`${e.testId}[^\n]*`).exec(sources); assert.ok(m, `${e.testId} not found in test sources`); }
});
test("TC-GATE-003 no known-failure signature consists only of a finding identifier, and each names its finding", () => {
  for (const e of reg) for (const p of signatureParts(e.signature)) { assert.ok(p.length >= 12, `${e.testId}: '${p}' is too short`); assert.ok(!/^[A-Z]+-\d+(\/\d+)?:?$/.test(p), `${e.testId}: '${p}' is only an identifier`); }
});
test("TC-GATE-004 reference-pending entries are limited to financial references and are never labelled as confirmed", () => {
  for (const e of reg.filter(x => x.status === "reference-pending-validation")) { assert.match(e.findingId, /^TAX-/); assert.match(e.evidenceClassification, /NOT independently certified/); assert.equal(e.responsibleMilestone, "MC-CALC-01"); }
});
test("TC-GATE-005 a signature accepts only an assertion failure that carries the registered text", () => {
  const e = { signature: ["DATA-002: 2 stored profile(s) became unreachable", "1 !== 3"], failureKind: "assertion" };
  assert.equal(matchesSignature(e, { failureKind: "assertion", message: "DATA-002: 2 stored profile(s) became\n unreachable after the index was damaged 1 !== 3" }), true, "whitespace is normalised");
  assert.equal(matchesSignature(e, { failureKind: "exception", message: "DATA-002: 2 stored profile(s) became unreachable 1 !== 3" }), false, "an exception is not an assertion");
  assert.equal(matchesSignature(e, { failureKind: "assertion", message: "DATA-002: 2 stored profile(s) became unreachable" }), false, "every part must match");
  assert.equal(matchesSignature(e, { failureKind: "assertion", message: "TypeError: cannot read properties of undefined" }), false);
});
test("TC-GATE-006 the validator rejects vague registry entries", () => {
  // MC-TECH-01 adaptation: the probe entry must be an ordinary (not blocked) entry, otherwise the "blocked without an approved blocker code" probe
  // keeps the blocker code it already has and is valid; after TC-BAK-001 was resolved, the first entry is the blocked TC-BRW-018
  const good = structuredClone(reg.find(e => e.status !== "blocked")), mk = o => ({ entries: [{ ...good, ...o }], approvedBlockers: doc.approvedBlockers });
  assert.deepEqual(validateRegistry(mk({})), []);
  assert.ok(validateRegistry(mk({ signature: "DATA-001:" })).length, "identifier only");
  assert.ok(validateRegistry(mk({ signature: "DATA-001" })).length, "identifier only, no colon");
  assert.ok(validateRegistry(mk({ signature: "failed" })).length, "too short and does not name the finding");
  assert.ok(validateRegistry(mk({ status: "blocked" })).length, "blocked entry without an approved blocker code");
  assert.ok(validateRegistry({ entries: [good, good], approvedBlockers: doc.approvedBlockers }).length, "duplicate entry");
});
test("TC-GATE-007 every blocked entry names an approved blocker with a lifting environment variable", () => {
  for (const e of reg.filter(x => x.status === "blocked")) { const b = doc.approvedBlockers[e.blockedReasonCode]; assert.ok(b, e.testId); assert.match(b.liftedByEnv, /^MC_TEST_[A-Z_]+$/); assert.ok(b.description.length > 10); }
});
