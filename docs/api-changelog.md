# API changelog

Changes of the EasyInvoice public API contract, newest first. Changes of the developer tools in this repository are
in [CHANGELOG.md](../CHANGELOG.md). How versions work: [API versioning](versioning.md).

## Contract revision 2026-12-25.r42

The revision of the production release of 2026-12-25 (by its deployment check), published on the owner's instruction;
the release specification is **released**. 73 operations as in r41; no new operation or scope, and no field, scope or
error code removed.

- **New: what issuing accepts.** `GET /capabilities` has `reference.issue_cases`: 36 cases (buyer × document × lines), each
  with `allowed` and `refusal`, the code a refused issue answers in `error.details[0].code`. Computed on every call by the
  rules that refuse a document; `null` when it cannot be read (`issue` in `sources_unavailable`)
  ([guide](capabilities.md#what-issuing-accepts)). The warnings of `invoices.issue`, `advances.create`, `advances.settle`
  and `margin_scheme.write` come from the same cases.
- **New refusal of issuing.** A company that must fiscalize and has not set who does it cannot issue an invoice, a storno
  or a credit note to a private buyer: `422 fiscal_refused`, `details[0].code` `fiscal_execution_not_set`; no number is
  used. Before, the document was issued and its operation stayed `attention_required` (fiscalization step
  `not_configured`); documents issued that way keep that state.
- **PROD issues documents with prices including VAT.** `reference.price_basis.issue` lists `gross` there too, and
  `409 price_basis_unsupported` with `price_basis_not_enabled` is no longer answered while it does.
- **PROD issues margin-scheme documents to consumers** of a company with direct fiscalization: an invoice, its full storno,
  an advance, and the final invoice that settles it in full. Other shapes stay refused (`422 margin_scheme_refused`).

## Contract revision 2026-12-22.r41 (released 2026-12-22)

The revision of the production release of 2026-12-22 (by its deployment check), published on the owner's instruction;
the release specification was **released** on 2026-12-22. It includes r40, described below. 73 operations (one new); no new scope.

**New: the document lifecycle.** `GET /invoices/{id}/lifecycle` (`invoices.read`) returns every document linked to the
document through its stored links (a proforma converted into an invoice, an advance settled on a final with its
settlement storno, stornos, credit and debit notes), the same group from any member, with `links`, `counts` and
`completeness`. At most 200 documents and 25 levels (`completeness.truncated`). Only stored links count: nothing is
inferred from names, amounts or dates, so a new invoice issued after a storno is not linked. Read only.

- **Optional parts** by `include`, each behind its own scope: `payments` (`payments.read`), `advances` (`advances.read`),
  `fiscalization` (`fiscalization.read`), `eracun` (`eracun.read`), `events` (`invoices.read`; each event family also
  needs its part). An `include` value without its scope is refused with `403 forbidden` and `required_scopes`, never
  dropped.
- **Integration-model keys** walk only their own documents: an unowned start document is `404 not_found`, unowned
  members are neither returned nor walked through, and `completeness.restricted` is always `true`.
- **Events** are recorded facts (`source: recorded`) or facts read from a document's present state (`source: derived`);
  times are UTC, or a day alone in `occurred_on`. Event ids are opaque and stable. eRačun `accepted` is FINA's
  acceptance, not the delivery to the recipient. DEMO's simulated steps are states with `simulated: true`, without events.
- **Limits:** at most 1,000 payment rows and 1,000 events (the newest; `limited`), and advance figures only up to 50
  advances.
- Unchanged: `GET /invoices/{id}/related`, `include=related` and every existing reply.

## Contract revision 2026-12-22.r40 (not released on its own; part of r41)

**New: PDFs through the export operations.** No new operation or scope.

- `pdf-documents` of the new data source `issued_documents` (`documents.pdf.read`): each issued document's own PDF, the
  one `GET /invoices/{id}/pdf` gives. One document in `ids` is that PDF (`application/pdf`); several documents or a period
  are one ZIP (`application/zip`), each document once, a repeated file name numbered; at most 5000 documents. Setting
  `language`: `document` (the document's first language) or one of its languages.
- `pdf-report` of `invoice_list`, `vat_overview`, `margin_calculation`, `receivables` and `kpd_revenue`, each behind its
  source's scope: the PDF report the list prints, from the same rows as its CSV and XLSX (settings `language`,
  `date_format`; headers `X-Export-Rows`, `X-Export-Sheets`).
- New blockers: `pdf_imported_api` (the API hands over no imported original), `pdf_language`, `pdf_not_issued`,
  `pdf_missing`, `pdf_corrupt`, `pdf_unavailable`, `report_unavailable`.
- Unchanged: every earlier format and source, and `GET /invoices/{id}/pdf` on the wire.

## Contract revision 2026-12-21.r39 (released 2026-12-22)

The revision of the production release of 2026-12-21 (by its deployment check), published on the owner's instruction;
the release specification was **released** on 2026-12-22. It includes r38 and, with it, r28 to r37, described in the next section. No
new operation, scope or required field: 72 operations as in r38.

**New: CSV and XLSX of the lists and reports.** The export operations (`GET /exports/formats`, `POST /exports/validate`,
`POST /exports`) gain the formats `csv` and `xlsx`, each for its own data source, behind the scope of the data it shows:

| Data source | Scope beside `exports.run` |
| --- | --- |
| `invoice_list` (the issued documents of a period) | `invoices.read` |
| `vat_overview` | `reports.tax.read` |
| `margin_report`, `margin_calculation` (XLSX only; `ids` names its margin invoices) | `margin_scheme.read` |
| `statistics_summary`, `kpd_revenue` | `reports.sales.read` |
| `receivables` | `reports.receivables.read` |
| `bank_entries` | `bank.transactions.read` |
| `items` | `items.read` |
| `contacts` | `contacts.read` |

- The file is the web list's own download: the same columns, order, types, words in the export language and file name.
- CSV settings: `language`, `date_format`, `separator` (comma, semicolon, tab), `decimal`, `encoding` (`utf-8-bom`, the
  default, `utf-8`, `windows-1250`), `header`. XLSX settings: `language`, `date_format`. The company's defaults apply.
- New request field `filters` (the list's own filters); `period` also takes `as_of`. `ids` is accepted only for
  `margin_calculation`.
- New report fields `rows` and `sheets`; **`documents` is `null` for a table**, so allow `null` there if you read it.
  New headers `X-Export-Rows` and `X-Export-Sheets`; `X-Export-Records` counts a table's data rows.
- New blockers `csv_unrepresentable` (Windows-1250 cannot hold a character) and `xlsx_row_limit` (a sheet past
  1 048 575 data rows); new warning `csv_decimal_separator`. A filter or period the list refuses is
  `422 invalid_selection`.
- Unchanged: the eIRA and UBL formats of issued documents.

## Contract revision 2026-12-21.r38 (published together with r39)

The revision of the production release of 2026-12-21 before r39, accepted by the owner and published together with r39.
It includes r28 to r37, described below; r34 was never released. The contract now has 72 operations (five new) and one new scope,
`exports.run`. The public API is not commercially activated for any company yet.

**Check your integration:**

- **An advance whose money was never received is not settled.** Settling it is refused with `409 advance_unpaid`
  (`remaining` `0.00`, `unpaid`); record the payment first. Only an advance taken over from another program can be in
  that state. `advance_exhausted` gains the optional fields `cause` (`used_up` or `insufficient`) and `unpaid`; its
  code, status and `remaining` are unchanged. Affected: `POST /invoices`, `POST /invoices/validate` and
  `POST /invoices/issue` with `settle_advances`, `POST /invoices/{id}/advances` and `POST /invoices/{id}/issue`.
- **Text the PDF cannot print is refused at issue (r28).** `POST /invoices/{id}/issue` and `POST /invoices/issue`
  answer `422 validation_failed` with one `details` entry per field, code `unsupported_characters`, and issue nothing.
  Before, the PDF showed "?". Latin, Greek, Cyrillic, Armenian and Georgian letters and the common signs are supported;
  a tab or a line break is allowed. Fix the named field and send the request again with a new `Idempotency-Key`.
  `POST /invoices/validate` has the new check `printable_text`. A storno, a credit note and the settlement storno of an
  advance are still issued when they keep such a text of the corrected document; the reply's `warnings` then has
  `unsupported_characters_inherited`.
- **A line at 0 % needs its VAT category (r35).** A line that picks an item at a 0 % rate takes the item's own 0 %
  treatment (`Item.vat_default`: `E`, `Z`, `AE`, `K` or `G`), else the company's default. With neither, and no
  `vat_category` on the line, the request is `400 validation_failed` (`lines[i].vat_category` `required`); before, a
  reverse charge was assumed. `vat_default` with a 0 % treatment is written only with `vat_rate` `"0"`.
- **Margin-scheme refusals of a storno or full credit note (r29)** answer `422 margin_scheme_refused` with the reason
  in `details[0].code`, as documented; before, `409 conflict` with `issue_refused`. Nothing is issued either way.

**New:**

- **Prices including VAT (r30, r31).** `price_basis` (`net`, the default, or `gross`) and `lines[].unit_price_gross` on
  `POST /invoices`, `PUT /invoices/{id}`, `/invoices/validate` and `/invoices/issue`, for an invoice, quote, proforma and
  advance, and on the lines of partial credit notes and debit notes of a `gross` document. **PROD does not issue such
  documents before r42** (`409 price_basis_unsupported`, `price_basis_not_enabled`); DEMO issues them
  ([guide](workflows/invoices.md#prices-excluding-or-including-vat)). Requests without `price_basis` work as before.
- **The place of issue (r36).** `GET /numbering/places` (scope `reference_data.read`) lists the business premises and
  issuing devices. `issuing_device` on a draft of an invoice or advance chooses one; omitted, the company default
  applies. `POST /invoices/{id}/issue` and the corrections take no `issuing_device`: naming it, even as `null`, is
  `422 validation_failed` (`not_applicable`). New reply fields `issuing_device`, `premises_code`, `device_code`,
  `sequence_mode`; new errors `issuing_device_unknown` (422), `issuing_device_inactive` (409), `mode_n_fiscal` (409).
- **Exports (r33, r37).** `GET /exports/formats`, `GET /exports/formats/{format}`, `POST /exports/validate` and
  `POST /exports` make files for other programs: the Synesis eIRA book of issued invoices and the UBL 2.1 XML of issued
  documents. Company-model keys; the new scope `exports.run` is in no preset, so no existing key gains it, and the data
  source's own scope (`invoices.read`) is needed beside it. A blocked export is `422 export_blocked` with the whole
  report; a partial export names the excluded documents. It creates no business record and needs no Idempotency-Key.
  It is a file for another program, never a sending to FINA or any authority. `GET /invoices/{id}/ubl` gives the same
  bytes as before.
- **In DEMO only:** margin-scheme documents can be issued end to end with simulated fiscalization or eRačun (r29), and
  a final invoice that settles advances may carry a pass-through (`N`) line such as the tourist tax (r32). PROD still
  refuses both. An advance never settles a pass-through amount, in both environments (`409 over_settled`).
- Exempt (`E`) and zero-rated (`Z`) lines are accepted on a document whose prices include VAT (r35).

## Contract revision 2026-12-20.r27 (released 2026-12-20)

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
