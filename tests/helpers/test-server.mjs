// Loopback-only static server for the browser tests. Serves a directory READ-ONLY (default: the repository's docs/ folder, so the app
// lives at /app/ exactly as on GitHub Pages) and offers a small control API for failure injection:
//   GET /__ctl/rule?match=<substring>&status=<code>[&body=<text>][&type=<content-type>]   every later request whose path contains <substring> answers
//       <status> (MC-TECH-01: optional content type, default text/plain, e.g. an HTML page answered with 200 for a script)
//   GET /__ctl/swap?path=<path>&file=<name>                          serve tests/fixtures/<name> for <path>
//   GET /__ctl/reset                                                 clear all rules
//   GET /__ctl/log                                                   request log (JSON)
// Binds 127.0.0.1 only, ephemeral port, no CORS, no outbound network access.
import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join, extname, normalize, relative, isAbsolute } from "node:path";

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".svg": "image/svg+xml", ".png": "image/png", ".webmanifest": "application/manifest+json", ".mcbak": "application/octet-stream" };
export const DEFAULT_ROOT = fileURLToPath(new URL("../../docs/", import.meta.url));
const FIXTURES = fileURLToPath(new URL("../fixtures/", import.meta.url));

export async function startServer({ root = DEFAULT_ROOT, port = 0 } = {}) {
  let rules = [], swaps = {}, log = [];
  const srv = http.createServer(async (req, res) => {
    const u = new URL(req.url, "http://127.0.0.1");
    const send = (code, body, type = "text/plain; charset=utf-8", extra = {}) => { res.writeHead(code, { "content-type": type, "cache-control": "no-store", ...extra }); res.end(body); };
    if (u.pathname.startsWith("/__ctl/")) {
      const cmd = u.pathname.slice(7);
      if (cmd === "rule") rules.push({ match: u.searchParams.get("match"), status: +u.searchParams.get("status"), body: u.searchParams.get("body") ?? "forced", type: u.searchParams.get("type") || undefined });
      else if (cmd === "swap") swaps[u.searchParams.get("path")] = u.searchParams.get("file");
      else if (cmd === "reset") { rules = []; swaps = {}; log = []; }
      else if (cmd === "log") return send(200, JSON.stringify(log), "application/json");
      return send(200, "ok");
    }
    log.push(u.pathname + u.search);
    const rule = rules.find(r => u.pathname.includes(r.match)); if (rule) return send(rule.status, rule.body, rule.type);
    let file;
    if (swaps[u.pathname]) file = join(FIXTURES, swaps[u.pathname]);
    else { let p = decodeURIComponent(u.pathname); if (p.endsWith("/")) p += "index.html"; file = normalize(join(root, p)); const rel = relative(root, file); if (rel.startsWith("..") || isAbsolute(rel)) return send(403, "forbidden"); }
    try { const s = await stat(file); if (!s.isFile()) throw 0; send(200, await readFile(file), TYPES[extname(file)] || "application/octet-stream"); } catch { send(404, "not found"); }
  });
  await new Promise(r => srv.listen(port, "127.0.0.1", r));
  const base = "http://127.0.0.1:" + srv.address().port;
  const ctl = async (cmd, params = {}) => (await fetch(base + "/__ctl/" + cmd + "?" + new URLSearchParams(params))).text();
  return { url: base, ctl, reset: () => ctl("reset"), log: async () => JSON.parse(await ctl("log")), close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r); }) };
}
