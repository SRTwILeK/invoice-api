# Changelog

All notable changes to the EasyInvoice Developer Tools are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/); versions follow [Semantic Versioning](https://semver.org/).

Changes of the EasyInvoice API itself are recorded in the [API changelog](docs/api-changelog.md).

## [Unreleased]

### Fixed

- Contract export: the committed-source check no longer depends on path arithmetic (failed on Windows) and is
  independent of line-break conversion on checkout.

### Added

- API-DEV-M02 (accepted 2026-12-16): shared API Core in `packages/core` (npm workspace): connection profiles with DEMO default,
  base URL validation and in-memory API keys; native `fetch` transport with timeouts, cancellation, response size
  limit, no redirects and no retries; prepared requests with a redacted inspection form; operation registry built
  from the published release or preview specification; request and response validation (Ajv, JSON Schema
  2020-12); execution policy for DEMO/PROD, manual/automated, applied to the final method and URL; negative testing
  mode and negative authentication; `GET /me` and `GET /capabilities` helpers; redaction; test result primitives;
  tests against loopback mock servers; `npm run test:core`; project decisions P06–P11. Acceptance checks: PROD write
  confirmation bound to the exact request by a fingerprint; `toDiagnostic` keeps binary bodies out of diagnostics
  and reports; response validation on the original content before redaction; authentication headers not
  overridable (regression tests).
- API-DEV-M01 (accepted 2026-12-16; release specification of contract revision 2026-12-16 released): contract export tool (`npm run export:contract`) producing the release and preview
  OpenAPI 3.1 specifications in YAML and JSON with a manifest, deterministically, from the backend contract
  revision 2026-12-16; verification of the published files without the private repository
  (`npm run verify:contract`); public content scan, Markdown link check, generated endpoint reference; public
  developer documentation (getting started, authentication, API keys, DEMO and PROD, permissions, capabilities,
  errors, rate limits, pagination, idempotency, external references, asynchronous operations, invoice workflows,
  fiscalization and eRačun, versioning, API changelog); integration examples for `GET /me` and `GET /capabilities`
  in cURL, PHP, Python and JavaScript; tests; CI; owner decisions D08–D12 and project decisions P01–P05.
- API-DEV-M00 (accepted 2026-12-16): repository initialization: README, licence (MIT for tools, CC BY 4.0 for documentation), security
  policy, contribution guide, architecture, roadmap, owner decisions D01–D07, publication rules, API status
  baseline, and task documents for milestones API-DEV-M00 to M07.
