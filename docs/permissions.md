# Permissions and scopes

> **Status:** the permission model is **implemented**: deny by default, scopes on keys, access models, the
> scope-free operations `GET /me` and `GET /capabilities`. Every scope below is **implemented** in the current,
> released contract revision (2026-12-22.r41). Whether its operations are usable on your server is answered by
> [`GET /capabilities`](capabilities.md).

## Scopes

A key holds an explicit list of scopes. The rules:

- **Deny by default.** An operation needs every scope in its `x-scopes` list. A key without scopes can call only
  the scope-free operations.
- **No implication.** `invoices.issue` does not include `invoices.read`; ask for both if you need both.
- **Missing scopes are named.** A refusal is `403 forbidden` with `required_scopes`, listing every scope the key
  lacks.

### Scope-free operations

| Operation | Status |
| --- | --- |
| `GET /me` | implemented |
| `GET /capabilities` | implemented |
| `GET /operations`, `GET /operations/{operation_id}` (only the calling integration's own operations) | implemented |

### Business scopes

| Scope | Grants | Status |
| --- | --- | --- |
| `company.read` | `GET /company`, `GET /bank-accounts` | implemented |
| `reference_data.read` | `GET /reference-data/{set}`, `GET /numbering/places` | implemented |
| `contacts.read` | list, search, read, lookup by external reference | implemented |
| `contacts.write` | create, update, VIES check | implemented |
| `items.read` | list, search, read, lookup by external reference or SKU | implemented |
| `items.write` | create, update | implemented |
| `invoices.read` | list, search, read, related documents, the document lifecycle (`GET /invoices/{id}/lifecycle`; each `include` part needs its own scope), lookup by external reference; drafts included | implemented |
| `invoices.draft.create` | `POST /invoices`, `POST /invoices/validate` | implemented |
| `invoices.draft.update` | `PUT /invoices/{id}` on a draft | implemented |
| `invoices.draft.delete` | `DELETE /invoices/{id}` on a draft | implemented |
| `invoices.issue` | `POST /invoices/{id}/issue`; `POST /invoices/issue` together with `invoices.draft.create`. Includes the fiscalization and eRačun steps that issuing triggers by law | implemented |
| `invoices.storno` | `POST /invoices/{id}/storno` | implemented |
| `invoices.credit_note` | `POST /invoices/{id}/credit-notes`, `POST /invoices/{id}/apply-credit` | implemented |
| `invoices.debit_note` | `POST /invoices/{id}/debit-notes` | implemented |
| `advances.read` | advance candidates, settlement plans | implemented |
| `advances.create` | advance invoices (`kind: advance`) | implemented |
| `advances.settle` | plan and remove settlements on a final draft | implemented |
| `advances.reverse` | storno or credit note of an advance invoice | implemented |
| `documents.pdf.read` | `GET /invoices/{id}/pdf` | implemented |
| `documents.ubl.read` | `GET /invoices/{id}/ubl` | implemented |
| `payments.read` | payments, paid status, outstanding amount | implemented |
| `payments.record` | `POST /invoices/{id}/payments` | implemented |
| `payments.correct` | `DELETE /invoices/{id}/payments/{payment_id}` (payments recorded by users only) | implemented |
| `fiscalization.read` | fiscalization state, JIR, ZKI, QR data | implemented |
| `fiscalization.retry` | `POST /invoices/{id}/fiscalization/retry` | implemented |
| `eracun.read` | eRačun delivery route, submission state, recipient availability | implemented |
| `eracun.send` | `POST /invoices/{id}/eracun/send` | implemented |
| `eracun.retry` | `POST /invoices/{id}/eracun/retry` | implemented |
| `reports.sales.read` | `GET /reports/sales` | implemented |
| `reports.tax.read` | `GET /reports/vat` | implemented |
| `reports.receivables.read` | `GET /reports/receivables` | implemented |
| `exports.run` | `GET /exports/formats`, `GET /exports/formats/{format}`, `POST /exports/validate`, `POST /exports` (company-model keys); the data source's own scope is needed beside it (`invoices.read` for issued documents and the invoice list, `documents.pdf.read` for the PDFs of issued documents; the scope of the list or report for the CSV, XLSX and PDF report sources, see the [API changelog](api-changelog.md#contract-revision-2026-12-21r39-released-2026-12-22)). In no preset: add it to a key explicitly | implemented |
| `margin_scheme.read` | a document's margin-scheme record, `GET /reports/margin-scheme` | implemented |
| `margin_scheme.write` | margin-scheme lines and items, purchase costs on drafts | implemented |
| `margin_scheme.correct` | `POST /invoices/{id}/margin-scheme/costs` (the cost correction of an issued margin invoice) | implemented |
| `bank.transactions.read` | `GET /bank/accounts`, `GET /bank/transactions`, `GET /bank/transactions/{id}` (company-model keys) | implemented |
| `bank.reconcile` | `POST /bank/reconciliations/preview`, `POST /bank/reconciliations`, `POST /bank/allocations/{id}/reverse` (company-model keys) | implemented |
| `attendance.read` | `GET /attendance/employees`, `/projects`, `/sheets`, `/sheets/{id}` (company-model keys) | implemented |
| `external_refs.claim` | `POST /{contacts,items,invoices}/{id}/external-refs`, together with the resource's own scope | implemented |

The [capabilities](capabilities.md) reply can also list scopes reserved for future operation families. They have no
operation yet.

**Side effects belong to the scope.** Issuing a consumer invoice of a company that fiscalizes directly *does*
fiscalize it, and issuing a business invoice records its eRačun delivery, exactly as issuing in the web application
does: that is the law for the company, not an option of the key. The capabilities reply tells you beforehand what
an issue will trigger.

## Conditional scopes

Some operations need more scopes depending on the request or the document they act on. The specification declares
these as `x-conditional-scopes`; a missing one is refused with `403 forbidden` and `required_scopes`, like any
other scope.

| Operation | Condition | Additional scope |
| --- | --- | --- |
| `POST /invoices`, `POST /invoices/validate`, `POST /invoices/issue` | `kind: advance` | `advances.create` |
| the same | `settle_advances` present | `advances.settle` |
| `PUT /invoices/{id}`, `DELETE /invoices/{id}`, `POST /invoices/{id}/issue` | the draft is an advance, credit note or debit note | `advances.create`, `invoices.credit_note` or `invoices.debit_note` |
| `POST /invoices/{id}/issue` | the draft has planned advance settlements | `advances.settle` |
| `POST /invoices/{id}/storno`, `POST /invoices/{id}/credit-notes` | the target is an advance invoice | `advances.reverse` |
| `GET /invoices/{id}?include=…` | each included part | `payments.read`, `fiscalization.read`, `eracun.read`, `advances.read`, `invoices.read` |
| `POST /operations/{operation_id}/retry` | the step being retried | `fiscalization.retry` or `eracun.retry` |

Credit and debit notes are created only through their parent document's routes; `POST /invoices` with
`kind: credit_note` or `debit_note` is refused with `422 unsupported_kind`. An `include` the key may not see is
refused, never silently dropped.

## Field visibility

Some fields of a document belong to another scope. Without that scope, the field is **left out** of the reply (not
set to `null`). The specification marks such properties with `x-scope`.

| Field | Needs |
| --- | --- |
| `payment`, `payments` | `payments.read` |
| `fiscalization` | `fiscalization.read` |
| `eracun` | `eracun.read` |
| `advances` | `advances.read` |
| `links.pdf`, `links.ubl` | `documents.pdf.read`, `documents.ubl.read` |

## Access models

Every key has an access model:

| Model | Documents, payments, operations | Contacts and items |
| --- | --- | --- |
| `company` | everything the scopes allow, company-wide | everything the scopes allow |
| `integration` | only what this integration created or claimed, and the documents derived from them (storno, credit and debit notes, finals, settlements) | read company-wide; write only what this integration created |

For an `integration` key, a document it does not own answers `404 not_found`, the same as a document that does not
exist, so the key learns nothing about other integrations' data. The same filter applies to lookups by external
reference, related documents, advance candidates and the operations list. Reports (`GET /reports/*`) are allowed
only for `company` keys (`x-access-models: [company]`).

### Restrictions

A key can be limited further. The restriction available is `document_kinds`: the document kinds the key may
create or issue. A restriction the server cannot enforce yet is refused when the key is saved, never silently
accepted.

## The full check

An operation runs only when every check passes: the platform and company API switches, the key, the environment,
the IP allowlists, the integration, the company state, the rate limits, the route's feature, the scopes, the
acceptance of the current terms (writes only), object ownership and restrictions, the capability's availability for
the company, and finally the operation's own validation. See [authentication](authentication.md#how-a-request-is-checked)
for the order and the error codes.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
