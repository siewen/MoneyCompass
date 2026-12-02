// Regenerates tests/fixtures/legacy-backup-*.mcbak from the BASELINE crypt.js (accepted audit commit f33968a).
// The fixtures freeze the on-disk backup formats so later milestones can prove they still open old files.
// Run only when intentionally adding a fixture:  node tests/scripts/generate-backup-fixtures.mjs
import "../helpers/node-env.mjs";
import { readFile, writeFile } from "node:fs/promises";
import * as core from "../../docs/app/js/core.js";
import * as crypt from "../../docs/app/js/crypt.js";
const legacy = JSON.parse(await readFile(new URL("../fixtures/legacy-profile-v1.json", import.meta.url), "utf8"));
await core.startStorage();   // MC-DATA-01 (was core.loadCurrent())
const data = core.normalise(legacy);
await writeFile(new URL("../fixtures/legacy-backup-builtin.mcbak", import.meta.url), await crypt.backupFileText(data));
await crypt.setFilePassword("synthetic-fixture-pw-1");
await writeFile(new URL("../fixtures/legacy-backup-password.mcbak", import.meta.url), await crypt.profileFileText(data));
console.log("fixtures written");
