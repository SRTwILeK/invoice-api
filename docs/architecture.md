# Architecture

This document describes how the EasyInvoice Developer Tools are built. It is the reference for every
implementation milestone; a milestone that needs to deviate records the change here and, if it touches an owner
decision, in [decisions.md](decisions.md).

## Components

```text
              ┌───────────────────────── developer's machine ─────────────────────────┐
              │                                                                       │
  browser ──► │  Explorer UI (HTML/CSS/TS) ──loopback──► Explorer server ──┐          │
              │                                                            │          │
  terminal ─► │  Test Runner CLI ──────────────────────────────────────────┤          │
              │                                                            ▼          │
              │                                    API Core (packages/core)           │
              │                    transport · auth · environments · OpenAPI ·        │
              │                    validation · safety policy · redaction · timing    │
              └────────────────────────────────────────┬──────────────────────────────┘
                                                       │ HTTPS, direct
                                                       ▼
                                   EasyInvoice server  /api/v1/{demo|prod}/…

  openapi/*.yaml|json  ◄── export (scripts/) ── backend contract (private repository, read-only)
```

| Component | Package | Depends on | Purpose |
| --- | --- | --- | --- |
| API Core | `packages/core` | Node.js standard library, an OpenAPI parser, Ajv | everything that talks to or reasons about the API |
| API Explorer | `packages/explorer` (`server/`, `ui/`) | Core | interactive exploration and manual testing in the browser |
| API Test Runner | `packages/test-runner` | Core | automated test suites, CLI and Explorer |
| Contract export | `scripts/` | a YAML library, an OpenAPI validator | produces `openapi/` from the backend contract |
| Documentation | `docs/` | none | developer documentation (Markdown; a website is a later milestone) |

The repository is an npm workspaces monorepo. No bundler is planned: TypeScript is compiled with `tsc`, and the
UI is served as plain ES modules.

### Technology

- Node.js, current LTS lines (minimum and CI matrix fixed in API-DEV-M02)
- TypeScript, strict mode
- native `fetch` for HTTP
- `node:http` for the local Explorer server (no web framework)
- an existing OpenAPI 3.1 parser/dereferencer and Ajv (JSON Schema 2020-12) for validation; chosen in M01/M02 and
  recorded as project decisions
- Node.js built-in test runner (`node:test`)
- GitHub Actions for CI

Not used unless a later decision records a demonstrated need: React, Angular, Electron, any database, any bundler.

## API Core

Status: **implemented** in API-DEV-M02 (accepted); interface reference: [packages/core/README.md](../packages/core/README.md).

The Core is a library without UI and without CLI. Its public surface, by area:

| Area | Responsibility |
| --- | --- |
| Connection | a named connection: server base URL, environment (`demo` default, `prod`), API key reference, timeouts, TLS options |
| Transport | one request through native `fetch`; timeouts; `redirect: "manual"`; timing (DNS-to-last-byte as far as `fetch` exposes it); request id capture (`X-Request-Id`) |
| Authentication | builds `Authorization: Bearer …`; checks the key's shape and that its environment prefix matches the connection's environment before sending |
| Environment | builds `/api/v1/{demo|prod}/…` URLs; there is no environment-less request |
| Safety policy | decides whether a request may be sent at all (see below); every request passes through it |
| OpenAPI | loads a specification, lists operations with their vendor extensions, resolves schemas |
| Validation | request and response validation against the specification (Ajv, JSON Schema 2020-12) |
| Errors | parses the API error envelope; separates transport errors, HTTP errors and validation errors |
| Redaction | removes credentials from everything that leaves the Core: logs, history entries, reports, generated code |
| Test primitives | test case, expectation, result (`PASS`, `FAIL`, `SKIPPED`) with expected vs actual, timing, request id, error code |

The Core reads no files and opens no ports on its own; the Explorer server and the CLI decide where configuration
comes from and hand it to the Core.

## DEMO and PROD enforcement

DEMO (`/api/v1/demo/`) and PROD (`/api/v1/prod/`) are explicit. **DEMO is the default** of every connection, every
CLI command and every new Explorer session.

