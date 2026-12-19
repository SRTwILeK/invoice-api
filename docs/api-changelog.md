# API changelog

Changes of the EasyInvoice public API contract, newest first. Changes of the developer tools in this repository are
in [CHANGELOG.md](../CHANGELOG.md). How versions work: [API versioning](versioning.md).

## Contract revision 2026-12-18.r21

Accepted by the owner on 2026-12-19; the release specification is **released**. It has the same 67 operations as r20,
unchanged: an integration has nothing to adapt. Production verification is pending, and the public API is not commercially
activated for any company yet.

- **Planned: webhooks.** The preview specification has a `webhooks` section with nine business events and `webhook.test`,
  all `x-status: planned`: signed requests, and a required acknowledgement with the agreed codes. No server sends them
  yet, and they stay switched off until they are activated. Prepare a receiver with the [guide](webhooks.md), the
  [event list](webhook-events.md) and the [examples](../examples/webhooks/README.md).

## Contract revision 2026-12-18.r20 (released 2026-12-19)

The owner accepted this revision on 2026-12-18; the release specification is **released**. It adds fields and one
error code to revision r19 and has no new operation. Production verification is pending, and the public API is not
commercially activated for any company yet.

- **Price basis of a document**: `Invoice.price_basis` is `net` (unit prices exclude VAT) or `gross` (unit prices
  include VAT). `InvoiceLine.unit_price_gross` is the unit price including VAT on a line of a `gross` document and
  `null` on every other line. The API itself writes `net` documents only; a `gross` document is made in the web
  application.
- **New error `409 price_basis_unsupported`**: replacing a `gross` draft, planning its advances, a partial credit note
  with `lines` and a debit note for a `gross` document are refused. In PROD, issuing a `gross` document, its storno
  and its full credit note are refused too for now (`details[0].code` `price_basis_not_enabled`); DEMO issues them.
- Requests and replies of `net` documents are otherwise unchanged.

Details: [prices excluding or including VAT](workflows/invoices.md#prices-excluding-or-including-vat).

## Contract revision 2026-12-17.r19 (released 2026-12-17)

The owner accepted this revision for development on 2026-12-17; the release specification is **released**.
**Production status:** production verification is pending, the bank and attendance operations are not yet
deployed to production, and the public API is not commercially activated for any company yet (it is switched on
company by company). Only a server's [`GET /capabilities`](capabilities.md) says what is usable there.

**Newly implemented** (`x-status: available`; every operation of the contract is now implemented):

- Issuing: `POST /invoices/{id}/issue` and create-and-issue `POST /invoices/issue`, each `201` with the document
  and an `operation` describing the fiscalization and eRačun steps ([asynchronous operations](operations.md)).
- Reversals: storno, full and partial credit notes, debit notes, apply a credit.
- Payments: record (`POST /invoices/{id}/payments`, also by external reference) and delete.
- Advances: the kind `advance` (type 386), the advance candidates of a final invoice, its settlement plan (read,
  plan, remove), `settle_advances[]` on create, create-and-issue and validate, and the settlement stornos a final
  invoice's issue makes.
- Fiscalization and eRačun: the state of a document, one manual fiscalization attempt, the eRačun send and retry
  (each `202` with the operation); operations: list, read and retry of an external step.
- DEMO simulation of the tax authority and FINA with the `X-EasyInvoice-Simulate` header
  ([environments](environments.md#simulated-external-services-in-demo)).
- Informational reports (company-model keys): sales, VAT (one period, at most 366 days), aged receivables and the
  margin-scheme report.
- Margin scheme: margin-scheme (`TM`) lines and items, purchase costs `margin_costs[]` on drafts (a catalogue
  cost pre-fills an estimated cost row when none is named), the draft's margin preview, the margin-scheme record of
  a document and the cost correction of an issued margin invoice; error `margin_scheme_refused`. The margin report
  stays readable while the `margin_scheme` feature is off.
- Bank (company-model keys, feature `bank`): the accounts and transactions of imported bank statements, one
  transaction with its outgoing-invoice match candidates, and the reconciliation of bank credits with outgoing
  invoices: a preview with a token, the apply with that token and an `Idempotency-Key`, the reversal of an
  allocation; error `reconciliation_refused`.
- Attendance (company-model keys, feature `attendance`): employees, projects and monthly sheets, read only.
- Drafts: the document `note`; pass-through lines (`vat_category: N`); the Night unit.
- `paid_status: reversed` for a fully stornoed original and its storno.

**Not yet**: the draft fields `reference` and `metadata` and the buyer's `email` are refused when non-empty
(`400 validation_failed`, detail `not_available`). **Planned**: webhooks (`operation.state_changed`); follow an
operation by polling `GET /operations/{operation_id}`.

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
