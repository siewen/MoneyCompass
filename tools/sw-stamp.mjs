// MC-TECH-01 (SW-003): the service worker serves every page from ONE version's cache, so a changed app file reaches users only through a new worker
// version. This tool writes the SHA-256 of every precached file (in list order, line endings normalised to LF as in the repository) into sw.js as BUILD,
// and moves the cache name to the next version number when that hash changed. tests/unit/service-worker.test.mjs (TC-SW-020) fails whenever a
// precached file changed and this tool was not run. Usage: node tools/sw-stamp.mjs [--check]
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import vm from "node:vm";

const APP = new URL("../docs/app/", import.meta.url), SW = new URL("sw.js", APP);
export function buildHash(swText = readFileSync(SW, "utf8")) {
  const files = Array.from(vm.runInNewContext(/const FILES = (\[[\s\S]*?\]);/.exec(swText)[1]));
  const h = createHash("sha256");
  for (const f of files.filter(f => f !== "./")) {
    const buf = readFileSync(new URL(f, APP));
    const body = /\.(png|jpe?g|gif|webp|ico)$/.test(f) ? buf : Buffer.from(buf.toString("utf8").replace(/\r\n/g, "\n"), "utf8");
    h.update(f + "\0" + body.length + "\0"); h.update(body);
  }
  return "sha256:" + h.digest("hex");
}
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, "/").split("/").pop())) {
  let sw = readFileSync(SW, "utf8");
  const want = buildHash(sw), have = /const BUILD = "([^"]+)";/.exec(sw)[1];
  if (process.argv.includes("--check")) { console.log(want === have ? "BUILD up to date: " + want : "BUILD OUT OF DATE: have " + have + ", files give " + want); process.exit(want === have ? 0 : 1); }
  if (want === have) { console.log("unchanged: " + want); process.exit(0); }
  const n = +/const CACHE = "moneycompass-v(\d+)";/.exec(sw)[1];
  sw = sw.replace(/const CACHE = "moneycompass-v\d+";/, `const CACHE = "moneycompass-v${n + 1}";`).replace(/const BUILD = "[^"]+";/, `const BUILD = "${want}";`);
  writeFileSync(SW, sw);
  console.log(`moneycompass-v${n} -> moneycompass-v${n + 1}, BUILD ${want}`);
}
