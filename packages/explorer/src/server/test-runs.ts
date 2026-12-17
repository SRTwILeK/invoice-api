// Test runs started from the Explorer. The shared Test Runner engine does the work (the same as the CLI): this
// class starts one run at a time for a connection, keeps its live progress for the UI to poll, keeps the current
// and a few recent runs in memory for the session, and serves the same JSON report the CLI writes. Nothing is
// persisted; nothing runs without the developer pressing Run; nothing is ever sent again automatically.

import { randomUUID } from "node:crypto";
import type { OperationRegistry, SpecificationType } from "@easyinvoice/api-core";
import { isSuiteId, isWriteSuite, listSuites, runTag, runTests, serializeReport, SUITE_IDS, type Replay, type SuiteId, type SuiteInfo, type TestReport } from "@easyinvoice/api-test-runner";
import { SessionError, type Session } from "./session.ts";
import type { BuilderInput, TestRunResult, TestRunSpec, TestRunStart, TestRunSummary, TestRunView } from "./types.ts";

const MAX_RUNS = 5;

interface RunState {
  view: Omit<TestRunView, "elapsedMs" | "results">;
  results: TestRunResult[];
  controller: AbortController;
  started: number;
  report: TestReport | undefined;
}

/**
 * The request behind a result, as a Request Builder form. Loading it never sends anything; a write loaded this way
 * is sent only when the developer sends it, with a new idempotency key (a replay is never automatic).
 */
export function builderFromReplay(replay: Replay, spec: SpecificationType): BuilderInput {
  return {
    spec,
    operationId: replay.operationId,
    method: replay.method,
    customUrl: replay.url,
    pathParams: { ...replay.pathParams },
    query: Object.entries(replay.query).map(([name, value]) => ({ name, value, enabled: true })),
    headers: Object.entries(replay.headers ?? {}).map(([name, value]) => ({ name, value, enabled: true })),
    body: replay.body === undefined ? { type: "none", text: "", contentType: "application/json" } : { type: "json", text: JSON.stringify(replay.body, null, 2), contentType: "application/json" },
    idempotencyKey: "",
    negative: replay.auth !== undefined,
    negativeAuth: replay.auth ?? "none",
    allowPlanned: false,
  };
}

export class TestRuns {
  readonly #session: Session;
  readonly #registries: Readonly<Record<SpecificationType, OperationRegistry>>;
  readonly #candidate: OperationRegistry | undefined;
  #runs: RunState[] = [];

  constructor(session: Session, registries: Readonly<Record<SpecificationType, OperationRegistry>>, candidate?: OperationRegistry) {
    this.#session = session;
    this.#registries = registries;
    this.#candidate = candidate;
  }

