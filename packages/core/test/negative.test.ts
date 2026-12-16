import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import type { ExecutionContext } from "../src/index.ts";
import { client, json, startMock, type MockServer } from "./helpers.ts";

let mock: MockServer;
before(async () => {
  mock = await startMock((_req, res) => json(res, 401, { error: { code: "unauthorized", message: "No.", request_id: "r" } }));
});
after(() => mock.close());
beforeEach(() => {
  mock.requests.length = 0;
});

const negative: ExecutionContext = { mode: "automated", negative: true };

describe("negative testing", () => {
  it("sends an invalid body and invalid parameters, and still reports the violations", async () => {
    const c = client(mock);
    const r = await c.send({ operationId: "invoiceValidate", body: { json: { customer: 7 } } }, negative);
    assert.equal(r.kind, "response");
    assert.equal(r.request.validation.status, "invalid");
    assert.deepEqual(JSON.parse(mock.requests[0]?.body.toString() ?? ""), { customer: 7 });
    mock.requests.length = 0;
    await c.send({ operationId: "invoicesList", query: { limit: -1 } }, negative);
    assert.equal(mock.requests[0]?.url, "/api/v1/demo/invoices?limit=-1");
    mock.requests.length = 0;
    await c.send({ method: "POST", path: "/invoices", body: { raw: "{not json", contentType: "application/json" } }, negative);
    assert.equal(mock.requests[0]?.body.toString(), "{not json");
  });

  it("missing key: no Authorization header at all", async () => {
    await client(mock).send({ operationId: "me", auth: "missing" }, negative);
    assert.equal(mock.requests[0]?.headers.authorization, undefined);
    mock.requests.length = 0;
    await client(mock, { key: null }).send({ operationId: "me", auth: "missing" }, negative);
    assert.equal(mock.requests.length, 1);
  });

  it("invalid key: a synthetic key of the right environment, never the real one", async () => {
    const r = await client(mock).send({ operationId: "me", auth: "invalid" }, negative);
    const sentAuth = String(mock.requests[0]?.headers.authorization);
    assert.match(sentAuth, /^Bearer inv_demo_testco01\.negative-test-placeholder-not-a-key$/);
    assert.equal(r.request.headers.Authorization, "Bearer [SYNTHETIC NEGATIVE-TEST KEY]");
  });

  it("environment mismatch: a synthetic key of the other environment, sent to the connection's own environment", async () => {
    await client(mock).send({ operationId: "me", auth: "environment-mismatch" }, negative);
    assert.match(String(mock.requests[0]?.headers.authorization), /^Bearer inv_prod_/);
    assert.equal(mock.requests[0]?.url, "/api/v1/demo/me");
  });

  it("a request prepared for negative testing does not run in a normal context, and the other way round", async () => {
    const c = client(mock);
    const neg = c.prepare({ operationId: "invoicesList", query: { limit: -1 } }, { negative: true });
    const r = await c.execute(neg, { mode: "manual" });
    assert.ok(r.kind === "refused" || r.kind === "invalid-request");
    const normal = c.prepare({ operationId: "invoicesList" });
    const r2 = await c.execute(normal, negative);
    assert.ok(r2.kind === "refused" && r2.refusal.code === "negative_mode_required");
    assert.equal(mock.requests.length, 0);
  });

  it("does not loosen transport security: other origins and ambiguous URLs stay refused", async () => {
    const c = client(mock);
    const r = await c.send({ method: "GET", url: "http://localhost:1/api/v1/demo/me" }, negative);
    assert.ok(r.kind === "refused" && r.refusal.code === "foreign_origin");
    const r2 = await c.send({ method: "GET", url: `${mock.baseUrl}/api/v1/demo/..%2Fprod/me` }, negative);
    assert.ok(r2.kind === "refused" && r2.refusal.code === "ambiguous_url");
    assert.equal(mock.requests.length, 0);
  });
});
