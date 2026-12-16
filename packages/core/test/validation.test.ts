import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { ContractValidator } from "../src/index.ts";
import { fixtureRegistry } from "./helpers.ts";

describe("contract validation", () => {
  const reg = fixtureRegistry();
  const v = new ContractValidator(reg);
  const op = (id: string) => {
    const o = reg.get(id);
    assert.ok(o);
    return o;
  };
  const none = { kind: "none" } as const;

  it("validates a request body with field paths through $refs", () => {
    const r = v.validateRequest(op("invoiceCreate"), {
      pathParams: {},
      query: {},
      headers: { "Idempotency-Key": "k-12345678" },
      body: { kind: "json", value: { customer: "", lines: [{ description: "x", quantity: 0 }], extra: 1 } },
    });
    assert.equal(r.status, "invalid");
    const paths = r.issues.map((i) => `${i.path} ${i.message}`);
    assert.ok(paths.includes("body.customer must NOT have fewer than 1 characters"), paths.join("\n"));
    assert.ok(paths.includes("body.lines[0].quantity must be > 0"), paths.join("\n"));
    assert.ok(paths.includes("body.extra is not allowed"), paths.join("\n"));
  });

  it("reports missing required parts of a request", () => {
    const r = v.validateRequest(op("invoiceCreate"), { pathParams: {}, query: {}, headers: {}, body: none });
    assert.deepEqual(r.issues.map((i) => i.path).sort(), ["body", "header.Idempotency-Key"]);
  });

  it("validates query parameters (coercing text) and flags unknown ones", () => {
    const ok = v.validateRequest(op("invoicesList"), { pathParams: {}, query: { limit: "50", status: ["draft"] }, headers: {}, body: none });
    assert.equal(ok.status, "valid");
    const bad = v.validateRequest(op("invoicesList"), { pathParams: {}, query: { limit: "500", status: ["paid"], sort: "x" }, headers: {}, body: none });
    assert.deepEqual(bad.issues.map((i) => i.path), ["query.limit", "query.status[0]", "query.sort"]);
  });

  it("refuses a body where none is documented and a wrong content type", () => {
    assert.equal(v.validateRequest(op("invoiceGet"), { pathParams: { id: "1" }, query: {}, headers: {}, body: { kind: "json", value: {} } }).issues[0]?.keyword, "unexpectedBody");
    assert.equal(v.validateRequest(op("invoiceValidate"), { pathParams: {}, query: {}, headers: {}, body: { kind: "raw", contentType: "text/plain" } }).issues[0]?.keyword, "contentType");
  });

  it("selects the response schema by exact status, range, then default", () => {
    assert.equal(ContractValidator.selectResponse(op("invoicesList"), 200)?.status, "200");
    assert.equal(ContractValidator.selectResponse(op("invoicesList"), 422)?.status, "4XX");
    assert.equal(ContractValidator.selectResponse(op("invoicesList"), 500), undefined);
    assert.equal(ContractValidator.selectResponse(op("invoiceGet"), 404)?.status, "DEFAULT");
  });

  it("validates responses: success, error envelope fallback, undocumented status", () => {
    const json = "application/json; charset=utf-8";
    assert.equal(v.validateResponse(op("invoiceGet"), 200, json, { json: { id: "1", status: "draft", issued_at: null }, empty: false }).status, "valid");
    const bad = v.validateResponse(op("invoiceGet"), 200, json, { json: { id: 1, status: "paid", issued_at: "yesterday" }, empty: false });
    assert.deepEqual(bad.issues.map((i) => i.path), ["body.id", "body.status", "body.issued_at"]);
    assert.equal(v.validateResponse(op("invoiceGet"), 404, json, { json: { error: { code: "not_found", message: "No.", request_id: "r1" } }, empty: false }).status, "valid");
    assert.equal(v.validateResponse(op("invoiceGet"), 404, json, { json: { message: "No." }, empty: false }).status, "invalid");
    const undocumented = v.validateResponse(op("invoicesList"), 503, json, { json: {}, empty: false });
    assert.equal(undocumented.issues[0]?.path, "status");
  });

  it("checks empty and non-JSON responses, and says when it cannot validate", () => {
    const json = "application/json";
    assert.equal(v.validateResponse(op("invoiceValidate"), 204, undefined, { empty: true }).status, "valid");
    assert.equal(v.validateResponse(op("invoiceValidate"), 204, "application/json", { json: {}, empty: false }).status, "invalid");
    const pdf = v.validateResponse(op("invoicePdf"), 200, "application/pdf", { empty: false });
    assert.equal(pdf.status, "not-validated");
    assert.equal(v.validateResponse(op("invoicePdf"), 200, "text/html", { empty: false }).issues[0]?.path, "header.Content-Type");
    assert.equal(v.validateResponse(op("invoiceGet"), 302, undefined, { empty: true }).status, "not-validated");
    assert.equal(v.validateResponse(op("invoiceGet"), 200, json, { empty: false }).issues[0]?.path, "body");
  });
});
