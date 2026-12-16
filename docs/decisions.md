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
licence under which the OpenAPI specification files are published is an open question for milestone API-DEV-M01:
the backend contract currently states a proprietary licence, and only the owner changes that.

**D06: Public from the start.** Every commit is public. This makes the security and publication rules
([SECURITY.md](../SECURITY.md), [publication.md](publication.md)) mandatory from the first commit, not from the
first release.

**D07: Release early.** Version 0.1.0 must be useful even if the server offers only `GET /me` and
`GET /capabilities`. An unimplemented business endpoint is never a release blocker. New operations become visible
in the Explorer by loading a newer specification, without a new tool release, as long as they fit the supported
contract structure.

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
the reasoning stays findable. None yet.
