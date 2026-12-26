# Changelog

All notable changes to the EasyInvoice Developer Tools are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).

Changes of the EasyInvoice API itself are recorded in the [API changelog](docs/api-changelog.md).

## [Unreleased]

### Fixed (API-DEV-M04, in review)

- **Test report safe to share:** the exported JSON report no longer contains text written by the server (error messages,
  quoted values, unexpected property names); it shows `[server text]`. The Explorer page and the console keep the full
  text. `reportSchemaVersion` is now 2 (`response.errorMessage` removed).
- **Smoke tests of nested resources:** `GET /bank/transactions/{id}` and `GET /attendance/sheets/{id}` take their id from
  their own list; they were always SKIPPED before.
- **Reports rate class:** the runner paces the report requests within the server's limit (10 per minute). A run of all
  suites sent up to 13 at once; the resulting `429` could stop the rest of the run.
- **No pass without proof:** the bank filter test and the attendance month test are SKIPPED when there is no data to check.
- **Test Runner page:** button *All* selects every read-only and business suite (DEMO only, with the write opt-in).
- **Browser tests:** `npm run test:e2e` fails when no browser is found or no test was executed, and says how to set
  `EXPLORER_E2E_BROWSER`.
- **Explorer mock API:** rejects keys of the other environment as the contract documents.
- **Authentication page:** the check order states when `503 maintenance` comes before the key check and when after it.
- Status statements in the README, the roadmap and the milestone records brought up to date; a shorter live DEMO
  acceptance procedure.

### Added (API-DEV-M04, in review)

- **Published contract revision 2026-12-25.r42**, the revision of the production release of 2026-12-25 (by its deployment
  check, not by a reply of the server), on the owner's instruction. 73 operations as before: `GET /capabilities` states what
  issuing accepts (`reference.issue_cases`), issuing refuses `fiscal_execution_not_set`, and PROD issues documents with prices
  including VAT and margin-scheme documents to consumers.

- **Published contract revision 2026-12-22.r41**, the revision of the production release of 2026-12-22 (by its deployment
  check, not by a reply of the server), on the owner's instruction; it includes r40. 73 operations: the new
  `GET /invoices/{id}/lifecycle` (r41), and PDFs of issued documents and PDF reports through the export operations (r40).

- **Published contract revision 2026-12-21.r39**, the revision of the production release of 2026-12-21 (by its deployment check,
  not by a reply of the server), on the owner's instruction; it includes r38 and r28 to r37 (r34 was never released).
  r39 adds CSV and XLSX of the lists and reports to the export operations; r38 and r28 to r37: 72 operations (five new): exports for other programs
  (`exports.run`) and the places of issue (`GET /numbering/places`, `issuing_device`); prices including VAT on API
  documents (PROD does not issue them yet); text the PDF cannot print is refused at issue; a line at 0 % needs its
  category; `409 advance_unpaid`; margin-scheme and pass-through changes in DEMO. Documentation: the API changelog,
  errors (exports, place of issue, new advance codes, the 0 % rule), the price basis guide, permissions, API status. The
  Test Runner explains why the domestic margin refusal is SKIPPED on DEMO.

- **Published contract revision 2026-12-20.r27** (accepted by the owner; not commercially activated; includes r22 to r25):
  a VAT category that contradicts the rate is refused, and a refused final invoice issues nothing; 67 operations as before.

- **Contract revision 2026-12-19.r25** (accepted by the owner on 2026-12-19, published together with r27; includes r24): repeated credit and debit notes are compared with the first one, and documents in other currencies state
  their exchange rate and EUR amounts; 67 operations as before. New documentation: other currencies, exchange rate
  refusals, repeating a correction.

- **Contract revision 2026-12-19.r23** (accepted by the owner on 2026-12-19, published together with r27): the
  schemas document where a reply contains `null` (`obligations`, `advances` and others); no reply changed, 67 operations
  as before. The Test Runner's mock server answers payments as a DEMO server does (`obligations: null`).

- **Contract revision 2026-12-18.r22** (accepted by the owner on 2026-12-19, published together with r27): an
  item's own VAT rate and price basis (`vat_rate`, `price_basis`, `unit_price_gross`); 67 operations as before.

