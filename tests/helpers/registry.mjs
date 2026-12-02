// Known-failure registry: structure rules and signature matching. Used by the gate AND by the registry consistency tests, so the rules cannot drift apart.
import { collapse } from "./gate-result.mjs";

export const REG_STATUSES = ["confirmed-defect", "reference-pending-validation", "blocked"];
export const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"];
const REQUIRED = ["findingId", "testId", "runner", "expectedFailureReason", "signature", "severity", "evidenceClassification", "responsibleMilestone", "status"];
const BARE_ID = /^[A-Z]+-\d+(\/\d+)?:?$/;

export const signatureParts = sig => (Array.isArray(sig) ? sig : [sig]).map(x => collapse(x));

/** A failure matches an entry only when it is an assertion failure and EVERY signature part occurs in the (whitespace-collapsed) message. */
export function matchesSignature(entry, failure) {
  if ((entry.failureKind || "assertion") !== failure.failureKind) return false;
  const m = collapse(failure.message);
  return signatureParts(entry.signature).every(p => p && m.includes(p));
}

/** Returns a list of problems (empty = registry is structurally sound and every signature is specific). */
export function validateRegistry(doc) {
  const problems = [], entries = doc?.entries;
  if (!Array.isArray(entries)) return ["registry has no entries array"];
  const blockers = doc.approvedBlockers || {}, seen = new Set();
  for (const [code, b] of Object.entries(blockers)) { if (!b?.description || !b?.liftedByEnv) problems.push(`approvedBlockers.${code}: needs description and liftedByEnv`); }
  for (const e of entries) {
    const at = e?.testId || "(entry without testId)";
    for (const f of REQUIRED) if (e?.[f] === undefined || e[f] === "" || (Array.isArray(e[f]) && !e[f].length)) problems.push(`${at}: missing ${f}`);
    if (!e?.testId) continue;
    if (!/^TC-[A-Z]+-\d{3}[a-z]?$/.test(e.testId)) problems.push(`${at}: malformed testId`);
    if (seen.has(e.testId)) problems.push(`${at}: duplicate registry entry`); seen.add(e.testId);
    if (!/^(DATA|RATES|CALC|TAX|SW|UX|A11Y|SEC|I18N|TEST|RUN|PERF)-\d{3}$/.test(e.findingId || "")) problems.push(`${at}: malformed findingId`);
    if (!SEVERITIES.includes(e.severity)) problems.push(`${at}: bad severity`);
    if (!REG_STATUSES.includes(e.status)) problems.push(`${at}: bad status`);
    if (!["node", "playwright"].includes(e.runner)) problems.push(`${at}: bad runner`);
    if ((e.failureKind || "assertion") !== "assertion") problems.push(`${at}: failureKind must be assertion`);
    const parts = signatureParts(e.signature);
    for (const p of parts) {
      if (p.length < 12) problems.push(`${at}: signature part '${p}' is too short to be specific`);
      if (BARE_ID.test(p)) problems.push(`${at}: signature part '${p}' is only a finding identifier`);
    }
    if (parts.length && !parts.some(p => p.includes(e.findingId))) problems.push(`${at}: no signature part names ${e.findingId}`);
    if (e.status === "blocked") { if (!blockers[e.blockedReasonCode]) problems.push(`${at}: blockedReasonCode '${e.blockedReasonCode}' is not an approved blocker`); }
    else if (e.blockedReasonCode) problems.push(`${at}: only blocked entries carry a blockedReasonCode`);
  }
  return problems;
}
