// Test result primitives shared by the Test Runner (CLI) and the Explorer. They only record outcomes; the suites
// themselves belong to the runner (a later milestone).

import type { ExecutionResult } from "./client.ts";

export type TestStatus = "PASS" | "FAIL" | "SKIPPED";

/** Why a test is SKIPPED: it is never reported as PASS when it could not really be checked. */
export type SkipReason = "not-implemented" | "not-released" | "not-available" | "not-verifiable" | "refused-by-policy" | "prerequisite-failed";

export interface TestResult {
  readonly id: string;
  readonly title: string;
  readonly status: TestStatus;
  readonly expected: string | undefined;
  readonly actual: string | undefined;
  readonly durationMs: number | undefined;
  readonly requestId: string | undefined;
  readonly errorCode: string | undefined;
  readonly skipReason: SkipReason | undefined;
  readonly message: string | undefined;
}

export function skipped(id: string, title: string, reason: SkipReason, message: string): TestResult {
  return { id, title, status: "SKIPPED", expected: undefined, actual: undefined, durationMs: undefined, requestId: undefined, errorCode: undefined, skipReason: reason, message };
}

/** A short, credential-free description of an execution result, for `actual`. */
export function describeResult(result: ExecutionResult): string {
  switch (result.kind) {
    case "refused":
      return `refused locally (${result.refusal.code})`;
    case "invalid-request":
      return `not sent: invalid request (${result.validation.issues.length} issue(s))`;
    case "transport-error":
      return `transport error (${result.error.code})`;
    case "response": {
      const r = result.response;
      return `HTTP ${r.status}${r.error ? ` ${r.error.code}` : ""}; contract ${r.validation.status}`;
    }
  }
}

/** Compares an execution result with an expected HTTP status (and optional API error code). */
export function expectStatus(id: string, title: string, result: ExecutionResult, status: number, errorCode?: string): TestResult {
  const expected = `HTTP ${status}${errorCode ? ` ${errorCode}` : ""}`;
  const actual = describeResult(result);
  if (result.kind === "refused") return { ...skipped(id, title, "refused-by-policy", result.refusal.message), expected, actual };
  const response = result.kind === "response" ? result.response : undefined;
  const pass = response !== undefined && response.status === status && (errorCode === undefined || response.error?.code === errorCode);
  return {
    id,
    title,
    status: pass ? "PASS" : "FAIL",
    expected,
    actual,
    durationMs: response?.durationMs ?? (result.kind === "transport-error" ? result.durationMs : undefined),
    requestId: response?.requestId,
    errorCode: response?.error?.code,
    skipReason: undefined,
    message: undefined,
  };
}