- **Published contract revision 2026-12-18.r21** (accepted by the owner on 2026-12-19; production verification pending,
  not commercially activated): the planned webhooks, in the preview specification only; 67 operations as before.

- **Published contract revision 2026-12-18.r20** (accepted by the owner on 2026-12-18; production verification pending,
  not commercially activated): the price basis of a document (`price_basis`, `unit_price_gross`) and the error
  `price_basis_unsupported`; 67 operations as before. Docs updated: API status, API changelog, invoice workflows,
  errors, the endpoint reference. New Test Runner test `issuing.price-basis`.

- **Webhook tester** (a planned API feature; not part of the published contract): the Explorer's *Webhooks* page and
  `npm run webhook:test`. It sends signed sample events, with every value open to change, to the developer's receiver;
  checks that the receiver accepts correct events and refuses forged, changed and replayed ones; verifies a received
  delivery; and runs a local test receiver, which can also answer wrongly on purpose (missing or wrong
  acknowledgement, `503`, timeout). A failed delivery shows EasyInvoice's result code. Webhook secrets are redacted, and the public content scan finds them.

- **Webhook guide and example receivers** (a planned API feature): [Webhooks](docs/webhooks.md),
  [Webhook events](docs/webhook-events.md), and receivers in PHP and Node.js, each minimal and recommended for
  production ([examples/webhooks](examples/webhooks/README.md)), tested with the webhook tester.

- **Link check:** an underscore inside a heading word stays in its anchor, as on GitHub.

- **Contract export:** planned webhooks (the OpenAPI `webhooks` section) stay out of the release specification; the
  preview specification keeps them.

- **Published contract revision 2026-12-17.r19** (accepted by the owner for development on 2026-12-17; production
  verification pending, not commercially activated): `openapi/` exported from the accepted source; 67 operations,
  all implemented. New public text rewrites for the changed and new descriptions; the backend-internal extensions
  `x-web-rule`, `x-recovery` and `x-automated` are removed on export. The export's internal-content scan now also
  catches a project identifier with a suffix letter. Docs updated: API status, API changelog, the status of every
  concept and workflow page, permissions (margin-scheme, bank and attendance scopes), errors (margin-scheme and
  bank codes), the endpoint reference.

- **API Test Runner** (`packages/test-runner`): one engine for the CLI and the Explorer, built on the Shared API
  Core. Six read-only suites: connection and identity, authentication (valid, missing, invalid, other-environment
  key; DEMO only), capabilities and permissions, environment isolation (local and remote checks marked), endpoint
  smoke tests (documented `GET` operations of the published contract, scope- and capability-aware, existing data
  only, no document downloads), contract validation. PASS/FAIL/SKIPPED with category, reason, expected and actual,
  request id and validation findings; a run without any PASS is *not verified*. Sequential execution, shared
  prerequisites (each request sent once per run), pacing below the key's rate limit, no retry, cancellation.
- CLI `npm run api:test` (`--help`, `--list-suites`, `--suite`, `--env`, `--allow-prod-reads`, `--report`,
  `--strict`): key from `EASYINVOICE_API_KEY` or a hidden prompt, a key-shaped argument refused; exit codes 0, 1,
  2, 130 (cancelled, partial report written).
- JSON report `easyinvoice-api-test-report` (schema version 1): metadata only, no keys, `Authorization` headers,
  response bodies or values of existing resources. CLI and Explorer produce the same report.
- Explorer **Test Runner** page (replaces the placeholder): suite selection, PROD read opt-in, live progress and
  counts, Cancel, results by suite with failures first, filters, details, open a request in the Request Builder
  without sending it, JSON export, recent runs of the session.

