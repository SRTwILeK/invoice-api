# Idempotency

> **Status: implemented** for the writes of the current contract revision (released): contact and item
> create and update, the VIES check, draft create, replace and delete, and the external reference claims accept an
> optional `Idempotency-Key`. `POST /invoices/validate` creates nothing and takes no key. The writes that
> **require** a key (issuing, reversals, payments, external steps, the bank reconciliation and its reversal) are
> **implemented** as well (2026-12-17.r19).

A network can lose a reply. If your integration sent "issue this invoice" and the connection dropped, it does not
know whether the invoice was issued. Idempotency lets it ask again **without issuing a second invoice**.

## The `Idempotency-Key` header

```http
POST /api/v1/demo/invoices/1042/issue HTTP/1.1
Authorization: Bearer inv_demo_<company>.<secret>
Idempotency-Key: 6f1c2a8e-4b7d-4c1e-9f0a-3d2b5e7c9a10
```

- 1 to 128 printable ASCII characters, no spaces. A random UUID (version 4) is the recommended choice.
- Create **one key per intended action**, store it with the action **before** you send the request, and reuse it
  for every retry of that action.
- **Required** on writes that claim a document number, record a payment or start an external operation: issue,
  create-and-issue, storno, credit and debit notes, payments, fiscalization retry, eRačun send and retry, advance
  settlement. Without it: `400 idempotency_key_required`.
- **Optional** on other writes (draft and master data changes): they work without it. Use it anyway.

## What happens on a repeat

A repeat means the same integration, environment, operation and `Idempotency-Key`.

| Situation | Reply |
| --- | --- |
| same request, first one completed | the **stored reply** of the first request: same status and body, with `Idempotent-Replayed: true` |
| same request, first one still running | `409 idempotency_in_progress` with `Retry-After`; it never runs twice |
| same key, **different** request | `409 idempotency_conflict`: a key cannot be reused for something else |
| first one failed with a 4xx | the same 4xx again: fix the request and send it under a **new** key |
| first one failed with a 5xx or was interrupted | the request runs again (nothing was committed) |
| first one older than 90 days | the reply is rebuilt from the resource it created (`Idempotent-Replayed: true`, `Idempotent-Reply: reconstructed`); still never a second execution |
| first one older than 90 days, reply cannot be rebuilt | `idempotent_reply_unavailable` (an earlier refusal keeps its 4xx status; a reply that is not a resource, such as a VIES check, gives `410`) with `Idempotent-Reply: unavailable`; the operation already completed and is **not** run again |

A replayed reply also carries `Idempotent-Original-Request-Id`, the `X-Request-Id` of the first request.

"The same request" means the same method, path, JSON body (key order and formatting do not matter), the `If-Match`
header where the operation has one and, in DEMO, the same simulation header. Query parameters do not count.

Keys are separate per integration and per environment: two integrations can use the same key string, and a DEMO
reset clears DEMO keys. A replay is checked against your key's **current** permissions: a key that lost a scope
since the first request gets the refusal, not the stored reply. A rotated key belongs to the same integration, so
retries keep working across a [key rotation](api-keys.md#rotating-a-key).

## A safe retry loop

```text
key = new UUID, saved with the pending action
repeat:
    send the request with Idempotency-Key: key
    2xx                        -> done (Idempotent-Replayed: true just means it had already happened)
    409 idempotency_in_progress, 429, 503, 500, or no reply
                               -> wait (Retry-After if given, otherwise back off), then repeat with the same key
    409 idempotency_conflict   -> bug: the key was reused for a different request
    idempotent_reply_unavailable -> stop: it already happened long ago; read the resource instead
    other 4xx                  -> stop; fix the request; a corrected request gets a new key
```

## Idempotency and external references

[External references](external-references.md) give a second, independent protection that also works across keys
and after the 90 days: a document created with `external_ref: "booking:4711"` is never created twice, whatever
`Idempotency-Key` the repeat carries. Use both: the `Idempotency-Key` for the request, the external reference for
the business record.

## What idempotency cannot do

- It cannot help a request whose key you did not store: generate and persist the key before sending.
- It does not survive a DEMO reset, which deletes DEMO idempotency records.
- It does not make two *different* requests equivalent.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
