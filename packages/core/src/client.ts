// The client: prepares a request (an inspectable, redacted description plus a private executable form), applies
// the execution policy to the final method and URL, sends it once with native fetch and classifies the outcome.

import { createHash, randomUUID } from "node:crypto";
import { revealApiKey } from "./credentials.ts";
import { CoreError } from "./errors.ts";
import type { Connection } from "./connection.ts";
import type { OperationInfo, OperationRegistry, ParameterInfo } from "./openapi.ts";
import { evaluatePolicy, type ExecutionContext, type NegativeAuth, type Refusal } from "./policy.ts";
import { redactHeaders, redactText, redactUrl, redactValue } from "./redact.ts";
import { HTTP_METHODS, isWriteMethod, type Environment, type HttpMethod } from "./types.ts";
import { ContractValidator, isJsonContentType, notValidated, type ValidationResult } from "./validation.ts";

export type QueryValue = string | number | boolean | null | undefined | ReadonlyArray<string | number | boolean>;

export type RequestBody =
  | { readonly json: unknown }
  | { readonly raw: string | Uint8Array; readonly contentType: string };

/**
 * What to send. Give either `operationId` (from the loaded specification), or `method` with `path` (below the
 * environment base, `/invoices/1042`), or `method` with a full `url` (an edited URL). All three end as one final
 * method and URL, which the policy checks.
 */
export interface RequestInput {
  readonly operationId?: string;
  readonly method?: string;
  readonly path?: string;
  readonly url?: string;
  readonly pathParams?: Readonly<Record<string, string | number>>;
  readonly query?: Readonly<Record<string, QueryValue>>;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: RequestBody;
  /** A key to send, `"auto"` for a new UUID, or omitted (a new UUID is still made when the operation requires one). */
  readonly idempotencyKey?: string;
  /** Negative authentication (needs a negative execution context). */
  readonly auth?: NegativeAuth;
  /** Overrides the connection's timeout for this request. */
  readonly timeoutMs?: number;
}

export interface PrepareOptions {
  /** Negative testing: invalid parameters and bodies are prepared and reported, not refused. */
  readonly negative?: boolean;
}

/** The inspectable, redacted form of a request. Safe to show, log, store and export. */
export interface PreparedRequest {
  readonly method: string;
  /** The final URL (redacted for display). */
  readonly url: string;
  readonly environment: Environment;
  readonly connection: string;
  readonly operationId: string | undefined;
  readonly operationStatus: string | undefined;
  readonly scopes: readonly string[];
  readonly headers: Readonly<Record<string, string>>;
  readonly body: { readonly kind: "none" } | { readonly kind: "json"; readonly value: unknown } | { readonly kind: "raw"; readonly contentType: string; readonly size: number; readonly text?: string };
  readonly idempotencyKey: string | undefined;
  readonly write: boolean;
  readonly negative: boolean;
  readonly auth: "api-key" | NegativeAuth;
  readonly validation: ValidationResult;
  /**
   * What a person confirms for a manual PROD write: pass it back unchanged as `prodWriteConfirmation`. The
   * fingerprint binds the confirmation to this exact request (method, URL, headers, body, authentication mode): a
   * changed request has another fingerprint and needs a new confirmation.
   */
  readonly confirmationTarget: { readonly method: string; readonly url: string; readonly fingerprint: string };
}

export interface ApiErrorInfo {
  readonly code: string;
  readonly message: string;
  readonly requestId: string | undefined;
  readonly details: readonly unknown[] | undefined;
  readonly requiredScopes: readonly string[] | undefined;
}

export type ResponseBody =
  | { readonly kind: "empty" }
  | { readonly kind: "json"; readonly text: string; readonly json: unknown }
  /** JSON content type with a body that does not parse. */
  | { readonly kind: "invalid-json"; readonly text: string; readonly parseError: string }
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "binary"; readonly bytes: Uint8Array };

export interface ApiResponse {
  readonly status: number;
  readonly statusText: string;
  readonly ok: boolean;
  /** Response headers, lower-case names, secret headers redacted. */
  readonly headers: Readonly<Record<string, string>>;
  readonly contentType: string | undefined;
  readonly durationMs: number;
  readonly size: number;
  /** Text bodies are redacted against credentials (a server never should echo one); binary bodies are as received. */
  readonly body: ResponseBody;
  readonly requestId: string | undefined;
  /** The API error envelope of a 4xx/5xx response, when it has one. */
  readonly error: ApiErrorInfo | undefined;
  /** A 3xx response: reported, never followed. */
  readonly redirect: { readonly location: string | undefined; readonly sameOrigin: boolean | undefined } | undefined;
  readonly validation: ValidationResult;
}

