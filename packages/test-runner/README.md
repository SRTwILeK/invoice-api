# EasyInvoice API Test Runner

> **Status: implemented** (API-DEV-M04, in review). Read-only suites: connection, authentication, capabilities,
> environment isolation, endpoint smoke tests, informational reports, contract validation. **Business workflow suites** (the acceptance
> suite for the document workflows: contacts, items, drafts, issuing, idempotency, external references, payments, storno, credit
> and debit notes, advances and their settlement, margin-scheme documents, fiscalization and eRačun simulation, operations, retry and send
> of fiscalization and eRačun, permissions, write isolation): implemented, **DEMO only, opt-in**. They run against the published contract
> (revision 2026-12-25.r42, see [Contract revisions](#contract-revisions)); a later candidate revision can be loaded
> with `--candidate-spec`, and a run passing against a candidate does not make that contract accepted or released.

Automated tests of an EasyInvoice API server, for integrators and for the API's own acceptance and regression
testing: read-only by default; the business workflow suites write to DEMO only, never by default and never to
PROD. One engine, two interfaces:

- the **command line**: `npm run api:test` (also for CI);
- the **API Explorer**: the *Test Runner* page ([packages/explorer/README.md](../explorer/README.md#test-runner)).

Both use the same engine and the shared API Core ([packages/core](../core/README.md)): the same HTTP client,
validation (Ajv, JSON Schema 2020-12), authentication handling, DEMO/PROD safety policy and redaction. The runner
adds no HTTP client and no safety rule of its own that the Core could be bypassed with; its own rules only restrict
further.

## Quick start (CLI)

```sh
npm ci
export EASYINVOICE_API_KEY='…'        # your DEMO key; or leave it unset and type it when asked (hidden)
npm run api:test -- --base-url https://your-easyinvoice-server.example
```

```sh
npm run api:test -- --help
npm run api:test -- --list-suites
npm run api:test -- --base-url https://… --suite connection
npm run api:test -- --base-url https://… --suite authentication
npm run api:test -- --base-url https://… --suite smoke,contract --report reports/demo.json
npm run api:test -- --base-url https://… --suite all
npm run api:test -- --connection "My DEMO" --suite business --allow-demo-writes --report reports/m04.json
```

| Option | Meaning |
| --- | --- |
| `--connection <name>` | a connection saved in the API Explorer: its server, environment and **its key from the OS credential store** (saved there with *Remember API key on this device*); excludes `--base-url`, `--env`, `--no-key` |
| `--base-url <url>` | server address (or `EASYINVOICE_BASE_URL`); `https://` required, `http://` only for a local server |
| `--env demo\|prod` | environment (or `EASYINVOICE_ENVIRONMENT`); **default `demo`** |
| `--allow-prod-reads` | required for PROD; then only read-only tests run there |
| `--suite <ids>` | comma-separated or repeated; `all` (default) = every read-only suite; `business` = every business workflow suite plus contract validation |
| `--allow-demo-writes` | required for any business suite: they create data on DEMO. Refused on PROD |
| `--candidate-spec <file>` | test against a local, unpublished candidate specification (YAML or JSON; or `EASYINVOICE_CANDIDATE_SPEC`) instead of `openapi/`; reported as `contract.source: "candidate"`. Its path is never written to a report |
| `--list-suites` | list suites and tests, send nothing |
| `--spec release\|preview` | the specification to test against (default `release`; preview tests implemented operations only) |
| `--openapi-dir <dir>` | folder with the published specifications (default: this repository's `openapi/`) |
| `--report <file>` | write the JSON report (also written for a cancelled run) |
| `--strict` | exit 1 also when a test was skipped |
| `--timeout <ms>` | per-request timeout (default 30000) |
| `--no-key` | run without a key (only tests that need none can pass) |
| `--verbose`, `--no-color` | console output |

**API key:** from a saved Explorer connection (`--connection`: the same credential store and binding to profile,
server and environment as the Explorer; the key stays in memory and is never printed), from
`EASYINVOICE_API_KEY`, or typed at a hidden prompt when the CLI runs in a terminal. A key is
**never** accepted as a command-line argument (arguments end up in shell history and process lists): an argument
that looks like a key is refused with exit code 2, without echoing it. The console shows only the key's hint
(`inv_demo_<company>.[REDACTED]`).

**Exit codes**

| Code | Meaning |
| --- | --- |
| `0` | every executed test passed (skipped tests allowed, unless `--strict`) |
| `1` | a test failed; **or nothing was verified** (every test skipped); or `--strict` and a test was skipped |
| `2` | configuration or start-up error (no server, no key, unknown suite, PROD without opt-in, business suites without `--allow-demo-writes` or on PROD, key as argument, unknown saved connection or no saved key); nothing was sent |
| `130` | cancelled with Ctrl+C: the active request is aborted, no further test runs, the partial report is written with `"outcome": "cancelled"`, `"complete": false`. A second Ctrl+C exits immediately |

A run with only skipped tests is never presented as a successful API run: it ends as **NOT VERIFIED**, exit 1.

## Suites

Run order is fixed (shared prerequisites first, contract validation last). `--list-suites` prints every test.

| Suite | Tests | Requests |
| --- | --- | --- |
| `connection` | reachability; `GET /me` (identity, schema, fields the tools rely on); `GET /capabilities` (schema); API version and contract revision against the selected specification; environment reported by the server | 2 |
| `authentication` | the configured key is accepted; a missing key, an invalid key and a key of the other environment are rejected | 3 negative (DEMO only), `/me` reused |
| `capabilities` | scopes agree between `/me` and `/capabilities`; access model; environment (no DEMO block on PROD); availability and runtime blockers; rate-limit metadata; how the contract's operations stand for this key | none (reuses) |
| `environment` | key prefix (local); every request of the run addressed `/api/v1/{env}/` (local); the other environment's path is refused by the Core before sending (local); a key of the other environment is rejected (remote, reused from `authentication`); business-data isolation (always **SKIPPED**: not verifiable with one connection) | 0–1 |
| `smoke` | every implemented `GET` operation of the selected specification (except `/me`, `/capabilities`): HTTP 200 matching its response schema. An operation for other access models than the key's (the reports: company-model keys only) is SKIPPED | one per usable operation |
| `reports` | where the contract has them (r14 and later): the sales report (default and over all years), the VAT report (a month, the default = the previous month, a quarter; two periods and more than 366 days refused with 400 `validation_failed`) and the receivables at a date; where the contract has it (r15 and later), the margin-scheme report of the previous month. Checks the shared envelope (`informational: true`, a `notice`, decimals as strings, `truncated`) and the period, not the company's figures. Company-model keys only (another key: SKIPPED); a company without the margin scheme: that test SKIPPED `not-configured` | up to 9, of the `reports` rate class |
| `bank` | where the contract has them (r19 and later; company-model keys, `bank.transactions.read`): the accounts of the imported statements; a page of transactions with consistent paging (`page`, `limit`, `total`, `has_more`); credits only, oldest first; one transaction with its outgoing-invoice match candidates; an unknown transaction (404). A DEMO ledger is usually empty (statements are imported in the web application only): the filter test and the single-transaction read are then SKIPPED | up to 5 |
| `attendance` | where the contract has them (r19 and later; company-model keys, `attendance.read`): employees; projects; the saved sheets of the current year (no year given) and of January; one sheet with its days; an unknown sheet (404). Without saved sheets the month filter and the single-sheet read are SKIPPED | up to 6 |
| `master-data` … `write-isolation` | the business workflow suites: see [Business workflow suites](#business-workflow-suites). DEMO only, `--allow-demo-writes`, never in `all` | writes on DEMO |
| `contract` | every response of the run: documented status, success schemas, required fields, error envelopes, content type, `X-Request-Id`; every request against its request schema | none (reuses); alone: `/me`, `/capabilities`, one error sample |

### Prerequisites and shared requests

- `GET /me` with the configured key is the **connection prerequisite**. If it fails (network, TLS, `401`, …), the
  tests that need a working key are **SKIPPED** (`missing-prerequisite`) instead of sending requests that are
  bound to fail.
- Every distinct request is sent **once per run** and reused: `GET /me` serves six tests in four suites; a list
  read gives the smoke suite its resource ids; the negative environment request serves two suites. A reused request
  is marked `reusedFrom` in the result.
- After a network failure (no HTTP response at all) no further request is sent in that run.

### Smoke tests in detail

- Operations come from the selected **published** specification (`x-status: available`, method `GET`). No
  undocumented route is ever requested.
- **Scopes first:** an operation whose scopes the key lacks is **SKIPPED** (`missing-permission`) without a
  request. A key does not need every scope; this is never a failure.
- **Capabilities second:** a capability that `GET /capabilities` reports as blocked or unknown is **SKIPPED**
  (`not-available`) without a request. A `404`/`405`/`501` or `feature_disabled` for an operation without a resource
  id is also **SKIPPED** (`not-available`): implemented in the contract does not mean available on a server.
- **Parameters:** documented values only; list operations get a small page (`limit=5`, at most the server's
  `page_size_max`); enum path parameters use the first documented value.
- **Resource ids** (`{id}`, `{external_ref}`, `{sku}`) come from the first page of the nearest documented list
  (`/bank/transactions/{id}` → `/bank/transactions`, `/contacts/by-ref/{external_ref}` → `/contacts`). If no resource exists, the test is **SKIPPED** (`missing-prerequisite`). The runner **never creates data** to make a test
  possible.
- **Documents** (`GET /invoices/{id}/pdf`, `/ubl`) are **SKIPPED**: no automatic download of potentially sensitive
  or large documents.
- PASS needs a `2xx` whose body matches the contract. An error response is never a success, however well-formed.

## Results

Every test is **PASS**, **FAIL** or **SKIPPED**. SKIPPED means *not verified*; it is never counted as a success.

| Field | |
| --- | --- |
| `id`, `title`, `suite`, `status` | identification and result |
| `category` | why it failed or was skipped (table below) |
| `reason` | the explanation; for a PASS, a note on what it does **not** prove (where relevant) |
| `verification` | `remote` (verified by the API), `local` (verified by the Core before sending; nothing sent) or `none` |
| `startedAt`, `durationMs` | timing |
| `expected`, `actual`, `checks` | expected and actual behaviour; what was checked |
| `request` | method, operation id, sanitized URL, authentication mode, request validation, `sent`, `reusedFrom` |
| `response` | status, content type, size, duration, request id, API error code and message (the message only locally, not in the report), required scopes, `Retry-After`, schema validation (status, schema, up to 20 issues) |
| `transportError`, `refusal` | for requests without an HTTP response, and for local policy refusals |

| Category | Status | Meaning |
| --- | --- | --- |
| `unexpected-response` | FAIL | the API answered, but not as expected (also: a request without valid credentials was **accepted**) |
| `api-error` | FAIL | an error response where success was expected |
| `contract-mismatch` | FAIL | the response does not match the selected contract |
| `authentication` | FAIL | the configured key was not accepted |
| `network`, `timeout`, `tls` | FAIL | no HTTP response: connection, time limit, or certificate/handshake |
| `missing-permission` | SKIPPED / FAIL | the key lacks a scope (skipped) / the server refuses although the key holds it (failed) |
| `not-available` | SKIPPED | the server does not offer the operation now |
| `missing-prerequisite` | SKIPPED | a prerequisite failed, or no existing resource |
| `not-configured` | SKIPPED | no API key, or a second environment, is configured |
| `policy-refusal` | SKIPPED | refused locally by the safety policy; nothing sent |
| `prod-restricted` | SKIPPED | not run on PROD (no opt-in, or a negative test) |
| `rate-limited` | SKIPPED | the API answered `429`; the request is not repeated |
| `not-verifiable`, `cancelled` | SKIPPED | nothing to check with; the run was cancelled |

**Authentication tests prove credential rejection, nothing more.** A rejected fake key shows that the server
refuses that credential; it does **not** prove that business data is isolated between environments or companies.
Results and reports say so. The server verifies the key before the environment, so a synthetic key of the other
environment is answered `401 unauthorized`; `403 environment_mismatch` (a valid key on the other environment's
path) is accepted as well.

## Business workflow suites

Fourteen suites that create, issue, pay, correct, reverse and settle documents on **DEMO** and check the business rules of
each answer, not only its status and schema. Select them with `--suite business` (or single suites) and confirm
with `--allow-demo-writes`; in the Explorer, *Business* (or *All*: every read-only and business suite) and the DEMO write
opt-in checkbox. **The data they create stays on DEMO**: contacts, items, issued documents and payments are never deleted or
reset.

| Suite | What it checks |
| --- | --- |
| `master-data` | a business and a private contact and an item are created; a repeated external reference returns the same contact (200); by-reference and by-SKU lookups; a contact update; a duplicate SKU is refused |
| `issuing` | a draft is created, validated and replaced with `If-Match` (totals recomputed, new version); a stale version is refused (409 `version_conflict`); a draft has no PDF (409); the draft is issued (number, operation, `simulated: true`); a second issue is refused; create-and-issue in one request; the issued document with its operation; PDF (`%PDF-`) and UBL (Invoice root with the number; skipped where no UBL applies); where the contract returns `Invoice.note` (r13 and later), a draft's note is stored with LF line breaks and trimmed; where the contract has `GET /invoices/{id}/margin-scheme` (r15 and later), an ordinary invoice's record says `applies: false` and nothing else; where the contract has `Invoice.price_basis` (r20 and later), a draft made by the API is `net` and its lines have no `unit_price_gross`; a draft is deleted and gone |
| `idempotency` | a missing required `Idempotency-Key` is refused; the same key and body return the stored reply (same document and number, `Idempotent-Replayed: true`); the same key with another body is refused (409 `idempotency_conflict`); an optional key on a draft create replays too |
| `external-refs` | by-reference lookup with the operation (the recovery path after a lost reply); repeating create-and-issue with the same reference returns the document without a new number (200); different content under that reference is refused; a reference is claimed for an existing document; a deleted draft's reference stays reserved (409 `external_ref_exists`) |
| `payments` | a partial and a full payment with the rollup after each; a payment repeated by its external reference (200, same payment); the payment list; correction (delete, record again); a payment on a draft is refused |
| `reversals` | storno (type 384, gross negated; a second is refused; listed as related); full credit note with settlement (381, `settled: true`; a second is refused; its CN payment row cannot be deleted, 422 `system_payment`); partial credit note (draft, issue, apply-credit → parent partly paid); a credit above the remainder is refused (409 `over_credit`); a debit note drafted and issued (383). Where the contract has `paid_status: reversed`: a stornoed original and its storno are `reversed` (outstanding 0.00) and a credit note's rollup is `credit`; against a contract without that value these two tests are SKIPPED `not-available` |
| `advances` | an advance invoice (kind `advance`, 386; its lines carry a KPD code) is issued and paid in full; a final invoice draft with `settle_advances[]` (the default amount: as much as the advance and the final allow); its settlement plan (`planned`, `room` = gross − settled); the advance candidates of a final draft; plan, change and remove a settlement; more than the advance holds is refused (409 `advance_exhausted`); issuing the final issues the settlement storno (381, gross = −settled) first, lists it in `settlement_stornos[]`, marks the settlement `settled` (room null) and pays the final by the settled amount; create-and-issue with `settle_advances[]` in one request; a fully settled and a stornoed advance (384, `advances.reverse`) hold nothing (409 `advance_exhausted`); a debit note on an advance (422 `unsupported_kind`, `not_debitable`) and the plan of a non-final (422 `unsupported_kind`) are refused. Needs the `advances.*` scopes and `reference_data.read` (for the KPD code) |
| `margin` | where the contract has the margin-scheme writes (r16 and later): an item with the margin treatment (`vat_default: TM`); a margin line (`vat_category: TM`) with its purchase cost (`margin_costs[]`) validated (no refusal, the `margin_scheme` check passed, the preview: sale 1000.00, cost 820.00, margin 180.00, VAT 36.00), drafted and previewed (`GET /invoices/{id}/margin-scheme`: the cost row, `preview`, `issue_check` without refusals, `would_issue` null); a draft without a cost (`preview.problem` `margin_cost_missing`, and its issue refused: 422 `margin_scheme_refused`); the margin invoice issued to a **foreign** business buyer, its record (the unit's root, estimated costs, one ledger row); a cost correction (`POST …/margin-scheme/costs`: `vat_delta` −8.00, costs actual), the same costs again (`changed: false`), a stale base (409 `margin_stale`) and a draft (409 `margin_not_a_unit`) refused; a domestic business margin invoice refused at issue (`margin_eracun_*`; SKIPPED where the DEMO company's FINA pipeline accepts it). From r17: a margin line from an item with a catalogue cost and no `margin_costs` gets one estimated cost row (`source: catalog`; unit cost 33.3333 × 3 = 100.00), and a named `margin_costs: []` leaves the draft without a cost. Needs `margin_scheme.write`, `.read`, `.correct` and a KPD code; a company without the margin scheme: SKIPPED `not-configured` |
| `simulation` | `X-EasyInvoice-Simulate`: fiscalization `success` / `failure` / `timeout` / `unknown` on a consumer invoice, eRačun `accepted` / `rejected` / `timeout` on a domestic business invoice; the operation and step states; the fiscal record (confirmed, JIR `DEMO-…`, `simulated: true`) and the eRačun record; an unknown value is refused and creates nothing |
| `operations` | `GET /operations/{id}` and the list filtered by resource; an unknown id is 404; the simulated timeouts are **polled** after `poll_after_seconds` (about 20 s on a server) until they complete; an unknown fiscal outcome ends in `external_unknown` and stays there; the attention list |
| `recovery` | where the contract has them (r14 and later), on documents issued with a simulated outcome: a fiscalization retry of a simulated `failure` (202, a new `fiscalization.retry` operation of one step, `attempt.outcome` `attempted`, step completed) and of an `unknown` outcome; a retry whose simulated outcome fails again (`attempted`, `attempt.code` `simulated:failure`, step and operation `failed`); its replay with the same `Idempotency-Key` (the same operation, `Idempotent-Replayed`) and the same key with another simulation header (409 `idempotency_conflict`); a second retry that sends nothing (`already_confirmed`); a retry without a key (400) and where fiscalization is not required (409 `not_required`); an eRačun send once a rejected delivery exists (409 `already_submitted`) and of an accepted one (202 `already_delivered`, never 409), the retry of a simulated rejection (`eracun.retry`, attempted), one rejected again (`simulated:rejected`, failed) and of an accepted delivery (`already_delivered`); a first send is not reachable on DEMO (SKIPPED `not-verifiable`); `POST /operations/{id}/retry` without and with `step` (the original operation then shows the step completed) and of the issue step (409 `issue_not_retryable`). The retry's own `X-EasyInvoice-Simulate` chooses its outcome; Porezna and FINA are never reached. A channel the DEMO company does not require is SKIPPED `not-configured` |
| `bank-reconcile` | where the contract has it (r19 and later; company-model keys, `bank.reconcile`): the preview of an allocation to a transaction that does not exist (200, `ok: false`, `entry_not_found`, a 64-hex token); applying it with that token (422 `reconciliation_refused` with its `details`); with another state's token (409 `conflict`, `stale`, the fresh `preview`); without an `Idempotency-Key` (400 `idempotency_key_required`); reversing an unknown allocation (404). Nothing is written: no allocation can hold. A reconciliation that succeeds needs an imported statement and is verified in the web application |
| `permissions` | a write whose scope the key lacks is refused (403 `forbidden` naming it in `required_scopes`); an `include=` whose scope the key lacks is refused. Needs a **restricted DEMO key**: with a key holding every scope both are SKIPPED |
| `write-isolation` | a write addressed to `/prod/` is refused by the Core before sending; a write with a key of the other environment or without a key is rejected and creates nothing (by-reference lookup: 404); every DEMO issue reply of the run says `simulated: true`; every write of the run went to `/api/v1/demo/` |

**How they behave**

- **Unique, repeatable test data.** Each run has a tag (`atr-<UTC time>-<4 random>`) in every external reference,
  SKU, name and idempotency key it creates, so the suites run again and again against the same DEMO company. All
  data is synthetic (OIBs are random numbers with a valid check digit, not anyone's).
- **No reset, no clean-up.** DEMO is never reset. Nothing is deleted afterwards except the drafts a test deletes on
  purpose. The report's `created` lists every contact, item, invoice and payment the run created (type, id, kind,
  status, number, external reference, parent): ids, numbers and references only, no business data.
- **Prerequisites are shared and judged once.** Contacts, the item, drafts and issued documents are created once per
  run and reused. A test whose prerequisite failed is SKIPPED with that reason, never run against missing data.
- **Expected and actual.** Every result states what was expected and what the API answered (status, error code,
  contract validation) and the checked facts; a broken business rule is a FAIL in the category
  `business-assertion` with the rule named (for example `totals.gross 125.01 is not net + VAT (125.00)`).
- **Configuration is not a defect.** A refusal for the DEMO company's set-up (`seller_identity_incomplete`,
  `legal_pending`, `feature_disabled`, …) and a simulated channel the company does not require (no fiscal
  obligation for consumer invoices, no FINA route for business invoices) are SKIPPED `not-configured` with the
  server's reason, never PASSED.
- **A write is never repeated automatically**: no retry after a timeout, a network error or a `429` (that test is
  SKIPPED as not verified). Requests are paced as for the read-only suites; issue operations and reports additionally follow
  the `document_issue` and `reports` rate classes of `GET /capabilities`.
- **PROD: never.** The CLI refuses (exit 2), the Explorer refuses (400), the engine skips every business test
  (`prod-restricted`), the run context refuses every write outside DEMO, and the Core refuses automated PROD
  writes. `simulation_not_allowed` on PROD is therefore not tested.

### Contract revisions

The business suites follow the backend's candidate revisions as they arrive (owner instruction, 2026-12-17: keep
the tool and the documentation in step with API changes). A rule that only a later revision has is checked only
when the loaded contract has it, and is otherwise SKIPPED `not-available`, never failed.

| Revision | What it brings for the suites | Covered by |
| --- | --- | --- |
| `2026-12-17` (r10) | the document workflows: issue, create-and-issue, storno, credit and debit notes, payments, operations, DEMO simulation | all business suites except `advances` |
| `2026-12-17.r11` | advance invoices and their settlement (candidates, plan, issue of the final with settlement stornos); `kind: advance`, `settle_advances[]` | `advances`, `permissions` (`advances.create`) |
| `2026-12-17.r12` | `paid_status: reversed` (a fully stornoed original and its storno); a credit note's rollup is `credit` | `reversals.storno-reversed`, `reversals.credit-note-status` |
| `2026-12-17.r13` | the document note is stored (`Invoice.note`); the Night unit; pass-through lines (`vat_category: N`) | `issuing.note` (the unit and pass-through lines are not tested yet) |
| `2026-12-17.r14` | retry and send of the external steps (fiscalization retry, eRačun send and retry, operation retry; `Operation.attempt`; scopes `fiscalization.retry`, `eracun.send`, `eracun.retry`); informational reports (sales, VAT, receivables; `reports.*.read`, company-model keys) | `recovery`, `reports`, `smoke` (the reports' access model) |
| `2026-12-17.r15` | margin-scheme reads: a document's margin-scheme record and the margin-scheme report (scope `margin_scheme.read`, feature `margin_scheme`; the report for company-model keys). Writes (margin-scheme lines and costs) are not in this revision | `issuing.margin-scheme-none`, `reports.margin-scheme` |
| `2026-12-17.r16` | margin-scheme writes: TM lines and items, `margin_costs[]`, the draft's `preview` and `issue_check`, the validate preview, the cost correction (`margin_scheme.write`, `margin_scheme.correct`), the error `margin_scheme_refused`; the record readable while the feature is off; report availability as in the web application | `margin` |
| `2026-12-17.r17` | catalogue costs: a margin line from a catalogue-costed TM item gets an estimated cost row when the request names no `margin_costs`; named costs (a list, `[]`, `null`) always win | `margin.catalog-cost`, `margin.catalog-cost-named` (gated on the contract revision, as there is no schema change) |
| `2026-12-17.r18` | the margin-scheme report is readable while the `margin_scheme` feature is off (no route is gated by that feature any more; new margin lines, items and documents are still refused, 403 `feature_disabled`) | `reports.margin-scheme`: from r18 a 403 `feature_disabled` naming `margin_scheme` FAILS instead of being SKIPPED `not-configured` (gated on the contract revision) |
| `2026-12-17.r19` | the bank ledger (accounts, transactions, one transaction with match candidates), the reconciliation of bank credits with outgoing invoices (preview with a token, apply with token and `Idempotency-Key`, reverse an allocation; error `reconciliation_refused`) and the attendance reads (employees, projects, sheets); company-model keys, features `bank` and `attendance` | `bank`, `attendance`, `bank-reconcile` |
| `2026-12-18.r20` | the price basis of a document (`Invoice.price_basis`, `InvoiceLine.unit_price_gross`) and the error `price_basis_unsupported` | `issuing.price-basis` (an API draft is `net`). The refusals are not tested: only the web application makes a `gross` document |
| `2026-12-18.r21` | planned webhooks, in the preview specification only; no operation changed | no server test: no server sends webhooks yet. The [webhook tester](#webhook-tester) checks your receiver |
| `2026-12-18.r22` | an item's own VAT rate and price basis (`vat_rate`, `price_basis`, `unit_price_gross`) | no test of its own yet ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)); the items the suites create are priced excluding VAT, and their replies are checked against the new schema |
| `2026-12-19.r23` | the schemas say where a reply contains `null` (`PaymentResult.obligations`, `Invoice.advances` and others); no reply changed | `payments`: every payment reply is checked against the corrected schema. With an older contract, a DEMO server's `obligations: null` FAILS |
| `2026-12-19.r25` | with r24: exchange rates and EUR amounts of documents in other currencies; a credit or debit note repeated with its `external_ref` and other content is `409 external_ref_conflict` | no test of its own yet ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)); every correction the suites create has its own reference |
| `2026-12-20.r27` | a VAT category that contradicts the rate is refused; a refused final invoice issues no settlement storno; details code `pass_through_refused` | no test of its own yet ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)); the suites send no contradictory category |
| `2026-12-21.r38` | with r28 to r37: text the PDF cannot print is refused at issue (`unsupported_characters`); margin-scheme documents issued in DEMO, and a storno or full credit note refused by a margin rule answers `422 margin_scheme_refused`; prices including VAT on API documents and their corrections (PROD does not issue them); a pass-through line on a final invoice with advances in DEMO; exports (`exports.run`); a line at 0 % needs its category; the place of issue (`GET /numbering/places`, `issuing_device`); `409 advance_unpaid` | `smoke` reads `GET /numbering/places` and the export formats where the key holds their scopes; `margin.domestic-refused` is SKIPPED where DEMO issues the domestic margin invoice. No test of its own yet for the rest ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)); the suites print only Latin letters, state the category of every 0 % line and pay their advances in full |
| `2026-12-21.r39` | CSV and XLSX of the lists and reports through the export operations (`filters`, `rows`, `sheets`; `documents` null for a table) | `smoke` reads the export formats where the key holds `exports.run`. No export test of its own yet ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)) |
| `2026-12-22.r41` | with r40: PDFs of issued documents and PDF reports through the export operations; the document lifecycle, `GET /invoices/{id}/lifecycle` | `smoke` reads the lifecycle of a listed document where the server offers it. No test of its own yet for the `include` parts and the PDF exports ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)) |
| `2026-12-25.r42` | `reference.issue_cases` in `GET /capabilities`; issuing refuses `fiscal_execution_not_set`; PROD issues documents with prices including VAT and margin-scheme documents to consumers | the replies of `GET /capabilities` are checked against the new schema. No test of its own yet ([coverage gaps](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19)); the suites never write on PROD |

