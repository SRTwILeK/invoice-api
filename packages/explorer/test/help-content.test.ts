// Contextual help content, built from the published specifications: descriptions come only from the contract
// (never invented), `$ref`s are resolved, a parameter's meaning is per operation, and no empty facts are shown.

import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import type { OperationView, ParameterView } from "../src/server/types.ts";
import { loadPublishedSpecs, specView } from "../src/server/specs.ts";
import { bodyFields, bodyHelp, fieldHelp, operationHelp, parameterHelp, schemaFacts, scopeHelp } from "../src/ui/lib/help-content.ts";
import { REPOSITORY_ROOT } from "./mock-api.ts";

const specs = loadPublishedSpecs(path.join(REPOSITORY_ROOT, "openapi"));
const preview = specView("preview", specs.preview);
const release = specView("release", specs.release);
const op = (id: string): OperationView => {
  const o = preview.operations.find((x) => x.operationId === id);
  assert.ok(o, id);
  return o;
};
const param = (id: string, name: string, where: ParameterView["in"]): ParameterView => {
  const p = op(id).parameters.find((x) => x.name === name && x.in === where);
  assert.ok(p, `${id} ${where} ${name}`);
  return p;
};
const fact = (facts: ReadonlyArray<{ label: string; value: string }>, label: string) => facts.find((f) => f.label === label)?.value;

describe("contextual help", () => {
  it("has help for every parameter of both specifications: a contract description or a notice, never both", () => {
    let described = 0;
    let missing = 0;
    for (const spec of [release, preview]) {
      for (const o of spec.operations) {
        for (const p of [...o.parameters, ...(o.idempotencyParameter ? [o.idempotencyParameter] : [])]) {
          const h = parameterHelp(p);
          assert.equal(h.title, p.name);
          assert.notEqual(h.description !== undefined, h.missingDescription === true, `${o.operationId} ${p.name}`);
          if (h.description) {
            described += 1;
            assert.ok([p.description, (p.schema as { description?: string } | undefined)?.description].includes(h.description), "only the contract's own text");
          } else missing += 1;
          for (const f of h.facts) assert.ok(f.label && f.value !== "", `${p.name}: no empty facts`);
        }
      }
    }
    assert.ok(described > 0 && missing > 0);
  });

  it("resolves a $ref'd parameter: its description and its schema's facts", () => {
    const cursor = parameterHelp(param("itemsList", "cursor", "query"));
    assert.equal(cursor.description, "opaque, from the previous page's next_cursor");
    const limit = parameterHelp(param("itemsList", "limit", "query"));
    assert.equal(fact(limit.facts, "Default"), "50");
    assert.equal(fact(limit.facts, "Minimum"), "1");
    assert.equal(fact(limit.facts, "Maximum"), "200");
    assert.equal(limit.required, false);
  });

  it("reports a missing description and shows no generated example", () => {
    const q = parameterHelp(param("itemsList", "q", "query"));
    assert.equal(q.missingDescription, true);
    assert.equal(q.description, undefined);
    assert.equal(fact(q.facts, "Example"), undefined, "the form's placeholder is not presented as the contract's example");
    assert.deepEqual(q.facts, [{ label: "Type", value: "string" }]);
  });

  it("describes a parameter per operation: the same name can mean something else", () => {
    const asPath = parameterHelp(param("contactByRef", "external_ref", "path"));
    const asQuery = parameterHelp(param("contactsList", "external_ref", "query"));
    assert.equal(asPath.kind, "path parameter");
    assert.equal(asQuery.kind, "query parameter");
    assert.equal(fact(asPath.facts, "Length"), "1–128 characters");
    assert.equal(fact(asQuery.facts, "Length"), undefined);
  });

  it("documents the Idempotency-Key, headers and the endpoint", () => {
    const issue = op("invoiceIssue");
    assert.ok(issue.idempotencyParameter);
    const idem = parameterHelp(issue.idempotencyParameter);
    assert.equal(idem.kind, "header");
    assert.equal(idem.required, true);
    assert.equal(fact(idem.facts, "Length"), "1–128 characters");
    assert.ok(!issue.parameters.some((p) => p.name === "Idempotency-Key"), "edited in its own field");
    assert.match(parameterHelp(param("invoiceIssue", "X-EasyInvoice-Simulate", "header")).description ?? "", /^DEMO only\b/);
    const h = operationHelp(issue);
    assert.equal(h.title, "POST /invoices/{id}/issue");
    assert.ok((h.description ?? "").length > 300);
    assert.ok(h.lists?.some((l) => l.items.includes("invoices.issue")));
  });

  it("lists the body's fields, nested ones included, with their help", () => {
    const create = op("contactCreate");
    const fields = bodyFields(create.requestBody?.schema);
    const country = fields.find((f) => f.path === "address.country");
    assert.ok(country && country.required && country.depth === 1);
    assert.equal(fieldHelp(country).description, "ISO 3166-1 alpha-2");
    assert.equal(fieldHelp(fields.find((f) => f.path === "address.city") as never).missingDescription, true);
    assert.ok(fields.some((f) => f.path === "defaults.currency"));
    const lines = bodyFields(op("invoiceCreate").requestBody?.schema);
    assert.ok(lines.some((f) => f.path.startsWith("lines[].")), "array items are expanded");
    const body = bodyHelp(create);
    assert.ok(body?.lists?.[0]?.items.includes("name"));
  });

  it("states only the facts a schema has", () => {
    assert.deepEqual(schemaFacts({ type: ["string", "null"], enum: ["a", "b"], minLength: 2 }), [
      { label: "Type", value: "string, or null" },
      { label: "Length", value: "at least 2 characters" },
      { label: "Accepted values", value: "a, b", code: true },
    ]);
    assert.deepEqual(schemaFacts(undefined), []);
    assert.deepEqual(schemaFacts({ oneOf: [{ type: "integer" }, { type: "null" }], example: 3 }), [
      { label: "Type", value: "integer, or null" },
      { label: "Example", value: "3", code: true },
    ]);
  });

  it("explains a scope by the operations of the loaded contract that require it", () => {
    const h = scopeHelp("contacts.read", preview.operations);
    assert.ok(h.lists?.[0]?.items.includes("GET /contacts"));
    assert.ok(scopeHelp("contacts.read", release.operations).lists?.[0]?.items.includes("GET /contacts"));
    // A scope whose operations are all planned lists them in the preview only (r19 has no planned operation, so
    // the preview's payment operations are marked planned here).
    const planned = preview.operations.map((o) => (o.scopes.includes("payments.record") ? { ...o, status: "planned" as const } : o));
    assert.ok(scopeHelp("payments.record", planned).lists?.[0]?.items.includes("POST /invoices/{id}/payments"));
    assert.equal(scopeHelp("payments.record", planned.filter((o) => o.status === "available")).lists?.length, 0);
  });
});