export type TransportErrorCode = "timeout" | "aborted" | "network" | "response_too_large" | "body_read_failed";

/**
 * The outcome of one execution. Exactly one kind:
 * - `refused`: the local policy stopped it; nothing was sent.
 * - `invalid-request`: the request does not match the contract (and negative mode is off); nothing was sent.
 * - `transport-error`: no complete HTTP response. For a write, `writeOutcome: "unknown"`: it may have been applied.
 * - `response`: an HTTP response of any status, 2xx to 5xx, fully inspectable.
 */
export type ExecutionResult =
  | { readonly kind: "refused"; readonly request: PreparedRequest; readonly refusal: Refusal; readonly sent: false }
  | { readonly kind: "invalid-request"; readonly request: PreparedRequest; readonly validation: ValidationResult; readonly sent: false }
  | {
      readonly kind: "transport-error";
      readonly request: PreparedRequest;
      readonly error: { readonly code: TransportErrorCode; readonly message: string };
      readonly durationMs: number;
      readonly sent: true;
      readonly writeOutcome: "unknown" | "not-applicable";
      readonly status?: number;
    }
  | { readonly kind: "response"; readonly request: PreparedRequest; readonly response: ApiResponse; readonly sent: true };

export interface ExecuteOptions {
  readonly signal?: AbortSignal;
}

interface Executable {
  readonly client: ApiClient;
  readonly method: HttpMethod;
  readonly url: URL;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string | Uint8Array | undefined;
  readonly operation: OperationInfo | undefined;
  readonly auth: "api-key" | NegativeAuth;
  readonly negative: boolean;
  readonly timeoutMs: number;
  readonly fingerprint: string;
}

/** The executable form of each prepared request: module-private, never part of an inspectable object. */
const executables = new WeakMap<PreparedRequest, Executable>();

/** Headers the caller cannot set: authentication is the connection's, transport headers are fetch's. */
const RESERVED_HEADERS = new Set([
  "authorization", "proxy-authorization", "cookie", "host", "content-length", "transfer-encoding", "connection",
  "upgrade", "te", "trailer", "keep-alive", "expect",
]);

/** Fixed, obviously synthetic placeholders for negative authentication. They are not credentials. */
function syntheticKey(env: Environment, companyId: string | undefined): string {
  return `inv_${env}_${companyId ?? "example0000"}.negative-test-placeholder-not-a-key`;
}

const KEY_LIKE = /\binv_(demo|prod)_[a-z0-9]{1,64}\.[A-Za-z0-9_-]{4,}/;

function serializeParam(p: ParameterInfo | undefined, value: QueryValue): string[] {
  if (value === undefined || value === null) return [];
  if (Array.isArray(value)) {
    const items = value.map(String);
    // form + explode (the OpenAPI default for query): repeated name; otherwise comma separated.
    return !p || p.explode ? items : [items.join(",")];
  }
  return [String(value)];
}

export interface ApiClientOptions {
  /** The loaded specification: enables operationId requests, request/response validation and operation matching. */
  readonly registry?: OperationRegistry;
}

export class ApiClient {
  readonly connection: Connection;
  readonly registry: OperationRegistry | undefined;
  readonly #validator: ContractValidator | undefined;

  constructor(connection: Connection, options: ApiClientOptions = {}) {
    this.connection = connection;
    this.registry = options.registry;
    this.#validator = options.registry ? new ContractValidator(options.registry) : undefined;
  }

