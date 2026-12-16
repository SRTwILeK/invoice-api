# API changelog

Changes of the EasyInvoice public API contract, newest first. Changes of the developer tools in this repository are
in [CHANGELOG.md](../CHANGELOG.md). How versions work: [API versioning](versioning.md).

## Contract revision 2026-12-16 (released 2026-12-16)

First public contract revision (API `v1`).

**Implemented** (`x-status: available`; in the release specification):

- `GET /me`: the calling key, its integration, the company and the API version.
- `GET /capabilities`: what the company can do through the key right now, and why not where not.
- Authentication with environment-bound API keys, the DEMO and PROD environments, the error envelope with
  `X-Request-Id`, rate limits.

**Planned** (`x-status: planned`; preview specification only; may change before implementation): 52 operations for
company data, reference data, contacts, items, invoices and their reversals, payments, advances, fiscalization,
eRačun, asynchronous operations and reports. See the [endpoint reference](reference.md).

Release status of the release specification: **released** (accepted by the owner on 2026-12-16; `release.status` in
[`openapi/manifest.json`](../openapi/manifest.json)). Publication of the contract does not mean that an operation is
deployed or enabled on any server; [`GET /capabilities`](capabilities.md) answers that per server and key.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
