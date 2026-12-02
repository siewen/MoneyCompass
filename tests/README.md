# MoneyCompass automated quality foundation (MC-TEST-01)

Development-only tests. The application (`docs/`) is untouched, has no build step and no runtime dependency on anything here.

## Prerequisites
- Node.js >= 22 (verified with 26.14.0) and npm
- Windows, macOS or Linux; ~800 MB for the Playwright Chromium download (outside the repository)

## Install
```
npm ci
npx playwright install chromium
```

## Run
| Command | What it does | Typical duration |
|---|---|---|
| `npm test` (`test:baseline`) | **baseline gate**: Node + browser suites; known defects are reported, anything unexpected fails | ≈ 5.6 min (335 s measured, 3 runs) |
| `npm run test:strict` | **strict gate**: any failing or blocked check fails (fails on the current baseline *by design*) | ≈ 5.6 min |
| `npm run test:unit` / `test:regression` / `test:browser` | raw runners of one layer (no known-failure logic) | seconds / seconds / minutes |
| `node tests/run-gate.mjs baseline --no-browser` | Node layers only | ≈ 3 s |
| `npm run test:gate-selftest` | proves the gate detects unexpected failures/passes, changed symptoms, stale entries | ≈ 15 s |
| `npm run test:report` | baseline gate + report files | as baseline |

Outputs go to `tests/.artifacts/` (git-ignored): `gate-<mode>.md` / `.json`, `node-results.json`, `playwright-results.json`, `playwright/` (screenshots and traces of failed tests).

### Exit codes
`0` gate passed · `1` gate failed (unexpected failure, unexpected pass, unexpected skip, stale registry entry; strict mode: any known defect or blocked check) · `2` infrastructure error (browser, server, port, timeout) – **not a product verdict**.

## Known-baseline-failure policy
- A test that fails on the baseline because of a *verified* defect is **not skipped**. It keeps its correct expectation and is listed in `known-failures.json` with: finding ID, test ID, expected failure reason, failure **signature**, severity, evidence classification, responsible milestone, status.
- The baseline gate fails when a registered test fails with a *different* symptom, when a registered test **passes** (the defect may be fixed – review and remove the entry), when an unregistered test fails, when a registered test disappears, or on infrastructure errors.
- New defects are never silently allow-listed: an entry is added only with an actual finding ID, a reasoned expectation and owner review.
- Financial references that are the auditor's own computation (tax/payroll) are `reference-pending-validation` and assigned to MC-CALC-01. They are **not certified**.
- `blocked` means the check needs input only the owner can supply (a licence key); it is skipped *conditionally* and reported as BLOCKED, never as passed.

## What the suites do and do not prove
- Synthetic data only; disposable browser contexts; loopback server on `127.0.0.1`; no live banking or ranking website is contacted; the NBP API and CDNs are answered locally.
- The licence is never bypassed. Optional: set `MC_TEST_LICENCE_KEY` (owner-supplied) to run the Pro-gated check.
- Backup tests use **Origin Private File System** handles in place of the OS file picker: they verify the application's logic, not behaviour with real external drives or permission dialogs.
- Service-worker logic is verified both on a modelled cache (Node) and in a real Chromium; mixed-version deployments (SW-003) are **not** covered.
- Chromium only; no real devices.

## Layout
```
tests/
  unit/ regression/ integration/   node:test suites (TC-CAL, TC-TAX, TC-CSV, TC-RAT, TC-SW, TC-STO, TC-BAK, TC-GATE)
  browser/                         Playwright specs (TC-BRW, TC-SWB) + support.mjs
  helpers/                         node-env (test doubles), collector + fetch-stub, test-server, sw-harness, json-reporter
  fixtures/                        synthetic CSV statements, legacy profile/backup files, rates datasets
  scripts/                         fixture generator, registry builder, gate self-test
  known-failures.json              machine-readable registry
  run-gate.mjs                     quality gate runner
```

## Troubleshooting
- `Executable doesn't exist` → `npx playwright install chromium`.
- Many browser timeouts → close stray `chrome-headless-shell` processes; re-run; the gate reports exit code 2.
- Unexpected pass → confirm the defect is really fixed, then update `scripts/build-known-failures.mjs` and regenerate the registry (`node tests/scripts/build-known-failures.mjs`).
