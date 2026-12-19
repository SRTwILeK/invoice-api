// The business workflow suites against a stateful loopback mock: the full DEMO run, the DEMO-only and opt-in
// rules, repeatability (unique run tags), defect detection (a rule the server breaks is a FAIL, never a PASS),
// configuration-dependent scenarios (SKIPPED, not PASSED), permission enforcement with a restricted key, and what
// the report says about created resources and credentials.

import assert from "node:assert/strict";
import { after, describe, it } from "node:test";
import { ApiClient, createConnection, type Environment } from "@easyinvoice/api-core";
import { runTests, serializeReport, SUITE_GROUPS, WRITE_SUITE_IDS, type SuiteId, type TestCaseResult } from "../src/index.ts";
import { syntheticSheet, syntheticTransaction } from "./bank-attendance-mock.ts";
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
    // The document note (r13) and the external-step recovery (r14) are not in the preview: every recovery test is skipped as not available.
    // So are the margin-scheme writes (r16) and the bank reconciliation (r19).
    const LATER = ["recovery.", "margin.", "bank-reconcile."];
    const later = results.filter((r) => LATER.some((x) => r.id.startsWith(x)));
    assert.ok(later.length > 0 && later.every((r) => r.status === "SKIPPED" && r.category === "not-available"));
    assert.deepEqual(notPassed(results).filter((x) => !LATER.some((l) => x.startsWith(l))).map((x) => x.split(":")[0]), ["issuing.margin-scheme-none", "issuing.note", "issuing.price-basis", "reversals.storno-reversed", "reversals.credit-note-status", "permissions.write-without-scope", "permissions.include-without-scope"], notPassed(results).join("\n"));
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
    // Only the tests of later revisions (r13 note, r15 margin scheme) are skipped against the preview.
    assert.deepEqual(notPassed(second.results).map((x) => x.split(":")[0]), ["issuing.margin-scheme-none", "issuing.note", "issuing.price-basis"]);
    assert.equal(byId(second.results, "issuing.note").category, "not-available");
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

