# Webhook events

> **Status: planned, not available on any server yet.** The events of contract revision 2026-12-18.r21; their
> schemas are in the `webhooks` section of the [preview specification](../openapi/openapi-preview.yaml). How to receive them: [Webhooks](webhooks.md).

## Overview

| Event | When | Scope | Read the current state with |
| --- | --- | --- | --- |
| [`operation.state_changed`](#operationstate_changed) | an asynchronous operation of your integration changed its state | none; only the integration that owns it | `GET /operations/{operation_id}` |
| [`invoice.issued`](#invoiceissued) | a document was issued | `invoices.read` | `GET /invoices/{id}` |
| [`invoice.revised`](#invoicerevised) | an issued document was revised | `invoices.read` | `GET /invoices/{id}` |
| [`payment.recorded`](#paymentrecorded) | a payment was recorded | `payments.read` | `GET /invoices/{id}/payments` |
| [`payment.updated`](#paymentupdated) | a payment was changed | `payments.read` | `GET /invoices/{id}/payments` |
| [`payment.deleted`](#paymentdeleted) | a payment was deleted | `payments.read` | `GET /invoices/{id}/payments` |
| [`invoice.payment_status_changed`](#invoicepayment_status_changed) | the paid status changed | `payments.read` | `GET /invoices/{id}` |
| [`fiscalization.status_changed`](#fiscalizationstatus_changed) | the fiscalization status changed | `fiscalization.read` | `GET /invoices/{id}/fiscalization` |
| [`eracun.status_changed`](#eracunstatus_changed) | the eRačun status changed | `eracun.read` | `GET /invoices/{id}/eracun` |
| [`webhook.test`](#webhooktest) | an administrator verifies or tests the endpoint | none | nothing to read |

Events come from every way the data can change: the web application, the API and automatic runs such as recurring
invoices. **Documents imported from another system, and the payments imported with them, send no events.**

## Common fields

| Field | Type | Meaning |
| --- | --- | --- |
| `ack_hash` | string | your endpoint's SEND code ([acknowledgement](webhooks.md#acknowledgement)) |
| `id` | string | `evt_` and 26 characters; the same in every attempt, so use it to recognise a repeat |
| `type` | string | the event type |
| `created_at` | string | when the change was recorded, RFC 3339 in UTC |
| `contract` | string | the server's contract revision when the event was created |
| `environment` | string | `demo` or `prod` |
| `integration_id` | integer or null | your integration for `operation.state_changed` and `webhook.test`; otherwise `null` |
| `data` | object | the fields of the event type, below |

Ignore fields you do not know: later revisions can add some. Amounts are decimal strings with their own `currency`. Events
hold no customer names, addresses, lines, totals or external references: read those through the API.

## `operation.state_changed`

Sent when the operation's state differs from the last one sent. Another attempt within the same state sends nothing.
States: [asynchronous operations](operations.md).

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `operation_id` | string | the operation |
| `previous_state` | string or null | the last state sent; `null` in the first event |
| `state` | string | the state now |
| `operation` | object or null | the operation as `GET /operations/{operation_id}` showed it then; `null` only when the event would exceed 64 KiB |

## `invoice.issued`

Sent once, when a draft is issued: invoices, advance invoices, credit and debit notes, stornos, quotes and proformas.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `kind` | string | `invoice`, `advance`, `credit_note`, `debit_note`, `quote`, `proforma` |
| `type_code` | string or null | `380` invoice, `381` credit note, `383` debit note, `384` storno, `386` advance; `null` for quotes and proformas |
| `number` | string | the document number |
| `date_issued` | string or null | `YYYY-MM-DD` |
| `issued_at` | string or null | RFC 3339 in UTC |
| `currency` | string | the document's currency |
| `parent_id` | integer or null | the document a storno, credit note or debit note belongs to |

## `invoice.revised`

Sent for every revision of an issued document. Revisions are made in the web application only.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `revision` | integer | the new revision number |
| `revised_at` | string or null | RFC 3339 in UTC |

## `payment.recorded`

Sent for every new payment, including bulk "mark as paid" (one event per document), bank reconciliation, an applied credit
note and a settled advance.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `payment_id` | integer | the payment |
| `amount` | string | for example `"125.50"` |
| `currency` | string | the payment's currency |
| `paid_on` | string or null | `YYYY-MM-DD` |
| `method` | string | `cash`, `bank`, `card`, `other` |
| `system_kind` | string or null | `CN` credit note applied, `ADV` advance settled on a final invoice, `PRE` advance received without an advance invoice; `null` for an ordinary payment |

## `payment.updated`

Sent for every change of a payment, with the new values in the same fields as [`payment.recorded`](#paymentrecorded).
Payments are changed in the web application only; through the API you delete a payment and record a new one.

## `payment.deleted`

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `payment_id` | integer | the deleted payment; it no longer exists |

## `invoice.payment_status_changed`

Sent when payments, a revision, a storno or a credit or debit note change the document's `paid_status`. An unpaid
document that becomes overdue sends nothing: read due dates through the API.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `previous_status` | string | `unpaid`, `overdue`, `partial`, `paid`, `credit`, `reversed` |
| `status` | string | one of the same values |

## `fiscalization.status_changed`

The fiscalization status of a document, as in `GET /invoices/{id}/fiscalization`. It can arrive some minutes after the
change. A document without fiscalization sends nothing.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `previous_status` | string or null | the last status sent; `null` in the first event |
| `status` | string | `prepared`, `pending`, `confirmed`, `action_required`, `technically_expired`, `not_required`, `review`, `not_configured`, `external_unverified`, `external_recorded` |

## `eracun.status_changed`

The state of a document's eRačun step. It needs the company's eRačun feature and can arrive some minutes after the
change. A document that is not sent as an eRačun sends nothing.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `invoice_id` | integer | the document |
| `previous_status` | string or null | the last state sent; `null` in the first event |
| `status` | string | a [step state](operations.md#step-states), for example `pending`, `completed`, `attention_required`, `failed` |

## `webhook.test`

Sent when an administrator verifies the endpoint or sends a test event. It cannot be subscribed to, carries no business
data and is never retried automatically. Acknowledge it like any other event.

| Field in `data` | Type | Meaning |
| --- | --- | --- |
| `endpoint_id` | integer | the endpoint |
| `test` | boolean | always `true` |
| `note` | string | a fixed explanation |

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
