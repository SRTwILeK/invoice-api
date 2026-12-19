// The execution engine, shared by the CLI and the Explorer: plans the selected suites, runs their tests one after
// another, reports progress as events, honours cancellation and builds the report. It sends nothing itself: every
// request goes through the run context, the Core's client and the Core's policy.

import { redactText, type ApiClient } from "@easyinvoice/api-core";
import { Cancelled, RunContext, Skip, skipReasonFor } from "./context.ts";
import { isWriteSuite, type Counts, type Replay, type ResultCategory, type SuiteId, type TestCaseResult, type TestReport } from "./model.ts";
import type { RequestPacer } from "./pacer.ts";
import { buildReport, countResults, summarizeExchange } from "./report.ts";
import type { CaseOutcome, TestCase } from "./suites/common.ts";
import { SUITE_GROUPS, SUITES } from "./suites/index.ts";

export type RunEvent =
  | { readonly type: "run-start"; readonly startedAt: string; readonly total: number; readonly suites: ReadonlyArray<{ readonly id: SuiteId; readonly title: string; readonly total: number }> }
  | { readonly type: "suite-start"; readonly suite: SuiteId; readonly title: string }
  | { readonly type: "test-start"; readonly suite: SuiteId; readonly suiteTitle: string; readonly id: string; readonly title: string; readonly index: number }
  | { readonly type: "test-end"; readonly result: TestCaseResult; readonly replay: Replay | undefined; readonly counts: Counts }
  | { readonly type: "wait"; readonly ms: number; readonly reason: string }
  | { readonly type: "run-end"; readonly report: TestReport };

export interface RunOptions {
  /** A client with the connection (and its key, if any) and the selected specification. */
  readonly client: ApiClient;
  /** Default: every read-only suite and contract validation (`all`); business suites only when listed. Run in catalog order. */
  readonly suites?: readonly SuiteId[];
  /** Automated PROD reads; without it nothing is sent to PROD. */
  readonly allowProdReads?: boolean;
  /** The business suites may create and change data on DEMO. Without it (and always on PROD) they do not run. */
  readonly allowDemoWrites?: boolean;
  /** The unique tag of the run's test data (default: generated). */
  readonly tag?: string;
  /** Where the specification comes from (reported; default `published`). */
  readonly contractSource?: "published" | "candidate";
  readonly signal?: AbortSignal;
  readonly onEvent?: (event: RunEvent) => void;
  readonly pacer?: RequestPacer;
  readonly reportsPacer?: RequestPacer;
}

export interface RunResult {
  readonly report: TestReport;
  readonly results: readonly TestCaseResult[];
  /** Per test id: the request behind it (memory only). */
  readonly replays: ReadonlyMap<string, Replay>;
}

