// The OpenAPI operation registry: built from a published specification (release or preview), never from a
// hand-written endpoint list, so new operations become usable by loading a newer specification.

import { parse as parseYaml } from "yaml";
import { CoreError } from "./errors.ts";
import { ENVIRONMENTS, HTTP_METHODS, type Environment, type HttpMethod } from "./types.ts";

type Json = unknown;
type JsonObject = Record<string, Json>;

export type OperationStatus = "available" | "planned" | "unknown";
export type SpecificationType = "release" | "preview";
export type ParameterLocation = "path" | "query" | "header" | "cookie";

export interface ParameterInfo {
  readonly name: string;
  readonly in: ParameterLocation;
  readonly required: boolean;
  readonly description: string | undefined;
  readonly schema: Json | undefined;
  /** JSON Pointer of the schema inside the specification, for validation. */
  readonly schemaPointer: string | undefined;
  readonly style: string;
  readonly explode: boolean;
  /** The parameter is marked `deprecated: true`. */
  readonly deprecated: boolean;
  /** The parameter's `example`, or the value of its first `examples` entry. */
  readonly example: Json | undefined;
}

export interface MediaTypeInfo {
  readonly contentType: string;
  readonly schema: Json | undefined;
  readonly schemaPointer: string | undefined;
}

export interface RequestBodyInfo {
  readonly required: boolean;
  readonly content: readonly MediaTypeInfo[];
}

export interface ResponseInfo {
  /** `200`, `4XX` or `default`. */
  readonly status: string;
  readonly description: string | undefined;
  readonly content: readonly MediaTypeInfo[];
  readonly headers: readonly string[];
}

export interface OperationInfo {
  readonly operationId: string;
  readonly method: HttpMethod;
  readonly pathTemplate: string;
  readonly summary: string | undefined;
  readonly description: string | undefined;
  readonly tags: readonly string[];
  /** `x-status`: implemented (`available`) or `planned` in the loaded contract. Not server availability. */
  readonly status: OperationStatus;
  readonly environments: readonly Environment[];
  readonly scopes: readonly string[];
  /** `x-conditional-scopes`, as published. */
  readonly conditionalScopes: Readonly<Record<string, Json>> | undefined;
  readonly accessModels: readonly string[] | undefined;
  readonly feature: string | undefined;
  /** Operation-specific error codes (`x-errors`). */
  readonly errors: readonly string[];
  readonly parameters: readonly ParameterInfo[];
  readonly requestBody: RequestBodyInfo | undefined;
  readonly responses: readonly ResponseInfo[];
  readonly idempotencyKey: "required" | "optional" | "none";
  readonly deprecated: boolean;
}

export interface ContractInfo {
  readonly title: string | undefined;
  readonly openapi: string;
  /** `info.version`, the contract revision. */
  readonly revision: string | undefined;
  /** From the server URL template (`/api/v1/…` → `v1`). */
  readonly apiVersion: string | undefined;
  readonly specificationType: SpecificationType;
  /** From the manifest, when one was given: `released` or `candidate`. */
  readonly releaseStatus: string | undefined;
}

export interface OperationFilter {
  status?: OperationStatus;
  tag?: string;
  method?: string;
  environment?: Environment;
  /** Case-insensitive text search over id, path, summary, description and tags. */
  text?: string;
}

export interface OperationMatch {
  readonly operation: OperationInfo;
  readonly pathParams: Readonly<Record<string, string>>;
}