  #secrets(): string[] {
    return this.connection.apiKey ? [revealApiKey(this.connection.apiKey)] : [];
  }

  /** Builds a request without sending it. Throws `CoreError` for input that cannot form a request at all. */
  prepare(input: RequestInput, options: PrepareOptions = {}): PreparedRequest {
    const profile = this.connection.profile;
    const negative = options.negative === true;
    const secrets = this.#secrets();

    let operation: OperationInfo | undefined;
    let method: string;
    let url: URL;
    const pathParams: Record<string, string> = {};

    if (input.operationId !== undefined) {
      if (!this.registry) throw new CoreError("unknown_operation", "No specification is loaded; operationId requests need one.");
      operation = this.registry.get(input.operationId);
      if (!operation) throw new CoreError("unknown_operation", `Unknown operationId ${input.operationId}.`);
      if (input.path !== undefined || input.url !== undefined) {
        throw new CoreError("invalid_request_input", "Give operationId, path or url, not several.");
      }
      method = operation.method;
      const missing: string[] = [];
      const path = operation.pathTemplate.replace(/\{([^}]+)\}/g, (_m, name: string) => {
        const v = input.pathParams?.[name];
        if (v === undefined || v === "") {
          missing.push(name);
          return `{${name}}`;
        }
        pathParams[name] = String(v);
        return encodeURIComponent(String(v));
      });
      if (missing.length > 0 && !negative) {
        throw new CoreError("invalid_request_input", `Missing path parameter(s): ${missing.join(", ")}.`);
      }
      url = new URL(`${profile.origin}${profile.apiBasePath}${path}`);
    } else {
      method = (input.method ?? "").toUpperCase();
      if (input.path !== undefined && input.url !== undefined) {
        throw new CoreError("invalid_request_input", "Give path or url, not both.");
      }
      if (input.path !== undefined) {
        if (!input.path.startsWith("/")) throw new CoreError("invalid_request_input", "A path starts with /.");
        url = new URL(`${profile.origin}${profile.apiBasePath}${input.path}`);
      } else if (input.url !== undefined) {
        try {
          url = new URL(input.url);
        } catch {
          throw new CoreError("invalid_request_input", "The URL is not a valid absolute URL.");
        }
      } else {
        throw new CoreError("invalid_request_input", "Give operationId, path or url.");
      }
    }
    if (!(HTTP_METHODS as readonly string[]).includes(method)) {
      throw new CoreError("invalid_request_input", `Unsupported method ${method || "(none)"}.`);
    }
    if (url.username !== "" || url.password !== "") throw new CoreError("invalid_request_input", "The URL must not contain user information.");
    url.hash = "";

    // Query parameters, in the given order, after any already in the URL.
    const queryForValidation: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(input.query ?? {})) {
      const p = operation?.parameters.find((x) => x.in === "query" && x.name === name);
      for (const v of serializeParam(p, value)) url.searchParams.append(name, v);
      if (value !== undefined && value !== null) queryForValidation[name] = Array.isArray(value) ? [...value] : value;
    }
    if (KEY_LIKE.test(decodeURIComponentSafe(url.toString())) || secrets.some((s) => url.toString().includes(s))) {
      throw new CoreError("invalid_request_input", "An API key must never be placed in a URL.");
    }

    // A raw request still gets its operation, for validation, scopes and the policy.
    if (!operation && this.registry) {
      const below = url.pathname.startsWith(`${profile.apiBasePath}/`) ? url.pathname.slice(profile.apiBasePath.length) : undefined;
      const match = below !== undefined && url.origin === profile.origin ? this.registry.match(method, below) : undefined;
      if (match) {
        operation = match.operation;
        Object.assign(pathParams, match.pathParams);
      }
    }

    // Headers.
    const headers: Record<string, string> = { Accept: "application/json" };
    for (const [name, value] of Object.entries(input.headers ?? {})) {
      if (RESERVED_HEADERS.has(name.toLowerCase())) {
        throw new CoreError("invalid_request_input", `The header ${name} is set by the Core and cannot be supplied.`);
      }
      if (/[\r\n]/.test(value) || /[\r\n:]/.test(name)) throw new CoreError("invalid_request_input", `Invalid header ${name}.`);
      if (KEY_LIKE.test(value) || secrets.some((s) => value.includes(s))) {
        throw new CoreError("invalid_request_input", "An API key may only be sent by the connection, in the Authorization header.");
      }
      for (const existing of Object.keys(headers)) {
        if (existing.toLowerCase() === name.toLowerCase()) delete headers[existing];
      }
      headers[name] = value;
    }

    // Body.
    let body: string | Uint8Array | undefined;
    let bodyView: PreparedRequest["body"] = { kind: "none" };
    let bodyForValidation: Parameters<ContractValidator["validateRequest"]>[1]["body"] = { kind: "none" };
    if (input.body !== undefined) {
      if (method === "GET" || method === "HEAD") throw new CoreError("invalid_request_input", `${method} requests have no body.`);
      if ("json" in input.body) {
        body = JSON.stringify(input.body.json);
        if (body === undefined) throw new CoreError("invalid_request_input", "The JSON body cannot be serialized.");
        headers["Content-Type"] = "application/json";
        bodyView = { kind: "json", value: redactValue(JSON.parse(body), secrets) };
        bodyForValidation = { kind: "json", value: JSON.parse(body) };
      } else {
        body = input.body.raw;
        if (/[\r\n]/.test(input.body.contentType)) throw new CoreError("invalid_request_input", "Invalid content type.");
        headers["Content-Type"] = input.body.contentType;
        const size = typeof body === "string" ? Buffer.byteLength(body) : body.byteLength;
        bodyView = typeof body === "string"
          ? { kind: "raw", contentType: input.body.contentType, size, text: redactText(body, secrets) }
          : { kind: "raw", contentType: input.body.contentType, size };
        bodyForValidation = { kind: "raw", contentType: input.body.contentType };
        if (isJsonContentType(input.body.contentType) && typeof body === "string") {
          try {
            bodyForValidation = { kind: "json", value: JSON.parse(body) };
          } catch {
            // left as raw: reported by validation as not JSON when it matters
          }
        }
      }
    }

    // Idempotency key.
    let idempotencyKey = input.idempotencyKey;
    if (idempotencyKey === "auto" || (idempotencyKey === undefined && operation?.idempotencyKey === "required" && !negative)) {
      idempotencyKey = randomUUID();
    }
    if (idempotencyKey !== undefined) {
      if (/[\r\n]/.test(idempotencyKey)) throw new CoreError("invalid_request_input", "Invalid idempotency key.");
      if (KEY_LIKE.test(idempotencyKey) || secrets.some((s) => idempotencyKey?.includes(s))) {
        throw new CoreError("invalid_request_input", "An API key may only be sent by the connection, in the Authorization header.");
      }
      headers["Idempotency-Key"] = idempotencyKey;
    }

    // Validation.
    let validation: ValidationResult;
    if (!operation) validation = notValidated(this.registry ? "no operation of the loaded specification matches this method and path" : "no specification is loaded");
    else if (!this.#validator) validation = notValidated("no specification is loaded");
    else {
      const queryOnly: Record<string, unknown> = {};
      for (const [k, v] of url.searchParams) {
        if (!(k in queryForValidation)) queryOnly[k] = v;
      }
      validation = this.#validator.validateRequest(operation, {
        pathParams,
        query: { ...queryOnly, ...queryForValidation },
        headers,
        body: bodyForValidation,
      });
    }

    const auth = input.auth ?? "api-key";
    const displayHeaders: Record<string, string> = {};
    if (auth === "api-key" && this.connection.apiKey) displayHeaders.Authorization = `Bearer ${this.connection.apiKey.hint}`;
    if (auth === "invalid" || auth === "environment-mismatch") displayHeaders.Authorization = "Bearer [SYNTHETIC NEGATIVE-TEST KEY]";
    Object.assign(displayHeaders, redactHeaders(headers, secrets));

    const fingerprint = requestFingerprint(method, url, headers, body, auth);
    const prepared: PreparedRequest = deepFreeze({
      method,
      url: redactUrl(url.toString(), secrets),
      environment: profile.environment,
      connection: profile.name,
      operationId: operation?.operationId,
      operationStatus: operation?.status,
      scopes: operation ? [...operation.scopes] : [],
      headers: displayHeaders,
      body: bodyView,
      idempotencyKey,
      write: isWriteMethod(method),
      negative,
      auth,
      validation,
      confirmationTarget: { method, url: url.toString(), fingerprint },
    });
    executables.set(prepared, Object.freeze({
      client: this,
      method: method as HttpMethod,
      url,
      headers: Object.freeze({ ...headers }),
      body,
      operation,
      auth,
      negative,
      timeoutMs: input.timeoutMs ?? profile.timeoutMs,
      fingerprint,
    }));
    return prepared;
  }

  /**
   * Sends a prepared request once. Never retries, never follows a redirect. The policy is evaluated here, on the
   * final method and URL, immediately before sending.
   */
  async execute(prepared: PreparedRequest, context: ExecutionContext, options: ExecuteOptions = {}): Promise<ExecutionResult> {
    const exe = executables.get(prepared);
    if (!exe) throw new CoreError("invalid_request_input", "Only a request prepared by ApiClient.prepare can be executed.");
    if (exe.client !== this) {
      return { kind: "refused", request: prepared, sent: false, refusal: { code: "foreign_connection", message: "The request was prepared for another connection." } };
    }
    const profile = this.connection.profile;
    const decision = evaluatePolicy(
      profile,
      { method: exe.method, url: exe.url, operation: exe.operation, negativeAuth: exe.auth === "api-key" ? undefined : exe.auth, hasApiKey: this.connection.apiKey !== undefined, fingerprint: exe.fingerprint },
      context,
    );
    if (!decision.allowed && decision.refusal) return { kind: "refused", request: prepared, refusal: decision.refusal, sent: false };
    if (exe.negative !== (context.negative === true)) {
      return {
        kind: "refused", request: prepared, sent: false,
        refusal: { code: "negative_mode_required", message: "A request prepared for negative testing runs only in a negative execution context, and the other way round." },
      };
    }
    if (prepared.validation.status === "invalid" && context.negative !== true) {
      return { kind: "invalid-request", request: prepared, validation: prepared.validation, sent: false };
    }
    if (!Number.isInteger(exe.timeoutMs) || exe.timeoutMs < 1) throw new CoreError("invalid_request_input", "timeoutMs must be a positive integer.");

    const headers = new Headers(exe.headers);
    if (exe.auth === "api-key") {
      // The only place the key leaves memory: straight into the outgoing header.
      if (this.connection.apiKey) headers.set("Authorization", `Bearer ${revealApiKey(this.connection.apiKey)}`);
    } else if (exe.auth === "invalid") {
      headers.set("Authorization", `Bearer ${syntheticKey(profile.environment, this.connection.apiKey?.companyId)}`);
    } else if (exe.auth === "environment-mismatch") {
      headers.set("Authorization", `Bearer ${syntheticKey(profile.environment === "demo" ? "prod" : "demo", this.connection.apiKey?.companyId)}`);
    }

    const timeout = AbortSignal.timeout(exe.timeoutMs);
    const signal = options.signal ? AbortSignal.any([timeout, options.signal]) : timeout;
    const secrets = this.#secrets();
    const started = performance.now();
    const writeOutcome = isWriteMethod(exe.method) ? "unknown" : "not-applicable";
    const failure = (code: TransportErrorCode, message: string, status?: number): ExecutionResult => ({
      kind: "transport-error",
      request: prepared,
      error: { code, message: redactText(message, secrets) },
      durationMs: Math.round(performance.now() - started),
      sent: true,
      writeOutcome,
      ...(status === undefined ? {} : { status }),
    });
    const abortCode = (): TransportErrorCode => (timeout.aborted ? "timeout" : "aborted");

    let res: Response;
    try {
      const init: RequestInit = { method: exe.method, headers, redirect: "manual", signal };
      if (exe.body !== undefined) init.body = exe.body as NonNullable<RequestInit["body"]>;
      res = await fetch(exe.url, init);
    } catch (e) {
      if (signal.aborted) return failure(abortCode(), timeout.aborted ? `No response within ${exe.timeoutMs} ms.` : "The request was cancelled.");
      return failure("network", describeNetworkError(e));
    }

    // Body, with the size limit enforced while reading.
    const limit = profile.maxResponseBytes;
    const declared = Number(res.headers.get("content-length") ?? "NaN");
    if (Number.isFinite(declared) && declared > limit) {
      await res.body?.cancel().catch(() => {});
      return failure("response_too_large", `The response declares ${declared} bytes; the limit is ${limit}.`, res.status);
    }
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      if (res.body) {
        const reader = res.body.getReader();
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > limit) {
            await reader.cancel().catch(() => {});
            return failure("response_too_large", `The response exceeds the limit of ${limit} bytes.`, res.status);
          }
          chunks.push(value);
        }
      }
    } catch (e) {
      if (signal.aborted) return failure(abortCode(), timeout.aborted ? `The response did not complete within ${exe.timeoutMs} ms.` : "The request was cancelled.", res.status);
      return failure("body_read_failed", describeNetworkError(e), res.status);
    }
    const durationMs = Math.round(performance.now() - started);
    const bytes = concat(chunks, size);
    return { kind: "response", request: prepared, sent: true, response: this.#buildResponse(res, bytes, durationMs, exe, secrets) };
  }

  /** Prepares and executes in one call. */
  async send(input: RequestInput, context: ExecutionContext, options: ExecuteOptions = {}): Promise<ExecutionResult> {
    return this.execute(this.prepare(input, { negative: context?.negative === true }), context, options);
  }

  #buildResponse(res: Response, bytes: Uint8Array, durationMs: number, exe: Executable, secrets: string[]): ApiResponse {
    const headers: Record<string, string> = {};
    res.headers.forEach((value, name) => {
      headers[name] = value;
    });
    const contentType = res.headers.get("content-type") ?? undefined;
    let body: ResponseBody;
    let originalJson: unknown;
    if (bytes.byteLength === 0) body = { kind: "empty" };
    else if (isJsonContentType(contentType)) {
      // The original content is parsed and validated; only the copy kept for display is redacted.
      const original = new TextDecoder().decode(bytes);
      const text = redactText(original, secrets);
      try {
        originalJson = JSON.parse(original);
        body = { kind: "json", text, json: redactValue(originalJson, secrets) };
      } catch (e) {
        body = { kind: "invalid-json", text, parseError: (e as Error).message };
      }
    } else if (contentType === undefined || /^text\/|\/(xml|csv|x-www-form-urlencoded)|\+xml/i.test(contentType)) {
      const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
      body = contentType === undefined && /[\u0000-\u0008\u000e-\u001f]/.test(text) ? { kind: "binary", bytes } : { kind: "text", text: redactText(text, secrets) };
    } else {
      body = { kind: "binary", bytes };
    }

    const json = body.kind === "json" ? body.json : undefined;
    const error = res.status >= 400 ? parseErrorEnvelope(json) : undefined;
    const requestId = res.headers.get("x-request-id") ?? error?.requestId ?? undefined;
    let redirect: ApiResponse["redirect"];
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get("location") ?? undefined;
      let resolved: URL | undefined;
      try {
        resolved = location === undefined ? undefined : new URL(location, exe.url);
      } catch {
        resolved = undefined;
      }
      redirect = {
        location: resolved ? redactUrl(resolved.toString(), secrets) : location === undefined ? undefined : redactText(location, secrets),
        sameOrigin: resolved ? resolved.origin === exe.url.origin : undefined,
      };
    }
    let validation: ValidationResult;
    if (!exe.operation || !this.#validator) validation = notValidated(this.registry ? "no operation of the loaded specification matches this request" : "no specification is loaded");
    else if (body.kind === "binary" || body.kind === "text") {
      validation = this.#validator.validateResponse(exe.operation, res.status, contentType, { empty: false });
    } else {
      validation = this.#validator.validateResponse(exe.operation, res.status, contentType, { json: originalJson, empty: body.kind === "empty" });
    }
    return deepFreeze({
      status: res.status,
      statusText: res.statusText,
      ok: res.status >= 200 && res.status < 300,
      headers: redactHeaders(headers, secrets),
      contentType,
      durationMs,
      size: bytes.byteLength,
      body,
      requestId,
      error,
      redirect,
      validation,
    });
  }
}

