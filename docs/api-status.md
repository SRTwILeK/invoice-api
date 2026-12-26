# EasyInvoice API status

The state of the EasyInvoice public REST API as published in this repository. It is updated with every contract
export. **It is not a statement about any particular server**: what a server can do for your key right now is what
its [`GET /capabilities`](capabilities.md) reply says.

Contract revision: **2026-12-25.r42** (OpenAPI 3.1.0, API `v1`), exported on 2026-12-26. Release status of the
release specification: **released** (published on the owner's instruction of 2026-12-21 as the revision production
reports). Released
means published as the public contract. It says nothing about deployment or activation on any server: only a
server's `GET /capabilities` does.

**Production status (2026-12-25).** The production release of 2026-12-25 carries this revision. Another server, or a
later release, may run another one: `GET /capabilities` names it in `api.contract`. From this revision
PROD also issues documents whose prices include VAT ([price basis](workflows/invoices.md#prices-excluding-or-including-vat));
which kinds of document issuing accepts is in [`reference.issue_cases`](capabilities.md#what-issuing-accepts). The
public API is not commercially activated for any company yet; it is switched on company by
company, on the owner's authorisation. Do not assume an operation is usable in production until your server's
`GET /capabilities` says so.

## Summary

| | Count |
| --- | --- |
| Paths in the contract | 64 |
| Operations in the contract | 73 |
| Implemented (`x-status: available`) | **73** |
| Planned (`x-status: planned`) | 0 |
| Planned webhooks (preview specification only) | 10 |
| Schemas: release specification / preview specification | 97 / 116 |

## Implemented operations

Every implemented operation exists in DEMO and PROD. Scopes: [permissions](permissions.md); details of each
operation: [endpoint reference](reference.md).

| Family | Operations | Scopes |
| --- | --- | --- |
| Identity | `GET /me`, `GET /capabilities` | none (any valid key) |
| Company | `GET /company`, `GET /bank-accounts` | `company.read` |
| Reference data | `GET /reference-data/{set}`; the places of issue, `GET /numbering/places` | `reference_data.read` |
| Contacts | list and search, read, lookups; create (create-or-return by external reference), update, VIES check | `contacts.read`, `contacts.write` |
| Items | list and search, read, lookups by external reference and SKU; create, update | `items.read`, `items.write` |
| Documents: read | list and search, read, lookup by external reference, related documents, the document lifecycle, PDF, UBL | `invoices.read`, `documents.pdf.read`, `documents.ubl.read` |
| Drafts | create (`invoice`, `advance`, `quote`, `proforma`), validate (dry run), replace (`If-Match`), delete | `invoices.draft.create`, `.update`, `.delete` |
| Issuing | issue a draft, create-and-issue | `invoices.issue` |
| Reversals | storno, full and partial credit notes, debit notes, apply a credit | `invoices.storno`, `invoices.credit_note`, `invoices.debit_note` |
| Payments | list, record, delete | `payments.read`, `payments.record`, `payments.correct` |
| Advances | advance invoices, the candidates of a final invoice, its settlement plan (read, plan, remove) | `advances.read`, `advances.create`, `advances.settle`, `advances.reverse` |
| Fiscalization and eRačun | the state of a document, a manual fiscalization attempt, the eRačun send and retry | `fiscalization.read`, `fiscalization.retry`, `eracun.read`, `eracun.send`, `eracun.retry` |
| Operations | list and read the integration's operations, retry an external step | none beyond the operation's own scopes |
| Reports (company-model keys) | sales, VAT, aged receivables, margin scheme (informational) | `reports.sales.read`, `reports.tax.read`, `reports.receivables.read`, `margin_scheme.read` |
| Exports (company-model keys) | the export formats; check an export; make the file (Synesis eIRA book of issued invoices, UBL 2.1 XML and PDFs of issued documents, CSV, XLSX and PDF reports of the lists and reports) | `exports.run` plus the data source's own scope |
| Margin scheme | a document's margin-scheme record, margin lines and purchase costs on drafts, the cost correction of an issued margin invoice | `margin_scheme.read`, `margin_scheme.write`, `margin_scheme.correct` |
| Bank (company-model keys) | the accounts and transactions of imported bank statements, one transaction with its match candidates; reconcile credits with outgoing invoices (preview, apply, reverse) | `bank.transactions.read`, `bank.reconcile` |
| Attendance (company-model keys) | employees, projects, monthly sheets (read only) | `attendance.read` |
| External references | claim a reference for an existing contact, item or document | `external_refs.claim` plus the resource's scope |

Not in this revision, although the fields exist in the contract: the draft fields `reference` and `metadata` and the
buyer's `email` (a non-empty value is refused with `400 validation_failed`, detail `not_available`).

**Implemented is not the same as available on your server.** Implemented means implemented in the API contract
revision. It does not mean deployed, or switched on for a company: the public API is off by default for every
company and is switched on by the company's administrator. This repository never describes an operation as
available in production on the basis of the contract alone. See [versioning](versioning.md#planned-implemented-released-available).

## Planned

No operation is planned in this revision. [Webhooks](webhooks.md) are planned: their format
is in the `webhooks` section of the [preview specification](../openapi/openapi-preview.yaml), but no server sends them yet. Until then, follow an operation by
polling it ([asynchronous operations](operations.md#following-an-operation)).

## Contract facts in brief

- Base path `/api/v1/{environment}/`, environment `demo` or `prod`, no default ([environments](environments.md)).
- `Authorization: Bearer inv_<env>_<company>.<secret>`; a key belongs to one company, one environment and one
  integration ([authentication](authentication.md)).
- Every reply carries `X-Request-Id`; errors use one JSON envelope with a stable `code` ([errors](errors.md)).
- Money, quantities and rates are decimal strings; timestamps are RFC 3339 in UTC.
- Rate limits per key (60 requests per minute by default) and in aggregate; `429` with `Retry-After`
  ([rate limits](rate-limits.md)).
- DEMO simulates fiscalization and eRačun; it never contacts the tax authority or FINA.
- Clients must ignore unknown fields in replies ([versioning](versioning.md)).

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
