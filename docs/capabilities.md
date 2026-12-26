# Capabilities

> **Status: implemented.** `GET /capabilities` needs no scope; any valid key can call it.

`GET /capabilities` tells your integration, **before it tries**, what this company can do through this key on this
server right now, and why not where not. It is computed live on every call.

Use it:

- when your integration starts, to check it can do what it needs;
- to explain a refusal to a user ("the company cannot issue consumer invoices yet: the fiscalization certificate is
  missing");
- to learn that a new operation became available. **Never infer availability from the API version, the
  specification or this documentation**: an operation can be implemented but not deployed, deployed but switched
  off for the company, or switched on but out of your key's scopes.

## The reply

```json
{
  "company": { "public_id": "a1b2c3d4e5", "state": "active", "country": "HR", "vat_status": "registered" },
  "environment": "demo",
  "api": { "version": "1", "contract": "2026-12-25.r42", "platform_switch": "on", "company_switch": "on" },
  "key": { "id": 42, "integration": { "id": 7, "name": "example-webshop" }, "access_model": "integration",
           "scopes": [], "expires_at": null },
  "legal": { "operate": true, "pending_documents": [] },
  "capabilities": {
    "me":            { "available": true,  "in_scope": true },
    "capabilities":  { "available": true,  "in_scope": true },
    "invoices.read": { "available": false, "in_scope": false,
                       "blockers": [{ "code": "not_implemented", "message": "Not available in this release." }] }
  },
  "limits": { "rate": { "key_per_minute": 60, "company_per_minute": 300,
                        "classes": { "document_issue": 60, "pdf_render": 30, "reports": 10 } },
              "body_bytes": 1048576, "page_size_max": 200 },
  "demo": { "generation": 1, "simulate_header": "X-EasyInvoice-Simulate", "simulate_values": [], "email": "sink" },
  "computed_at": "2026-12-16T10:20:00Z",
  "sources_unavailable": []
}
```

Full synthetic example: [examples/responses/capabilities.json](../examples/responses/capabilities.json). Schema:
`Capabilities`, `Capability` and `Limits` in the [specification](../openapi/openapi.yaml).

| Field | Meaning |
| --- | --- |
| `company` | public id, state, country, VAT status |
| `environment` | `demo` or `prod`: the environment of the key and the path |
| `api` | API version, contract revision (`contract`, the specification's `info.version`), platform and company switches |
| `key` | the key's id, integration, access model, scopes, optional restrictions, expiry, and rotation state during a grace period |
| `legal` | `operate: false` means the company has not accepted the current terms: writes are refused with `403 legal_pending` until it does; `pending_documents` lists what is missing |
| `capabilities` | one entry per capability id: a scope (`invoices.issue`) or a finer capability (such as `invoices.issue.consumer`) |
| `reference` | the company's number templates, premises and device codes, currencies, languages, VAT rates and payment methods, where known; the price bases (`price_basis`) and [what issuing accepts](#what-issuing-accepts) (`issue_cases`) |
| `limits` | the effective [rate limits](rate-limits.md), the maximum request body size and the maximum page size |
| `demo` | DEMO only: the environment's generation (it changes with every reset) and the accepted simulation values |
| `computed_at` | when the reply was computed |
| `sources_unavailable` | readiness sources that could not be read in time; capabilities depending on them are `null` |

## One capability

| Field | Meaning |
| --- | --- |
| `available` | `true`: every check passed. `false`: at least one blocker. `null`: unknown, because a source it depends on could not be read (see `sources_unavailable`). Treat `null` as "not now", never as "yes". |
| `in_scope` | whether your key holds the scope. Reported separately, so you can tell "the company can, your key cannot" from "the company cannot". |
| `blockers` | why not: `code`, `message`, optionally the `feature` that is off, and `retryable` |
| `warnings` | conditions that do not block, for example issuing outside the company's working hours |
| `fiscalization`, `environment`, `operator`, `prod_authorized`, `certificate` | for consumer invoicing: how fiscalization runs (`none`, `external`, `direct`, `simulated`), against which tax authority environment, and whether the certificate is ready |
| `eracun` | for business invoicing: the eRačun mode and whether sending and reporting are ready |
| `milestone` | informational only, may be absent; do not build on it. `available` is authoritative. |

Unknown capability ids may appear in later versions; ignore what you do not know. Every entry has the shape above.

## What issuing accepts

`reference.issue_cases` (from revision r42) says which kinds of document issuing accepts in this environment now. The
server asks the same rules that refuse a document, on every call. One entry per combination, 36 in all:

| Field | Values |
| --- | --- |
| `buyer` | `consumer`, `domestic_business`, `foreign_business` |
| `document` | `invoice`, `advance`, `final` (an invoice that settles advances) |
| `lines` | `standard`, `margin` (a margin-scheme line, `TM`), `pass_through` (a line `N`, such as the tourist tax, beside a line of the seller's own supply), `margin_and_pass_through` |
| `allowed` | whether issuing accepts this kind of document |
| `refusal` | `null`, or the code a refused issue answers in `error.details[0].code`, for example `margin_fiscal_not_enabled` |

- A case says nothing about a concrete document's data: `POST /invoices/validate` checks that.
- The price basis is a rule of its own: `reference.price_basis.issue` lists the bases a document is issued with.
- `null` means it could not be read (`issue` is then in `sources_unavailable`). A server with an older revision does not
  send the field. Treat both as unknown, not as allowed.

## Rules worth knowing

- **New capabilities start switched off** for existing companies. A company administrator (or the operator)
  switches them on. Your integration learns about it from this reply.
- **Switching off is immediate.** A platform-wide switch-off answers `503 api_disabled` on every request; a
  company-level one answers `403 feature_disabled` on the affected operations. Statutory work for documents that
  were already issued (fiscalization, eRačun) continues: it is the company's obligation, not the integration's.
- **Keys survive switches.** Switching a feature off never revokes or changes a key; when it comes back, the key
  works as before.
- **Limits are configuration, not a promise** of throughput.
- A company whose access is disabled gets `403 company_state` here as well.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
