# Roadmap

Project **API-DEV**: EasyInvoice Developer Tools. Each milestone has a task document in [`tasks/`](../tasks/) with
its scope, deliverables and acceptance criteria. A milestone starts on the owner's instruction and ends in REVIEW;
the next one does not start automatically.

## Status

| Milestone | Title | Status | Task |
| --- | --- | --- | --- |
| API-DEV-M00 | Initialization | **DONE** (accepted 2026-12-16) | [M00](../tasks/API-DEV-M00-initialization.md) |
| API-DEV-M01 | Public documentation and contract | **DONE** (accepted 2026-12-16) | [M01](../tasks/API-DEV-M01-documentation-and-contract.md) |
| API-DEV-M02 | Shared API Core | **DONE** (accepted 2026-12-16) | [M02](../tasks/API-DEV-M02-api-core.md) |
| API-DEV-M03 | API Explorer V1 | **DONE / ACCEPTED** (2026-12-16; with contextual help, Overview dashboard, persistent API key storage (D13), schema-driven request body form, content scan of tooling, contract r8 synced and released) | [M03](../tasks/API-DEV-M03-explorer.md) |
| API-DEV-M04 | Test Runner V1 | **REVIEW** (2026-12-16; engine, CLI `npm run api:test`, six read-only suites, JSON report, Explorer Test Runner page. 2026-12-17, owner instruction: the acceptance suite for the backend's document workflows, ten business workflow suites, DEMO only and opt-in, against the unpublished candidate r10 (not accepted); kept in step with the backend's candidate revisions: r11 (advances and settlement), r12 (`paid_status: reversed`), r13 (the document note) and r14 (retry and send of fiscalization and eRačun, informational reports: suites `recovery` and `reports`). r15 (margin-scheme reads: `issuing.margin-scheme-none`, `reports.margin-scheme`). r16 and r17 (margin-scheme writes and their catalogue costs: suite `margin`). r18 (the margin report readable while the margin scheme is off: `reports.margin-scheme`). r14 to r18 were accepted by the owner for development on 2026-12-17, production verification pending. r19 (bank ledger, reconciliation and attendance: suites `bank`, `attendance`, `bank-reconcile`): accepted by the owner for development on 2026-12-17 and **published** in `openapi/` (production verification pending, not commercially activated). r20 (price basis: `issuing.price-basis`): accepted by the owner on 2026-12-18 and **published** on 2026-12-19. r21 (planned webhooks, preview specification only): accepted on 2026-12-19, prepared for publication together with the server release; none of these revisions is published or verified in production. Awaiting the owner's inspection of the graphical Test Runner and the live DEMO run after the backend deployment) | [M04](../tasks/API-DEV-M04-test-runner.md) |
| API-DEV-M05 | Public v0.1.0 release | not started | [M05](../tasks/API-DEV-M05-release-0.1.0.md) |
| API-DEV-M06 | Business test suites | not started (incremental, follows API-01) | [M06](../tasks/API-DEV-M06-business-test-suites.md) |
| API-DEV-M07 | Automated contract synchronization | not started | [M07](../tasks/API-DEV-M07-contract-sync.md) |

## Dependencies

```text
M00 ─► M01 (documentation + contract export)
         └─► M02 (Core) ─┬─► M03 (Explorer) ─┐
                         └─► M04 (Test Runner)┴─► M05 (v0.1.0) ─► M06 (business suites, incremental)
M01 ─────────────────────────────────────────────────────────────► M07 (automation of the M01 export)
```

M03 and M04 both build on M02 and can proceed in parallel. M04's Explorer integration needs M03's UI. M06 advances
with the backend: a business suite is written when its operations are implemented in the contract. The suites for
the backend's document workflow operations (issuing, reversals, payments, operations) were written within M04 on the owner's instruction (2026-12-17); M06 continues
with later backend milestones (for example advances and settlement). M07 can start
any time after M01.

## Milestones in brief

**M00: Initialization.** Repository inspection, project documents, owner decisions, architecture, security and
publication rules, roadmap, task documents. No code.

**M01: Public documentation and contract.** Investigation of the backend contract; the safe publication process;
release and preview OpenAPI in YAML and JSON with a manifest, from one repeatable export; OpenAPI validation; the
public developer documentation; synthetic examples; the licence question for the specification files; CI for
documentation and contract checks.

**M02: Shared API Core.** HTTP client, connections, authentication, DEMO/PROD protections, OpenAPI processing,
JSON Schema validation, diagnostics, response handling, credential redaction, unit tests.

**M03: API Explorer V1.** Local loopback server, professional GUI in the EasyInvoice Adriatic style (light and
dark), connections, Overview, OpenAPI endpoint browser, Request Builder, Response Inspector, negative testing mode,
request history, example code (cURL, PHP, Python, JavaScript). Added during review: contextual parameter
documentation from the specification, and a redesigned Overview dashboard.

**M04: Test Runner V1.** Includes a webhook receiver tester, a webhook guide and example receivers (2026-12-18/19; webhooks themselves are still planned). CLI, shared execution engine, connection / authentication / capabilities / environment
isolation / endpoint smoke / contract validation suites (read-only), PASS/FAIL/SKIPPED reports, JSON export,
Explorer integration; extended with the acceptance suite for the document workflows (business workflows on DEMO only, opt-in).

**M05: Public v0.1.0.** Documentation website, interactive API reference, installation instructions,
cross-platform start, release packaging, public release.

**M06: Business test suites.** Contacts, items, invoices, drafts, payments, advances, fiscalization, eRačun,
external references, idempotency, full invoice workflows, each when the backend implements it.

**M07: Automated contract synchronization.** Automated export, contract change detection, documentation
consistency checks, secret scanning, release validation, GitHub Actions.

## First release (v0.1.0)

v0.1.0 is the first genuinely useful EasyInvoice developer package (decision D07). It is complete when:

- the developer documentation covers getting started, authentication, keys, scopes, DEMO/PROD, errors, rate limits
  and the implemented operations, and explains the planned ones as planned;
- the release and preview specifications are published and validated;
- the Explorer runs on macOS, Windows and Linux, connects to DEMO and PROD with the protections in force, and
  exercises every released operation;
- the Test Runner runs the connection, authentication, capabilities, environment isolation and contract validation
  suites from the CLI and the Explorer, with a JSON report.

It **must work** when the server offers only `GET /me` and `GET /capabilities`. An unimplemented business operation
is never a release blocker. Later operations appear in the Explorer by loading a newer specification, as long as
they fit the supported contract structure ([architecture.md](architecture.md#supported-contract-structure)).

## Out of scope

- The EasyInvoice server API itself (project API-01).
- MCP server (project INT-04) and SDKs. They may later consume the public specification; no structure is created
  for them here.
- Load and performance testing.
- Any automated reset of DEMO environments.
