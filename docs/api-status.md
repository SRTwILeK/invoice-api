# EasyInvoice API status

The state of the EasyInvoice public REST API as known to this repository. It is updated whenever the contract is
exported again. **It is not a statement about any particular server**: what a server can do for your key right now
is what its `GET /capabilities` reply says.

Last checked: **2026-12-16**, against contract version `2026-12-16` (OpenAPI 3.1.0).

## Summary

| | Count |
| --- | --- |
| Paths in the contract | 45 |
| Operations in the contract | 54 |
| Implemented (`x-status: available`) | **2** |
| Planned (`x-status: planned`) | 52 |

| Operation | Status | Scopes | Environments |
| --- | --- | --- | --- |
| `GET /me`: the calling key, its company and environment | implemented | none (any valid key) | DEMO, PROD |
| `GET /capabilities`: what this key can do on this server right now, and why not where not | implemented | none (any valid key) | DEMO, PROD |

**Production availability is not confirmed.** Implemented means implemented in the API contract and the backend
code; it does not mean deployed or switched on for a company. The public API is off by default for every company
and is enabled by the company's administrator. This repository will not describe an operation as available in
production on the basis of source code alone.

## Planned operations by family

All planned operations are designed in the contract and will be released incrementally. Their shape may still
change before release.

| Family | Planned operations |
| --- | --- |
| Identity | `GET /company`, `GET /bank-accounts` |
| Reference data | `GET /reference-data/{set}` |
| Contacts | list, create, read, update, lookup by external reference, VIES check, claim external reference (7) |
| Items | list, create, read, update, lookup by external reference, lookup by SKU, claim external reference (7) |
| Invoices | list, create draft, validate, create-and-issue, read, update draft, delete draft, lookup by external reference, issue, storno, credit note, debit note, apply credit, related documents, PDF, UBL, claim external reference (17) |
| Payments | list, record, delete (3) |
| Fiscalization | state, retry (2) |
| eRačun | state, send, retry (3) |
| Advances | candidates, list, plan settlement, remove settlement (4) |
| Operations (asynchronous) | list, read, retry (3) |
| Reports | sales, VAT, receivables (3) |

## Contract facts relevant to the tools

- Base path `/api/v1/{environment}/`, environment `demo` or `prod`, no default on the server side.
- Authentication: `Authorization: Bearer inv_<env>_<company>.<secret>`; the key is bound to one company, one
  environment and one integration; the environment in the URL must match the key's.
- Every reply carries `X-Request-Id`; errors use one JSON error envelope with a stable `code`.
- Money, quantities and rates are decimal strings; timestamps are RFC 3339 UTC.
- Rate limits apply per key (default 60 requests per minute) and in aggregate; `429` comes with `Retry-After`.
- DEMO simulates fiscalization and eRačun; it never contacts the tax authority or FINA.
- Writes that claim a number, record a payment or start an external operation require an `Idempotency-Key`.
- Clients must ignore unknown fields in replies.

These facts are documented in full, for external developers, in milestone API-DEV-M01.
