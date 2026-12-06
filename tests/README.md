# MoneyCompass automated quality foundation (MC-TEST-01, Rev2)

Development-only tests. The application (`docs/`) is untouched, has no build step and no runtime dependency on anything here.

## Prerequisites
- Node.js **26.14.0** (see `.nvmrc`; local development and the CI definition use the same version. It is the only version this suite has been run on, so `engines` requires `>=26.14.0`) and npm
- Windows, macOS or Linux; ~800 MB for the Playwright Chromium download (outside the repository)

## Install
```
npm ci
npx playwright install chromium
```

## Run
| Command | What it does | Typical duration |
|---|---|---|
| `npm test` (`test:baseline`) | **baseline gate**, full scope: Node + browser suites; known defects are reported, anything unexpected or incomplete fails | ≈ 5.7 min |
| `npm run test:strict` | **strict gate**, full scope: any known failure or blocked check fails (fails on the current baseline *by design*) | ≈ 5.7 min |
| `npm run test:diagnostic:node` / `test:diagnostic:browser` | **diagnostic** partial runs (Node layers / browser layer). Never a gate verdict: a clean run exits `3`, not `0` | ≈ 3 s / ≈ 5.5 min |
| `node tests/run-gate.mjs baseline --diagnostic --filter <regex>` | diagnostic run of the tests whose title matches | seconds |
| `npm run test:gate-selftest` | runs the **real gate** against 52 disposable fixture projects (stale, missing, malformed, incomplete results, runner faults, classification rules) | ≈ 40 s |
| `npm run test:gate-mutation` | weakens one gate rule at a time and requires the self-test to catch it | ≈ 3 min |
| `npm run test:unit` / `test:regression` / `test:browser` | raw runners of one layer (no known-failure logic, no verdict) | seconds / seconds / minutes |

Partial flags (`--no-browser`, `--browser-only`, `--filter`) are refused unless `--diagnostic` is given.

### Where results go
Every gate execution has a run id and its own directory `tests/.artifacts/runs/<runId>/` (git-ignored) holding `node-results.json`, `playwright-results.json`, the runner logs and `gate-<mode>.json/.md`. The last report is also copied to `tests/.artifacts/gate-<mode>.json/.md`; that copy is deleted when the next gate starts, so a crashed gate cannot leave an old verdict behind. The gate reads **only** result files that carry its own run id (see below). Failed browser tests leave screenshots/traces in `tests/.artifacts/playwright/`.

### Exit codes
| Code | Meaning |
|---|---|
| `0` | gate passed (full scope) |
| `1` | gate failed: unexpected failure / pass / skip, changed failure symptom, stale or invalid registry entry, incomplete or duplicated inventory; strict mode: any known failure or blocked check |
| `2` | infrastructure or runner failure: runner could not start, was terminated, timed out, exited abnormally, or its result file is missing, malformed, stale, incomplete or contradicts the exit status; browser/server error. **Not a product verdict** |
| `3` | diagnostic (partial) run finished without findings. **Not a gate pass** |

## How the gate decides
1. **Inventory** – what *should* run is discovered, not counted by hand: Node suites by scanning `test("TC-…")` declarations (a declaration whose title is not a literal is reported), Playwright suites by `playwright test --list`. Every test needs a unique `TC-AAA-000[a]` identifier.
2. **Run** – each requested runner is a child process with a timeout for the whole runner: node 10 min, Playwright 40 min (raised from 25 min under O-17, owner-approved 2026-12-04, after the full browser suite reached the limit at 1,500 s; the per-test timeouts in playwright.config.mjs are unchanged). Its whole process tree is stopped on timeout, which is a RUNNER_TIMEOUT (exit 2), never a pass. Both runners write ONE result file, atomically, at the end of their run, into this execution's directory, carrying the gate's run id.
3. **Accept results only if** the runner started, was not terminated or timed out, exited 0 or 1, and left a file that is valid JSON of the expected schema, has this run id, is newer than the gate start, says `completed: true`, lists as many tests as were planned, and agrees with the exit status (exit 0 ⇔ no failed test). Otherwise the verdict is *runner failure* (exit 2) and no file from an earlier run is ever consulted.
4. **Completeness** – zero executed tests, a runner that produced no rows, a missing required suite (`unit`, `regression`, `integration`, `browser`), an inventoried test that did not run, an executed test that is not in the inventory, a duplicate identifier or a test without an identifier all fail the gate.
5. **Registry** is validated (structure, specific signatures, approved blockers) and checked against the selected scope: an entry whose test is not in the inventory is stale; an entry naming the wrong runner is an error.
6. **Classification** – PASS · KNOWN_FAILURE · UNEXPECTED_FAILURE · UNEXPECTED_PASS · UNEXPECTED_SKIP · BLOCKED · INFRASTRUCTURE_ERROR.

