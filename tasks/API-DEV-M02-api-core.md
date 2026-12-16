# API-DEV-M02: Shared API Core

Status: not started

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
