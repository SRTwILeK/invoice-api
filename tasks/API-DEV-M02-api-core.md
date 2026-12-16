# API-DEV-M02: Shared API Core

Status: **DONE** (accepted by the owner 2026-12-16 after the final checks below)

## Goal

Build `packages/core`: the one library through which the Explorer and the Test Runner talk to and reason about the
EasyInvoice API (decision D02), with the safety rules enforced inside it.

## Prerequisites

M01 accepted (published specifications to load and test against).

## Scope

- **Workspace:** npm workspaces root, TypeScript strict, `node:test`, CI matrix on macOS, Windows and Linux with the
  supported Node.js LTS lines (record the minimum version as a project decision).
- **Connection:** name, base URL, environment (`demo` default), key (in memory), timeouts, TLS options.
- **Transport:** native `fetch`; `redirect: "manual"` with the redirect reported, never followed; timeouts via
  `AbortSignal`; timing; `X-Request-Id` capture; response body handling for JSON, with raw bytes kept for others.
- **Authentication:** `Authorization: Bearer`; key-shape check and key-prefix/environment match before sending (the
  server checks again; this is an early, friendly refusal).
- **Environment:** URL construction `/api/v1/{demo|prod}/…`; no other form.
- **Safety policy:** the DEMO/PROD table of [architecture.md](../docs/architecture.md#demo-and-prod-enforcement):
  execution context (manual / automated), per-request confirmation for manual PROD writes, per-run opt-in for
  automated PROD reads, automated PROD writes refused, negative suite refused on PROD by default. No automatic retry
  of a write; an uncertain write outcome is reported as unknown.
- **OpenAPI:** load release or preview specification (file or URL); operation list with path, method, tags,
  parameters, request/response schemas and the vendor extensions; choose an existing parser (record the choice).
- **Validation:** Ajv in JSON Schema 2020-12 mode (`ajv/dist/2020`) plus `ajv-formats`; request and response
  validation; clear error paths.
- **Errors:** parse the API error envelope; distinguish transport, HTTP and validation errors.
- **Redaction:** one function used for logs, history, reports and generated code; tested with keys in headers,
  URLs, bodies and error messages.
- **Test primitives:** test case, expectation, result with `PASS` / `FAIL` / `SKIPPED`, expected vs actual, timing,
  request id, error code; SKIPPED with a reason for unimplemented, unreleased, unavailable or unverifiable cases.
- **Unit tests:** local stub HTTP server only (no real server in CI): safety policy matrix, redirects, redaction,
  timeouts, envelope parsing, validation.

## Out of scope

UI, CLI, local Explorer server, business test suites, keychain persistence.

## Acceptance criteria

- The Core has no dependency on UI or CLI code; dependencies limited to the parser, Ajv (+ formats) and their needs.
- Every DEMO/PROD rule has a unit test that proves the request is refused **before** anything is sent.
- No code path writes a key in clear text to any output (tested).
- Redirects are never followed; a cross-host redirect never carries the key (tested).
- No automatic retry of non-GET requests (tested).
- Tests pass on macOS, Windows and Linux in CI.

## Result

Implemented in `packages/core` (npm workspace `@easyinvoice/api-core`, private, not published). Interface
reference: [packages/core/README.md](../packages/core/README.md). Project decisions P06–P11 in
[decisions.md](../docs/decisions.md).

| Area | Delivered |
| --- | --- |
| Connections | `ConnectionProfile` (serializable) separate from `ApiKey` (module-private secret); DEMO default; https only, http for loopback only; key shape and key/environment check; timeouts; response size limit |
| Transport | native `fetch`; GET, HEAD, OPTIONS, POST, PUT, PATCH, DELETE; path, query and header parameters; JSON and raw bodies; empty, JSON, text and binary responses; timeouts and cancellation (`AbortSignal`); `redirect: "manual"`; exactly one attempt |
| Prepared request | frozen, redacted inspection object (method, final URL, environment, headers, body, operationId, scopes, idempotency key, validation, confirmation target); executable form kept privately; key added only while sending |
| Results | `refused`, `invalid-request`, `transport-error` (with `writeOutcome: "unknown"` for writes), `response` (all statuses inspectable, error envelope, request id, redirect report, contract validation) |
| Operation registry | release or preview specification (text or object) plus optional manifest; filter and search; path matching; every field of the contract's operations and vendor extensions; nothing hard-coded |
| Validation | Ajv 2020 + `ajv-formats`; request (parameters, body, content type, unknown query parameters) and response (status → range → default); field paths; explicit `not-validated` with a reason |
| Policy | the DEMO/PROD matrix on the final method and URL; mandatory execution mode; manual PROD writes need an exact confirmation; automated PROD writes never; automated PROD reads only with opt-in and only for known implemented reads; ambiguous URLs, foreign origins, environment mismatches, planned operations and disabled TLS verification refused |
| Negative testing | invalid bodies and parameters sent and reported; negative authentication (`missing`, `invalid`, `environment-mismatch`) with synthetic placeholder keys, own environment only; PROD needs an extra opt-in and keeps every PROD rule |
| Identity | `getIdentity` (`GET /me`), `getCapabilities` (`GET /capabilities`), tolerant parsers, restrictions list, `capabilityStatus`; missing scope and unavailable capability reported as such |
| Redaction | one module for headers, URLs, text and JSON values; used for every inspection object, response header and text body, error and transport messages |
| Test primitives | `TestResult` with `PASS` / `FAIL` / `SKIPPED` and skip reasons; refused requests are `SKIPPED`, never `PASS` |

### Tests

`npm run test:core`: 83 tests (77 at first review, 6 added by the acceptance checks), all passing locally (macOS, Node.js 26). The full `npm run check`
passes: 129 tests, typecheck, contract verification, content scan, link check and reference check. Every test
uses synthetic data and loopback mock servers only; no request reaches a real server and `../invoice` is not used.

Covered: connection configuration and DEMO default; base URL validation; key shape, key/environment mismatch and
key secrecy (serialization, inspection, errors); URL and parameter encoding; request construction; authentication
header; redaction (headers, URLs, bodies, error messages); response parsing (empty, JSON, invalid JSON, text,
binary); HTTP 4xx/5xx with error envelope; network failure; timeout; cancellation; response size limit (declared
and streamed); no retry (connection reset, 503); redirects reported and not followed, nothing reaching the redirect
target; request and response validation; operation discovery, planned operations, published release and preview
specifications against the manifest; identity and capabilities parsing and helpers; negative mode and negative
authentication; the full PROD matrix; bypass attempts through raw requests, edited URLs in many spellings, foreign
origins, forged or reused prepared requests. For each refused request the tests assert that the mock server
received no request and no TCP connection.

### Limitations

- A path parameter containing `/` is refused as ambiguous (P08); the published contract has none.
- Binary response bodies are returned as received (not redacted) for explicit download; diagnostics omit them.
- No per-connection TLS exception (P11); the Core reads no files and does not persist profiles: the Explorer and
  the CLI decide where profiles are stored (keys are never stored).
- Timing is total duration only (`fetch` exposes no DNS/connect/TLS phases).
- No live DEMO acceptance was run (none was requested).

### Acceptance checks (2026-12-16)

The owner accepted M02 subject to four final checks. Result of each:

| Check | Finding | Change | Regression test |
| --- | --- | --- | --- |
| PROD write confirmation bound to the exact request | Gap: the confirmation compared method and URL only; a request with the same URL and another body was accepted | `confirmationTarget.fingerprint` (SHA-256 of method, URL, headers, body bytes, authentication mode); the policy requires all three to match | `acceptance-checks.test.ts`: changed body, header, idempotency key, raw spelling; method/URL-only and forged fingerprints refused |
| Binary bodies kept out of diagnostics and reports | No serializer existed; `JSON.stringify` of a result would include the bytes | `toDiagnostic` (one diagnostic form for history and reports): binary bodies summarized by type and size; the `ApiResponse` keeps the bytes for an explicit download | binary summarized, bytes absent from the serialized record |
| Response validation on the original content | Gap: JSON text was redacted before parsing and validation | parse and validate the original; redact only the display copy | a schema-valid value that redaction would alter validates as `valid`; an invalid one is still `invalid` |
| User headers cannot override authentication | Already enforced: `Authorization`, `Proxy-Authorization`, `Cookie` are reserved and refused at `prepare` | none (documented) | every spelling refused, also in negative mode; `auth: "missing"` still works |

`npm run check` after the changes: 135 tests, typecheck, contract verification, content scan, link check and
reference check pass.

### Ready for M03 / M04

The Explorer (M03) gets, from one library: connections and profiles, the operation browser data (registry), a
request builder (`prepare` with its redacted view), PROD confirmation (`confirmationTarget`), execution with
cancellation, a response inspector (`ApiResponse` with validation), negative testing and the identity/capabilities
overview. The Test Runner (M04) gets the same plus the automated-mode policy and the test result primitives.