Revision r42 (which includes r10 to r41) is the **published** contract in [`openapi/`](../../openapi/), published on the owner's instruction as the revision of the production release of 2026-12-25. Nothing here says an
operation is available on your server; only a server's `GET /capabilities` shows that. Use the latest revision the deployed DEMO server reports:
`GET /capabilities` names it in `api.contract`. Against an older server, a test of a newer revision fails or is
SKIPPED `not-available`, depending on whether the loaded contract has the operation.

## DEMO and PROD

| | DEMO (default) | PROD |
| --- | --- | --- |
| Automated reads | yes | only with `--allow-prod-reads` (Explorer: the PROD opt-in), only known, implemented read operations |
| Negative tests (`authentication`, `environment`) | yes | never |
| Business workflow suites (writes) | only selected explicitly, with `--allow-demo-writes` (Explorer: the DEMO write opt-in) | **never** (also refused by the Core's policy) |

- The read-only suites send only `GET` requests. A modifying request is refused by the runner unless it belongs to
  a business suite on DEMO with the opt-in, and on PROD by the Core as well (`prod_automated_write`).
- No DEMO reset, no credential creation, rotation or revocation, no load testing.
- **Rate limits:** the runner paces itself to at most 80 % of the key's per-minute limit (`limits.rate.key_per_minute`
  from `GET /capabilities`; 60 until known) in any rolling minute and waits instead of exceeding it. A `429` is never
  repeated; a `Retry-After` of up to 30 s is waited out before the next request, a longer one stops the run's
  requests. No retry loops on authentication or network failures.
