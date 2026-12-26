# Error handling

> **Status:** the error envelope, `X-Request-Id`, the authentication, environment, switch, rate limit and routing
> errors, and the codes of every operation of the current contract revision (2026-12-25.r42, released) are
> **implemented**.

## The error envelope

Every reply with a status of 400 or higher has the same JSON body:

```json
{
  "error": {
    "code": "forbidden",
    "message": "The API key lacks a required scope.",
    "request_id": "req_0example0000000000000004",
    "required_scopes": ["invoices.read"]
  }
}
```

| Field | Use |
| --- | --- |
| `code` | stable, lowercase snake case. **The only field your code branches on.** |
| `message` | English text for the developer. It can change between releases; do not parse it, do not show it to end users as is. |
| `request_id` | present on every error, and on **every** reply as the `X-Request-Id` header. Log it; quote it when you ask for help. |
| `details` | optional list of `{field, code, message}`: one entry per failing field, with a more specific code |
| `required_scopes` | with `forbidden`: every scope the key lacks |
| `retry_after` | seconds, when the reply has a `Retry-After` header |
| `docs` | optional link to documentation about the code |

Treat any other field you do not know as optional and ignore it.

An error never reveals another company's existence, a key's stored hash, a stack trace, a file path or a database
query.

## How to handle errors

```text
status 2xx           -> success
status 4xx or 5xx    -> read error.code
    retryable code   -> wait (Retry-After if present), then retry: reads freely; writes only with the same Idempotency-Key
    anything else    -> do not retry the same request; fix it, or report it with the request_id
no reply at all      -> for a read, retry; for a write, the outcome is unknown: resend with the same Idempotency-Key
```

Never retry a write without an `Idempotency-Key`: the first attempt may have succeeded. See
[idempotency](idempotency.md).

## Codes

"Retry" says whether repeating the same request can succeed without a change on your side.

### Implemented

| HTTP | Code | When | Retry |
| --- | --- | --- | --- |
| 400 | `bad_request` | malformed JSON, a body that is not a JSON object, or a body on `DELETE` | no |
| 400 | `validation_failed` | missing, mistyped, unknown or out-of-range fields or query parameters; `details` lists each (for example `required`, `unknown_field`, `not_available`) | no |
| 401 | `unauthorized` | the key is missing, malformed, unknown, revoked, expired or past its rotation grace period | no |
| 403 | `forbidden` | a required scope is missing (`required_scopes`) | no |
| 403 | `environment_mismatch` | a DEMO key on a PROD path, or the reverse | no |
| 403 | `ip_not_allowed` | the caller's address is not in the company's or the key's allowlist | no |
| 403 | `integration_disabled` | the key's integration is disabled by the company administrator | no |
| 403 | `company_state` | the company's access is disabled; every request is refused | later |
| 403 | `feature_disabled` | the feature the operation needs is switched off for the company | later |
| 403 | `legal_pending` | the company has not accepted the current terms; writes are refused | later |
| 404 | `not_found` | no such route or resource, or a resource the key may not see | no |
| 404 | `environment_required` | the path has no `demo` or `prod` segment | no |
| 405 | `method_not_allowed` | the route exists, the method does not (see the `Allow` header) | no |
| 406 | `not_acceptable` | the `Accept` header excludes JSON (PDF and XML routes excepted) | no |
| 409 | `environment_reset` | a DEMO write that started before a DEMO reset | no |
| 409 | `conflict` | a state conflict; a more specific code is used where one exists (for example `details` code `imported` for an imported document) | no |
| 409 | `idempotency_conflict` | the `Idempotency-Key` was already used for a different request | no |
| 409 | `idempotency_in_progress` | the same request is still running, or another request with the same `external_ref` or a storno of the same invoice is being processed | yes, after `Retry-After` |
| 4xx / 410 | `idempotent_reply_unavailable` | a repeat of a request that completed more than 90 days ago, whose reply cannot be rebuilt (an earlier refusal keeps its original 4xx status; a reply that is not a resource, such as a VIES check, gives `410`); `details` carry `original_status`, `original_request_id` and `operation`; headers `Idempotent-Replayed: true`, `Idempotent-Reply: unavailable`. The operation was **not** run again | no |
| 409 | `external_ref_exists` | the external reference is already taken (or was used by a deleted draft) | no |
| 409 | `external_ref_conflict` | the reference names a document with a different business intent; `details` lists the differences | no |
| 409 | `external_ref_immutable` | an attempt to change an external reference | no |
| 409 | `not_a_draft` | a draft-only operation on an issued document | no |
| 409 | `settlement_incomplete` | deleting a draft is refused by its planned advance settlement | no |
| 409 | `version_conflict` | `If-Match` does not match the draft's current version | no |
| 409 | `snapshot_unavailable` | the PDF cannot be produced from the verified document revision | no |
| 410 | `gone` | a resource removed by a DEMO reset, or a lookup by the external reference of a deleted draft | no |
| 413 | `payload_too_large` | the request body is larger than 1 MiB | no |
| 415 | `unsupported_media_type` | a write that is not `application/json` | no |
| 422 | `kpd_invalid` | a line's KPD classification is invalid | no |
| 422 | `language_unsupported` | a document language the company cannot print | no |
| 422 | `unsupported_kind` | a document kind that is not available: in this revision `advance`, `credit_note` and `debit_note`; also a kind the key may not create | no |
| 422 | `amount_invalid` | an amount with too many decimals, not a number, or not positive where it must be | no |
| 422 | `duplicate_sku` | an item with this SKU already exists | no |
| 429 | `rate_limited` | a rate limit was reached; see `Retry-After` and [rate limits](rate-limits.md) | yes, after the delay |
| 500 | `internal` | an unexpected server error; the body says nothing more | yes; a write only with the same `Idempotency-Key` |
| 503 | `api_disabled` | the API is switched off for the platform or the company | later |
| 503 | `maintenance` | the server is temporarily unavailable; see `Retry-After` | yes, after the delay |
| 503 | `environment_resetting` | the DEMO environment is being reset | yes, after the delay |

