// Every DEMO/PROD rule: the request is refused before anything is sent. The mock server counts TCP connections,
// so "not sent" means no connection was even opened.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { ApiClient, createConnection, type ExecutionContext, type ExecutionResult, type RefusalCode, type RequestInput } from "../src/index.ts";
import { client, fixtureRegistry, startMock, syntheticKey, type MockServer } from "./helpers.ts";

let mock: MockServer;
before(async () => {
  mock = await startMock();
});
after(() => mock.close());
beforeEach(() => {
  mock.requests.length = 0;
  mock.connections = 0;
});

function refused(r: ExecutionResult, code: RefusalCode): void {
  assert.equal(r.kind === "refused" ? r.refusal.code : r.kind, code, JSON.stringify(r));
  assert.equal(r.sent, false);
  assert.equal(mock.requests.length, 0, "the server received a request");
  assert.equal(mock.connections, 0, "a connection was opened");
}

function sent(r: ExecutionResult): void {
  assert.equal(r.kind, "response", JSON.stringify(r));
  assert.equal(mock.requests.length, 1);
}

const write: RequestInput = { operationId: "invoiceValidate", body: { json: { customer: "c", lines: [{ description: "d", quantity: 1 }] } } };
const read: RequestInput = { operationId: "invoicesList" };

describe("execution policy: DEMO", () => {
  it("allows manual and automated reads and writes", async () => {
    const c = client(mock);
    for (const ctx of [{ mode: "manual" }, { mode: "automated" }] as ExecutionContext[]) {
      for (const input of [read, write]) {
        mock.requests.length = 0;
        sent(await c.send(input, ctx));
      }
    }
  });

  it("refuses an execution without a mode (unknown caller: deny by default)", async () => {
    const c = client(mock);
    refused(await c.send(read, undefined as unknown as ExecutionContext), "execution_mode_required");
    refused(await c.send(read, {} as ExecutionContext), "execution_mode_required");
    refused(await c.send(read, { mode: "batch" } as unknown as ExecutionContext), "execution_mode_required");
  });

  it("refuses a planned operation unless explicitly allowed", async () => {
    const c = client(mock);
    refused(await c.send({ operationId: "invoiceDelete", pathParams: { id: "1" } }, { mode: "manual" }), "operation_planned");
    refused(await c.send({ method: "DELETE", path: "/invoices/1" }, { mode: "manual" }), "operation_planned");
    sent(await c.send({ operationId: "invoiceDelete", pathParams: { id: "1" } }, { mode: "manual", allowPlanned: true }));
  });

  it("does not send a request that violates the contract outside negative mode", async () => {
    const r = await client(mock).send({ operationId: "invoicesList", query: { limit: 0 } }, { mode: "manual" });
    assert.equal(r.kind, "invalid-request");
    assert.equal(mock.connections, 0);
  });

  it("refuses a connection without a key (only negative tests send without one)", async () => {
    refused(await client(mock, { key: null }).send(read, { mode: "manual" }), "missing_api_key");
  });
});

describe("execution policy: PROD", () => {
  const prod = () => client(mock, { environment: "prod" });

  it("never sends an automated write", async () => {
    const c = prod();
    refused(await c.send(write, { mode: "automated" }), "prod_automated_write");
    refused(await c.send(write, { mode: "automated", allowProdReads: true }), "prod_automated_write");
    const p = c.prepare(write);
    refused(await c.execute(p, { mode: "automated", prodWriteConfirmation: p.confirmationTarget }), "prod_automated_write");
    for (const method of ["POST", "PUT", "PATCH", "DELETE"]) {
      refused(await c.send({ method, path: "/x", ...(method === "DELETE" ? {} : { body: { json: {} } }) }, { mode: "automated", allowProdReads: true }), "prod_automated_write");
    }
  });

  it("sends a manual write only with a confirmation of exactly that method and URL", async () => {
    const c = prod();
    const p = c.prepare(write);
    assert.equal(p.environment, "prod");
    refused(await c.execute(p, { mode: "manual" }), "prod_write_confirmation_required");
    refused(await c.execute(p, { mode: "manual", prodWriteConfirmation: { ...p.confirmationTarget, method: "PUT" } }), "prod_write_confirmation_required");
    refused(await c.execute(p, { mode: "manual", prodWriteConfirmation: { ...p.confirmationTarget, url: `${p.confirmationTarget.url}/other` } }), "prod_write_confirmation_required");
    // A confirmation of one request does not confirm another.
    const other = c.prepare({ method: "POST", path: "/invoices", body: { json: {} } });
    refused(await c.execute(other, { mode: "manual", prodWriteConfirmation: p.confirmationTarget, negative: false }), "prod_write_confirmation_required");
    sent(await c.execute(p, { mode: "manual", prodWriteConfirmation: p.confirmationTarget }));
  });

  it("sends a manual read without confirmation", async () => {
    sent(await prod().send(read, { mode: "manual" }));
  });

  it("sends an automated read only with an explicit opt-in, and only for known implemented reads", async () => {
    const c = prod();
    refused(await c.send(read, { mode: "automated" }), "prod_automated_read_not_allowed");
    refused(await c.send({ method: "GET", path: "/unknown" }, { mode: "automated", allowProdReads: true }), "prod_automated_unknown_operation");
    refused(await c.send({ method: "OPTIONS", path: "/invoices" }, { mode: "automated", allowProdReads: true }), "prod_automated_unknown_operation");
    const noSpec = client(mock, { environment: "prod", registry: null });
    refused(await noSpec.send({ method: "GET", path: "/me" }, { mode: "automated", allowProdReads: true }), "prod_automated_unknown_operation");
    sent(await c.send(read, { mode: "automated", allowProdReads: true }));
  });

  it("refuses negative testing on PROD unless explicitly allowed, and PROD rules still apply then", async () => {
    const c = prod();
    refused(await c.send(read, { mode: "manual", negative: true }), "negative_testing_on_prod");
    refused(await c.send({ ...read, auth: "missing" }, { mode: "manual", negative: true }), "negative_testing_on_prod");
    refused(await c.send(write, { mode: "automated", negative: true, allowNegativeOnProd: true }), "prod_automated_write");
  });
});

