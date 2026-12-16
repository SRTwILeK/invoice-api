# Publication rules and the contract export

This repository is public (decision D06). The EasyInvoice backend repository, which holds the authoritative API
contract (decision D03), is private. This document draws the line between them and describes how contract content
crosses it.

## Responsibilities

| | Private backend repository (project API-01) | This public repository (project API-DEV) |
| --- | --- | --- |
| API contract (`openapi.yaml`, contract documents) | **owns it**: the only authority | publishes filtered exports; never edits them by hand |
| Server implementation, route table, database, deployment | owns it | never sees or copies it |
| Which operations exist (`x-status`) | decides | reports it |
| Which operations are released | decides by its contract status | publishes the release specification accordingly |
| Developer documentation | internal implementation notes | public developer documentation, written fresh in English |
| Developer tools (Core, Explorer, Test Runner) | none | owns them |
| Contract defects found here | fixes them (API-01) | reports them; does not work around them in the export |

The backend repository is **read-only** for this project: API-DEV sessions read it as a reference and never modify,
commit to, or push it.

## What may be published

Published here may be only:

- the public API contract, as produced by the export: operations, parameters, schemas, error codes, and the
  vendor extensions listed below
- developer documentation written for external developers
- synthetic examples
- the developer tools' own source code

Never published here (also see [SECURITY.md](../SECURITY.md)):

- private backend source code, or excerpts of it, including internal class, function, table and file names
- internal architecture documents, implementation notes, task documents, audit reports and their findings
- internal decision and audit identifiers of the backend project, commit references of the private repository,
  migration numbers
- real credentials, customer data, invoices, production responses, server configuration, internal host names
- absolute paths of anyone's machine

Contract **documents** of the backend (authentication, environments, permissions, idempotency and the others) are
not copied. The public documentation explains the same contract in new text, for external developers, without
implementation detail.

## The contract export

Source: the backend contract `docs/api/openapi.yaml` of the backend repository at a recorded Git revision.
Output: `openapi/` in this repository.

| File | Content |
| --- | --- |
| `openapi/openapi.yaml`, `openapi/openapi.json` | **release** specification: only released operations, only the schemas they reach |
| `openapi/openapi-preview.yaml`, `openapi/openapi-preview.json` | **preview** specification: released and planned operations, each with its `x-status` |
| `openapi/manifest.json` | source revision and contract version, generation time, export tool version, the operation lists of both specifications, file checksums |

Rules:

1. **One run, one source.** All five files come from one run over one source revision. Neither specification is
   ever maintained on its own (decision D04).
2. **Repeatable.** The same source revision gives byte-identical output (stable key order, no timestamps except in
   the manifest).
3. **Release selection.** The release specification contains the operations that the contract marks
   `x-status: available` (the default rule; to be confirmed by the owner in M01). It never contains a planned
   operation. Schemas, parameters and responses that only planned operations use are removed from it.
4. **Filtering.** Every description and extension value is checked against the publication rules above.
   Internal references (internal class names, internal document paths, internal decision IDs, migration numbers,
   notes about internal tasks) are removed or rewritten. The export **fails** when it finds content it cannot
   classify, rather than publishing it.
5. **Validation.** Both specifications must pass an OpenAPI 3.1 validator, and every `$ref` must resolve, before
   files are written.
6. **Review.** The diff of `openapi/` is reviewed like any other change before it is committed.
7. **No contract changes here.** If the export reveals a contract defect, it is reported to the backend project;
   the export is not patched to hide it.
8. **Licence.** The licence of the published specification files is decided by the owner before the first export
   is committed (the backend contract currently states a proprietary licence; it is never changed by this project).

Milestone API-DEV-M01 implements the export as a simple, repeatable script. Milestone M07 automates it
(change detection, CI checks); it does not replace it.

## Vendor extensions

The export keeps the API-relevant vendor extensions of the contract:

| Extension | Where | Meaning |
| --- | --- | --- |
| `x-status` | operation | `available` (implemented) or `planned` |
| `x-environments` | operation | environments the operation exists in (`demo`, `prod`) |
| `x-scopes` | operation | scopes the key must hold (all of them; `[]` means any valid key) |
| `x-conditional-scopes` | operation | additional scopes the server derives from the request or the target document |
| `x-errors` | operation | operation-specific error codes on top of the common set |
| `x-feature` | operation | the feature that gates the operation's family |
| `x-access-models` | operation | access models allowed to call the operation |
| `x-scope` | response property | scope without which the property is omitted from the reply |

Extensions that only make sense inside the backend project (for example its internal milestone numbers, deferred
route notes, or internal registries) are evaluated in M01 and either removed or rewritten into a public form.

## Checks before every commit

From M01 on, a script and CI run these checks; until then they are done by hand:

- no credential-shaped strings (`inv_demo_…` / `inv_prod_…` with a real-looking secret, private keys, tokens)
- no absolute local paths, no internal host names
- no internal identifiers listed under "Never published"
- examples use reserved example domains (`example.com`, `example.invalid`) and synthetic identifiers