- **No automatic retry** of any request.

## JSON report

`--report <file>` (CLI) and *Export JSON report* (Explorer) produce the same document for the same run.

```json
{
  "reportType": "easyinvoice-api-test-report",
  "reportSchemaVersion": 2,
  "tool": { "name": "easyinvoice-api-test-runner", "version": "0.1.0-dev" },
  "run": { "startedAt": "…", "finishedAt": "…", "durationMs": 812, "outcome": "passed", "complete": true, "suites": ["connection", "smoke"], "tag": null },
  "target": { "baseUrl": "https://your-easyinvoice-server.example", "environment": "demo", "allowProdReads": false, "allowDemoWrites": false, "apiKey": "configured" },
  "contract": { "specification": "release", "source": "published", "revision": "2026-12-16", "apiVersion": "v1", "releaseStatus": "released" },
  "server": { "apiVersion": "1", "contractRevision": "2026-12-16", "environment": "demo", "accessModel": "integration", "scopes": ["company.read"], "rateLimitPerMinute": 60 },
  "summary": { "total": 23, "passed": 9, "failed": 0, "skipped": 14, "requestsSent": 4 },
  "suites": [{ "id": "connection", "title": "Connection and identity", "durationMs": 31, "counts": { "…": 0 }, "tests": ["…"] }],
  "created": [],
  "notes": ["SKIPPED means not verified: it is never a success. …"]
}
```

