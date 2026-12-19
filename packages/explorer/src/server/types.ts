// The JSON interface between the Explorer UI and its local server. Type-only: shared by both sides, nothing here
// runs in the browser.

import type { ReceivedDelivery, ReplyMode } from "@easyinvoice/api-test-runner/webhook-types";
import type { Counts, CreatedResource, RunOutcome, SuiteId, TestCaseResult } from "@easyinvoice/api-test-runner";
import type {
  CapabilitiesSummary,
  ContractInfo,
  DiagnosticRecord,
  Environment,
  Identity,
  NegativeAuth,
  PreparedRequest,
  SpecificationType,
} from "@easyinvoice/api-core";

export type { DiagnosticRecord, Environment, NegativeAuth, SpecificationType };

export interface KeyStatus {
  /** A key can be used: it is in the session's memory, or saved on this device. */
  readonly present: boolean;
  /**
   * Where the key is kept: `none`; `session` (the local server's memory until it stops); `device` (saved in the
   * operating system's credential store, loaded into memory when first needed).
   */
  readonly storage: "none" | "session" | "device";
  /** The key has been loaded into memory (the hint, environment and company are known). */
  readonly loaded: boolean;
  /** Display form with the secret hidden: `inv_demo_acme.[REDACTED]`. */
  readonly hint: string | undefined;
  readonly environment: Environment | undefined;
  readonly companyId: string | undefined;
}

export interface ConnectionView {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly environment: Environment;
  readonly timeoutMs: number;
  readonly key: KeyStatus;
  readonly lastCheck: { readonly checkedAt: string; readonly ok: boolean } | undefined;
  /** Set after a change when a saved key could not be removed from the credential store. */
  readonly warning?: string | undefined;
}

/** The result of a key change: the new status, and a warning when the credential store did not do what was asked. */
export interface KeyChangeResult extends KeyStatus {
  readonly warning: string | undefined;
}

/** The operating system's credential store as the UI sees it. */
export interface CredentialStorageView {
  readonly available: boolean;
  readonly name: string;
  readonly reason: string | undefined;
}

export interface ConnectionInput {
  readonly name: string;
  readonly baseUrl: string;
  readonly environment: Environment;
  readonly timeoutMs?: number;
}

export interface AppState {
  readonly version: string;
  readonly connections: readonly ConnectionView[];
  readonly activeConnectionId: string | undefined;
  readonly persistence: { readonly enabled: boolean; readonly location: string | undefined };
  readonly credentialStorage: CredentialStorageView;
  readonly contracts: Readonly<Record<SpecificationType, ContractInfo>>;
  /** A local candidate specification for the Test Runner (its revision only, never its path), if one was given. */
  readonly candidate: ContractInfo | undefined;
  readonly historySize: number;
}

export interface ParameterView {
  readonly name: string;
  readonly in: "path" | "query" | "header" | "cookie";
  readonly required: boolean;
  readonly description: string | undefined;
  readonly schema: unknown;
  /** A value to prefill: the contract's example, or one generated from the schema. */
  readonly example: unknown;
  /** The contract's own example (parameter or schema), never a generated one; for the contextual help. */
  readonly contractExample: unknown;
  readonly deprecated: boolean;
}

export interface OperationView {
  readonly operationId: string;
  readonly method: string;
  readonly path: string;
  readonly summary: string | undefined;
  readonly description: string | undefined;
  readonly tags: readonly string[];
  readonly status: "available" | "planned" | "unknown";
  readonly environments: readonly Environment[];
  readonly scopes: readonly string[];
  readonly conditionalScopes: unknown;
  readonly accessModels: readonly string[] | undefined;
  readonly feature: string | undefined;
  readonly errors: readonly string[];
  readonly deprecated: boolean;
  readonly idempotencyKey: "required" | "optional" | "none";
  /** The operation's `Idempotency-Key` header parameter (edited in its own field, so not in `parameters`). */
  readonly idempotencyParameter: ParameterView | undefined;
  readonly parameters: readonly ParameterView[];
  readonly requestBody:
    | { readonly required: boolean; readonly contentTypes: readonly string[]; readonly schema: unknown; readonly example: unknown; readonly fullExample: unknown }
    | undefined;
  readonly responses: ReadonlyArray<{ readonly status: string; readonly description: string | undefined; readonly contentTypes: readonly string[]; readonly headers: readonly string[] }>;
}

export interface SpecView {
  readonly type: SpecificationType;
  readonly contract: ContractInfo;
  readonly tags: ReadonlyArray<{ readonly name: string; readonly description: string | undefined }>;
  readonly operations: readonly OperationView[];
}

export interface KeyValueRow {
  readonly name: string;
  readonly value: string;
  readonly enabled: boolean;
}

/** What the Request Builder sends to be prepared. */
export interface BuilderInput {
  readonly spec: SpecificationType;
  readonly operationId: string | undefined;
  readonly method: string;
  /** A full URL typed or edited by the developer; when set it replaces the operation's path. */
  readonly customUrl: string | undefined;
  readonly pathParams: Readonly<Record<string, string>>;
  readonly query: readonly KeyValueRow[];
  readonly headers: readonly KeyValueRow[];
  readonly body: { readonly type: "none" | "json" | "raw"; readonly text: string; readonly contentType: string };
  readonly idempotencyKey: string;
  readonly negative: boolean;
  readonly negativeAuth: NegativeAuth | "none";
  readonly allowPlanned: boolean;
}

export interface PrepareRequest {
  readonly connectionId: string;
  readonly input: BuilderInput;
}

export interface PrepareResponse {
  readonly prepareId: string;
  readonly prepared: PreparedRequest;
  /** A manual PROD write: the confirmation dialog must be shown and the fingerprint sent back. */
  readonly confirmationRequired: boolean;
}

