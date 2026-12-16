# API-DEV-M01: Public documentation and contract

Status: **DONE / ACCEPTED** (accepted by the owner on 2026-12-16 without a further audit; published to `main`).

## Goal

Publish the EasyInvoice API contract safely, as release and preview OpenAPI specifications from one repeatable
export, together with the first complete public developer documentation.

## Prerequisites

- M00 accepted.
- Read access to the backend repository (sibling checkout, default `../invoice`; configurable).
- Owner answers to the open questions below before the first export is **committed**. Work on the export and the
  documentation can begin before that.

## Scope

### 1. Backend contract investigation

- Read the backend contract (`docs/api/openapi.yaml` and the contract documents next to it) at the current
  backend `main` revision. Do not copy the documents.
- List every vendor extension and every description that carries internal content. The 2026-12-16 contract
  (OpenAPI 3.1.0, 45 paths, 54 operations, 2 `available`) contains, among others: references to internal
  documentation paths (about 10), internal class names (about 9), internal decision IDs (3), a migration number (1),
  and the backend-internal extensions `x-milestone`, `x-deferred-routes` and `x-unrouted-scopes`.
- Report contract defects found to the owner for the backend project (API-01); never fix them here.

### 2. Export script (`scripts/`)

- Node.js + TypeScript (or plain ESM JavaScript if that is simpler for a script); minimal dependencies: a YAML
  library and an existing OpenAPI 3.1 validator (candidates: `@readme/openapi-parser`, `@redocly/cli`; choose one and
  record it as a project decision in `docs/decisions.md`).
- Input: the path to the backend contract. Records the backend Git revision; refuses a source file with
  uncommitted changes unless explicitly told otherwise (a published export must name a real revision).
- Output: `openapi/openapi.yaml`, `openapi/openapi.json`, `openapi/openapi-preview.yaml`,
  `openapi/openapi-preview.json`, `openapi/manifest.json`, all from one run (decision D04).
- Release specification: released operations only, and only the components they reach. Preview: all operations
  with `x-status`.
