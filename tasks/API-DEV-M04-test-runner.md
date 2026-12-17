# API-DEV-M04: Test Runner V1

Status: **REVIEW** (implemented 2026-12-16; extended 2026-12-17 with the acceptance suite for the backend's document workflows, see
[Extension](#extension-document-workflow-acceptance-suite-2026-12-17); awaiting the owner's inspection of the graphical Test
Runner and the live DEMO run after the backend deployment)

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

### Findings for the owner (for API-01)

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