- `run.outcome`: `passed` (at least one PASS, no FAIL), `failed`, `not-verified` (no PASS and no FAIL),
  `cancelled` (with `complete: false`).
- `run.tag` and `created` (business suites): the run's data tag and the resources it created on DEMO, for example
  `{ "type": "invoice", "id": "1042", "kind": "invoice", "status": "issued", "number": "17-1-1", "externalRef": "atr-…-invoice", "parentId": null, "testId": "issuing.create-and-issue" }`.
- `contract.source`: `published` (`openapi/`) or `candidate` (a local file given with `--candidate-spec`: not the
  accepted contract).
- `reportSchemaVersion` changes when a field changes meaning or disappears; new fields may be added. Version 2 removed
  `response.errorMessage` and replaces other server text by `[server text]`.

**What a report never contains:** API keys or any key-shaped string, `Authorization` headers, cookies, response
bodies (business data, invoice contents, documents), company names, or values taken from existing resources: their
URLs show the template (`/contacts/{id}`). Text the server wrote (error messages, validation details, a value quoted by
a failed check) can name a customer, so the report shows `[server text]` instead; only the contract's own words,
numbers, dates and the run's own ids stay. The full text is in the local results (the Explorer page, the console). The business suites add only what they created themselves: ids,
document numbers and their own run-tagged references. Redacting the key alone would not make an arbitrary response safe to
share, so reports keep metadata only: status, content type, size, timing, request id, API error code,
scope names and validation findings. A report is written only where you ask; nothing is uploaded, there is no
telemetry. Keep reports out of version control (`reports/` and `*.report.json` are git-ignored).

