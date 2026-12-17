// The engine and the suites against loopback mocks: classification, prerequisites, scopes, contract validation,
// progress, cancellation, the DEMO/PROD rules and what a report may contain.

import assert from "node:assert/strict";
import path from "node:path";
import { after, describe, it } from "node:test";
import { ApiClient, createConnection, type Environment } from "@easyinvoice/api-core";
import { loadRegistry } from "../src/cli.ts";
import { RunContext, Skip } from "../src/context.ts";
import { exitCode, listSuites, runTests, serializeReport, SUITE_IDS, type RunEvent, type SuiteId, type TestCaseResult } from "../src/index.ts";
import { smokeOperations } from "../src/suites/smoke.ts";
import { DATA, REPOSITORY_ROOT, startRunnerMock, type RunnerMock } from "./mock-api.ts";

const registry = loadRegistry(path.join(REPOSITORY_ROOT, "openapi"), "release");
const mocks: RunnerMock[] = [];
after(async () => {
  for (const m of mocks) await m.close();
});

async function mock(options: Parameters<typeof startRunnerMock>[0] = {}): Promise<RunnerMock> {
  const m = await startRunnerMock(options);
  mocks.push(m);
  return m;
}

function client(m: RunnerMock, env: Environment = "demo", key: string | null = m.keys[env]): ApiClient {
  return new ApiClient(createConnection({ name: "t", baseUrl: m.baseUrl, environment: env, timeoutMs: 5000 }, key ?? undefined), { registry });
}

async function run(m: RunnerMock, opts: { suites?: SuiteId[]; env?: Environment; key?: string | null; allowProdReads?: boolean; signal?: AbortSignal; onEvent?: (e: RunEvent) => void } = {}) {
  const env = opts.env ?? "demo";
  return runTests({ client: client(m, env, opts.key === undefined ? m.keys[env] : opts.key), ...(opts.suites ? { suites: opts.suites } : {}), allowProdReads: opts.allowProdReads === true, ...(opts.signal ? { signal: opts.signal } : {}), ...(opts.onEvent ? { onEvent: opts.onEvent } : {}) });
}

const byId = (results: readonly TestCaseResult[], id: string) => {
  const r = results.find((x) => x.id === id);
  assert.ok(r, `no result ${id}`);
  return r;
};

describe("suite discovery and selection", () => {
  it("lists the suites in run order, with the smoke tests from the specification", () => {
    const suites = listSuites(registry);
    assert.deepEqual(suites.map((s) => s.id), [...SUITE_IDS]);
    const smoke = suites.find((s) => s.id === "smoke");
    const reads = registry.list({ status: "available", method: "GET" }).filter((o) => o.operationId !== "me" && o.operationId !== "capabilities");
    assert.equal(smoke?.tests.length, reads.length);
    assert.ok(smoke?.tests.every((t) => t.id.startsWith("smoke.")));
    assert.ok(smokeOperations(registry, "demo").every((o) => o.method === "GET" && o.status === "available"), "only implemented reads");
    assert.equal(suites.find((s) => s.id === "authentication")?.negative, true);
  });

  it("runs only the selected suites, in catalog order", async () => {
    const m = await mock();
    const { report } = await run(m, { suites: ["capabilities", "connection"] });
    assert.deepEqual(report.suites.map((s) => s.id), ["connection", "capabilities"]);
    assert.ok(report.suites.flatMap((s) => s.tests).every((t) => t.suite === "connection" || t.suite === "capabilities"));
  });
});

/** Read operations the read mock does not serve (smoke test id prefixes). */
const NOT_SERVED = ["fiscalization", "eracun", "advance", "operation", "report", "margin", "bankAccountsLedger", "bankTransaction", "attendance"];