/** A request that cannot be formed at all (not sent): bad URL, invalid JSON text, reserved header. */
export interface InputError {
  readonly error: { readonly code: string; readonly message: string };
}

export type OutcomeKind =
  | "success"
  | "redirect"
  | "api-error"
  | "auth-failure"
  | "network-failure"
  | "policy-refusal"
  | "local-validation";

export interface ExecuteRequest {
  readonly prepareId: string;
  readonly execId: string;
  /** For a PROD write: the fingerprint of the request the developer confirmed in the dialog. */
  readonly confirmedFingerprint?: string;
}

export interface HistorySummary {
  readonly id: string;
  readonly at: string;
  readonly source: "explorer" | "connection-test";
  readonly connectionId: string;
  readonly connectionName: string;
  readonly environment: Environment;
  readonly method: string;
  readonly url: string;
  readonly operationId: string | undefined;
  readonly outcome: OutcomeKind;
  readonly status: number | undefined;
  readonly durationMs: number | undefined;
  readonly requestId: string | undefined;
  readonly negative: boolean;
}

export interface HistoryEntry extends HistorySummary {
  /** The builder input, redacted; `undefined` for connection tests. */
  readonly input: BuilderInput | undefined;
  readonly record: DiagnosticRecord;
  /** A binary body is kept in memory for an explicit download only. */
  readonly binaryAvailable: boolean;
}

export interface ExecuteResponse {
  readonly entry: HistoryEntry;
}

export interface CallSummary<T> {
  readonly kind: "ok" | "api-error" | "failed";
  readonly value: T | undefined;
  readonly status: number | undefined;
  readonly errorCode: string | undefined;
  readonly message: string | undefined;
  readonly requestId: string | undefined;
  readonly durationMs: number | undefined;
  readonly historyId: string;
  readonly outcome: OutcomeKind;
}

export interface OverviewView {
  readonly connectionId: string;
  readonly connectionName: string;
  readonly baseUrl: string;
  readonly environment: Environment;
  readonly checkedAt: string;
  readonly ok: boolean;
  readonly key: KeyStatus;
  readonly identity: CallSummary<Identity>;
  readonly capabilities: CallSummary<CapabilitiesSummary>;
  readonly lastSuccessAt: string | undefined;
}

export interface CodeSamples {
  readonly curl: string;
  readonly php: string;
  readonly python: string;
  readonly javascript: string;
}

export interface DocEntry {
  readonly slug: string;
  readonly title: string;
  readonly group: string;
  readonly source: string;
}

export interface DocPage extends DocEntry {
  readonly html: string;
}

export interface DocsCatalog {
  readonly contractRevision: string | undefined;
  readonly groups: ReadonlyArray<{ readonly name: string; readonly entries: readonly DocEntry[] }>;
}

// --- Test Runner -----------------------------------------------------------------------------------------------

export type { Counts, ResultCategory, RunOutcome, SuiteId, SuiteInfo, TestCaseResult, TestReport } from "@easyinvoice/api-test-runner";

/** A test result as the Explorer shows it: the report's result plus the request to reopen (memory only). */
export interface TestRunResult extends TestCaseResult {
  /** The request behind the result, for "Open in Request Builder" (never sent automatically, never exported). */
  readonly builder: BuilderInput | undefined;
}

/** The Test Runner's specification: a published one, or the local candidate file the Explorer was started with. */
export type TestRunSpec = SpecificationType | "candidate";

export interface TestRunStart {
  readonly connectionId: string;
  readonly spec: TestRunSpec;
  readonly suites: readonly SuiteId[];
  readonly allowProdReads: boolean;
  /** Required for the business suites (DEMO writes); refused on PROD. */
  readonly allowDemoWrites?: boolean;
}

export interface TestRunSummary {
  readonly id: string;
  readonly status: "running" | "finished" | "cancelled" | "error";
  readonly startedAt: string;
  readonly connectionName: string;
  readonly environment: Environment;
  readonly counts: Counts;
  readonly outcome: RunOutcome | undefined;
}

export interface TestRunView extends TestRunSummary {
  readonly connectionId: string;
  readonly baseUrl: string;
  readonly spec: TestRunSpec;
  readonly contractRevision: string | undefined;
  readonly suites: ReadonlyArray<{ readonly id: SuiteId; readonly title: string; readonly total: number }>;
  readonly allowProdReads: boolean;
  readonly allowDemoWrites: boolean;
  /** The run's test-data tag (business suites only). */
  readonly tag: string | undefined;
  /** What the business suites created on DEMO (filled when the run ends). */
  readonly created: readonly CreatedResource[];
  readonly keyHint: string | undefined;
  readonly finishedAt: string | undefined;
  readonly elapsedMs: number;
  readonly total: number;
  readonly current: { readonly suite: SuiteId; readonly suiteTitle: string; readonly testId: string; readonly title: string; readonly index: number } | undefined;
  /** Set while the runner waits for the rate limit. */
  readonly waiting: string | undefined;
  readonly error: string | undefined;
  readonly results: readonly TestRunResult[];
}

// --- Webhook tester --------------------------------------------------------------------------------------------

export type { DeliveryResult, ReceiverCheck, ReplyMode, VerifyResult, WebhookSample } from "@easyinvoice/api-test-runner/webhook-types";

/** The local test receiver and what it got, newest first. */
export interface WebhookReceiverView {
  readonly running: boolean;
  readonly url: string | undefined;
  /** How it answers a genuine delivery. */
  readonly reply: ReplyMode;
  readonly deliveries: readonly ReceivedDelivery[];
}
