# API-DEV-M03: API Explorer V1

Status: not started

## Goal

A free, open-source, EasyInvoice-specific graphical API tool that runs locally and opens in the developer's own
browser (decision D01). Not a general-purpose Postman clone: it knows EasyInvoice's environments, scopes,
capabilities, error envelope and idempotency.

## Prerequisites

M02 accepted.

## Scope

### Local server (`packages/explorer/server`)

- `node:http`, no framework; binds to loopback only; random free port or a configured one; prints the URL and opens
  the browser where the platform allows.
- Protection against other web pages: `Host` and `Origin` checks, a random per-start session token required on
  every JSON call, no permissive CORS, strict Content-Security-Policy, no third-party assets.
- Serves the UI and a small JSON interface to the Core; sends API requests only for configured connections.
- Holds keys in memory only; history in memory for the session.

### UI (`packages/explorer/ui`)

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
