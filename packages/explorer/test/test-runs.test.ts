// The Explorer's Test Runner interface: suites, start, progress, cancel, report, session-only history, the PROD
// opt-in, the DEMO write opt-in of the business suites, a local candidate specification, and the same JSON report
// as the CLI for the same run.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { main } from "../../test-runner/src/cli.ts";
import { SUITE_IDS, WRITE_SUITE_IDS } from "../../test-runner/src/index.ts";
import { BUSINESS_OPERATIONS, startBusinessMock } from "../../test-runner/test/business-mock.ts";
import { REPOSITORY_ROOT, startRunnerMock, type RunnerMock } from "../../test-runner/test/mock-api.ts";
import { explorer, type Client } from "./helpers.ts";
import type { TestRunView } from "../src/server/types.ts";

let m: RunnerMock;
let c: Client;
let demo: string;
let prod: string;

async function waitDone(id: string): Promise<TestRunView> {
  for (let i = 0; i < 200; i++) {
    const r = await c.call<TestRunView>("GET", `/test-runs/${id}`);
    if (r.body.status !== "running") return r.body;
    await new Promise((res) => setTimeout(res, 25));
  }
  throw new Error("the run did not end");
}

before(async () => {
  m = await startRunnerMock();
  c = await explorer();
  demo = (await c.call<{ id: string }>("POST", "/connections", { name: "Runner DEMO", baseUrl: m.baseUrl, environment: "demo" })).body.id;
  prod = (await c.call<{ id: string }>("POST", "/connections", { name: "Runner PROD", baseUrl: m.baseUrl, environment: "prod" })).body.id;
  await c.call("PUT", `/connections/${demo}/key`, { apiKey: m.keys.demo });
  await c.call("PUT", `/connections/${prod}/key`, { apiKey: m.keys.prod });
});
after(async () => {
  await c.ex.close();
  await m.close();
});

