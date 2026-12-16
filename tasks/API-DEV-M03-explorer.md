# API-DEV-M03: API Explorer V1

Status: **DONE / ACCEPTED** (implemented 2026-12-16; accepted by the owner on 2026-12-16 after inspecting the running
Explorer)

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
- Holds keys in memory; history in memory for the session. On the developer's choice, saves a key in the
  operating system's credential store (owner decision D13, added in review; see below).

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

XML/PDF viewers (later), persisted history, Test Runner execution (M04). (Keychain storage was out of scope
originally; owner decision D13 added it during the review.)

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
  0600); keys in server memory, or also in the OS credential store when remembered (D13); a changed server or
  environment forgets the key, in memory and on the device.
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
| `test/credentials.test.ts` | 19 | saved keys with a mock credential store: saving, restoring after a restart (no read and no request at start), a request right after a restart, session-only, replacing (and session-only replacing a saved key), removing, renaming, deleting, changing the server URL, changing DEMO/PROD, a mismatched entry discarded, an entry removed outside the Explorer, several profiles with different keys, unavailable store, failed save, unreadable saved key, `--no-keychain`, redaction of store errors, history and generated code |
| `test/session.test.ts` | 21 | connections, key handling and persistence, connection test, every outcome kind, cancel, negative testing, PROD confirmation, no automated mode, history, binary download, not an open proxy |
| `test/codegen.test.ts` | 8 | escaping; no key; syntax checks; generated JavaScript, Python, PHP and cURL run against the mock server and send exactly the prepared request |
| `test/docs.test.ts` | 4 | Markdown escaping and rendering; every catalog page renders; links stay in the Explorer or open the public repository |
| `test/ui-logic.test.ts` | 8 | endpoint search and grouping, availability indicators, outcome labels, routing, URL preview, formatting |
| `test/theme.test.ts` | 3 | WCAG AA contrast of both themes; system theme default |
| `test/help-content.test.ts` | 8 | help for every parameter of both specifications (contract description or a notice, never invented), `$ref` resolution, no generated example, same name with another meaning, Idempotency-Key, headers, endpoint, nested body fields, scopes |
| `test/overview-model.test.ts` | 5 | capability classification with several blockers, tones, filter counts consistent with filtering, search; contract compatibility (API version and revision, never a matching date alone) |
| `test/e2e/explorer.e2e.ts` | 20 | real headless browser: create connection, key never in the page or storage, "Remember API key on this device" checked by default with its explanation, saved status, replace with a session-only key and back (mock credential store), connection test, search, send, API error, negative test, local refusal, example code, PROD confirm/cancel/renewal, switching, history, documentation, theme, mobile layout, no console errors; contextual help by click, hover, keyboard and touch (real input events), in the viewport, request unchanged, `$ref`, missing description, long description, path/header/Idempotency-Key/body fields, dark theme, specification switch; Overview dashboard: status figures, contract mismatch distinct from a failure, filters with several blockers, legal warning while filtering, authentication failure without empty cards |

`npm run check` runs the unit and integration tests (all packages); `npm run test:e2e` runs the browser test
(also a CI step on Linux, macOS and Windows). Mock servers, a mock credential store and synthetic keys only.
`test/keychain.integration.ts` (3 tests, opt-in with `EXPLORER_KEYCHAIN_TEST=1`, not in CI) runs against the real
credential store of the machine.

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

### Review changes: persistent API key storage (owner decision D13, 2026-12-16)

EasyInvoice shows a new key only once, so session-only keys were impractical. The owner approved saving keys in
the operating system's credential store; session-only remains available.

- **Storage** (`src/server/credentials.ts`, decision P16): `@napi-rs/keyring` 2.1.3, an exact-pinned optional
  dependency loaded on first use (macOS Keychain, Windows Credential Manager, Linux Secret Service; on Linux pinned
  to the Secret Service, no non-persistent fallback). No own encryption, no command-line tools, nothing in
  process arguments. One entry per profile (service `EasyInvoice API Explorer`, account = profile id) holding the
  key with the profile id, server URL and environment; `connections.json` records only a `keySaved` marker.