export async function runTests(options: RunOptions): Promise<RunResult> {
  const { client } = options;
  const registry = client.registry;
  if (!registry) throw new Error("The Test Runner needs a client with a loaded specification.");
  const selected = new Set<SuiteId>(options.suites && options.suites.length > 0 ? options.suites : SUITE_GROUPS.all);
  const emit = options.onEvent ?? (() => {});
  const allowProdReads = options.allowProdReads === true;
  const allowDemoWrites = options.allowDemoWrites === true;
  const ctx = new RunContext({
    client,
    registry,
    allowProdReads,
    allowDemoWrites,
    ...(options.tag ? { tag: options.tag } : {}),
    signal: options.signal,
    ...(options.pacer ? { pacer: options.pacer } : {}),
    ...(options.reportsPacer ? { reportsPacer: options.reportsPacer } : {}),
    onWait: (ms, reason) => emit({ type: "wait", ms, reason }),
  });
  const environment = client.connection.profile.environment;
  const plan = SUITES.filter((s) => selected.has(s.id)).map((s) => ({ suite: s, cases: s.plan({ registry, environment }) }));
  const total = plan.reduce((n, p) => n + p.cases.length, 0);
  const startedAt = new Date();
  emit({ type: "run-start", startedAt: startedAt.toISOString(), total, suites: plan.map((p) => ({ id: p.suite.id, title: p.suite.title, total: p.cases.length })) });

  const results: TestCaseResult[] = [];
  const replays = new Map<string, Replay>();
  let cancelled = false;
  let index = 0;
  // Business suites never run on PROD, and on DEMO only with the opt-in: their tests are recorded, not run.
  const writeBlock: { category: ResultCategory; reason: string } | undefined = environment !== "demo"
    ? { category: "prod-restricted", reason: "Business workflow tests create and change data: they never run against PROD. Nothing was sent." }
    : !allowDemoWrites
      ? { category: "policy-refusal", reason: "Business workflow tests create data on DEMO and need the explicit DEMO write opt-in (--allow-demo-writes, or the checkbox in the Explorer). Nothing was sent." }
      : undefined;
  for (const { suite, cases } of plan) {
    if (!cancelled) emit({ type: "suite-start", suite: suite.id, title: suite.title });
    for (const testCase of cases) {
      index++;
      if (!cancelled && options.signal?.aborted) cancelled = true;
      if (cancelled) {
        results.push(notRun(testCase, suite.id));
        continue;
      }
      if (writeBlock && isWriteSuite(suite.id)) {
        const result = { ...notRun(testCase, suite.id), category: writeBlock.category, skipReason: skipReasonFor(writeBlock.category), reason: writeBlock.reason };
        results.push(result);
        emit({ type: "test-end", result, replay: undefined, counts: countResults(results) });
        continue;
      }
      emit({ type: "test-start", suite: suite.id, suiteTitle: suite.title, id: testCase.id, title: testCase.title, index });
      const { result, replay } = await runCase(ctx, testCase, suite.id);
      if (result.category === "cancelled") cancelled = true;
      results.push(result);
      if (replay) replays.set(result.id, replay);
      emit({ type: "test-end", result, replay, counts: countResults(results) });
    }
  }
  const report = buildReport({ client, ctx, suites: plan.map((p) => p.suite), results, startedAt, finishedAt: new Date(), cancelled, allowProdReads, allowDemoWrites, contractSource: options.contractSource ?? "published" });
  emit({ type: "run-end", report });
  return { report, results, replays };
}

function notRun(testCase: TestCase, suite: SuiteId): TestCaseResult {
  return {
    id: testCase.id, title: testCase.title, suite, status: "SKIPPED", category: "cancelled", skipReason: "not-verifiable",
    reason: "Not run: the run was cancelled.", verification: "none", startedAt: new Date().toISOString(), durationMs: 0,
    expected: undefined, actual: undefined, checks: [], request: undefined, response: undefined, transportError: undefined, refusal: undefined,
  };
}

async function runCase(ctx: RunContext, testCase: TestCase, suite: SuiteId): Promise<{ result: TestCaseResult; replay: Replay | undefined }> {
  ctx.currentTestId = testCase.id;
  const startedAt = new Date();
  const t0 = performance.now();
  let outcome: CaseOutcome;
  try {
    outcome = await testCase.run(ctx);
  } catch (e) {
    if (e instanceof Cancelled || ctx.signal?.aborted) {
      outcome = { status: "SKIPPED", category: "cancelled", reason: "Cancelled while running; the active request was aborted.", verification: "none" };
    } else if (e instanceof Skip) {
      outcome = { status: "SKIPPED", category: e.category, reason: e.message, verification: "none" };
    } else {
      // A defect in a test must not look like an API result: it is a failure of the test itself, said as such.
      outcome = { status: "FAIL", category: "unexpected-response", reason: `The test could not complete: ${e instanceof Error ? e.message : String(e)}`, verification: "none" };
    }
  }
  const durationMs = Math.round(performance.now() - t0);
  const ex = outcome.exchange;
  const summary = ex ? summarizeExchange(ex, testCase.id) : { request: undefined, response: undefined, transportError: undefined, refusal: undefined };
  const result: TestCaseResult = {
    id: testCase.id,
    title: testCase.title,
    suite,
    status: outcome.status,
    category: outcome.category,
    skipReason: outcome.status === "SKIPPED" && outcome.category ? skipReasonFor(outcome.category) : undefined,
    reason: outcome.reason === undefined ? undefined : redactText(outcome.reason),
    verification: outcome.status === "SKIPPED" ? "none" : outcome.verification,
    startedAt: startedAt.toISOString(),
    durationMs,
    expected: outcome.expected,
    actual: outcome.actual === undefined ? undefined : redactText(outcome.actual),
    checks: (outcome.checks ?? []).map((c) => redactText(c)),
    ...summary,
  };
  return { result, replay: ex?.replay };
}
