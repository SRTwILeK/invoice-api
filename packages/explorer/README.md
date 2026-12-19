# EasyInvoice API Explorer

Status: **implemented (API-DEV-M03, accepted)**; the Test Runner page is **implemented (API-DEV-M04, in review)**.
Version `0.1.0-dev`, not released.

A local graphical tool for exploring and manually testing the EasyInvoice public REST API. It runs on your own
computer and opens in your own browser; it is not a hosted service and sends nothing anywhere except to the
EasyInvoice server of the connection you choose. It builds on the [Shared API Core](../core/README.md): every
request is prepared, validated, checked against the DEMO/PROD policy and sent by the Core.

## Start

Requirements: Node.js 22.18 or newer. No Docker, database or remote service.

```bash
npm ci
npm start
```

The Explorer prints its address (by default `http://127.0.0.1:4780/`) and opens it in your browser. Stop it with
Ctrl+C.

| Option | Environment variable | Meaning |
| --- | --- | --- |
| `--port <n>` | `EASYINVOICE_EXPLORER_PORT` | Port on the loopback address (default 4780; `0` picks a free port) |
| `--ipv6` |  | Listen on `::1` instead of `127.0.0.1` |
| `--no-open` | `EASYINVOICE_EXPLORER_NO_OPEN=1` | Do not open the browser |
| `--data-dir <dir>` | `EASYINVOICE_EXPLORER_DATA_DIR` | Where connection profiles are saved |
| `--no-persist` |  | Keep connection profiles in memory only (implies `--no-keychain`) |
| `--no-keychain` |  | Never save API keys; every key is used for the current session only |
| `--candidate-spec <file>` | `EASYINVOICE_CANDIDATE_SPEC` | Offer a local, unpublished candidate specification to the Test Runner (*Candidate* in its contract list). Only its revision reaches the page; runs against it are reported as a candidate |

Options go after `--`: `npm start -- --port 0 --no-open`. When the port is taken, the Explorer says so and suggests
another one; it does not pick a different port silently.

## What it does

| View | Purpose |
| --- | --- |
| **Overview** | A dashboard after an explicit connection test (`GET /me` and `GET /capabilities`): the connection banner (status, server, last check, HTTP status and duration of both calls); API status figures (API version, server and Explorer contract, contract compatibility, platform and company switches, key rate limit, capability count); standalone alerts (failed test with diagnostics, pending legal acceptance, contract mismatch, switches, unreadable sources); company and integration; one searchable, filterable **API capabilities** table with every blocker code, message, feature and warning; key scopes (with the operations that need each); rate limits; DEMO or PROD details. Before a successful test: a setup checklist, never a "connected" claim |
| **Explorer** | Endpoint navigation, Request Builder and Response Inspector in three resizable panels |
| **History** | The requests of this session, in memory: inspect, load into the Request Builder (without sending), clear |
| **Documentation** | The developer documentation of this repository, rendered locally, with the contract revision |
| **Test Runner** | Automated test suites against the active connection (read-only by default; business workflows write to DEMO only, with an opt-in), with live progress, results by suite and a JSON report ([below](#test-runner)) |
| **Settings** | Connections (several; rename, delete, switch), API keys, theme |

### Explorer

- **Endpoint navigation**, generated from the published specification (release or preview): search, grouping by
  tag, method badges, implemented or planned status, required scopes, and (after a connection test) whether the key
  has the scopes and the server offers the capability. Availability on a server is never assumed from the
  specification: before a connection test it is shown as "not checked".
- **Request Builder**: path and query parameters, headers, the request body, `Idempotency-Key` generation,
  required markers, validation feedback against the contract, a preview of the prepared request without
  credentials; Send, Cancel, Reset, Generate code. A custom request (any method and URL on the connection's
  server) is available as well. An operation that requires a body opens on the Body tab; one that needs only
  parameters opens on Parameters; a tab with missing required input or contract findings is marked.
- **Request body form**: generated from the operation's `application/json` schema in the published specification
  (`$ref`s resolved), the same renderer for every operation. Three views of one body: **Form**, **Raw JSON** and
  **Schema** (every field with its documentation). Required fields are always shown; optional fields sit in a
  collapsible section and are sent only when filled. Each field shows whether it is omitted, an empty string,
  `null` or a value; a server default is shown, never filled in. Nested objects are grouped; lists of objects can
  be added, removed and reordered within their limits; dictionaries are edited as key/value rows. Decimal strings
  stay strings, numbers stay numbers. An object's description (where the contract writes conditional rules such as
  "either `contact_id` or an inline buyer") is shown with it; such fields are not marked required, because the
  contract does not say so in machine-readable form. Fields the contract documents as not available are kept
  apart. What the form cannot show faithfully (a choice between structures, a value of the wrong shape, keys the
  schema does not describe) stays as JSON with the reason; a body text that the form would change (duplicate keys,
  over-long numbers, invalid JSON) is kept in Raw JSON with a warning. **Generate sample** fills synthetic values
  from the schema on request only, sends nothing, and does not apply rules that exist only in descriptions.
  Contract findings of the Core's validation appear next to the fields (edited fields at once, all after a send
  attempt) and block a normal send; a server's `validation_failed` details appear next to the fields they name
  until the field is edited, and the full error stays in the Response Inspector. In negative testing mode anything
  can be sent, invalid JSON included (Raw JSON). The body text is exactly what is prepared, previewed, used for
  generated code and sent.
