# EasyInvoice Developer Tools

Official, free and open-source developer resources for the **EasyInvoice public REST API**:

- **Developer documentation**: how to authenticate, use the DEMO and PROD environments, handle errors, and build invoice workflows.
- **OpenAPI reference**: release and preview specifications, generated from the single authoritative EasyInvoice API contract.
- **API Explorer**: a local, browser-based graphical tool for exploring and testing the EasyInvoice API.
- **API Test Runner**: an automated test runner for EasyInvoice API integrations, usable from the command line and from the Explorer.

> **Status: early development.** The documentation, the OpenAPI specifications, the examples, the shared API Core,
> the API Explorer and the API Test Runner are here (not yet released). The EasyInvoice API contract
> implements reads, master data writes and drafts; issuing and the other operations are planned
> ([API status](docs/api-status.md)).

## Documentation

**Start with [Getting started](docs/getting-started.md).** The full index is [docs/README.md](docs/README.md).

| Topic | |
| --- | --- |
| First steps | [Getting started](docs/getting-started.md) · [Authentication](docs/authentication.md) · [API key management](docs/api-keys.md) · [DEMO and PROD](docs/environments.md) |
| Using the API | [Permissions and scopes](docs/permissions.md) · [Capabilities](docs/capabilities.md) · [Error handling](docs/errors.md) · [Rate limiting](docs/rate-limits.md) · [Pagination and filtering](docs/pagination.md) |
| Reliable integrations | [Idempotency](docs/idempotency.md) · [External references](docs/external-references.md) · [Asynchronous operations](docs/operations.md) |
| Workflows (planned) | [Invoices](docs/workflows/invoices.md) · [Fiscalization and eRačun](docs/workflows/fiscalization-and-eracun.md) |
| Reference | [Endpoint reference](docs/reference.md) · [API versioning](docs/versioning.md) · [API changelog](docs/api-changelog.md) · [API status](docs/api-status.md) |
| Code | [Examples: cURL, PHP, Python, JavaScript](examples/README.md) |

## OpenAPI specification

| File | Contents |
| --- | --- |
| [openapi/openapi.yaml](openapi/openapi.yaml) · [.json](openapi/openapi.json) | **release**: the implemented operations only |
| [openapi/openapi-preview.yaml](openapi/openapi-preview.yaml) · [.json](openapi/openapi-preview.json) | **preview**: implemented and planned operations, marked by `x-status` |
| [openapi/manifest.json](openapi/manifest.json) | contract revision, release status, operation lists, checksums |

