// The schema-driven body form's pure logic: schema classification (with the published contract and with synthetic
// schemas for constructs the contract does not use yet), field paths, unavailable fields, what the form can show,
// JSON text risks, samples and the mapping of validation issues to fields.

import assert from "node:assert/strict";
import path from "node:path";
import { describe, it } from "node:test";
import { loadPublishedSpecs, specView } from "../src/server/specs.ts";
import {
  bodyIssues,
  classify,
  clearRelated,
  deleteAt,
  getAt,
  inspect,
  jsonTextRisks,
  moveAt,
  parsePath,
  pathKey,
  sampleFor,
  serverIssues,
  setAt,
  unavailableNote,
  type FieldModel,
} from "../src/ui/lib/schema-form/model.ts";
import { REPOSITORY_ROOT } from "./mock-api.ts";

const specs = loadPublishedSpecs(path.join(REPOSITORY_ROOT, "openapi"));
const preview = specView("preview", specs.preview);
const schemaOf = (id: string) => preview.operations.find((o) => o.operationId === id)?.requestBody?.schema;
const prop = (m: FieldModel, name: string) => m.properties.find((p) => p.name === name);

describe("paths", () => {
  it("writes and reads the Core's and the server's field paths", () => {
    assert.equal(pathKey(["lines", 0, "quantity"]), "lines[0].quantity");
    assert.equal(pathKey([]), "");
    for (const t of ["body.lines[0].quantity", "lines[0].quantity", "lines.0.quantity", "/lines/0/quantity"]) assert.deepEqual(parsePath(t), ["lines", 0, "quantity"], t);
    assert.deepEqual(parsePath("body"), []);
    assert.equal(parsePath("lines[x"), undefined);
  });

  it("sets, deletes and moves values without touching the original; creates what is missing", () => {
    const v = { a: 1 };
    const w = setAt(v, ["lines", 1, "description"], "x");
    assert.deepEqual(v, { a: 1 });
    assert.deepEqual(w, { a: 1, lines: [null, { description: "x" }] });
    assert.equal(getAt(w, ["lines", 1, "description"]), "x");
    assert.deepEqual(deleteAt(w, ["a"]), { lines: [null, { description: "x" }] });
    assert.deepEqual(deleteAt({ l: [1, 2, 3] }, ["l", 1]), { l: [1, 3] });
    assert.deepEqual(moveAt({ l: [1, 2, 3] }, ["l"], 0, 1), { l: [2, 1, 3] });
    assert.deepEqual(moveAt({ l: [1, 2] }, ["l"], 0, -1), { l: [1, 2] });
  });
});

describe("classification", () => {
  it("builds the invoice draft form from the published contract", () => {
    const m = classify(schemaOf("invoiceCreate"));
    assert.equal(m.kind, "object");
    assert.deepEqual(m.properties.filter((p) => p.required).map((p) => p.name), ["kind", "buyer", "lines"]);
    assert.equal(prop(m, "kind")?.model.kind, "enum");
    assert.ok(prop(m, "kind")?.model.enumValues?.includes("invoice"));
    const buyer = prop(m, "buyer")?.model as FieldModel;
    assert.equal(buyer.kind, "object");
    assert.equal(buyer.properties.some((p) => p.required), false, "a conditional requirement is not made universal");
    assert.equal(prop(buyer, "address")?.model.kind, "object");
    const lines = prop(m, "lines")?.model as FieldModel;
    assert.equal(lines.kind, "array");
    assert.equal(lines.items?.kind, "object");
    assert.equal(prop(lines.items as FieldModel, "quantity")?.model.kind, "decimal", "Decimal stays a string");
    assert.equal(prop(lines.items as FieldModel, "quantity")?.required, false, "required only without an item: not universal");
    assert.equal(prop(m, "date_issued")?.model.format, "date");
    assert.equal(prop(m, "date_issued")?.model.nullable, true);
    assert.equal(prop(m, "metadata")?.model.kind, "dictionary");
    assert.equal(prop(m, "currency")?.model.schema.default, undefined, "depends on the contact and the company since r24");
    const cost = (prop(m, "margin_costs")?.model as FieldModel).items as FieldModel;
    assert.equal(prop(cost, "status")?.model.schema.default, "estimated", "a documented default is kept");
  });

  it("marks only fields the contract documents as not available", () => {
    const m = classify(schemaOf("invoiceCreate"));
    const unavailable = m.properties.filter((p) => p.unavailable).map((p) => p.name).sort();
    assert.deepEqual(unavailable, ["metadata", "reference", "settle_advances"]);
    const buyer = prop(m, "buyer")?.model as FieldModel;
    assert.deepEqual(buyer.properties.filter((p) => p.unavailable).map((p) => p.name), ["email"]);
    assert.equal(unavailableNote({ type: "string", "x-status": "planned" }), "Not available in this contract revision.");
    assert.equal(unavailableNote({ type: "string", description: "a normal field" }), undefined);
  });

  it("uses the same renderer model for contacts and items", () => {
    const c = classify(schemaOf("contactCreate"));
    assert.deepEqual(c.properties.filter((p) => p.required).map((p) => p.name), ["name", "party_type", "address"]);
    assert.equal(prop(c, "email")?.model.format, "email");
    const i = classify(schemaOf("itemCreate"));
    assert.equal(prop(i, "names")?.model.kind, "dictionary");
    assert.equal(prop(i, "rate")?.model.kind, "decimal");
    assert.equal(prop(i, "tracks_stock")?.model.kind, "boolean");
  });

  it("handles allOf, nullable unions, enum unions and const; refuses what it cannot represent", () => {
    const merged = classify({ allOf: [{ type: "object", required: ["a"], properties: { a: { type: "string" } } }, { type: "object", properties: { b: { type: "integer", minimum: 1 } } }] });
    assert.deepEqual(merged.properties.map((p) => [p.name, p.required, p.model.kind]), [["a", true, "string"], ["b", false, "integer"]]);
    assert.equal(classify({ allOf: [{ type: "string" }, { type: "object" }] }).kind, "unsupported");
    const nullable = classify({ oneOf: [{ type: "string", format: "uri" }, { type: "null" }] });
    assert.deepEqual([nullable.kind, nullable.nullable, nullable.format], ["string", true, "uri"]);
    assert.deepEqual(classify({ anyOf: [{ const: "a" }, { const: "b" }] }).enumValues, ["a", "b"]);
    assert.equal(classify({ const: "x" }).kind, "const");
    assert.equal(classify({ type: ["string", "null"] }).nullable, true);
    const choice = classify({ oneOf: [{ type: "object", properties: { a: { type: "string" } } }, { type: "object", properties: { b: { type: "string" } } }] });
    assert.equal(choice.kind, "unsupported");
    assert.match(choice.reason ?? "", /choice between 2/);
    assert.equal(classify({ type: ["string", "integer"] }).kind, "unsupported");
    assert.equal(classify({ type: "array", items: { type: "array" } }).kind, "unsupported");
    assert.equal(classify({ type: "object", if: { properties: {} }, then: {}, properties: {} }).conditional, true);
    assert.equal(classify({ type: "number", minimum: 0 }).kind, "number");
  });
});