describe("business suites: retry, send, reports and margin-scheme reads of later contract revisions (r14, r15)", () => {
  const r14 = businessRegistry({ r15: true });

  it("recovers simulated failures (fiscalization, eRačun, an operation's step) and reads the reports", async () => {
    const m = await mock({ accessModel: "company" });
    const { results } = await run(m, { suites: ["issuing", "recovery", "reports", "contract"], registry: r14 });
    // A first eRačun send is not reachable on DEMO (every issue on a FINA route records its delivery): skipped.
    assert.deepEqual(notPassed(results).map((x) => x.split(":")[0]), ["issuing.price-basis", "recovery.eracun-first-send"]);
    assert.equal(byId(results, "recovery.eracun-first-send").category, "not-verifiable");
    assert.ok(byId(results, "recovery.fiscal-fails-again").checks.some((c) => c.includes("fiscalization failed, attempt attempted")));
    assert.ok(byId(results, "issuing.note").checks.includes("note stored with LF line breaks, trimmed"));
    assert.ok(byId(results, "recovery.fiscal-confirmed").checks.some((c) => c.includes("attempt already_confirmed")));
    assert.ok(byId(results, "recovery.fiscal-replay").checks.some((c) => c.startsWith("same operation op_")));
    assert.ok(byId(results, "recovery.operation-retry").checks.some((c) => c.includes("now shows fiscalization completed")));
    assert.ok(byId(results, "reports.vat-default").checks.some((c) => /^period \d{4}-\d{2}-01 – /.test(c)));
    assert.ok(byId(results, "issuing.margin-scheme-none").checks.includes("applies false, nothing else"));
    assert.ok(byId(results, "reports.margin-scheme").checks.some((c) => c.startsWith("report margin_scheme")));
    assert.ok(m.requests.every((r) => r.url.startsWith("/api/v1/demo/")));
  });

  it("a company without the margin scheme: the margin-scheme reads are skipped as not configured, never passed", async () => {
    const m = await mock({ accessModel: "company", marginScheme: false });
    const { results } = await run(m, { suites: ["issuing", "reports"], registry: r14 });
    for (const id of ["issuing.margin-scheme-none", "reports.margin-scheme"]) {
      assert.equal(byId(results, id).status, "SKIPPED", id);
      assert.equal(byId(results, id).category, "not-configured", id);
    }
  });

  it("r18: the margin report is read while the margin scheme is off; a server that still refuses it fails", async () => {
    const r18 = businessRegistry({ r18: true });
    const on = await mock({ accessModel: "company", marginScheme: false, marginReportWhileOff: true });
    const ok = byId((await run(on, { suites: ["reports"], registry: r18 })).results, "reports.margin-scheme");
    assert.equal(ok.status, "PASS", ok.reason);
    const off = await mock({ accessModel: "company", marginScheme: false });
    const bad = byId((await run(off, { suites: ["reports"], registry: r18 })).results, "reports.margin-scheme");
    assert.equal(bad.status, "FAIL", `${bad.category}: ${bad.reason}`);
    assert.equal(bad.category, "business-assertion");
    assert.match(bad.reason ?? "", /r18/);
    // The draft routes still refuse new margin documents: that stays a configuration skip.
    const none = byId((await run(off, { suites: ["issuing"], registry: r18 })).results, "issuing.margin-scheme-none");
    assert.equal(none.status, "SKIPPED");
  });

  it("against a contract without these operations every test is skipped as not available, nothing is written", async () => {
    const m = await mock({ accessModel: "company" });
    const { results } = await run(m, { suites: ["recovery", "reports"] });
    assert.ok(results.every((r) => r.status === "SKIPPED" && r.category === "not-available"), notPassed(results).join("\n"));
    assert.equal(m.writes.length, 0);
  });

  it("a server that sends a confirmed fiscalization again fails the rule", async () => {
    const m = await mock({ accessModel: "company" });
    m.defects.retryResends = true;
    const { results } = await run(m, { suites: ["recovery"], registry: r14 });
    const r = byId(results, "recovery.fiscal-confirmed");
    assert.equal(r.status, "FAIL");
    assert.equal(r.category, "business-assertion");
    assert.match(r.reason ?? "", /expected already_confirmed/);
  });

  it("a company without eRačun: the eRačun recoveries are skipped as not configured, never passed", async () => {
    const m = await mock({ eracunRoute: false });
    const { results } = await run(m, { suites: ["recovery"], registry: r14 });
    for (const id of ["recovery.eracun-send-submitted", "recovery.eracun-retry", "recovery.eracun-delivered", "recovery.operation-retry-eracun", "recovery.fiscal-not-required"]) {
      assert.equal(byId(results, id).status, "SKIPPED", id);
      assert.equal(byId(results, id).category, "not-configured", id);
    }
    assert.equal(byId(results, "recovery.fiscal-retry").status, "PASS");
  });

  it("an integration-model key: reports (suite and smoke) are skipped, never failed", async () => {
    const m = await mock();
    const { results } = await run(m, { suites: ["smoke", "reports"], registry: r14 });
    for (const r of results.filter((x) => x.id.startsWith("reports.") || /^smoke\.report/.test(x.id))) {
      assert.equal(r.status, "SKIPPED", r.id);
      assert.equal(r.category, "missing-permission", r.id);
    }
    assert.equal(results.filter((r) => /^smoke\.report/.test(r.id)).length, 4);
  });
});

