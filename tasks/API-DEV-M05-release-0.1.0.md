# API-DEV-M05: Public v0.1.0 release

Status: not started

## Goal

The first genuinely useful public EasyInvoice developer package (decision D07). Definition of the release:
[docs/roadmap.md](../docs/roadmap.md#first-release-v010).

## Prerequisites

M01–M04 accepted. Independent of how many business operations the backend has implemented.

## Scope

- **Documentation website:** static site generated from `docs/` (choose the simplest suitable generator, or plain
  HTML from Markdown; record the choice), hosted where the owner decides (for example GitHub Pages).
- **Interactive API reference:** rendered from the release specification (an existing OpenAPI renderer, self-hosted
  assets, no third-party trackers); preview specification clearly marked.
- **Installation instructions** for macOS, Windows and Linux.
- **Cross-platform start** of the Explorer and the Test Runner (for example `npx` from the published package, or
  from a clone with `npm start`).
- **Release packaging:** version 0.1.0, CHANGELOG entry, Git tag, GitHub release, and (if the owner decides) npm
  publication.
- **Final public content check** of the whole repository and its history before the release.

## Out of scope

Business test suites beyond those of M04, SDKs, MCP server.

## Acceptance criteria

- A developer with only Node.js LTS installed can follow the instructions on each of the three platforms and call
  `GET /me` on DEMO through the Explorer and through the Test Runner.
- The website and the interactive reference are published and match the release specification.
- The release works against a server that offers only `GET /me` and `GET /capabilities`.
- The content check finds no credentials, customer data or private implementation detail.
