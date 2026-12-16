// Request and response validation against the loaded specification, with Ajv in JSON Schema 2020-12 mode (the
// schema dialect of OpenAPI 3.1). Local `$ref`s resolve inside the specification, which is registered with Ajv
// as one document.

import { Ajv2020, type ErrorObject, type ValidateFunction } from "ajv/dist/2020.js";
import addFormatsModule from "ajv-formats";
import type { OperationInfo, OperationRegistry, ParameterInfo, ResponseInfo } from "./openapi.ts";

// ajv-formats is CommonJS; its default export arrives wrapped under ESM.
const addFormats = ((addFormatsModule as unknown as { default?: unknown }).default ?? addFormatsModule) as (ajv: Ajv2020) => Ajv2020;

export interface ValidationIssue {
  /** Where: `body.lines[0].quantity`, `query.limit`, `path.id`, `header.Idempotency-Key`, `status`. */
  readonly path: string;
  readonly message: string;
  readonly keyword: string;
}

export type ValidationResult =
  | { readonly status: "valid"; readonly issues: readonly [] ; readonly schema?: string }
  | { readonly status: "invalid"; readonly issues: readonly ValidationIssue[]; readonly schema?: string }
  /** Validation was not possible; `reason` says why (unknown operation, no schema, non-JSON content, …). */
  | { readonly status: "not-validated"; readonly issues: readonly []; readonly reason: string };

export function notValidated(reason: string): ValidationResult {
  return { status: "not-validated", issues: [], reason };
}

const SPEC_ID = "https://specification.invalid/openapi.json";

function toPath(prefix: string, instancePath: string, error: ErrorObject): string {
  const tokens = instancePath === "" ? [] : instancePath.slice(1).split("/").map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (error.keyword === "required" && typeof error.params.missingProperty === "string") tokens.push(error.params.missingProperty);
  if (error.keyword === "additionalProperties" && typeof error.params.additionalProperty === "string") tokens.push(error.params.additionalProperty);
  let out = prefix;
  for (const t of tokens) out += /^\d+$/.test(t) ? `[${t}]` : `.${t}`;
  return out;
}

function issues(prefix: string, errors: readonly ErrorObject[] | null | undefined): ValidationIssue[] {
  return (errors ?? []).map((e) => ({
    path: toPath(prefix, e.instancePath, e),
    message: e.keyword === "required" ? "is required" : e.keyword === "additionalProperties" ? "is not allowed" : (e.message ?? "is invalid"),
    keyword: e.keyword,
  }));
}

export function isJsonContentType(contentType: string | undefined): boolean {
  if (!contentType) return false;
  const base = contentType.split(";")[0]?.trim().toLowerCase() ?? "";
  return base === "application/json" || base.endsWith("+json");
}

/** Validators for one loaded specification. Compiled schemas are cached. */
export class ContractValidator {
  readonly #ajv: Ajv2020;
  readonly #coercing: Ajv2020;
  readonly #cache = new Map<string, ValidateFunction>();
  readonly #coercingCache = new Map<string, ValidateFunction>();

  constructor(registry: OperationRegistry) {
    const make = (coerce: boolean): Ajv2020 => {
      const ajv = new Ajv2020({ strict: false, allErrors: true, coerceTypes: coerce, logger: false, validateSchema: false });
      addFormats(ajv);
      // OpenAPI 3.1 dialect keywords and vendor extensions: annotations, not assertions.
      for (const keyword of ["discriminator", "xml", "externalDocs", "example"]) ajv.addKeyword(keyword);
      ajv.addSchema(structuredClone(registry.document) as object, SPEC_ID);
      return ajv;
    };
    this.#ajv = make(false);
    this.#coercing = make(true);
  }

  #compile(schemaPointer: string, coerce: boolean): ValidateFunction {
    const cache = coerce ? this.#coercingCache : this.#cache;
    let fn = cache.get(schemaPointer);
    if (!fn) {
      const fragment = schemaPointer.split("/").map((t) => encodeURIComponent(t)).join("/");
      fn = (coerce ? this.#coercing : this.#ajv).compile({ $ref: `${SPEC_ID}#${fragment}` });
      cache.set(schemaPointer, fn);
    }
    return fn;
  }

  /** Validates a value against the schema at a pointer of the specification. */
  validateAt(schemaPointer: string, value: unknown, prefix: string): ValidationIssue[] {
    const fn = this.#compile(schemaPointer, false);
    return fn(value) ? [] : issues(prefix, fn.errors);
  }