The files are generated from the authoritative API contract by one export run and are never edited by hand
([publication rules](docs/publication.md)). Current release status: **released** (contract revision 2026-12-17.r19, 67 operations, accepted by the owner for
development on 2026-12-17). Released means published as the public contract, not deployed or enabled on a server:
production verification of this revision is pending, its newest operations are not yet deployed to production, and
the API is not commercially activated for any company yet. See
[versioning](docs/versioning.md#planned-implemented-released-available).

## What this repository is and is not

| This repository is | This repository is not |
| --- | --- |
| The public home of the EasyInvoice API documentation and specification | The EasyInvoice invoicing application or its server |
| A set of developer tools that call the API from **your** machine | A hosted service, proxy or gateway: your requests go straight from your machine to the EasyInvoice server |
| Generated from, and always subordinate to, the authoritative API contract | An independent definition of the API |

The EasyInvoice server-side API is developed separately (project API-01). This repository never changes it.
If the documentation here and the behaviour of an EasyInvoice server disagree, the server's
`GET /capabilities` reply describes what that server can do right now.

## Environments at a glance

EasyInvoice has two explicit, fully separated environments:

| Environment | Base path | Use |
| --- | --- | --- |
| **DEMO** | `/api/v1/demo/` | A developer sandbox. Fiscalization and eRačun are simulated. **The default in every tool here.** |
| **PROD** | `/api/v1/prod/` | The company's real books. The tools here treat it conservatively: see [docs/architecture.md](docs/architecture.md#demo-and-prod-enforcement). |

A key is bound to one environment; it cannot be used in the other.

## Repository layout

```text
openapi/          release and preview OpenAPI specifications (YAML and JSON) and their manifest (generated)
docs/             developer documentation and project documents
examples/         synthetic integration examples (cURL, PHP, Python, JavaScript)
scripts/          contract export, verification, content and link checks, reference generator
tests/            tests and synthetic fixtures
tasks/            milestone task documents
packages/core/    Shared API Core (connections, requests, validation, DEMO/PROD policy)
packages/explorer/ API Explorer: local browser GUI
packages/test-runner/ API Test Runner: test engine, suites and CLI
```

## API Explorer

```sh
npm ci
npm start                # opens the Explorer at http://127.0.0.1:4780/ in your browser
```

A local graphical tool for exploring and testing the API with your own DEMO key. It runs on your computer only and
keeps API keys in memory, or, if you choose to remember one, in your operating system's credential store. Details: [packages/explorer/README.md](packages/explorer/README.md).

## API Test Runner

```sh
export EASYINVOICE_API_KEY='…'                       # your DEMO key (or type it when asked; never as an argument)
npm run api:test -- --base-url https://your-easyinvoice-server.example
npm run api:test -- --list-suites
npm run api:test -- --base-url https://… --suite connection,smoke --report reports/demo.json
```

Automated, read-only checks of a server and key: connection and identity, authentication, capabilities and
permissions, environment isolation, endpoint smoke tests and contract validation. Results are PASS, FAIL or
SKIPPED (never counted as success); exit code 0 only when every executed test passed. DEMO by default; PROD only
with `--allow-prod-reads`, reads only. The same suites run in the Explorer's **Test Runner** page with live
progress and the same JSON report.

The **business workflow suites** (the acceptance suite for the document workflows: issuing, idempotency, external references,
payments, storno, credit and debit notes, advances and their settlement, fiscalization and eRačun simulation,
operations, retry and send of fiscalization and eRačun, permissions) create
data on **DEMO only**: they run only when selected (`--suite business`) and confirmed with `--allow-demo-writes`,
never against PROD. They need a contract with the document operations, which is not published yet (a local
candidate file, `--candidate-spec`). Details: [packages/test-runner/README.md](packages/test-runner/README.md).

## Development

Node.js 22.18 or newer.

```sh
npm ci
npm run check            # type check, tests, contract verification, content scan, link check, reference check
```

Details, including the contract export (which needs read access to the private backend contract), are in
[CONTRIBUTING.md](CONTRIBUTING.md) and [docs/publication.md](docs/publication.md).

## Project documents

- [docs/architecture.md](docs/architecture.md): components, the shared Core, security and DEMO/PROD enforcement
- [docs/roadmap.md](docs/roadmap.md): milestones API-DEV-M00 to M07 and the first release definition
- [docs/decisions.md](docs/decisions.md): approved owner decisions
- [docs/publication.md](docs/publication.md): what may be published here, and how the contract is exported
- [docs/api-status.md](docs/api-status.md): current state of the EasyInvoice API
- [tasks/](tasks/): one task document per milestone
- [SECURITY.md](SECURITY.md): reporting vulnerabilities, rules for repository content
- [CONTRIBUTING.md](CONTRIBUTING.md): how to contribute

## License

| Part | Licence |
| --- | --- |
| Developer tools and source code (API Explorer, Test Runner, shared Core, scripts) | [MIT](LICENSE) |
| OpenAPI specification (`openapi/`) | [MIT](LICENSE) |
| Integration examples (`examples/`) | [MIT](LICENSE) |
| Developer documentation (`docs/` and other prose documentation) | [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/) |

The EasyInvoice application and server are proprietary and not part of this repository (decision D08).

© 2026 KRK TODAY d.o.o. "EasyInvoice" is a product name of KRK TODAY d.o.o.; the licences above do not grant trademark rights.
