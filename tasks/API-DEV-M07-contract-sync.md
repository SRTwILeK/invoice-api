# API-DEV-M07: Automated contract synchronization

Status: not started

## Goal

Automate the contract export that M01 built as a manual, repeatable step, and add the consistency and safety
checks around it. M07 automates the publication process; it does not create it.

## Prerequisites

M01 accepted.

## Scope

- **Automated export:** a workflow that runs the M01 export against a new backend contract revision and proposes the
  result as a pull request in this repository (never a direct push to `main`). How the private source reaches the
  workflow (for example a read-only deploy key, or a run triggered from the backend side) is decided with the owner;
  no private content may be logged by a public workflow.
- **Contract change detection:** a readable summary of added, removed and changed operations, schemas and error
  codes, and of operations moving from planned to released; breaking changes flagged.
- **Documentation consistency:** every released operation is referenced in the documentation; `docs/api-status.md`
  matches the manifest; links resolve.
- **Secret scanning:** a maintained scanner in CI (for example GitHub secret scanning and push protection, or an
  existing open-source scanner) in addition to the M01 content scan.
- **Release validation:** before a tag, all checks plus a clean content scan of the files to be released.
- **GitHub Actions** for all of the above.

## Out of scope

Changing the backend contract or its repository.

## Acceptance criteria

- A new backend contract revision results in a reviewed pull request with the regenerated `openapi/` files and a
  change summary, without manual steps beyond the review.
- A planted fake credential and a planted internal identifier both make CI fail.
- No public workflow log contains private source content.
