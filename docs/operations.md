# Asynchronous operations

> **Status: implemented** in the current contract revision (2026-12-17.r19, released), except webhooks, which are
> planned (see the end of this page).

Issuing an invoice is local and immediate: the number is claimed and the document becomes final. What follows may
not be: **fiscalization** talks to the tax authority and **eRačun** talks to FINA; both can be slow, time out, or
end in an unknown state. The API reports this honestly through an **operation** object.

## Synchronous or asynchronous

| Request | Reply |
| --- | --- |
| reads, draft and master data changes, payments | synchronous: `200`, `201` or `204` |
| issue, create-and-issue, storno, full credit note, debit note | `201 Created` with the document **and** an `operation` describing the external steps |
| fiscalization retry, eRačun send and retry, operation retry | `202 Accepted` with the operation |

The issue makes one interactive fiscalization attempt within the request, like the web application does, so a
consumer invoice's reply usually already carries the fiscal confirmation. When it does not, the operation says why.

## The operation object

```json
{
  "id": "op_0example0000000001",
  "type": "invoice.issue",
  "state": "external_pending",
  "resource": { "type": "invoice", "id": 1042, "number": "17-1-1" },
  "steps": [
    { "name": "issue",         "state": "completed", "at": "2026-12-16T10:21:04Z" },
    { "name": "fiscalization", "state": "pending", "attempts": 1,
      "next_attempt_at": "2026-12-16T10:21:40Z", "legal_deadline_at": "2026-12-18T10:21:04Z" },
    { "name": "eracun",        "state": "not_required" }
  ],
  "attention": null,
  "poll_after_seconds": 30,
  "request_id": "req_0example0000000000000005",
  "simulated": false,
  "created_at": "2026-12-16T10:21:04Z",
  "updated_at": "2026-12-16T10:21:05Z"
}
```

### Operation states

| State | Meaning | Final |
| --- | --- | --- |
| `accepted` | recorded, not started | no |
| `processing` | a step is running | no |
| `external_pending` | the local part is done; an external step is queued and retried by the server; nothing is needed from you | no |
| `external_unknown` | the external service may or may not have received the message; the server reconciles, it never resends blindly | no |
| `attention_required` | a person must act (for example an expired certificate, or a required step that is not configured) | no |
| `completed` | every step reached its good final state | yes |
| `failed` | a step failed definitively; the document is not in the intended state | yes |
| `cancelled` | a person cancelled the external step | yes |

The state is computed from the underlying records every time you read it, so the operation and the document's own
fiscalization and eRačun state can never disagree.

### Step states

`not_required`, `external`, `not_configured`, `blocked`, `pending`, `processing`, `unknown`, `attention_required`,
`completed`, `failed`, `cancelled`. A step that is required but `not_configured` or `blocked` is never reported as
done.

## Following an operation

- `GET /operations/{operation_id}`: the current state. Wait `poll_after_seconds` between reads; do not poll in a
  tight loop.
- `GET /operations?state=attention_required`: the "needs attention" list of your integration, with a reason and the
  document.
- `POST /operations/{operation_id}/retry`: retry the external step (needs `fiscalization.retry` or `eracun.retry`;
  requires `Idempotency-Key`). A retry never issues a second document and never produces a second fiscal code.

Operations are visible only to the integration that started them. If the key that started an operation is revoked
while it runs, the operation shows `revoked_during_operation: true`; statutory steps of an issued document still
complete.

## Webhooks (planned)

> **Status: planned, not available.** No revision of the contract so far delivers webhooks, and none of them
> appears in the specification. Follow an operation by polling `GET /operations/{operation_id}` as described above.

A later release is planned to notify an integration when one of its operations changes state (an event
`operation.state_changed`). Its format, delivery and signing are not settled yet and are not documented here; this
page will describe them once a contract revision marks them available.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