describe("Explorer Test Runner interface", () => {
  it("lists the suites without sending anything", async () => {
    const r = await c.call<{ suites: Array<{ id: string; tests: unknown[]; writes: boolean }> }>("GET", "/test-suites/release?environment=demo");
    assert.equal(r.status, 200);
    assert.deepEqual(r.body.suites.map((s) => s.id), [...SUITE_IDS]);
    assert.deepEqual(r.body.suites.filter((s) => s.writes).map((s) => s.id), [...WRITE_SUITE_IDS]);
    assert.equal(m.requests.length, 0);
    const none = await c.call<{ error: { code: string } }>("GET", "/test-suites/candidate?environment=demo");
    assert.equal(none.body.error.code, "no_candidate_specification");
  });

  it("needs the session token like every other endpoint", async () => {
    const r = await c.call("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["connection"], allowProdReads: false }, { "X-Explorer-Session": "wrong" });
    assert.equal(r.status, 403);
    assert.equal(m.requests.length, 0);
  });

  it("runs selected suites in the background, reports progress and results, and offers the report", async () => {
    const start = await c.call<TestRunView>("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["smoke", "connection"], allowProdReads: false });
    assert.equal(start.status, 201);
    assert.equal(start.body.status, "running");
    assert.deepEqual(start.body.suites.map((s) => s.id), ["connection", "smoke"], "catalog order");
    const done = await waitDone(start.body.id);
    assert.equal(done.status, "finished");
    assert.equal(done.outcome, "passed");
    assert.equal(done.results.length, done.total);
    const contact = done.results.find((r) => r.id === "smoke.contactGet");
    assert.equal(contact?.builder?.operationId, "contactGet");
    assert.equal(contact?.builder?.pathParams.id, "501", "the builder form (memory only) has the real id");
    assert.match(contact?.request?.url ?? "", /\/contacts\/\{id\}$/, "the result shows the template");
    const report = await c.call<Record<string, unknown>>("GET", `/test-runs/${start.body.id}/report`);
    assert.equal(report.status, 200);
    assert.match(report.headers.get("content-disposition") ?? "", /attachment; filename="easyinvoice-test-report-/);
    assert.ok(!report.text.includes("builder"), "the report has no builder forms");
    assert.ok(!report.text.includes(m.keys.demo.split(".")[1] as string));
    const list = await c.call<{ runs: Array<{ id: string }> }>("GET", "/test-runs");
    assert.equal(list.body.runs[0]?.id, start.body.id);
  });

  it("refuses PROD without the explicit opt-in, before sending anything", async () => {
    const before = m.requests.length;
    const r = await c.call<{ error: { code: string } }>("POST", "/test-runs", { connectionId: prod, spec: "release", suites: ["connection"], allowProdReads: false });
    assert.equal(r.status, 400);
    assert.equal(r.body.error.code, "prod_opt_in_required");
    assert.equal(m.requests.length, before);
    const ok = await c.call<TestRunView>("POST", "/test-runs", { connectionId: prod, spec: "release", suites: ["authentication", "smoke"], allowProdReads: true });
    const done = await waitDone(ok.body.id);
    assert.ok(m.requests.slice(before).every((x) => x.method === "GET" && x.url.startsWith("/api/v1/prod/") && x.headers.authorization === `Bearer ${m.keys.prod}`));
    assert.equal(done.results.find((r) => r.id === "authentication.missing-key")?.category, "prod-restricted");
  });

  it("runs one test run at a time, cancels on request and marks the run incomplete", async () => {
    m.delayMs = 1500;
    m.delayPath = /^\/company$/;
    const start = await c.call<TestRunView>("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["connection", "smoke"], allowProdReads: false });
    const second = await c.call<{ error: { code: string } }>("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["connection"], allowProdReads: false });
    assert.equal(second.status, 409);
    for (let i = 0; i < 100; i++) {
      const v = await c.call<TestRunView>("GET", `/test-runs/${start.body.id}`);
      if (v.body.current?.testId === "smoke.companyGet") break;
      await new Promise((res) => setTimeout(res, 20));
    }
    const early = await c.call<{ error: { code: string } }>("GET", `/test-runs/${start.body.id}/report`);
    assert.equal(early.status, 409, "no report while running");
    await c.call("POST", `/test-runs/${start.body.id}/cancel`);
    const done = await waitDone(start.body.id);
    m.delayMs = 0;
    assert.equal(done.status, "cancelled");
    assert.equal(done.outcome, "cancelled");
    assert.equal(done.results.length, done.total, "the tests that did not run are listed as cancelled");
    assert.ok(done.results.filter((r) => r.category === "cancelled").length > 1);
  });

  it("produces the same JSON report as the CLI for the same run", async () => {
    const dir = mkdtempSync(path.join(tmpdir(), "easyinvoice-explorer-report-"));
    try {
      const file = path.join(dir, "cli.json");
      const code = await main(["--base-url", m.baseUrl, "--suite", "connection,capabilities,smoke,contract", "--report", file], { env: { EASYINVOICE_API_KEY: m.keys.demo }, stdout: { write: () => {} }, stderr: { write: () => {} } });
      assert.equal(code, 0);
      const start = await c.call<TestRunView>("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["connection", "capabilities", "smoke", "contract"], allowProdReads: false });
      await waitDone(start.body.id);
      const fromExplorer = (await c.call("GET", `/test-runs/${start.body.id}/report`)).text;
      // Times, durations and request ids differ between two runs; everything else must be identical.
      const normalize = (text: string) => JSON.stringify(JSON.parse(text), (k, v) => (/At$|durationMs|^requestId$/.test(k) ? undefined : typeof v === "string" ? v.replace(/\d+ ms|req_mock_\d+/g, "#") : v));
      assert.equal(normalize(fromExplorer), normalize(readFileSync(file, "utf8")));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("clears ended runs on request", async () => {
    const r = await c.call<{ runs: unknown[] }>("DELETE", "/test-runs");
    assert.deepEqual(r.body.runs, []);
  });

  it("refuses the business suites without the DEMO write opt-in, and on PROD, before sending anything", async () => {
    const before = m.requests.length;
    const noOptIn = await c.call<{ error: { code: string } }>("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["issuing"], allowProdReads: false });
    assert.equal(noOptIn.status, 400);
    assert.equal(noOptIn.body.error.code, "demo_write_opt_in_required");
    const onProd = await c.call<{ error: { code: string } }>("POST", "/test-runs", { connectionId: prod, spec: "release", suites: ["issuing"], allowProdReads: true, allowDemoWrites: true });
    assert.equal(onProd.status, 400);
    assert.equal(onProd.body.error.code, "business_suites_demo_only");
    const optInOnProd = await c.call<{ error: { code: string } }>("POST", "/test-runs", { connectionId: prod, spec: "release", suites: ["smoke"], allowProdReads: true, allowDemoWrites: true });
    assert.equal(optInOnProd.body.error.code, "business_suites_demo_only");
    assert.equal(m.requests.length, before);
    // With the opt-in against the release contract, which has no document operations yet: skipped, nothing written.
    const ok = await c.call<TestRunView>("POST", "/test-runs", { connectionId: demo, spec: "release", suites: ["issuing"], allowProdReads: false, allowDemoWrites: true });
    const done = await waitDone(ok.body.id);
    assert.equal(done.allowDemoWrites, true);
    assert.match(done.tag ?? "", /^atr-/);
    assert.ok(done.results.every((r) => r.status === "SKIPPED"));
    assert.ok(m.requests.slice(before).every((x) => x.method === "GET"));
  });

  it("runs the business suites against a local candidate specification and lists what they created", async () => {
    const b = await startBusinessMock();
    const dir = mkdtempSync(path.join(tmpdir(), "explorer-candidate-"));
    try {
      const doc = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "openapi", "openapi-preview.json"), "utf8")) as { paths: Record<string, Record<string, Record<string, unknown>>> };
      for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op && typeof op === "object" && BUSINESS_OPERATIONS.includes(String(op.operationId))) op["x-status"] = "available";
      const file = path.join(dir, "candidate.json");
      writeFileSync(file, JSON.stringify(doc));
      const cx = await explorer({ candidateSpec: file });
      try {
        const app = await cx.call<{ candidate: { revision: string } | undefined }>("GET", "/state");
        assert.ok(app.body.candidate?.revision);
        assert.ok(!JSON.stringify(app.body).includes(dir), "the candidate file's path reached the browser");
        const id = (await cx.call<{ id: string }>("POST", "/connections", { name: "Business DEMO", baseUrl: b.baseUrl, environment: "demo" })).body.id;
        await cx.call("PUT", `/connections/${id}/key`, { apiKey: b.keys.demo });
        const start = await cx.call<TestRunView>("POST", "/test-runs", { connectionId: id, spec: "candidate", suites: ["master-data", "issuing"], allowProdReads: false, allowDemoWrites: true });
        assert.equal(start.status, 201, JSON.stringify(start.body));
        let done: TestRunView | undefined;
        for (let i = 0; i < 400 && (!done || done.status === "running"); i++) {
          done = (await cx.call<TestRunView>("GET", `/test-runs/${start.body.id}`)).body;
          await new Promise((res) => setTimeout(res, 25));
        }
        assert.ok(done && done.status === "finished");
        assert.equal(done.outcome, "passed", JSON.stringify(done.results.filter((r) => r.status !== "PASS").map((r) => [r.id, r.reason])));
        assert.ok(done.created.some((x) => x.type === "invoice" && x.number));
        assert.ok(done.results.every((r) => r.builder === undefined), "a candidate run offers no Request Builder link");
        assert.ok(b.requests.every((r) => r.url.startsWith("/api/v1/demo/")));
        const report = (await cx.call<string>("GET", `/test-runs/${start.body.id}/report`)).body as unknown as { contract: { source: string }; created: unknown[] };
        const text = JSON.stringify(report);
        assert.equal(report.contract.source, "candidate");
        assert.ok(!text.includes(dir) && !text.includes(b.keys.demo.split(".")[1] as string));
      } finally {
        await cx.ex.close();
      }
    } finally {
      await b.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
