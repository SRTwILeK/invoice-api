// The Test Runner's data model: suites, test cases, their results and the JSON report. Everything in a result or a
// report is credential-free and free of response bodies (see report.ts); the only exception is `Replay`, which
// never leaves the process that ran the test (the Explorer keeps it in memory to reopen a request).

import type { Environment, NegativeAuth, SkipReason, SpecificationType, TestStatus, ValidationIssue } from "@easyinvoice/api-core";

export type { TestStatus };

/** Read-only suites: the default selection (`all`). */
export const READ_SUITE_IDS = ["connection", "authentication", "capabilities", "environment", "smoke", "reports", "bank", "attendance"] as const;
/**
 * Business workflow suites: they create and change data, on DEMO only, and only when selected explicitly together
 * with the DEMO write opt-in. Never part of `all` or of the default selection.
 */
export const WRITE_SUITE_IDS = ["master-data", "issuing", "idempotency", "external-refs", "payments", "reversals", "advances", "margin", "simulation", "operations", "recovery", "bank-reconcile", "permissions", "write-isolation"] as const;
/** Every suite, in run order: reads first, then business workflows, contract validation last (it checks every response). */
export const SUITE_IDS = [...READ_SUITE_IDS, ...WRITE_SUITE_IDS, "contract"] as const;
export type SuiteId = (typeof SUITE_IDS)[number];
export type WriteSuiteId = (typeof WRITE_SUITE_IDS)[number];

export function isWriteSuite(id: SuiteId): id is WriteSuiteId {
  return (WRITE_SUITE_IDS as readonly string[]).includes(id);
}

/**
 * Why a test failed or was skipped. FAIL categories say what went wrong; SKIPPED categories say why nothing could
 * be verified. A SKIPPED test is never a success.
 */
export type ResultCategory =
  /** FAIL: the API answered, but not as expected. */
  | "unexpected-response"
  /** FAIL: an API error response where success was expected. */
  | "api-error"
  /** FAIL: the response does not match the selected contract. */
  | "contract-mismatch"
  /** FAIL: the API answered as documented in shape, but a business rule did not hold (a total, a state, a link). */
  | "business-assertion"
  /** FAIL: the configured credential was not accepted. */
  | "authentication"
  /** SKIPPED: the key lacks a scope. FAIL: the server refuses although the key holds the scope. */
  | "missing-permission"
  /** SKIPPED: the server does not offer the operation now (capability blocked, switched off, not deployed). */
  | "not-available"
  /** SKIPPED: a prerequisite test or resource is missing. */
  | "missing-prerequisite"
  /** SKIPPED: something the test needs is not configured (an API key, a second environment). */
  | "not-configured"
  /** FAIL: no HTTP response (connection refused, DNS, reset, response too large). */
  | "network"
  /** FAIL: no response in time. */
  | "timeout"
  /** FAIL: the TLS handshake or certificate verification failed. */
  | "tls"
  /** SKIPPED: the Core's safety policy refused the request locally; nothing was sent. */
  | "policy-refusal"
  /** SKIPPED: not run on PROD (no opt-in for automated reads, or a negative test). */
  | "prod-restricted"
  /** SKIPPED: the API answered 429; the request is not repeated. */
  | "rate-limited"
  /** SKIPPED: the check cannot be made with what this run observed. */
  | "not-verifiable"
  /** SKIPPED: the run was cancelled before or while this test ran. */
  | "cancelled";

/** Where a check was made: by the remote API, locally (in the Core, before sending), or nowhere (skipped). */
export type Verification = "remote" | "local" | "none";

export interface RequestSummary {
  readonly method: string;
  readonly operationId: string | undefined;
  /** The final URL, redacted; path values taken from existing resources are shown as `{name}`. */
  readonly url: string;
  /** `api-key` (the configured key, never shown) or a negative authentication mode. */
  readonly auth: "api-key" | NegativeAuth;
  readonly sent: boolean;
  /** The request validated against the contract before sending (`not-validated` without a matching operation). */
  readonly validation: "valid" | "invalid" | "not-validated";
  /** The id of the test that sent this request, when this test reused its result instead of sending again. */
  readonly reusedFrom: string | undefined;
}

export interface ResponseSummary {
  readonly status: number;
  readonly contentType: string | undefined;
  readonly durationMs: number;
  readonly size: number;
  readonly requestId: string | undefined;
  /** From the API error envelope of a 4xx/5xx response. */
  readonly errorCode: string | undefined;
  /** The server's own words: shown locally, never in a report. */
  readonly errorMessage: string | undefined;
  readonly requiredScopes: readonly string[] | undefined;
  readonly retryAfter: string | undefined;
  readonly validation: {
    readonly status: "valid" | "invalid" | "not-validated";
    readonly schema: string | undefined;
    readonly reason: string | undefined;
    readonly issues: readonly ValidationIssue[];
    /** Issues beyond the ones listed (the list is capped). */
    readonly moreIssues: number;
  };
}

