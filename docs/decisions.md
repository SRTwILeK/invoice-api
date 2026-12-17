# Decisions

Decisions of the project owner (KRK TODAY d.o.o.) that bind the EasyInvoice Developer Tools (project API-DEV).
An approved decision is not re-opened by a milestone. Changing one takes a new decision with a new ID, recorded
here and referenced from the decision it supersedes.

## Approved owner decisions

| ID | Decision | Status | Date |
| --- | --- | --- | --- |
| D01 | Node.js + TypeScript; the API Explorer is a locally running, browser-based application | APPROVED | 2026-12-16 |
| D02 | One shared API Core for the API Explorer and the API Test Runner | APPROVED | 2026-12-16 |
| D03 | The EasyInvoice backend repository is the only authoritative source of the API contract | APPROVED | 2026-12-16 |
| D04 | Separate release and preview OpenAPI specifications, both generated from the same source | APPROVED | 2026-12-16 |
| D05 | MIT licence for the developer tools; CC BY 4.0 for the public documentation | APPROVED | 2026-12-16 |
| D06 | The `invoice-api` repository is public from the start of development | APPROVED | 2026-12-16 |
| D07 | The first usable release does not wait for the complete EasyInvoice API | APPROVED | 2026-12-16 |
| D08 | Licences: MIT for tools, Core, examples and the public OpenAPI specification; CC BY 4.0 for documentation | APPROVED | 2026-12-16 |
| D09 | Release specification = `x-status: available` operations; preview = available and planned; four lifecycle states | APPROVED | 2026-12-16 |
| D10 | No internal milestone identifiers in the public specification; public vendor extensions kept | APPROVED | 2026-12-16 |
| D11 | Until the first release, the public GitHub repository is the official documentation location, configured in one place | APPROVED | 2026-12-16 |
| D12 | Vulnerability reports through GitHub private vulnerability reporting | APPROVED | 2026-12-16 |
| D13 | The local API Explorer may save API keys persistently in the operating system's credential store; session-only stays available | APPROVED | 2026-12-16 |

### What each decision means in practice

**D01: Node.js + TypeScript, local browser-based Explorer.** One language for Core, Explorer server, Explorer UI
and Test Runner. The Explorer is started on the developer's own machine and opened in their own browser; there is
no hosted Explorer and no desktop shell. No React, Angular, Electron or database unless a later decision
records a demonstrated need.

**D02: Shared API Core.** Transport, authentication, environment handling, request construction, response handling,
OpenAPI processing, schema validation, error handling, diagnostics, credential redaction and test-execution
primitives live once, in `packages/core`. The Core depends on neither the UI nor the CLI. Safety rules (DEMO/PROD,
redirects, redaction, no automatic retry of writes) are enforced in the Core, so no front end can skip them.

**D03: The backend contract is the only authority.** The OpenAPI files in this repository are exports of the
backend contract. They are never edited by hand and never ahead of the backend. A contract problem is fixed in
the backend (project API-01) and exported again. Documentation here explains the contract; it does not extend it.

**D04: Release and preview specifications from one source.** The release specification contains only released
operations; the preview specification may also contain planned ones. Both are produced by the same export run
from the same contract revision, so they can never drift apart. See [publication.md](publication.md).

**D05: Licences.** Code, tools and examples: MIT ([LICENSE](../LICENSE)). Public documentation: CC BY 4.0. The
licence of the published OpenAPI specification, open at M00, is decided by D08.

**D06: Public from the start.** Every commit is public. This makes the security and publication rules
([SECURITY.md](../SECURITY.md), [publication.md](publication.md)) mandatory from the first commit, not from the
first release.

**D07: Release early.** Version 0.1.0 must be useful even if the server offers only `GET /me` and
`GET /capabilities`. An unimplemented business endpoint is never a release blocker. New operations become visible
in the Explorer by loading a newer specification, without a new tool release, as long as they fit the supported
contract structure.

**D08: Licences of every public part.**