| | DEMO | PROD |
| --- | --- | --- |
| Manual read | allowed | allowed |
| Manual write | allowed | allowed only after an explicit warning and confirmation, per request |
| Automated read (Test Runner) | allowed | only with an explicit opt-in for that run |
| Automated write (Test Runner) | business workflow suites only, selected explicitly and with the DEMO write opt-in for that run | **never** |
| Negative test suite | allowed | refused by default |
| Automated DEMO reset | **never** (the tools have no reset function) | n/a |
| Load testing | not part of this project | not part of this project |

"Write" means any method other than `GET`, `HEAD` and `OPTIONS`.

These rules are implemented in the Core's safety policy. Every request carries an execution context (manual or
automated, plus explicit confirmations and opt-ins), and the policy refuses a request before any byte is sent.
The UI and the CLI only collect the user's confirmation; they cannot grant more than the policy allows.

**Negative testing mode** lets the user send malformed or invalid business data and formats to see how the API
rejects them. It never relaxes a safety rule: the environment rules, redirect rules, TLS verification and
redaction all stay in force.

**No automatic retry of writes.** The Core never repeats a write request on its own, in particular not after an
uncertain network failure (timeout, connection reset after sending), because the server may already have created
the document or recorded the payment. It reports the outcome as *unknown* and leaves the decision to the user,
who can resend with the same `Idempotency-Key`. Reads may be retried.

## Security model

The tools handle real credentials for real companies. These rules apply to all components.

**Credentials**

- The API key is held in memory. The API Explorer can also save it, when the developer chooses "Remember API key
  on this device" (decision D13), in the operating system's credential store: macOS Keychain, Windows Credential
  Manager or a Linux Secret Service (P16). Never in plaintext: not in profile or configuration files, browser
  storage, cookies, logs, history, reports, diagnostics, generated code or process arguments. Session-only keys
  stay available; when the credential store is unavailable the Explorer says so and works with session-only keys,
  never with a plaintext fallback.
- A saved key belongs to one profile, server and environment: it is stored with that identity and checked against
  it when loaded, removed when the profile is deleted, and removed when the server URL or the environment changes
  (a rename keeps it). It is loaded into the local server's memory only when needed (a connection test or a
  request), never sent to the browser, and its existence never makes the Explorer connect by itself.
- A key is never written to logs, request history, reports, exported JSON, generated example code or error messages.
  Redaction happens in the Core; generated code uses a placeholder or an environment variable
  (`EASYINVOICE_API_KEY`).
- The Explorer UI receives the key from the user once and passes it to the local server; the browser does not
  store it (`localStorage`, `sessionStorage`, cookies, URLs) and never receives it back, only its masked hint.

**Network**

- Requests go directly from the developer's machine to the configured server. No central proxy, no telemetry, no
  analytics, no third-party calls (no CDN fonts or scripts in the UI either).
- TLS certificates are verified. Disabling verification is not offered for PROD; for DEMO on a development host it
  is at most a visible per-connection option, never a default. The M02 Core offers no such option at all (P11);
  local mock servers use `http://` on a loopback address.
- Redirects are never followed automatically (`redirect: "manual"`). A redirect is shown to the user with its
  target; credentials are never sent to another host.

**Local Explorer server**

- Listens on `127.0.0.1` (and/or `::1`) only, never on `0.0.0.0`.
- Protects against other web pages in the same browser (CSRF, DNS rebinding): it checks the `Host` and `Origin`
  headers against its own loopback address and port, requires a random per-start session token on every API call
  of the UI, and sends no permissive CORS headers.
- Serves only its own static files and its own JSON endpoints; it is not a general-purpose proxy and only sends
  requests to the servers of the configured connections.
- Implemented in M03: see [packages/explorer/README.md](../packages/explorer/README.md) (security, data locations)
  and decisions P12–P15.

**Data**

- Request history lives in memory for the session. Exports are explicit user actions and are redacted.
- Response bodies can contain real business data. The tools never upload them anywhere; reports that may contain
  them are git-ignored by default.

## Contract states: implemented, released, available

Four different facts about an operation. The tools never mix them up.

