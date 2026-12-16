# API-DEV-M04: Test Runner V1

Status: not started

## Goal

An automated test runner for EasyInvoice API integrations, usable from the CLI and from the Explorer, built on the
Core's test primitives (decision D02).

## Prerequisites

M02 accepted; M03 for the Explorer integration part.

## Scope

- **CLI** (`packages/test-runner`): select connection (server URL, environment, key from `EASYINVOICE_API_KEY` or
  an interactive prompt, never a command-line argument), specification, suites; `--allow-prod-reads` as the only
  way to run against PROD, which then runs read-only suites; DEMO default.
- **Execution engine:** shared with the Explorer; sequential by default; no load generation.
- **Suites:** Connection, Authentication (valid key, invalid key, wrong environment), Capabilities (shape and
  consistency with the key's scopes), Permissions (as far as available operations allow), Environment isolation
  (DEMO key on PROD URL and the reverse are refused), Endpoint smoke tests (every available operation),
  Request/response contract validation, Negative validation (DEMO only by default).
- **Reporting:** `PASS` / `FAIL` / `SKIPPED` with expected vs actual, response time, request id and error code;
  console summary; JSON export (versioned report schema, redacted); exit code non-zero on any failure, `--strict`
  also on skipped.
- **Honesty rule:** an operation that is not implemented, not released, not available on the server, or not
  verifiable is `SKIPPED` with its reason, never `PASS`.
- **Explorer integration:** run suites from the Test Runner view, see results live, export the same JSON.

## Out of scope

Business suites (M06), JUnit XML (optional later), load testing, DEMO reset.

## Acceptance criteria

- The suites run green against a DEMO server that offers only `/me` and `/capabilities`, with every other operation
  reported `SKIPPED`.
- Against PROD, nothing runs without `--allow-prod-reads`, and no write is ever sent (tested with a stub server).
- Reports contain no credentials (tested).
- CLI and Explorer produce identical JSON for the same run.
