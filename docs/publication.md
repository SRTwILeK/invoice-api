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
| `openapi/manifest.json` | API version, contract revision and source checksum, release status, licences, documentation URL, export tool version, counts per specification, every operation with its lifecycle state, file checksums |

Rules:

1. **One run, one source.** All five files come from one run over one source revision. Neither specification is
   ever maintained on its own (decision D04).
2. **Repeatable.** The same source revision and configuration give byte-identical output: the source's key order is
   kept, and there is no timestamp and no private commit id anywhere, not even in the manifest (decision P05).
3. **Release selection** (decision D09). The release specification contains exactly the operations that the contract
   marks `x-status: available`. It never contains a planned operation. Path items left without operations, and the
   schemas, parameters, responses and tags that only planned operations use, are removed from it.
4. **Filtering** (decisions D10, P04). Every `description` and `summary` is either replaced by a reviewed public
   rewrite from `scripts/contract/public-text.json`, or must be free of internal content (internal class and
   function names, internal document paths, internal decision, audit, project and milestone identifiers, migration
   numbers, credentials, absolute paths). Every other string and key of the output is checked against the same
   patterns. Every vendor extension must be listed as public or as removed. The export **fails** on anything it
   cannot classify, rather than publishing it. Free text that describes internal implementation in plain words is
   caught by review: new rewrite rules are part of the reviewed diff.
5. **Validation.** Both specifications must pass an OpenAPI 3.1 validator, and every `$ref` must resolve, before
   files are written.
6. **Review.** The diff of `openapi/` is reviewed like any other change before it is committed.
7. **No contract changes here.** If the export reveals a contract defect, it is reported to the backend project;
   the export is not patched to hide it.
8. **Licence** (decision D08). Both specifications are published under MIT (`info.license`); the documentation's
   CC BY 4.0 licence is named in `info.description`, `externalDocs` and the manifest. The source contract's own licence
   statement is not changed by this project.
9. **Source revision.** The export refuses a source file with uncommitted changes, or one that differs from its
   committed version, unless `--allow-uncommitted` is given for a local trial. Git is used read-only.

Milestone API-DEV-M01 implements the export as a simple, repeatable script. Milestone M07 automates it
(change detection, CI checks); it does not replace it.

### Running the export

Requires the backend repository as a sibling checkout (read access only) and Node.js 22.18 or newer.

```sh
npm ci
npm run export:contract                        # reads ../invoice/docs/api/openapi.yaml, writes openapi/
npm run export:contract -- --source <path>     # another location of the contract
npm run export:contract -- --check             # prove the committed openapi/ matches the source
npm run docs:reference                         # regenerate docs/reference.md from openapi/
npm run check                                  # everything CI runs
```

The settings are in `scripts/contract/publication.config.json` (documentation URL, licences, release status,
public and removed extensions, summaries) and the public text rules in `scripts/contract/public-text.json`. When the
export stops on a text, it prints the JSON Pointer and the source text's SHA-256: write a public rewrite (or confirm
that the text is public and remove the internal part in the backend), add the rule, and review the diff.

### Checks without the private repository

Public CI cannot read the backend, so it cannot repeat the export. `npm run verify:contract` checks the committed
files instead: both specifications are valid OpenAPI 3.1, every `$ref` resolves, YAML and JSON are identical for
YAML 1.1 and 1.2 readers, the release has no planned operation, no removed extension or internal content is present,
the licence is right, and the manifest's counts, operation lists and checksums match the files.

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

Removed by the export (decision D10), with their whole value: `x-milestone` (internal milestone numbers),
`x-deferred-routes` (internal planning notes), `x-unrouted-scopes` (an internal registry note). Any other extension
stops the export until it is classified in `scripts/contract/publication.config.json`.

## Checks before every commit

`npm run check:content` and CI run these checks on every file Git would commit:

- no credential-shaped strings (`inv_demo_…` / `inv_prod_…` with a real-looking secret, private keys, tokens)
- no absolute local paths, no internal host names
- no internal identifiers listed under "Never published"
- examples use reserved example domains (`example.com`, `example.invalid`) and synthetic identifiers

The internal-reference rules apply to tooling as well: scripts, tests, test fixtures and the contract rewrite
configuration (`scripts/contract/public-text.json`). Fixtures that must contain internal-looking text on purpose
use fictional identifiers, and each intentional occurrence is listed in `scripts/lib/content-allowlist.json` as an
exact text for one pattern in one file, with a reason. Any other match in the same file is still reported, an
entry that no longer matches fails the check, and credentials and absolute paths can never be allow-listed. Tests
of the scanner assemble their fictional identifiers at run time, so they need no exceptions.
