// Contextual help content, built only from the loaded specification (parameters, schemas, operations): no
// description is written here. Pure functions, no DOM, so they are tested without a browser. The popover that shows
// the content is in help.ts.

import type { OperationView, ParameterView } from "../../server/types.ts";

export interface HelpFact {
  readonly label: string;
  readonly value: string;
  /** Show the value as code. */
  readonly code?: boolean;
}

export interface HelpContent {
  readonly title: string;
  /** What the item is: "query parameter", "body field", "endpoint", … */
  readonly kind: string;
  readonly required?: boolean;
  readonly deprecated?: boolean;
  /** From the specification; absent when the specification has none. */
  readonly description?: string;
  /** The specification has no description where one is expected: the popover says so instead of inventing one. */
  readonly missingDescription?: boolean;
  readonly facts: readonly HelpFact[];
  /** Further lines from the specification (an operation's scopes, the operations that need a scope, …). */
  readonly lists?: ReadonlyArray<{ readonly label: string; readonly items: readonly string[]; readonly code?: boolean }>;
  readonly link?: { readonly label: string; readonly href: string };
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));
const nonEmpty = (s: unknown): s is string => typeof s === "string" && s.trim() !== "";

/** A schema without its `null` alternative (`type: [x, "null"]`, `oneOf: [x, {type: null}]`), and whether it had one. */
export function unwrapNullable(schema: unknown): { schema: Obj | undefined; nullable: boolean } {
  if (!isObj(schema)) return { schema: undefined, nullable: false };
  let nullable = false;
  let s: Obj = schema;
  if (Array.isArray(s.type) && s.type.includes("null")) {
    nullable = true;
    const rest = s.type.filter((t) => t !== "null");
    s = { ...s, type: rest.length === 1 ? rest[0] : rest };
  }
  for (const key of ["oneOf", "anyOf"] as const) {
    const list = s[key];
    if (Array.isArray(list)) {
      const nonNull = list.filter((x) => !(isObj(x) && x.type === "null"));
      if (nonNull.length < list.length) nullable = true;
      if (nonNull.length === 1 && isObj(nonNull[0])) {
        const { [key]: _drop, ...siblings } = s;
        s = { ...(nonNull[0] as Obj), ...siblings };
      }
    }
  }
  if (s.nullable === true) nullable = true;
  return { schema: mergeAllOf(s), nullable };
}

/** `allOf` parts merged into one object schema (properties, required), for display only. */
function mergeAllOf(s: Obj): Obj {
  if (!Array.isArray(s.allOf)) return s;
  const { allOf, ...rest } = s;
  let out: Obj = { ...rest };
  for (const part of allOf) {
    if (!isObj(part)) continue;
    const p = mergeAllOf(part);
    out = {
      ...p,
      ...out,
      properties: { ...(isObj(p.properties) ? p.properties : {}), ...(isObj(out.properties) ? out.properties : {}) },
      required: [...(Array.isArray(p.required) ? p.required : []), ...(Array.isArray(out.required) ? out.required : [])],
    };
  }
  if (isObj(out.properties) && Object.keys(out.properties).length === 0) delete out.properties;
  if (Array.isArray(out.required) && out.required.length === 0) delete out.required;
  return out;
}

/** A short type label: `string`, `integer`, `array of string`, `object`, `one of: string | integer`. */
export function typeLabel(schema: unknown): string {
  const { schema: s } = unwrapNullable(schema);
  if (!s) return "";
  if (s["x-circular"] === true) return "object";
  for (const key of ["oneOf", "anyOf"] as const) {
    const list = s[key];
    if (Array.isArray(list) && list.length > 0) return `one of: ${[...new Set(list.map((x) => typeLabel(x) || "value"))].join(" | ")}`;
  }
  const t = Array.isArray(s.type) ? s.type.join(" | ") : typeof s.type === "string" ? s.type : isObj(s.properties) ? "object" : s.enum ? "enum" : "";
  if (t === "array") {
    const inner = typeLabel(s.items);
    return inner ? `array of ${inner}` : "array";
  }
  return t;
}

const sameString = (a: string | undefined, b: string | undefined) => a !== undefined && b !== undefined && a.trim() === b.trim();

