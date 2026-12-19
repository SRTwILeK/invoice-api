// Results and the JSON report. Every request and response is reduced through the Core's `toDiagnostic` (credentials
// redacted, binary bodies never included) and then to metadata: status, content type, size, timing, request id,
// the API error code and message, and validation findings. Response bodies are never part of a result or a report:
// redacting the key would not make an arbitrary business response safe to share. The report goes one step further
// than the local results: it carries no text a server wrote (share.ts).

import { parseCapabilities, parseIdentity, redactText, redactUrl, redactValue, toDiagnostic, type ApiClient, type ValidationIssue } from "@easyinvoice/api-core";
import type { Exchange, RunContext } from "./context.ts";
import {
  isWriteSuite,
  REPORT_SCHEMA_VERSION,
  REPORT_TYPE,
  RUNNER_VERSION,
  type Counts,
  type RequestSummary,
  type ResponseSummary,
  type RunOutcome,
  type SuiteId,
  type TestCaseResult,
  type TestReport,
} from "./model.ts";
import { serverTextFilter } from "./share.ts";
import { REJECTION_NOTE } from "./suites/authentication.ts";

const MAX_ISSUES = 20;
const MAX_MESSAGE = 300;

const clip = (s: string, n = MAX_MESSAGE) => (s.length > n ? `${s.slice(0, n)}…` : s);

/** The request, response, transport error or refusal of an exchange, as safe metadata. */
export function summarizeExchange(ex: Exchange, testId: string): Pick<TestCaseResult, "request" | "response" | "transportError" | "refusal"> {
  const d = toDiagnostic(ex.result, { maxBodyChars: 0 });
  const request: RequestSummary = {
    method: d.request.method,
    operationId: d.request.operationId,
    url: redactText(ex.displayUrl),
    auth: d.request.auth,
    sent: d.sent,
    validation: d.request.validation.status,
    reusedFrom: ex.testId !== testId ? ex.testId : undefined,
  };
  let response: ResponseSummary | undefined;
  if (d.response) {
    const r = d.response;
    const v = r.validation;
    const issues: ValidationIssue[] = v.issues.slice(0, MAX_ISSUES).map((i) => ({ path: redactText(i.path), message: clip(redactText(i.message), 200), keyword: i.keyword }));
    response = {
      status: r.status,
      contentType: r.contentType,
      durationMs: r.durationMs,
      size: r.size,
      requestId: r.requestId,
      errorCode: r.error?.code,
      errorMessage: r.error ? clip(redactText(r.error.message)) : undefined,
      requiredScopes: r.error?.requiredScopes,
      retryAfter: r.headers["retry-after"],
      validation: { status: v.status, schema: v.status === "not-validated" ? undefined : v.schema, reason: v.status === "not-validated" ? v.reason : undefined, issues, moreIssues: Math.max(0, v.issues.length - MAX_ISSUES) },
    };
  }
  return {
    request,
    response,
    transportError: d.transportError ? { code: d.transportError.code, message: clip(redactText(d.transportError.message)) } : undefined,
    refusal: d.refusal ? { code: d.refusal.code, message: clip(redactText(d.refusal.message)) } : undefined,
  };
}

export function countResults(results: readonly TestCaseResult[]): Counts {
  return {
    total: results.length,
    passed: results.filter((r) => r.status === "PASS").length,
    failed: results.filter((r) => r.status === "FAIL").length,
    skipped: results.filter((r) => r.status === "SKIPPED").length,
  };
}

export function runOutcome(counts: Counts, cancelled: boolean): RunOutcome {
  if (cancelled) return "cancelled";
  if (counts.failed > 0) return "failed";
  if (counts.passed > 0) return "passed";
  return "not-verified";
}

/**
 * Process exit code: 0 every executed test passed; 1 a test failed, or nothing was verified (only skipped tests),
 * or (`strict`) any test was skipped; 130 the run was cancelled. Configuration errors (2) happen before a run.
 */
export function exitCode(report: TestReport, strict = false): number {
  switch (report.run.outcome) {
    case "cancelled":
      return 130;
    case "failed":
    case "not-verified":
      return 1;
    case "passed":
      return strict && report.summary.skipped > 0 ? 1 : 0;
  }
}

export interface ReportInput {
  readonly client: ApiClient;
  readonly ctx: RunContext;
  readonly suites: ReadonlyArray<{ readonly id: SuiteId; readonly title: string }>;
  readonly results: readonly TestCaseResult[];
  readonly startedAt: Date;
  readonly finishedAt: Date;
  readonly cancelled: boolean;
  readonly allowProdReads: boolean;
  readonly allowDemoWrites?: boolean;
  readonly contractSource?: "published" | "candidate";
}