export interface TestCaseResult {
  readonly id: string;
  readonly title: string;
  readonly suite: SuiteId;
  readonly status: TestStatus;
  readonly category: ResultCategory | undefined;
  /** The Core's skip reason for a SKIPPED test. */
  readonly skipReason: SkipReason | undefined;
  /** Why it failed or was skipped, or a note on what a PASS does and does not prove. */
  readonly reason: string | undefined;
  readonly verification: Verification;
  readonly startedAt: string;
  readonly durationMs: number;
  readonly expected: string | undefined;
  readonly actual: string | undefined;
  /** What was checked, one line each. */
  readonly checks: readonly string[];
  readonly request: RequestSummary | undefined;
  readonly response: ResponseSummary | undefined;
  readonly transportError: { readonly code: string; readonly message: string } | undefined;
  readonly refusal: { readonly code: string; readonly message: string } | undefined;
}

/** The request behind a result, so that a person can reopen it by hand. In memory only; never in a report. */
export interface Replay {
  readonly operationId: string | undefined;
  readonly method: string;
  /** Only for requests without an operation (a URL of the other environment). */
  readonly url: string | undefined;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly query: Readonly<Record<string, string>>;
  readonly auth: NegativeAuth | undefined;
  /** The JSON body of a write (synthetic test data; memory only). */
  readonly body?: unknown;
  /** Extra headers sent (for example the DEMO simulation header; never credentials). */
  readonly headers?: Readonly<Record<string, string>>;
}

/** A resource a business suite created on DEMO (synthetic data, listed so it can be found and inspected). */
export interface CreatedResource {
  readonly type: "contact" | "item" | "invoice" | "payment";
  readonly id: string;
  /** For documents: invoice, credit_note, debit_note, … */
  readonly kind: string | undefined;
  readonly status: string | undefined;
  readonly number: string | undefined;
  readonly externalRef: string | undefined;
  /** The document a payment, storno or note belongs to. */
  readonly parentId: string | undefined;
  /** The test that created it. */
  readonly testId: string;
}

export interface SuiteInfo {
  readonly id: SuiteId;
  readonly title: string;
  readonly description: string;
  /** Sends deliberately invalid credentials: never on PROD. */
  readonly negative: boolean;
  /** Creates and changes data: DEMO only, explicit selection and opt-in. */
  readonly writes: boolean;
  readonly tests: ReadonlyArray<{ readonly id: string; readonly title: string }>;
}

export interface Counts {
  readonly total: number;
  readonly passed: number;
  readonly failed: number;
  readonly skipped: number;
}

/**
 * - `passed`: at least one test passed, none failed, the run completed.
 * - `failed`: at least one test failed.
 * - `not-verified`: nothing passed and nothing failed: the API was not verified.
 * - `cancelled`: stopped before the end; the results are incomplete.
 */
export type RunOutcome = "passed" | "failed" | "not-verified" | "cancelled";

export const REPORT_TYPE = "easyinvoice-api-test-report";
/** 2: server text (error messages, values quoted from replies) is no longer part of a report. */
export const REPORT_SCHEMA_VERSION = 2;
export const RUNNER_VERSION = "0.1.0-dev";

export interface TestReport {
  readonly reportType: typeof REPORT_TYPE;
  readonly reportSchemaVersion: typeof REPORT_SCHEMA_VERSION;
  readonly tool: { readonly name: "easyinvoice-api-test-runner"; readonly version: string };
  readonly run: {
    readonly startedAt: string;
    readonly finishedAt: string;
    readonly durationMs: number;
    readonly outcome: RunOutcome;
    /** False for a cancelled run: some selected tests did not run. */
    readonly complete: boolean;
    readonly suites: readonly SuiteId[];
    /** The unique tag of this run's test data (external references, SKUs, names); only with business suites. */
    readonly tag: string | undefined;
  };
  readonly target: {
    readonly baseUrl: string;
    readonly environment: Environment;
    readonly allowProdReads: boolean;
    /** The DEMO write opt-in of the business suites. */
    readonly allowDemoWrites: boolean;
    readonly apiKey: "configured" | "not configured";
  };
  readonly contract: {
    readonly specification: SpecificationType;
    /** `published`: this repository's openapi/; `candidate`: a local, unpublished candidate file (never accepted by being tested). */
    readonly source: "published" | "candidate";
    readonly revision: string | undefined;
    readonly apiVersion: string | undefined;
    readonly releaseStatus: string | undefined;
  };
  /** What the server reported about itself and the key (no company or customer data). */
  readonly server: {
    readonly apiVersion: string | undefined;
    readonly contractRevision: string | undefined;
    readonly environment: Environment | undefined;
    readonly accessModel: string | undefined;
    readonly scopes: readonly string[];
    readonly rateLimitPerMinute: number | undefined;
  } | null;
  readonly summary: Counts & { readonly requestsSent: number };
  readonly suites: ReadonlyArray<{ readonly id: SuiteId; readonly title: string; readonly durationMs: number; readonly counts: Counts; readonly tests: readonly TestCaseResult[] }>;
  /** What the business suites created on DEMO (empty without them). Nothing is deleted or reset afterwards. */
  readonly created: readonly CreatedResource[];
  readonly notes: readonly string[];
}