function isObject(v: unknown): v is JsonObject {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

function escapeToken(token: string): string {
  return token.replace(/~/g, "~0").replace(/\//g, "~1");
}

function pointer(...tokens: (string | number)[]): string {
  return tokens.map((t) => `/${escapeToken(String(t))}`).join("");
}

function resolvePointer(doc: Json, ptr: string): Json | undefined {
  if (ptr === "") return doc;
  let cur: Json = doc;
  for (const raw of ptr.slice(1).split("/")) {
    const token = raw.replace(/~1/g, "/").replace(/~0/g, "~");
    if (Array.isArray(cur)) cur = cur[Number(token)];
    else if (isObject(cur) && Object.hasOwn(cur, token)) cur = cur[token];
    else return undefined;
  }
  return cur;
}

/** Follows `$ref`s of a component object (parameter, response, request body); returns the value and its pointer. */
function deref(doc: JsonObject, value: Json, at: string): { value: Json; pointer: string } {
  let current = value;
  let where = at;
  for (let depth = 0; depth < 20 && isObject(current) && typeof current.$ref === "string"; depth++) {
    const ref = current.$ref;
    if (!ref.startsWith("#")) throw new CoreError("invalid_specification", `${where}: only local $ref is supported (${ref})`);
    where = decodeURIComponent(ref.slice(1));
    current = resolvePointer(doc, where);
    if (current === undefined) throw new CoreError("invalid_specification", `${at}: $ref ${ref} does not resolve`);
  }
  return { value: current, pointer: where };
}

function strings(v: Json): string[] {
  return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
}

function mediaTypes(doc: JsonObject, content: Json, at: string): MediaTypeInfo[] {
  if (!isObject(content)) return [];
  return Object.entries(content).map(([contentType, media]) => {
    const schema = isObject(media) ? media.schema : undefined;
    return {
      contentType,
      schema,
      schemaPointer: schema === undefined ? undefined : `${at}${pointer(contentType, "schema")}`,
    };
  });
}

function parameterExample(value: JsonObject): Json | undefined {
  if (value.example !== undefined) return value.example;
  if (!isObject(value.examples)) return undefined;
  const first = Object.values(value.examples)[0];
  return isObject(first) ? first.value : undefined;
}

function parameterInfo(doc: JsonObject, raw: Json, at: string): ParameterInfo {
  const { value, pointer: where } = deref(doc, raw, at);
  if (!isObject(value) || typeof value.name !== "string" || typeof value.in !== "string") {
    throw new CoreError("invalid_specification", `${at}: invalid parameter`);
  }
  const location = value.in as ParameterLocation;
  const style = typeof value.style === "string" ? value.style : location === "query" || location === "cookie" ? "form" : "simple";
  return Object.freeze({
    name: value.name,
    in: location,
    required: value.required === true || location === "path",
    description: typeof value.description === "string" ? value.description : undefined,
    schema: value.schema,
    schemaPointer: value.schema === undefined ? undefined : `${where}/schema`,
    style,
    explode: typeof value.explode === "boolean" ? value.explode : style === "form",
    deprecated: value.deprecated === true,
    example: parameterExample(value),
  });
}

function buildOperation(doc: JsonObject, path: string, item: JsonObject, method: string, op: JsonObject): OperationInfo {
  const at = pointer("paths", path, method);
  const byKey = new Map<string, ParameterInfo>();
  const pathLevel = Array.isArray(item.parameters) ? item.parameters : [];
  pathLevel.forEach((p, i) => {
    const info = parameterInfo(doc, p, `${pointer("paths", path, "parameters")}/${i}`);
    byKey.set(`${info.in}:${info.name.toLowerCase()}`, info);
  });
  const opLevel = Array.isArray(op.parameters) ? op.parameters : [];
  opLevel.forEach((p, i) => {
    const info = parameterInfo(doc, p, `${at}/parameters/${i}`);
    byKey.set(`${info.in}:${info.name.toLowerCase()}`, info); // operation level overrides path level
  });
  const parameters = [...byKey.values()];

  let requestBody: RequestBodyInfo | undefined;
  if (op.requestBody !== undefined) {
    const { value, pointer: where } = deref(doc, op.requestBody, `${at}/requestBody`);
    if (isObject(value)) {
      requestBody = Object.freeze({ required: value.required === true, content: mediaTypes(doc, value.content, `${where}/content`) });
    }
  }

  const responses: ResponseInfo[] = [];
  if (isObject(op.responses)) {
    for (const [status, raw] of Object.entries(op.responses)) {
      const { value, pointer: where } = deref(doc, raw, `${at}/responses/${escapeToken(status)}`);
      if (!isObject(value)) continue;
      responses.push(Object.freeze({
        status: status.toUpperCase(),
        description: typeof value.description === "string" ? value.description : undefined,
        content: mediaTypes(doc, value.content, `${where}/content`),
        headers: isObject(value.headers) ? Object.keys(value.headers) : [],
      }));
    }
  }

  const idem = parameters.find((p) => p.in === "header" && p.name.toLowerCase() === "idempotency-key");
  const status = op["x-status"] === "available" || op["x-status"] === "planned" ? (op["x-status"] as OperationStatus) : "unknown";
  const envs = strings(op["x-environments"]).filter((e): e is Environment => (ENVIRONMENTS as readonly string[]).includes(e));
  return Object.freeze({
    operationId: typeof op.operationId === "string" ? op.operationId : `${method.toUpperCase()} ${path}`,
    method: method.toUpperCase() as HttpMethod,
    pathTemplate: path,
    summary: typeof op.summary === "string" ? op.summary : undefined,
    description: typeof op.description === "string" ? op.description : undefined,
    tags: strings(op.tags),
    status,
    environments: envs.length > 0 ? envs : [...ENVIRONMENTS],
    scopes: strings(op["x-scopes"]),
    conditionalScopes: isObject(op["x-conditional-scopes"]) ? op["x-conditional-scopes"] : undefined,
    accessModels: Array.isArray(op["x-access-models"]) ? strings(op["x-access-models"]) : undefined,
    feature: typeof op["x-feature"] === "string" ? op["x-feature"] : undefined,
    errors: strings(op["x-errors"]),
    parameters,
    requestBody,
    responses,
    idempotencyKey: idem ? (idem.required ? "required" : "optional") : "none",
    deprecated: op.deprecated === true,
  });
}

interface CompiledPath {
  readonly operation: OperationInfo;
  readonly regex: RegExp;
  readonly names: readonly string[];
  readonly literalSegments: number;
}

function compilePath(op: OperationInfo): CompiledPath {
  const names: string[] = [];
  const segments = op.pathTemplate.split("/").filter((s) => s !== "");
  const source = segments
    .map((seg) => {
      const m = /^\{([^}]+)\}$/.exec(seg);
      if (m?.[1]) {
        names.push(m[1]);
        return "/([^/]+)";
      }
      return `/${seg.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`;
    })
    .join("");
  return {
    operation: op,
    regex: new RegExp(`^${source || "/"}$`),
    names,
    literalSegments: segments.filter((s) => !s.startsWith("{")).length,
  };
}

export class OperationRegistry {
  readonly document: Readonly<JsonObject>;
  readonly contract: ContractInfo;
  readonly #operations: readonly OperationInfo[];
  readonly #byId: ReadonlyMap<string, OperationInfo>;
  readonly #compiled: readonly CompiledPath[];

  constructor(document: JsonObject, options: { type?: SpecificationType; manifest?: JsonObject } = {}) {
    if (typeof document.openapi !== "string" || !document.openapi.startsWith("3.1.")) {
      throw new CoreError("invalid_specification", "Only OpenAPI 3.1 specifications are supported.");
    }
    if (!isObject(document.paths)) throw new CoreError("invalid_specification", "The specification has no paths.");
    this.document = document;

    const ops: OperationInfo[] = [];
    for (const [path, item] of Object.entries(document.paths)) {
      if (!isObject(item)) continue;
      for (const method of HTTP_METHODS) {
        const op = item[method.toLowerCase()];
        if (isObject(op)) ops.push(buildOperation(document, path, item, method.toLowerCase(), op));
      }
    }
    const byId = new Map<string, OperationInfo>();
    for (const op of ops) {
      if (byId.has(op.operationId)) throw new CoreError("invalid_specification", `Duplicate operationId ${op.operationId}.`);
      byId.set(op.operationId, op);
    }
    this.#operations = Object.freeze(ops);
    this.#byId = byId;
    this.#compiled = ops.map(compilePath).sort((a, b) => b.literalSegments - a.literalSegments);

    const info = isObject(document.info) ? document.info : {};
    const servers = Array.isArray(document.servers) ? document.servers : [];
    const serverUrl = servers.map((s) => (isObject(s) && typeof s.url === "string" ? s.url : "")).find((u) => u !== "") ?? "";
    const manifest = options.manifest;
    const release = manifest && isObject(manifest.release) ? manifest.release : undefined;
    this.contract = Object.freeze({
      title: typeof info.title === "string" ? info.title : undefined,
      openapi: document.openapi,
      revision: typeof info.version === "string" ? info.version : undefined,
      apiVersion: /\/api\/(v\d+)(?:\/|$)/.exec(serverUrl)?.[1],
      specificationType: options.type ?? (ops.some((o) => o.status !== "available") ? "preview" : "release"),
      releaseStatus: release && typeof release.status === "string" ? release.status : undefined,
    });
  }

  /** All operations, in specification order. */
  list(filter: OperationFilter = {}): OperationInfo[] {
    const text = filter.text?.toLowerCase();
    return this.#operations.filter((op) => {
      if (filter.status && op.status !== filter.status) return false;
      if (filter.tag && !op.tags.includes(filter.tag)) return false;
      if (filter.method && op.method !== filter.method.toUpperCase()) return false;
      if (filter.environment && !op.environments.includes(filter.environment)) return false;
      if (text) {
        const hay = [op.operationId, op.pathTemplate, op.summary ?? "", op.description ?? "", ...op.tags].join("\n").toLowerCase();
        if (!hay.includes(text)) return false;
      }
      return true;
    });
  }

  get(operationId: string): OperationInfo | undefined {
    return this.#byId.get(operationId);
  }

  /** The tags in specification order, with their descriptions. */
  tags(): Array<{ name: string; description: string | undefined }> {
    const tags = Array.isArray(this.document.tags) ? this.document.tags : [];
    return tags.filter(isObject).map((t) => ({ name: String(t.name), description: typeof t.description === "string" ? t.description : undefined }));
  }

  /**
   * The operation a concrete request goes to: `path` is below the environment base (`/invoices/1042`). Literal
   * segments win over templated ones (`/invoices/validate` before `/invoices/{id}`).
   */
  match(method: string, path: string): OperationMatch | undefined {
    const upper = method.toUpperCase();
    for (const c of this.#compiled) {
      if (c.operation.method !== upper) continue;
      const m = c.regex.exec(path);
      if (!m) continue;
      const pathParams: Record<string, string> = {};
      c.names.forEach((name, i) => {
        try {
          pathParams[name] = decodeURIComponent(m[i + 1] as string);
        } catch {
          pathParams[name] = m[i + 1] as string;
        }
      });
      return { operation: c.operation, pathParams };
    }
    return undefined;
  }

  /** The value at a JSON Pointer of the loaded specification. */
  resolve(ptr: string): Json | undefined {
    return resolvePointer(this.document, ptr);
  }
}

/** Parses a specification given as YAML or JSON text, or as an already parsed object. The Core reads no files. */
export function loadSpecification(
  source: string | JsonObject,
  options: { type?: SpecificationType; manifest?: string | JsonObject } = {},
): OperationRegistry {
  let doc: Json;
  if (typeof source === "string") {
    try {
      doc = source.trimStart().startsWith("{") ? JSON.parse(source) : parseYaml(source, { uniqueKeys: true });
    } catch (e) {
      throw new CoreError("invalid_specification", `The specification cannot be parsed: ${(e as Error).message}`);
    }
  } else {
    doc = structuredClone(source);
  }
  if (!isObject(doc)) throw new CoreError("invalid_specification", "The specification is not an object.");
  let manifest: JsonObject | undefined;
  if (options.manifest !== undefined) {
    const m = typeof options.manifest === "string" ? (JSON.parse(options.manifest) as Json) : options.manifest;
    if (!isObject(m)) throw new CoreError("invalid_specification", "The manifest is not an object.");
    manifest = m;
  }
  const opts: { type?: SpecificationType; manifest?: JsonObject } = {};
  if (options.type) opts.type = options.type;
  if (manifest) opts.manifest = manifest;
  return new OperationRegistry(deepFreeze(doc), opts);
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
