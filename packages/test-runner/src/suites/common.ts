// Building blocks of the suites: the test case shape and the one judgement of a response that every suite uses,
// so that the same outcome is always classified the same way.

import type { ApiResponse, Environment, OperationRegistry, TestStatus } from "@easyinvoice/api-core";
import type { Exchange, RunContext } from "../context.ts";
import type { ResultCategory, SuiteId, Verification } from "../model.ts";

export interface CaseOutcome {
  readonly status: TestStatus;
  readonly category?: ResultCategory;
  readonly reason?: string;
  readonly expected?: string;
  readonly actual?: string;
  readonly checks?: readonly string[];
  readonly verification: Verification;
  /** The request this outcome is about (shown with the result; reused requests are marked as such). */
  readonly exchange?: Exchange;
}

export interface TestCase {
  readonly id: string;
  readonly title: string;
  run(ctx: RunContext): Promise<CaseOutcome>;
}

export interface PlanContext {
  readonly registry: OperationRegistry;
  readonly environment: Environment;
}

export interface SuiteDefinition {
  readonly id: SuiteId;
  readonly title: string;
  readonly description: string;
  readonly negative: boolean;
  /** Creates and changes data: DEMO only, never in the default selection, needs the DEMO write opt-in. */
  readonly writes: boolean;
  plan(p: PlanContext): TestCase[];
}

type Extra = Omit<CaseOutcome, "status" | "category" | "verification"> & { verification?: Verification };

export function pass(actual: string, extra: Extra = {}): CaseOutcome {
  return { status: "PASS", verification: "remote", actual, ...extra };
}

export function fail(category: ResultCategory, reason: string, extra: Extra = {}): CaseOutcome {
  return { status: "FAIL", category, verification: "remote", ...extra, reason };
}

export function skip(category: ResultCategory, reason: string, extra: Extra = {}): CaseOutcome {
  return { status: "SKIPPED", category, verification: "none", ...extra, reason };
}

const TLS_HINT = /CERT|SSL|TLS|SELF_SIGNED|UNABLE_TO_VERIFY|EPROTO|HANDSHAKE/i;

/** Outcomes without an HTTP response: refused locally, invalid, or a transport failure. */
export function judgeNoResponse(ex: Exchange, expected: string): CaseOutcome | undefined {
  const r = ex.result;
  switch (r.kind) {
    case "refused":
      return skip("policy-refusal", `Refused locally by the Core (${r.refusal.code}): ${r.refusal.message} Nothing was sent.`, { expected, exchange: ex });
    case "invalid-request":
      return skip("not-verifiable", `The request does not match the contract (${r.validation.issues.map((i) => `${i.path} ${i.message}`).join("; ")}); it was not sent.`, { expected, exchange: ex });
    case "transport-error": {
      const category: ResultCategory = r.error.code === "timeout" ? "timeout" : TLS_HINT.test(r.error.message) ? "tls" : "network";
      const what = category === "timeout" ? "No response in time" : category === "tls" ? "TLS failure (certificate or handshake)" : "No HTTP response";
      return fail(category, `${what}: ${r.error.message}`, { expected, actual: `transport error (${r.error.code})`, exchange: ex });
    }
    case "response":
      return undefined;
  }
}

/** HTTP status (and API error code) as a short text. */
export function statusText(res: ApiResponse): string {
  return `HTTP ${res.status}${res.error ? ` ${res.error.code}` : ""}`;
}

const AUTH_CODES = new Set(["unauthorized", "environment_mismatch", "ip_not_allowed", "integration_disabled"]);
const UNAVAILABLE_CODES = new Set(["feature_disabled", "company_state", "api_disabled", "not_implemented"]);

export interface SuccessOptions {
  /** Text for `expected`. */
  readonly expected: string;
  /** The operation takes a resource id: a 404 is then a failure, not "not offered by this server". */
  readonly addressesResource?: boolean;
  /** Extra checks on a 2xx JSON body; returns problems (empty when fine) and the check lines. */
  readonly body?: (json: unknown) => { problems: string[]; checks: string[] };
}

/**
 * The standard judgement of a read: PASS only for a 2xx whose body matches the contract. An error response is
 * never a success, however well-formed; a 429 is not repeated and leaves the test unverified.
 */
export function judgeSuccess(ex: Exchange, options: SuccessOptions): CaseOutcome {
  const { expected } = options;
  const early = judgeNoResponse(ex, expected);
  if (early) return early;
  const res = (ex.result as { response: ApiResponse }).response;
  const actual = `${statusText(res)}; contract ${res.validation.status}`;
  const base = { expected, actual, exchange: ex };
  const code = res.error?.code;
  if (res.status === 429) return skip("rate-limited", "The API answered 429 rate_limited; the request is not repeated, so this test could not be verified.", base);
  if (res.status >= 300 && res.status < 400) return fail("unexpected-response", "The server answered with a redirect; redirects are never followed.", base);
  if (res.status === 401 || (code !== undefined && AUTH_CODES.has(code))) return fail("authentication", `The API did not accept the credential (${statusText(res)}).`, base);
  if (res.status === 403 && code === "forbidden") {
    return fail("missing-permission", `The API refused the request for a missing scope${res.error?.requiredScopes?.length ? ` (${res.error.requiredScopes.join(", ")})` : ""} although the key reports holding it.`, base);
  }
  if ((code !== undefined && UNAVAILABLE_CODES.has(code)) || (!options.addressesResource && (res.status === 404 || res.status === 405 || res.status === 501))) {
    return skip("not-available", `The server does not offer this operation now (${statusText(res)}). Implemented in the contract does not mean available on a server.`, base);
  }
  if (code === "maintenance") return skip("not-available", "The server is in maintenance (503); nothing could be verified.", base);
  if (!res.ok) return fail("api-error", `The API answered with an error (${statusText(res)}${res.error?.message ? `: ${res.error.message}` : ""}).`, base);
  if (res.validation.status === "invalid") {
    return fail("contract-mismatch", `The response does not match the contract: ${res.validation.issues.slice(0, 3).map((i) => `${i.path} ${i.message}`).join("; ")}${res.validation.issues.length > 3 ? ` (+${res.validation.issues.length - 3} more)` : ""}.`, base);
  }
  const checks = [`${statusText(res)} in ${res.durationMs} ms`, res.validation.status === "valid" ? `response matches the contract (${res.validation.schema ?? "schema"})` : `response not schema-validated: ${res.validation.status === "not-validated" ? res.validation.reason : ""}`];
  if (options.body && res.body.kind === "json") {
    const { problems, checks: more } = options.body(res.body.json);
    if (problems.length > 0) return fail("contract-mismatch", problems.join(" "), { ...base, checks: [...checks, ...more] });
    checks.push(...more);
  }
  return pass(actual, { expected, exchange: ex, checks });
}

/** A value at a dotted path of a JSON object. */
export function at(value: unknown, dotted: string): unknown {
  let cur = value;
  for (const part of dotted.split(".")) {
    if (typeof cur !== "object" || cur === null || Array.isArray(cur)) return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** The API version written as `v1`, whatever form the server or the specification uses. */
export function normalizeVersion(v: string | undefined): string | undefined {
  if (v === undefined) return undefined;
  const m = /^v?(\d+)$/i.exec(v.trim());
  return m ? `v${m[1]}` : v.trim();
}
