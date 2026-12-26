# API-DEV-M06: Business test suites

Status: not started (incremental; follows the backend API project API-01). The suites listed below were largely written
within M04 on the owner's instruction (2026-12-17); what is still missing is listed under
[Coverage gaps](#coverage-gaps-recorded-2026-12-19).

## Goal

Test suites for the EasyInvoice business workflows, added one by one as the backend implements the operations.
This milestone never waits for the whole API and never blocks the backend.

## Prerequisites

M04 accepted. For each suite: its operations are `x-status: available` in the backend contract and released in this
repository.

## Suites (in the order the backend is expected to deliver them)

| Suite | Covers |
| --- | --- |
| Contacts | list, create, read, update, lookup by external reference |
| Items | list, create, read, update, lookups |
| Drafts | create, validate, update, delete invoice drafts |
| Invoices | issue, create-and-issue, storno, credit and debit notes, PDF / UBL retrieval |
| Payments | record, list, delete |
| Advances | advance invoices and settlement |
| Fiscalization | fiscal state and retry, using DEMO simulation |
| eRačun | delivery state, send, retry, using DEMO simulation |
| External references | uniqueness, conflict (`409`), lookups, claims |
| Idempotency | replay with the same key, conflicting replay, lost-reply recovery |
| Full invoice workflows | end-to-end scenarios combining the above |

## Coverage gaps (recorded 2026-12-19)

Found by the M04 audit. They block neither M04 nor its acceptance; nothing here is implemented yet.

| Gap | Operations or rule | Note |
| --- | --- | --- |
| VIES check of a contact | `POST /contacts/{id}/vies` | asks an external service: the result cannot be fixed in a test |
| Claiming a reference for a contact or an item | `POST /contacts/{id}/external-refs`, `POST /items/{id}/external-refs` | claiming for a document is covered |
| Replacing an item | `PUT /items/{id}` | creating one is covered |
| An item's own VAT rate and price including VAT | `vat_rate`, `price_basis`, `unit_price_gross` on `POST /items` and `PUT /items/{id}` (r22) | the derived `rate` and the refusals; items priced excluding VAT are covered |
| Pass-through lines and the Night unit | `vat_category: N`, the unit on a line (r13) | |
| Documents priced including VAT | `price_basis: gross`, `unit_price_gross` on drafts, validate, issue and corrections; `422 price_basis_mismatch` and the other refusals; `409 price_basis_unsupported` in PROD before r42 (r20, r30, r31, r42) | the API can create such documents since r30; DEMO issues them, PROD from r42 |
| Documents in other currencies | `fx`, `fx_warning`, the rate refusals (r24) | the rate comes from the server and changes daily |
| A correction repeated with other content | `409 external_ref_conflict` on credit and debit notes (r25) | the conflict of an invoice is covered |
| Contradictory VAT category and rate | `TM` at 25 %, `S` at 0 %, `E` without a rate: 422, nothing created; a draft read and sent back is accepted (r27) | |
| Pass-through line on a final invoice with an advance | `409 pass_through_refused`, no settlement storno, the advance can still be settled (r27) | |
| `include=advances` of an invoice | `GET /invoices/{id}`, `GET /invoices/by-ref/{external_ref}` | the settlement plan itself is covered |
| A real webhook delivery | planned webhooks (r21) | possible only when a server sends webhooks |
| Text the PDF cannot print | `unsupported_characters` at issue, the validate check `printable_text`, the inherited warning on corrections (r28) | |
| Margin-scheme documents in DEMO | issue, full settlement, storno and full credit note with simulated fiscalization or eRačun; storno or full credit refused by a margin rule: `422 margin_scheme_refused` (r29) | `margin.domestic-refused` SKIPs where DEMO issues |
| Pass-through line on a final invoice with advances, in DEMO | `N` beside the final's own supplies; an advance never settles the `N` amount (`409 over_settled`) (r32) | |
| Exports | formats, validate, export, partial export, `export_blocked`, `partial_mismatch` (r33, r37); CSV and XLSX of the lists and reports, `filters`, `csv_unrepresentable`, `xlsx_row_limit` (r39); `pdf-documents`, `pdf-report` and the PDF blockers (r40) | `smoke` reads the formats with `exports.run` |
| A line at 0 % without a category | the item's 0 % treatment, the company default, `400 validation_failed` (`required`) (r35) | |
| The place of issue | `GET /numbering/places`, `issuing_device` on drafts, its refusals, the reply fields (r36) | `smoke` reads the places |
| The document lifecycle | `GET /invoices/{id}/lifecycle`, the `include` parts and their scopes, an integration-model key's restricted view, the limits (r41) | `smoke` reads it for a listed document |
| What issuing accepts | `reference.issue_cases`: the 36 cases, agreement with what issue really answers; `422 fiscal_refused` with `fiscal_execution_not_set` (r42) | the refusal needs a company without a fiscalization setting |
| An advance whose money was never received | `409 advance_unpaid`, `cause` and `unpaid` on `advance_exhausted` (r38) | needs an advance taken over from another program |

## Rules

- DEMO only for every suite that writes. Synthetic data, created by the suite itself; a suite never depends on
  data it did not create, never deletes data it did not create, and never resets DEMO.
- A suite whose operations are not available on the server reports `SKIPPED`, never `PASS`.
- Uncertain write outcomes are reported, not retried automatically.
- DEMO simulation headers are used to exercise fiscalization and eRačun outcomes; nothing in a suite can reach a
  real tax authority or FINA (DEMO guarantees it; the suites never run writes on PROD).

## Acceptance criteria (per suite)

- Runs green against a DEMO server where its operations are available; `SKIPPED` where they are not.
- Validates every response against the release specification.
- Documented in `docs/` with what it checks.
