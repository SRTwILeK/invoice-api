// The schema-driven request body form, without the DOM: what a (dereferenced) JSON Schema becomes as form fields,
// how a field path addresses a value inside the body, which parts of a body the form cannot show faithfully, and
// synthetic samples. The body's JSON value is the only state: the form reads it and writes it back; nothing here
// validates (the API Core does, with Ajv, on the request that is actually prepared).

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

// --- paths -------------------------------------------------------------------------------------------------

/** A location inside the body: property names and array indexes. */
export type Path = ReadonlyArray<string | number>;

/** `buyer.address.city`, `lines[0].quantity`; the root is the empty string. Same form as the Core's issues. */
export function pathKey(path: Path): string {
  let out = "";
  for (const seg of path) out += typeof seg === "number" ? `[${seg}]` : out === "" ? seg : `.${seg}`;
  return out;
}

/**
 * Reads a field path as the Core (`body.lines[0].quantity`) or a server (`lines[0].quantity`, `lines.0.quantity`,
 * `/lines/0/quantity`) writes it. Returns undefined for something that is not a path.
 */
export function parsePath(text: string): Path | undefined {
  let t = text.trim();
  if (t === "") return [];
  if (t.startsWith("/")) return t.slice(1).split("/").map((s) => s.replace(/~1/g, "/").replace(/~0/g, "~")).map((s) => (/^\d+$/.test(s) ? Number(s) : s));
  if (t === "body") return [];
  if (t.startsWith("body.") || t.startsWith("body[")) t = t.slice(4).replace(/^\./, "");
  const out: Array<string | number> = [];
  const re = /([^.[\]]+)|\[(\d+)\]/g;
  let m: RegExpExecArray | null;
  let consumed = 0;
  while ((m = re.exec(t)) !== null) {
    const between = t.slice(consumed, m.index);
    if (between !== "" && between !== ".") return undefined;
    if (m[2] !== undefined) out.push(Number(m[2]));
    else out.push(/^\d+$/.test(m[1] as string) ? Number(m[1]) : (m[1] as string));
    consumed = m.index + m[0].length;
  }
  return consumed === t.length ? out : undefined;
}

export function getAt(value: unknown, path: Path): unknown {
  let v = value;
  for (const seg of path) {
    if (typeof seg === "number") v = Array.isArray(v) ? v[seg] : undefined;
    else v = isObj(v) ? v[seg] : undefined;
    if (v === undefined) return undefined;
  }
  return v;
}

/** A copy of `value` with `v` at `path`; missing objects and arrays on the way are created. */
export function setAt(value: unknown, path: Path, v: unknown): unknown {
  if (path.length === 0) return v;
  const [head, ...rest] = path as [string | number, ...Array<string | number>];
  if (typeof head === "number") {
    const arr = Array.isArray(value) ? [...value] : [];
    while (arr.length < head) arr.push(null);
    arr[head] = setAt(arr[head], rest, v);
    return arr;
  }
  const obj: Obj = isObj(value) ? { ...value } : {};
  obj[head] = setAt(obj[head], rest, v);
  return obj;
}

/** A copy of `value` without the property or array item at `path` (the field is then omitted). */
export function deleteAt(value: unknown, path: Path): unknown {
  if (path.length === 0) return undefined;
  const parentPath = path.slice(0, -1);
  const last = path[path.length - 1];
  const parent = getAt(value, parentPath);
  if (typeof last === "number" && Array.isArray(parent)) return setAt(value, parentPath, parent.filter((_, i) => i !== last));
  if (typeof last === "string" && isObj(parent) && last in parent) {
    const { [last]: _gone, ...rest } = parent;
    return setAt(value, parentPath, rest);
  }
  return value;
}

/** Moves an array item one place up (-1) or down (+1). */
export function moveAt(value: unknown, arrayPath: Path, index: number, delta: -1 | 1): unknown {
  const arr = getAt(value, arrayPath);
  const to = index + delta;
  if (!Array.isArray(arr) || to < 0 || to >= arr.length) return value;
  const next = [...arr];
  [next[index], next[to]] = [next[to], next[index]];
  return setAt(value, arrayPath, next);
}

// --- schema → field model ----------------------------------------------------------------------------------

export type FieldKind = "string" | "decimal" | "integer" | "number" | "boolean" | "enum" | "const" | "object" | "array" | "dictionary" | "unsupported";

