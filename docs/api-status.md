# EasyInvoice API status

The state of the EasyInvoice public REST API as published in this repository. It is updated with every contract
export. **It is not a statement about any particular server**: what a server can do for your key right now is what
its [`GET /capabilities`](capabilities.md) reply says.

Contract revision: **2026-12-16** (OpenAPI 3.1.0, API `v1`), exported on 2026-12-16. Release status of the release
specification: **released** (see [`openapi/manifest.json`](../openapi/manifest.json)). Released means published as
the public contract; it says nothing about deployment or activation on any server.

## Summary

| | Count |
| --- | --- |
| Paths in the contract | 45 |
| Operations in the contract | 54 |
| Implemented (`x-status: available`) | **2** |
| Planned (`x-status: planned`) | 52 |
| Schemas: release specification / preview specification | 9 / 54 |

| Operation | Status | Scopes | Environments |
| --- | --- | --- | --- |
| `GET /me`: the calling key, its company and environment | implemented | none (any valid key) | DEMO, PROD |
| `GET /capabilities`: what this key can do on this server right now, and why not where not | implemented | none (any valid key) | DEMO, PROD |

**Implemented is not the same as available on your server.** Implemented means implemented in the API contract
revision. It does not mean deployed, or switched on for a company: the public API is off by default for every
company and is switched on by the company's administrator. This repository never describes an operation as
available in production on the basis of the contract alone. See [versioning](versioning.md#planned-implemented-released-available).

## Planned operations by family

All planned operations are designed in the contract and will be implemented incrementally. Their shape may still
change before they are implemented. Every operation: [endpoint reference](reference.md).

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