- **Acceptance suite for the document workflows** (owner instruction 2026-12-17): ten business workflow suites (eleven with `advances`, below) in the Test Runner
  (`master-data`, `issuing`, `idempotency`, `external-refs`, `payments`, `reversals`, `simulation`, `operations`,
  `permissions`, `write-isolation`; 80 tests) covering contacts and items, drafts and issuing, create-and-issue,
  PDF and UBL downloads, idempotent replay, external references, partial and full payments and their correction,
  storno, full and partial credit notes, debit notes, fiscalization and eRačun simulation, operation status and
  polling, permission enforcement and environment isolation. **DEMO only**: never in the default selection; needs
  `--suite business` (or single suites) and `--allow-demo-writes` (Explorer: the DEMO write opt-in); refused on
  PROD by the CLI, the Explorer, the engine, the run context and the Core. No DEMO reset, no clean-up, no
  automatic repeat of a write. Run-tagged synthetic data for repeated runs; business assertions with expected and
  actual (`business-assertion`); created resources in the report (`created`) and the Explorer.
- `--candidate-spec <file>` (CLI and Explorer start option): test against a local, unpublished candidate
  specification, reported as `contract.source: "candidate"`. The backend's candidates (r10 to r14) are used this way
  and are **not** committed, published or marked accepted.
- **Advances and settlement** (`advances` suite, 17 tests; backend candidate r11): an advance invoice (386) and
  its payment; a final invoice with `settle_advances[]`; the advance candidates; plan, change and remove a
  settlement; issuing the final (settlement storno 381 in `settlement_stornos[]`, the settlement `settled`, the
  final paid by the settled amount); create-and-issue with settlement; exhausted and stornoed advances refused
  (409 `advance_exhausted`); a debit note on an advance (422 `unsupported_kind`, `not_debitable`) and the plan of a
  non-final refused. `permissions` also checks `advances.create`.
- `reversals` (backend candidate r12): a fully stornoed original and its storno are `reversed` with nothing
  outstanding, and a credit note's rollup is `credit`. Checked only where the loaded contract has
  `paid_status: reversed`; otherwise SKIPPED `not-available`.
- **Retry and send of the external steps** (`recovery` suite, 17 tests, DEMO writes; backend revision r14, accepted for
  development 2026-12-17, production availability not verified):
  fiscalization retry of a simulated failure and unknown outcome and one that fails again, its idempotent replay
  (and the same key with another simulation header refused), a retry that sends nothing (`already_confirmed`), the
  refusals without a key and where fiscalization is not required; eRačun send refused once a rejected delivery
  exists (`already_submitted`) and answered `already_delivered` for an accepted one, retry of a simulated rejection,
  one rejected again and of an accepted delivery (`already_delivered`); a first send is not reachable on DEMO
  (SKIPPED); `POST /operations/{id}/retry` with and without `step`, and the issue step refused. Each
  test checks the new one-step operation and `attempt.outcome`.
- **Informational reports** (`reports` suite, 8 tests, read-only; backend revision r14): sales, VAT and
  receivables with documented parameters; the report envelope (`informational`, `notice`, decimals as strings) and
  the VAT period rules. Company-model keys only; the smoke suite now skips an operation whose `x-access-models`
  exclude the key's access model.
- Margin-scheme reads (backend revision r15, accepted for development 2026-12-17, production availability not
  verified): `issuing.margin-scheme-none` (an ordinary invoice's margin-scheme record is `applies: false` and
  nothing else) and `reports.margin-scheme` (the report of the previous month, envelope and period). A company
  without the margin scheme: SKIPPED `not-configured`.
- **Margin-scheme documents** (`margin` suite, 15 tests, DEMO writes; backend revisions r16 and r17, accepted
  for development 2026-12-17, production verification pending, not published):
  an item with the margin treatment; a margin line with its purchase cost validated, drafted and previewed; a
  draft without a cost refused at issue (`margin_cost_missing`); the margin invoice issued to a foreign business
  buyer and its record and ledger; a cost correction with its VAT effect, the same costs again, a stale base and a
  draft refused; a domestic business margin invoice refused by design; from r17, the catalogue cost row of a margin
  line made from a costed item, and named costs winning over it.