## Known-baseline-failure policy
- A test that fails on the baseline because of a *verified* defect is **not skipped**. It keeps its correct expectation and is listed in `known-failures.json` with: finding ID, test ID, expected failure reason, failure **signature**, `failureKind`, severity, evidence classification, responsible milestone, status.
- A failure is KNOWN only if it is an **assertion** failure whose message contains every part of the registered signature (whitespace-normalised). An exception, a timeout or a different assertion is UNEXPECTED, even if it mentions the finding ID. Infrastructure signatures (connection refused, timeouts, browser closed …) always win over the registry. Signatures that are only a finding identifier, or shorter than 12 characters, make the registry invalid.
- A changed symptom (a different count, value or text) is therefore reported and needs an explicit registry review.
- A registered test that **passes** is an unexpected pass (the defect may be fixed – review and remove the entry). Resolved entries are listed under `resolved` in the registry file (traceability) and in `tests/scripts/build-known-failures.mjs`.
- New defects are never silently allow-listed: an entry needs a real finding ID, a reasoned expectation and owner review.
- The summary separates **confirmed product defects**, **awaiting financial-reference validation (MC-CALC-01, not certified)** and **approved blockers**.
- `blocked` is limited to approved blockers listed in the registry (`approvedBlockers`). Today there is one: `OWNER_LICENCE_KEY_REQUIRED` (lifted by `MC_TEST_LICENCE_KEY`). The skip reason must carry `BLOCKED[OWNER_LICENCE_KEY_REQUIRED]`; a skip with any other reason, or a skip while the key IS set, is an UNEXPECTED_SKIP. Strict mode fails while any test is blocked. The licence is never bypassed.

## What the suites do and do not prove
- Synthetic data only; disposable browser contexts; loopback server on `127.0.0.1`; no live banking or ranking website is contacted; the NBP API and CDNs are answered locally.
- Backup tests use **Origin Private File System** handles in place of the OS file picker: they verify the application's logic, not behaviour with real external drives or permission dialogs. Race tests synchronise on the operation reaching its suspension point (a gate resolved from inside the stubbed browser API), not on timers.
- **TC-BRW-018 (Compare Offers) has never been executed** (it needs a Pro licence key). Its selectors and wording are reviewed, not verified. TC-BRW-025 (scheduled backup) needed a licence only because backup was a Pro feature; since MC-DATA-HF-01 (DATA-005) backup is free and the test runs and passes without a key.
- MC-DATA-HF-01 results for the six data-safety findings (DATA-001/002/004/005/014/016) are in the `TC-REC-001..035` and `TC-BRW-030..049` tests; the independent-review corrections of MC-DATA-HF-01 Rev2 (structural validation on every destructive path, fail-closed storage reads, profile list checked against the stored records, re-read replacement target, backup-settings look-ups that fail, shared backup files, pending backup jobs, file-password changes) are in `tests/regression/data-review-rev2.test.mjs` (`TC-REC-036..072`) and `tests/browser/data-review-rev2-backup.spec.mjs` (`TC-BRW-050..062`). The storage and IndexedDB failures are injected by wrapping the browser API inside the test page; the application is not modified. A Pro user's behaviour of the backup is not tested here (no licence key); the backup code has no licence logic any more. The native file picker with a real user-selected file has **not** been tested by automation (see the MC-DATA-HF-01 physical-verification document).
- Service-worker logic is verified both on a modelled cache (Node) and in a real Chromium; mixed-version deployments (SW-003) are **not** covered.
- Chromium only; no real devices.
- The self-test proves the gate's rules against fixtures; it does not prove the application.

## Layout
```
tests/
  unit/ regression/ integration/   node:test suites (TC-CAL, TC-TAX, TC-CSV, TC-RAT, TC-SW, TC-STO, TC-BAK, TC-REC, TC-GATE)
  browser/                         Playwright specs (TC-BRW, TC-SWB) + support.mjs
  helpers/                         node-env, collector + fetch-stub, test-server, sw-harness,
                                   gate-result (result schema/validation), registry (rules + signature matching),
                                   inventory (discovery), json-reporter / pw-gate-reporter (write the result files)
  fixtures/                        synthetic CSV statements, legacy profile/backup files, rates datasets
  scripts/                         fixture generator, registry builder, gate self-test + fake runner, gate mutation check
  known-failures.json              machine-readable registry
  run-gate.mjs                     quality gate runner
```