  #registry(spec: string): { spec: TestRunSpec; registry: OperationRegistry } {
    if (spec === "candidate") {
      if (!this.#candidate) throw new SessionError("no_candidate_specification", "No candidate specification was loaded: start the Explorer with --candidate-spec <file>.");
      return { spec, registry: this.#candidate };
    }
    const s: SpecificationType = spec === "preview" ? "preview" : "release";
    return { spec: s, registry: this.#registries[s] };
  }

  suites(spec: string, environment: string): SuiteInfo[] {
    return listSuites(this.#registry(spec).registry, environment === "prod" ? "prod" : "demo");
  }

  async start(input: TestRunStart): Promise<TestRunView> {
    if (typeof input !== "object" || input === null) throw new SessionError("invalid_test_run", "The test run settings are missing.");
    if (this.#runs.some((r) => r.view.status === "running")) throw new SessionError("test_run_in_progress", "A test run is already in progress. Wait for it or cancel it.", 409);
    const { spec, registry } = this.#registry(String(input.spec));
    const requested = Array.isArray(input.suites) ? input.suites.filter((s): s is SuiteId => typeof s === "string" && isSuiteId(s)) : [];
    if (requested.length === 0) throw new SessionError("no_suites_selected", "Select at least one test suite.");
    const suites = SUITE_IDS.filter((s) => requested.includes(s));
    const { client, connection } = await this.#session.automatedClient(String(input.connectionId ?? ""), spec === "candidate" ? "preview" : spec, registry);
    const allowProdReads = input.allowProdReads === true;
    if (connection.environment === "prod" && !allowProdReads) {
      throw new SessionError("prod_opt_in_required", "This is a PROD connection: automated tests run there only with the explicit PROD read opt-in, and only read-only operations are sent.");
    }
    // Business suites: DEMO only, and only with the explicit DEMO write opt-in (the engine and the Core enforce it again).
    const writes = suites.some((s) => isWriteSuite(s));
    const allowDemoWrites = input.allowDemoWrites === true;
    if (writes && connection.environment !== "demo") throw new SessionError("business_suites_demo_only", "The business workflow suites create and change data: they never run against PROD.");
    if (writes && !allowDemoWrites) throw new SessionError("demo_write_opt_in_required", "The business workflow suites create data on DEMO: confirm the DEMO write opt-in to run them.");
    if (allowDemoWrites && connection.environment !== "demo") throw new SessionError("business_suites_demo_only", "The DEMO write opt-in applies to DEMO connections only.");
    const tag = writes ? runTag() : undefined;

    const plan = this.suites(spec, connection.environment).filter((s) => suites.includes(s.id));
    const controller = new AbortController();
    const state: RunState = {
      view: {
        id: randomUUID(),
        status: "running",
        startedAt: new Date().toISOString(),
        connectionId: connection.id,
        connectionName: connection.name,
        environment: connection.environment,
        baseUrl: connection.baseUrl,
        spec,
        contractRevision: client.registry?.contract.revision,
        suites: plan.map((s) => ({ id: s.id, title: s.title, total: s.tests.length })),
        allowProdReads,
        allowDemoWrites,
        tag,
        created: [],
        keyHint: client.connection.apiKey?.hint,
        finishedAt: undefined,
        total: plan.reduce((n, s) => n + s.tests.length, 0),
        counts: { total: 0, passed: 0, failed: 0, skipped: 0 },
        outcome: undefined,
        current: undefined,
        waiting: undefined,
        error: undefined,
      },
      results: [],
      controller,
      started: performance.now(),
      report: undefined,
    };
    this.#runs.unshift(state);
    this.#trim();

    // Runs in the background; the UI polls get(id).
    void runTests({
      client,
      suites,
      allowProdReads,
      allowDemoWrites,
      ...(tag ? { tag } : {}),
      contractSource: spec === "candidate" ? "candidate" : "published",
      signal: controller.signal,
      onEvent: (e) => {
        if (e.type === "test-start") state.view = { ...state.view, current: { suite: e.suite, suiteTitle: e.suiteTitle, testId: e.id, title: e.title, index: e.index }, waiting: undefined };
        else if (e.type === "wait") state.view = { ...state.view, waiting: `Waiting ${Math.ceil(e.ms / 1000)} s: ${e.reason}` };
        else if (e.type === "test-end") {
          // The Request Builder loads published specifications only: no builder link for a candidate run.
          state.results.push({ ...e.result, builder: e.replay && spec !== "candidate" ? builderFromReplay(e.replay, spec) : undefined });
          state.view = { ...state.view, counts: e.counts, waiting: undefined };
        }
      },
    })
      .then(({ report, results }) => {
        // Tests skipped after a cancellation are added at the end, without events.
        for (const r of results.slice(state.results.length)) state.results.push({ ...r, builder: undefined });
        state.report = report;
        state.view = { ...state.view, created: report.created, status: report.run.outcome === "cancelled" ? "cancelled" : "finished", outcome: report.run.outcome, counts: { total: report.summary.total, passed: report.summary.passed, failed: report.summary.failed, skipped: report.summary.skipped }, finishedAt: report.run.finishedAt, current: undefined, waiting: undefined };
      })
      .catch((e: unknown) => {
        state.view = { ...state.view, status: "error", error: e instanceof Error ? e.message : String(e), finishedAt: new Date().toISOString(), current: undefined, waiting: undefined };
      });
    return this.get(state.view.id);
  }

  #state(id: string): RunState {
    const r = this.#runs.find((x) => x.view.id === id);
    if (!r) throw new SessionError("unknown_test_run", "No such test run (results are kept for this session only).", 404);
    return r;
  }

  get(id: string): TestRunView {
    const r = this.#state(id);
    const end = r.view.finishedAt ? Date.parse(r.view.finishedAt) : Date.now();
    return { ...r.view, elapsedMs: Math.max(0, end - Date.parse(r.view.startedAt)), results: r.results };
  }

  list(): TestRunSummary[] {
    return this.#runs.map(({ view: v }) => ({ id: v.id, status: v.status, startedAt: v.startedAt, connectionName: v.connectionName, environment: v.environment, counts: v.counts, outcome: v.outcome }));
  }

  cancel(id: string): TestRunView {
    const r = this.#state(id);
    if (r.view.status === "running") r.controller.abort();
    return this.get(id);
  }

  /** The JSON report, exactly as the CLI writes it. Only for a run that has ended. */
  report(id: string): string {
    const r = this.#state(id);
    if (!r.report) throw new SessionError("test_run_not_finished", "The report is available when the run has ended.", 409);
    return serializeReport(r.report);
  }

  /** Discards every ended run; a running one is kept. */
  clear(): void {
    this.#runs = this.#runs.filter((r) => r.view.status === "running");
  }

  #trim(): void {
    while (this.#runs.length > MAX_RUNS) {
      const i = this.#runs.map((r) => r.view.status).lastIndexOf("finished");
      this.#runs.splice(i >= 0 ? i : this.#runs.length - 1, 1);
    }
  }
}