- **Contextual help**: a small `?` next to every documented item (the endpoint, path, query and header
  parameters, the `Idempotency-Key`, the request body and each of its fields, nested ones included, and granted
  scopes on the Overview). Hover, click, tap or keyboard (Enter, Escape) open one shared popover; on a phone it is
  a bottom sheet. Its content comes only from the selected specification (`$ref`s resolved): description, type,
  format, required or optional, default, limits, accepted values, the contract's own example, other constraints,
  deprecation. Where the contract has no description, it says so instead of inventing one. Every body field in
  the form has its own `?`, which adds the rules of the enclosing object and the field's availability.
- **Response Inspector**: status, duration, size, `X-Request-Id`, content type, error code and message, contract
  validation; tabs Response, Raw, Headers, Sent request, Validation; copy and download. It names the outcome:
  local validation failure, refused by the safety policy, authentication failure, network failure or timeout,
  API error, success.
- **Negative testing**: sends deliberately invalid requests (schema violations, invalid JSON, missing key, invalid
  key, key of the other environment). It bypasses request validation only; the transport security and the PROD
  protections stay in force, and negative testing is refused on PROD connections.
- **Example code**: cURL, PHP, Python and JavaScript for the prepared request. The code reads the key from the
  `EASYINVOICE_API_KEY` environment variable; it never contains a key.

### DEMO and PROD

- The environment of the active connection is visible at all times; DEMO is the default for a new connection, and
  a PROD connection shows a permanent red banner.
- A modifying request (POST, PUT, PATCH, DELETE) to PROD opens a confirmation dialog with the connection, the exact
  method, destination, headers and body. Confirming authorises exactly that request: the Core compares a
  fingerprint of the prepared request, so any change needs a new confirmation.
- The Explorer only executes manual requests; nothing is sent automatically (not on startup, not when a history
  entry is loaded), a request is never retried, and there is no DEMO reset.

## Security

- The server listens on the loopback address only (`127.0.0.1` or `::1`). It refuses requests with an unexpected
  `Host` (DNS rebinding) or from another web origin, and every JSON call needs the random session token of the
  current start, which only the Explorer's own page carries. There is no CORS.
- It is not a proxy: it sends API requests only to the server of a configured connection, through the Core's
  policy; other hosts are refused before anything is sent.
- **API keys are held in the memory of the Explorer server**, and never returned to the browser (the page shows
  only the public prefix). They never appear in a file, history, logs, error messages, diagnostics, generated code,
  browser storage or a process's command line.