## Programmatic use

```ts
import { ApiClient, createConnection, loadSpecification } from "@easyinvoice/api-core";
import { runTests, serializeReport } from "@easyinvoice/api-test-runner";

const client = new ApiClient(createConnection({ name: "ci", baseUrl, environment: "demo" }, process.env.EASYINVOICE_API_KEY), { registry: loadSpecification(specText) });
const { report } = await runTests({ client, suites: ["connection", "smoke"], signal, onEvent: (e) => { /* progress */ } });
```

Events: `run-start` (planned totals), `suite-start`, `test-start`, `test-end` (result and running counts), `wait`
(pacing), `run-end` (the report).

## Live DEMO acceptance

For the owner, in the Explorer, with an existing DEMO key. Automated tests use only local mock servers. The read-only
suites write nothing; the business suites **create synthetic data that stays on DEMO** (contacts, items, issued DEMO
documents, payments). Nothing is deleted or reset.

1. `npm ci && npm start`. Select the DEMO connection, or add one with its key. Open **Test Runner** and check the
   server, the DEMO badge and the contract revision, 2026-12-25.r42. Nothing was sent yet.
2. Press **All**, confirm *Allow this run to create and change data on DEMO*, then **Run selected tests**. The run takes
   several minutes: it stays within the key's rate limit and waits for two simulated timeouts.
