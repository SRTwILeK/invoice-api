# API versioning

> **Status: implemented.**

## Three things with a version

| What | Where | Example |
| --- | --- | --- |
| **API major version** | the URL path | `/api/v1/` |
| **Contract revision** | the specification's `info.version`, `api.contract` in `GET /me` and `GET /capabilities` | `2026-12-25.r42` |
| **Developer tools** | this repository's releases and [CHANGELOG](../CHANGELOG.md) | `0.1.0` (planned) |

## Compatible and breaking changes

Within `v1`, contract revisions only make **additive** changes:

- new operations;
- new optional request fields and parameters;
- new reply fields;
- new error codes, new enum values in replies, new capability ids.

Your client must therefore **ignore reply fields it does not know**, handle unknown error codes as generic errors of
their HTTP status, and accept unknown enum values gracefully. Breaking changes (removing or renaming fields,
changing types or meanings) need a new major version or a separately announced change.

**Planned operations are not covered by this promise.** Their shape may change until they are implemented
(`x-status: available`). Build only on implemented operations.

## Release and preview specifications

Both are generated from the same contract revision by one export run:

| File | Contains | Use it for |
| --- | --- | --- |
| [`openapi/openapi.yaml`](../openapi/openapi.yaml), [`.json`](../openapi/openapi.json) | implemented operations only, with only the schemas they use | client generation, validation, production integrations |
| [`openapi/openapi-preview.yaml`](../openapi/openapi-preview.yaml), [`.json`](../openapi/openapi-preview.json) | implemented and planned operations, each marked by `x-status` | planning, reviewing what is coming |
| [`openapi/manifest.json`](../openapi/manifest.json) | contract revision, operation lists with their status, file checksums, licences, the release status | tooling, change detection |

## Planned, implemented, released, available

Four different facts about an operation:

| State | Meaning | Where you see it |
| --- | --- | --- |
| **Planned** | designed, not implemented | `x-status: planned` in the preview specification |
| **Implemented** | implemented in this contract revision | `x-status: available` |
| **Released** | implemented, in the release specification, and that specification is released | `manifest.json`: `release.status` is `released` and the operation has `released: true` |
| **Available on a server** | usable on a specific server, for a specific company and key, right now | that server's [`GET /capabilities`](capabilities.md) only |

An implemented operation is not necessarily deployed on your server or switched on for your company. Only
capabilities answers that.

## Where changes are announced

- Contract changes: [API changelog](api-changelog.md).
- Developer tools changes: [CHANGELOG.md](../CHANGELOG.md).

---
*Part of the EasyInvoice API developer documentation, licensed under
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).*
