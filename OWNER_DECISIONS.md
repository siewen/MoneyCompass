# MoneyCompass — owner decision register

Decisions the owner has taken on questions raised by the audits. Each entry says what was decided, when, where it is implemented and
how it is checked. The open questions are listed in the MC-QA-01 audit (`16_OWNER_DECISIONS_REQUIRED.md`, O-01 … O-16); only decided
items are recorded here. An entry changes only by a new owner decision.

| ID | Decision | Decided | Recorded | Where it is implemented | How it is checked |
|---|---|---|---|---|---|
| O-05 | Ranking and comparison sites (e.g. rankomat.pl, totalmoney.pl) are **secondary and informational only**. Their records **may be displayed for information when clearly marked as not verified**, but they **cannot by themselves establish verified status**: an offer is compared, ranked as best or recommended only after it has been verified on the bank's own official page or document. (Wording corrected in MC-CALC-01 Rev2: the earlier text said ranking records were not shown at all, which neither the decision nor the app says.) | Owner, MC-CALC-01 brief (2026-12-03) | MC-CALC-01 | MC-RATES-01 source classes: ranking records are kept as discovery data, labelled "not verified", and never enter comparisons (`docs/app/js/offers.js` eligibility gate; `tools/update-rates.mjs` collector) | TC-RAT-001, TC-RAT-028, TC-RAT-061; MC-RATES-01 `03_SOURCE_COVERAGE_AND_LIMITATIONS.md` |
| O-06 | Freshness thresholds **36 hours** (current) and **72 hours** (aging) are adopted as **configurable defaults**, not fixed rules. | Owner, MC-CALC-01 brief (2026-12-03) | MC-CALC-01 | `docs/app/js/offers.js`: `POLICY = { currentHours: 36, agingHours: 72, … }`, the one place to change them | TC-RAT-036, TC-RAT-041, TC-BRW-104 |
| O-07 | **Aging** offers (older than the current threshold, within the aging threshold) **are shown with a warning** and are **excluded from best-offer selection**. Stale offers are not shown as available. | Owner, MC-CALC-01 brief (2026-12-03) | MC-CALC-01 | MC-RATES-01 client gate and Compare Offers / overview labelling | TC-RAT-036, TC-BRW-102 … TC-BRW-104 |
| O-06 (schedule) | **Twice-daily collection** (the second daily trigger proposed with O-06 in MC-QA-01) is approved **for a future authorised deployment**. | Owner, MC-CALC-01 brief (2026-12-03) | MC-CALC-01 | `.github/workflows/rates.yml` already has two schedules, 05:17 and 17:17 UTC, plus manual start, one run at a time. No change was needed. The workflow was **not** run, triggered or deployed. | TC-RAT-070 (deterministic check of the two cron lines, manual start and concurrency) |

Not decided here: O-01 … O-04, O-08 … O-16 stay open as listed in MC-QA-01.

## Notes for MC-CALC-01 (calculation policy, not an owner decision)

The MC-CALC-01 calculation rules (number input, rounding, invalid and missing values, dates, currency) are documented in the MC-CALC-01
acceptance package (`01_CALCULATION_REFERENCE_REGISTER.md`). They are engineering rules under the brief, not owner decisions. Two of them
would benefit from owner confirmation:
- English-language number input reads "1,234" as 1234.
- Loan rates the calculator supports: from 0 % to below 100 % a year (`LOAN_RATE_SUPPORTED` in `core.js`). Revised in MC-CALC-01 Rev2:
  rates outside this range are refused as **unsupported**, not as impossible. Negative rates exist in principle but are not modelled;
  100 % and more is mathematically possible but almost always a typing error. Rates above the legal maximum interest but below 100 % are
  accepted, and the debt advice warns about them. An entered rate is never clamped or changed. The owner may move or remove the upper bound.
