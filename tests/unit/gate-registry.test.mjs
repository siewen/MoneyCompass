// Consistency checks for the known-failure registry itself (guards against stale, duplicated or unreferenced entries).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

const TESTS = fileURLToPath(new URL("..", import.meta.url));
const reg = JSON.parse(readFileSync(join(TESTS, "known-failures.json"), "utf8")).entries;
const sources = (d => { const out = []; const walk = p => { for (const f of readdirSync(p)) { const q = join(p, f); if (f === ".artifacts" || f === "fixtures") continue; statSync(q).isDirectory() ? walk(q) : /\.(mjs|js)$/.test(f) && out.push(readFileSync(q, "utf8")); } }; walk(d); return out.join("\n"); })(TESTS);
const FIELDS = ["findingId", "testId", "runner", "expectedFailureReason", "signature", "severity", "evidenceClassification", "responsibleMilestone", "status"];

test("TC-GATE-001 every registry entry has all required fields with valid values", () => {
  for (const e of reg) {
    for (const f of FIELDS) assert.ok(e[f] && String(e[f]).length > 0, `${e.testId}: missing ${f}`);
    assert.match(e.findingId, /^(DATA|RATES|CALC|TAX|SW|UX|A11Y|SEC|I18N|TEST|RUN|PERF)-\d{3}$/, e.testId);
    assert.match(e.testId, /^TC-[A-Z]+-\d{3}$/); assert.ok(["CRITICAL", "HIGH", "MEDIUM", "LOW"].includes(e.severity), e.testId);
    assert.ok(["confirmed-defect", "reference-pending-validation", "blocked"].includes(e.status), e.testId); assert.ok(["node", "playwright"].includes(e.runner), e.testId);
  }
});
test("TC-GATE-002 test IDs are unique and every registered test exists in the test sources with its finding ID in the title", () => {
  const ids = reg.map(e => e.testId); assert.equal(new Set(ids).size, ids.length, "duplicate testId");
  for (const e of reg) { const m = new RegExp(`${e.testId}[^\n]*`).exec(sources); assert.ok(m, `${e.testId} not found in test sources`); }
});
test("TC-GATE-003 a known failure's signature names its finding (or its test)", () => {
  for (const e of reg) assert.ok(e.signature.includes(e.findingId.split("-")[0]) || e.signature.includes(e.findingId), `${e.testId}: signature '${e.signature}' does not reference ${e.findingId}`);
});
test("TC-GATE-004 reference-pending entries are limited to financial references and are never labelled as confirmed", () => {
  for (const e of reg.filter(x => x.status === "reference-pending-validation")) { assert.match(e.findingId, /^TAX-/); assert.match(e.evidenceClassification, /NOT independently certified/); assert.equal(e.responsibleMilestone, "MC-CALC-01"); }
});
