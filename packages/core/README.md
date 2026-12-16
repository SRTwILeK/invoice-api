# EasyInvoice API Core (`packages/core`)

Status: **implemented** (API-DEV-M02, in review). Not published to npm; used inside this repository by the API
Explorer (M03) and the API Test Runner (M04).

The Core is the one library through which the developer tools talk to and reason about the EasyInvoice public REST
API. It is an API **client**: it contains no server-side business logic, no UI and no CLI, reads no files and opens
no ports. Its input is a published specification from [`openapi/`](../../openapi/) (release or preview) and,
optionally, the [manifest](../../openapi/manifest.json).

Runtime dependencies: Node.js 22.18 or newer (native `fetch`), [`ajv`](https://ajv.js.org/) (JSON Schema 2020-12),
`ajv-formats` and `yaml`.

## Contents

- [Quick example](#quick-example)
- [Connections and credentials](#connections-and-credentials)
- [Operation registry](#operation-registry)
- [Preparing and executing requests](#preparing-and-executing-requests)
- [Execution results](#execution-results)
- [Execution policy](#execution-policy)
- [Validation](#validation)
- [Negative testing](#negative-testing)
- [Identity and capabilities](#identity-and-capabilities)
- [Redaction](#redaction)
- [Test result primitives](#test-result-primitives)
- [What the Core does not do](#what-the-core-does-not-do)

## Quick example

```ts
import { readFileSync } from "node:fs";
import { ApiClient, createConnection, getCapabilities, loadSpecification } from "@easyinvoice/api-core";

const registry = loadSpecification(readFileSync("openapi/openapi.yaml", "utf8"), { type: "release" });
const connection = createConnection(
  { name: "my server", baseUrl: "https://your-easyinvoice-server.example" }, // environment: "demo" by default
  process.env.EASYINVOICE_API_KEY,
);
const client = new ApiClient(connection, { registry });

const result = await client.send({ operationId: "me" }, { mode: "manual" });
if (result.kind === "response") console.log(result.response.status, result.response.body);

const caps = await getCapabilities(client, { mode: "automated" });
if (caps.kind === "ok") console.log(caps.value.restrictions);
```

## Connections and credentials

| Export | Purpose |
| --- | --- |
| `ConnectionProfile` | serializable metadata: `name`, `baseUrl`, `environment` (`demo` default), `timeoutMs` (30 s), `maxResponseBytes` (10 MiB) |
| `createConnection(profile, key?)` | validates the profile and the key; refuses a key whose prefix names the other environment |
| `toProfile(connection)` | the profile without any credential: what may be saved or exported |
| `ApiKey.from(text)` | checks the key shape `inv_<demo|prod>_<company>.<secret>`; the secret is held in module-private memory |

- **DEMO is the default.** PROD must be selected explicitly.
- **Base URL:** `https://` only. `http://` is accepted for loopback hosts only (`localhost`, `127.0.0.0/8`, `::1`),
  so local mock servers work without weakening remote connections. User info, a query, a fragment and an
  `/api/v1/...` path are refused: the Core adds `/api/v1/{environment}` itself.
- **Keys are never persisted.** An `ApiKey` serializes, inspects and stringifies as its hint
  (`inv_demo_<company>.[REDACTED]`); the secret is only read when the Authorization header is built for the request
  being sent.

## Operation registry

`loadSpecification(text | object, { type?, manifest? })` returns an `OperationRegistry`, built dynamically from the
specification (no endpoint is hard-coded):

- `list(filter?)`: filters by `status`, `tag`, `method`, `environment` and free `text`.
- `get(operationId)`.
- `match(method, path)`: literal segments win over templated ones.
- `tags()`.
- `contract`: title, revision, API version, specification type, and the manifest's release status.

Each `OperationInfo` holds:

- `operationId`, `method`, `pathTemplate`, `summary`, `description`, `tags`, `deprecated`.
- `status`: `available` or `planned` in the contract. This is not availability on a server; only `GET /capabilities`
  reports that.
- `environments`, `scopes`, `conditionalScopes`, `accessModels`, `feature`, `errors`.
- `parameters`, with `$ref`s resolved and path-level parameters merged.
- `requestBody`, `responses`.
- `idempotencyKey`: `required`, `optional` or `none`.

Only OpenAPI 3.1 with local `$ref`s is supported, which is what the published specifications are.

## Preparing and executing requests

```ts
const prepared = client.prepare({ operationId: "invoiceGet", pathParams: { id: "1042" } });
const result = await client.execute(prepared, { mode: "manual" }, { signal });
// or: await client.send(input, context, { signal })
```

`RequestInput` names the target in one of three ways:
- `operationId`;
- `method` and `path`, below the environment base;
- `method` and a full `url`: an edited URL.

It also takes `pathParams`, `query` (arrays become repeated parameters), `headers` and `body`. The body is either
`{ json }` or `{ raw, contentType }` with a string or bytes. The remaining options:
- `idempotencyKey`: give a value, or `"auto"`. One is generated when the operation requires it.
- `auth`: negative authentication.
- `timeoutMs`.

A raw request is matched to its operation when the specification has one, so validation, scopes and the policy
apply to it as well.

`PreparedRequest` is the inspectable form. It is frozen and redacted, and safe to show, log or export:
- `method`, the final `url`, `environment`, `operationId`, `operationStatus`, `scopes`;
- `headers`, with Authorization shown as the key hint;
- `body`, `idempotencyKey`, `write`, `negative`, `auth`;
- `validation`;
- `confirmationTarget`: what a person confirms for a PROD write: method, URL and a `fingerprint` (SHA-256 of the
  method, URL, headers, body and authentication mode). A request that differs in anything sent has another
  fingerprint and needs a new confirmation.

The executable form (real headers and body bytes) is kept privately in the Core. The key is added only while
sending, so a redacted value can never be sent. `execute` accepts only objects returned by the same client's
`prepare`; a copied or edited object is refused.

The caller cannot set `Authorization` (in any spelling), `Proxy-Authorization`, `Cookie`, `Host` or transport
headers, also not in negative mode: authentication is the connection's. Negative authentication is requested only
through the explicit `auth` option. An API key in a URL, query or header is refused.

## Execution results

`execute` throws only for programming errors. Every outcome is a value of `ExecutionResult`:

| `kind` | Meaning | Sent? |
| --- | --- | --- |
| `refused` | the local policy stopped it; `refusal.code` says why | no |
| `invalid-request` | the request does not match the contract and negative mode is off | no |
| `transport-error` | `timeout`, `aborted`, `network`, `response_too_large` or `body_read_failed`. For a write, `writeOutcome: "unknown"`: it may have been applied | yes |
| `response` | any HTTP status, 2xx to 5xx | yes |

`ApiResponse` holds:

- `status`, `ok`.
- `headers`: lower-case names, secret headers redacted.
- `contentType`, `durationMs`, `size`.
- `body`: `empty`, `json` (text plus parsed value), `invalid-json`, `text` or `binary` (bytes). Text and JSON are
  redacted for display; contract validation runs on the original content, before redaction.
- `requestId`: from `X-Request-Id`, or the error envelope.
- `error`: the API error envelope, with `code`, `message`, `requestId`, `details` and `requiredScopes`.
- `redirect`: a 3xx is reported with its `Location` and whether it is on the same origin, and never followed.
- `validation`.

Requests are sent exactly once. The Core never retries, and never follows a redirect.

## Diagnostics

`toDiagnostic(result)` turns any `ExecutionResult` into a plain, JSON-safe, credential-free `DiagnosticRecord` for
history, diagnostic reports and exported test reports. A binary response body is never included: it is described
by content type and size (`omitted: true`). Downloading a document is an explicit action on the `ApiResponse`
itself. Long text bodies are cut (default 1 MiB). The PROD confirmation fingerprint is left out.

## Execution policy

The policy (`evaluatePolicy`) runs on the **final method and URL** of the prepared request, immediately before
sending. That makes raw requests, edited URLs and negative mode subject to the same rules. The execution context is
mandatory and has no default mode.

| | DEMO | PROD |
| --- | --- | --- |
| Manual read | sent | sent |
| Manual write | sent | sent only with `prodWriteConfirmation` equal to the request's `confirmationTarget` (method, URL and fingerprint) |
| Automated read | sent | only with `allowProdReads: true`, and only for implemented `GET`/`HEAD` operations of the loaded specification |
| Automated write | sent | **never** |
| Negative testing | sent | refused unless `allowNegativeOnProd: true`; every other PROD rule still applies |

"Write" is every method other than `GET`, `HEAD` and `OPTIONS`.

Also refused, before any connection is opened:

| Code | Reason |
| --- | --- |
| `execution_mode_required` | no `mode` given (an unknown caller) |
| `unsupported_method` | a method outside `GET HEAD OPTIONS POST PUT PATCH DELETE` |
| `foreign_origin` | another scheme, host or port than the connection's, including https→http and http→https changes |
| `ambiguous_url` | a path a lenient server could read differently: encoded `/` or `\`, dot segments, empty segments, control characters, invalid percent encoding, a non-canonical environment segment, or a path outside `<base>/api/v1/{demo|prod}/` |
| `environment_mismatch` | a URL for the other environment (for example, a DEMO connection with an edited `/api/v1/prod/` URL) |
| `missing_api_key` | no key, outside a negative `auth: "missing"` test |
| `operation_planned` | a planned operation, unless `allowPlanned: true` |
| `tls_verification_disabled` | `NODE_TLS_REJECT_UNAUTHORIZED=0` in the process, for a non-loopback server |
| `negative_mode_required` | negative authentication or a negative-prepared request outside a negative context |

TLS certificates are always verified, and the Core offers no way to disable that. Timeouts and the response size
limit are per connection; the timeout can be overridden per request.

## Validation

`ContractValidator` uses Ajv in JSON Schema 2020-12 mode with `ajv-formats`. The whole specification is registered
as one schema document, so local `$ref`s resolve.

- **Requests:** path, query and header parameters, with values coerced from text as on the wire. The body is
  validated against its schema. A missing required part, an unknown query parameter, an unexpected body and a wrong
  content type are all reported.
- **Responses:** the documented response is chosen by exact status, then the `4XX`-style range, then `default`
  (the error envelope). An undocumented status, an undocumented content type and a body where none is documented
  are reported as invalid.
- **Field paths** look like `body.lines[0].quantity`, `query.limit`, `header.Idempotency-Key` and `status`.
- **`not-validated`** comes with a reason when no check was possible: no specification, no matching operation, a
  non-JSON body, or a 3xx response. It is never reported as valid.

## Negative testing

The context `{ negative: true }` sends requests that do not match the contract: invalid bodies, parameters and raw
text. Their validation problems are still reported on the prepared request.

Negative authentication (`auth`) always goes to the connection's own environment:

- `missing`: no Authorization header.
- `invalid`: a fixed, obviously synthetic key of the right environment.
- `environment-mismatch`: a synthetic key of the other environment.

The synthetic keys are placeholders, never real credentials.

Negative mode never relaxes:
- the origin, URL and environment checks;
- TLS verification and the redirect rule;
- redaction;
- the PROD rules.

Negative testing against PROD needs an additional explicit opt-in.

## Identity and capabilities

These helpers go through the generic client, so the policy, validation and redaction all apply:

- `getIdentity(client, context)`: `GET /me`.
- `getCapabilities(client, context)`: `GET /capabilities`.
- `parseIdentity` and `parseCapabilities`: tolerant parsers that leave a missing field `undefined`.
- `capabilityStatus(summary, name)`.

The capabilities summary carries:
- version and contract, company, key and integration, scopes;
- legal state, every capability with availability (`true`, `false` or `null` for unknown), scope and blockers;
- rate limits, the reference lists, DEMO generation and simulation settings;
- `restrictions`: one list of everything that currently blocks something.

Outcomes are `ok`, `api-error` (an HTTP error with its envelope, for example `403 forbidden` with
`requiredScopes`) or `failed` (refused, invalid, transport). A missing scope or an unavailable capability is never
reported as a network or authentication failure.

Future business operations need no new Core code. They become usable through the operation registry once a newer
specification is loaded.

## Redaction

`redactText`, `redactHeaders`, `redactUrl`, `redactValue` and `maskApiKey` are the one redaction mechanism, for
logs, history, reports and generated code. They hide every API-key-shaped string, plus any given exact secret.
`Authorization` becomes the key hint; `Cookie` and `Set-Cookie` are hidden. In URLs, user info and secret-named
query parameters are removed.

Inspection objects, response headers, text and JSON response bodies, error messages and transport-error messages
all pass through it. Binary response bodies are returned as received.

## Test result primitives

The `TestResult` fields are:
- `status`: `PASS`, `FAIL` or `SKIPPED`;
- `expected` and `actual`;
- `durationMs`, `requestId`, `errorCode`;
- `skipReason`: `not-implemented`, `not-released`, `not-available`, `not-verifiable`, `refused-by-policy` or
  `prerequisite-failed`.

`expectStatus` compares a result with an expected status. A request refused by the policy is `SKIPPED`, never
`PASS`. The suites themselves belong to the Test Runner (M04).

## What the Core does not do

- It does not store keys, profiles or history: callers decide where profiles go, and keys stay in memory.
- It does not retry, follow redirects, or reset DEMO data.
- It has no business helpers beyond identity and capabilities, no UI, no CLI and no server.
- It does not decide that an operation is available on a server. `x-status` describes the contract;
  `GET /capabilities` describes the server.