3. **Failed** must be 0. Open each failure: it shows the rule, expected and actual.
   `connection.contract-revision` fails when the server runs another revision; then the rest of the run says little.
4. **Skipped**: every entry has a reason. Expected ones are in the table below.
5. Run it a second time: the same results with a new run tag. Smoke tests that found no resource on an empty company now
   find the data of the first run. Press **Cancel** in a third run: it ends as cancelled and incomplete.
6. **Export JSON report** and look through it: no key, no customer or company name, no server message.
7. The same run on the command line, with a key saved in the Explorer (*Remember API key on this device*):
   `npm run api:test -- --connection "<name>" --suite all,business --allow-demo-writes --report reports/m04-demo.json`.

| Suites | Need | Otherwise |
| --- | --- | --- |
| `reports`, `bank`, `attendance`, `bank-reconcile` | a company-model key with the `reports.*.read`, `bank.*` and `attendance.read` scopes; the bank and attendance features | SKIPPED |
| `bank.transaction`, `bank.transactions-filtered`, `attendance.sheet`, `attendance.sheets-month` | an imported bank statement, a saved attendance sheet of this year | SKIPPED |
| `margin` | the margin scheme switched on for the DEMO company, `margin_scheme.*` scopes | SKIPPED |
| `advances`, `margin` | `reference_data.read` (a KPD code), `advances.*` scopes for the advances | SKIPPED |
| `simulation`, `operations`, `recovery` | a company with a fiscal obligation (consumer invoices) and a FINA route (business invoices) | the tests of the missing channel are SKIPPED |
| `permissions` | a restricted DEMO key, for example without `payments.correct` and `fiscalization.read`; run `permissions` with it separately | SKIPPED with a full key |
| `environment.data-isolation`, `recovery.eracun-first-send`, document downloads in `smoke` | cannot be verified here | always SKIPPED |

