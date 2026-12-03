// Preload module for the isolated collector run (node --import). Replaces fetch() so that NO network access is possible:
// only URLs listed in the fixture map answer; every other URL throws. Every attempted URL is appended to MC_FETCH_LOG.
// Fixture entries: { body, status?, headers? } answers; { throw } fails like a network error; { hang: true } never answers until
// the caller's AbortSignal fires (a timeout), exactly like a server that does not respond.
import { readFileSync, appendFileSync } from "node:fs";
const map = JSON.parse(readFileSync(process.env.MC_FETCH_FIXTURES, "utf8"));
globalThis.fetch = async (url, init = {}) => {
  url = String(url);
  appendFileSync(process.env.MC_FETCH_LOG, url + "\n");
  const f = map[url];
  if (!f) throw new Error("test network is closed: " + url);
  if (f.throw) throw new Error(f.throw);
  // an open socket keeps a real process alive while it waits; the interval stands in for it (AbortSignal.timeout alone does not)
  if (f.hang) return new Promise((_, reject) => { const s = init.signal, keep = setInterval(() => {}, 1000); if (!s) return;
    const stop = () => { clearInterval(keep); reject(s.reason); }; if (s.aborted) stop(); else s.addEventListener("abort", stop); });
  const status = f.status ?? 200;
  return new Response(f.body ?? "", { status, headers: f.headers || {} });
};