describe("a full DEMO run", () => {
  it("passes against a server that offers every read, sends each request once and never writes", async () => {
    const m = await mock();
    const { report, results } = await run(m);
    const failed = results.filter((r) => r.status === "FAIL");
    assert.deepEqual(failed.map((r) => `${r.id}: ${r.reason}`), []);
    assert.equal(report.run.outcome, "passed");
    assert.equal(exitCode(report), 0);
    // The read mock serves the identity, master-data and document reads only, and its example key holds none of the
    // scopes of the later families (document steps, advances, operations, reports, margin scheme, bank, attendance):
    // those reads are SKIPPED (never passed, never failed).
    const LATER = ["reports", "bank", "attendance"];
    for (const suite of LATER) {
      const rows = results.filter((r) => r.suite === suite);
      assert.ok(rows.length > 0 && rows.every((r) => r.status === "SKIPPED" && r.category === "missing-permission"), suite);
    }
    const later = (id: string) => LATER.some((x) => id.startsWith(`${x}.`)) || NOT_SERVED.some((x) => id.startsWith(`smoke.${x}`));
    assert.ok(results.filter((r) => later(r.id) && r.suite === "smoke").every((r) => r.status === "SKIPPED"));
    const skipped = results.filter((r) => r.status === "SKIPPED" && !later(r.id)).map((r) => r.id).sort();
    assert.deepEqual(skipped, ["environment.data-isolation", "smoke.invoicePdf", "smoke.invoiceUbl"]);
    assert.ok(m.requests.every((r) => r.method === "GET"), "only reads");
    assert.ok(m.requests.every((r) => r.url.startsWith("/api/v1/demo/")), "only DEMO paths");
    const sent = m.requests.map((r) => `${r.url} ${r.headers.authorization ?? "-"}`);
    assert.equal(new Set(sent).size, sent.length, "no request is sent twice");
    assert.equal(report.summary.requestsSent, m.requests.length);
    assert.ok(!m.requests.some((r) => r.path.endsWith("/pdf") || r.path.endsWith("/ubl")), "no document download");
  });

  it("is green against a server offering only /me and /capabilities, with the business reads skipped", async () => {
    const m = await mock({ identityOnly: true });
    const { report, results } = await run(m);
    assert.equal(report.run.outcome, "passed");
    for (const r of results.filter((x) => x.suite === "smoke")) {
      assert.equal(r.status, "SKIPPED", r.id);
      assert.ok(["not-available", "missing-prerequisite", "not-verifiable", "missing-permission"].includes(r.category ?? ""), `${r.id}: ${r.category}`);
    }
    assert.equal(byId(results, "smoke.companyGet").category, "not-available");
    assert.equal(byId(results, "smoke.contactGet").category, "missing-prerequisite");
  });
});

