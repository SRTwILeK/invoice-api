# Changelog

All notable changes to the EasyInvoice Developer Tools are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).

Changes of the EasyInvoice API itself are recorded in the [API changelog](docs/api-changelog.md).

## [Unreleased]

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
