# API changelog

Changes of the EasyInvoice public API contract, newest first. Changes of the developer tools in this repository are
in [CHANGELOG.md](../CHANGELOG.md). How versions work: [API versioning](versioning.md).

## Contract revision 2026-12-16, updated source (released 2026-12-16)

The source contract was extended without a new revision identifier; the manifest's source checksum identifies this
version. The owner accepted it on 2026-12-16; the release specification is **released** (which says nothing about
deployment: only a server's `GET /capabilities` does).

- Every idempotent write now lists `idempotent_reply_unavailable`: a repeat of a request completed more than 90 days
  ago whose reply cannot be rebuilt is refused with that code and never run again ([idempotency](idempotency.md)).

**Newly implemented** (`x-status: available`; in the release specification):

- Reads: `GET /company`, `GET /bank-accounts`, `GET /reference-data/{set}`; contacts and items (list and search,
  read, lookup by external reference, items also by SKU); documents of every kind (list and search, read, lookup
  by external reference, related documents); the PDF and the UBL XML of an issued document; a document's payments.
- Master data writes: `POST /contacts` and `POST /items` (create-or-return by external reference: an existing
  reference answers `200` with `X-EasyInvoice-Existing: true` and changes nothing), `PUT /contacts/{id}`,
  `PUT /items/{id}`, and the VIES check `POST /contacts/{id}/vies` (its result carries an `outcome`).
- Drafts: `POST /invoices` for the kinds `invoice`, `quote` and `proforma` (`advance`, `credit_note` and
  `debit_note` answer `422 unsupported_kind`); `POST /invoices/validate`, a dry run that creates nothing and now
  reports `complete` and a `checks[]` list (`passed`, `refused`, `not_evaluated`), with `would_issue` always `null`
  in this revision; `PUT /invoices/{id}` with a **required** `If-Match` (`400 validation_failed` without it,
  `409 version_conflict` when stale); `DELETE /invoices/{id}`.
- Claiming external references for existing contacts, items and documents.
- An optional `Idempotency-Key` on every write of this update ([idempotency](idempotency.md)).

**Not yet**: the draft fields `reference`, `note`, `metadata`, `settle_advances` and the buyer's `email` are refused
when non-empty (`400 validation_failed`, detail `not_available`). A line needs `description`, `quantity` and
`unit_price` only when it names no item (`item_id`, `item_external_ref` or `item_sku`); `quantity` defaults to 1.

**Planned**: 23 operations for issuing, reversals, payment writes, advances, fiscalization, eRačun, asynchronous
operations and reports.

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