export interface PropertyModel {
  readonly name: string;
  readonly required: boolean;
  readonly model: FieldModel;
  /** Documented as not available in this contract revision: the contract's own words, or undefined. */
  readonly unavailable: string | undefined;
}

export interface FieldModel {
  readonly kind: FieldKind;
  /** The (merged) schema the field was built from: for help, hints and attributes. */
  readonly schema: Obj;
  readonly nullable: boolean;
  readonly format: string | undefined;
  readonly enumValues: readonly Json[] | undefined;
  readonly constValue: Json | undefined;
  readonly properties: readonly PropertyModel[];
  /** The value schema of additional properties (a dictionary, or extra keys beside the properties). */
  readonly additional: FieldModel | undefined;
  readonly items: FieldModel | undefined;
  /** Rules the form does not evaluate (if/then/else, dependent schemas): shown as a note; the Core checks them. */
  readonly conditional: boolean;
  /** Why the form cannot represent this part faithfully (kind `unsupported`). */
  readonly reason: string | undefined;
}

const DECIMAL_PATTERN = /\\d|\[0-9\]/;

function base(schema: Obj, patch: Partial<FieldModel>): FieldModel {
  return {
    kind: "unsupported",
    schema,
    nullable: false,
    format: typeof schema.format === "string" ? schema.format : undefined,
    enumValues: undefined,
    constValue: undefined,
    properties: [],
    additional: undefined,
    items: undefined,
    conditional: schema.if !== undefined || schema.dependentSchemas !== undefined || schema.dependentRequired !== undefined,
    reason: undefined,
    ...patch,
  };
}

/** Merges `allOf` parts into one object schema; undefined when the parts cannot be combined safely. */
function mergeAllOf(schema: Obj): Obj | undefined {
  const parts = (schema.allOf as unknown[]).filter(isObj).map((p) => (Array.isArray(p.allOf) ? mergeAllOf(p) : p));
  if (parts.some((p) => p === undefined)) return undefined;
  const { allOf: _a, ...own } = schema;
  const merged: Obj = { ...own };
  const props: Obj = isObj(own.properties) ? { ...own.properties } : {};
  const required = new Set<string>(Array.isArray(own.required) ? (own.required as string[]) : []);
  for (const part of parts as Obj[]) {
    const t = part.type ?? (isObj(part.properties) ? "object" : undefined);
    if (t !== undefined && t !== "object") return undefined;
    for (const [k, v] of Object.entries(isObj(part.properties) ? part.properties : {})) {
      if (k in props && JSON.stringify(props[k]) !== JSON.stringify(v)) return undefined;
      props[k] = v;
    }
    for (const r of Array.isArray(part.required) ? part.required : []) if (typeof r === "string") required.add(r);
    for (const [k, v] of Object.entries(part)) if (!["properties", "required", "type", "description"].includes(k) && merged[k] === undefined) merged[k] = v;
    if (merged.description === undefined && typeof part.description === "string") merged.description = part.description;
  }
  return { ...merged, type: "object", properties: props, required: [...required] };
}

