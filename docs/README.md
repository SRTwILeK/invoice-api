# EasyInvoice API developer documentation

Documentation for developers and AI agents who integrate with the **EasyInvoice public REST API**.

> **What works today.** The API contract implements 31 operations: identity and capabilities, company and reference
> data, reading contacts, items, documents, PDFs, UBL and payments, writing contacts and items, invoice, quote and
> pro forma drafts, and external references (release candidate; see [API status](api-status.md)). Issuing,
> reversals, payment writes, advances, fiscalization, eRačun, asynchronous operations and reports are **planned**:
> designed in the contract, not implemented yet, and their details may still change. Pages and sections say which is which. Whether an operation is actually usable on your server,
> for your key, right now, is answered by that server's [`GET /capabilities`](capabilities.md).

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
| Permissions and scopes | [permissions.md](permissions.md) | implemented model; business scopes planned |
| Capabilities | [capabilities.md](capabilities.md) | implemented |
| Error handling | [errors.md](errors.md) | implemented envelope; some codes planned |
| Rate limiting | [rate-limits.md](rate-limits.md) | implemented |
| Pagination and filtering | [pagination.md](pagination.md) | planned |
| Idempotency | [idempotency.md](idempotency.md) | planned |
| External references | [external-references.md](external-references.md) | planned |
| Asynchronous operations | [operations.md](operations.md) | planned |
| API versioning | [versioning.md](versioning.md) | implemented |

## Workflows (all planned)

- [Invoice workflows](workflows/invoices.md): drafts, issue, storno, credit and debit notes, payments, advances
- [Fiscalization and eRačun](workflows/fiscalization-and-eracun.md)

## Reference

- [Endpoint reference](reference.md): every operation of the contract with its status and scopes
- OpenAPI specifications: [release](../openapi/openapi.yaml) (implemented operations only) and
  [preview](../openapi/openapi-preview.yaml) (implemented and planned), also as JSON, with a
  [manifest](../openapi/manifest.json)
- [API changelog](api-changelog.md): changes of the API contract
- [Integration examples](../examples/README.md): cURL, PHP, Python, JavaScript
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
