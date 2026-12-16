# Fiscalization and eRačun

> **Status: planned.** None of the operations on this page is implemented yet. They are designed in the contract and
> appear in the [preview specification](../../openapi/openapi-preview.yaml); their details may change before they
> are implemented.

EasyInvoice issues documents under Croatian rules. Two external processes can follow an issue:

| | Fiscalization | eRačun |
| --- | --- | --- |
| For | consumer (B2C) invoices, where the law requires it | business and public-sector (B2B, B2G) invoices |
| Counterpart | the tax authority (Porezna uprava) | FINA, the e-invoice exchange |
| Result | a unique invoice identifier (JIR) from the tax authority; the protective code (ZKI) is computed locally | an accepted or rejected submission, and the delivery route |
| In DEMO | simulated, never sent | simulated, never sent |

**These are the company's legal obligations, not options of your key.** When your integration issues a consumer
invoice for a company that fiscalizes directly, the invoice is fiscalized; when it issues a business invoice, its
eRačun delivery is recorded and sent as the company's configuration says. Use [`GET /capabilities`](../capabilities.md)
to see beforehand what an issue will trigger (`fiscalization`, `certificate`, `eracun` fields of the issuing
capabilities), and `POST /invoices/validate` to see it for a specific document.

## Fiscalization

- The issue makes one fiscalization attempt within the request. If it succeeds, the reply already carries the JIR.
- If not, the server keeps retrying on its own schedule within the legal deadline; the
  [operation](../operations.md) shows the attempts, the next attempt and the deadline.
- Read the state: `GET /invoices/{id}/fiscalization` (scope `fiscalization.read`): obligation, status, ZKI, JIR, QR
  code data, attempts, deadline.
- Retry manually: `POST /invoices/{id}/fiscalization/retry` (scope `fiscalization.retry`, `Idempotency-Key`
  required). A retry never creates a second ZKI or a second invoice.
- A consumer invoice under direct fiscalization is issued with today's date. A draft dated another day is refused
  with `409 fiscal_issue_now` unless the issue request confirms `confirm_issue_now: true`.

## eRačun

- Read the state: `GET /invoices/{id}/eracun` (scope `eracun.read`): delivery route, whether the recipient can receive
  e-invoices, the delivery job and the submission state.
- Send manually where the route allows it: `POST /invoices/{id}/eracun/send` (scope `eracun.send`).
- Retry a failed or unknown submission: `POST /invoices/{id}/eracun/retry` (scope `eracun.retry`). The server first
  checks whether FINA already has the document; it never resends blindly.

## Unknown outcomes

A timeout after sending means the counterpart may or may not have the message. The operation then shows
`external_unknown`, and the server reconciles before doing anything else. Your integration should not try to
"fix" this by issuing the document again: an issued document is final, and a second one would be a second invoice.

## Simulation in DEMO

In DEMO both processes are simulated and every result carries `"simulated": true`. Choose the outcome per request
with the `X-EasyInvoice-Simulate` header to test your error handling:

```http
POST /api/v1/demo/invoices/1042/issue HTTP/1.1
Idempotency-Key: 0b7e2f4c-1d3a-4e5b-8c9d-2a1f3e4b5c6d
X-EasyInvoice-Simulate: fiscalization=timeout,eracun=rejected
```

Values: `fiscalization=success|failure|timeout|unknown`, `eracun=accepted|rejected|timeout`. See
[environments](../environments.md#simulated-external-services-in-demo-planned). PROD refuses the header with
`400 simulation_not_allowed`.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
