# API-DEV-M04: Test Runner V1

Status: **REVIEW / AWAITING LIVE DEMO ACCEPTANCE**. Open: the owner's live DEMO run
([steps](../packages/test-runner/README.md#live-demo-acceptance)).

**Current state (2026-12-19):** 23 suites (9 read-only, 14 business workflow suites on DEMO with opt-in), one engine for
the CLI and the Explorer, the webhook tester. The suites run against the published contract, revision 2026-12-25.r42;
no candidate file is needed. Everything below is the record of how the milestone got here: statements in it
(revisions, test counts, "not published") were true on their date. The last entry is
[the functional audit](#functional-audit-2026-12-19).

## Goal

An automated test runner for EasyInvoice API integrations, usable from the CLI and from the Explorer, built on the
Shared API Core (decision D02): one engine, no second HTTP client, validation, authentication or safety policy.

## Prerequisites

M02 and M03 accepted. Contract: the published release specification, revision `2026-12-16` (31 operations).

## Scope

- **Engine** (`packages/test-runner`): suites, test cases, shared prerequisites, expected outcomes, sequential
  execution, progress events, cancellation, timing, structured results, JSON report.
- **Suites:** connection and identity; authentication (valid, missing, invalid, other-environment key);
  capabilities and permissions; environment isolation (local and remote checks stated separately); endpoint smoke
  tests (safe `GET` operations of the published contract); contract validation.
- **CLI:** `npm run api:test`; key from `EASYINVOICE_API_KEY` or a hidden prompt, never an argument; DEMO default;
  `--allow-prod-reads` the only way to PROD; exit codes 0/1/2 (and 130 on cancel).
- **Explorer:** the Test Runner page (configuration, live execution, results by suite, filter, details, open in
  Request Builder, JSON export, session history).
- **Honesty rule:** not implemented, not available on the server, not permitted, not verifiable → `SKIPPED` with a
  reason, never `PASS`; a run with only skipped tests is *not verified*, never a success.

## Out of scope

Business workflow suites and any data-modifying test (M06; brought into M04 by the owner on 2026-12-17, see
the extension below), JUnit XML, load testing, rate-limit exhaustion, DEMO
reset, credential creation/rotation/revocation, M05 release work.

Two items of the original M04 outline are deliberately not in V1: **request-body negative validation** (needs
`POST`/`PUT` requests, which the runner does not send before M06) and a separate **permissions suite** (permission
checks are part of the capabilities suite and of the smoke suite's scope handling).

## Acceptance criteria

- The suites run green against a DEMO server that offers only `/me` and `/capabilities`, with every other operation
  reported `SKIPPED`.
- Against PROD, nothing runs without `--allow-prod-reads`, and no write is ever sent (tested with a stub server).
- Reports contain no credentials (tested).
- CLI and Explorer produce identical JSON for the same run.

## Result

Usage, suites, statuses, categories, PROD rules, report format and limitations:
[packages/test-runner/README.md](../packages/test-runner/README.md). Explorer page:
[packages/explorer/README.md](../packages/explorer/README.md#test-runner).

- **Engine** (`src/engine.ts`, `src/context.ts`): plans the selected suites in a fixed order, runs one test and one
  request at a time, emits progress events, cancels the active request through the Core's `AbortSignal` and marks
  the rest `SKIPPED` (`cancelled`), run `complete: false`. Every distinct request is sent once per run and shared
  (`GET /me` serves six tests in four suites). A failed connection prerequisite skips its dependants without
  requests; a network failure stops further requests; a `429` is never repeated.
- **Core reuse**: every request goes through `ApiClient.prepare`/`execute` in `automated` mode (with
  `allowProdReads` only after the opt-in); negative tests use the Core's negative authentication modes and synthetic
  placeholders; results use the Core's `toDiagnostic`, redaction, identity and capability parsers and contract
  validator. The runner adds restrictions only: no modifying request on any environment in V1, no negative test on
  PROD.
- **Suites**: 6 suites, 28 fixed tests plus one smoke test per `GET` operation of the selected specification
  other than `/me` and `/capabilities` (17 in the current release specification; 45 tests in a full DEMO run). Smoke tests read only documented operations with documented
  parameters, a page of at most 5, resource ids from existing list data only, and skip document downloads.
- **Rate limits** (`src/pacer.ts`): at most 80 % of the key's per-minute limit in any rolling minute; waits are
  shown as progress; `Retry-After` up to 30 s is honoured, longer stops the run's requests.
- **Report** (`src/report.ts`): `easyinvoice-api-test-report`, schema version 1; metadata only (no bodies, no
  values of existing resources, URLs as templates), final `redactValue` pass.
- **CLI** (`src/cli.ts`): options, environment variables, hidden key prompt, a key-shaped argument refused without
  echo, PROD refused without opt-in before anything is sent, Ctrl+C writes the partial report, exit codes
  0/1/2/130.
- **Explorer** (`src/server/test-runs.ts`, `src/ui/views/runner.ts`): the local server runs the tests (the key
  never reaches the browser), one run at a time, the last five runs in memory; JSON endpoints under
  `/api/test-suites` and `/api/test-runs` behind the existing session token and Origin checks; the page polls
  every 400 ms while a run is active. "Open in Request Builder" builds the builder input from the in-memory
  request (never in the report) and sends nothing.

### Tests

| Suite | Tests | Covers |
| --- | --- | --- |
| `packages/test-runner/test/runner.test.ts` | 22 | suite discovery and selection order; full DEMO run (expected skips only, no duplicate request); identity-only server green with every other operation skipped; scope skipping; blocked capability; no existing data; contract mismatch, API error, undocumented status, missing error envelope, request id mismatch; `429` not repeated; rejected key skips dependants (4 requests); credential-rejection notes and reuse; a server that accepts any key fails; no key; unreachable server; progress events; cancellation; PROD without opt-in (0 requests); PROD with opt-in (reads only); PROD write refused by the Core; report without key, `Authorization`, business data, with template URLs; only-skipped run not verified |
| `packages/test-runner/test/cli.test.ts` | 11 | help and suite list; configuration errors exit 2; key argument refused without echo; PROD without opt-in; exit 0 with report file; prompted key; failure exit 1; not verified exit 1; `--strict`; cancel exit 130 with partial report; pacer |
| `packages/explorer/test/test-runs.test.ts` | 7 | suite list sends nothing; session token required; background run with progress and builder input; report without builder input or key; PROD opt-in refusal and GET-only PROD run; one run at a time, cancel, report only after the end; **identical normalized JSON from CLI and Explorer for the same run**; clear |
| `packages/explorer/test/runner-model.test.ts` | 4 | filtering, grouping with failures first, progress, labels for every category |
| `packages/explorer/test/e2e/runner.e2e.ts` | 7 | real headless browser: page opens without running anything; select none/all/individual suites; run with progress caught mid-run; outcome *failed*; failure listed first, filter Failed/Skipped/Passed, details of a FAIL (category, expected, schema issue, request id) and a PASS; JSON export without key or `Authorization`; open in Request Builder sends nothing; results kept on return; no console errors |

Mock servers (`packages/test-runner/test/mock-api.ts`: documented authentication order, synthetic keys and data,
failure injection) and the mock credential store only; no real API request. No screenshot artifacts.

Results on 2026-12-16: `npm run check` passed (281 tests, previously 237; typecheck, contract verification, content
scan of 198 files, link check, reference check). `npm run test:e2e` passed (30 browser tests: 23 Explorer, 7 Test
Runner; headless Chrome).

### Findings for the owner

- **The Explorer's M03 mock server answers a synthetic key of the other environment with `401
  environment_mismatch`.** The published contract says a key that fails verification is `401 unauthorized` and
  `403 environment_mismatch` is for a valid key on the other environment's path. The runner follows the contract
  and reports the mock's combination as FAIL (`unexpected-response`). The accepted M03 mock and its tests are
  unchanged; the M03 acceptance checklist text now states the documented behaviour. If the live DEMO server
  answers `401 environment_mismatch`, the authentication test will fail and the discrepancy belongs to API-01.
- A run against a DEMO key with few scopes shows many SKIPPED smoke tests (`missing-permission`); that is expected
  and is never a failure.

### Limitations

- Read-only suites: no request-body negative validation. Business workflows: see the extension below.
- Business-data isolation between environments is reported `SKIPPED` (needs a second connection).
- Smoke tests read the first page of a list and only existing resources; documents (PDF, UBL) are not downloaded.
- Test results are kept in memory for the Explorer session only (by design); JSON only, no JUnit XML.
- The Explorer page polls the local server (no push channel); fine for sequential runs of tens of tests.

### Live DEMO acceptance

Steps: [packages/test-runner/README.md](../packages/test-runner/README.md#live-demo-acceptance).

## Extension: document workflow acceptance suite (2026-12-17)

**Owner instruction (2026-12-17):** the backend's document workflows (issue, reversals, payments, operations,
DEMO simulation) are implemented and reviewed; contract **candidate r10** (revision `2026-12-17`), ready for deployment and
production DEMO verification. Continue the Test Runner with an automated acceptance suite for them; mutation tests
on DEMO only; no DEMO reset; unique references for repeated runs; the configured connection and key from the
existing credential storage; no credentials in the repository, reports or logs; expected and actual responses,
results, created resources and failed business assertions in the report; **r10 is not marked accepted** until the
backend's production verification and the owner's acceptance.

### What was built

- **Ten business workflow suites** (`packages/test-runner/src/suites/business/`, 80 tests): `master-data`,
  `issuing` (drafts, validate, If-Match, issue, create-and-issue, PDF, UBL, delete), `idempotency`,
  `external-refs`, `payments` (partial, full, repeat by reference, list, correction), `reversals` (storno, full and
  partial credit notes, apply-credit, over-credit, CN row protection, debit notes), `simulation` (fiscalization
  success / failure / timeout / unknown, eRačun accepted / rejected / timeout, fiscal and eRačun records, invalid
  value), `operations` (get, list, unknown id, polling of both simulated timeouts, unknown stays unknown, attention
  list), `permissions` (missing write scope, missing include scope; need a restricted key), `write-isolation`
  (PROD path refused locally, other-environment and missing key create nothing, simulated markers, DEMO path only).
  Details: [packages/test-runner/README.md](../packages/test-runner/README.md#business-workflow-suites).
- **Safety (P22):** never in the default selection; explicit selection plus `--allow-demo-writes` / the Explorer's
  DEMO write opt-in; refused on PROD at five layers; no reset, no clean-up, no automatic repeat of a write.
- **Repeatable data (P23):** a per-run tag in every reference, SKU, name and idempotency key; synthetic data only;
  the report's `created` lists every resource made (ids, numbers, own references).
- **Candidate contract (P24):** `--candidate-spec <file>` (CLI) and `npm start -- --candidate-spec <file>`
  (Explorer, *Candidate* in the Test Runner's contract list); reported as `contract.source: "candidate"`; the r10
  file is used at run time only and is **not committed** (it contains internal backend text). The published
  `openapi/` is unchanged; no export was run.
- **Saved connection (P25):** `npm run api:test -- --connection "<name>"` uses the Explorer's saved connection and
  remembered key (OS credential store) through the Explorer's own session.
- **Report:** `run.tag`, `target.allowDemoWrites`, `contract.source`, `created`; the new failure category
  `business-assertion` names the broken rule with expected and actual.
- **Smoke suite:** prefers issued resources for sub-resource reads, takes `operation_id` from a list item's `id`,
  and reports a draft's documented `409 conflict` (`draft`, `not_issued`) as a missing prerequisite instead of a
  failure.
- **Explorer:** suite groups (*Read-only* default, *Business*), the DEMO write opt-in, business suites disabled on
  PROD, *Created on DEMO* with the run tag, write requests reopen in the Request Builder with body and headers (not
  for candidate runs).

### Tests

| File | Tests | Covers |
| --- | --- | --- |
| `packages/test-runner/test/business.test.ts` | 11 | full business run against a stateful mock (78 PASS, the 2 permission tests correctly SKIPPED with a full-scope key), simulated timeouts polled, created resources tagged; a second run on the same data (new tag, no reused reference); no key, contact data or document body in the report; no opt-in → no write; PROD → no write, `prod-restricted`; never in `all`; write isolation; injected defects (no replay header, a second issue accepted, wrong totals) are FAILs and dependants are SKIPPED; a company without fiscal obligation or FINA route → `not-configured`, not PASS; a restricted key verifies permission enforcement; smoke with the document operations (issued record PASS, draft-only SKIPPED) |
| `packages/test-runner/test/cli.test.ts` | +4 (15) | write suites marked in the list; no opt-in, PROD and opt-in-on-PROD refused with exit 2 and nothing sent; a candidate file run (reported as candidate, created list, no local path or key in the report; `--spec` conflict, missing file); `--connection` with an injected source (no saved key, conflicting options, no source) |
| `packages/explorer/test/test-runs.test.ts` | +2 (9) | suites with `writes`; DEMO write opt-in and PROD refusals (400, nothing sent); a candidate-spec Explorer run of the business suites (revision only in the page state, no builder links, created resources, report source candidate) |
| `packages/explorer/test/api-test.test.ts` | 2 | `--connection` with a remembered key through the Explorer's session and the mock credential store; no key or unknown name refused |
| `packages/explorer/test/e2e/runner.e2e.ts` | 7 (changed) | *Read-only* never selects a business suite; *Business* requires the DEMO write opt-in before Run is enabled |

The test fixture is the **published preview** specification with the twelve document operations (planned there)
marked available, plus two additions built from its own definitions (`include` on the by-reference lookup, `200`
for a repeated payment): no candidate text. Locally (not committed), the business suites were also run against the
mock with the **r10 candidate** loaded: every request the suites send validates against r10's request schemas
(80 tests, 78 PASS, 2 SKIPPED for the full-scope key), and the smoke suite with r10 reads the fiscal and eRačun
records of an issued document.

Results on 2026-12-17: `npm run check` passed (300 tests; content scan 213 files; link and reference checks).
`npm run test:e2e` passed (30 browser tests). One targeted screenshot of the new Test Runner configuration and of a
finished business run (scratch, not kept) led to two fixes: the page subtitle still said "nothing is written",
and the selection buttons wrapped the heading.

### Not verified yet

- **No request was sent to a real EasyInvoice server.** The backend is not deployed yet; every result above comes
  from loopback mocks. The live DEMO run (README steps 9–12) is the actual acceptance and needs the deployed
  backend, the candidate file of the deployed revision and a DEMO key saved in the Explorer.
- Permission enforcement needs a restricted DEMO key (created by the owner; this project creates no credentials).
- Whether the DEMO company requires fiscalization of consumer invoices and has a FINA route for business invoices
  decides which simulation scenarios run; the others are SKIPPED `not-configured` with the server's reason.

### Follow-up: kept in step with the API (2026-12-17)

**Owner instruction (2026-12-17):** talk with the API session and update the tool and its documentation when the
API changes. The backend session reported two further candidate revisions (both IMPLEMENTED / REVIEW, not
accepted, not deployed as far as it knows):

- **r11** (`2026-12-17.r11`): advance invoices and their settlement. New suite **`advances`** (17 tests): an
  advance (386) issued and paid; a final draft with `settle_advances[]`; the plan (`planned`, `room`); candidates;
  plan, change, remove; more than the advance holds refused; issuing the final (settlement storno 381 in
  `settlement_stornos[]`, the settlement `settled`, room null, the final paid by the settled amount); create-and-issue
  with settlement; a fully settled and a stornoed advance hold nothing (409 `advance_exhausted`); a debit note on an
  advance (422 `unsupported_kind`, details `not_debitable`) and the plan of a non-final refused. The permissions
  suite also tries `advances.create`. The shared helpers learned `kind: advance` and `settle_advances[]`.
- **r12** (`2026-12-17.r12`): `paid_status: reversed` for a fully stornoed original and its storno, and `credit` for
  a credit note's own rollup. Two new `reversals` tests (`storno-reversed`, `credit-note-status`), run only where
  the loaded contract has `reversed`, otherwise SKIPPED `not-available` (decision P26).
- Behaviour notes from the backend that need no change here: a racing second issue is `409 already_issued`
  (the suite already expects it); the advance's own rollup stays `paid` after settlement (the backend's reading of
  its code, not one of its tests; `advances.advance-paid` checks it right after issue).

Tests: `business.test.ts` now has 16 tests (+5: the full advance flow, no advance scopes → SKIPPED and nothing
written, no KPD code → SKIPPED, the `reversed` rule passing on a contract that has it, and failing on a server
that still says unpaid). Locally (not committed), every business suite run against the mock with the **r12
candidate** loaded: 99 tests, 97 PASS, 0 FAIL, the 2 permission tests SKIPPED for the full-scope key.
`npm run check` passed (305 tests).

The live DEMO run must use the candidate file of the revision the server reports in `GET /capabilities`
`api.contract`.

Later the same day the backend reported two more candidate revisions (IMPLEMENTED / REVIEW, not accepted, not
uploaded):

- **r13** (`2026-12-17.r13`, from the hotel integration work): the document note is stored and returned
  (`Invoice.note`, CRLF stored as LF, trimmed, at most 2000 characters); a Night unit; pass-through lines
  (`vat_category: N`). New test **`issuing.note`** (run only where the contract returns `Invoice.note`). The unit and
  the pass-through lines are not tested yet.
- **r14** (`2026-12-17.r14`): retry and send of the external steps, and informational reports. New suite
  **`recovery`** (17 tests, DEMO writes): fiscalization retry of a simulated failure and of an unknown outcome
  (`attempt.outcome` `attempted`, a new one-step `fiscalization.retry` operation), the idempotent replay of a
  retry, a second retry that sends nothing (`already_confirmed`), the refusals without a key (400) and where
  fiscalization is not required (409 `not_required`); eRačun send once a delivery exists (409 `already_submitted`),
  the retry of a simulated rejection and of an accepted delivery (`already_delivered`); `POST /operations/{id}/retry`
  without and with `step` (the original operation then reads the step as completed) and the issue step (409
  `issue_not_retryable`). A 409 whose detail names the company's set-up or the document's route
  (`fiscal_not_configured`, `route_…`, `not_sendable`, …) is SKIPPED `not-configured`. New read-only suite
  **`reports`** (8 tests): sales (default; over all years: period null), VAT (a month; no period = the previous
  month; a quarter; two periods and more than 366 days refused with 400), receivables at a date; the envelope
  (`informational: true`, `notice`, decimals as strings). Company-model keys only: the smoke suite now skips an
  operation whose `x-access-models` exclude the key's model, instead of failing on the 403.

Tests: `business.test.ts` 21 tests (+5: the r14 flow passing, every r14 test SKIPPED `not-available` against the
preview with nothing written, a server that resends a confirmed fiscalization failing, a company without eRačun
skipping the eRačun recoveries, an integration-model key skipping the reports). Locally (not committed), the
business suites plus smoke and reports against the mock with the **r14 candidate** loaded: 146 tests, 126 PASS,
0 FAIL, 20 SKIPPED (smoke before any data exists, the 2 permission tests), no request invalid against the contract.
`npm run check` passed.

Answers of the backend (2026-12-17), folded in (+5 tests): an eRačun send of an accepted delivery is `202
already_delivered`, never 409 (`already_submitted` only when a delivery exists that is not accepted) →
`eracun-send-delivered`; a first send is not reachable on DEMO (every DEMO issue on a FINA route records its
delivery) → `eracun-first-send`, always SKIPPED `not-verifiable`; a retry whose simulated outcome fails again is
`attempted` with `attempt.code` `simulated:failure` / `simulated:rejected`, step and operation `failed`, still
retryable → `fiscal-fails-again`, `eracun-rejected-again`; the same key with another simulation header is `409
idempotency_conflict` (the header is part of the fingerprint) → `fiscal-replay-other-simulation`. Against the
current r14 file: 151 tests, 130 PASS, 0 FAIL, 21 SKIPPED.

Status update from the backend (2026-12-17): the owner **accepted r14 for development** (its contract text did not
change). Production acceptance is pending: "accepted for development" is not "available in production", which is
not verified, and nothing of r14 is exported or published here. A new candidate **r15** (`2026-12-17.r15`,
margin-scheme reads: the margin-scheme record of a document and a margin-scheme report, scope `margin_scheme.read`,
feature `margin_scheme`) followed; the owner **accepted r15 for development** the same day (production acceptance
separate). New tests: `issuing.margin-scheme-none` (an ordinary invoice: `applies: false` and nothing else; a
margin-scheme document cannot be created yet, its lines are still refused) and `reports.margin-scheme` (the previous
month: envelope and period). A company without the feature: both SKIPPED `not-configured`. `business.test.ts` 22
tests. Against the r15 file: 155 tests, 133 PASS, 0 FAIL, 22 SKIPPED. The margin-scheme writes came as the next
revision.

- **r16** (`2026-12-17.r16`, CANDIDATE, not accepted, not uploaded; the backend asked for tests to be prepared):
  margin-scheme writes. New suite **`margin`** (13 tests, DEMO writes, after `advances`): item `vat_default: TM`;
  validate (no refusal, check `margin_scheme` passed, preview sale 1000.00 / cost 820.00 / margin 180.00 / VAT
  36.00 / base 144.00); a margin draft and its record (`preview`, `issue_check` without refusals, `would_issue`
  null); a draft without a cost (`preview.problem` `margin_cost_missing`; issue refused 422 `margin_scheme_refused`,
  `margin_cost_missing`); the issue to a foreign (German, synthetic VAT number) business buyer, which is the only
  DEMO case that issues; the issued record (root, estimated, one ledger row of margin 180.00 / VAT 36.00); the cost
  correction to 860.00 actual (`vat_delta` −8.00, the ledger advances), the same costs again (`changed: false`),
  a stale base (409 `margin_stale`), a draft (409 `margin_not_a_unit`); a domestic business margin invoice refused
  (422, `margin_eracun_*`; SKIPPED `not-configured` if the DEMO company's FINA pipeline accepts it). Supplier
  allocations (`source` and the like) are refused by the Core's request validation before sending, so their 400
  `not_available` is not observable here. `business.test.ts` 26 tests. Against the r16 file: 168 tests, 146 PASS,
  0 FAIL, 22 SKIPPED, no request invalid against the contract. The backend confirmed the suite's assumptions against its code: `vat_delta`
  "0.00" with `changed: false`; exactly one ledger row (`issue`) after a cost-mode issue; `cost_status` actual
  once every cost row is actual; the validate check `margin_scheme` (present only with a margin line). The same
  costs from an old base are a no-op, checked before the base, so the stale test sends different costs.
- **r17** (`2026-12-17.r17`): the owner accepted r16 in principle; r17 aligns it and is technically accepted,
  production verification pending, not for publication. One observable change: when a draft request names no
  `margin_costs`, a margin line made from an item with `vat_default: TM` and a catalogue `cost` gets one cost row
  (unit cost × quantity rounded to the cent, `estimated`, `source: catalog`); named costs (a list, `[]`, `null`,
  0.00) always win. Two new tests, gated on the contract revision because no schema marks the rule:
  `margin.catalog-cost` (33.3333 × 3 = 100.00) and `margin.catalog-cost-named` (`[]` → no cost,
  `margin_cost_missing`). `business.test.ts` 28 tests. Against the r17 file: 170 tests, 148 PASS, 0 FAIL, 22
  SKIPPED, no request invalid.
- **r18** (`2026-12-17.r18`): the owner's final acceptance of the backend's M06 with the margin scheme (r14 to r18
  accepted for development 2026-12-17; production verification pending, not for publication). One observable
  change: the margin-scheme report no longer needs the `margin_scheme` feature (`x-feature: public_api`); it reads
  existing history while the feature is off, as the web report does. New margin lines, items and documents are still
  refused. `reports.margin-scheme` is gated on the revision: from r18 a 403 `feature_disabled` naming
  `margin_scheme` FAILS (business assertion) instead of being SKIPPED `not-configured`. The mock gains the r18
  registry option and `marginReportWhileOff`; `business.test.ts` 29 tests (the new one proves both outcomes). Against
  the r18 file: 170 tests, 148 PASS, 0 FAIL, 22 SKIPPED with the feature on; 132 PASS, 0 FAIL, 38 SKIPPED with it
  off (the margin writes `not-configured`, the report PASS); no request invalid.
- **After r18 (backend answer, 2026-12-17):** r18 is still the current revision. The backend's later work (a request
  log and a list of operations needing attention on its Settings page) adds web commands only, no public API
  operation, so the Test Runner and the Explorer have nothing to add. A webhook event for operation state changes is
  specified by the backend as **planned only**: not available and not in the contract; if documented here, it must
  be marked planned. The backend's Settings page links to this repository's `docs/` folder and
  `openapi/openapi.yaml`: keep those paths stable, or tell API-01 before moving them.
- **Webhook note (agreed with API-01):** `docs/operations.md` and `docs/api-status.md` now say, in our own words and
  without the event payload, that `operation.state_changed` webhooks are planned and not available; clients poll.
- **r19** (`2026-12-17.r19`, candidate, implemented / in review, not accepted, not for publication): the bank ledger
  (accounts, transactions, one transaction with match candidates), the reconciliation of bank credits with outgoing
  invoices (preview with a token; apply with token and `Idempotency-Key`; reverse an allocation; 422
  `reconciliation_refused`) and the attendance reads; company-model keys; features `bank` and `attendance`. The
  backend answered the test questions: an empty DEMO ledger and no attendance data (200, empty lists); an unknown
  transaction or allocation is 404; a token is bound to the state (no expiry), a different one is 409 `conflict`
  `stale` with the fresh `preview`; the matching token on a preview that does not hold is 422
  `reconciliation_refused`; no key is 400 `idempotency_key_required`; preview, apply and reverse need
  `bank.reconcile`; feature off 403 `feature_disabled` naming the feature; another key model 403 `forbidden`
  `access_model`; sheets default to the current year, optional month, no paging. New suites: `bank` (5) and
  `attendance` (6), read-only; `bank-reconcile` (5), DEMO writes that write nothing. No load test in the Test
  Runner (agreed). The mock gains the r19 operations (a minimal synthetic description) with an empty ledger by
  default and three defect switches; `business.test.ts` 35 tests. The backend confirmed the order of the apply
  checks (the token first: 409 `stale`; a matching token that does not hold: 422) and that the legal gate applies
  to these POSTs (403 `legal_pending`, even for the preview): every `bank-reconcile` test is then SKIPPED
  `not-configured`. Against the r19 file: 193 tests, 167 PASS,
  0 FAIL, 26 SKIPPED, no request invalid. The backend also neutralised, in r19, the five texts with internal content
  that our export flagged.
- **Webhook tester (2026-12-18, owner instruction: "into the test tool add webhook test option too").** Explorer page
  *Webhooks* and `npm run webhook:test`; see the Test Runner README. Built from the backend's development state and
  its answers: signature, headers, clock window and retry classes confirmed, and a signature vector computed by the
  server's code is a test. The acknowledgement codes follow the backend's implementation (in review, not accepted),
  with a second vector for the complete request. The local receiver can answer wrongly on purpose (missing or wrong
  acknowledgement, wrong event id, `503`, timeout). The samples, the vectors and the result codes
  follow the webhook contract 2026-12-18.r21 (accepted by the owner; confirmed here on 2026-12-19; not published). Open: a live delivery needs the server's
  own test event and a public https receiver. The public documentation keeps webhooks as planned.
- **Webhook guide and receivers (2026-12-19, owner instruction).** `docs/webhooks.md`, `docs/webhook-events.md` and
  `examples/webhooks/` (PHP and Node.js, minimal and production), all marked planned. `tests/examples/webhooks.test.ts`
  runs every receiver against the webhook tester and checks the guide's signature example. External references are
  never in an event. The r21 export changes only the version in the release specification
  and adds the planned webhooks to the preview. r21 was published on `main` the same day. Open: a live delivery.
- **r19 accepted and published (2026-12-17).** API-01 reported the owner's acceptance of r19 (the backend's API
  milestones technically complete); the owner instructed the publication here. The export reviewed 23 items: 17
  changed texts got new public rewrites, 6 texts naming a backend sub-project got rewrites (the scan now catches a
  project identifier with a suffix letter), and two texts with an owner date or an internal test proof were
  rewritten; `x-web-rule`, `x-recovery` and `x-automated` are removed. `openapi/` is revision 2026-12-17.r19 (67
  operations, all implemented). Production status as stated publicly: accepted for development, production
  verification pending, the bank and attendance operations not yet deployed to production, the API not commercially
  activated. The tests now start from the published contract. Live DEMO run: after the owner confirms the
  deployment (`GET /capabilities` → `api.contract` `2026-12-17.r19`).
- **r20 accepted and published (2026-12-19).** The backend reported the owner's acceptance of r20 (2026-12-18); the
  owner instructed the publication here. One source text changed (the internal summary, removed on export); the new
  texts needed no rewrite. New test `issuing.price-basis`. The refusal `price_basis_unsupported` has no live test: the
  API cannot make a document with prices including VAT. The live DEMO run now needs `api.contract` `2026-12-18.r20`.
- **Publication readiness of r18 (dry run, nothing written):** the export's in-memory run against the r18 source
  refuses it with 28 problems: 17 texts whose public rewrite must be reviewed again (the source changed), 5 texts
  with unclassified internal content (milestone IDs, an internal document path, a section sign), and 3 vendor
  extensions to classify as public or removed (`x-web-rule`, `x-recovery`, `x-automated`). The internal class names
  that older texts carry are already covered by reviewed public rewrites. This is the review work for the day the
  owner instructs publication; `openapi/` stays at `2026-12-16` until then.

### Functional audit (2026-12-19)

Focused audit on the owner's instruction; accepted by the owner the same day. The published contract equals the backend's committed contract (r21); a newer
candidate exists but is not accepted, so it is not published.

- **Documentation status:** the roadmap, this record, M06, the README and the live acceptance steps state the current state.
- **Smoke resource ids:** the list operation is now the nearest documented list above the id
  (`/bank/transactions/{id}` → `/bank/transactions`). Before, the nested bank and attendance reads were always SKIPPED.
- **Report privacy:** the exported report no longer contains text written by the server (error messages, quoted
  values, unexpected property names); the local results keep it. `reportSchemaVersion` is 2. Key-shaped text is now also
  redacted in the local reasons and checks.
- **Reports rate class:** `smoke` and `reports` in one run sent up to 13 report requests, the server allows 10 per
  minute; after a `429` with a long wait the rest of the run was SKIPPED. Report requests are now paced.
- **Passes without proof:** `bank.transactions-filtered` and `attendance.sheets-month` passed on an empty company
  although nothing could be checked; they are now SKIPPED there.
- **DEMO data:** the page and the CLI already say that business tests create data that is not deleted; the page also says
  that it stays on DEMO. New button *All*: every read-only and business suite.
- **Browser tests:** `npm run test:e2e` fails when no browser is found or no test was executed; before, it ended with
  success and 0 tests.
- **Explorer mock API:** it answered a key of the other environment with `401 environment_mismatch` (the finding of
  2026-12-16 above). It now follows the contract: an unknown key is `401 unauthorized`, a valid key on the other
  environment's path `403 environment_mismatch`.
- **r22 to r27 (2026-12-19 and 2026-12-20):** the owner accepted the newer revisions, and the reviewed export brought
  `openapi/` to 2026-12-20.r27: three item fields (r22), the documented `null` values (r23), exchange rates (r24), the comparison
  of repeated corrections (r25) and the strict VAT category (r27); no new operation.
- **r28 to r39 (2026-12-21 and 2026-12-22):** on the owner's instruction to publish r38 and then r39, the revision of the production release of 2026-12-21 (accepted by
  the owner on the deployment check of that release; no reply of a server was read), the reviewed export
  brought `openapi/` to 2026-12-21.r39 (72 operations): exports (r39: CSV and XLSX of the lists and reports), the place of issue, prices including VAT on API
  documents, printable text, the 0 % category rule, `advance_unpaid`, margin and pass-through changes in DEMO. The
  suites needed no change of assertions; the domestic margin refusal's SKIP reason names the DEMO behaviour of r29.
- **r40 and r41 (2026-12-22):** on the owner's instruction after the production deployment of 2026-12-22 and its check,
  the reviewed export brought `openapi/` to 2026-12-22.r41 (73 operations): the document lifecycle and PDF exports.
- **r42 (2026-12-26):** on the owner's instruction, after the production deployment of 2026-12-25 and its check, the
  reviewed export brought `openapi/` to 2026-12-25.r42 (73 operations): `reference.issue_cases`, the refusal
  `fiscal_execution_not_set`, prices including VAT and consumer margin documents in PROD. The suites needed no change.
- **Coverage gaps** are recorded in [M06](API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19).

### Findings for the owner (for API-01)

- **Contract mismatch in r21 and r22: resolved by r23.** `obligations` of a payment result and `advances` of an invoice
  can be `null`, the schemas said object. r23 corrects the schemas; the replies and the strict client-side validation are
  unchanged.

- **r14 operation texts name internal implementation details (for publication).** The summaries or descriptions
  of the three report operations, the `Report` schema and the eRačun send operation named internal functions of
  the backend. Reported to API-01, which reworded them at the source (still r14). Older texts that name internals
  are already replaced by the export's public-text entries (the published contract contains none of them).

- **Simulated fiscalization `failure`: two documented outcomes (clarified 2026-12-17).** The DEMO simulation
  table says the fiscalization step becomes `failed`; the step mapping table maps a fiscal record's
  `action_required` to `attention_required`. API-01 confirmed that the server answers step `failed` and operation
  `failed` for the simulated failure (the mapping row describes the real fiscal record), as the suite expects, and
  will add a clarifying line to its operations documentation. No change here.
- **Simulated `unknown`:** API-01 confirmed that the operation is `external_unknown` from the issue on and stays
  there (only a later retry operation would move it). The suite accepts that: at issue it allows a pending or
  unknown state, and afterwards it requires `external_unknown` on two reads (without waiting when it is already
  unknown).
- The published preview (r8) lacks `include` on `GET /invoices/by-ref/{external_ref}` and the `200` reply of
  `POST /invoices/{id}/payments`; r10 has both. No action: they arrive with the next export.
- Contract r10 is **not** marked accepted or published anywhere in this repository.

