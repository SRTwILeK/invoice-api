# EasyInvoice API status

The state of the EasyInvoice public REST API as published in this repository. It is updated with every contract
export. **It is not a statement about any particular server**: what a server can do for your key right now is what
its [`GET /capabilities`](capabilities.md) reply says.

Contract revision: **2026-12-16** (OpenAPI 3.1.0, API `v1`), exported from an updated source on 2026-12-16 (new
source checksum in [`openapi/manifest.json`](../openapi/manifest.json); the revision identifier was not changed by
the source). Release status of the release specification: **candidate**: the implemented operations of this update
are not yet accepted by the owner, and the release specification is not released until they are. Released or not,
the status says nothing about deployment or activation on any server.

## Summary

| | Count |
| --- | --- |
| Paths in the contract | 45 |
| Operations in the contract | 54 |
| Implemented (`x-status: available`) | **31** |
| Planned (`x-status: planned`) | 23 |
| Schemas: release specification / preview specification | 49 / 58 |

## Implemented operations

Every implemented operation exists in DEMO and PROD. Scopes: [permissions](permissions.md); details of each
operation: [endpoint reference](reference.md).

| Family | Operations | Scopes |
| --- | --- | --- |
| Identity | `GET /me`, `GET /capabilities` | none (any valid key) |
| Company | `GET /company`, `GET /bank-accounts` | `company.read` |
| Reference data | `GET /reference-data/{set}` | `reference_data.read` |
| Contacts: read | list and search, read, lookup by external reference | `contacts.read` |
| Contacts: write | create (create-or-return by external reference), update, VIES check | `contacts.write` |
| Items: read | list and search, read, lookup by external reference, lookup by SKU | `items.read` |
| Items: write | create (create-or-return by external reference), update | `items.write` |
| Documents: read | list and search, read, lookup by external reference, related documents | `invoices.read` |
| Drafts | create a draft (`invoice`, `quote`, `proforma`), validate (dry run, nothing is created), replace a draft (`If-Match` required), delete a draft | `invoices.draft.create`, `.update`, `.delete` |
| PDF and UBL | the PDF and the UBL XML of an issued document | `documents.pdf.read`, `documents.ubl.read` |
| Payments: read | the payments of a document | `payments.read` |
| External references | claim a reference for an existing contact, item or document | `external_refs.claim` plus the resource's scope |

Not yet in this revision, although the fields or kinds exist in the contract: issuing (a draft never gets a number
through the API yet), the document kinds `advance`, `credit_note` and `debit_note` (`422 unsupported_kind`), and
the draft fields `reference`, `note`, `metadata`, `settle_advances` and the buyer's `email` (a non-empty value is
refused with `400 validation_failed`, detail `not_available`).

**Implemented is not the same as available on your server.** Implemented means implemented in the API contract
revision. It does not mean deployed, or switched on for a company: the public API is off by default for every
company and is switched on by the company's administrator. This repository never describes an operation as
available in production on the basis of the contract alone. See [versioning](versioning.md#planned-implemented-released-available).

## Planned operations by family

Planned operations are designed in the contract and will be implemented incrementally. Their shape may still
change before they are implemented. Every operation: [endpoint reference](reference.md).

| Family | Planned operations |
| --- | --- |
| Invoices | create-and-issue, issue, storno, credit note, debit note, apply credit (6) |
| Payments | record, delete (2) |
| Fiscalization | state, retry (2) |
| eRačun | state, send, retry (3) |
| Advances | candidates, list, plan settlement, remove settlement (4) |
| Operations (asynchronous) | list, read, retry (3) |
| Reports | sales, VAT, receivables (3) |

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
