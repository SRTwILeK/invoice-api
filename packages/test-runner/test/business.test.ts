// The business workflow suites against a stateful loopback mock: the full DEMO run, the DEMO-only and opt-in
// rules, repeatability (unique run tags), defect detection (a rule the server breaks is a FAIL, never a PASS),
// configuration-dependent scenarios (SKIPPED, not PASSED), permission enforcement with a restricted key, and what
// the report says about created resources and credentials.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { ApiClient, createConnection, type Environment } from "@easyinvoice/api-core";
import { runTests, serializeReport, SUITE_GROUPS, WRITE_SUITE_IDS, type SuiteId, type TestCaseResult } from "../src/index.ts";
import { ALL_SCOPES, businessRegistry, startBusinessMock, type BusinessMock } from "./business-mock.ts";

const registry = businessRegistry();
const mocks: BusinessMock[] = [];
after(async () => {
  for (const m of mocks) await m.close();
});

async function mock(options: Parameters<typeof startBusinessMock>[0] = {}): Promise<BusinessMock> {
  const m = await startBusinessMock(options);
  mocks.push(m);
  return m;
}

async function run(m: BusinessMock, opts: { suites?: readonly SuiteId[]; env?: Environment; allowDemoWrites?: boolean; allowProdReads?: boolean; registry?: typeof registry } = {}) {
  const env = opts.env ?? "demo";
  const client = new ApiClient(createConnection({ name: "t", baseUrl: m.baseUrl, environment: env, timeoutMs: 10_000 }, m.keys[env]), { registry: opts.registry ?? registry });
  const result = await runTests({ client, suites: opts.suites ?? SUITE_GROUPS.business, allowDemoWrites: opts.allowDemoWrites ?? true, allowProdReads: opts.allowProdReads === true });
  const results = result.report.suites.flatMap((s) => s.tests);
  return { ...result, results };
}

const byId = (results: readonly TestCaseResult[], id: string) => {
  const r = results.find((x) => x.id === id);
  assert.ok(r, `no result ${id}`);
  return r;
};

const notPassed = (results: readonly TestCaseResult[]) => results.filter((r) => r.status !== "PASS").map((r) => `${r.id}: ${r.status} ${r.category ?? ""} ${r.reason ?? ""}`);

describe("business suites: a full DEMO run", () => {
  it("passes every workflow, lists what it created, polls the simulated timeouts and writes to DEMO only", async () => {
    const m = await mock();
    const { report, results } = await run(m);
    // A key with every scope cannot show a missing-scope refusal: those two are skipped, never passed. The
    // published preview has no paid_status reversed: the two tests of that later rule are skipped as not available.
    assert.deepEqual(notPassed(results).map((x) => x.split(":")[0]), ["reversals.storno-reversed", "reversals.credit-note-status", "permissions.write-without-scope", "permissions.include-without-scope"], notPassed(results).join("\n"));
    assert.equal(byId(results, "reversals.storno-reversed").category, "not-available");
    assert.equal(report.run.outcome, "passed");
    assert.ok(m.writes.length > 30);
    assert.ok(m.requests.every((r) => r.url.startsWith("/api/v1/demo/")), "a request left the DEMO path");
    // Created resources: run-tagged, typed, with the issued numbers; nothing deleted except the marked drafts.
    const tag = report.run.tag as string;
    assert.match(tag, /^atr-\d{14}-[a-z0-9]{4}$/);
    const types = new Set(report.created.map((c) => c.type));
    for (const t of ["contact", "item", "invoice", "payment"]) assert.ok(types.has(t as never), `no ${t} listed`);
    assert.ok(report.created.filter((c) => c.externalRef).every((c) => c.externalRef?.startsWith(tag)), "a created reference lacks the run tag");
    assert.ok(report.created.some((c) => c.type === "invoice" && c.status === "issued" && c.number));
    assert.ok(report.created.some((c) => c.status === "deleted"));
    assert.equal(report.target.allowDemoWrites, true);
    assert.ok(report.notes.some((n) => n.includes(tag)));
    // Business assertions carry expected and actual.
    const issue = byId(results, "issuing.issue");
    assert.ok(issue.expected && issue.actual);
    assert.ok(issue.checks.some((c) => /issued with number/.test(c)));
    assert.equal(byId(results, "operations.poll-fiscal-timeout").status, "PASS");
    assert.equal(byId(results, "operations.unknown-stays").status, "PASS");
  });

  it("can run again against the same DEMO data: a new tag, new references, still green", async () => {
    const m = await mock();
    const first = await run(m, { suites: ["master-data", "issuing", "external-refs", "payments", "contract"] });
    const second = await run(m, { suites: ["master-data", "issuing", "external-refs", "payments", "contract"] });
    assert.notEqual(first.report.run.tag, second.report.run.tag);
    assert.deepEqual(notPassed(second.results), []);
    const refs = (r: typeof first) => new Set(r.report.created.map((c) => c.externalRef).filter(Boolean));
    for (const ref of refs(second)) assert.ok(!refs(first).has(ref), `reference ${ref} reused`);
  });

  it("the report holds no key, no response body and no business data beyond ids, numbers and references", async () => {
    const m = await mock();
    const { report } = await run(m, { suites: ["master-data", "issuing", "payments"] });
    const text = serializeReport(report);
    for (const secret of [m.keys.demo, m.keys.demo.split(".")[1] as string]) assert.ok(!text.includes(secret), "a key secret leaked");
    assert.ok(!text.includes("Testna ulica"), "contact data leaked into the report");
    assert.ok(!text.includes("0".repeat(40)), "a document body leaked into the report");
  });
});