  #validateParameter(p: ParameterInfo, value: unknown): ValidationIssue[] {
    if (!p.schemaPointer) return [];
    const fn = this.#compile(p.schemaPointer, true);
    // Coercion may change the value: validate a copy. Parameters arrive as text on the wire.
    const copy = structuredClone(value);
    return fn(copy) ? [] : issues(`${p.in}.${p.name}`, fn.errors);
  }

  /** Validates the request parts the caller supplied (before serialization). */
  validateRequest(
    op: OperationInfo,
    input: {
      pathParams: Readonly<Record<string, unknown>>;
      query: Readonly<Record<string, unknown>>;
      headers: Readonly<Record<string, string>>;
      body: { kind: "none" } | { kind: "json"; value: unknown } | { kind: "raw"; contentType: string };
    },
  ): ValidationResult {
    const found: ValidationIssue[] = [];
    const headerValue = (name: string): string | undefined =>
      Object.entries(input.headers).find(([k]) => k.toLowerCase() === name.toLowerCase())?.[1];

    for (const p of op.parameters) {
      const value = p.in === "path" ? input.pathParams[p.name] : p.in === "query" ? input.query[p.name] : p.in === "header" ? headerValue(p.name) : undefined;
      if (value === undefined || value === null || value === "") {
        if (p.required) found.push({ path: `${p.in}.${p.name}`, message: "is required", keyword: "required" });
        continue;
      }
      found.push(...this.#validateParameter(p, value));
    }
    const known = new Set(op.parameters.filter((p) => p.in === "path" || p.in === "query").map((p) => `${p.in}.${p.name}`));
    for (const name of Object.keys(input.query)) {
      if (!known.has(`query.${name}`)) found.push({ path: `query.${name}`, message: "is not a parameter of this operation", keyword: "unknownParameter" });
    }

    const rb = op.requestBody;
    if (input.body.kind === "none") {
      if (rb?.required) found.push({ path: "body", message: "is required", keyword: "required" });
    } else if (!rb) {
      found.push({ path: "body", message: "this operation takes no request body", keyword: "unexpectedBody" });
    } else if (input.body.kind === "json") {
      const media = rb.content.find((m) => isJsonContentType(m.contentType));
      if (!media) found.push({ path: "body", message: "this operation takes no JSON body", keyword: "contentType" });
      else if (media.schemaPointer) found.push(...this.validateAt(media.schemaPointer, input.body.value, "body"));
    } else {
      const ct = input.body.contentType.split(";")[0]?.trim().toLowerCase();
      if (!rb.content.some((m) => m.contentType.toLowerCase() === ct)) {
        found.push({ path: "body", message: `content type ${ct} is not accepted by this operation`, keyword: "contentType" });
      }
    }
    return found.length === 0 ? { status: "valid", issues: [] } : { status: "invalid", issues: found };
  }

  /** The documented response for a status: exact code, then the `4XX` range, then `default`. */
  static selectResponse(op: OperationInfo, status: number): ResponseInfo | undefined {
    const exact = op.responses.find((r) => r.status === String(status));
    return exact ?? op.responses.find((r) => r.status === `${String(status)[0]}XX`) ?? op.responses.find((r) => r.status === "DEFAULT");
  }

  validateResponse(op: OperationInfo, status: number, contentType: string | undefined, body: { json?: unknown; empty: boolean }): ValidationResult {
    if (status >= 300 && status < 400) return notValidated("redirects are not part of the contract");
    const response = ContractValidator.selectResponse(op, status);
    if (!response) {
      return { status: "invalid", issues: [{ path: "status", message: `status ${status} is not documented for ${op.operationId}`, keyword: "status" }] };
    }
    const schemaRef = `${op.operationId} ${response.status.toLowerCase()}`;
    if (response.content.length === 0) {
      return body.empty
        ? { status: "valid", issues: [], schema: schemaRef }
        : { status: "invalid", issues: [{ path: "body", message: "a body was returned where none is documented", keyword: "unexpectedBody" }], schema: schemaRef };
    }
    const base = contentType?.split(";")[0]?.trim().toLowerCase();
    const media = response.content.find((m) => m.contentType.toLowerCase() === base) ?? (isJsonContentType(base) ? response.content.find((m) => isJsonContentType(m.contentType)) : undefined);
    if (!media) {
      return { status: "invalid", issues: [{ path: "header.Content-Type", message: `content type ${base ?? "(none)"} is not documented for status ${response.status.toLowerCase()}`, keyword: "contentType" }], schema: schemaRef };
    }
    if (!isJsonContentType(media.contentType)) return notValidated(`${media.contentType} bodies are not schema-validated`);
    if (!media.schemaPointer) return notValidated("no schema is documented for this response");
    if (body.json === undefined) {
      return { status: "invalid", issues: [{ path: "body", message: "the body is not valid JSON", keyword: "json" }], schema: schemaRef };
    }
    const found = this.validateAt(media.schemaPointer, body.json, "body");
    return found.length === 0 ? { status: "valid", issues: [], schema: schemaRef } : { status: "invalid", issues: found, schema: schemaRef };
  }
}