### Document workflows, margin scheme and bank

| HTTP | Code | When | Retry |
| --- | --- | --- | --- |
| 400 | `idempotency_key_required` | a write that needs `Idempotency-Key` came without it | no |
| 400 | `simulation_not_allowed` | `X-EasyInvoice-Simulate` outside DEMO | no |
| 403 | `capability_unavailable` | the capability is not available to the company; `blockers` as in [capabilities](capabilities.md) | later |
| 409 | `already_issued` | issuing a document that is already issued | no |
| 409 | `already_reversed` | storno of a reversed document, or credit of a fully credited one | no |
| 409 | `over_credit` | a credit above the creditable remainder | no |
| 409 | `fiscal_issue_now` | a consumer invoice dated another day without `confirm_issue_now` | no |
| 409 | `advance_exhausted`, `over_settled`, `advance_mismatch` | advance settlement rules; `advance_exhausted` may carry `cause` (`used_up`: nothing is left; `insufficient`: less than asked) and `unpaid`. An advance never settles a pass-through (`N`) amount (`over_settled`) | no |
| 409 | `advance_unpaid` | nothing of the advance is usable because what it still holds was never received (an advance taken over from another program); `remaining` `0.00`, `unpaid`. Record the payment first | after the payment |
| 409 | `price_basis_unsupported` | the document's prices include VAT (`price_basis: gross`) and this operation cannot handle that; with `details[0].code` `price_basis_not_enabled`, the server's environment does not issue such documents (PROD before revision r42) ([price basis](workflows/invoices.md#prices-excluding-or-including-vat)) | no |
| 409 | `invoice_locked` | the document is locked by a submission in progress | no |
| 422 | `buyer_not_ready` | the buyer's data is not sufficient for this document | no |
| 422 | `kpd_required` | a line's KPD classification is missing | no |
| 422 | `seller_identity_incomplete` | the company's own data is incomplete; `details` names the fields | later |
| 422 | `vat_status_mismatch` | the document's VAT treatment contradicts the company's VAT status | no |
| 422 | `working_hours` | issuing outside the company's working hours | later |
| 422 | `fiscal_refused` | a fiscalization rule refuses the document; `details` gives the reason. From r42 `fiscal_execution_not_set`: the company must fiscalize and has not set who does it, so an invoice, storno or credit note to a private buyer is not issued and no number is used | depends |
| 422 | `empty_document` | a credit or debit note with a zero total | no |
| 422 | `currency_mismatch` | a payment or advance in another currency than the document; also another `currency` in the update of a credit or debit note draft | no |
| 422 | `reserved_reference`, `system_payment` | the payment reference or row is reserved for the system | no |
| 422 | `margin_scheme_refused` | a margin-scheme rule refuses the document, also a storno or full credit note; `details[0].code` gives the reason (for example a missing purchase cost) | no |
| 422 | `validation_failed` (`details[].code` `unsupported_characters`) | at issue, a field holds a character the PDF cannot print; one entry per field; nothing is issued. Fix the text and send again with a new `Idempotency-Key` | after correction |
| 422 | `issuing_device_unknown` | the named place of issue (`issuing_device`) does not exist; see `GET /numbering/places` | no |
| 409 | `issuing_device_inactive` | the place of issue or its premises is closed, also when it was closed after the draft named it | after correction |
| 409 | `mode_n_fiscal` | the year's numbering mode N cannot be used under direct fiscalization | no |
| 409 | `conflict` (`details[0].code` `pass_through_refused`) | issuing refuses pass-through (`N`) lines on an advance, on a final invoice that settles advances (PROD; DEMO accepts them beside the final's own supplies), beside `TM` lines, or alone; nothing is issued | after correction |
| 409 | `margin_stale`, `margin_not_a_unit` | a cost correction from an outdated basis, or of a document that is not an issued margin invoice | no |
| 409 | `conflict` (`details[0].code` `stale`) | a bank reconciliation whose preview token no longer matches; the error carries a fresh `preview` | after a new preview |
| 422 | `reconciliation_refused` | the previewed bank reconciliation does not hold; one problem per `details` entry | no |
| 503 | `restore_reconciliation` | after a platform restore, until the operator confirms the PROD data | later |

### Exports

| HTTP | Code | When | Retry |
| --- | --- | --- | --- |
| 422 | `export_blocked` | something blocks the export; the error carries the whole report (`blocked`, `validation`, `skipped`, `partial`) | after correction, or as a partial export |
| 422 | `partial_mismatch` | the excluded documents of a partial export differ from the check's `partial.exclude`; the new report is returned and nothing is made | after a new check |
| 422 | `invalid_partial`, `partial_unsupported` | the `partial` request is malformed, or the format offers no partial export | no |
| 422 | `unknown_provider`, `unknown_format`, `incompatible_format` | the data source or format does not exist, or they do not fit together | no |
| 422 | `invalid_setting`, `invalid_selection` | a setting of the format, or the selection (for example more than 5000 documents, or a filter or period the list refuses), is invalid | no |

The report of `export_blocked` names each blocker, for example `too_many_documents`, `ubl_malformed`, `csv_unrepresentable`
(the chosen Windows-1250 encoding cannot hold a character), `xlsx_row_limit` (a sheet past 1 048 575 data rows),
`pdf_imported_api` (the API hands over no imported original) or `pdf_not_issued`.

The specification lists, per operation, the codes specific to it (`x-errors`). Every operation can additionally
answer the common codes listed in the specification's description.

`details[].code` may carry a more specific code from the business rules (for example why a buyer is not ready).
These are stable too; show `details[].message` to the person who must fix the data.

## Success statuses

| Status | Meaning |
| --- | --- |
| `200` | read, update, or an upsert that found an existing resource |
| `201` | created, with a `Location` header; issuing also answers `201` |
| `202` | accepted for asynchronous execution, for example a retry |
| `204` | deleted, for example a draft |

## VAT category and rate

A `vat_category` that contradicts `vat_rate`, on the document or on a line, is `422 validation_failed`. `details` has one
entry per contradiction, with the `field` (`vat_category`, `lines[0].vat_category` or `lines[0].vat_rate`) and the `code`:

| `code` | Meaning | What to do |
| --- | --- | --- |
| `vat_category_rate_mismatch` | `AE`, `E`, `Z`, `K`, `G`, `TM` or `N` with a rate above 0, or `S` at 0 % | correct the category or the rate, or leave the category out |
| `vat_rate_required` | one of those categories without a rate, where the default rate is above 0; `N` always needs its own rate | send `"vat_rate": "0"` |
| `line_only` | `TM` on the document (`N` there is `400` with the same code) | set it on the line |

A line at 0 % without `vat_category` takes the 0 % treatment of its item (`Item.vat_default`: `E`, `Z`, `AE`, `K` or
`G`), else the company's default. With neither, the request is `400 validation_failed` with `lines[i].vat_category`
`required`: state the category.

Nothing is stored and an existing draft is unchanged. Send the corrected request with a new `Idempotency-Key`. If the
error names a `resource_id`, the document already exists: see
[external references](external-references.md#create-once-safely).

## Exchange rates

A tax document in another currency needs an official exchange rate. Without one it is refused before it gets a number,
with `422 validation_failed` on the field `currency`; a draft stays. `POST /invoices/validate` reports the same in the
check `exchange_rate`. `details[0]` has `code`, `reason`, `currency`, `source` (the company's rate source) and `date`:

| `code` | `reason` | Meaning | What to do |
| --- | --- | --- | --- |
| `fx_rate_unavailable` | `not_yet_published` | the list for that day is not published yet, or the document is dated in the future | send it again later |
| `fx_rate_unavailable` | `stale` | the server's rates are not up to date | send it again later |
| `fx_rate_unavailable` | `not_available` | the source does not publish this currency | use another currency, or the company changes its source |
| `fx_rate_unavailable` | `store_unavailable` | the rates cannot be read | send it again later |
| `fx_rate_unavailable` | `manual_missing` | a company outside the VAT system enters its rates itself, and the document has none | send `manual_exchange_rate` |
| `fx_source_not_official` | `not_official` | the source of a VAT-registered company is not an official one | the company changes its settings |
| `eracun_currency_eur` | `domestic_route` | a document for the domestic eRačun must be in EUR | issue it in EUR |

A quote or proforma is never refused for its rate: it is issued, with `fx_warning` in the reply.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
