# Milestone tasks

One document per API-DEV milestone. Each is self-contained: goal, prerequisites, scope, deliverables, out of scope,
acceptance criteria. Status overview: [docs/roadmap.md](../docs/roadmap.md).

| Task | Status |
| --- | --- |
| [API-DEV-M00: Initialization](API-DEV-M00-initialization.md) | DONE (accepted) |
| [API-DEV-M01: Public documentation and contract](API-DEV-M01-documentation-and-contract.md) | DONE (accepted) |
| [API-DEV-M02: Shared API Core](API-DEV-M02-api-core.md) | DONE (accepted) |
| [API-DEV-M03: API Explorer V1](API-DEV-M03-explorer.md) | DONE (accepted) |
| [API-DEV-M04: Test Runner V1](API-DEV-M04-test-runner.md) | REVIEW / AWAITING LIVE DEMO ACCEPTANCE |
| [API-DEV-M05: Public v0.1.0 release](API-DEV-M05-release-0.1.0.md) | not started |
| [API-DEV-M06: Business test suites](API-DEV-M06-business-test-suites.md) | not started |
| [API-DEV-M07: Automated contract synchronization](API-DEV-M07-contract-sync.md) | not started |

## Rules for every milestone

- Starts on the owner's instruction; ends in **REVIEW** with a short factual report; the next milestone does not
  start automatically.
- Never modifies the backend repository; reads it only as a reference.
- Every commit is public: [SECURITY.md](../SECURITY.md) and [docs/publication.md](../docs/publication.md) apply.
- No real requests to a PROD server unless the owner instructs it for that milestone.
- Effort proportional to risk; no extra audit or approval cycles beyond the milestone's own REVIEW.
- Commits and pushes only on the owner's instruction.
