# Permissions and scopes

> **Status:** the permission model is **implemented**: deny by default, scopes on keys, access models, the
> scope-free operations `GET /me` and `GET /capabilities`. Every **business scope below is planned**: the
> operations it grants are not implemented yet. A key can already hold these scopes; they take effect when the
> operations arrive.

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
| `GET /operations`, `GET /operations/{operation_id}` (only the calling integration's own operations) | planned |

### Business scopes (all planned)

| Scope | Grants |
| --- | --- |
| `company.read` | `GET /company`, `GET /bank-accounts` |
| `reference_data.read` | `GET /reference-data/{set}` |
| `contacts.read` | list, search, read, lookup by external reference |
| `contacts.write` | create, update, VIES check |
| `items.read` | list, search, read, lookup by external reference or SKU |
| `items.write` | create, update |
| `invoices.read` | list, search, read, related documents, lookup by external reference; drafts included |
| `invoices.draft.create` | `POST /invoices`, `POST /invoices/validate` |
| `invoices.draft.update` | `PUT /invoices/{id}` on a draft |
| `invoices.draft.delete` | `DELETE /invoices/{id}` on a draft |
| `invoices.issue` | `POST /invoices/{id}/issue`; `POST /invoices/issue` together with `invoices.draft.create`. Includes the fiscalization and eRačun steps that issuing triggers by law |
| `invoices.storno` | `POST /invoices/{id}/storno` |
| `invoices.credit_note` | `POST /invoices/{id}/credit-notes`, `POST /invoices/{id}/apply-credit` |
| `invoices.debit_note` | `POST /invoices/{id}/debit-notes` |
| `advances.read` | advance candidates, settlement plans |
| `advances.create` | advance invoices (`kind: advance`) |
| `advances.settle` | plan and remove settlements on a final draft |
| `advances.reverse` | storno or credit note of an advance invoice |
| `documents.pdf.read` | `GET /invoices/{id}/pdf` |
| `documents.ubl.read` | `GET /invoices/{id}/ubl` |
| `payments.read` | payments, paid status, outstanding amount |
| `payments.record` | `POST /invoices/{id}/payments` |
| `payments.correct` | `DELETE /invoices/{id}/payments/{payment_id}` (payments recorded by users only) |
| `fiscalization.read` | fiscalization state, JIR, ZKI, QR data |
| `fiscalization.retry` | `POST /invoices/{id}/fiscalization/retry` |
| `eracun.read` | eRačun delivery route, submission state, recipient availability |
| `eracun.send` | `POST /invoices/{id}/eracun/send` |
| `eracun.retry` | `POST /invoices/{id}/eracun/retry` |
| `reports.sales.read` | `GET /reports/sales` |
| `reports.tax.read` | `GET /reports/vat` |
| `reports.receivables.read` | `GET /reports/receivables` |
| `external_refs.claim` | `POST /{contacts,items,invoices}/{id}/external-refs`, together with the resource's own scope |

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
