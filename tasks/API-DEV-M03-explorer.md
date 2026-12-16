# API-DEV-M03: API Explorer V1

Status: **REVIEW** (implemented 2026-12-16; not committed until the owner has launched and inspected it)

## Goal

A free, open-source, EasyInvoice-specific graphical API tool that runs locally and opens in the developer's own
browser (decision D01). Not a general-purpose Postman clone: it knows EasyInvoice's environments, scopes,
capabilities, error envelope and idempotency.

## Prerequisites

M02 accepted.

## Scope

### Local server (`packages/explorer/src/server`)

- `node:http`, no framework; binds to loopback only; random free port or a configured one; prints the URL and opens
  the browser where the platform allows.
- Protection against other web pages: `Host` and `Origin` checks, a random per-start session token required on
  every JSON call, no permissive CORS, strict Content-Security-Policy, no third-party assets.
- Serves the UI and a small JSON interface to the Core; sends API requests only for configured connections.
- Holds keys in memory only; history in memory for the session.

### UI (`packages/explorer/src/ui`)

- HTML, CSS and TypeScript compiled to ES modules; no framework.
- EasyInvoice Adriatic look, adaptive light/dark (follows the system, user override), responsive; resizable panels
  on desktop: endpoint navigation, Request Builder, Response Inspector.