| Part | Licence |
| --- | --- |
| API Explorer, API Test Runner, shared API Core | MIT |
| Public OpenAPI specification (`openapi/`) | MIT |
| Integration code examples (`examples/`) | MIT |
| Public developer documentation (`docs/` and other prose) | CC BY 4.0 |
| The private EasyInvoice backend | proprietary (not in this repository) |

The export writes `info.license` (`MIT`, SPDX identifier `MIT`) into both published specifications and names the
documentation's different licence in `info.description`, `externalDocs` and the manifest. The licence statement of
the private source contract is not changed by this project.

**D09: Release and preview specifications.** The release specification contains exactly the operations the current
backend contract marks `x-status: available`; the preview specification contains available and planned operations.
Implementation is not proof of deployment or of activation on a server. The manifest and the documentation
distinguish four states: **Planned** (`x-status: planned`), **Implemented** (`x-status: available`), **Released**
(implemented, in the release specification, with the manifest's `release.status` set to `released` after the
owner accepts the export), **Server-available** (decided at run time by a client from the server's reply and
`GET /capabilities`; never recorded in the repository). See [versioning.md](versioning.md).

**D10: Internal milestone identifiers.** `x-milestone` and every reference to private development milestones are
removed from the public specification. The externally relevant vendor extensions are kept unchanged:
`x-status`, `x-environments`, `x-scopes`, `x-conditional-scopes`, `x-errors`, `x-feature`, `x-access-models`,
`x-scope`. The backend-internal `x-deferred-routes` and `x-unrouted-scopes` are removed as well.

**D11: Documentation URL.** Until the first release, the official documentation location is the public repository,
`https://github.com/SRTwILeK/invoice-api`. It is configured once, as `documentationBaseUrl` in
`scripts/contract/publication.config.json`, and used from there by the export. The long-term documentation URL is a
separate, later decision. The backend's error envelope has a `docs` link field; its URL is the backend's to set
(reported to API-01, not changed here).

**D12: Vulnerability reporting.** GitHub private vulnerability reporting is the accepted channel. SECURITY.md
presents a channel as working only when it actually is: until private reporting is switched on for the repository,
it describes the interim way to make contact without disclosing details.

**D13: Persistent API key storage in the Explorer.** EasyInvoice shows a new API key only once, so an Explorer that
forgets keys on every restart pushes developers to keep them somewhere less safe or to create new ones. The local
Explorer may therefore save a key, when the developer chooses "Remember API key on this device", in the operating
system's credential store (macOS Keychain, Windows Credential Manager, Linux Secret Service). Never in plaintext:
not in the profile file, other configuration files, browser storage, cookies, logs, history, reports, diagnostics,
generated code or process arguments. A saved key is bound to its profile's id, server and environment, is removed
with its profile or when the server or environment changes, is loaded only when needed and never sent to the
browser, and never makes the Explorer connect by itself. Session-only keys remain available, and an unavailable
credential store means session-only operation, never a plaintext fallback. This supersedes the earlier rule that
keys are held for the session only. It concerns only the local Explorer; nothing changes in how EasyInvoice
creates, stores, rotates or revokes keys.

## Standing rules from the project brief

Not separate decisions, but binding on every milestone:

- API-DEV must never block or slow down the backend API development (API-01). It adapts to the backend, never the
  reverse; it reports contract problems, it does not wait for them to be fixed.