describe("classification", () => {
  it("skips operations outside the key's scopes without sending them, and still passes", async () => {
    const m = await mock({ scopes: ["company.read"] });
    const { report, results } = await run(m, { suites: ["connection", "smoke"] });
    assert.equal(byId(results, "smoke.companyGet").status, "PASS");
    const contacts = byId(results, "smoke.contactsList");
    assert.equal(contacts.status, "SKIPPED");
    assert.equal(contacts.category, "missing-permission");
    assert.equal(contacts.skipReason, "not-available");
    assert.ok(!m.requests.some((r) => r.path.startsWith("/contacts") || r.path.startsWith("/invoices")));
    assert.equal(report.run.outcome, "passed");
  });

  it("skips a capability the server reports as blocked", async () => {
    const m = await mock({ blocked: ["items.read"] });
    const { results } = await run(m, { suites: ["smoke"] });
    const items = byId(results, "smoke.itemsList");
    assert.equal(items.status, "SKIPPED");
    assert.equal(items.category, "not-available");
    assert.match(items.reason ?? "", /feature_disabled/);
    assert.ok(!m.requests.some((r) => r.path.startsWith("/items")));
  });

  it("skips reads of a resource when none exists, without creating data", async () => {
    const m = await mock({ empty: true });
    const { results } = await run(m, { suites: ["smoke"] });
    assert.equal(byId(results, "smoke.contactsList").status, "PASS");
    const get = byId(results, "smoke.contactGet");
    assert.equal(get.status, "SKIPPED");
    assert.equal(get.category, "missing-prerequisite");
  });

  it("fails a response that does not match the contract, in smoke and contract validation", async () => {
    const m = await mock();
    m.override = (method, p) => (p === "/company" ? { status: 200, body: { public_id: 42 } } : undefined);
    const { report, results } = await run(m, { suites: ["smoke", "contract"] });
    const r = byId(results, "smoke.companyGet");
    assert.equal(r.status, "FAIL");
    assert.equal(r.category, "contract-mismatch");
    assert.equal(r.response?.validation.status, "invalid");
    assert.ok(r.response?.validation.issues.some((i) => i.path === "body.public_id"));
    assert.equal(byId(results, "contract.success-schemas").status, "FAIL");
    assert.equal(report.run.outcome, "failed");
    assert.equal(exitCode(report), 1);
  });

  it("tells an API error from an undocumented status and a missing envelope", async () => {
    const m = await mock();
    m.override = (_m, p) => (p === "/bank-accounts" ? { status: 500, body: { error: { code: "internal", message: "Synthetic failure.", request_id: "req_x" } } } : p === "/company" ? { status: 418, body: "teapot" } : undefined);
    const { results } = await run(m, { suites: ["smoke", "contract"] });
    const bank = byId(results, "smoke.bankAccountsList");
    assert.equal(bank.category, "api-error");
    assert.equal(bank.response?.errorCode, "internal");
    assert.equal(bank.response?.requestId, "req_mock_0004");
    assert.equal(byId(results, "smoke.companyGet").status, "FAIL");
    const envelope = byId(results, "contract.error-schemas");
    assert.equal(envelope.status, "FAIL");
    assert.match(envelope.reason ?? "", /no API error envelope/);
    assert.equal(byId(results, "contract.request-id").status, "FAIL", "the internal error's request_id differs from X-Request-Id");
  });

  it("does not repeat a rate-limited request and leaves the test unverified", async () => {
    const m = await mock();
    m.override = (_m, p) => (p === "/company" ? { status: 429, body: { error: { code: "rate_limited", message: "Slow down.", request_id: "r", retry_after: 0 } }, headers: { "retry-after": "0" } } : undefined);
    const { results } = await run(m, { suites: ["smoke"] });
    const r = byId(results, "smoke.companyGet");
    assert.equal(r.status, "SKIPPED");
    assert.equal(r.category, "rate-limited");
    assert.equal(m.requests.filter((x) => x.path === "/company").length, 1);
    assert.equal(byId(results, "smoke.bankAccountsList").status, "PASS", "a short Retry-After is waited out, then the run goes on");
  });
});