- **Remember API key on this device** (decision D13, checked by default when available): the key is also saved in
  the operating system's credential store (macOS Keychain, Windows Credential Manager, or a Linux Secret Service
  such as GNOME Keyring or KWallet) under the service name `EasyInvoice API Explorer`, one entry per connection.
  After a restart the connection shows "Saved on this device"; the key is read from the store only when it is first
  needed (Test connection or a request), and a saved key never makes the Explorer connect by itself. Unchecked, the
  key is kept for the session only, and a key saved earlier for that connection is removed.
- A saved key belongs to one connection, server and environment. **Remove saved key** deletes it; deleting the
  connection deletes it; changing the server URL or DEMO/PROD deletes it (renaming keeps it). An entry that does not
  match its connection's server and environment is discarded, never used.
- When the credential store is not available (no Secret Service on Linux, a locked store, an unsupported platform,
  `--no-keychain`), the Explorer says so below the checkbox and works with session-only keys. It never falls back
  to a plaintext file and never reports a key as saved when saving failed.
- Verified on macOS (Keychain). Windows Credential Manager and Linux Secret Service support comes from the library
  and has not yet been tested on those platforms.
- Connection profiles (name, server URL, environment, timeout, and whether a key is saved) are saved without keys
  in `connections.json` in the
  data folder: `~/Library/Application Support/EasyInvoice API Explorer` on macOS, `%APPDATA%\EasyInvoice API
  Explorer` on Windows, `$XDG_CONFIG_HOME/easyinvoice-api-explorer` (or `~/.config/…`) on Linux. Only the theme
  choice is kept in the browser.
- Strict Content-Security-Policy; every script, style, font and image is served locally. No telemetry, analytics
  or remote scripts.
- Binary responses (for example a PDF) are never shown inline or put into reports; they can be downloaded
  explicitly.

### Test Runner

The graphical front of the [API Test Runner](../test-runner/README.md): the same engine, suites, rules and report
as `npm run api:test`.

- **Configuration** (left): the active connection, its server, environment and key status (hint only), the
  specification (release, preview, or the candidate file given at start) and its contract revision; the suites with
  descriptions and test counts, individually selectable, *Read-only* (the default selection) / *Business* / *All* (both, DEMO only) / *None*;
  for a PROD connection, the explicit opt-in to automated reads. The **business workflow** suites (marked *writes,
  DEMO only*) are disabled on a PROD connection; selecting one shows what they create and requires the **DEMO write
  opt-in** checkbox for that run. What they create stays on DEMO: nothing is deleted or reset. Nothing runs until **Run selected tests** is pressed. Switching connection in the
  header switches the target.
- **Execution**: running test (*n of m*), the current suite and test, a progress bar, elapsed time, live
  PASS/FAIL/SKIPPED counts, the pacing wait when the rate limit is near, and **Cancel** (aborts the active request,
  skips the rest; the run is marked cancelled and incomplete). One run at a time. A business run shows its data tag
  and, when it ends, **Created on DEMO**: every resource it created (type, id, number, status, reference).
- **Results**: grouped by suite, failures first in each suite, filter *All / Failed / Passed / Skipped* with counts.
  A row shows status, title and, for FAIL and SKIPPED, the category and reason; expanding it shows expected and
  actual behaviour, verification (by the API, locally, or not verified), the sanitized request, status, content
  type, size, duration, request id, API error code and message, schema result and issues, and what was checked.
  **Open in Request Builder** loads that request (with its real path values, and the body and headers of a write)
  for manual investigation; it is never sent until you press Send (not offered for a candidate run: the Request
  Builder works with the published specifications). **Export JSON report** downloads the run's report (no credentials, no response
  bodies, no text written by the server). The last five runs of the session can be reopened and cleared; nothing is saved to disk.

The server runs the tests (the browser only starts, polls and cancels them), so the API key never reaches the
page. On PROD only known, implemented reads are sent and only with the opt-in; negative tests and business
workflows never run there (the local server refuses them before the engine, the engine and the Core again).

From the command line, `npm run api:test -- --connection "<name>"` uses a connection saved here, with the key you
chose to remember on this device (the OS credential store, the same binding to profile, server and environment).

