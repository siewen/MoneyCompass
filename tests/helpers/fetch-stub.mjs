// Preload module for the isolated collector run (node --import). Replaces fetch() so that NO network access is possible:
// only URLs listed in the fixture map answer; every other URL throws. Every attempted URL is appended to MC_FETCH_LOG.
import { readFileSync, appendFileSync } from "node:fs";
const map = JSON.parse(readFileSync(process.env.MC_FETCH_FIXTURES, "utf8"));
globalThis.fetch = async (url) => {
  url = String(url);
  appendFileSync(process.env.MC_FETCH_LOG, url + "\n");
  const f = map[url];
  if (!f) throw new Error("test network is closed: " + url);
  if (f.throw) throw new Error(f.throw);
  const status = f.status ?? 200;
  return new Response(f.body ?? "", { status });
};