- Keeps the public vendor extensions (`x-status`, `x-environments`, `x-scopes`, `x-conditional-scopes`, `x-errors`,
  `x-feature`, `x-access-models`, `x-scope`); removes or rewrites backend-internal ones (see
  [docs/publication.md](../docs/publication.md#vendor-extensions)).
- Filters internal content (publication rules); **fails** on content it cannot classify.
- Deterministic output: same source revision, same bytes (except the manifest's generation time).
- Validates both specifications and all `$ref`s before writing.
- One command, documented in CONTRIBUTING.md (for example `npm run export:contract -- --source ../invoice`).
- Minimal `package.json` at the repository root (npm workspaces can be added in M02).

### 3. Public developer documentation (`docs/`, CC BY 4.0)

New English text for external developers and AI agents: clear headings, one topic per file, copy-paste-ready
examples, explicit status of every feature (implemented / planned).

Files: `getting-started.md`, `authentication.md` (including API keys and rotation from a client's view),
`permissions.md` (scopes), `environments.md` (DEMO and PROD), `capabilities.md`, `errors.md`, `rate-limits.md`,
`idempotency.md`, `external-references.md`, `operations.md` (asynchronous operations), `workflows/` (invoice,
fiscalization, eRačun: described as planned until implemented), an endpoint reference index generated from or
checked against the release specification, pagination and filtering (as far as the contract defines them),
changelog and migration-guide entry points. Update `docs/api-status.md`.

### 4. Synthetic examples (`examples/`)

cURL, PHP, Python and JavaScript for `GET /me` and `GET /capabilities` against DEMO; key from the environment
variable `EASYINVOICE_API_KEY`; host `app.example.invalid` or a documented placeholder. No real responses: example
replies are written by hand from the schema and validated against it.

### 5. CI (`.github/workflows/`)

On every push and pull request: OpenAPI validation of the committed `openapi/` files, a consistency check of
`manifest.json` against them (operation lists, checksums), a Markdown link check, and a simple content scan for
credential patterns, absolute paths and internal identifiers. Public CI has no access to the private backend, so
it cannot re-run the export itself; that stays a local step until M07 decides otherwise.

## Open questions for the owner (answered 2026-12-16)

Answered by decisions D08 (licence: MIT for the specification), D09 (release rule: `x-status: available`), D10
(`x-milestone` removed) and D11 (documentation URL: the public repository, configurable). See
[docs/decisions.md](../docs/decisions.md). The original questions:

1. **Licence of the published specification files.** The backend contract states `Proprietary`. Options: CC BY 4.0
   (like the documentation), MIT (like the tools), or another licence. This project does not change the backend
   contract; if the backend's `info.license` should change, that is an API-01 change.
2. **Release rule.** Default proposal: the release specification contains exactly the operations the backend
   contract marks `x-status: available`. Alternative: an explicit release list maintained here. Confirm.
3. **Backend milestone extension `x-milestone`.** Remove from the public files (proposal), or publish as a planning
   hint in the preview specification only.
4. **Public documentation URL** to use in links (the API error envelope has a `docs` link field).

## Out of scope

Core, Explorer, Test Runner, documentation website, automated synchronization (M07), changes to the backend.

## Acceptance criteria

- One command produces all five `openapi/` files from a named backend revision; repeated runs give identical output.
- The release specification contains only released operations; the preview contains all, with `x-status`.
- Both validate as OpenAPI 3.1; all `$ref`s resolve.
- No internal content in any published file (scan clean, reviewed diff).
- The documentation set in § 3 exists and matches the release specification.
- Examples run against a DEMO server with a DEMO key supplied by the developer (manual check by the owner, optional).
- CI passes.
- Open questions answered and recorded in `docs/decisions.md`.

## Result

Accepted by the owner on 2026-12-16 and published. The first public OpenAPI contract, the documentation, the examples
and the publication tooling are approved for publication. The release specification's status is `released`
(`openapi/manifest.json`); publication does not mean that any operation is deployed or enabled on a server.

Test results at acceptance: `npm run check` passes: type check; 52 of 52 tests (export against the synthetic
fixture, the published files, the repository content scan, the example replies, and the examples in
JavaScript, Python and PHP against a loopback mock server); contract verification; content scan; link check;
reference check. No request was sent to a real server.

| Deliverable | Where |
| --- | --- |
| Export tool | `scripts/contract/` (`npm run export:contract`), settings `publication.config.json`, public text rules `public-text.json` |
| Verification without the private repository | `npm run verify:contract` |
| Release and preview specifications, manifest | `openapi/` (contract revision 2026-12-16) |
| Public documentation | `docs/` (index: `docs/README.md`), generated endpoint reference `docs/reference.md` |
| Examples | `examples/` (cURL, PHP, Python, JavaScript; synthetic example replies) |
| Tests | `tests/` (synthetic fixture contract; examples against a loopback mock server) |
| Content scan, link check | `npm run check:content`, `npm run check:links` |
| CI | `.github/workflows/ci.yml` (Ubuntu, Windows, macOS; Node.js 22 and 24) |
| Decisions | D08–D12, P01–P05 in `docs/decisions.md` |

Export result: release specification 2 operations, 2 paths, 9 schemas; preview specification 54 operations
(2 available, 52 planned), 45 paths, 54 schemas. Removed: 54 `x-milestone`, `x-deferred-routes`,
`x-unrouted-scopes`; 30 texts rewritten, 1 removed.

Remaining items, as decided at acceptance:

- `Capability.milestone` stays in the public specification as long as it is part of the actual backend reply
  (neutral description; clients must not build on it).
- A configurable documentation URL for the error envelope's `docs` field is an **API-01 responsibility**. Until a
  long-term documentation URL is decided, the public repository is the documentation location (D11).
- Switching on GitHub private vulnerability reporting is a non-blocking repository administration task (D12).
- **Live DEMO acceptance is pending**: the examples and the documentation have not yet been exercised against a real
  DEMO server.
- Source descriptions with internal references (implementation class and function names, internal document paths,
  internal decision identifiers) are rewritten by the export; cleaner public wording in the contract itself would
  reduce the rewrite rules.

Not done in M01: the documentation website (M05), automated synchronisation (M07).
