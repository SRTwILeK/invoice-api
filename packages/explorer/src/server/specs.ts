// The published specifications (release and preview) loaded through the Core's operation registry, and the
// operation views the UI renders: every endpoint, parameter and body schema comes from the specification.

import { readFileSync } from "node:fs";
import path from "node:path";
import { loadSpecification, type OperationInfo, type OperationRegistry, type ParameterInfo, type SpecificationType } from "@easyinvoice/api-core";
import type { OperationView, ParameterView, SpecView } from "./types.ts";

export interface LoadedSpecs {
  readonly release: OperationRegistry;
  readonly preview: OperationRegistry;
  readonly manifest: Record<string, unknown>;
}

/** Loads both specifications from the repository's `openapi/` folder. */
export function loadPublishedSpecs(openapiDir: string): LoadedSpecs {
  const manifestText = readFileSync(path.join(openapiDir, "manifest.json"), "utf8");
  const manifest = JSON.parse(manifestText) as Record<string, unknown>;
  const read = (file: string, type: SpecificationType): OperationRegistry =>
    loadSpecification(readFileSync(path.join(openapiDir, file), "utf8"), { type, manifest: manifestText });
  return { release: read("openapi.json", "release"), preview: read("openapi-preview.json", "preview"), manifest };
}

type Json = unknown;
const isObject = (v: Json): v is Record<string, Json> => typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * A schema with its local `$ref`s replaced by their targets, for display, form generation and examples (validation
 * itself runs in the Core on the original). Cycles and very deep nesting end in `{ "$ref": … }` placeholders.
 */
export function dereference(registry: OperationRegistry, schema: Json, seen: readonly string[] = [], depth = 0): Json {
  if (Array.isArray(schema)) return schema.map((s) => dereference(registry, s, seen, depth + 1));
  if (!isObject(schema)) return schema;
  if (typeof schema.$ref === "string" && schema.$ref.startsWith("#")) {
    const ref = schema.$ref;
    if (seen.includes(ref) || depth > 24) return { $ref: ref, "x-circular": true };
    const target = registry.resolve(decodeURIComponent(ref.slice(1)));
    const { $ref: _r, ...siblings } = schema;
    const resolved = dereference(registry, target, [...seen, ref], depth + 1);
    return isObject(resolved) ? { ...resolved, ...dereference(registry, siblings, seen, depth + 1) as object } : resolved;
  }
  const out: Record<string, Json> = {};
  for (const [k, v] of Object.entries(schema)) out[k] = dereference(registry, v, seen, depth + 1);
  return out;
}

/**
 * An example value for a schema: `example`/`examples`/`default`/`const`/first `enum` value when given, otherwise a
 * type-shaped placeholder. Objects get their required properties (all properties when `full`).
 */
export function exampleFor(schema: Json, full = false, depth = 0): Json {
  if (!isObject(schema) || depth > 8) return null;
  if (schema.example !== undefined) return schema.example;
  if (Array.isArray(schema.examples) && schema.examples.length > 0) return schema.examples[0];
  if (schema.const !== undefined) return schema.const;
  if (schema.default !== undefined) return schema.default;
  if (Array.isArray(schema.enum) && schema.enum.length > 0) return schema.enum[0];
  for (const key of ["oneOf", "anyOf"] as const) {
    const list = schema[key];
    if (Array.isArray(list) && list.length > 0) {
      const first = list.find((s) => !(isObject(s) && s.type === "null")) ?? list[0];
      return exampleFor(first, full, depth + 1);
    }
  }
  if (Array.isArray(schema.allOf)) {
    const merged: Record<string, Json> = {};
    for (const part of schema.allOf) {
      const v = exampleFor(part, full, depth + 1);
      if (isObject(v)) Object.assign(merged, v);
    }
    return merged;
  }
  let type = schema.type;
  if (Array.isArray(type)) type = type.find((t) => t !== "null") ?? type[0];
  if (type === undefined && isObject(schema.properties)) type = "object";
  switch (type) {
    case "object": {
      const out: Record<string, Json> = {};
      const props = isObject(schema.properties) ? schema.properties : {};
      const required = Array.isArray(schema.required) ? schema.required.filter((r): r is string => typeof r === "string") : [];
      for (const [name, prop] of Object.entries(props)) {
        if (full || required.includes(name)) out[name] = exampleFor(prop, full, depth + 1);
      }
      return out;
    }
    case "array": {
      const min = typeof schema.minItems === "number" ? schema.minItems : 0;
      return min > 0 || full ? [exampleFor(schema.items, full, depth + 1)] : [];
    }
    case "string":
      return stringExample(schema);
    case "integer":
      return typeof schema.minimum === "number" ? schema.minimum : 1;
    case "number":
      return typeof schema.minimum === "number" ? schema.minimum : 1;
    case "boolean":
      return false;
    case "null":
      return null;
    default:
      return null;
  }
}

