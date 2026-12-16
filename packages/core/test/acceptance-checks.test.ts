// Regression tests for the M02 acceptance checks: PROD confirmation bound to the exact request, binary bodies kept
// out of diagnostics, response validation on the original content, authentication not overridable by headers.

import assert from "node:assert/strict";
import { after, before, beforeEach, describe, it } from "node:test";
import { CoreError, toDiagnostic, type ExecutionResult, type RequestInput } from "../src/index.ts";
import { client, json, startMock, syntheticKey, type MockServer } from "./helpers.ts";

let mock: MockServer;
before(async () => {
  mock = await startMock();
});
after(() => mock.close());
beforeEach(() => {
  mock.requests.length = 0;
  mock.connections = 0;
  mock.handler = (_req, res) => json(res, 200, { ok: true });
});

function refusedWith(r: ExecutionResult, code: string): void {
  assert.equal(r.kind === "refused" ? r.refusal.code : r.kind, code);
  assert.equal(mock.connections, 0, "a connection was opened");
}

const body = (customer: string): RequestInput["body"] => ({ json: { customer, lines: [{ description: "d", quantity: 1 }] } });

describe("PROD write confirmation is bound to the exact request", () => {
  const prod = () => client(mock, { environment: "prod" });

  it("a changed body, header or idempotency key with the same method and URL needs a new confirmation", async () => {
    const c = prod();
    const confirmed = c.prepare({ operationId: "invoiceValidate", idempotencyKey: "fixed-1", body: body("A") });
    const variants: RequestInput[] = [
      { operationId: "invoiceValidate", idempotencyKey: "fixed-1", body: body("B") },
      { operationId: "invoiceValidate", idempotencyKey: "fixed-1", body: body("A"), headers: { "X-Trace": "1" } },
      { operationId: "invoiceValidate", idempotencyKey: "fixed-2", body: body("A") },
      { method: "POST", path: "/invoices/validate", idempotencyKey: "fixed-1", body: { raw: JSON.stringify({ customer: "A", lines: [{ description: "d", quantity: 1 }] }) + " ", contentType: "application/json" } },
    ];
    for (const input of variants) {
      const changed = c.prepare(input);
      assert.equal(changed.confirmationTarget.method, confirmed.confirmationTarget.method);
      assert.equal(changed.confirmationTarget.url, confirmed.confirmationTarget.url);
      assert.notEqual(changed.confirmationTarget.fingerprint, confirmed.confirmationTarget.fingerprint);
      refusedWith(await c.execute(changed, { mode: "manual", prodWriteConfirmation: confirmed.confirmationTarget }), "prod_write_confirmation_required");
    }
    // A confirmation naming only method and URL, or a forged fingerprint, is not a confirmation.
    const { method, url } = confirmed.confirmationTarget;
    refusedWith(await c.execute(confirmed, { mode: "manual", prodWriteConfirmation: { method, url } as never }), "prod_write_confirmation_required");
    refusedWith(await c.execute(confirmed, { mode: "manual", prodWriteConfirmation: { method, url, fingerprint: "0".repeat(64) } }), "prod_write_confirmation_required");
    // The exact request, prepared again identically, has the same fingerprint; the confirmed one is sent.
    assert.equal(c.prepare({ operationId: "invoiceValidate", idempotencyKey: "fixed-1", body: body("A") }).confirmationTarget.fingerprint, confirmed.confirmationTarget.fingerprint);
    const r = await c.execute(confirmed, { mode: "manual", prodWriteConfirmation: confirmed.confirmationTarget });
    assert.equal(r.kind, "response");
    assert.equal(mock.requests.length, 1);
  });

  it("the fingerprint does not contain the key", () => {
    const key = syntheticKey("prod");
    const p = client(mock, { environment: "prod", key }).prepare({ operationId: "invoiceValidate", body: body("A") });
    assert.match(p.confirmationTarget.fingerprint, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(p).includes(key.split(".")[1] ?? "x"));
  });
});