Optional check of the PROD protection (sends nothing): `npm run api:test -- --base-url https://… --env prod` ends with
exit code 2.

## Webhook tester

> **Status: planned feature.** No server sends webhooks yet; only the preview specification describes them. The
> tester follows that format (contract revision 2026-12-18.r21). Guide: [Webhooks](../../docs/webhooks.md);
> ready receivers: [PHP and Node.js](../../examples/webhooks/README.md).

Tests **your receiver**, without an EasyInvoice server: it sends signed sample events and judges the replies. In the
Explorer open **Webhooks**; on the command line:

```sh
export EASYINVOICE_WEBHOOK_SECRET=<the secret your receiver uses>
npm run webhook:test -- check --url http://127.0.0.1:4000/webhooks     # all checks
npm run webhook:test -- send --url http://127.0.0.1:4000/webhooks --event payment.recorded --set data.amount=12.50
npm run webhook:test -- sample --event invoice.issued                 # print an event; change it, then --data <file>
npm run webhook:test -- listen --port 4000                            # a correct local receiver to compare with
npm run webhook:test -- listen --port 4000 --reply wrong-recv         # a faulty one, on purpose
```

Every event is filled with synthetic data. Overwrite any part: the whole event (the editor in the Explorer,
`--data`), single fields (`--set`), and in the Explorer also the event id, timestamp and signature.

