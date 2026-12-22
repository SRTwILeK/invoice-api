# Invoice workflows

> **Status: implemented** in the current contract revision (2026-12-22.r41, released): drafts of every kind,
> validation, issuing and create-and-issue, storno, credit and debit notes, payments, advances and their
> settlement, and margin-scheme documents. Check [`GET /capabilities`](../capabilities.md) for what your server
> offers today.

## Document kinds

| `kind` | Document | Type code (UNTDID 1001) |
| --- | --- | --- |
| `invoice` | invoice | 380 |
| `advance` | advance invoice | 386 |
| `credit_note` | credit note, created from its parent document | 381 |
| `debit_note` | debit note, created from its parent document | 383 |
| `proforma` | pro forma invoice | none |
| `quote` | quote | none |

A full cancellation (storno) of an issued invoice is a new document with type code 384.

## The life of an invoice

```text
draft ──(validate)──> draft ──issue──> issued ──> payments, storno, credit / debit notes
  │                                       │
  └── update, delete                      └── fiscalization and eRačun (asynchronous, see operations)
```

1. **Create a draft**: `POST /invoices` with the kind, the buyer and the lines. Use an
   [external reference](../external-references.md) so a repeat never creates a second draft.
2. **Check it** (optional): `POST /invoices/validate` runs the issue-time checks on a document body without
   creating anything and lists refusals and warnings. In this revision it evaluates only part of the checks:
   `checks[]` marks each as `passed`, `refused` or `not_evaluated`, `complete` says whether all were evaluated, and
   `would_issue` is always `null`.
3. **Change or delete** the draft: `PUT /invoices/{id}` replaces the whole draft and **requires** `If-Match` with
   the draft's `version` (the `ETag` of `GET /invoices/{id}`): without it `400 validation_failed`, with a stale one
   `409 version_conflict`. `DELETE /invoices/{id}` deletes a draft; its external reference stays reserved.
4. **Issue**: `POST /invoices/{id}/issue` with an `Idempotency-Key`. The number is final when `201` is returned. The
   reply contains the issued document and an [operation](../operations.md) for the external steps.

Or create and issue in one request: `POST /invoices/issue` (scopes `invoices.draft.create` and `invoices.issue`,
`Idempotency-Key` required).

### A draft, by example

```json
{
  "kind": "invoice",
  "external_ref": "booking:4711",
  "buyer": { "contact_id": 15 },
  "currency": "EUR",
  "payment_method": "transaction_account",
  "lines": [
    { "description": "Consulting, December", "quantity": "8", "unit": "h", "unit_price": "60.00", "vat_rate": "25" }
  ]
}
```

Amounts, quantities and rates are **decimal strings** (`"60.00"`), never JSON numbers: money has at most two
decimal places, quantities and rates at most four. The buyer is either an existing contact (`contact_id`, whose data
is copied into the document) or given inline.

### Prices excluding or including VAT

`price_basis` says what the unit prices of a document mean:

| `price_basis` | Unit prices | Made by |
| --- | --- | --- |
| `net` | exclude VAT (the default); `unit_price_gross` is `null` on every line | the API and the web application |
| `gross` | include VAT; `unit_price_gross` is the price that counts, `unit_price` is the line's net divided by its quantity | the API (state `price_basis: gross` and `unit_price_gross` on each line) and the web application |

The totals mean the same on both: `net` is the taxable amount, `gross` the amount to pay. A `gross` document's total is
the sum of its lines less the discounts, to the cent: 285.00 at 25 % is 228.00 + 57.00. A line's `discount_amount` is in
the document's own basis.

- `price_basis` and `lines[].unit_price_gross` are accepted by `POST /invoices`, `PUT /invoices/{id}`,
  `POST /invoices/validate` and `POST /invoices/issue`, for an invoice, quote, proforma and advance. `PUT` of a `gross`
  draft must state `price_basis`; without it the reply is `409 price_basis_unsupported`.
- A price in the other basis, or both prices on one line: `422 validation_failed` (`price_basis_mismatch`). Another
  currency than EUR, a margin-scheme line, or a 0 % category other than exempt (`E`), zero-rated (`Z`) or pass-through
  (`N`): `price_basis_currency`, `price_basis_margin`, `price_basis_zero_rate`.
