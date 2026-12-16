// Helpers for the two identity operations, GET /me and GET /capabilities. They go through the generic client (so
// policy, validation and redaction apply unchanged) and parse the response into typed, tolerant summaries: a
// field the server does not send is undefined, never invented.

import type { ApiClient, ApiErrorInfo, ExecuteOptions, ExecutionResult } from "./client.ts";
import type { ExecutionContext } from "./policy.ts";
import type { Environment } from "./types.ts";

type Obj = Record<string, unknown>;

const obj = (v: unknown): Obj | undefined => (typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Obj) : undefined);
const str = (v: unknown): string | undefined => (typeof v === "string" ? v : undefined);
const num = (v: unknown): number | undefined => (typeof v === "number" && Number.isFinite(v) ? v : undefined);
const strs = (v: unknown): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
const env = (v: unknown): Environment | undefined => (v === "demo" || v === "prod" ? v : undefined);

export interface Identity {
  readonly key: {
    readonly id: number | undefined;
    readonly label: string | undefined;
    readonly environment: Environment | undefined;
    readonly accessModel: string | undefined;
    readonly scopes: readonly string[];
    readonly expiresAt: string | null | undefined;
    readonly createdAt: string | undefined;
  };
  readonly integration: { readonly id: number | undefined; readonly name: string | undefined } | undefined;
  readonly company: { readonly publicId: string | undefined; readonly name: string | undefined } | undefined;
  readonly api: { readonly version: string | undefined; readonly contract: string | undefined };
}

export interface CapabilityBlocker {
  readonly code: string;
  readonly message: string | undefined;
  /** The feature that is switched off, when the server names one. */
  readonly feature: string | undefined;
  readonly retryable: boolean | undefined;
}

export interface CapabilityState {
  readonly name: string;
  /** true: every check passed; false: blocked; null: unknown (a readiness source failed). */
  readonly available: boolean | null;
  readonly inScope: boolean | undefined;
  readonly blockers: readonly CapabilityBlocker[];
  /** Conditions that do not block, as the server words them. */
  readonly warnings: readonly string[];
  /** Informational only, as the server sends it (kept while servers still return it). */
  readonly milestone: string | undefined;
}

export interface CapabilitiesSummary {
  readonly environment: Environment | undefined;
  readonly company: { readonly publicId: string | undefined; readonly state: string | undefined; readonly country: string | undefined; readonly vatStatus: string | undefined };
  readonly api: { readonly version: string | undefined; readonly contract: string | undefined; readonly platformSwitch: string | undefined; readonly companySwitch: string | undefined };
  readonly key: { readonly id: number | undefined; readonly accessModel: string | undefined; readonly scopes: readonly string[]; readonly expiresAt: string | null | undefined; readonly integration: { readonly id: number | undefined; readonly name: string | undefined } | undefined };
  readonly legal: { readonly operate: boolean | undefined; readonly pendingDocuments: readonly unknown[] };
  readonly capabilities: readonly CapabilityState[];
  readonly limits: {
    readonly rate: { readonly keyPerMinute: number | undefined; readonly companyPerMinute: number | undefined; readonly classes: Readonly<Record<string, number>> };
    readonly bodyBytes: number | undefined;
    readonly pageSizeMax: number | undefined;
  };
  readonly demo: { readonly generation: number | undefined; readonly simulateHeader: string | undefined; readonly simulateValues: readonly string[]; readonly email: string | undefined } | undefined;
  readonly reference: Readonly<Record<string, readonly string[]>>;
  readonly computedAt: string | undefined;
  readonly sourcesUnavailable: readonly string[];
  /** Restrictions in one list: blocked capabilities, a switch that is not on, legal not cleared, unavailable sources. */
  readonly restrictions: readonly string[];
}

export function parseIdentity(value: unknown): Identity | undefined {
  const o = obj(value);
  if (!o) return undefined;
  const key = obj(o.key) ?? {};
  const integration = obj(o.integration);
  const company = obj(o.company);
  const api = obj(o.api) ?? {};
  return {
    key: {
      id: num(key.id),
      label: str(key.label),
      environment: env(key.environment),
      accessModel: str(key.access_model),
      scopes: strs(key.scopes),
      expiresAt: key.expires_at === null ? null : str(key.expires_at),
      createdAt: str(key.created_at),
    },
    integration: integration ? { id: num(integration.id), name: str(integration.name) } : undefined,
    company: company ? { publicId: str(company.public_id), name: str(company.name) } : undefined,
    api: { version: str(api.version), contract: str(api.contract) },
  };
}

