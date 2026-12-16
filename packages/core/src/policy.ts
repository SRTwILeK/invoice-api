// The execution policy: decides, before a single byte is sent, whether a request may go out. It looks at the
// final method and URL of the prepared request, never at what the caller said it wanted, so a raw request, an
// edited URL or negative testing cannot route around it.

import type { ResolvedProfile } from "./connection.ts";
import type { OperationInfo } from "./openapi.ts";
import { HTTP_METHODS, isWriteMethod, type Environment } from "./types.ts";

export type ExecutionMode = "manual" | "automated";

/**
 * How a request is being executed. `mode` is mandatory: there is no default, so an unknown caller cannot end up
 * with the more permissive one.
 */
export interface ExecutionContext {
  /** `manual`: a person sends this one request. `automated`: a test run or any other program. */
  readonly mode: ExecutionMode;
  /**
   * Manual PROD writes only: the request the person confirmed, copied from `PreparedRequest.confirmationTarget`
   * after showing it to them. It must name exactly the request that is sent: method, URL and fingerprint (headers,
   * body and authentication mode). Any change to the request needs a new confirmation.
   */
  readonly prodWriteConfirmation?: { readonly method: string; readonly url: string; readonly fingerprint: string };
  /** Automated PROD reads: explicit opt-in for this run. Automated PROD writes are refused regardless. */
  readonly allowProdReads?: boolean;
  /** Negative testing: send requests that do not match the contract, and use negative authentication modes. */
  readonly negative?: boolean;
  /** Negative testing against PROD is refused unless this is set; every other PROD rule still applies. */
  readonly allowNegativeOnProd?: boolean;
  /** Operations marked `planned` are not implemented; sending them needs this opt-in. */
  readonly allowPlanned?: boolean;
}

export type RefusalCode =
  | "execution_mode_required"
  | "unsupported_method"
  | "foreign_origin"
  | "ambiguous_url"
  | "environment_mismatch"
  | "missing_api_key"
  | "negative_mode_required"
  | "negative_testing_on_prod"
  | "operation_planned"
  | "prod_write_confirmation_required"
  | "prod_automated_write"
  | "prod_automated_read_not_allowed"
  | "prod_automated_unknown_operation"
  | "tls_verification_disabled"
  | "foreign_connection";

export interface Refusal {
  readonly code: RefusalCode;
  readonly message: string;
}

/**
 * Negative authentication, always sent to the connection's own environment: `missing` sends no Authorization
 * header; `invalid` a well-formed key of the right environment that cannot exist; `environment-mismatch` a
 * well-formed key of the other environment. The synthetic keys are fixed placeholders, never real credentials.
 */
export type NegativeAuth = "missing" | "invalid" | "environment-mismatch";

/** What the policy needs to know about the request that would actually be sent. */
export interface RequestFacts {
  readonly method: string;
  readonly url: URL;
  readonly operation: OperationInfo | undefined;
  readonly negativeAuth: NegativeAuth | undefined;
  readonly hasApiKey: boolean;
  /** The fingerprint of the exact request (see `PreparedRequest.confirmationTarget`). */
  readonly fingerprint?: string;
}

export interface PolicyDecision {
  readonly allowed: boolean;
  readonly refusal: Refusal | undefined;
  /** The environment the final URL addresses, when it addresses one. */
  readonly targetEnvironment: Environment | undefined;
  /** PROD rules apply: the connection or the URL is PROD, or the URL is ambiguous. */
  readonly prodRules: boolean;
  readonly write: boolean;
}

export type PathClass =
  | { readonly kind: "environment"; readonly environment: Environment }
  /** The path cannot be read unambiguously, or names no known environment: refused (deny by default). */
  | { readonly kind: "ambiguous"; readonly reason: string };

/**
 * Classifies the path of a final URL the way the most lenient server might read it. The URL parser has already
 * resolved literal and `%2e` dot segments. Percent-encoded separators, backslashes, remaining dot segments, control
 * characters or anything outside `<prefix>/api/v1/{demo|prod}/…` make the path ambiguous.
 */