- **Bank and attendance** (backend candidate revision r19, implemented and in review, not accepted, not
  published): read suites `bank` (accounts; a page of transactions with consistent paging; credits oldest first; one
  transaction with its match candidates; an unknown transaction) and `attendance` (employees, projects, the sheets of
  the current year and of January, one sheet, an unknown sheet); DEMO write suite `bank-reconcile` (the preview of an
  allocation to a transaction that does not exist, and the refusals of an apply: the preview not holding, a stale
  token with the fresh preview, no `Idempotency-Key`; the reversal of an unknown allocation). Nothing is written. A
  company without the feature or with legal documents pending: SKIPPED `not-configured`; another key model: SKIPPED `missing-permission`.
- `reports.margin-scheme` (backend revision r18, accepted for development, production verification pending, not
  published): from r18 the margin-scheme report is readable while the `margin_scheme` feature is off; a 403
  `feature_disabled` naming that feature now FAILS instead of being SKIPPED `not-configured`.
- `issuing.note` (backend candidate r13): a draft's document note is stored with LF line breaks and trimmed.
- `npm run api:test -- --connection "<name>"`: run with a connection saved in the Explorer and its remembered key
  from the OS credential store.
- Report fields `run.tag`, `target.allowDemoWrites`, `contract.source`, `created`.

### Changed (API-DEV-M04, in review)

- Explorer Overview: contract revisions of the form `YYYY-MM-DD.rN` are ordered (date, then revision number), so a
  newer or older server is recognised instead of "Different revision".
- The tests follow the published r19: the business mock's registry starts from it and reduces it to an older
  revision on request; tests that needed a planned operation handle a revision without one.
- Browser test harness: a browser that does not start is stopped and started once more; before, it stayed running
  and kept a CI job alive for hours. CI jobs now have a time limit of 15 minutes.
- Explorer browser test: a wider in-progress window for the Test Runner page (a macOS CI runner missed the 700 ms
  window once).

- Test Runner smoke suite: prefers issued resources for sub-resource reads, takes an `operation_id` from a list
  item's `id`, and reports a draft's documented `409 conflict` as a missing prerequisite instead of a failure.
- Explorer Test Runner: suite groups (*Read-only* is the default selection, *Business*), the DEMO write opt-in,
  business suites disabled on PROD connections, *Created on DEMO* with the run tag; a write reopens in the Request
  Builder with its body and headers.

- Explorer README: the live acceptance step for a key of the other environment now states the documented
  rejection (`401 unauthorized` or `403 environment_mismatch`).
- Docs: [asynchronous operations](docs/operations.md#webhooks-planned) and the API status page state that webhooks
  (`operation.state_changed`) are planned and not available in any contract revision; clients poll the operation.

### Changed

- Contract export updated to the current backend source (still revision `2026-12-16`; new source checksum): the
  release specification grows from 2 to 31 operations (reads; contact and item writes; invoice, quote and pro forma
  drafts with a required `If-Match` on replace; external reference claims; optional `Idempotency-Key` on these
  writes). The owner accepted it; the release status is **released**. Every idempotent write lists
  `idempotent_reply_unavailable`. 18 new or changed
  source texts got reviewed public rewrites (`scripts/contract/public-text.json`), including texts that named
  internal constants. Documentation updated to match: API status, API changelog, errors, idempotency, external
  references, pagination, permissions, DEMO and PROD, invoice workflows, endpoint reference. Explorer tests now
  follow the manifest instead of a fixed operation list.

### Added (review changes of API-DEV-M03)

- Explorer: request body form generated from the operation's published JSON schema (one renderer for every
  operation): Form, Raw JSON and Schema views of one body; omitted, empty, `null` and explicit values kept apart;
  nested objects, lists of objects and dictionaries; conditional rules from descriptions shown, not invented;
  fields documented as not available kept apart; Core validation findings and server `validation_failed` details
  next to the fields; explicit synthetic sample generation. The builder opens on the Body tab when a body is
  required, otherwise on Parameters.

### Changed (review changes of API-DEV-M03)

- Public content scan: scripts, tests, fixtures and the contract rewrite configuration are now checked for internal
  references; intentional fixture text is allowed only by exact entries in `scripts/lib/content-allowlist.json`.
- Explorer: a required JSON body starts as `{}` instead of a generated example.

### Fixed

- Public content scan: CSS pseudo-elements in stylesheets are no longer reported as class members.
- Contract export: the committed-source check no longer depends on path arithmetic (failed on Windows) and is
  independent of line-break conversion on checkout.