export function classify(raw: unknown, depth = 0): FieldModel {
  if (!isObj(raw)) return base({}, { reason: "no schema" });
  let schema = raw;
  if (depth > 12 || schema["x-circular"] === true) return base(schema, { reason: "a recursive structure" });
  if (Array.isArray(schema.allOf)) {
    const merged = mergeAllOf(schema);
    if (!merged) return base(schema, { reason: "combined schemas (allOf) that cannot be merged into one form" });
    schema = merged;
  }
  let nullable = false;
  for (const key of ["anyOf", "oneOf"] as const) {
    const list = schema[key];
    if (!Array.isArray(list)) continue;
    const nonNull = list.filter((s) => !(isObj(s) && s.type === "null"));
    nullable ||= nonNull.length < list.length;
    const { [key]: _l, ...rest } = schema;
    if (nonNull.length === 1 && isObj(nonNull[0])) {
      const inner = classify({ ...rest, ...nonNull[0], description: rest.description ?? nonNull[0].description }, depth + 1);
      return { ...inner, nullable: inner.nullable || nullable };
    }
    if (nonNull.length > 0 && nonNull.every((s) => isObj(s) && (s.const !== undefined || Array.isArray(s.enum)))) {
      const values = nonNull.flatMap((s) => ((s as Obj).const !== undefined ? [(s as Obj).const as Json] : ((s as Obj).enum as Json[])));
      return base(schema, { kind: "enum", enumValues: values, nullable });
    }
    return base(schema, { reason: `a choice between ${nonNull.length} different structures (${key})`, nullable });
  }
  let type = schema.type;
  if (Array.isArray(type)) {
    const nonNull = type.filter((t) => t !== "null");
    nullable ||= nonNull.length < type.length;
    if (nonNull.length !== 1) return base(schema, { nullable, reason: nonNull.length === 0 ? "only null" : `several types (${nonNull.join(", ")})` });
    type = nonNull[0];
  }
  if (Array.isArray(schema.enum)) {
    const values = (schema.enum as Json[]).filter((v) => v !== null);
    return base(schema, { kind: "enum", enumValues: values, nullable: nullable || values.length < (schema.enum as unknown[]).length });
  }
  if (schema.const !== undefined) return base(schema, { kind: "const", constValue: schema.const as Json, nullable });
  if (type === undefined && (isObj(schema.properties) || isObj(schema.additionalProperties))) type = "object";
  switch (type) {
    case "string":
      return base(schema, { kind: typeof schema.pattern === "string" && DECIMAL_PATTERN.test(schema.pattern) && /\\\./.test(schema.pattern) ? "decimal" : "string", nullable });
    case "integer":
    case "number":
    case "boolean":
      return base(schema, { kind: type, nullable });
    case "array": {
      if (schema.prefixItems !== undefined) return base(schema, { nullable, reason: "a tuple (prefixItems)" });
      const items = classify(schema.items, depth + 1);
      if (items.kind === "array") return base(schema, { nullable, reason: "a list of lists" });
      return base(schema, { kind: "array", items, nullable });
    }
    case "object": {
      if (schema.patternProperties !== undefined) return base(schema, { nullable, reason: "properties defined by name patterns (patternProperties)" });
      const required = new Set(Array.isArray(schema.required) ? (schema.required as string[]) : []);
      const properties: PropertyModel[] = Object.entries(isObj(schema.properties) ? schema.properties : {}).map(([name, s]) => ({
        name,
        required: required.has(name),
        model: classify(s, depth + 1),
        unavailable: unavailableNote(s),
      }));
      const additional = isObj(schema.additionalProperties) ? classify(schema.additionalProperties, depth + 1) : undefined;
      if (properties.length === 0 && additional) return base(schema, { kind: "dictionary", additional, nullable });
      return base(schema, { kind: "object", properties, additional, nullable });
    }
    default:
      return base(schema, { nullable, reason: type === undefined ? "a schema without a type" : `type ${String(type)}` });
  }
}

/**
 * Whether the contract documents a field as not available in this revision. A machine-readable marker wins
 * (`x-status: planned`, `x-availability: not_available`); until the contract has one, a description that names the
 * documented refusal code `not_available` counts, and its own words are shown. Nothing else is inferred.
 */
export function unavailableNote(schema: unknown): string | undefined {
  if (!isObj(schema)) return undefined;
  const description = typeof schema.description === "string" ? schema.description : undefined;
  if (schema["x-status"] === "planned" || schema["x-availability"] === "not_available") return description ?? "Not available in this contract revision.";
  if (description && /\bnot_available\b/.test(description)) return description;
  return undefined;
}

// --- what the form can show --------------------------------------------------------------------------------

export interface Representation {
  /** Paths whose value does not have the shape the schema describes: shown as JSON, not as form controls. */
  readonly mismatched: readonly string[];
  /** Properties in the body that the schema does not describe (kept and sent; editable in Raw JSON). */
  readonly unknown: readonly string[];
  /** Parts of the schema the form cannot render: shown as JSON editors. */
  readonly unsupported: readonly string[];
}

export function matches(value: unknown, model: FieldModel): boolean {
  if (value === undefined) return true;
  if (value === null) return model.nullable || model.kind === "unsupported";
  switch (model.kind) {
    case "string":
    case "decimal":
      return typeof value === "string";
    case "integer":
      return typeof value === "number" && Number.isInteger(value);
    case "number":
      return typeof value === "number";
    case "boolean":
      return typeof value === "boolean";
    case "enum":
      return (model.enumValues ?? []).some((v) => v === value);
    case "const":
      return value === model.constValue;
    case "object":
    case "dictionary":
      return isObj(value);
    case "array":
      return Array.isArray(value);
    case "unsupported":
      return true;
  }
}

