# API-DEV-M06: Business test suites

Status: not started (incremental; follows the backend API project API-01)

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