- Views: **Overview** (connection, `/me`, `/capabilities`, scopes, environment, limits), **Explorer**,
  **Test Runner** (placeholder entry point until M04 wires it), **History**, **Documentation** (links to the
  published docs and the operation's description), **Settings**.
- Connections: several, each with server URL, DEMO/PROD, key; DEMO default; PROD visually distinct at all times.
- Endpoint list from the loaded specification (release or preview), grouped by tag, with status
  (planned / released / available on this server from `/capabilities`), required scopes and environments.
- Request Builder: parameters and JSON body from the schema, `Idempotency-Key` generation, request validation.
- Response Inspector: status, timing, `X-Request-Id`, headers, formatted and raw JSON, response validation,
  error envelope explained.
- Negative testing mode: send invalid data deliberately; the safety policy stays in force.
- PROD writes: warning and confirmation dialog per request (the Core enforces it as well).
- Example code: cURL, PHP, Python, JavaScript for the current request, with the key as `EASYINVOICE_API_KEY`.

## Out of scope

XML/PDF viewers (later), persisted history, keychain storage, Test Runner execution (M04).

## Acceptance criteria

- Starts with one command on macOS, Windows and Linux.
- Not reachable from another host; requests from another web origin are refused (tested).
- `GET /me` and `GET /capabilities` can be explored against a DEMO server end to end.
- An operation added to a newer specification appears without code changes, if it fits the supported structure.
- No key appears in history, generated code, logs or the browser's storage (tested).
- Light and dark mode both pass a basic contrast check.

## Result

Start: `npm ci && npm start` (Node.js 22.18+). Usage, security, data locations and options:
[packages/explorer/README.md](../packages/explorer/README.md).

- **Local server** (`src/server`): `node:http` on `127.0.0.1:4780` (or `::1`, or any port); `Host` allowlist
  (421 otherwise), `Origin` and `Sec-Fetch-Site` checks (403), per-start session token in a header (constant-time
  comparison), no CORS, strict Content-Security-Policy, origin-form request targets only (not a proxy), local
  assets only, no telemetry. Clear messages for port conflicts and other start errors; clean shutdown on Ctrl+C.
- **Core reuse**: every request is prepared, validated, policy-checked and sent by `@easyinvoice/api-core`; the
  connection test uses `getIdentity` and `getCapabilities`; the Explorer runs only in `manual` mode and passes the
  PROD confirmation only when the confirmed fingerprint equals the prepared request's (decisions P12–P15).
- **Connections**: several, rename, delete, switch; DEMO default; saved without keys (`connections.json`, mode
  0600); keys in server memory only; a changed server or environment forgets the key.
- **Views**: Overview, Explorer (endpoint navigation, Request Builder, Response Inspector, resizable panels),
  History, Documentation (21 repository documents rendered locally, with the contract revision), Settings, and a
  Test Runner placeholder for M04.
- **Negative testing**, **PROD write confirmation** (exact method, destination, headers and body; renewed after any
  change), **example code** (cURL, PHP, Python, JavaScript; key from `EASYINVOICE_API_KEY`).
- **Design**: Adriatic light and dark themes (system, light or dark), responsive down to phone width (bottom
  navigation, one panel at a time).

An operation added to a newer specification appears in the endpoint navigation without code changes: the list,
the parameter forms and the body examples are generated from the specification.

### Tests

| Suite | Tests | Covers |
| --- | --- | --- |
| `test/server.test.ts` | 11 | start, loopback only, Host, Origin, session token, CSP, not a proxy, static path checks, no key in responses |
| `test/session.test.ts` | 21 | connections, key handling and persistence, connection test, every outcome kind, cancel, negative testing, PROD confirmation, no automated mode, history, binary download, not an open proxy |
| `test/codegen.test.ts` | 8 | escaping; no key; syntax checks; generated JavaScript, Python, PHP and cURL run against the mock server and send exactly the prepared request |
| `test/docs.test.ts` | 4 | Markdown escaping and rendering; every catalog page renders; links stay in the Explorer or open the public repository |
| `test/ui-logic.test.ts` | 8 | endpoint search and grouping, availability indicators, outcome labels, routing, URL preview, formatting |
| `test/theme.test.ts` | 3 | WCAG AA contrast of both themes; system theme default |
| `test/help-content.test.ts` | 8 | help for every parameter of both specifications (contract description or a notice, never invented), `$ref` resolution, no generated example, same name with another meaning, Idempotency-Key, headers, endpoint, nested body fields, scopes |
| `test/overview-model.test.ts` | 5 | capability classification with several blockers, tones, filter counts consistent with filtering, search; contract compatibility (API version and revision, never a matching date alone) |
| `test/e2e/explorer.e2e.ts` | 19 | real headless browser: create connection, key never in the page or storage, connection test, search, send, API error, negative test, local refusal, example code, PROD confirm/cancel/renewal, switching, history, documentation, theme, mobile layout, no console errors; contextual help by click, hover, keyboard and touch (real input events), in the viewport, request unchanged, `$ref`, missing description, long description, path/header/Idempotency-Key/body fields, dark theme, specification switch; Overview dashboard: status figures, contract mismatch distinct from a failure, filters with several blockers, legal warning while filtering, authentication failure without empty cards |

`npm run check` runs the unit and integration tests (all packages); `npm run test:e2e` runs the browser test
(also a CI step on Linux, macOS and Windows). Mock servers and synthetic keys only.

### Review changes (owner inspection, 2026-12-16)

**Contextual parameter documentation.** A shared help component (`src/ui/lib/help.ts`, one popover at a time;
hover, click, tap, keyboard; bottom sheet on a phone; stays inside the viewport; changes nothing in the request)
with content built only from the selected specification (`src/ui/lib/help-content.ts`): endpoint, path, query and
header parameters, `Idempotency-Key`, request body and its fields (nested objects and arrays of objects) in a list
beside the raw JSON editor, and granted scopes on the Overview. The open operation follows a switch between the
release and the preview specification; a planned operation that exists only in the preview keeps that contract
and says so. The full description is never shown by default. The live prepared-request preview now waits until
required path parameters are filled (it said nothing useful before and logged a 400).

**Overview dashboard.** Independent sections instead of one card grid: connection banner; API status figures;
standalone alerts (failed test with diagnostics and next step, pending legal acceptance, contract mismatch,
switches, unreadable sources); company and integration; one searchable, filterable API capabilities table (all
blockers per capability, raw codes and messages in expandable rows, no inner scrollbar, no truncation); sidebar
with key scopes, rate limits and DEMO or PROD details. Width up to 1600–2000 CSS pixels on large screens (the
Explorer's layout is unchanged). Before a successful test: a setup checklist. Contract compatibility needs the
API version and the revision to agree.

Verified in the real UI (headless Chrome, mock server): 1920×1080, 2560×1440, 3840×2160, 1366×768, 820×1180 and
390×844; light and dark; successful DEMO connection, no connection, untested, authentication failure, 43
capabilities, 21 scopes, missing fields, contract mismatch.

**Contract gaps reported for API-01 (documentation only, nothing patched here).** In the preview specification of
revision 2026-12-16, 98 of 118 parameter uses have no description (on the parameter or its schema), 201 of 303
request body fields have none, and 49 of 54 operations have a summary but no description. Parameters without a
description, by name: path `id`, `external_ref`, `operation_id`, `payment_id`, `advance_id`, `set`, `sku`; header
`Idempotency-Key`; query `q`, `sku`, `oib`, `vat_number`, `email`, `external_ref`, `external_ref_prefix`,
`updated_since`, `limit`, `category_id`, `contact_id`, `kind`, `status`, `paid_status`, `number`, `issued_from`,
`issued_to`, `state`, `type`, `resource_id`, `year`, `month`, `quarter`, `from`, `to`, `as_of`, `currency`,
`source`. The Explorer shows a notice for these and will show the descriptions as soon as the contract has them.

### Limitations

- Cross-platform CI for M03 runs only after the owner's commit; locally verified on macOS (Node.js 26, Chrome).
- History and keys last for one run; history is not saved (as specified).
- XML and PDF responses are downloadable, not previewed.
- `stripTypeScriptTypes` is experimental in Node.js 22 and 24 (P12); a change of its behaviour would show in the
  tests.

### Live DEMO acceptance

The checklist is in [packages/explorer/README.md](../packages/explorer/README.md#live-demo-acceptance-checklist).
It needs the owner's DEMO key, entered in the Explorer; no automated test uses a real key.