export function parseCapabilities(value: unknown): CapabilitiesSummary | undefined {
  const o = obj(value);
  if (!o) return undefined;
  const company = obj(o.company) ?? {};
  const api = obj(o.api) ?? {};
  const key = obj(o.key) ?? {};
  const keyIntegration = obj(key.integration);
  const legal = obj(o.legal) ?? {};
  const limits = obj(o.limits) ?? {};
  const rate = obj(limits.rate) ?? {};
  const classes: Record<string, number> = {};
  for (const [k, v] of Object.entries(obj(rate.classes) ?? {})) if (typeof v === "number") classes[k] = v;
  const demo = obj(o.demo);
  const reference: Record<string, string[]> = {};
  for (const [k, v] of Object.entries(obj(o.reference) ?? {})) reference[k] = strs(v);

  const capabilities: CapabilityState[] = Object.entries(obj(o.capabilities) ?? {}).map(([name, raw]) => {
    const c = obj(raw) ?? {};
    const blockers = Array.isArray(c.blockers)
      ? c.blockers.map(obj).filter((b): b is Obj => b !== undefined).map((b) => ({ code: str(b.code) ?? "unknown", message: str(b.message), feature: str(b.feature), retryable: typeof b.retryable === "boolean" ? b.retryable : undefined }))
      : [];
    return {
      name,
      available: c.available === true ? true : c.available === false ? false : null,
      inScope: typeof c.in_scope === "boolean" ? c.in_scope : undefined,
      blockers,
      warnings: strs(c.warnings),
      milestone: str(c.milestone),
    };
  });

  const sourcesUnavailable = strs(o.sources_unavailable);
  const restrictions: string[] = [];
  const platformSwitch = str(api.platform_switch);
  const companySwitch = str(api.company_switch);
  if (platformSwitch !== undefined && platformSwitch !== "on") restrictions.push(`API platform switch: ${platformSwitch}`);
  if (companySwitch !== undefined && companySwitch !== "on") restrictions.push(`API company switch: ${companySwitch}`);
  if (legal.operate === false) restrictions.push("legal: the company cannot operate until pending documents are accepted");
  for (const c of capabilities) {
    if (c.available === false) restrictions.push(`${c.name}: ${c.blockers.map((b) => b.code).join(", ") || "blocked"}`);
    if (c.available === null) restrictions.push(`${c.name}: unknown (readiness source unavailable)`);
  }
  for (const s of sourcesUnavailable) restrictions.push(`source unavailable: ${s}`);

  return {
    environment: env(o.environment),
    company: { publicId: str(company.public_id), state: str(company.state), country: str(company.country), vatStatus: str(company.vat_status) },
    api: { version: str(api.version), contract: str(api.contract), platformSwitch, companySwitch },
    key: {
      id: num(key.id),
      accessModel: str(key.access_model),
      scopes: strs(key.scopes),
      expiresAt: key.expires_at === null ? null : str(key.expires_at),
      integration: keyIntegration ? { id: num(keyIntegration.id), name: str(keyIntegration.name) } : undefined,
    },
    legal: { operate: typeof legal.operate === "boolean" ? legal.operate : undefined, pendingDocuments: Array.isArray(legal.pending_documents) ? legal.pending_documents : [] },
    capabilities,
    limits: {
      rate: { keyPerMinute: num(rate.key_per_minute), companyPerMinute: num(rate.company_per_minute), classes },
      bodyBytes: num(limits.body_bytes),
      pageSizeMax: num(limits.page_size_max),
    },
    demo: demo ? { generation: num(demo.generation), simulateHeader: str(demo.simulate_header), simulateValues: strs(demo.simulate_values), email: str(demo.email) } : undefined,
    reference,
    computedAt: str(o.computed_at),
    sourcesUnavailable,
    restrictions,
  };
}

/**
 * Why an operation cannot be used, from the capabilities response alone: missing scope and unavailable capability
 * are reported as such, never as a network or authentication failure.
 */
export function capabilityStatus(summary: CapabilitiesSummary, name: string): { usable: boolean | null; reasons: string[] } {
  const c = summary.capabilities.find((x) => x.name === name);
  if (!c) return { usable: null, reasons: [`the server reports no capability named ${name}`] };
  const reasons: string[] = [];
  if (c.inScope === false) reasons.push("missing scope");
  for (const b of c.blockers) reasons.push(b.message ? `${b.code}: ${b.message}` : b.code);
  if (c.available === null) reasons.push("availability unknown");
  return { usable: c.available === true && c.inScope !== false ? true : c.available === null ? null : false, reasons };
}

export type IdentityOutcome<T> =
  /** A 2xx response with a body that parses. */
  | { readonly kind: "ok"; readonly value: T; readonly result: ExecutionResult }
  /** An HTTP error from the API (authentication, scope, rate limit, server): the envelope, when present. */
  | { readonly kind: "api-error"; readonly status: number; readonly error: ApiErrorInfo | undefined; readonly result: ExecutionResult }
  /** Refused locally, invalid, transport failure, or a 2xx body that is not the documented shape. */
  | { readonly kind: "failed"; readonly reason: string; readonly result: ExecutionResult };

async function call<T>(client: ApiClient, path: string, parse: (v: unknown) => T | undefined, context: ExecutionContext, options?: ExecuteOptions): Promise<IdentityOutcome<T>> {
  const result = await client.send({ method: "GET", path }, context, options);
  if (result.kind === "refused") return { kind: "failed", reason: `refused: ${result.refusal.message}`, result };
  if (result.kind === "invalid-request") return { kind: "failed", reason: "invalid request", result };
  if (result.kind === "transport-error") return { kind: "failed", reason: `${result.error.code}: ${result.error.message}`, result };
  const r = result.response;
  if (!r.ok) return { kind: "api-error", status: r.status, error: r.error, result };
  const value = r.body.kind === "json" ? parse(r.body.json) : undefined;
  return value === undefined ? { kind: "failed", reason: "the response body is not the documented JSON object", result } : { kind: "ok", value, result };
}

/** `GET /me`: which key, integration and company the connection's key belongs to. */
export function getIdentity(client: ApiClient, context: ExecutionContext, options?: ExecuteOptions): Promise<IdentityOutcome<Identity>> {
  return call(client, "/me", parseIdentity, context, options);
}

/** `GET /capabilities`: what the key can do right now, its limits and restrictions. */
export function getCapabilities(client: ApiClient, context: ExecutionContext, options?: ExecuteOptions): Promise<IdentityOutcome<CapabilitiesSummary>> {
  return call(client, "/capabilities", parseCapabilities, context, options);
}
