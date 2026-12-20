# API changelog

Changes of the EasyInvoice public API contract, newest first. Changes of the developer tools in this repository are
in [CHANGELOG.md](../CHANGELOG.md). How versions work: [API versioning](versioning.md).

## Contract revision 2026-12-20.r27

The owner accepted this revision; the release specification is **released**. There are the same 67 operations, scopes and
fields as in r25. (There is no public r26.) The public API is not commercially activated for any company yet.

**Check your integration, also if you only use EUR:**

- **A VAT category that contradicts the VAT rate is refused**, on a line and on the document, by every write and by
  `POST /invoices/validate`: `422 validation_failed`, one `details` entry per contradiction
  ([codes](errors.md#vat-category-and-rate)). Before, the server silently stored another category. Send `"vat_rate": "0"`
  with `AE`, `E`, `Z`, `K`, `G`, `TM` and `N`, and leave `vat_category` out when you do not know it. A company outside the
  VAT system does the same: no category, or `E` with rate 0; `S` at 0 % is refused there too. A draft you read can be
  sent back as it is.
- **Repeating such a request that an earlier version accepted:** the same `Idempotency-Key` still returns the stored
  reply. The same `external_ref` with a new key is now `422`, although the document exists: read that document and
  **never choose a new reference** ([details](external-references.md#create-once-safely)).
- **`pass_through_refused` replaces `issue_refused`** in the `details` of a `409 conflict` for pass-through (`N`) lines.
  Change your code if it matches the old one.

**Also changed:**

- A final invoice and the settlement stornos of its advances are issued together or not at all. After a refusal no storno
  exists, no number is used, and the draft can be changed and issued again.
- `POST /invoices/validate` also tries the issue and rolls it back: new checks `pass_through` and `issue`, and `numbering`
  can be `passed` or `refused`. No number is reserved. It can wait while another document of the company is being issued.
- A storno or credit note with an `external_ref`, sent while another storno of the same invoice is being processed, gets
  `409 idempotency_in_progress` with `Retry-After`, no longer `409 already_reversed`.

## Contract revision 2026-12-19.r25 (released 2026-12-20)

Accepted by the owner on 2026-12-19 and published together with r27. It includes r24. There are the same 67 operations and
scopes and no new error code.

**Check your integration, also if you only use EUR:**

- **Repeated credit and debit notes are compared.** `POST /invoices/{id}/credit-notes` and `/debit-notes` with an
  `external_ref` that already names a correction answer `200` only for the same content. Another `mode`, `settle_parent`
  or other `lines` are now `409 external_ref_conflict`; before, the reply was `200` with the first document. Use a new
  `external_ref` for every new correction ([rules](external-references.md#repeating-a-correction)).
- **VAT rate of a product line on a correction.** A credit or debit note line by product without `vat_rate` now takes the
  product's own VAT rate, as on an invoice. State `vat_rate` when the corrected document used another one.
- **Currency of a correction.** `PUT` of a credit or debit note draft without `currency` keeps the document's currency;
  another currency is `422 currency_mismatch`.
- **Concurrent requests with one `external_ref`.** One creates the document; the others get `409 idempotency_in_progress`
  and may be sent again with the same `Idempotency-Key` after `Retry-After`.

**Documents in other currencies** ([guide](workflows/invoices.md#other-currencies)):

- **New reply fields:** `Invoice.fx` also has `base_net`, `base_vat` and `base_vat_breakdown`; `POST /invoices/validate`
  returns `fx`, the rate and the EUR amounts the document would be issued with; `IssueResult.fx_warning` marks a quote or
  proforma issued without a rate.
- **Refusals say why there is no rate:** `reason`, `currency`, `source` and `date` in `details`
  ([exchange rates](errors.md#exchange-rates)).
- **`currency` has no fixed default in the specification any more.** Omitted, it is the contact's default currency, else
  the company's. State it when you need a certain currency; a generated client may have sent or assumed `EUR`.
- **Rules now in the contract:** a tax document without an official rate is refused before it gets a number; the price of
  a product is converted from EUR, a stated `unit_price` is in the document's currency.
- **Corrected:** a request repeated with its `external_ref` after the rate changed returns the existing document; the
  draft of a partial credit note states its own EUR total; the UBL of a cross-border document states the VAT in EUR.

## Contract revision 2026-12-19.r23 (released 2026-12-20)

Accepted by the owner on 2026-12-19 and published together with r27. The schemas now describe what the
replies have always sent: no reply changes, and there are the same 67 operations, scopes and error codes as in r22. If you
generate a client from the specification, generate it again: these fields can be `null`.

- **Fields that can be `null`**, with their meaning:
  - `Invoice.advances` (`include=advances`): the document settles no advance;
  - `Invoice.fiscalization` and `Invoice.eracun` (`include=…`): the document has no such record, for example a draft;
  - `PaymentResult.obligations`: not evaluated in this reply, always so in DEMO. It never means that nothing has to be
    reported;
  - `PaymentResult.payment`: only in a repeated reply, when the payment was deleted in the meantime.

  An absent field still means: not requested, or your key lacks the scope.
- **`obligations` has a schema**, `PaymentObligations` (`events` and `summary`).
- **`DELETE /invoices/{id}/payments/{payment_id}`**: the reply's `obligations` field is now documented
  (`PaymentDeleteResult`).

## Contract revision 2026-12-18.r22 (released 2026-12-20)

Accepted by the owner on 2026-12-19 and published together with r27. It adds three fields to items and has
the same 67 operations, scopes and error codes as r21. Requests and replies of items priced excluding VAT work as before.
Which revision a server runs is in its `GET /capabilities` reply (`api.contract`); the public API is not commercially
activated for any company yet.

- **An item's own VAT rate**: `vat_rate`, one of the company's configured rates; `null` means the company's default rate.
- **An item's price basis**: `price_basis` is `net` (the price is `rate`) or `gross` (the price is `unit_price_gross`,
  which includes VAT; `rate` is then the net price the server derives from it). `gross` is refused on a margin-scheme item.
- **Writing items**: `POST /items` and `PUT /items/{id}` accept the three fields; an omitted field stays unchanged.
  `rate` is still required, except on an item priced `gross`. There, a `rate` that differs from the derived net price is
  refused with `400 validation_failed`.

## Contract revision 2026-12-18.r21 (released 2026-12-19)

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