describe("execution policy: bypass attempts", () => {
  const demo = () => client(mock);
  const ctx: ExecutionContext = { mode: "automated" };

  it("a DEMO connection cannot address PROD through a raw URL, in any spelling", async () => {
    const c = demo();
    const base = mock.baseUrl;
    for (const url of [
      `${base}/api/v1/prod/invoices`,
      `${base}/api/v1/PROD/invoices`,
      `${base}/api/v1/%70rod/invoices`,
      `${base}/api/v1/demo/../prod/invoices`,
      `${base}/api/v1/demo/%2e%2e/prod/invoices`,
    ]) {
      mock.requests.length = 0;
      const r = await c.send({ method: "POST", url, body: { json: {} } }, ctx);
      assert.equal(r.kind, "refused", url);
      assert.ok(r.kind === "refused" && ["environment_mismatch", "ambiguous_url"].includes(r.refusal.code), `${url}: ${JSON.stringify(r)}`);
      assert.equal(mock.connections, 0, url);
    }
  });

  it("ambiguous paths are refused", async () => {
    const c = demo();
    const base = mock.baseUrl;
    for (const url of [
      `${base}/api/v1/demo%2F..%2Fprod/invoices`,
      `${base}/api/v1/demo/x%2F..%2F..%2Fprod`,
      `${base}//api/v1/prod/invoices`,
      `${base}/api/v1//prod/invoices`,
      `${base}/api/v1/staging/invoices`,
      `${base}/api/v2/demo/invoices`,
      `${base}/other`,
      `${base}/api/v1/demo/a%00b`,
      `${base}/api/v1/demo/%E0%A4%A`,
    ]) {
      refused(await c.send({ method: "GET", url }, { mode: "manual" }), "ambiguous_url");
    }
  });

  it("the key never goes to another origin, also not through a downgrade or another port", async () => {
    const c = demo();
    const other = mock.baseUrl.replace("127.0.0.1", "localhost");
    for (const url of [`${other}/api/v1/demo/me`, mock.baseUrl.replace("http:", "https:") + "/api/v1/demo/me", "http://127.0.0.1:1/api/v1/demo/me", "file:///api/v1/demo/me"]) {
      refused(await c.send({ method: "GET", url }, ctx), "foreign_origin");
    }
  });

  it("raw mode, edited URLs and negative mode get the same PROD rules", async () => {
    const c = client(mock, { environment: "prod" });
    refused(await c.send({ method: "POST", path: "/invoices/validate", body: { raw: "{}", contentType: "application/json" } }, ctx), "prod_automated_write");
    refused(await c.send({ method: "POST", url: `${mock.baseUrl}/api/v1/prod/anything`, body: { json: [] } }, ctx), "prod_automated_write");
    refused(await c.send({ method: "delete", path: "/invoices/1" }, { mode: "automated", allowPlanned: true }), "prod_automated_write");
    refused(await c.send({ method: "POST", url: `${mock.baseUrl}/api/v1/demo/invoices`, body: { json: {} } }, { mode: "manual" }), "environment_mismatch");
  });

  it("a prepared request cannot be forged, edited or moved to another connection", async () => {
    const c = demo();
    const p = c.prepare(read);
    assert.throws(() => {
      (p as { method: string }).method = "DELETE";
    });
    const forged = { ...p, url: `${mock.baseUrl}/api/v1/prod/invoices` };
    await assert.rejects(c.execute(forged, ctx), /Only a request prepared by ApiClient.prepare/);
    const prodClient = client(mock, { environment: "prod" });
    refused(await prodClient.execute(p, { mode: "manual" }), "foreign_connection");
    assert.equal(mock.connections, 0);
  });

  it("negative authentication needs negative mode", async () => {
    refused(await demo().send({ ...read, auth: "missing" }, { mode: "manual" }), "negative_mode_required");
  });

  it("refuses remote requests when TLS verification is disabled for the process", async () => {
    const saved = process.env.NODE_TLS_REJECT_UNAUTHORIZED;
    process.env.NODE_TLS_REJECT_UNAUTHORIZED = "0";
    try {
      const remote = new ApiClient(createConnection({ name: "r", baseUrl: "https://api.example.invalid" }, syntheticKey("demo")), { registry: fixtureRegistry() });
      const r = await remote.send(read, { mode: "manual" });
      assert.ok(r.kind === "refused" && r.refusal.code === "tls_verification_disabled");
    } finally {
      if (saved === undefined) delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
      else process.env.NODE_TLS_REJECT_UNAUTHORIZED = saved;
    }
  });
});