describe("what the form can show", () => {
  const m = classify({ type: "object", properties: { a: { type: "object", properties: { x: { type: "string" } } }, n: { type: "integer" }, extra: { oneOf: [{ type: "string" }, { type: "integer" }] } } });

  it("reports wrong structures, unknown properties and unsupported parts; a wrong primitive stays editable", () => {
    const r = inspect({ a: "text", n: "7", z: 1 }, m);
    assert.deepEqual(r.mismatched, ["a"]);
    assert.deepEqual(r.unknown, ["z"]);
    assert.deepEqual(r.unsupported, ["extra"]);
    assert.deepEqual(inspect({ a: { x: "y" }, n: 7 }, m).mismatched, []);
  });

  it("finds what JSON.parse would lose", () => {
    assert.deepEqual(jsonTextRisks('{"a":1,"b":{"a":2},"a":3}').duplicateKeys, ["a"]);
    assert.deepEqual(jsonTextRisks('{"s":"a\\"b","t":"a\\"b"}').duplicateKeys, []);
    assert.deepEqual(jsonTextRisks('{"n": 12345678901234567890, "m": 1.25}').impreciseNumbers, ["12345678901234567890"]);
    assert.deepEqual(jsonTextRisks('{"price": "12345678901234567890"}').impreciseNumbers, [], "a numeric string is not a number");
  });
});

describe("samples", () => {
  it("are synthetic, schema-shaped, keep decimals as strings and leave unavailable fields out", () => {
    const s = sampleFor(schemaOf("invoiceCreate")) as Record<string, unknown>;
    assert.equal(s.kind, "invoice");
    const buyer = s.buyer as Record<string, unknown>;
    assert.equal(buyer.name, "Example");
    assert.equal(buyer.party_type, "business");
    assert.equal(buyer.email, undefined, "documented as not available");
    assert.equal((buyer.address as Record<string, unknown>).country, "HR");
    const line = (s.lines as Array<Record<string, unknown>>)[0] as Record<string, unknown>;
    assert.equal(typeof line.quantity, "string");
    assert.match(String(line.unit_price), /^\d+\.\d{2}$/);
    for (const k of ["reference", "note", "metadata", "settle_advances"]) assert.equal(s[k], undefined, k);
    assert.equal(sampleFor({ oneOf: [{ type: "object" }, { type: "array" }] }), undefined);
  });
});

describe("validation issues on fields", () => {
  it("maps the Core's body issues and the server's details to fields", () => {
    const core = bodyIssues([{ path: "body.buyer.name", message: "is required" }, { path: "body.lines[0].quantity", message: "must match pattern" }, { path: "query.limit", message: "x" }, { path: "body", message: "is required" }]);
    assert.deepEqual([...core.keys()], ["buyer.name", "lines[0].quantity", ""]);
    const server = serverIssues([{ field: "lines[0].unit_price", code: "invalid", message: "Unit price must be positive." }, { code: "x" }, { field: "body.buyer.name", message: "Required." }]);
    assert.deepEqual(server.get("lines[0].unit_price"), ["Unit price must be positive. (invalid)"]);
    assert.deepEqual(server.get("buyer.name"), ["Required."]);
    assert.equal(server.size, 2);
  });

  it("clears stale errors of an edited field, its children and its parents", () => {
    const e = new Map([["lines[0].quantity", ["a"]], ["lines[0]", ["b"]], ["lines[1].quantity", ["c"]], ["buyer.name", ["d"]]]);
    clearRelated(e, "lines[0].quantity");
    assert.deepEqual([...e.keys()].sort(), ["buyer.name", "lines[1].quantity"]);
  });
});