### Added

- API-DEV-M03 (accepted 2026-12-16): API Explorer V1 in `packages/explorer`, started with `npm start`: loopback-only local
  server with `Host`/`Origin` checks, a per-start session token and a strict Content-Security-Policy; connections
  (several, DEMO default, saved without keys; keys in memory, or in the OS credential store when remembered);
  Overview after an explicit connection test; three-panel Explorer (endpoint navigation from the release or preview specification, Request Builder, Response
  Inspector) built on the Core; negative testing mode; PROD write confirmation bound to the exact request;
  session history; example code in cURL, PHP, Python and JavaScript; Documentation view of the repository's
  documents; Adriatic light and dark themes, responsive layout. Tests: server security, sessions and keys,
  execution outcomes, PROD confirmation, history, code generation (run against a mock server), documentation,
  UI logic, theme contrast, and a real-browser smoke test (`npm run test:e2e`, also in CI). Decisions P12–P15.
  Review changes: contextual help for endpoints, path, query and header parameters, the `Idempotency-Key`, the
  request body and its (nested) fields, generated from the selected specification only; a redesigned Overview
  dashboard (wider on large screens, status figures, standalone alerts, a unified and filterable capabilities
  table, sidebar with scopes, rate limits and environment details, a setup checklist before the first successful
  test). Core: parameters keep `deprecated` and their own example; capabilities keep each blocker's `feature` and
  `retryable` and a capability's `warnings`. Persistent API key storage (owner decision D13, decision P16): "Remember
  API key on this device" saves a key in the macOS Keychain, Windows Credential Manager or a Linux Secret Service
  through the optional `@napi-rs/keyring` dependency, bound to the connection's id, server and environment; saved
  status, replace, remove and test in Settings; loaded only when needed after a restart and never sent to the
  browser; removed with the connection or when its server or environment changes; session-only keys and an
  unavailable store work without any plaintext fallback; `--no-keychain`. Tests with a mock credential store, plus
  an opt-in integration test against the real store (verified on macOS only).
- API-DEV-M02 (accepted 2026-12-16): shared API Core in `packages/core` (npm workspace): connection profiles with DEMO default,
  base URL validation and in-memory API keys; native `fetch` transport with timeouts, cancellation, response size
  limit, no redirects and no retries; prepared requests with a redacted inspection form; operation registry built
  from the published release or preview specification; request and response validation (Ajv, JSON Schema
  2020-12); execution policy for DEMO/PROD, manual/automated, applied to the final method and URL; negative testing
  mode and negative authentication; `GET /me` and `GET /capabilities` helpers; redaction; test result primitives;
  tests against loopback mock servers; `npm run test:core`; project decisions P06–P11. Acceptance checks: PROD write
  confirmation bound to the exact request by a fingerprint; `toDiagnostic` keeps binary bodies out of diagnostics
  and reports; response validation on the original content before redaction; authentication headers not
  overridable (regression tests).
- API-DEV-M01 (accepted 2026-12-16; release specification of contract revision 2026-12-16 released): contract export tool (`npm run export:contract`) producing the release and preview
  OpenAPI 3.1 specifications in YAML and JSON with a manifest, deterministically, from the backend contract
  revision 2026-12-16; verification of the published files without the private repository
  (`npm run verify:contract`); public content scan, Markdown link check, generated endpoint reference; public
  developer documentation (getting started, authentication, API keys, DEMO and PROD, permissions, capabilities,
  errors, rate limits, pagination, idempotency, external references, asynchronous operations, invoice workflows,
  fiscalization and eRačun, versioning, API changelog); integration examples for `GET /me` and `GET /capabilities`
  in cURL, PHP, Python and JavaScript; tests; CI; owner decisions D08–D12 and project decisions P01–P05.
- API-DEV-M00 (accepted 2026-12-16): repository initialization: README, licence (MIT for tools, CC BY 4.0 for documentation), security
  policy, contribution guide, architecture, roadmap, owner decisions D01–D07, publication rules, API status
  baseline, and task documents for milestones API-DEV-M00 to M07.