- The backend repository is read-only for this project.
- DEMO is the default environment everywhere. PROD rules: see [architecture.md](architecture.md#demo-and-prod-enforcement).
- English is the primary language of code and public documentation.
- Effort is proportional to the real risk. Authentication handling, DEMO/PROD separation and the safety of public
  content are always strict.
- MCP server (project INT-04) and SDKs are separate projects. They may later consume the same public OpenAPI
  specification; no structure is created for them in advance.

## Project decisions

Technical decisions taken inside a milestone (library choices, formats) are recorded here with an ID `P<nn>`, so
the reasoning stays findable.

| ID | Decision | Milestone |
| --- | --- | --- |
| P01 | YAML: the `yaml` package (YAML 1.2 parser and writer, no dependencies) | API-DEV-M01 |
| P02 | OpenAPI validation: `@seriousme/openapi-schema-validator` (official OpenAPI 3.1 JSON Schema, Ajv) | API-DEV-M01 |
| P03 | Tooling scripts in TypeScript, run directly by Node.js type stripping; `tsc --noEmit` for type checking | API-DEV-M01 |
| P04 | Public text rules: internal texts are replaced by reviewed rewrites pinned to the source text's SHA-256 | API-DEV-M01 |
| P05 | The manifest has no generation time and no private commit id, so an export is byte-for-byte repeatable | API-DEV-M01 |
| P06 | npm workspaces (`packages/*`); supported Node.js: 22.18 or newer (LTS 22 and 24 in CI) | API-DEV-M02 |
| P07 | Core OpenAPI processing: `yaml` plus a small registry over the published 3.1 document; validation with Ajv 2020 and `ajv-formats` | API-DEV-M02 |
| P08 | The execution policy judges the final method and URL; ambiguous URLs are refused (deny by default) | API-DEV-M02 |
| P09 | The execution context has no default mode; an unknown caller is refused | API-DEV-M02 |
| P10 | Negative authentication uses fixed synthetic keys and always the connection's own environment | API-DEV-M02 |
| P11 | The Core offers no way to disable TLS verification | API-DEV-M02 |
| P12 | Explorer UI: TypeScript modules served with their types stripped by Node.js; no bundler, no build step | API-DEV-M03 |
| P13 | Explorer documentation view: a small escaping Markdown renderer for the repository's own documents | API-DEV-M03 |
| P14 | Explorer end-to-end test: a minimal Chrome DevTools Protocol driver over Node.js's built-in WebSocket | API-DEV-M03 |
| P15 | Explorer server: fixed default port 4780 with a clear conflict message; session token embedded in the page | API-DEV-M03 |
| P16 | Explorer saved keys: `@napi-rs/keyring` as an optional dependency, one entry per profile, identity-bound | API-DEV-M03 |
| P17 | Explorer body form: a small schema-to-form renderer of its own (no form library); the body text is the only state, the Core's Ajv validation the only validator; structures it cannot represent stay JSON | API-DEV-M03 |
| P18 | Public content scan: tooling gets every rule; intentional fixture text is allowed by exact file/pattern/text entries in `scripts/lib/content-allowlist.json`, never for secrets or paths | API-DEV-M03 |
| P19 | Test Runner V1 sends only `GET` requests (plus negative `GET /me` on DEMO), on every environment; data-modifying tests come with the business suites. *Amended by P22 (owner instruction, 2026-12-17): the business suites came within M04, for the acceptance of the backend's document workflows; the read-only suites keep this rule* | API-DEV-M04 |
| P20 | Test Runner reports keep metadata only (status, content type, size, timing, request id, error code and message, validation findings), never response bodies or values of existing resources (URLs as templates); a run with no PASS and no FAIL is `not-verified` and exits 1 | API-DEV-M04 |
| P21 | The Explorer runs tests in its local server and the page polls the run (400 ms) instead of a push channel: the key never reaches the browser, no new transport is needed | API-DEV-M04 |
| P22 | Business workflow suites write to DEMO only: never in the default selection (`all`), only selected explicitly, only with the DEMO write opt-in for that run (`--allow-demo-writes`, Explorer checkbox); refused on PROD by the CLI, the Explorer's local server, the engine, the run context and the Core. No DEMO reset, no clean-up, no automatic repeat of a write | API-DEV-M04 |
| P23 | Business test data is synthetic and carries a per-run tag (`atr-<UTC time>-<4 random>`) in every external reference, SKU, name and idempotency key, so runs repeat against the same DEMO company; the report lists the created resources (ids, numbers, own references only) | API-DEV-M04 |
| P24 | A contract not yet published is tested from a local candidate file (`--candidate-spec`, Explorer start option), loaded at run time and never committed; reports say `contract.source: "candidate"` and never its path. Tests use the published preview specification with the document operations marked available, not candidate text | API-DEV-M04 |
| P25 | `npm run api:test -- --connection <name>` reads the Explorer's saved connection and remembered key through the Explorer's own session and credential store (an Explorer-side entry injecting a resolver into the CLI), so the runner package does not depend on the Explorer and no second credential path exists | API-DEV-M04 |
| P26 | The business suites follow the backend's candidate revisions as they arrive (owner instruction, 2026-12-17). A rule that only a later revision has is checked only when the loaded contract has it (a schema value, an operation marked available) and is otherwise SKIPPED `not-available`, so one suite set serves every revision without failing an older one for a rule it never had | API-DEV-M04 |

**P01: `yaml`.** The most widely used maintained YAML library for JavaScript, without dependencies; supports YAML
1.1 and 1.2 schemas, which the export uses to make the published YAML mean the same to YAML 1.1 and 1.2 readers
(strings such as `"on"` are quoted).

**P02: `@seriousme/openapi-schema-validator`.** Validates against the official OpenAPI 3.0/3.1/3.2 JSON Schemas with
Ajv, which the Core is going to use anyway (architecture), and has few dependencies. Rejected: `@redocly/cli` (a
large tool chain for one check), `@readme/openapi-parser` (more dependencies for the same check). `$ref` resolution
is additionally checked by the export itself (local references only; a public specification is self-contained).

**P03: TypeScript without a build step.** Node.js runs `.ts` files directly (type stripping, Node.js 22.18 and
newer); only erasable syntax is used. `typescript` is a development dependency for `npm run typecheck`. The packages
of later milestones may still compile with `tsc` where they need emitted JavaScript.

**P04: Public text rules.** `scripts/contract/public-text.json` maps the JSON Pointer of each source text that
carries internal content to a public replacement (or to removal), together with the SHA-256 of the exact source
text it was reviewed against. The export stops when a text with internal content has no rule, when a source text
changed since its rule was reviewed, and when a rule no longer matches any text. Internal content is recognised by
generic patterns (class and function name shapes, internal paths, decision, audit and milestone identifiers), not
by a list of real internal names, which would itself publish them.

**P05: A repeatable manifest.** Without a timestamp and without the private commit id, the same contract revision
and configuration always give identical files, so `npm run export:contract -- --check` can prove that the committed
export matches the source. The manifest identifies the source by its contract revision (`info.version`) and the
SHA-256 of the source file; the private commit id is printed locally by the export and is not published.

**P06: npm workspaces, Node.js 22.18+.** The root `package.json` declares `packages/*` as workspaces, so the Core,
the Explorer and the Test Runner share one lock file and one `npm ci`. The minimum is Node.js 22.18, the first LTS
release that runs TypeScript by type stripping without a flag (P03); CI runs the LTS lines 22 and 24 on Linux,
macOS and Windows.

**P07: OpenAPI processing in the Core.** The published specifications are self-contained OpenAPI 3.1 documents
with local references only (M01), so the Core parses them with `yaml` (P01) and builds its operation registry
directly, without a separate OpenAPI parser or dereferencer. Schemas are validated by Ajv in JSON Schema 2020-12
mode, the dialect of OpenAPI 3.1, with the whole document registered so that `$ref`s resolve in place. Rejected:
`@apidevtools/swagger-parser` and `@readme/openapi-parser` (dereferencing copies schemas and loses the JSON Pointer
of each, which the field paths and the registry use; more dependencies for what a local-reference document does
not need).

**P08: Policy on the final request; ambiguous URLs refused.** The policy is evaluated on the method and URL that
are actually sent, not on the operation the caller named, so edited URLs, raw requests and negative mode cannot
route around it. Because a server, a proxy or a framework may decode or normalise a path more leniently than the
Core, any path that could be read in more than one way (encoded slashes or backslashes, dot segments, empty
segments, control characters, a non-canonical environment segment, a path outside the API base) is refused, and
PROD rules apply to it. Cost: a path parameter that contains `/` cannot be sent; the published contract has none.

**P09: No default execution mode.** Every execution states `manual` or `automated`; a missing or unknown mode is
refused. A default would have to be one of the two, and either default would be wrong for some caller.

**P10: Negative authentication.** `missing`, `invalid` and `environment-mismatch` are explicit request options that
need a negative execution context. They send no key, or a fixed synthetic placeholder key, to the connection's own
environment; a real key is never altered and an environment-mismatch test never addresses the other environment.
Ordinary connections keep the key-shape and key-environment checks.

**P11: TLS verification cannot be disabled.** The Core uses `fetch` with Node.js's certificate verification and
refuses remote requests when the process has disabled it (`NODE_TLS_REJECT_UNAUTHORIZED=0`). Local mock servers
use plain `http://` on a loopback address instead. A per-connection DEMO exception (architecture) is not
implemented; it would need a recorded decision with a concrete need.

**P12: UI TypeScript without a build step.** The Explorer's browser code is written as TypeScript ES modules with
erasable syntax only (P03). The local server strips the type annotations with Node.js's `stripTypeScriptTypes`
when it serves a module (cached per file) and serves it as JavaScript; `tsc --noEmit -p tsconfig.ui.json` type
checks it with the DOM library. The function is marked experimental in Node.js 22 and 24, so `npm start` silences
the experimental warning. Rejected: a bundler (esbuild, Vite: a build step and dependencies for a few dozen
modules), committed compiled JavaScript (two copies of every file to keep in step).

**P13: Own Markdown renderer.** The Documentation view renders this repository's own Markdown files (headings,
lists, tables, code, quotes, links). The renderer escapes all text and emits no raw HTML, rewrites links to
catalog pages into in-app routes and other repository files into links to the public repository, and drops
other schemes. Rejected: `marked` and `markdown-it` with a sanitizer (two dependencies, and HTML passthrough to
disable and audit, for a small, known set of documents).