/**
 * A digest of everything that is sent: method, final URL, headers (names lower-cased, sorted), body bytes and the
 * authentication mode. The key itself is not part of it (it is added only while sending).
 */
function requestFingerprint(method: string, url: URL, headers: Readonly<Record<string, string>>, body: string | Uint8Array | undefined, auth: string): string {
  const h = createHash("sha256");
  const sortedHeaders = Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]).sort((a, b) => (a[0]! < b[0]! ? -1 : a[0]! > b[0]! ? 1 : 0));
  h.update(JSON.stringify([method, url.toString(), sortedHeaders, auth, body === undefined ? null : typeof body === "string" ? Buffer.byteLength(body) : body.byteLength]));
  h.update("\n");
  if (body !== undefined) h.update(body);
  return h.digest("hex");
}

/** The API error envelope `{ "error": { code, message, request_id, … } }`, if the value is one. */
export function parseErrorEnvelope(value: unknown): ApiErrorInfo | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  const e = (value as { error?: unknown }).error;
  if (typeof e !== "object" || e === null) return undefined;
  const o = e as Record<string, unknown>;
  if (typeof o.code !== "string" || typeof o.message !== "string") return undefined;
  return {
    code: o.code,
    message: o.message,
    requestId: typeof o.request_id === "string" ? o.request_id : undefined,
    details: Array.isArray(o.details) ? o.details : undefined,
    requiredScopes: Array.isArray(o.required_scopes) ? o.required_scopes.filter((s): s is string => typeof s === "string") : undefined,
  };
}

function describeNetworkError(e: unknown): string {
  const err = e as { message?: string; cause?: { code?: string; message?: string } };
  const cause = err.cause?.code ?? err.cause?.message;
  return cause ? `Network error: ${cause}` : `Network error: ${err.message ?? "unknown"}`;
}

function decodeURIComponentSafe(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

function concat(chunks: Uint8Array[], size: number): Uint8Array {
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.byteLength;
  }
  return out;
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value) && !ArrayBuffer.isView(value)) {
    Object.freeze(value);
    for (const v of Object.values(value)) deepFreeze(v);
  }
  return value;
}