describe("business suites: margin-scheme documents of a later contract revision (r16)", () => {
  const r16 = businessRegistry({ r16: true });

  it("validates, drafts, previews and issues a margin invoice to a foreign buyer, corrects its cost and refuses what the contract refuses", async () => {
    const m = await mock({ accessModel: "company" });
    const { results, report } = await run(m, { suites: ["issuing", "margin", "reports", "contract"], registry: r16 });
    // The catalogue costs arrive with r17: skipped as not available against an r16 contract.
    assert.deepEqual(notPassed(results).map((x) => x.split(":")[0]), ["issuing.price-basis", "margin.catalog-cost", "margin.catalog-cost-named"]);
    assert.equal(byId(results, "margin.catalog-cost").category, "not-available");
    assert.ok(byId(results, "margin.validate").checks.includes("margin_scheme: margin 180.00, VAT 36.00"));
    assert.ok(byId(results, "margin.correct").checks.includes("vat_delta -8.00"));
    assert.ok(report.created.some((c) => c.type === "invoice" && c.status === "issued"));
    assert.ok(m.requests.every((r) => r.url.startsWith("/api/v1/demo/")));
  });

  it("r17: a margin line from a catalogue-costed item gets its cost row; named costs win", async () => {
    const m = await mock({ catalogCosts: true });
    const { results } = await run(m, { suites: ["margin", "contract"], registry: businessRegistry({ r17: true }) });
    assert.deepEqual(notPassed(results), []);
    assert.ok(byId(results, "margin.catalog-cost").checks.includes("catalogue cost row 100.00, estimated, source catalog"));
  });

  it("r17: a server that ignores the catalogue cost fails the rule", async () => {
    const m = await mock({ catalogCosts: false });
    const { results } = await run(m, { suites: ["margin"], registry: businessRegistry({ r17: true }) });
    assert.equal(byId(results, "margin.catalog-cost").status, "FAIL");
    assert.equal(byId(results, "margin.catalog-cost-named").status, "PASS");
  });

  it("a key without margin_scheme.write: the margin suite is skipped and writes nothing", async () => {
    const m = await mock({ scopes: ALL_SCOPES.filter((s) => s !== "margin_scheme.write") });
    const { results } = await run(m, { suites: ["margin"], registry: r16 });
    // (The r17 catalogue tests are skipped first as not available against r16.)
    assert.ok(results.every((r) => r.status === "SKIPPED" && (r.category === "missing-permission" || (r.category === "not-available" && r.id.startsWith("margin.catalog")))), notPassed(results).join("\n"));
    assert.equal(m.writes.length, 0);
  });

  it("a company without the margin scheme: new margin documents are skipped as not configured, never passed", async () => {
    const m = await mock({ marginScheme: false });
    const { results } = await run(m, { suites: ["margin"], registry: r16 });
    assert.equal(results.filter((r) => r.status === "PASS").length, 0);
    for (const id of ["margin.item-tm", "margin.validate", "margin.draft"]) assert.equal(byId(results, id).category, "not-configured", id);
  });

  it("a server that overwrites a newer correction fails the rule", async () => {
    const m = await mock();
    m.defects.marginStaleIgnored = true;
    const { results } = await run(m, { suites: ["margin"], registry: r16 });
    const r = byId(results, "margin.correct-stale");
    assert.equal(r.status, "FAIL");
    assert.match(r.reason ?? "", /ACCEPTED/);
  });
});

describe("the price basis of a later contract revision (r20)", () => {
  it("a draft made by the API is net; another basis fails", async () => {
    const m = await mock();
    const registry = businessRegistry({ r20: true });
    const good = byId((await run(m, { suites: ["issuing"], registry })).results, "issuing.price-basis");
    assert.equal(good.status, "PASS", good.reason);
    m.priceBasis = "gross";
    const bad = byId((await run(m, { suites: ["issuing"], registry })).results, "issuing.price-basis");
    assert.deepEqual([bad.status, bad.category], ["FAIL", "business-assertion"]);
  });
});