describe("prerequisites and authentication", () => {
  it("fails the connection with a rejected key and skips dependent tests instead of sending them", async () => {
    const m = await mock();
    const { report, results } = await run(m, { key: `${m.keys.demo.split(".")[0]}.unknownsecretunknownsecret00` });
    const me = byId(results, "connection.me");
    assert.equal(me.status, "FAIL");
    assert.equal(me.category, "authentication");
    for (const id of ["connection.capabilities", "capabilities.scopes", "smoke.companyGet", "connection.api-version"]) {
      const r = byId(results, id);
      assert.equal(r.status, "SKIPPED", id);
      assert.equal(r.category, "missing-prerequisite", id);
    }
    // GET /me once, plus the three negative authentication requests; nothing else.
    assert.equal(m.requests.length, 4);
    assert.equal(report.run.outcome, "failed");
  });

  it("checks credential rejection with synthetic keys and says it is not proof of isolation", async () => {
    const m = await mock();
    const { results } = await run(m, { suites: ["authentication", "environment"] });
    for (const id of ["authentication.missing-key", "authentication.invalid-key", "authentication.wrong-environment-key", "environment.other-environment-key"]) {
      const r = byId(results, id);
      assert.equal(r.status, "PASS", `${id}: ${r.reason}`);
      assert.equal(r.verification, "remote");
      assert.match(r.reason ?? "", /does not prove/);
    }
    assert.equal(byId(results, "authentication.missing-key").request?.auth, "missing");
    assert.equal(byId(results, "environment.other-environment-key").request?.reusedFrom, "authentication.wrong-environment-key", "the request is shared, not repeated");
    const negatives = m.requests.filter((r) => r.headers.authorization !== `Bearer ${m.keys.demo}`);
    assert.equal(negatives.length, 3);
    assert.equal(negatives[0]?.headers.authorization, undefined);
    assert.match(String(negatives[2]?.headers.authorization), /^Bearer inv_prod_.*negative-test-placeholder/);
    const isolation = byId(results, "environment.data-isolation");
    assert.equal(isolation.status, "SKIPPED");
    assert.equal(byId(results, "environment.key-prefix").verification, "local");
    assert.equal(byId(results, "environment.other-path-refused").verification, "local");
  });

  it("fails a negative test whose credential the server accepts", async () => {
    const m = await mock();
    m.acceptAnyKey = true;
    const { report, results } = await run(m, { suites: ["authentication"] });
    for (const id of ["authentication.missing-key", "authentication.invalid-key", "authentication.wrong-environment-key"]) {
      const r = byId(results, id);
      assert.equal(r.status, "FAIL", id);
      assert.equal(r.category, "unexpected-response");
      assert.match(r.reason ?? "", /ACCEPTED/);
    }
    assert.equal(report.run.outcome, "failed");
  });

  it("runs without a key: connection tests skipped, negative tests still checked", async () => {
    const m = await mock();
    const { report, results } = await run(m, { key: null });
    assert.equal(byId(results, "connection.me").category, "not-configured");
    assert.equal(byId(results, "authentication.missing-key").status, "PASS");
    assert.equal(report.target.apiKey, "not configured");
    assert.ok(m.requests.every((r) => !r.headers.authorization || /negative-test-placeholder/.test(r.headers.authorization)));
  });

  it("reports an unreachable server as a network failure and sends nothing more", async () => {
    const m = await mock();
    await m.close();
    const { report, results } = await run(m, { suites: ["connection", "authentication", "smoke"] });
    const reach = byId(results, "connection.reachability");
    assert.equal(reach.status, "FAIL");
    assert.equal(reach.category, "network");
    assert.equal(byId(results, "authentication.missing-key").category, "missing-prerequisite");
    assert.equal(report.summary.requestsSent, 1);
  });
});

describe("progress and cancellation", () => {
  it("reports progress test by test", async () => {
    const m = await mock();
    const events: RunEvent[] = [];
    await run(m, { suites: ["connection"], onEvent: (e) => events.push(e) });
    assert.equal(events[0]?.type, "run-start");
    assert.equal(events.at(-1)?.type, "run-end");
    const starts = events.filter((e) => e.type === "test-start");
    const ends = events.filter((e) => e.type === "test-end");
    assert.equal(starts.length, 6);
    assert.equal(ends.length, 6);
    const first = events.findIndex((e) => e.type === "test-end");
    assert.ok(events.findIndex((e) => e.type === "test-start" && e.index === 2) > first, "a test ends before the next starts");
    const last = ends.at(-1);
    assert.equal(last?.type === "test-end" ? last.counts.total : 0, 6);
  });

  it("cancels the active request and the remaining tests, and marks the run incomplete", async () => {
    const m = await mock();
    m.delayMs = 2000;
    m.delayPath = /^\/company$/;
    const controller = new AbortController();
    const result = run(m, { suites: ["connection", "smoke", "contract"], signal: controller.signal, onEvent: (e) => {
      if (e.type === "test-start" && e.id === "smoke.companyGet") setTimeout(() => controller.abort(), 100);
    } });
    const { report, results } = await result;
    assert.equal(report.run.outcome, "cancelled");
    assert.equal(report.run.complete, false);
    assert.equal(exitCode(report), 130);
    assert.equal(byId(results, "smoke.companyGet").category, "cancelled");
    assert.equal(byId(results, "contract.requests").category, "cancelled");
    assert.equal(results.length, listSuites(registry).filter((s) => ["connection", "smoke", "contract"].includes(s.id)).reduce((n, s) => n + s.tests.length, 0), "every selected test is listed");
    assert.ok(!m.requests.some((r) => r.path === "/bank-accounts"), "nothing is sent after the cancellation");
  });
});

