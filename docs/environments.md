# DEMO and PROD

> **Status: implemented**: the two environments, the environment check, the DEMO environment's creation and
> reset, and the business reads and the master data and draft writes of the current contract revision, which use
> DEMO's own data in DEMO. **Planned**: the simulation header and the
> operations that issue documents or start external steps.

EasyInvoice has two explicit, fully separated environments. Every request names one of them in its path.

| | DEMO | PROD |
| --- | --- | --- |
| Base path | `/api/v1/demo/` | `/api/v1/prod/` |
| Key | `inv_demo_<company>.<secret>` | `inv_prod_<company>.<secret>` |
| Purpose | a developer sandbox | the company's real books |
| Business data | its own: contacts, items, documents, payments, files | the company's real data |
| Invoice numbering | its own counters, reset to zero on every reset | the company's real numbering |
| Fiscalization (tax authority) | **simulated**, never sent | real, when the company is authorised |
| eRačun (FINA) | **simulated**, never sent | real, in the company's configured mode |
| E-mail | collected, never delivered | the company's e-mail |
| Exports, reports, backups of the company | never contain DEMO data | PROD only |

The two share **no business data**. An id from one environment means nothing in the other.

## No default, no fallback

The server never guesses the environment:

| Key | Path | Result |
| --- | --- | --- |
| DEMO | `/api/v1/demo/…` | allowed, subject to every other check |
| DEMO | `/api/v1/prod/…` | `403 environment_mismatch` |
| PROD | `/api/v1/demo/…` | `403 environment_mismatch` |
| PROD | `/api/v1/prod/…` | allowed, subject to every other check |
| any | `/api/v1/…` without an environment | `404 environment_required` |

The environment that counts is the one stored with the key when it was created. Editing the prefix of a key does
not change it; the edited key simply no longer verifies (`401 unauthorized`).

**Make DEMO your default** in configuration, tests and tooling, and require an explicit choice for PROD. The
developer tools in this repository do exactly that.

## The DEMO environment

- **Created automatically** when the company's first DEMO key is created. A company that never creates a DEMO
  key has no DEMO environment.
- One DEMO environment per company; any number of DEMO keys can use it.
- It starts **empty of real data**. It carries the company's own seller identity and basic settings (so documents
  can be issued) and a few **sample records** marked `sample: true` (for example a consumer contact, a business
  contact and two items), so a first call has something to work with. It never contains PROD customers, items,
  invoices or payments.
- Revoking the last DEMO key does not delete the environment.

### Reset

The company administrator can reset the DEMO environment in the web application. A reset:

- **deletes all DEMO business data**: contacts, items, documents, payments, numbering, external references,
  idempotency records, simulated results, files;
- **keeps** the DEMO keys, their scopes and the integration settings;
- **never touches PROD** business data.

While a reset runs, DEMO requests get `503 environment_resetting` with `Retry-After`. A write that started before a
reset and would land after it is refused with `409 environment_reset`. After a reset, ids and references you stored
from DEMO are invalid; a numeric id can come back for a different, new record.

**Stop your integration's DEMO traffic before a reset** and clear what it stored about DEMO records afterwards.

## Simulated external services in DEMO (planned)

Issuing documents is planned (see [invoice workflows](workflows/invoices.md)). When it is available, DEMO will
simulate fiscalization and eRačun instead of contacting the tax authority or FINA. A simulated result is marked
`"simulated": true` and never looks like an official confirmation. You will be able to choose the simulated outcome
per request with the `X-EasyInvoice-Simulate` header (DEMO only; PROD answers `400 simulation_not_allowed`):

| Value | Simulated outcome |
| --- | --- |
| `fiscalization=success` (default) | confirmed at once |
| `fiscalization=failure` | refused |
| `fiscalization=timeout` | pending at first, confirmed on a later check |
| `fiscalization=unknown` | outcome unknown until the operation is retried |
| `eracun=accepted`, `eracun=rejected`, `eracun=timeout` | the same shapes for eRačun |

Combine values with a comma: `X-EasyInvoice-Simulate: fiscalization=timeout,eracun=accepted`. The
[capabilities](capabilities.md) reply of a DEMO key lists the values the server accepts (`demo.simulate_values`).
See [fiscalization and eRačun](workflows/fiscalization-and-eracun.md).

One external check is real in DEMO as well: the EU VIES VAT number lookup (`POST /contacts/{id}/vies`;
its evidence stays in DEMO), because it is a read-only validation without financial effect.

## A company with logins disabled

If a company's access is disabled, every API request of that company is refused with `403 company_state`, in both
environments, including `GET /me` and `GET /capabilities`. DEMO is not a way around it.

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