| Check | A correct receiver |
| --- | --- |
| correct event; the same event again; two signatures (secret rotation) | accepts (`2xx` with the acknowledgement) |
| signature of another secret; no signature; body changed after signing | refuses (`4xx`) |
| signed 10 minutes ago; dated 10 minutes ahead | refuses (`4xx`) |

When the correct event is not accepted, the other checks are *not verified*: refusing everything proves nothing. The
tester cannot see whether a repeated event was processed twice; check that in your system.

**The local receiver's answers.** It answers genuine events correctly unless you choose a fault (`--reply`, or
*Answer to genuine events* in the Explorer): `missing-ack`, `wrong-recv`, `wrong-event-id`, `503` or `timeout`. It marks
a repeated event, shows the raw body, always refuses a forged event, and keeps the last 50 deliveries in memory only.

**Result code.** For a reply that is no valid acknowledgement the tester shows the code EasyInvoice's delivery history
would show: `ack_missing` (empty reply), `ack_invalid_json`, `ack_missing_fields`, `ack_not_acknowledged`,
`ack_event_mismatch`, `ack_hash_mismatch`, `ack_too_large`, `redirect_refused`, `http_<status>`, or a connection code
such as `timeout` or `connect_failed`.

**How a receiver verifies a delivery**

1. Read the **raw body bytes**, before any JSON parsing.
2. Compute the lower-case hex HMAC-SHA256 of `<event id>.<timestamp>.<raw body>` with the whole secret text
   (`whsec_…`) as the key. Event id and timestamp come from `X-EasyInvoice-Event-Id` and `X-EasyInvoice-Timestamp`.
3. Compare it in constant time with every `v1=` value of `X-EasyInvoice-Signature`; one match is enough.
4. Refuse a timestamp more than 5 minutes from your clock, in either direction.
5. Process each event id once; answer a repeat with success again.
6. Check that the event's `ack_hash` is your SEND code, and answer `2xx` with the JSON object
   `{"acknowledged": true, "event_id": "<id>", "ack_hash": "<RECV code>"}`, also for a repeat. The two codes are
   agreed per endpoint: 8 to 128 ASCII characters, different from each other, compared exactly.

A plain `200` is not enough: without the valid acknowledgement, and after a redirect or a refusal (`4xx` except `408`
and `429`), EasyInvoice suspends the endpoint. It tries again later after `408`, `429`, `5xx`, a network error or a
timeout (3 s to connect, 10 s in total), and suspends the endpoint after three such failures in a row.

Secrets come from the environment or the page's memory; they are never saved or logged. The tester sends to https
addresses, or http on this machine, verifies TLS and follows no redirect. EasyInvoice itself delivers to public https
addresses on port 443 only, so a local receiver gets real deliveries only through your own tunnel.

## Development

```sh
npm run test:runner     # this package's tests (loopback mock servers, synthetic keys and data)
npm run check           # everything CI runs
```

Layout: `src/engine.ts` (planning, sequential execution, events, cancellation), `src/context.ts` (the runner's
request rules, shared prerequisites, gates), `src/pacer.ts` (rate-limit pacing), `src/suites/` (one file per suite;
`common.ts` holds the shared response judgement; `business/` the business workflow suites and their shared
support), `src/report.ts` (results and report), `src/cli.ts`. Tests: `test/mock-api.ts` is a configurable mock API
(documented check order, synthetic data, failure injection); `test/business-mock.ts` a stateful mock of the
document workflows, advances, the retry and send of the external steps and the reports (with defect switches),
tested against the published preview specification with those operations marked available (and, for the later
revisions, the few additions they need: the `reversed` status, the retry's simulation header and body,
`Operation.attempt`, the report envelope, `Invoice.note`).

## Limitations

- Some operations have no business suite yet: see the [coverage gaps of M06](../../tasks/API-DEV-M06-business-test-suites.md#coverage-gaps-recorded-2026-12-19).
- Permission enforcement needs a restricted DEMO key. The `advances` suite needs a KPD code from the
  catalogue (`reference_data.read`). The `reports` suite needs a company-model key; it sends up to nine requests of the
  `reports` rate class (10 per minute on the server). The runner paces this class within a run (with `smoke` it waits up
  to a minute); two runs within a minute can still leave tests SKIPPED `rate-limited`. A first eRačun send cannot be tested on DEMO: every DEMO issue on a FINA route records its
  delivery at issue (confirmed by the API team), so `recovery.eracun-first-send` is always SKIPPED.
- A successful bank reconciliation and its reversal cannot be tested through the API on DEMO: statements are
  imported in the web application only, so a DEMO bank ledger is empty. `bank-reconcile` checks the preview and the
  refusals; `bank.transaction` and `attendance.sheet` are SKIPPED without data. No load test: the Test Runner is a
  functional suite that respects `429` and never repeats a write.
- Proof of business-data isolation between environments needs two connections; it is reported as not verified.
- Smoke tests read only the first page of a list, and only resources that already exist.
- Document downloads (PDF, XML) are not part of the smoke suite; the `issuing` suite downloads the PDF and UBL of
  the document it issued.
- JUnit XML output is not offered (JSON only).
