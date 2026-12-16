# EasyInvoice Developer Tools

Official, free and open-source developer resources for the **EasyInvoice public REST API**:

- **Developer documentation**: how to authenticate, use the DEMO and PROD environments, handle errors, and build invoice workflows.
- **OpenAPI reference**: release and preview specifications, generated from the single authoritative EasyInvoice API contract.
- **API Explorer**: a local, browser-based graphical tool for exploring and testing the EasyInvoice API.
- **API Test Runner**: an automated test runner for EasyInvoice API integrations, usable from the command line and from the Explorer.

> **Status: early development.** Milestone API-DEV-M00 (initialization) is complete; API-DEV-M01 (public
> documentation and contract) is in progress. No tool is usable yet. The roadmap is in [docs/roadmap.md](docs/roadmap.md). The current state of the
> EasyInvoice API itself is in [docs/api-status.md](docs/api-status.md).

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

## Planned layout

```text
openapi/          release and preview OpenAPI specifications (YAML and JSON) and their manifest
docs/             developer documentation and project documents
packages/core     the shared API Core (transport, authentication, environments, validation, redaction)
packages/explorer the API Explorer (local server and browser UI)
packages/test-runner  the API Test Runner (CLI)
examples/         synthetic integration examples (cURL, PHP, Python, JavaScript)
tests/            unit, contract and suite tests
tasks/            milestone task documents
```

Folders appear when the milestone that needs them starts; see [docs/architecture.md](docs/architecture.md).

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

- Developer tools, source code and examples: [MIT](LICENSE).
- Public documentation (`docs/` and other prose documentation): [Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).
- The licence of the published OpenAPI specification files is not decided yet (see [docs/roadmap.md](docs/roadmap.md), API-DEV-M01). Until it is, no OpenAPI specification is published in this repository.

© 2026 KRK TODAY d.o.o. "EasyInvoice" is a product name of KRK TODAY d.o.o.; the licences above do not grant trademark rights.