describe("PROD rules", () => {
  it("sends nothing to PROD without the opt-in", async () => {
    const m = await mock();
    const { results } = await run(m, { env: "prod" });
    assert.equal(m.requests.length, 0);
    assert.equal(byId(results, "connection.me").category, "prod-restricted");
  });

  it("with the opt-in, sends only known reads, and no negative test", async () => {
    const m = await mock();
    const { results } = await run(m, { env: "prod", allowProdReads: true });
    assert.ok(m.requests.length > 0);
    assert.ok(m.requests.every((r) => r.method === "GET" && r.url.startsWith("/api/v1/prod/") && r.headers.authorization === `Bearer ${m.keys.prod}`));
    for (const id of ["authentication.missing-key", "authentication.invalid-key", "environment.other-environment-key"]) assert.equal(byId(results, id).category, "prod-restricted", id);
    assert.equal(byId(results, "smoke.companyGet").status, "PASS");
    assert.equal(byId(results, "capabilities.environment").status, "PASS");
  });

  it("refuses an automated write on PROD (Core policy) and every write in the runner", async () => {
    const m = await mock();
    const prod = client(m, "prod");
    const refused = await prod.send({ operationId: "contactCreate", body: { json: { name: "x" } } }, { mode: "automated", allowProdReads: true });
    assert.equal(refused.kind, "refused");
    assert.equal(refused.kind === "refused" ? refused.refusal.code : "", "prod_automated_write");
    // PROD: never, whatever the options; DEMO: only with the DEMO write opt-in.
    const expected = { demo: "policy-refusal", prod: "prod-restricted" } as const;
    for (const env of ["demo", "prod"] as const) {
      const ctx = new RunContext({ client: client(m, env), registry, allowProdReads: true, allowDemoWrites: env === "prod", signal: undefined });
      await assert.rejects(ctx.request({ key: "w", operationId: "invoiceDelete", pathParams: { id: "1" } }), (e: unknown) => e instanceof Skip && e.category === expected[env]);
    }
    assert.equal(m.requests.length, 0);
  });
});

describe("reports", () => {
  it("contain no credentials, no response bodies and no business data", async () => {
    const m = await mock();
    m.override = (_m, p) => (p === "/bank-accounts" ? { status: 500, body: { error: { code: "internal", message: `echo ${m.keys.demo}`, request_id: "r" } } } : undefined);
    const { report } = await run(m);
    const text = serializeReport(report);
    const parsed = JSON.parse(text);
    assert.equal(parsed.reportType, "easyinvoice-api-test-report");
    assert.equal(parsed.reportSchemaVersion, 1);
    for (const secret of [m.keys.demo, m.keys.demo.split(".")[1] as string, m.keys.prod.split(".")[1] as string]) assert.ok(!text.includes(secret), "a key secret leaked");
    assert.ok(!/authorization|bearer/i.test(text), "authorization header in the report");
    for (const marker of [DATA.contact.name, DATA.contact.external_ref, DATA.item.sku, DATA.item.external_ref, DATA.invoice.external_ref, "Example Trade", "HR0000000000000000000", `/${DATA.contact.id}`]) {
      assert.ok(!text.includes(marker), `business data in the report: ${marker}`);
    }
    assert.ok(text.includes("/contacts/{id}") && text.includes("/contacts/by-ref/{external_ref}"), "resource values are shown as templates");
    assert.match(text, /echo inv_demo_a1b2c3d4e5\.\[REDACTED\]/);
    const counts = report.suites.reduce((n, s) => n + s.counts.total, 0);
    assert.equal(counts, report.summary.total);
    assert.equal(report.summary.passed + report.summary.failed + report.summary.skipped, report.summary.total);
  });

  it("a run with only skipped tests is not verified and exits non-zero", async () => {
    const m = await mock();
    const { report } = await run(m, { env: "prod", suites: ["smoke"] });
    assert.equal(report.summary.passed, 0);
    assert.equal(report.run.outcome, "not-verified");
    assert.equal(exitCode(report), 1);
  });
});