export function inspect(value: unknown, model: FieldModel, path: Path = []): Representation {
  const mismatched: string[] = [];
  const unknown: string[] = [];
  const unsupported: string[] = [];
  const walk = (v: unknown, m: FieldModel, p: Path) => {
    if (m.kind === "unsupported") {
      unsupported.push(pathKey(p));
      return;
    }
    if (!matches(v, m)) {
      // A primitive of the wrong type is still editable in its control (the Core reports it); a wrong structure is not.
      if (["object", "dictionary", "array"].includes(m.kind) || (typeof v === "object" && v !== null)) mismatched.push(pathKey(p));
      return;
    }
    if (v === undefined || v === null) {
      if (m.kind === "object") for (const prop of m.properties) if (prop.model.kind === "unsupported") unsupported.push(pathKey([...p, prop.name]));
      return;
    }
    if (m.kind === "object" && isObj(v)) {
      const names = new Set(m.properties.map((x) => x.name));
      for (const prop of m.properties) walk(v[prop.name], prop.model, [...p, prop.name]);
      for (const k of Object.keys(v)) {
        if (names.has(k)) continue;
        if (m.additional) walk(v[k], m.additional, [...p, k]);
        else unknown.push(pathKey([...p, k]));
      }
    } else if (m.kind === "dictionary" && isObj(v) && m.additional) {
      for (const [k, x] of Object.entries(v)) walk(x, m.additional, [...p, k]);
    } else if (m.kind === "array" && Array.isArray(v) && m.items) {
      v.forEach((x, i) => walk(x, m.items as FieldModel, [...p, i]));
    }
  };
  walk(value, model, path);
  return { mismatched, unknown, unsupported };
}

/**
 * What `JSON.parse` would lose from a body text: duplicate keys (only the last one survives) and numbers that a
 * JavaScript number cannot hold exactly. The form works on the parsed value, so such a text stays raw.
 */
export function jsonTextRisks(text: string): { duplicateKeys: string[]; impreciseNumbers: string[] } {
  const duplicateKeys: string[] = [];
  const impreciseNumbers: string[] = [];
  const stack: Array<{ keys: Set<string> | undefined; expectKey: boolean }> = [];
  let i = 0;
  const readString = (): string => {
    let out = "";
    i++;
    while (i < text.length && text[i] !== '"') {
      if (text[i] === "\\") {
        out += text.slice(i, i + 2);
        i += 2;
      } else out += text[i++];
    }
    i++;
    return out;
  };
  while (i < text.length) {
    const c = text[i] as string;
    const top = stack[stack.length - 1];
    if (c === "{") {
      stack.push({ keys: new Set(), expectKey: true });
      i++;
    } else if (c === "[") {
      stack.push({ keys: undefined, expectKey: false });
      i++;
    } else if (c === "}" || c === "]") {
      stack.pop();
      i++;
    } else if (c === ",") {
      if (top?.keys) top.expectKey = true;
      i++;
    } else if (c === '"') {
      const s = readString();
      if (top?.keys && top.expectKey) {
        if (top.keys.has(s)) duplicateKeys.push(s);
        top.keys.add(s);
        top.expectKey = false;
      }
    } else if (c === "-" || (c >= "0" && c <= "9")) {
      const m = /^-?\d+(\.\d+)?([eE][+-]?\d+)?/.exec(text.slice(i));
      const num = m ? m[0] : c;
      if (m) {
        const digits = num.replace(/^-/, "").replace(/[eE].*$/, "").replace(".", "").replace(/^0+/, "");
        if (digits.length > 15 && String(Number(num)) !== num) impreciseNumbers.push(num);
      }
      i += num.length;
    } else i++;
  }
  return { duplicateKeys, impreciseNumbers };
}

// --- samples -----------------------------------------------------------------------------------------------

const SAMPLE_TEXT = "Example";

/**
 * A synthetic sample for a schema, for the explicit "Generate sample" action only: documented examples, defaults,
 * constants and the first enum value where the contract has them, placeholders otherwise. Objects get their required
 * properties; an object that requires nothing gets its non-nullable, available properties (so that, for example, an
 * inline buyer or a line is filled). Fields documented as not available are left out. Business rules written only in
 * descriptions are not applied: the sample is a starting point, not a guaranteed valid request.
 */
export function sampleFor(raw: unknown, depth = 0): Json | undefined {
  const model = classify(raw);
  return sampleOf(model, depth);
}