## Troubleshooting
- `Executable doesn't exist` → `npx playwright install chromium`.
- Exit 2 with `RESULT_*` / `RUNNER_*` → see `tests/.artifacts/runs/<runId>/<runner>.log`; fix the environment and re-run. Do not treat it as a product result.
- Many browser timeouts → close stray `chrome-headless-shell` processes; re-run.
- Unexpected pass → confirm the defect is really fixed, then update `scripts/build-known-failures.mjs` and regenerate the registry (`node tests/scripts/build-known-failures.mjs`).

## Test groups (MC-TEST-PERF-01, mandatory from 2026-12-06)
Every test file belongs to exactly one of five groups (`tests/groups.json`):

| Group | Area | Tests | Time alone (8 workers) |
|---|---|---|---|
| G1 | financial calculations and business logic | 143 | 44 s |
| G2 | data integrity, storage, migration, concurrency, backup, recovery, privacy, security | 321 | 172 s |
| G3 | UI, navigation, accessibility, localization, themes, interface modes | 52 | 237 s |
| G4 | external services, bank data, rates, crypto prices, calendar | 123 | 58 s |
| G5 | platform, PWA, service worker, updates, offline, licensing, imports, exports | 94 | 54 s |

| Command | What it does |
|---|---|
| `npm run test:groups` (`run-groups.mjs --affected`) | **normal command after a change**: runs only the groups whose inputs changed |
| `npm run test:groups:status` | each group VALID / STALE (which files changed) / MISSING, its verdicts, the release verdict |
| `node tests/run-groups.mjs --groups G2,G4` | any combination of groups |
| `npm run test:groups:all` | all five groups in one execution (≈ 8 min) |
| `npm run test:groups:failed` | only the groups whose last record was not accepted |
| `node tests/run-groups.mjs --ids TC-PRV-021,TC-BRW-249` | targeted tests (diagnostic: never changes a record, never a verdict) |
| `npm run test:release` | the release verdict from the five records, **without running anything** |
| `npm run test:both` | the full gate once, scored as baseline AND strict |

**One execution, two verdicts.** Every run is scored as baseline and strict from the same results. Running the suite a second time for strict is never needed.

**Retention and invalidation.** After a run, each group gets a record `tests/.artifacts/groups/<G>.json` holding:
- run id, date, commit, branch and uncommitted files;
- SHA-256 of every input file;
- configuration, environment (Node, OS, Playwright, Chromium) and duration;
- every test's outcome and class;
- the baseline and strict verdicts, and whether the group was accepted.

A record stays VALID only while every input is byte-for-byte unchanged. The inputs are:
- the group's declared sources, plus the shared files (`shared.sources`);
- **any file no group claims** (if the impact is unclear, every group reruns);
- the files the group's tests load, found automatically (the import graph of the Node tests and the `/app/...` modules named in the browser specs);
- the group's test files, plus the shared test infrastructure (helpers, fixtures, configs, `known-failures.json`, `groups.json`);
- the environment.

`sw.js` counts as changed by a new cache version and BUILD hash only when that hash is wrong for the files.

The release verdict needs all five records VALID and accepted, and they must cover the inventory exactly once.

**Parallel browser runs.** `run-groups.mjs` uses 8 Playwright workers and spreads single tests over them (`--fully-parallel`). Each worker has its own loopback server and every test has a fresh browser context. The server is reset before every test (`tests/browser/support.mjs`). Measured on 2026-12-06 (16 cores):
- results were identical to the 1-worker run;
- the slowest test with the default 60 s limit used 42 s.

Use `--workers 1 --files-parallel` to reproduce the old sequential run.

| Measurement (commit d23bacc / 0ad3410) | Duration |
|---|---|
| before: full baseline gate, 1 worker | 1861 s |
| before: full strict gate, 1 worker (second execution) | 2115 s |
| before: baseline + strict | **3976 s (66 min)** |
| all groups, one execution, both verdicts, 8 workers, files kept together | 651 s |
| all groups, one execution, both verdicts, 8 workers, single tests spread | **476 s (8 min)** |
| the five groups one after another (44 + 172 + 237 + 58 + 54) | 565 s |
| typical correction run: one group (G2 privacy and data) | **172 s** |
| `--release` / `--status` (no execution) | ≈ 3 s |

**GitHub CI** (`.github/workflows/quality.yml`, pull requests and manual runs):
1. Gate self-test.
2. All five groups in ONE execution (`run-groups.mjs --all`). The job fails on the baseline verdict, as before; the strict verdict is reported from the same results.
3. Release verdict: `run-groups.mjs --release --require-one-run`. Only the records of this CI run at this commit count: local results are never CI evidence.
4. Both reports and the release verdict go to the job summary; the records, run directories and traces are kept as an artifact for 14 days.

Workers: 1 per 2 CPU cores of the runner, between 1 and 4 (a 4-core GitHub runner gets 2).
