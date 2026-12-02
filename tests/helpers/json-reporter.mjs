// node:test custom reporter: one JSON array of {name, status, durationMs, message, file} for the gate runner.
export default async function* jsonReporter(source) {
  const out = [];
  for await (const e of source) {
    if (e.type !== "test:pass" && e.type !== "test:fail") continue;
    const d = e.data, kind = d.details?.type;
    if (kind === "suite") continue;
    const err = d.details?.error, msg = err ? (err.cause?.message || err.message || String(err)) : "";
    out.push({ name: d.name, status: d.skip ? "skipped" : e.type === "test:pass" ? "pass" : "fail", durationMs: Math.round(d.details?.duration_ms ?? 0), message: String(msg).slice(0, 1500), file: (d.file || "").replace(/\\/g, "/").split("/tests/").pop() });
  }
  yield JSON.stringify(out, null, 1);
}