function sampleOf(m: FieldModel, depth: number): Json | undefined {
  const s = m.schema;
  if (depth > 8) return undefined;
  if (s.example !== undefined) return s.example as Json;
  if (Array.isArray(s.examples) && s.examples.length > 0) return s.examples[0] as Json;
  if (s.default !== undefined) return s.default as Json;
  switch (m.kind) {
    case "const":
      return m.constValue;
    case "enum":
      return m.enumValues?.[0];
    case "boolean":
      return false;
    case "integer":
    case "number":
      return typeof s.minimum === "number" ? s.minimum : 1;
    case "decimal":
      return "1.00";
    case "string":
      return stringSample(s);
    case "object": {
      const out: { [k: string]: Json } = {};
      const anyRequired = m.properties.some((p) => p.required);
      for (const p of m.properties) {
        if (p.unavailable) continue;
        const take = p.required || (!anyRequired && !p.model.nullable && p.model.kind !== "array" && p.model.kind !== "dictionary");
        if (!take) continue;
        const v = sampleOf(p.model, depth + 1);
        if (v !== undefined) out[p.name] = v;
      }
      return out;
    }
    case "array": {
      const min = typeof s.minItems === "number" ? s.minItems : 0;
      if (min === 0 || !m.items) return [];
      const v = sampleOf(m.items, depth + 1);
      return v === undefined ? [] : Array.from({ length: min }, () => v);
    }
    case "dictionary": {
      const min = typeof s.minProperties === "number" ? s.minProperties : 0;
      if (min === 0 || !m.additional) return {};
      const v = sampleOf(m.additional, depth + 1);
      return v === undefined ? {} : { key: v };
    }
    case "unsupported":
      return undefined;
  }
}

function stringSample(s: Obj): string {
  const fmt = typeof s.format === "string" ? s.format : "";
  let v: string;
  switch (fmt) {
    case "date":
      v = "2026-01-31";
      break;
    case "date-time":
      v = "2026-01-31T09:00:00Z";
      break;
    case "email":
      v = "billing@example.invalid";
      break;
    case "uri":
    case "url":
      v = "https://example.invalid/";
      break;
    case "uuid":
      v = "00000000-0000-4000-8000-000000000000";
      break;
    default:
      v = typeof s.pattern === "string" && /^\^\[A-Z\]\{2\}\$$/.test(s.pattern) ? "HR" : SAMPLE_TEXT;
  }
  if (typeof s.maxLength === "number" && v.length > s.maxLength) v = v.slice(0, s.maxLength);
  if (typeof s.minLength === "number" && v.length < s.minLength) v = v.padEnd(s.minLength, "x");
  return v;
}

// --- validation issues → fields ----------------------------------------------------------------------------

/** Field errors keyed by `pathKey`; the root of the body is the key "". */
export type FieldErrors = ReadonlyMap<string, readonly string[]>;

/** The Core's request validation issues that concern the body, by field. */
export function bodyIssues(issues: ReadonlyArray<{ path: string; message: string }>): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const issue of issues) {
    if (issue.path !== "body" && !issue.path.startsWith("body.") && !issue.path.startsWith("body[")) continue;
    const p = parsePath(issue.path);
    if (!p) continue;
    const k = pathKey(p);
    out.set(k, [...(out.get(k) ?? []), issue.message]);
  }
  return out;
}

/** A server's `validation_failed` details (`{ field, code, message }`) by field; entries without a field are left out. */
export function serverIssues(details: readonly unknown[] | undefined): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const d of details ?? []) {
    if (!isObj(d) || typeof d.field !== "string") continue;
    const p = parsePath(d.field);
    if (!p) continue;
    const k = pathKey(p);
    const text = [typeof d.message === "string" ? d.message : undefined, typeof d.code === "string" ? `(${d.code})` : undefined].filter(Boolean).join(" ") || "invalid";
    out.set(k, [...(out.get(k) ?? []), text]);
  }
  return out;
}

/** Drops the errors of a field, of the fields inside it and of the fields that contain it (they may be stale now). */
export function clearRelated(errors: Map<string, string[]>, key: string): void {
  for (const k of [...errors.keys()]) {
    if (k === key || k.startsWith(`${key}.`) || k.startsWith(`${key}[`) || key.startsWith(k === "" ? "" : `${k}.`) || key.startsWith(`${k}[`) || k === "") errors.delete(k);
  }
}