/** The facts a schema states, without empty rows. */
export function schemaFacts(schema: unknown): HelpFact[] {
  const { schema: s, nullable } = unwrapNullable(schema);
  if (!s) return [];
  const facts: HelpFact[] = [];
  const type = typeLabel(s);
  if (type) facts.push({ label: "Type", value: nullable ? `${type}, or null` : type });
  if (nonEmpty(s.format)) facts.push({ label: "Format", value: s.format, code: true });
  if (s.default !== undefined) facts.push({ label: "Default", value: text(s.default), code: true });
  if (typeof s.minimum === "number") facts.push({ label: "Minimum", value: String(s.minimum) });
  if (typeof s.exclusiveMinimum === "number") facts.push({ label: "Greater than", value: String(s.exclusiveMinimum) });
  if (typeof s.maximum === "number") facts.push({ label: "Maximum", value: String(s.maximum) });
  if (typeof s.exclusiveMaximum === "number") facts.push({ label: "Less than", value: String(s.exclusiveMaximum) });
  if (typeof s.multipleOf === "number") facts.push({ label: "Multiple of", value: String(s.multipleOf) });
  const minL = typeof s.minLength === "number" ? s.minLength : undefined;
  const maxL = typeof s.maxLength === "number" ? s.maxLength : undefined;
  if (minL !== undefined || maxL !== undefined) {
    facts.push({ label: "Length", value: minL !== undefined && maxL !== undefined ? (minL === maxL ? `${minL} characters` : `${minL}–${maxL} characters`) : minL !== undefined ? `at least ${minL} characters` : `at most ${maxL} characters` });
  }
  const minI = typeof s.minItems === "number" ? s.minItems : undefined;
  const maxI = typeof s.maxItems === "number" ? s.maxItems : undefined;
  if (minI !== undefined || maxI !== undefined) {
    facts.push({ label: "Items", value: minI !== undefined && maxI !== undefined ? `${minI}–${maxI}` : minI !== undefined ? `at least ${minI}` : `at most ${maxI}` });
  }
  if (s.uniqueItems === true) facts.push({ label: "Items", value: "unique" });
  if (nonEmpty(s.pattern)) facts.push({ label: "Pattern", value: s.pattern, code: true });
  const values = Array.isArray(s.enum) ? s.enum : isObj(s.items) && Array.isArray((s.items as Obj).enum) ? ((s.items as Obj).enum as unknown[]) : undefined;
  if (values?.length) facts.push({ label: "Accepted values", value: values.map((v) => text(v)).join(", "), code: true });
  if (s.const !== undefined) facts.push({ label: "Accepted value", value: text(s.const), code: true });
  const example = s.example !== undefined ? s.example : Array.isArray(s.examples) && s.examples.length ? s.examples[0] : undefined;
  if (example !== undefined) facts.push({ label: "Example", value: text(example), code: true });
  if (s.readOnly === true) facts.push({ label: "Access", value: "read-only (in replies only)" });
  if (s.writeOnly === true) facts.push({ label: "Access", value: "write-only (never returned)" });
  if (s.additionalProperties === false) facts.push({ label: "Other fields", value: "not allowed" });
  return facts;
}

const LOCATION: Record<ParameterView["in"], string> = { path: "path parameter", query: "query parameter", header: "header", cookie: "cookie" };

/** The description of a parameter: its own, or its schema's (for a `$ref`'d schema that carries one). */
function describe(own: string | undefined, schema: unknown): string | undefined {
  if (nonEmpty(own)) return own;
  const { schema: s } = unwrapNullable(schema);
  return s && nonEmpty(s.description) ? s.description : undefined;
}

export function parameterHelp(p: ParameterView): HelpContent {
  const description = describe(p.description, p.schema);
  const facts = schemaFacts(p.schema).filter((f) => f.label !== "Example");
  const example = p.contractExample !== undefined ? p.contractExample : schemaFacts(p.schema).find((f) => f.label === "Example")?.value;
  if (example !== undefined) facts.push({ label: "Example", value: text(example), code: true });
  return {
    title: p.name,
    kind: LOCATION[p.in],
    required: p.required,
    deprecated: p.deprecated,
    ...(description ? { description } : { missingDescription: true }),
    facts,
  };
}

export function fieldHelp(field: BodyField): HelpContent {
  const description = describe(undefined, field.schema);
  return {
    title: field.path,
    kind: "body field",
    required: field.required,
    deprecated: isObj(field.schema) && field.schema.deprecated === true,
    ...(description ? { description } : { missingDescription: true }),
    facts: schemaFacts(field.schema),
  };
}