describe("business suites: DEMO only, opt-in", () => {
  it("without the DEMO write opt-in, writes nothing and skips every business test", async () => {
    const m = await mock();
    const { results } = await run(m, { allowDemoWrites: false });
    assert.equal(m.writes.length, 0);
    assert.ok(m.requests.every((r) => r.method === "GET"), "only contract validation's identity reads may be sent");
    for (const r of results.filter((x) => (WRITE_SUITE_IDS as readonly string[]).includes(x.suite))) assert.equal(r.category, "policy-refusal", r.id);
  });

  it("never runs against PROD, even with every opt-in", async () => {
    const m = await mock();
    const { results } = await run(m, { env: "prod", allowDemoWrites: true, allowProdReads: true });
    assert.equal(m.writes.length, 0);
    assert.ok(m.requests.every((r) => r.method === "GET"));
    for (const r of results.filter((x) => (WRITE_SUITE_IDS as readonly string[]).includes(x.suite))) assert.equal(r.category, "prod-restricted", r.id);
  });

  it("is never part of the default selection", async () => {
    assert.ok(!SUITE_GROUPS.all.some((s) => (WRITE_SUITE_IDS as readonly string[]).includes(s)));
  });

  it("refuses a write addressed to PROD before sending, and checks that nothing reached another path", async () => {
    const m = await mock();
    const { results } = await run(m, { suites: ["issuing", "write-isolation"] });
    for (const id of ["prod-path-refused", "other-environment-key", "missing-key", "simulated-markers", "demo-path-only"]) assert.equal(byId(results, `write-isolation.${id}`).status, "PASS", id);
    assert.ok(!m.requests.some((r) => r.url.startsWith("/api/v1/prod/")));
  });
});

describe("business suites: findings", () => {
  it("fails a replay without Idempotent-Replayed, a second issue and wrong totals as business assertions", async () => {
    const m = await mock();
    m.defects = { noReplayHeader: true, secondIssue: true };
    const { results, report } = await run(m, { suites: ["master-data", "issuing", "idempotency"] });
    const replay = byId(results, "idempotency.replay");
    assert.equal(replay.status, "FAIL");
    assert.equal(replay.category, "business-assertion");
    assert.match(replay.reason ?? "", /Idempotent-Replayed/);
    const again = byId(results, "issuing.issue-again");
    assert.equal(again.status, "FAIL");
    assert.match(again.reason ?? "", /ACCEPTED/);
    assert.equal(report.run.outcome, "failed");
    // Wrong totals: the draft FAILS, and what depends on it is skipped with that reason, never run on bad data.
    const m2 = await mock();
    m2.defects = { wrongTotals: true };
    const second = await run(m2, { suites: ["master-data", "issuing"] });
    const draft = byId(second.results, "issuing.draft-create");
    assert.equal(draft.category, "business-assertion");
    assert.match(draft.reason ?? "", /gross/);
    const issue = byId(second.results, "issuing.issue");
    assert.equal(issue.status, "SKIPPED");
    assert.equal(issue.category, "missing-prerequisite");
  });

  it("skips a simulation the DEMO company's set-up does not require, with the reason, instead of passing it", async () => {
    const m = await mock({ fiscalObligor: false, eracunRoute: false });
    const { results } = await run(m, { suites: ["simulation", "operations"] });
    for (const id of ["simulation.fiscal-success", "simulation.fiscal-failure", "simulation.eracun-accepted", "operations.poll-fiscal-timeout", "operations.poll-eracun-timeout"]) {
      const r = byId(results, id);
      assert.equal(r.status, "SKIPPED", id);
      assert.equal(r.category, "not-configured", id);
    }
    assert.equal(byId(results, "simulation.invalid-value").status, "PASS");
  });

  it("verifies permission enforcement with a restricted key and skips what that key cannot do", async () => {
    const m = await mock({ scopes: ALL_SCOPES.filter((s) => s !== "payments.correct" && s !== "fiscalization.read") });
    const { results } = await run(m, { suites: ["permissions", "payments", "simulation"] });
    const write = byId(results, "permissions.write-without-scope");
    assert.equal(write.status, "PASS", write.reason);
    assert.ok(write.checks.some((c) => /paymentDelete without payments\.correct/.test(c)));
    assert.equal(byId(results, "permissions.include-without-scope").status, "PASS");
    assert.equal(byId(results, "payments.correct-delete").category, "missing-permission");
    assert.equal(byId(results, "simulation.fiscal-record").category, "missing-permission");
  });
});

