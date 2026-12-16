# API-DEV-M00: Initialization

Status: **DONE / ACCEPTED** (accepted by the owner on 2026-12-16)

## Goal

Establish the repository's role, record the owner's decisions, document architecture, security and publication
rules, define the roadmap and a task for every milestone, so that API-DEV-M01 can start immediately.

## Scope

1. Inspect this repository and the backend repository (read-only).
2. Read the backend API contract documents, the OpenAPI contract and the implemented route table.
3. Create the project documents: README, CLAUDE.md, LICENSE, SECURITY, CONTRIBUTING, CHANGELOG, .gitignore,
   `docs/architecture.md`, `docs/roadmap.md`, `docs/decisions.md`.
4. Record owner decisions D01–D07.
5. Document the public/private responsibility boundary and the publication rules (`docs/publication.md`).
6. Document the current API state in publishable form (`docs/api-status.md`).
7. Create a task document for every milestone (this folder).
8. Check the repository content for credentials, customer data and private implementation detail.

## Out of scope

Code of any kind (Core, Explorer, Test Runner, export script), `package.json`, OpenAPI files, SDKs, MCP server,
documentation website, changes to the backend repository, requests to any server.

## Acceptance criteria

- The repository's role is unambiguous (README).
- D01–D07 are recorded (`docs/decisions.md`).
- The full roadmap exists (`docs/roadmap.md`) and every milestone is a self-contained task (`tasks/`).
- Security and development rules are recorded (SECURITY.md, CONTRIBUTING.md, CLAUDE.md, `docs/architecture.md`,
  `docs/publication.md`).
- The repository is safe to be public.
- The backend repository is unchanged.
- API-DEV-M01 can start without further preparation.

## Result

Accepted by the owner on 2026-12-16 without a further audit round, and committed to `main`. The backend baseline
found on 2026-12-16 is recorded in [docs/api-status.md](../docs/api-status.md).