export function classifyPath(profile: ResolvedProfile, url: URL): PathClass {
  const raw = url.pathname;
  if (/%(2f|5c|00)/i.test(raw) || raw.includes("\\")) return { kind: "ambiguous", reason: "encoded path separator or backslash" };
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return { kind: "ambiguous", reason: "invalid percent encoding" };
  }
  // deliberately broad: every C0 control character and DEL
  if (/[\u0000-\u001f\u007f]/.test(decoded)) return { kind: "ambiguous", reason: "control character in the path" };
  const segments = decoded.split("/");
  if (segments.some((s) => s === "." || s === "..")) return { kind: "ambiguous", reason: "dot segment in the path" };
  if (/\/\//.test(decoded)) return { kind: "ambiguous", reason: "empty path segment" };
  const prefix = profile.apiBasePath.slice(0, profile.apiBasePath.length - `/api/v1/${profile.environment}`.length);
  if (!decoded.startsWith(`${prefix}/`)) return { kind: "ambiguous", reason: "the path is outside the connection's base path" };
  const m = /^\/api\/v1\/([^/]*)(?:\/|$)/.exec(decoded.slice(prefix.length).toLowerCase());
  if (!m) return { kind: "ambiguous", reason: "the path is not below /api/v1/{environment}/" };
  const env = m[1];
  if (env !== "demo" && env !== "prod") return { kind: "ambiguous", reason: "the path names no known environment" };
  // Exact lower case is what the Core builds; another spelling may be read differently by a server.
  if (!decoded.slice(prefix.length).startsWith(`/api/v1/${env}`)) return { kind: "ambiguous", reason: "environment segment not in canonical form" };
  return { kind: "environment", environment: env };
}

function refuse(code: RefusalCode, message: string, base: Omit<PolicyDecision, "allowed" | "refusal">): PolicyDecision {
  return { allowed: false, refusal: { code, message }, ...base };
}

export function evaluatePolicy(profile: ResolvedProfile, facts: RequestFacts, context: ExecutionContext | undefined): PolicyDecision {
  const method = facts.method.toUpperCase();
  const write = isWriteMethod(method);
  const pathClass = classifyPath(profile, facts.url);
  const targetEnvironment = pathClass.kind === "environment" ? pathClass.environment : undefined;
  // PROD rules when the connection or the URL is PROD; a lenient server could read an ambiguous path either way.
  const prodRules = profile.environment === "prod" || targetEnvironment === "prod" || pathClass.kind === "ambiguous";
  const base = { targetEnvironment, prodRules, write };

  if (!context || (context.mode !== "manual" && context.mode !== "automated")) {
    return refuse("execution_mode_required", "Every execution must state its mode: manual or automated.", base);
  }
  if (!(HTTP_METHODS as readonly string[]).includes(method)) {
    return refuse("unsupported_method", `The method ${method} is not supported.`, base);
  }
  if (facts.url.origin !== profile.origin) {
    return refuse("foreign_origin", "The request URL is not on the connection's server; the key is never sent to another host.", base);
  }
  if (!profile.insecureLoopback && process.env.NODE_TLS_REJECT_UNAUTHORIZED === "0") {
    return refuse("tls_verification_disabled", "TLS certificate verification is disabled in this process (NODE_TLS_REJECT_UNAUTHORIZED=0); requests to remote servers are refused.", base);
  }

  if (pathClass.kind === "ambiguous") {
    return refuse("ambiguous_url", `The request URL is refused: ${pathClass.reason}.`, base);
  }
  if (facts.negativeAuth !== undefined && context.negative !== true) {
    return refuse("negative_mode_required", "Negative authentication tests need an execution context with negative: true.", base);
  }
  if (targetEnvironment !== profile.environment) {
    return refuse("environment_mismatch", `The URL addresses ${String(targetEnvironment).toUpperCase()}, the connection is ${profile.environment.toUpperCase()}.`, base);
  }
  if (facts.negativeAuth === undefined && !facts.hasApiKey) {
    return refuse("missing_api_key", "The connection has no API key. Requests without a key are a negative test (auth: missing).", base);
  }
  if (context.negative === true && prodRules && context.allowNegativeOnProd !== true) {
    return refuse("negative_testing_on_prod", "Negative testing against PROD is refused unless explicitly allowed.", base);
  }
  if (facts.operation?.status === "planned" && context.allowPlanned !== true) {
    return refuse("operation_planned", `${facts.operation.operationId} is planned, not implemented; sending it needs allowPlanned.`, base);
  }

  if (prodRules) {
    if (write) {
      if (context.mode === "automated") {
        return refuse("prod_automated_write", "Automated requests that may modify PROD data are never sent.", base);
      }
      const c = context.prodWriteConfirmation;
      if (!c || c.method.toUpperCase() !== method || c.url !== facts.url.toString() || facts.fingerprint === undefined || c.fingerprint !== facts.fingerprint) {
        return refuse("prod_write_confirmation_required", "A manual PROD write needs an explicit confirmation of exactly this request (method, URL, headers and body).", base);
      }
    } else if (context.mode === "automated") {
      if (context.allowProdReads !== true) {
        return refuse("prod_automated_read_not_allowed", "Automated PROD reads need an explicit opt-in for the run (allowProdReads).", base);
      }
      const op = facts.operation;
      if (!op || op.status !== "available" || (op.method !== "GET" && op.method !== "HEAD")) {
        return refuse("prod_automated_unknown_operation", "Automated PROD requests are limited to known, implemented read operations of the loaded specification.", base);
      }
    }
  }
  return { allowed: true, refusal: undefined, ...base };
}
