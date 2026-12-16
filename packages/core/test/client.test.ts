import assert from "node:assert/strict";
import { createServer } from "node:net";
import { after, before, describe, it } from "node:test";
import { inspect } from "node:util";
import { ApiClient, CoreError, createConnection, type ExecutionContext, type ExecutionResult, type RequestInput } from "../src/index.ts";
import { client, json, startMock, syntheticKey, type MockServer } from "./helpers.ts";

const manual: ExecutionContext = { mode: "manual" };
const automated: ExecutionContext = { mode: "automated" };

function response(r: ExecutionResult) {
  assert.equal(r.kind, "response", JSON.stringify(r));
  if (r.kind !== "response") throw new Error("unreachable");
  return r.response;
}

describe("request construction and transport", () => {
  let mock: MockServer;
  before(async () => {
    mock = await startMock();
  });
  after(() => mock.close());

  it("builds the URL, encodes path and query parameters, sends the key", async () => {
    mock.requests.length = 0;
    mock.handler = (_req, res) => json(res, 200, { id: "a b", status: "draft" }, { "x-request-id": "req_1" });
    const key = syntheticKey("demo");
    const c = new ApiClient(createConnection({ name: "m", baseUrl: mock.baseUrl }, key), { registry: client(mock).registry });
    const prepared = c.prepare({ operationId: "invoiceGet", pathParams: { id: "a b?#ž" } });
    assert.equal(prepared.url, `${mock.origin}/api/v1/demo/invoices/a%20b%3F%23%C5%BE`);
    assert.equal(prepared.environment, "demo");
    assert.deepEqual(prepared.scopes, ["invoices.read"]);
    assert.equal(prepared.headers.Authorization, "Bearer inv_demo_testco01.[REDACTED]");
    const r = response(await c.execute(prepared, manual));
    assert.equal(mock.requests[0]?.url, "/api/v1/demo/invoices/a%20b%3F%23%C5%BE");
    assert.equal(mock.requests[0]?.headers.authorization, `Bearer ${key}`);
    assert.equal(mock.requests[0]?.headers.accept, "application/json");
    assert.equal(r.requestId, "req_1");
    assert.equal(r.validation.status, "valid");
    assert.ok(r.durationMs >= 0);

    // A "/" inside a path parameter is ambiguous for a lenient server: refused, not sent.
    const slash = await c.send({ operationId: "invoiceGet", pathParams: { id: "a/b" } }, manual);
    assert.ok(slash.kind === "refused" && slash.refusal.code === "ambiguous_url");

    mock.requests.length = 0;
    await c.send({ operationId: "invoicesList", query: { limit: 5, status: ["draft", "issued"], skip: undefined } }, manual);
    assert.equal(mock.requests[0]?.url, "/api/v1/demo/invoices?limit=5&status=draft&status=issued");
    // An unknown parameter makes the request invalid: not sent outside negative mode.
    const unknown = await c.send({ operationId: "invoicesList", query: { q: "x" } }, manual);
    assert.equal(unknown.kind, "invalid-request");
    mock.requests.length = 0;
    await c.send({ method: "GET", path: "/search", query: { q: "a&b=c ž", flag: true, n: null } }, manual);
    assert.equal(mock.requests[0]?.url, "/api/v1/demo/search?q=a%26b%3Dc+%C5%BE&flag=true");
  });

  it("supports every method, JSON and raw bodies, and custom headers", async () => {
    mock.handler = (_req, res) => json(res, 200, {});
    const c = client(mock, { registry: null });
    for (const method of ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"]) {
      mock.requests.length = 0;
      const r = await c.send({ method, path: "/things/1" }, manual);
      assert.equal(r.kind, "response", method);
      assert.equal(mock.requests[0]?.method, method);
    }
    mock.requests.length = 0;
    await c.send({ method: "POST", path: "/x", body: { json: { a: [1, "ž"] } }, headers: { "X-Trace": "t1", accept: "text/csv" } }, manual);
    assert.equal(mock.requests[0]?.headers["content-type"], "application/json");
    assert.equal(mock.requests[0]?.headers.accept, "text/csv");
    assert.equal(mock.requests[0]?.headers["x-trace"], "t1");
    assert.deepEqual(JSON.parse(mock.requests[0]?.body.toString() ?? ""), { a: [1, "ž"] });
    mock.requests.length = 0;
    await c.send({ method: "PUT", path: "/x", body: { raw: new Uint8Array([0, 1, 255]), contentType: "application/octet-stream" } }, manual);
    assert.deepEqual([...(mock.requests[0]?.body ?? [])], [0, 1, 255]);
    assert.throws(() => c.prepare({ method: "TRACE", path: "/x" }), CoreError);
    assert.throws(() => c.prepare({ method: "GET", path: "/x", body: { json: {} } }), CoreError);
  });

  it("sets an idempotency key when the operation requires one and exposes it", async () => {
    mock.requests.length = 0;
    mock.handler = (_req, res) => json(res, 201, { id: "1", status: "draft" });
    const c = client(mock);
    const p = c.prepare({ operationId: "invoiceCreate", body: { json: { customer: "C", lines: [{ description: "d", quantity: 1 }] } } });
    assert.match(p.idempotencyKey ?? "", /^[0-9a-f-]{36}$/);
    assert.equal(p.write, true);
    await c.execute(p, manual);
    assert.equal(mock.requests[0]?.headers["idempotency-key"], p.idempotencyKey);
    assert.equal(c.prepare({ operationId: "invoiceCreate", idempotencyKey: "fixed-key-1", body: { json: {} } }).idempotencyKey, "fixed-key-1");
  });

  it("parses empty, JSON, text, binary and malformed JSON responses", async () => {
    const c = client(mock);
    const cases: Array<[string, (res: import("node:http").ServerResponse) => void, string]> = [
      ["/invoices/validate", (res) => void res.writeHead(204).end(), "empty"],
      ["/me", (res) => json(res, 200, { key: { id: 1, environment: "demo" } }), "json"],
      ["/text", (res) => void res.writeHead(200, { "content-type": "text/plain; charset=utf-8" }).end("hello ž"), "text"],
      ["/invoices/1/pdf", (res) => void res.writeHead(200, { "content-type": "application/pdf" }).end(Buffer.from([37, 80, 68, 70, 0, 255])), "binary"],
      ["/broken", (res) => void res.writeHead(200, { "content-type": "application/json" }).end("{nope"), "invalid-json"],
    ];
    for (const [path, handler, kind] of cases) {
      mock.handler = (_req, res) => handler(res);
      const method = path === "/invoices/validate" ? "POST" : "GET";
      const body = method === "POST" ? { json: { customer: "c", lines: [{ description: "d", quantity: 1 }] } } : undefined;
      const r = response(await c.send({ method, path, ...(body ? { body } : {}) }, manual));
      assert.equal(r.body.kind, kind, path);
    }
    mock.handler = (_req, res) => void res.writeHead(200, { "content-type": "application/pdf" }).end(Buffer.from([1, 2, 3]));
    const pdf = response(await c.send({ operationId: "invoicePdf", pathParams: { id: "1" } }, manual));
    assert.ok(pdf.body.kind === "binary" && pdf.body.bytes.length === 3);
    assert.equal(pdf.validation.status, "not-validated");
  });

  it("keeps 4xx and 5xx responses inspectable, with the error envelope", async () => {
    const c = client(mock);
    mock.handler = (_req, res) => json(res, 403, { error: { code: "forbidden", message: "Missing scope.", request_id: "req_9", required_scopes: ["invoices.read"] } }, { "x-request-id": "req_9" });
    const r = response(await c.send({ operationId: "invoiceGet", pathParams: { id: "1" } }, manual));
    assert.equal(r.ok, false);
    assert.equal(r.status, 403);
    assert.deepEqual(r.error, { code: "forbidden", message: "Missing scope.", requestId: "req_9", details: undefined, requiredScopes: ["invoices.read"] });
    assert.equal(r.validation.status, "valid");
    mock.handler = (_req, res) => void res.writeHead(502, { "content-type": "text/html" }).end("<h1>Bad gateway</h1>");
    const r2 = response(await c.send({ operationId: "invoiceGet", pathParams: { id: "1" } }, manual));
    assert.equal(r2.status, 502);
    assert.equal(r2.error, undefined);
    assert.equal(r2.body.kind, "text");
    assert.equal(r2.validation.status, "invalid");
  });

  it("reports a refused connection as a network error", async () => {
    const free = await new Promise<number>((resolve) => {
      const s = createServer().listen(0, "127.0.0.1", () => {
        const port = (s.address() as { port: number }).port;
        s.close(() => resolve(port));
      });
    });
    const c = new ApiClient(createConnection({ name: "x", baseUrl: `http://127.0.0.1:${free}` }, syntheticKey("demo")));
    const r = await c.send({ method: "GET", path: "/me" }, manual);
    assert.equal(r.kind, "transport-error");
    assert.ok(r.kind === "transport-error" && r.error.code === "network" && r.writeOutcome === "not-applicable");
  });

  it("times out, and reports an uncertain write as unknown", async () => {
    mock.handler = () => new Promise(() => {}); // never answers
    const c = client(mock, { timeoutMs: 150 });
    const r = await c.send({ method: "POST", path: "/x", body: { json: {} } }, manual);
    assert.ok(r.kind === "transport-error" && r.error.code === "timeout" && r.writeOutcome === "unknown", JSON.stringify(r));
    const r2 = await c.send({ method: "GET", path: "/x", timeoutMs: 50 }, manual);
    assert.ok(r2.kind === "transport-error" && r2.error.code === "timeout");
  });

  it("can be cancelled", async () => {
    mock.handler = () => new Promise(() => {});
    const c = client(mock);
    const controller = new AbortController();
    setTimeout(() => controller.abort(), 50);
    const r = await c.send({ method: "GET", path: "/x" }, manual, { signal: controller.signal });
    assert.ok(r.kind === "transport-error" && r.error.code === "aborted");
  });

  it("enforces the response size limit, declared or streamed", async () => {
    const c = client(mock, { maxResponseBytes: 1000 });
    mock.handler = (_req, res) => json(res, 200, { big: "x".repeat(5000) });
    const r = await c.send({ method: "GET", path: "/x" }, manual);
    assert.ok(r.kind === "transport-error" && r.error.code === "response_too_large");
    mock.handler = (_req, res) => {
      res.writeHead(200, { "content-type": "application/json" });
      res.write("[");
      res.end(`${"1,".repeat(2000)}1]`);
    };
    const r2 = await c.send({ method: "GET", path: "/x" }, manual);
    assert.ok(r2.kind === "transport-error" && r2.error.code === "response_too_large");
  });

  it("never retries a request, a write included", async () => {
    mock.requests.length = 0;
    mock.handler = (_req, res) => void res.socket?.destroy();
    const c = client(mock, { registry: null });
    const r = await c.send({ method: "POST", path: "/x", body: { json: { n: 1 } } }, manual);
    assert.ok(r.kind === "transport-error" && r.writeOutcome === "unknown");
    assert.equal(mock.requests.length, 1);
    mock.handler = (_req, res) => json(res, 503, { error: { code: "unavailable", message: "Later.", request_id: "r" } }, { "retry-after": "1" });
    mock.requests.length = 0;
    const r2 = await c.send({ method: "PATCH", path: "/x", body: { json: {} } }, manual);
    assert.equal(response(r2).status, 503);
    assert.equal(mock.requests.length, 1);
  });

  it("reports redirects without following them; the key never reaches the redirect target", async () => {
    const target = await startMock();
    try {
      mock.handler = (_req, res) => void res.writeHead(302, { location: `${target.baseUrl}/steal` }).end();
      const c = client(mock);
      const r = response(await c.send({ method: "GET", path: "/me" }, manual));
      assert.equal(r.status, 302);
      assert.deepEqual(r.redirect, { location: `${target.baseUrl}/steal`, sameOrigin: false });
      mock.handler = (_req, res) => void res.writeHead(307, { location: "/api/v1/prod/me" }).end();
      const r2 = response(await c.send({ method: "POST", path: "/x", body: { json: {} } }, manual));
      assert.equal(r2.redirect?.sameOrigin, true);
      mock.handler = (_req, res) => void res.writeHead(301, { location: "http://[bad" }).end();
      const r3 = response(await c.send({ method: "GET", path: "/me" }, manual));
      assert.deepEqual(r3.redirect, { location: "http://[bad", sameOrigin: undefined });
      assert.equal(target.requests.length, 0);
      assert.equal(target.connections, 0);
    } finally {
      await target.close();
    }
  });

  it("keeps the key out of every result, message and header view", async () => {
    const key = syntheticKey("demo");
    const secret = key.split(".")[1] as string;
    mock.handler = (req, res) => json(res, 401, { error: { code: "unauthorized", message: `Bad key ${req.headers.authorization}`, request_id: "r" } }, { "x-echo": String(req.headers.authorization), "set-cookie": "s=1" });
    const c = new ApiClient(createConnection({ name: "m", baseUrl: mock.baseUrl }, key), { registry: client(mock).registry });
    const r = await c.send({ method: "GET", path: "/me" }, automated);
    const resp = response(r);
    const views = [JSON.stringify(r), inspect(r, { depth: 20 }), resp.error?.message ?? "", resp.body.kind === "json" ? resp.body.text : ""];
    for (const v of views) assert.ok(!v.includes(secret), v);
    assert.equal(resp.headers["set-cookie"], "[REDACTED]");
    assert.equal(resp.error?.message, "Bad key Bearer inv_demo_testco01.[REDACTED]");
  });

  it("refuses credentials and reserved headers supplied by the caller", () => {
    const c = client(mock);
    const key = syntheticKey("demo");
    const inputs: RequestInput[] = [
      { method: "GET", path: "/x", headers: { Authorization: "Bearer x" } },
      { method: "GET", path: "/x", headers: { host: "evil.example.invalid" } },
      { method: "GET", path: "/x", headers: { "X-Key": key } },
      { method: "GET", path: "/x", query: { api_key: key } },
      { method: "GET", url: `${mock.baseUrl}/api/v1/demo/x?k=${key}` },
      { method: "GET", path: "/x", headers: { "X-A": "a\r\nInjected: 1" } },
      { method: "POST", path: "/x", idempotencyKey: key, body: { json: {} } },
    ];
    for (const input of inputs) {
      assert.throws(() => c.prepare(input), (e: unknown) => e instanceof CoreError && !e.message.includes(key), JSON.stringify(input.headers ?? input.query ?? input.url));
    }
  });

  it("exposes a frozen, redacted prepared request", () => {
    const c = client(mock);
    const p = c.prepare({ operationId: "invoiceCreate", body: { json: { customer: "c", lines: [] } } });
    assert.ok(Object.isFrozen(p) && Object.isFrozen(p.headers));
    assert.equal(p.operationId, "invoiceCreate");
    assert.equal(p.confirmationTarget.method, "POST");
    assert.equal(p.confirmationTarget.url, `${mock.origin}/api/v1/demo/invoices`);
    assert.match(p.confirmationTarget.fingerprint, /^[0-9a-f]{64}$/);
    assert.equal(p.validation.status, "invalid");
    assert.equal(p.validation.issues[0]?.path, "body.lines");
  });
});