## Live DEMO acceptance checklist

For the owner, with a real DEMO key; automated tests use only the local mock server.

1. `npm ci && npm start`; the browser opens at `http://127.0.0.1:4780/` and shows Settings. Confirm that nothing was
   requested from the server yet.
2. Add a connection: name, the DEMO server URL, environment **DEMO**. Enter the DEMO key; the page shows only
   `inv_demo_<company>.[REDACTED]`.
3. **Overview → Test connection**: company, integration, API version, contract revision, scopes, capabilities,
   unavailable capabilities with reasons, rate limits and the time of the check are shown.
4. **Explorer → GET /me → Send**: 200, a request id, contract validation "valid". Repeat for `GET /capabilities`.
5. Negative tests on DEMO: "Missing API key" and "Invalid API key" give 401 `unauthorized`; "Key of the other
   environment" (a synthetic placeholder, not a valid key) is rejected as the contract documents: 401
   `unauthorized`, or 403 `environment_mismatch`.
6. **Generate code** for `GET /me`; run the cURL or another sample with `EASYINVOICE_API_KEY` set in your shell.
7. **History**: the requests are listed with status and request id; load one into the builder (nothing is sent);
   clear the history.
8. **Explorer → POST /invoices** (with a test that only creates a DEMO draft): the Body tab opens with the form.
   Fill the buyer and two lines (or use **Generate sample** and edit it), compare **Raw JSON** and the
   **Prepared request**, send, and check that the reply's field errors, if any, appear next to the fields. Try
   `POST /contacts` and `POST /items` the same way.
9. Switch the theme (light, dark, system) and check the layout on a narrow window.
10. Stop with Ctrl+C, start again: the connection is still there and shows "Saved on this device" (if "Remember API
   key on this device" was checked in step 2); **Test connection** works without entering the key again. Then
   **Remove saved key**, restart, and confirm that the key is gone. (A key entered with the box unchecked is gone
   after a restart.)
11. **Test Runner**: see the [Test Runner acceptance steps](../test-runner/README.md#live-demo-acceptance).
12. Optional, only with a PROD key and without a write: add a PROD connection, check the red banner, and test the
    connection (reads only). Do not confirm a PROD write unless it is intended.

## Development

```bash
npm run test:explorer   # server, session, saved keys (mock credential store), code generation, documentation, test runs, UI logic, theme
npm run test:e2e        # real-browser tests: Explorer smoke test and Test Runner page (headless Chrome, Chromium or Edge)
```

`npm run test:e2e` looks for an installed Chrome, Chromium or Edge in the usual places. If yours is elsewhere, set
`EXPLORER_E2E_BROWSER` to the full path of its executable, for example
`EXPLORER_E2E_BROWSER="/path/to/Google Chrome.app/Contents/MacOS/Google Chrome" npm run test:e2e`. The command fails when
no browser is found or no test was executed, and prints the number of executed tests. `EXPLORER_E2E_SCREENSHOTS` names a
folder to save screenshots in.

`EXPLORER_KEYCHAIN_TEST=1 node --test test/keychain.integration.ts` (from this folder) checks saving, restoring and
deleting against the real credential store of the machine, with synthetic keys only; it is not part of `npm test`
or CI and removes every entry it creates.

`node test/mock-api.ts` (from this folder) starts the mock EasyInvoice API used by the tests and prints its address
and synthetic keys, for trying the Explorer without a real server.

Layout: `src/server` (loopback HTTP server, session, profiles, specification views, documentation renderer, code
generation, test runs), `src/ui` (HTML, CSS and TypeScript modules without a framework; the server strips the type annotations
when it serves them), `test`.

## Limitations

- History and test results last for one run of the Explorer and are not saved (by design); so do session-only keys.
- A saved key whose connection was removed while the credential store was unavailable may stay in the store; the
  Explorer never uses it again, and it can be deleted there (`EasyInvoice API Explorer`).
- XML and PDF responses can be downloaded but not previewed.
- The UI is in English only.
- The browser is opened with the platform's default handler; on systems without one, open the printed address.
