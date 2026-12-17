# Changelog

All notable changes to the EasyInvoice Developer Tools are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).

Changes of the EasyInvoice API itself are recorded in the [API changelog](docs/api-changelog.md).

## [Unreleased]

### Added (API-DEV-M04, in review)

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
  specification, reported as `contract.source: "candidate"`. The backend's candidates (r10, r11, r12) are used this way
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
- `npm run api:test -- --connection "<name>"`: run with a connection saved in the Explorer and its remembered key
  from the OS credential store.
- Report fields `run.tag`, `target.allowDemoWrites`, `contract.source`, `created`.

### Changed (API-DEV-M04, in review)

- Test Runner smoke suite: prefers issued resources for sub-resource reads, takes an `operation_id` from a list
  item's `id`, and reports a draft's documented `409 conflict` as a missing prerequisite instead of a failure.
- Explorer Test Runner: suite groups (*Read-only* is the default selection, *Business*), the DEMO write opt-in,
  business suites disabled on PROD connections, *Created on DEMO* with the run tag; a write reopens in the Request
  Builder with its body and headers.

- Explorer README: the live acceptance step for a key of the other environment now states the documented
  rejection (`401 unauthorized` or `403 environment_mismatch`).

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