export function bodyHelp(op: OperationView): HelpContent | undefined {
  const rb = op.requestBody;
  if (!rb) return undefined;
  const { schema: s } = unwrapNullable(rb.schema);
  const required = s && Array.isArray(s.required) ? s.required.filter((x): x is string => typeof x === "string") : [];
  const description = s && nonEmpty(s.description) ? s.description : undefined;
  return {
    title: "Request body",
    kind: `${op.method} ${op.path}`,
    required: rb.required,
    ...(description ? { description } : {}),
    facts: [{ label: "Content type", value: rb.contentTypes.join(", "), code: true }, ...schemaFacts(rb.schema).filter((f) => f.label !== "Example")],
    lists: required.length ? [{ label: "Required fields", items: required, code: true }] : [],
  };
}

export function operationHelp(op: OperationView): HelpContent {
  const lists: Array<{ label: string; items: string[]; code?: boolean }> = [];
  if (op.scopes.length) lists.push({ label: "Scopes (all required)", items: [...op.scopes], code: true });
  if (op.errors.length) lists.push({ label: "Operation-specific errors", items: [...op.errors], code: true });
  const responses = op.responses.filter((r) => r.status !== "DEFAULT").map((r) => `${r.status}${r.description ? ` ${r.description}` : ""}`);
  if (responses.length) lists.push({ label: "Responses", items: responses });
  const facts: HelpFact[] = [
    { label: "operationId", value: op.operationId, code: true },
    { label: "Status", value: op.status === "planned" ? "planned (designed, not implemented)" : op.status === "available" ? "implemented in this contract" : "unknown" },
    { label: "Environments", value: op.environments.map((e) => e.toUpperCase()).join(", ") || "not stated" },
  ];
  if (!op.scopes.length) facts.push({ label: "Scopes", value: "any valid key" });
  if (op.idempotencyKey !== "none") facts.push({ label: "Idempotency-Key", value: op.idempotencyKey });
  if (op.feature) facts.push({ label: "Feature", value: op.feature, code: true });
  if (op.accessModels?.length) facts.push({ label: "Access models", value: op.accessModels.join(", ") });
  const description = [op.summary, op.description].filter(nonEmpty).filter((d, i, all) => i === 0 || !sameString(d, all[0])).join("\n\n");
  return {
    title: `${op.method} ${op.path}`,
    kind: "endpoint",
    deprecated: op.deprecated,
    ...(description ? { description } : { missingDescription: true }),
    facts,
    lists,
    link: { label: "API reference", href: "#/docs/reference" },
  };
}

/** The help for a granted scope: the operations of the loaded specification that require it. */
export function scopeHelp(scope: string, operations: readonly OperationView[]): HelpContent {
  const needing = operations.filter((o) => o.scopes.includes(scope)).map((o) => `${o.method} ${o.path}`);
  return {
    title: scope,
    kind: "granted scope",
    facts: [],
    lists: needing.length ? [{ label: "Operations of the loaded contract that require it", items: needing, code: true }] : [],
    description: needing.length
      ? "Your key holds this scope. A scope permits a call; whether the operation is available right now is shown under API capabilities."
      : "Your key holds this scope. No operation of the loaded contract requires it. Availability right now is shown under API capabilities.",
    link: { label: "Permissions", href: "#/docs/permissions" },
  };
}

// --- body fields ------------------------------------------------------------------------------------------

export interface BodyField {
  /** `address.city`, `lines[].quantity`. */
  readonly path: string;
  readonly name: string;
  readonly depth: number;
  readonly required: boolean;
  readonly schema: unknown;
  readonly type: string;
}

/** The documented fields of a (dereferenced) body schema, nested objects and arrays of objects included. */
export function bodyFields(schema: unknown, maxDepth = 6): BodyField[] {
  const out: BodyField[] = [];
  const walk = (raw: unknown, prefix: string, depth: number) => {
    if (depth > maxDepth) return;
    const { schema: s } = unwrapNullable(raw);
    if (!s) return;
    let target: Obj | undefined = s;
    let path = prefix;
    if (s.type === "array" || (Array.isArray(s.type) && s.type.includes("array"))) {
      target = unwrapNullable(s.items).schema;
      path = `${prefix}[]`;
    }
    if (!target || !isObj(target.properties)) return;
    const required = Array.isArray(target.required) ? target.required : [];
    for (const [name, prop] of Object.entries(target.properties)) {
      const p = path ? `${path}.${name}` : name;
      out.push({ path: p, name, depth, required: required.includes(name), schema: prop, type: typeLabel(prop) });
      walk(prop, p, depth + 1);
    }
  };
  walk(schema, "", 0);
  return out;
}