- Corrections keep their parent's basis: the `lines` of a partial credit note and of a debit note of a `gross` document
  state `unit_price_gross`. A net price there is `422 validation_failed` (`price_basis_mismatch`).
- A final invoice of either basis settles advances of either basis.
- **In PROD, for now,** a `gross` document can be stored and validated but not issued: `409 price_basis_unsupported`
  (`details[0].code` `price_basis_not_enabled`), no number used. The same holds for its corrections. DEMO issues them;
  that promises nothing for production. `GET /capabilities` (`reference.price_basis`) tells what your server does.

### Other currencies

`currency` is one of the currencies in `GET /capabilities` (`reference.currencies`). The server chooses the exchange rate:
the company's source (HNB or ECB) at the document's date. A request cannot replace an official rate.

- **Prices:** a stated `unit_price` is in the document's currency. A product's price is converted from EUR with the
  document's rate.
- **Ask first:** `POST /invoices/validate` returns `fx` with the rate and the EUR amounts; `basis` is `official`,
  `indicative` (a quote or proforma) or `none`. The rate is fixed when the document is issued and never changes after that.
- **EUR amounts:** `fx.base_net`, `fx.base_vat` and `fx.base_total`; `base_vat` is the figure on the PDF and in the UBL.
  Use them instead of converting yourself.
- **No rate:** a tax document is refused before it gets a number ([reasons](../errors.md#exchange-rates)). A quote or
  proforma is issued with `fx_warning`.
- **Corrections:** a credit note and a storno keep the rate of the document they correct; a debit note takes the rate of
  its own date. All of them keep the currency of the original.

### Issue checks

Issuing runs the same checks as the EasyInvoice web application, for example: the company's own data is complete,
the buyer's data suffices for the document (tax number, address), each line has a valid KPD classification where
required, the VAT treatment fits the company's VAT status, the company's working hours, and the fiscalization rules.
Each refusal has its own [error code](../errors.md) with `details` naming the fields to fix.

## After issue

| Action | Operation | Scope |
| --- | --- | --- |
| Cancel in full (storno) | `POST /invoices/{id}/storno` | `invoices.storno` |
| Credit note, full or partial | `POST /invoices/{id}/credit-notes` | `invoices.credit_note` |
| Record a credit note as a payment on its parent | `POST /invoices/{id}/apply-credit` | `invoices.credit_note` |
| Debit note (draft) | `POST /invoices/{id}/debit-notes` | `invoices.debit_note` |
| Related documents | `GET /invoices/{id}/related` | `invoices.read` |
| PDF | `GET /invoices/{id}/pdf` | `documents.pdf.read` |
| UBL 2.1 / EN 16931 XML | `GET /invoices/{id}/ubl` | `documents.ubl.read` |

An issued document never changes. Corrections are new documents (storno, credit note, debit note) linked to it. Give every
correction its own `external_ref`: the same one with other content is refused
([repeating a correction](../external-references.md#repeating-a-correction)).

## Payments

| Action | Operation | Scope |
| --- | --- | --- |
| List payments and the paid status | `GET /invoices/{id}/payments` | `payments.read` |
| Record a payment | `POST /invoices/{id}/payments` (`Idempotency-Key` required) | `payments.record` |
| Delete a recorded payment | `DELETE /invoices/{id}/payments/{payment_id}` | `payments.correct` |

Payments are recorded on issued documents only (never on a quote or pro forma), in the document's currency.
Payments created by the system (from credit notes and advances) cannot be deleted through the API.

## Advance invoices

1. Issue an advance invoice (`kind: advance`, scope `advances.create` plus `invoices.issue`).
2. On the final invoice's draft, find what can be settled: `GET /advances/candidates?for={draft_id}`.
3. Plan the settlement: `POST /invoices/{id}/advances` (or `settle_advances` in the draft), scope `advances.settle`.
4. Issue the final invoice; the settlement documents are issued with it.

## Concurrency and repeats

- Use `external_ref` on every create and `Idempotency-Key` on every write. See [idempotency](../idempotency.md).
- Use `If-Match` with the draft's `version` when several processes may edit the same draft
  (`409 version_conflict` otherwise).

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