describe("bank and attendance of a later contract revision (r19)", () => {
  const r19 = businessRegistry({ r19: true });
  const SUITES: SuiteId[] = ["bank", "attendance", "bank-reconcile"];
  const NEED_DATA = ["bank.transactions-filtered", "bank.transaction", "attendance.sheets-month", "attendance.sheet"];
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb", year: "numeric" }).format(new Date());

  it("an empty DEMO ledger and no sheets: the reads and refusals pass, what needs data is skipped, nothing applies", async () => {
    const m = await mock({ accessModel: "company" });
    const { results } = await run(m, { suites: SUITES, registry: r19 });
    assert.deepEqual(notPassed(results).map((x) => x.split(":")[0]), NEED_DATA, notPassed(results).join("\n"));
    for (const id of NEED_DATA) assert.equal(byId(results, id).category, "missing-prerequisite");
    assert.ok(byId(results, "bank-reconcile.preview-unknown").checks.some((c) => c.includes("entry_not_found")));
    // Only POSTs were sent as writes, and none applied anything.
    assert.ok(m.writes.every((w) => w.path.startsWith("/bank/")));
  });

  it("with a transaction and a saved sheet the single reads pass, paging and filters hold", async () => {
    const m = await mock({ accessModel: "company" });
    const y = Number(today);
    m.r19.transactions.push(...Array.from({ length: 12 }, (_v, i) => ({ id: 100 + i, account: { id: 1, iban: null }, status: "BOOK", direction: i % 3 ? "credit" : "debit", amount: "10.00", currency: "EUR", booking_date: `${y}-01-${String(i + 1).padStart(2, "0")}`, reconciliation: { state: "unallocated", allocated: "0.00", allocations: [] } })));
    m.r19.sheets.push({ id: 7, employee_id: 1, employee_name: "Example Employee", year: y, month: 1, signed: {}, totals: {}, days: [] }, { id: 8, employee_id: 1, employee_name: "Example Employee", year: y, month: 2, signed: {}, totals: {}, days: [] });
    const { results } = await run(m, { suites: SUITES, registry: r19 });
    assert.deepEqual(notPassed(results), []);
    assert.ok(byId(results, "bank.transactions").checks.some((c) => c.includes("10 item(s) of total 12, has_more true")));
  });

  it("smoke reads a bank transaction and an attendance sheet from their own lists, and creates nothing", async () => {
    const m = await mock({ accessModel: "company" });
    const ids = ["smoke.bankTransactionGet", "smoke.attendanceSheetGet"];
    const empty = (await run(m, { suites: ["smoke"], registry: r19 })).results;
    for (const id of ids) {
      assert.equal(byId(empty, id).category, "missing-prerequisite");
      assert.match(byId(empty, id).reason ?? "", /No existing resource/);
    }
    m.r19.transactions.push(syntheticTransaction(41, `${today}-01-02`));
    m.r19.sheets.push(syntheticSheet(42, Number(today), 1));
    const { results, report } = await run(m, { suites: ["smoke"], registry: r19 });
    for (const id of ids) assert.equal(byId(results, id).status, "PASS", byId(results, id).reason);
    assert.ok(m.requests.some((r) => r.url.endsWith("/bank/transactions/41")) && m.requests.some((r) => r.url.endsWith("/attendance/sheets/42")));
    assert.ok(serializeReport(report).includes("/bank/transactions/{id}"));
    assert.equal(m.writes.length, 0);
  });

  it("servers that break a rule fail: a stale refusal without its preview, sheets that ignore the month, an apply that ignores the token", async () => {
    const m = await mock({ accessModel: "company" });
    m.r19.defects.staleWithoutPreview = true;
    m.r19.defects.sheetsIgnoreMonth = true;
    m.r19.sheets.push({ id: 9, employee_id: 1, employee_name: "Example Employee", year: Number(today), month: 3, signed: {}, totals: {}, days: [] });
    const { results } = await run(m, { suites: SUITES, registry: r19 });
    assert.equal(byId(results, "bank-reconcile.apply-stale").status, "FAIL");
    assert.match(byId(results, "bank-reconcile.apply-stale").reason ?? "", /preview/);
    assert.equal(byId(results, "attendance.sheets-month").status, "FAIL");
    const n = await mock({ accessModel: "company" });
    n.r19.defects.applyIgnoresToken = true;
    assert.equal(byId((await run(n, { suites: ["bank-reconcile"], registry: r19 })).results, "bank-reconcile.apply-stale").status, "FAIL");
  });

  it("features off: SKIPPED not-configured; an integration-model key: SKIPPED missing-permission; an older contract: not-available", async () => {
    const off = await mock({ accessModel: "company" });
    off.r19.bank = false;
    off.r19.attendance = false;
    const a = (await run(off, { suites: SUITES, registry: r19 })).results;
    assert.ok(a.every((r) => r.status === "SKIPPED" && ["not-configured", "missing-permission", "missing-prerequisite", "not-verifiable"].includes(r.category ?? "")), notPassed(a).join("\n"));
    assert.equal(byId(a, "bank.accounts").category, "not-configured");
    assert.equal(byId(a, "attendance.employees").category, "not-configured");
    const integration = await mock();
    const b = (await run(integration, { suites: SUITES, registry: r19 })).results;
    assert.ok(b.every((r) => r.status === "SKIPPED" && r.category === "missing-permission"), notPassed(b).join("\n"));
    const old = await mock({ accessModel: "company" });
    const c = (await run(old, { suites: SUITES, registry: businessRegistry({ r18: true }) })).results;
    assert.ok(c.every((r) => r.status === "SKIPPED" && r.category === "not-available"), notPassed(c).join("\n"));
    assert.equal(old.writes.length, 0);
  });

  it("pending legal documents: every reconciliation test is SKIPPED not-configured, the reads still pass", async () => {
    const m = await mock({ accessModel: "company" });
    m.r19.legalPending = true;
    const { results } = await run(m, { suites: SUITES, registry: r19 });
    const rec = results.filter((r) => r.suite === "bank-reconcile");
    assert.ok(rec.length === 5 && rec.every((r) => r.status === "SKIPPED" && r.category === "not-configured"), notPassed(rec).join("\n"));
    assert.equal(byId(results, "bank.accounts").status, "PASS");
  });

  it("a PROD connection never runs the reconciliation suite", async () => {
    const m = await mock({ accessModel: "company" });
    const { results } = await run(m, { suites: ["bank-reconcile"], registry: r19, env: "prod", allowDemoWrites: false, allowProdReads: true });
    assert.ok(results.every((r) => r.status !== "PASS"));
    assert.equal(m.writes.length, 0);
  });
});