describe("smoke tests with the document operations", () => {
  it("read an issued document's fiscal and eRačun records, take an operation id from the list, and skip a draft's (409) instead of failing", async () => {
    const m = await mock();
    await run(m, { suites: ["issuing"] });
    const { results } = await run(m, { suites: ["smoke"] });
    for (const id of ["smoke.fiscalizationGet", "smoke.eracunGet", "smoke.operationGet"]) assert.equal(byId(results, id).status, "PASS", id);
    // Only a draft: its fiscal record does not exist yet; that is a missing prerequisite, not a defect.
    const drafts = await mock();
    const client = new ApiClient(createConnection({ name: "t", baseUrl: drafts.baseUrl, environment: "demo" }, drafts.keys.demo), { registry });
    const address = { street: "Example Street 1", city: "Zagreb", postal_code: "10000", country: "HR" };
    const contact = await client.send({ operationId: "contactCreate", body: { json: { name: "Synthetic buyer", party_type: "business", address } } }, { mode: "manual" });
    const contactId = contact.kind === "response" && contact.response.body.kind === "json" ? (contact.response.body.json as { id: number }).id : 0;
    const draft = await client.send({ operationId: "invoiceCreate", body: { json: { kind: "invoice", buyer: { contact_id: contactId }, lines: [{ description: "x", quantity: "1", unit_price: "1.00" }] } } }, { mode: "manual" });
    assert.equal(draft.kind === "response" ? draft.response.status : 0, 201);
    const smoke = (await run(drafts, { suites: ["smoke"] })).results;
    for (const id of ["smoke.fiscalizationGet", "smoke.eracunGet"]) {
      const r = byId(smoke, id);
      assert.equal(r.status, "SKIPPED", id);
      assert.equal(r.category, "missing-prerequisite", id);
      assert.match(r.reason ?? "", /draft/);
    }
  });
});

describe("business suites: advances and settlement", () => {
  it("issues an advance, settles it on a final (plan, change, remove, issue) and refuses what the contract refuses", async () => {
    const m = await mock();
    const { results, report } = await run(m, { suites: ["advances", "contract"] });
    assert.deepEqual(notPassed(results), []);
    const issue = byId(results, "advances.final-issue");
    assert.ok(issue.checks.some((c) => /settlement storno .* \(381\) −62\.50/.test(c)), issue.checks.join("; "));
    assert.ok(byId(results, "advances.final-payments").checks.some((c) => c.includes("62.50 outstanding")));
    // The advance, both finals and both settlement stornos are listed with their numbers.
    const issuedDocs = report.created.filter((c) => c.type === "invoice" && c.status === "issued");
    assert.ok(issuedDocs.some((c) => c.kind === "advance"));
    assert.ok(issuedDocs.filter((c) => c.kind === "credit_note").length >= 2);
    assert.ok(m.requests.every((r) => r.url.startsWith("/api/v1/demo/")));
  });

  it("a key without the advance scopes: the suite is skipped, nothing is written", async () => {
    const m = await mock({ scopes: ALL_SCOPES.filter((s) => !s.startsWith("advances.")) });
    const { results } = await run(m, { suites: ["advances"] });
    assert.ok(results.every((r) => r.status === "SKIPPED" && r.category === "missing-permission"), notPassed(results).join("\n"));
    assert.equal(m.writes.length, 0);
  });

  it("without a KPD code (no reference_data.read) the advance cannot be issued: skipped, never passed", async () => {
    const m = await mock({ scopes: ALL_SCOPES.filter((s) => s !== "reference_data.read") });
    const { results } = await run(m, { suites: ["advances"] });
    assert.equal(byId(results, "advances.advance-issue").status, "SKIPPED");
    assert.equal(byId(results, "advances.advance-issue").category, "missing-permission");
    assert.equal(results.filter((r) => r.status === "PASS").length, 0);
  });
});

describe("business suites: the reversed status of a later contract revision", () => {
  const later = businessRegistry({ reversedStatus: true });

  it("a contract with paid_status reversed: a stornoed original and its storno are reversed, a credit note is credit", async () => {
    const m = await mock({ reversedStatus: true });
    const { results } = await run(m, { suites: ["reversals", "contract"], registry: later });
    assert.deepEqual(notPassed(results), []);
    assert.equal(byId(results, "reversals.storno-reversed").status, "PASS");
    assert.equal(byId(results, "reversals.credit-note-status").status, "PASS");
  });

  it("a server that still reports a stornoed invoice as unpaid fails the rule", async () => {
    const m = await mock({ reversedStatus: false });
    const { results } = await run(m, { suites: ["reversals"], registry: later });
    const r = byId(results, "reversals.storno-reversed");
    assert.equal(r.status, "FAIL");
    assert.equal(r.category, "business-assertion");
    assert.match(r.reason ?? "", /expected reversed/);
  });
});
