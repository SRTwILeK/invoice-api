import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { CoreError, loadSpecification } from "../src/index.ts";
import { fixtureRegistry, REPOSITORY_ROOT } from "./helpers.ts";

describe("operation registry", () => {
  const reg = fixtureRegistry();

  it("builds every operation from the specification", () => {
    assert.deepEqual(reg.list().map((o) => o.operationId), ["me", "capabilities", "invoicesList", "invoiceCreate", "invoiceValidate", "invoiceGet", "invoiceDelete", "invoicePdf"]);
    assert.equal(reg.contract.revision, "2000-01-01");
    assert.equal(reg.contract.apiVersion, "v1");
    assert.equal(reg.contract.specificationType, "preview");
  });

  it("describes an operation fully", () => {
    const op = reg.get("invoiceCreate");
    assert.ok(op);
    assert.equal(op.method, "POST");
    assert.equal(op.pathTemplate, "/invoices");
    assert.equal(op.status, "available");
    assert.deepEqual(op.scopes, ["invoices.write"]);
    assert.deepEqual(op.conditionalScopes, { issue: ["invoices.issue"] });
    assert.deepEqual(op.environments, ["demo", "prod"]);
    assert.equal(op.idempotencyKey, "required");
    assert.equal(op.requestBody?.required, true);
    assert.equal(op.requestBody?.content[0]?.contentType, "application/json");
    assert.deepEqual(op.responses.map((r) => r.status), ["201", "DEFAULT"]);
    assert.deepEqual(reg.get("invoicesList")?.errors, ["invalid_cursor"]);
  });

  it("resolves parameter references and merges path-level parameters", () => {
    const list = reg.get("invoicesList");
    assert.deepEqual(list?.parameters.map((p) => `${p.in}:${p.name}`), ["query:limit", "query:status"]);
    assert.equal(list?.parameters[0]?.schemaPointer, "/components/parameters/Limit/schema");
    const get = reg.get("invoiceGet");
    assert.deepEqual(get?.parameters.map((p) => `${p.in}:${p.name}:${p.required}`), ["path:id:true"]);
  });

  it("keeps a parameter's deprecated flag and its own example", () => {
    const r = loadSpecification({
      openapi: "3.1.0",
      paths: { "/a": { get: { operationId: "a", parameters: [
        { name: "old", in: "query", deprecated: true, example: "x", schema: { type: "string" } },
        { name: "many", in: "query", examples: { first: { value: 5 } }, schema: { type: "integer" } },
        { name: "plain", in: "query", schema: { type: "string" } },
      ] } } },
    });
    const ps = r.get("a")?.parameters ?? [];
    assert.deepEqual(ps.map((p) => [p.name, p.deprecated, p.example]), [["old", true, "x"], ["many", false, 5], ["plain", false, undefined]]);
  });

  it("marks planned operations and their environments", () => {
    const del = reg.get("invoiceDelete");
    assert.equal(del?.status, "planned");
    assert.deepEqual(del?.environments, ["demo"]);
    assert.deepEqual(reg.list({ status: "planned" }).map((o) => o.operationId), ["invoiceDelete"]);
  });

  it("searches by text, tag, method and environment", () => {
    assert.deepEqual(reg.list({ text: "PDF" }).map((o) => o.operationId), ["invoicePdf"]);
    assert.equal(reg.list({ tag: "identity" }).length, 2);
    assert.deepEqual(reg.list({ method: "delete" }).map((o) => o.operationId), ["invoiceDelete"]);
    assert.equal(reg.list({ environment: "prod" }).some((o) => o.operationId === "invoiceDelete"), false);
  });

  it("matches concrete paths, literal segments first", () => {
    assert.equal(reg.match("POST", "/invoices/validate")?.operation.operationId, "invoiceValidate");
    assert.deepEqual(reg.match("GET", "/invoices/a%20b")?.pathParams, { id: "a b" });
    assert.equal(reg.match("GET", "/invoices/1/pdf")?.operation.operationId, "invoicePdf");
    assert.equal(reg.match("PUT", "/invoices/1"), undefined);
    assert.equal(reg.match("GET", "/nope"), undefined);
  });

  it("refuses what it cannot load", () => {
    assert.throws(() => loadSpecification("openapi: 3.0.3\npaths: {}\n"), CoreError);
    assert.throws(() => loadSpecification("{ not json"), CoreError);
    assert.throws(() => loadSpecification({ openapi: "3.1.0", paths: { "/a": { get: { parameters: [{ $ref: "other.yaml#/x" }] } } } }), CoreError);
    assert.throws(
      () => loadSpecification({ openapi: "3.1.0", paths: { "/a": { get: { operationId: "x" } }, "/b": { get: { operationId: "x" } } } }),
      /Duplicate operationId/,
    );
  });

  it("does not let callers change the loaded specification", () => {
    assert.throws(() => {
      (reg.document as Record<string, unknown>).paths = {};
    });
  });
});

describe("published specifications", () => {
  const read = (f: string) => readFileSync(path.join(REPOSITORY_ROOT, "openapi", f), "utf8");
  const manifest = JSON.parse(read("manifest.json")) as { operations: Array<{ operationId: string; status: string; inReleaseSpecification: boolean }>; release: { status: string } };

  it("loads the release specification: only implemented operations", () => {
    const reg = loadSpecification(read("openapi.yaml"), { type: "release", manifest: read("manifest.json") });
    assert.equal(reg.contract.specificationType, "release");
    assert.equal(reg.contract.releaseStatus, manifest.release.status);
    assert.deepEqual(reg.list().map((o) => o.operationId).sort(), manifest.operations.filter((o) => o.inReleaseSpecification).map((o) => o.operationId).sort());
    assert.ok(reg.list().every((o) => o.status === "available"));
  });

  it("loads the preview specification with its planned operations", () => {
    const reg = loadSpecification(read("openapi-preview.json"), { type: "preview" });
    assert.equal(reg.list().length, manifest.operations.length);
    assert.equal(reg.list({ status: "planned" }).length, manifest.operations.filter((o) => o.status === "planned").length);
    for (const o of manifest.operations) assert.equal(reg.get(o.operationId)?.status, o.status, o.operationId);
  });
});
