// .github/workflows/rates.yml (MC-RATES-01). GitHub Actions cannot be run locally here and no remote run is authorised, so the workflow
// is checked in two ways: (1) its definition – schedule, concurrency, permissions, time limit, step order – read as text, and
// (2) its two run steps executed locally in the same order on an isolated copy (closed test network, fixed clock), including the
// failure paths that must stop the job before the commit step.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { runCollector, allSources, allDown, seeded, SEED, NOW } from "../helpers/collector.mjs";

const YML = readFileSync(fileURLToPath(new URL("../../.github/workflows/rates.yml", import.meta.url)), "utf8").replace(/\r\n/g, "\n");
const VALIDATOR = fileURLToPath(new URL("../../tools/validate-rates.mjs", import.meta.url));
const steps = () => [...YML.matchAll(/^\s+- (?:name: (.+)|uses: (.+))$/gm)].map(m => (m[1] || m[2]).trim());
const validate = data => { const dir = mkdtempSync(join(tmpdir(), "mc-validate-")), f = join(dir, "rates.json");
  try { writeFileSync(f, typeof data === "string" ? data : JSON.stringify(data)); return spawnSync(process.execPath, [VALIDATOR, f], { encoding: "utf8" }); } finally { rmSync(dir, { recursive: true, force: true }); } };

test("TC-RAT-070 workflow: two scheduled runs a day (UTC) plus manual start; one run at a time, queued runs are not cancelled", () => {
  const crons = [...YML.matchAll(/cron: "([^"]+)"/g)].map(m => m[1]);
  assert.deepEqual(crons, ["17 5 * * *", "17 17 * * *"]);
  assert.match(YML, /^\s+workflow_dispatch:/m);
  assert.match(YML, /^concurrency:\n\s+group: rates\n\s+cancel-in-progress: false$/m);
});

test("TC-RAT-071 workflow: least privilege and a time limit – only contents: write, no secrets, a 10-minute job limit", () => {
  assert.match(YML, /^permissions:\n\s+contents: write\b/m);
  assert.doesNotMatch(YML.replace(/#.*$/gm, ""), /secrets\.|pull-requests:|id-token:|actions: write|packages:/);
  assert.match(YML, /^\s+timeout-minutes: 10$/m);
});

test("TC-RAT-072 workflow: collect, then validate the file, then commit – in that order, so a refused or invalid dataset is never committed", () => {
  assert.deepEqual(steps(), ["actions/checkout@v4", "actions/setup-node@v4", "Collect rates", "Validate the dataset before committing", "Save the new rates"]);
  assert.match(YML, /run: node tools\/update-rates\.mjs\n/); assert.match(YML, /run: node tools\/validate-rates\.mjs docs\/app\/rates\.json\n/);
  assert.match(YML, /git add docs\/app\/rates\.json\n/, "only the dataset is committed");
  assert.doesNotMatch(YML, /continue-on-error|if: always\(\)|\|\| true/, "a failing step must stop the job before the commit step");
});

test("TC-RAT-073 local step run: a normal run exits 0 and its file passes the validation step (the commit step would run)", () => {
  const r = runCollector(allSources(), seeded("2026-12-02T09:00:00.000Z"), NOW);
  assert.equal(r.code, 0, r.stderr); assert.ok(r.valid, r.validation); assert.match(r.stdout, /## Rates run 2026-12-03T09:00:00.000Z/); assert.match(r.stdout, /\| Source \| Class \| Status \|/);
});

test("TC-RAT-074 local step run: an unexpectedly empty result exits 2 and leaves the file untouched, so the job stops before the commit step", () => {
  const r = runCollector(allDown(), SEED, NOW);
  assert.equal(r.code, 2); assert.equal(r.unchanged, true); assert.match(r.stdout + r.stderr, /not published|unexpectedly empty/i);
});

test("TC-RAT-075 the validation step refuses a broken, expired or legacy dataset (exit 1) and accepts the collector's own output", () => {
  const good = runCollector(allSources(), {}, NOW).data;
  assert.equal(validate(good).status, 0);
  assert.equal(validate("{ broken").status, 1);
  assert.equal(validate({ ...SEED }).status, 1, "a schema-1 file is refused");
  const expired = structuredClone(good), o = expired.Offers.find(x => x.Type === "savings" && x.SourceClass === "official"); o.ValidTo = "2026-12-01";
  const r = validate(expired); assert.equal(r.status, 1); assert.match(r.stdout + r.stderr, /expired/i);
  const bad = structuredClone(good); bad.Offers[0].Rate = 0; assert.equal(validate(bad).status, 1);
});