| State | Meaning | Source |
| --- | --- | --- |
| **Planned** | designed in the contract, not implemented | backend contract, `x-status: planned` |
| **Implemented** | implemented in the backend contract revision | backend contract, `x-status: available` |
| **Released** | published in the release specification of this repository | `openapi/openapi.yaml`, `openapi/manifest.json` |
| **Available on this server** | reachable on a specific server, for a specific key, right now | that server's `GET /capabilities` |

An operation in the source code or in the release specification is **not** thereby available on a given server
(it may not be deployed, may be switched off for the company, or the key may lack a scope). Only
`GET /capabilities` answers that, and the Explorer and Test Runner show it per connection.

## Test Runner reporting

Status: **implemented** (API-DEV-M04, in review); details in
[packages/test-runner/README.md](../packages/test-runner/README.md).

- One engine (`runTests`) serves the CLI and the Explorer; the Explorer's local server runs it, so the key stays on
  the server side. Requests go through the Core's `ApiClient` in `automated` mode; the runner only adds
  restrictions (no modifying request outside the business workflow suites on DEMO with the opt-in, no negative test
  or write on PROD, pacing below the key's rate limit and the `document_issue` class, no retry of any request).
- Business workflow suites (`packages/test-runner/src/suites/business/`): run-tagged synthetic data, shared
  prerequisites created once per run, business assertions (`business-assertion` failures), the created resources
  in the report (`created`), no reset and no clean-up. A local candidate specification can be given
  (`--candidate-spec`; Explorer start option) and is reported as `contract.source: "candidate"`.
- The CLI's `--connection` reads a connection saved by the Explorer through the Explorer's own session and
  credential store (`packages/explorer/src/server/api-test.ts`, the `npm run api:test` entry); the runner package
  itself does not depend on the Explorer.
- Every result states its verification: `remote` (the API answered), `local` (the Core decided before sending; for
  example the refusal of the other environment's path) or `none`.
- Results: `PASS`, `FAIL`, `SKIPPED`. Every result carries expected vs actual, response time, request id and the
  relevant API error code.
- An operation that is not implemented, not released, not available on the server, or not verifiable (missing
  scope, PROD restriction) is `SKIPPED` with the reason. It is **never** reported as `PASS`.
- Machine-readable JSON export (`reportSchemaVersion` 2): metadata only, never response bodies, text written by the server, values of existing
  resources, keys or `Authorization` headers. JUnit XML optionally later.
- Exit code: non-zero when any test fails; a strict mode also fails on skipped tests.

## Supported contract structure

The Explorer builds its endpoint list from the specification. An operation the tools can use without a tool
release is one that uses the structures already supported: JSON request and response bodies described by schemas
in `components`, path/query/header parameters, bearer authentication, the common error envelope and the vendor
extensions listed in [publication.md](publication.md#vendor-extensions). New response media types (PDF, XML/UBL)
need explicit support and come in later milestones.

## Repository layout

```text
invoice-api/
├── README.md  CLAUDE.md  LICENSE  CONTRIBUTING.md  SECURITY.md  CHANGELOG.md  .gitignore
├── package.json                      (M01/M02: npm workspaces root)
├── openapi/                          (M01: generated, never edited by hand)
│   ├── openapi.yaml  openapi.json            release specification
│   ├── openapi-preview.yaml  openapi-preview.json   preview specification
│   └── manifest.json                         source revision, generation time, operation lists, checksums
├── docs/                             project documents (now), developer documentation (M01)
│   ├── architecture.md  roadmap.md  decisions.md  publication.md  api-status.md
│   ├── getting-started.md  authentication.md  environments.md  permissions.md  capabilities.md
│   ├── errors.md  rate-limits.md  idempotency.md  external-references.md  operations.md
│   └── workflows/
├── packages/
│   ├── core/                         (M02)
│   ├── explorer/  src/server/  src/ui/  test/   (M03)
│   └── test-runner/  src/suites/  test/       (M04)
├── examples/  curl/  php/  python/  javascript/     (M01: synthetic only)
├── tests/  unit/  contract/  fixtures/  suites/
├── scripts/                          (M01: contract export)
├── tasks/                            milestone task documents
└── .github/workflows/                (M01: CI)
```

Folders and files are created by the milestone that first uses them; there are no empty placeholders. There is no
structure for an MCP server (INT-04) or SDKs; they are separate projects.