**P14: CDP end-to-end driver.** The real-browser smoke test launches an installed Chrome, Chromium or Edge in
headless mode and drives it over the Chrome DevTools Protocol with Node.js's built-in `WebSocket` (about 200
lines). Rejected: Playwright and Puppeteer (large downloads of their own browser builds in `npm ci` for every
developer and CI job, for one smoke test). GitHub's hosted runners include Chrome on Linux, macOS and Windows.

**P15: Port and session token.** The Explorer listens on `127.0.0.1:4780` by default, so its address is stable
for bookmarks; `--port 0` picks a free port. A port conflict ends the start with a message naming the likely
cause (an Explorer already running) and the options; the Explorer never silently moves to another port. The
per-start session token is embedded in the served page and required as a header on every JSON call; another web
page cannot read it (no CORS, `Host` and `Origin` checks), and it is never put in a URL or browser storage.

**P16: Saved keys (D13).** `@napi-rs/keyring` (MIT; Node-API bindings of the Rust `keyring` crates) talks to the
macOS Keychain, the Windows Credential Manager and a Linux Secret Service. It is maintained, ships prebuilt binaries
for each platform as optional packages and runs no install script. Rejected: `keytar` (archived, builds or downloads
binaries at install time); shelling out to `security`, `cmdkey` or `secret-tool` (some take the secret as a
command-line argument, visible to other processes); an own encrypted file (a home-made key-management problem). It
is an exact-pinned *optional* dependency of the Explorer, loaded on first use: when it is missing, fails to load
or the store is locked or absent, the Explorer reports saving as unavailable and keeps working with session-only
keys. On Linux the entry is pinned to the Secret Service; the library's kernel-keyring alternative does not survive
a logout and would make "saved" untrue. Its Linux binaries statically link `libdbus` (AFL-2.1 or GPL-2.0-or-later;
the licence texts ship in the package). The Explorer stores one entry per profile (service `EasyInvoice API
Explorer`, account = the profile's random id) holding the key together with the profile id, server URL and
environment it was saved for; a mismatch discards the entry instead of using it. `connections.json` records only
a `keySaved` marker. Saved keys need saved profiles, so `--no-persist` implies `--no-keychain`.
