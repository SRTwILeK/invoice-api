# External references

> **Status: implemented** for contacts, items and documents (drafts) in the current contract revision (release
> candidate): create-or-return, lookups, claims and the rules below. **Planned**: references on payments, and
> create-and-issue.

Your system has its own identifiers: a booking, an order, a ticket. An **external reference** (`external_ref`)
links your record to the EasyInvoice record permanently, so that you can find it again and never create it twice.

## Rules

| Property | Rule |
| --- | --- |
| Where | contacts, items, invoices of every kind, payments |
| Format | 1 to 128 printable characters; case-sensitive; opaque to EasyInvoice. You choose the format, for example `booking:4711` or `TICKET-2026-000123`. |
| Uniqueness | unique per company, environment, **integration** and resource type. Two integrations can both use `4711`; one integration cannot create two invoices with the same reference. |
| Immutable | set when the record is created, never changed. A different `external_ref` in an update answers `409 external_ref_immutable`. |
| Permanent | the reference stays reserved even after a draft is deleted; reusing it answers `409 external_ref_exists`, and a lookup by that reference answers `410 gone`. |
| Visibility | an `integration` key sees its own references; a `company` key sees every integration's references (`external_refs`). |

## Create once, safely

A create with an `external_ref` behaves as **create-or-return**:

| Situation | Reply |
| --- | --- |
| no record has the reference | `201 Created` with the new record |
| a record has it, and the request means the same thing | `200 OK` with the **existing** record, header `X-EasyInvoice-Existing: true`; nothing changes |
| a record has it, and the request means something **different** | `409 external_ref_conflict`; `details` lists each differing field with the stored and the requested value; nothing changes |
| the reference belonged to a deleted draft | `409 external_ref_exists` |

"Means the same thing" compares the **business fields** after normalisation, so formatting differences (key
order, `"10.0"` against `"10.00"`) never cause a false conflict. For financial documents a different intent is
always a conflict, never a silent "here is the old one".

This works across keys and without an `Idempotency-Key`: a worker that crashed and rebuilt its request from its own
database still gets exactly one invoice per booking. EasyInvoice never lets a client choose the **invoice number**;
the external reference is your number for it.

Create-and-issue (`POST /invoices/issue`) with a reference that names an already **issued** document returns that
document (`200`) when the intent matches and `409 external_ref_conflict` when not; it never issues twice. With a
reference that names a **draft**, it issues the draft if the intent matches.

## Finding records

```text
GET /invoices/by-ref/booking%3A4711
GET /invoices?external_ref=booking%3A4711
GET /invoices?external_ref_prefix=booking%3A
```

The reference must be URL-encoded in paths and query strings. Not found: `404 not_found`; the reference of a deleted
draft: `410 gone`. The same lookups exist for contacts and items.

## Linking existing records

A record created in the web application or by another integration has no reference of yours. Claim one with
`POST /contacts/{id}/external-refs`, `POST /items/{id}/external-refs` or `POST /invoices/{id}/external-refs`
(scope `external_refs.claim` plus the resource's own scope). An `integration` key can claim only records it
already owns, so claiming never widens what it sees. Claiming the reference a record already carries is an
idempotent `200`; a second, different reference of the same integration on one record is
`409 external_ref_immutable`.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
