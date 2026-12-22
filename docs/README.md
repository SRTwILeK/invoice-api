# EasyInvoice API developer documentation

Documentation for developers and AI agents who integrate with the **EasyInvoice public REST API**.

> **What the contract covers.** The API contract (revision 2026-12-22.r41, released) implements 73 operations:
> identity and capabilities, company and reference data, contacts and items, drafts, issuing, the document lifecycle, reversals, payments,
> advances, fiscalization and eRačun steps, asynchronous operations, informational reports, exports for other programs, the places of issue, margin-scheme documents,
> the bank ledger and its reconciliation with outgoing invoices, and attendance records (see
> [API status](api-status.md)). [Webhooks](webhooks.md) are planned. **The contract is not a promise of production availability:**
> production verification is pending, a production server may lack the newest operations, and the API is switched
> on company by company. Whether an operation is usable on your server, for your key, right now, is
> answered by that server's [`GET /capabilities`](capabilities.md).

## Start here

1. [Getting started](getting-started.md): your first request in five minutes
2. [Authentication](authentication.md) and [API key management](api-keys.md)
3. [DEMO and PROD](environments.md): the two environments and why DEMO is your default
4. [Capabilities](capabilities.md): what your key can do on this server right now
5. [Error handling](errors.md)

## Concepts

| Topic | Page | Status |
| --- | --- | --- |
| Authentication | [authentication.md](authentication.md) | implemented |
| API key management | [api-keys.md](api-keys.md) | implemented (in the EasyInvoice web application) |
| DEMO and PROD | [environments.md](environments.md) | implemented |
| Permissions and scopes | [permissions.md](permissions.md) | implemented |
| Capabilities | [capabilities.md](capabilities.md) | implemented |
| Error handling | [errors.md](errors.md) | implemented |
| Rate limiting | [rate-limits.md](rate-limits.md) | implemented |
| Pagination and filtering | [pagination.md](pagination.md) | implemented |
| Idempotency | [idempotency.md](idempotency.md) | implemented |
| External references | [external-references.md](external-references.md) | implemented |
| Asynchronous operations | [operations.md](operations.md) | implemented |
| Webhooks | [webhooks.md](webhooks.md), [events](webhook-events.md) | planned; build and test a receiver now |
| API versioning | [versioning.md](versioning.md) | implemented |

## Workflows

- [Invoice workflows](workflows/invoices.md): drafts, issue, storno, credit and debit notes, payments, advances
- [Fiscalization and eRačun](workflows/fiscalization-and-eracun.md)

## Reference

- [Endpoint reference](reference.md): every operation of the contract with its status and scopes
- OpenAPI specifications: [release](../openapi/openapi.yaml) (implemented operations only) and
  [preview](../openapi/openapi-preview.yaml) (implemented and planned; in this revision the same operations, and the planned webhooks), also as JSON, with a
  [manifest](../openapi/manifest.json)
- [API changelog](api-changelog.md): changes of the API contract
- [Integration examples](../examples/README.md): cURL, PHP, Python, JavaScript; webhook receivers in PHP and Node.js (planned feature)
- [API status](api-status.md): the current state of the API in numbers

## Project documents

These describe the developer tools project itself rather than the API: [architecture](architecture.md),
[roadmap](roadmap.md), [decisions](decisions.md), [publication rules](publication.md).

## Conventions

- **Implemented** means implemented in the current contract revision (`x-status: available`). **Planned** means
  designed but not implemented (`x-status: planned`). Neither tells you whether a particular server has the
  operation enabled: [capabilities](capabilities.md) does.
- Example hosts are `your-easyinvoice-server.example` and `app.example.invalid`; example keys look like
  `inv_demo_<company>.<secret>`. All example data is invented.
- Paths are written relative to the environment base, `/api/v1/{environment}/`: `GET /me` means
  `GET /api/v1/demo/me` or `GET /api/v1/prod/me`.

## Licence

The documentation in this folder is licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
The OpenAPI specifications in [`openapi/`](../openapi/) and the examples in [`examples/`](../examples/) are licensed
under [MIT](../LICENSE). "EasyInvoice" is a product name of KRK TODAY d.o.o.; the licences do not grant trademark
rights.