function stringExample(schema: Record<string, Json>): string {
  switch (schema.format) {
    case "date":
      return "2026-01-31";
    case "date-time":
      return "2026-01-31T09:00:00Z";
    case "uuid":
      return "00000000-0000-4000-8000-000000000000";
    case "email":
      return "billing@example.invalid";
    case "uri":
      return "https://example.invalid/";
    default:
      if (typeof schema.pattern === "string" && /\\d|\[0-9\]/.test(schema.pattern) && /\\\.|\./.test(schema.pattern)) return "1.00";
      return "string";
  }
}

function contractExample(p: ParameterInfo, schema: Json): Json {
  if (p.example !== undefined) return p.example;
  if (!isObject(schema)) return undefined;
  if (schema.example !== undefined) return schema.example;
  return Array.isArray(schema.examples) && schema.examples.length > 0 ? schema.examples[0] : undefined;
}

function parameterView(registry: OperationRegistry, p: ParameterInfo): ParameterView {
  const schema = p.schema === undefined ? undefined : dereference(registry, p.schema);
  return {
    name: p.name,
    in: p.in,
    required: p.required,
    description: p.description,
    schema,
    example: p.example !== undefined ? p.example : schema === undefined ? undefined : exampleFor(schema),
    contractExample: contractExample(p, schema),
    deprecated: p.deprecated,
  };
}

const isIdempotencyKey = (p: ParameterInfo) => p.in === "header" && p.name.toLowerCase() === "idempotency-key";

export function operationView(registry: OperationRegistry, op: OperationInfo): OperationView {
  const json = op.requestBody?.content.find((c) => /json/i.test(c.contentType)) ?? op.requestBody?.content[0];
  const bodySchema = json?.schema === undefined ? undefined : dereference(registry, json.schema);
  return {
    operationId: op.operationId,
    method: op.method,
    path: op.pathTemplate,
    summary: op.summary,
    description: op.description,
    tags: [...op.tags],
    status: op.status,
    environments: [...op.environments],
    scopes: [...op.scopes],
    conditionalScopes: op.conditionalScopes,
    accessModels: op.accessModels ? [...op.accessModels] : undefined,
    feature: op.feature,
    errors: [...op.errors],
    deprecated: op.deprecated,
    idempotencyKey: op.idempotencyKey,
    idempotencyParameter: (() => {
      const p = op.parameters.find(isIdempotencyKey);
      return p ? parameterView(registry, p) : undefined;
    })(),
    parameters: op.parameters.filter((p) => p.in !== "cookie" && !isIdempotencyKey(p)).map((p) => parameterView(registry, p)),
    requestBody: op.requestBody
      ? {
          required: op.requestBody.required,
          contentTypes: op.requestBody.content.map((c) => c.contentType),
          schema: bodySchema,
          example: bodySchema === undefined ? undefined : exampleFor(bodySchema),
          fullExample: bodySchema === undefined ? undefined : exampleFor(bodySchema, true),
        }
      : undefined,
    responses: op.responses.map((r) => ({
      status: r.status,
      description: r.description,
      contentTypes: r.content.map((c) => c.contentType),
      headers: [...r.headers],
    })),
  };
}

export function specView(type: SpecificationType, registry: OperationRegistry): SpecView {
  const ops = registry.list();
  const tagOrder = registry.tags();
  const known = new Set(tagOrder.map((t) => t.name));
  const extra = [...new Set(ops.flatMap((o) => (o.tags.length > 0 ? o.tags : ["other"])))].filter((t) => !known.has(t));
  return {
    type,
    contract: { ...registry.contract },
    tags: [...tagOrder, ...extra.map((name) => ({ name, description: undefined }))],
    operations: ops.map((op) => operationView(registry, op)),
  };
}