describe("binary bodies stay out of diagnostics", () => {
  it("summarizes a binary body; the response itself keeps it for an explicit download", async () => {
    const bytes = Buffer.from("%PDF-1.7 synthetic binary content \u0000ÿ marker-7731");
    mock.handler = (_req, res) => void res.writeHead(200, { "content-type": "application/pdf", "x-request-id": "req_b" }).end(bytes);
    const r = await client(mock).send({ operationId: "invoicePdf", pathParams: { id: "1" } }, { mode: "manual" });
    assert.ok(r.kind === "response" && r.response.body.kind === "binary");
    assert.equal(Buffer.from(r.response.body.bytes).toString("latin1"), bytes.toString("latin1"));
    const d = toDiagnostic(r);
    assert.deepEqual(d.response?.body, { kind: "binary", size: bytes.byteLength, contentType: "application/pdf", omitted: true });
    assert.equal(d.response?.requestId, "req_b");
    const serialized = JSON.stringify(d);
    assert.ok(!serialized.includes("marker-7731") && !serialized.includes("PDF-1.7"));
    assert.ok(!("confirmationTarget" in d.request));
  });

  it("keeps redacted JSON bodies and describes refusals and transport errors", async () => {
    const key = syntheticKey("demo");
    mock.handler = (_req, res) => json(res, 200, { key: { id: 1, environment: "demo" }, note: `echo ${key}` });
    const c = client(mock, { key });
    const d = toDiagnostic(await c.send({ operationId: "me" }, { mode: "manual" }));
    assert.equal(d.response?.body.kind, "json");
    assert.ok(!JSON.stringify(d).includes(key));
    const refused = toDiagnostic(await client(mock, { environment: "prod" }).send({ operationId: "invoiceValidate", body: body("A") }, { mode: "automated" }));
    assert.equal(refused.refusal?.code, "prod_automated_write");
  });
});

describe("response validation uses the original content", () => {
  it("validates before redaction; displays the redacted copy", async () => {
    const key = syntheticKey("demo");
    mock.handler = (_req, res) => json(res, 200, { key: { id: 1, environment: "demo", echo: key } });
    const r = await client(mock, { key }).send({ operationId: "me" }, { mode: "manual" });
    assert.ok(r.kind === "response" && r.response.body.kind === "json");
    assert.equal(r.response.validation.status, "valid", JSON.stringify(r.response.validation));
    assert.ok(!r.response.body.text.includes(key));
    assert.ok(!JSON.stringify(r.response.body.json).includes(key));
    // A genuinely invalid value is still reported.
    mock.handler = (_req, res) => json(res, 200, { key: { id: 1, environment: "demo", echo: "not-a-key" } });
    const bad = await client(mock, { key }).send({ operationId: "me" }, { mode: "manual" });
    assert.ok(bad.kind === "response");
    assert.equal(bad.response.validation.status, "invalid");
  });
});

describe("user headers cannot override authentication", () => {
  it("refuses Authorization in any spelling, also in negative mode; negative auth uses the explicit option", async () => {
    const c = client(mock);
    for (const name of ["Authorization", "authorization", "AUTHORIZATION", "Proxy-Authorization", "Cookie"]) {
      for (const negative of [false, true]) {
        assert.throws(
          () => c.prepare({ operationId: "me", headers: { [name]: "Bearer something-else" } }, { negative }),
          (e: unknown) => e instanceof CoreError && e.code === "invalid_request_input",
          `${name} negative=${negative}`,
        );
      }
    }
    // Explicit negative authentication still works, and sends no user-chosen credential.
    const r = await c.send({ operationId: "me", auth: "missing" }, { mode: "manual", negative: true });
    assert.equal(r.kind, "response");
    assert.equal(mock.requests[0]?.headers.authorization, undefined);
  });
});
