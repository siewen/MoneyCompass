// Test inventory: what SHOULD run, discovered from the sources (no hard-coded totals).
//   node tests        static scan of *.test.mjs: every test(...) call must have a literal title, otherwise the scan reports it as undiscoverable
//   playwright tests  `playwright test --list` (loads the specs, launches no browser), which also expands parametrised tests
import { readdirSync, readFileSync, statSync, existsSync } from "node:fs";
import { join, relative } from "node:path";
import { spawn } from "node:child_process";
import { idOf } from "./gate-result.mjs";

const walk = (dir, pat, out = []) => { if (!existsSync(dir)) return out; for (const f of readdirSync(dir)) { const p = join(dir, f); if (f === "node_modules" || f === ".artifacts") continue; statSync(p).isDirectory() ? walk(p, pat, out) : pat.test(f) && out.push(p); } return out; };
const CALL = /(?<![.\w$])test(?:\.(?:skip|only|todo))?\(/g;
const LITERAL = /(?<![.\w$])test(?:\.(?:skip|only|todo))?\(\s*(?:"((?:[^"\\\n]|\\.)*)"|'((?:[^'\\\n]|\\.)*)'|`((?:[^`\\]|\\.)*)`)/g;

/** Static scan of node:test sources. Returns { tests: [{title,id,file,suite,runner}], problems: [string] }. */
export function scanNodeSuite(root, suite) {
  const tests = [], problems = [];
  for (const file of walk(join(root, suite.dir), /\.test\.mjs$/)) {
    const src = readFileSync(file, "utf8"), rel = relative(join(root, "tests"), file).replace(/\\/g, "/");
    const calls = (src.match(CALL) || []).length; let lits = 0;
    for (const m of src.matchAll(LITERAL)) { const t = m[1] ?? m[2] ?? m[3]; if (m[3] !== undefined && t.includes("${")) continue; lits++; tests.push({ title: t, id: idOf(t), file: rel, suite: suite.name, runner: "node" }); }
    if (calls !== lits) problems.push(`${rel}: ${calls - lits} test declaration(s) have no literal title and cannot be inventoried`);
  }
  return { tests, problems };
}

/** Lists Playwright tests without running them. */
export function listPlaywright({ root, execPath, cli, timeoutMs = 120000 }) {
  return new Promise(resolve => {
    const p = spawn(execPath, [cli, "test", "--list", "--reporter=json"], { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "", done = false; const finish = r => { if (!done) { done = true; clearTimeout(t); resolve(r); } };
    const t = setTimeout(() => { p.kill(); finish({ tests: [], problems: ["playwright --list timed out"] }); }, timeoutMs);
    p.stdout.on("data", d => out += d); p.stderr.on("data", d => err += d);
    p.on("error", e => finish({ tests: [], problems: ["playwright --list could not start: " + e.message] }));
    p.on("close", () => {
      let j; try { j = JSON.parse(out); } catch { return finish({ tests: [], problems: ["playwright --list produced no JSON: " + (err || out).slice(0, 300)] }); }
      const tests = [], problems = (j.errors || []).map(e => "playwright --list: " + String(e.message || e).slice(0, 200));
      const rec = s => { for (const sp of s.specs || []) tests.push({ title: sp.title, id: idOf(sp.title), file: String(sp.file).replace(/\\/g, "/"), runner: "playwright" }); for (const c of s.suites || []) rec(c); };
      for (const s of j.suites || []) rec(s);
      finish({ tests, problems });
    });
  });
}