function jsonOf(ctx: RunContext, key: string): unknown {
  const ex = ctx.exchanges.find((e) => e.key === key && !e.negative);
  const r = ex?.result;
  return r?.kind === "response" && r.response.ok && r.response.body.kind === "json" ? r.response.body.json : undefined;
}

export function buildReport(input: ReportInput): TestReport {
  const { client, ctx } = input;
  const share = serverTextFilter(ctx);
  const results = input.results.map(share.result);
  const profile = client.connection.profile;
  const contract = client.registry?.contract;
  const counts = countResults(results);
  const identity = parseIdentity(jsonOf(ctx, "op:me"));
  const caps = parseCapabilities(jsonOf(ctx, "op:capabilities"));
  const notes = [
    "SKIPPED means not verified: it is never a success. A run without any PASS is reported as not-verified.",
    "Response bodies are not included: only status, content type, size, timing, request id, API error code, and validation findings.",
    "Text written by the server (error messages, values quoted from a reply) is replaced by [server text]; the local results show it.",
  ];
  if (input.suites.some((s) => s.id === "authentication" || s.id === "environment")) notes.push(`Credential rejection tests: ${REJECTION_NOTE}`);
  if (profile.environment === "prod") notes.push("PROD: only known, implemented read operations are sent, and only with the explicit opt-in; negative tests are not run; no modifying request is ever sent.");
  if (input.cancelled) notes.push("The run was cancelled: tests marked as cancelled did not run, and the results are incomplete.");
  const business = input.suites.some((s) => isWriteSuite(s.id));
  if (business) {
    notes.push(`Business workflow suites: DEMO only; test data is synthetic and carries the run tag ${ctx.tag}. Created resources are listed in "created"; nothing is deleted or reset afterwards (deleted drafts and corrected payments are marked).`);
    notes.push("Expected and actual responses are given as status, error code and the checked facts; response bodies are never included.");
  }
  if (input.contractSource === "candidate") notes.push("The specification is a local CANDIDATE file, not the published contract: a passing run does not make it accepted or released.");

  const report: TestReport = {
    reportType: REPORT_TYPE,
    reportSchemaVersion: REPORT_SCHEMA_VERSION,
    tool: { name: "easyinvoice-api-test-runner", version: RUNNER_VERSION },
    run: {
      startedAt: input.startedAt.toISOString(),
      finishedAt: input.finishedAt.toISOString(),
      durationMs: input.finishedAt.getTime() - input.startedAt.getTime(),
      outcome: runOutcome(counts, input.cancelled),
      complete: !input.cancelled,
      suites: input.suites.map((s) => s.id),
      tag: business ? ctx.tag : undefined,
    },
    target: {
      baseUrl: redactUrl(profile.baseUrl),
      environment: profile.environment,
      allowProdReads: input.allowProdReads,
      allowDemoWrites: input.allowDemoWrites === true,
      apiKey: client.connection.apiKey ? "configured" : "not configured",
    },
    contract: {
      specification: contract?.specificationType ?? "release",
      source: input.contractSource ?? "published",
      revision: contract?.revision,
      apiVersion: contract?.apiVersion,
      releaseStatus: contract?.releaseStatus,
    },
    server: identity || caps
      ? {
          apiVersion: share.token(identity?.api.version ?? caps?.api.version),
          contractRevision: share.token(identity?.api.contract ?? caps?.api.contract),
          environment: identity?.key.environment ?? caps?.environment,
          accessModel: share.token(identity?.key.accessModel ?? caps?.key.accessModel),
          scopes: (identity?.key.scopes ?? caps?.key.scopes ?? []).map((s) => share.token(s)),
          rateLimitPerMinute: caps?.limits.rate.keyPerMinute,
        }
      : null,
    summary: { ...counts, requestsSent: ctx.requestsSent },
    suites: input.suites.map((s) => {
      const tests = results.filter((r) => r.suite === s.id);
      return { id: s.id, title: s.title, durationMs: tests.reduce((n, t) => n + t.durationMs, 0), counts: countResults(tests), tests };
    }),
    created: ctx.created.map(share.created),
    notes,
  };
  // A last pass over every string: nothing key-shaped survives, whatever a server echoed.
  return redactValue(JSON.parse(JSON.stringify(report))) as TestReport;
}

/** The report as written to a file or downloaded: stable, indented JSON. */
export function serializeReport(report: TestReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}