- **UI**: "Remember API key on this device", checked by default when the store is available (disabled, with the
  reason, when not), with one sentence on where the key goes. For a connection with a key: status ("Saved on this
  device" or "This session only"), the masked hint once loaded, **Test connection**, **Replace key**, **Remove
  saved key** / **Forget key**. Warnings when the store did not do what was asked.
- **Restart**: profiles are restored; a saved key is shown as saved without being read; it is loaded into the
  server's memory on the first connection test or request; nothing is sent at start; the browser never receives it.
- **Identity**: deleting a connection deletes its entry; changing the server URL or DEMO/PROD deletes it; a rename
  keeps it. An entry whose stored profile id, server or environment does not match is discarded, not used.
- **Unavailable store**: the Explorer starts and works normally with session-only keys, says why, never falls back
  to a file and never reports a failed save as saved; a failed save also removes an older saved key so it cannot
  return after a restart. `--no-keychain` turns saving off; `--no-persist` implies it.
- **Unchanged**: DEMO/PROD separation, redaction (store error messages are redacted too), manual PROD write
  confirmation, no automatic modifying requests, no key in screenshots, reports, history or generated code. No
  backend change.
- **Verified**: `npm run check`, `npm run test:e2e` (20 tests), and the Keychain integration test on macOS
  (save, read, overwrite, delete; Explorer save → restart → connection test against the mock server → delete;
  no entry left behind). Windows Credential Manager and Linux Secret Service are **not verified**: they rely on the
  library and have not been tested on those platforms yet (CI runs only the mock-store tests).

### Review changes: contract update (owner instruction, 2026-12-16)

The backend source contract gained the read operations and the master data and draft writes (still revision
`2026-12-16`). The export was regenerated with release status **candidate** (the new operations are in review on
the backend side; the owner switches it to `released` on acceptance): release 31 operations, preview 54 (31
implemented, 23 planned). The Explorer needed no code change: the endpoint list, forms, the optional
`Idempotency-Key` and the required `If-Match` header of `PUT /invoices/{id}` come from the specification, and the
Core validates `If-Match` locally before anything is sent. Four unit tests and one browser test that hard-coded the
old two-operation contract now follow the manifest or use a still-planned operation.

Contract gaps reported for API-01 (nothing patched here): the revision identifier did not change although the
contract did; the replay headers `Idempotent-Replayed`, `Idempotent-Original-Request-Id` and `Idempotent-Reply`
are described in prose but not declared as response headers; error details such as `current_version` and
`stored` / `requested` are not in the `Error` schema; several new descriptions named internal constants, classes,
section references and milestone identifiers (public rewrites added; the content scanner does not detect
upper-case constant names, so the rewrite review caught one by hand).

### Review changes: schema-driven request body form (owner instruction, 2026-12-16)

The Request Builder's body is now a form generated from the operation's published `application/json` schema
(`packages/explorer/src/ui/lib/schema-form/`: `model.ts` without DOM, `render.ts`; P17). No operation has its own
form: `POST /invoices`, `/contacts`, `/items`, the updates and future operations use the same renderer.

- **Views**: Form (default when the operation has a JSON body schema), Raw JSON, Schema (field documentation). The
  body text is the only state; switching views never rewrites it. Keys the schema does not describe are kept and
  sent; a wrong structure or a construct the form does not support (non-null `oneOf`/`anyOf` choices, tuples,
  `patternProperties`, lists of lists, recursion) is shown as a JSON editor with the reason; a text the form would
  change (invalid JSON, duplicate keys, numbers a JavaScript number cannot hold) stays in Raw JSON with a warning.
- **Supported**: strings, decimal strings (kept as strings), integers and numbers (kept as numbers; other text is
  kept as typed and reported by the Core), booleans, enums, `const`, `date` (date picker), `date-time`, `email`,
  `uri`, nullable values (type arrays and `oneOf`/`anyOf` with `null`), nested objects, lists of values and of
  objects (add, remove, reorder, `minItems`/`maxItems`), dictionaries (`additionalProperties`), `allOf` merged into
  one object. Constraints (`minLength`, `pattern`, `minimum`, …), defaults and examples are shown in each field's
  help; validation is the Core's Ajv validation of the prepared request, not a second engine. `if`/`then` and
  dependent schemas are noted on the object and left to the Core (the contract has none in request bodies today).
- **Field states**: omitted (the default for untouched fields; a server default is shown, not filled in), empty
  string, `null` (explicit button for nullable fields), value. A required JSON body starts as `{}`; no business data
  is filled in except by **Generate sample** (synthetic values from the schema's examples, defaults and enums;
  required fields, plus the available non-nullable fields of objects that require nothing, such as an inline buyer
  or a line; fields documented as not available are left out; nothing is sent).
- **Conditional rules**: the contract writes them only in descriptions (Buyer: `contact_id` or an inline buyer;
  LineWrite: `description`, `quantity` and `unit_price` unless an item is named). The form shows the object's
  description as a rules note and in each field's help, and does not mark such fields required. Fields whose
  description says a value is refused with `not_available` (`reference`, `note`, `metadata`,
  `settle_advances`, the buyer's `email`) are listed apart as documented but not available; a future
  `x-status`/`x-availability` marker is preferred automatically.
- **Tabs**: a required body opens on Body; otherwise required path or query parameters open on Parameters;
  otherwise an optional body opens on Body. Missing required parameters or headers and the number of body findings
  are marked on the tabs.
- **Errors**: findings of the Core's validation appear next to edited fields at once and next to all fields after a
  send attempt (with a summary for findings without a control); a normal send is refused by the Core as before. A
  server's `validation_failed` details (`field`, `code`, `message`) appear next to the named field
  (`lines[0].quantity`, `buyer.name`, also `/lines/0/quantity`) and disappear when that field is edited; the full
  error stays in the Response Inspector. Negative mode sends anything, including invalid JSON from Raw JSON;
  DEMO/PROD protections are unchanged.
- **Tests**: `packages/explorer/test/schema-form.test.ts` (11 unit tests: paths, classification of the published
  invoice, contact and item schemas and of synthetic `allOf`/`oneOf`/`anyOf`/`const`/conditional schemas,
  unavailable fields, representability, JSON text risks, samples, error mapping and clearing). Three browser tests
  cover the acceptance list: POST /invoices opens on Body/Form; buyer and line controls; filling; a second line;
  both lines in the JSON and exactly that body at the mock server; a missing required field blocks a normal send
  with the error at the field; a server field error at the field, cleared on correction; negative mode sends a
  missing field, a wrong type and invalid JSON; nested objects, enums, optional and omitted fields; Raw JSON and
  Form share data, unknown keys survive and duplicate keys are not lost; POST /contacts and POST /items with the
  same renderer; Generate sample without a request. The mock API can now answer writes per test.

Contract gaps for API-01 (additive, not blocking; nothing patched here): the either/or rule of `Buyer` and the
conditional requirement of `LineWrite` are prose only (machine-readable `oneOf`/`anyOf` of `required` sets or
`dependentRequired` would let tools check them); fields not available in this revision are marked only in prose
(a per-property `x-status: planned` or similar would be machine-readable); several decimal-like fields
(`vat_rate`, `discount_percent`, `manual_exchange_rate`, `prepaid_received`, `cost`, `credit_limit`,
`stock_threshold`, `opening_stock`) are plain strings without the `Decimal` pattern; `ItemWrite.names` does not
state its accepted language keys (`propertyNames`) or that at least one is required (`minProperties`).

### Review changes: public content scan of tooling (audit follow-up, 2026-12-16)

The content scan no longer exempts `scripts/` and `tests/` from the internal-reference rules. Scripts, tests,
fixtures and the contract rewrite configuration are checked like every other file (the Explorer's tests already
were); intentional fixture text is allowed only by exact entries (file, pattern, text, reason) in
`scripts/lib/content-allowlist.json` (14 entries, all fictional fixture identifiers, pattern descriptions and the
public PHP example's file name). Credentials and absolute paths cannot be allowed; an unused entry fails the check.
The scanner's tests build their fictional identifiers at run time and need no exception. New regression tests show
that a fictional internal class name, backend document path and table name are found in an ordinary script, a
test, an Explorer test and the rewrite configuration, and that an allow-list entry covers only its exact text in
its own file (`tests/contract/published.test.ts`).

### Limitations

- Cross-platform CI for M03 runs only after the owner's commit; locally verified on macOS (Node.js 26, Chrome).
- History and session-only keys last for one run; history is not saved (as specified).
- Saved keys: verified with the macOS Keychain only; Windows and Linux native stores untested.
- A saved key whose connection was deleted while the store was unavailable may remain in the store (never used
  again; removable there by hand).
- XML and PDF responses are downloadable, not previewed.
- `stripTypeScriptTypes` is experimental in Node.js 22 and 24 (P12); a change of its behaviour would show in the
  tests.

### Contract sync on acceptance (2026-12-16)

The owner accepted backend contract revision r8 (still identifier `2026-12-16`). The export was regenerated from the
accepted, committed source and the release status set to **released** (deployment is still never implied). Change
against the previous export: every idempotent write lists `idempotent_reply_unavailable` (documented in
[errors](../docs/errors.md) and [idempotency](../docs/idempotency.md)); no new texts needed rewrites. The
Explorer needed no change. The contract gaps above and the request-body proposals were sent to API-01 as additive,
non-blocking maintenance items (a unique revision identifier for every meaningful contract change; descriptions of
observable behaviour, not implementation; declared replay headers; error details in the schema; machine-readable
conditional rules, availability markers, `Decimal` on decimal-like fields, `ItemWrite.names` keys).

### Acceptance

- **Owner's manual acceptance (2026-12-16):** the owner launched and inspected the running Explorer, including the
  generated request body forms, and accepted the user interface and the M03 implementation. The detailed results
  of individual steps were not reported to API-DEV, so they are not listed here.
- **Not performed as part of this acceptance (as far as reported):** the live DEMO checklist with a real DEMO key
  ([packages/explorer/README.md](../packages/explorer/README.md#live-demo-acceptance-checklist)); saved keys on
  Windows and Linux; PROD use. No automated test uses a real key or server.
- **Automated, at closure:** `npm run check` and `npm run test:e2e` (results below in the commit's CI).
