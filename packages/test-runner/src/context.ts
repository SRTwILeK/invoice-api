// The run context: everything a test case may use. Every request goes through `request()`, which applies the
// runner's own rules on top of the Core's policy (which still decides last):
//
// - automated mode always; the PROD opt-in is passed on, never widened;
// - modifying requests only on DEMO, only from the business suites and only with the DEMO write opt-in; never on
//   PROD (the Core refuses automated PROD writes as well); no negative test on PROD;
// - a write is never retried; idempotency keys are chosen by the test (a replay test reuses one on purpose);
// - each distinct request is sent at most once per run (shared prerequisites are memoised and reused);
// - pacing inside the key's rate limit; a 429 is never repeated; a network failure stops further requests;
// - cancellation aborts the active request and every later one.
//
// A rule that stops a test throws `Skip` (the engine records SKIPPED with its category) or `Cancelled`.

import {
  CoreError,
  parseCapabilities,
  parseIdentity,
  type ApiClient,
  type CapabilitiesSummary,
  type ExecutionContext,
  type ExecutionResult,
  type Identity,
  type NegativeAuth,
  type OperationRegistry,
  type RequestInput,
  type SkipReason,
} from "@easyinvoice/api-core";
import type { CreatedResource, Replay, ResultCategory } from "./model.ts";
import { RequestPacer } from "./pacer.ts";

/** Stops a test as SKIPPED. */
export class Skip extends Error {
  readonly category: ResultCategory;
  constructor(category: ResultCategory, message: string) {
    super(message);
    this.category = category;
  }
}

/** Stops the run: it was cancelled. */
export class Cancelled extends Error {
  constructor() {
    super("The run was cancelled.");
  }
}

/** The Core's skip reason for each SKIPPED category. */
export function skipReasonFor(category: ResultCategory): SkipReason {
  switch (category) {
    case "policy-refusal":
    case "prod-restricted":
      return "refused-by-policy";
    case "missing-prerequisite":
      return "prerequisite-failed";
    case "not-available":
    case "missing-permission":
      return "not-available";
    default:
      return "not-verifiable";
  }
}

/** One request of the run and its outcome, kept for reuse and for the contract suite. */
export interface Exchange {
  readonly key: string;
  /** The test that sent it. */
  readonly testId: string;
  readonly result: ExecutionResult;
  readonly displayUrl: string;
  readonly replay: Replay;
  readonly negative: boolean;
}

export interface PlannedRequest {
  /** Requests with the same key are sent once per run. */
  readonly key: string;
  readonly operationId?: string;
  /** A full URL instead of an operation (only for requests the Core must refuse locally). */
  readonly url?: string;
  /** The method with `url` (default GET). */
  readonly method?: string;
  readonly pathParams?: Readonly<Record<string, string>>;
  /** An array is sent as the parameter's style says (form, comma-separated for explode: false). */
  readonly query?: Readonly<Record<string, string | readonly string[]>>;
  readonly auth?: NegativeAuth;
  /** A JSON body (writes). */
  readonly body?: unknown;
  /** Extra headers, such as the DEMO simulation header. */
  readonly headers?: Readonly<Record<string, string>>;
  /** The Idempotency-Key to send; the Core makes one when the operation requires it and none is given. */
  readonly idempotencyKey?: string;
  /** Send deliberately without a required Idempotency-Key (negative test: the server must refuse it). */
  readonly withoutIdempotencyKey?: boolean;
  /** Path parameters whose values come from existing resources: shown as `{name}` in results and reports. */
  readonly hiddenPathParams?: readonly string[];
}

export interface IdentityCall {
  readonly exchange: Exchange;
  readonly identity: Identity | undefined;
}

export interface CapabilitiesCall {
  readonly exchange: Exchange;
  readonly capabilities: CapabilitiesSummary | undefined;
}

const MAX_RETRY_AFTER_WAIT_S = 30;

/** Operations in the server's `document_issue` rate class: paced by that class's limit as well. */
const ISSUE_CLASS = new Set(["invoiceIssue", "invoiceCreateAndIssue", "invoiceStorno", "invoiceCreditNote"]);

/** Operations in the server's `reports` rate class (per key): the smoke and reports suites together exceed it. */
const REPORTS_CLASS = new Set(["reportSales", "reportVat", "reportReceivables", "reportMarginScheme"]);

export class RunContext {
  readonly client: ApiClient;
  readonly registry: OperationRegistry;
  readonly allowProdReads: boolean;
  /** The business suites may send modifying requests to DEMO. */
  readonly allowDemoWrites: boolean;
  /** The unique tag of this run's test data. */
  readonly tag: string;
  readonly signal: AbortSignal | undefined;
  readonly pacer: RequestPacer;
  /** Paces the `document_issue` rate class (unlimited until the server states a class limit). */
  readonly issuePacer = new RequestPacer({ perMinute: 1_000_000 });
  /** Paces the `reports` rate class (one request below its limit, so that the reports suite fits into a minute). */
  readonly reportsPacer: RequestPacer;
  readonly exchanges: Exchange[] = [];
  readonly created: CreatedResource[] = [];
  /** The test currently running (set by the engine). */
  currentTestId = "";
  readonly #memo = new Map<string, Promise<unknown>>();
  readonly #onWait: (ms: number, reason: string) => void;
  #stopped: Skip | undefined;

  constructor(options: { client: ApiClient; registry: OperationRegistry; allowProdReads: boolean; allowDemoWrites?: boolean; tag?: string; signal: AbortSignal | undefined; pacer?: RequestPacer; reportsPacer?: RequestPacer; onWait?: (ms: number, reason: string) => void }) {
    this.client = options.client;
    this.registry = options.registry;
    this.allowProdReads = options.allowProdReads;
    this.allowDemoWrites = options.allowDemoWrites === true;
    this.tag = options.tag ?? runTag();
    this.signal = options.signal;
    this.pacer = options.pacer ?? new RequestPacer();
    this.reportsPacer = options.reportsPacer ?? new RequestPacer({ perMinute: 1_000_000, share: 0.9 });
    this.#onWait = options.onWait ?? (() => {});
  }

  get environment() {
    return this.client.connection.profile.environment;
  }

  get hasKey(): boolean {
    return this.client.connection.apiKey !== undefined;
  }

  get requestsSent(): number {
    return this.exchanges.filter((e) => e.result.sent).length;
  }

  checkCancelled(): void {
    if (this.signal?.aborted) throw new Cancelled();
  }

  /** Runs `fn` once per key and run; later callers get the same result (or the same Skip). */
  memo<T>(key: string, fn: () => Promise<T>): Promise<T> {
    let p = this.#memo.get(key) as Promise<T> | undefined;
    if (!p) {
      p = fn();
      this.#memo.set(key, p);
    }
    return p;
  }

  /** Sends a request once per run (by key), under the runner's rules and the Core's policy. */
  request(planned: PlannedRequest): Promise<Exchange> {
    return this.memo(`request:${planned.key}`, () => this.#send(planned));
  }

  async #send(planned: PlannedRequest): Promise<Exchange> {
    this.checkCancelled();
    if (this.#stopped) throw this.#stopped;
    const env = this.environment;
    if (env === "prod" && planned.auth !== undefined) {
      throw new Skip("prod-restricted", "Negative tests are never run against PROD.");
    }
    if (env === "prod" && !this.allowProdReads) {
      throw new Skip("prod-restricted", "Automated PROD reads need an explicit opt-in for this run (--allow-prod-reads, or the PROD read opt-in in the Explorer).");
    }
    const negative = planned.auth !== undefined || planned.withoutIdempotencyKey === true;
    const input: RequestInput = planned.url !== undefined
      ? { method: planned.method ?? "GET", url: planned.url, ...(planned.query ? { query: planned.query } : {}), ...(planned.body !== undefined ? { body: { json: planned.body } } : {}) }
      : {
          operationId: planned.operationId ?? "",
          ...(planned.pathParams ? { pathParams: planned.pathParams } : {}),
          ...(planned.query ? { query: planned.query } : {}),
          ...(planned.auth ? { auth: planned.auth } : {}),
          ...(planned.body !== undefined ? { body: { json: planned.body } } : {}),
          ...(planned.headers ? { headers: planned.headers } : {}),
          ...(planned.idempotencyKey !== undefined ? { idempotencyKey: planned.idempotencyKey } : {}),
        };
    let prepared;
    try {
      prepared = this.client.prepare(input, { negative });
    } catch (e) {
      throw new Skip("not-verifiable", e instanceof CoreError ? `The request could not be formed: ${e.message}` : "The request could not be formed.");
    }
    // Modifying requests: DEMO only, business suites only, with the opt-in. (On PROD the Core refuses them as well.)
    if (prepared.write) {
      if (env !== "demo") throw new Skip("prod-restricted", `${prepared.method} is a modifying request; the Test Runner never sends one to PROD.`);
      if (!this.allowDemoWrites) throw new Skip("policy-refusal", `${prepared.method} is a modifying request; it is sent only by the business suites, on DEMO, with the DEMO write opt-in (--allow-demo-writes).`);
    }

    const context: ExecutionContext = { mode: "automated", allowProdReads: this.allowProdReads, ...(negative ? { negative: true } : {}) };
    // A request the Core refuses is not paced: nothing would be sent.
    await this.pacer.acquire(this.signal, this.#onWait).catch(() => {
      throw new Cancelled();
    });
    if (planned.operationId && ISSUE_CLASS.has(planned.operationId)) {
      await this.issuePacer.acquire(this.signal, this.#onWait).catch(() => {
        throw new Cancelled();
      });
    }
    if (planned.operationId && REPORTS_CLASS.has(planned.operationId)) {
      await this.reportsPacer.acquire(this.signal, this.#onWait).catch(() => {
        throw new Cancelled();
      });
    }
    this.checkCancelled();
    const result = await this.client.execute(prepared, context, this.signal ? { signal: this.signal } : {});
    if (this.signal?.aborted) throw new Cancelled();

    const exchange: Exchange = {
      key: planned.key,
      testId: this.currentTestId,
      result,
      displayUrl: displayUrl(prepared.url, this.registry, planned),
      replay: {
        operationId: planned.url === undefined ? planned.operationId : undefined,
        method: prepared.method,
        url: planned.url,
        pathParams: { ...(planned.pathParams ?? {}) },
        query: Object.fromEntries(Object.entries(planned.query ?? {}).map(([k, v]) => [k, typeof v === "string" ? v : v.join(",")])),
        auth: planned.auth,
        ...(planned.body !== undefined ? { body: planned.body } : {}),
        ...(planned.headers ? { headers: { ...planned.headers } } : {}),
      },
      negative,
    };
    this.exchanges.push(exchange);
    this.#afterResponse(result);
    return exchange;
  }

  /** Rate limits and network failures: never retried, and never hammered. */
  #afterResponse(result: ExecutionResult): void {
    if (result.kind === "transport-error" && result.error.code === "network") {
      this.#stopped = new Skip("missing-prerequisite", "The server could not be reached earlier in this run; no further requests are sent.");
    }
    if (result.kind === "response" && result.response.status === 429) {
      const seconds = Number(result.response.headers["retry-after"]);
      if (Number.isFinite(seconds) && seconds >= 0 && seconds <= MAX_RETRY_AFTER_WAIT_S) {
        this.pacer.pauseUntil(Date.now() + seconds * 1000);
      } else {
        this.#stopped = new Skip("rate-limited", "The API rate limit was reached and asked for a long wait; no further requests are sent in this run.");
      }
    }
  }

  // --- shared prerequisites ----------------------------------------------------------------------------------

  /** `GET /me` with the configured key, once per run. */
  me(): Promise<IdentityCall> {
    return this.memo("me", async () => {
      if (!this.hasKey) throw new Skip("not-configured", "No API key is configured for this run.");
      const exchange = await this.request({ key: "op:me", operationId: "me" });
      const r = exchange.result;
      const identity = r.kind === "response" && r.response.ok && r.response.body.kind === "json" ? parseIdentity(r.response.body.json) : undefined;
      return { exchange, identity };
    });
  }

  /** The configured key works: `GET /me` answered 2xx with an identity. Otherwise dependent tests are skipped. */
  async requireAuthenticated(): Promise<IdentityCall & { identity: Identity }> {
    const call = await this.me();
    if (call.identity) return call as IdentityCall & { identity: Identity };
    throw new Skip("missing-prerequisite", `The connection prerequisite failed (GET /me: ${shortOutcome(call.exchange.result)}); tests that need a working key are skipped.`);
  }

  /** `GET /capabilities`, once per run, only after the key worked. */
  capabilities(): Promise<CapabilitiesCall> {
    return this.memo("capabilities", async () => {
      await this.requireAuthenticated();
      const exchange = await this.request({ key: "op:capabilities", operationId: "capabilities" });
      const r = exchange.result;
      const capabilities = r.kind === "response" && r.response.ok && r.response.body.kind === "json" ? parseCapabilities(r.response.body.json) : undefined;
      this.pacer.setPerMinute(capabilities?.limits.rate.keyPerMinute);
      const issueLimit = capabilities?.limits.rate.classes.document_issue;
      if (issueLimit !== undefined && issueLimit > 0) this.issuePacer.setPerMinute(issueLimit);
      this.reportsPacer.setPerMinute(capabilities?.limits.rate.classes.reports);
      return { exchange, capabilities };
    });
  }

  /** Both identity calls worked. */
  async requireReady(): Promise<{ identity: Identity; capabilities: CapabilitiesSummary }> {
    const { identity } = await this.requireAuthenticated();
    const call = await this.capabilities();
    if (!call.capabilities) throw new Skip("missing-prerequisite", `GET /capabilities did not succeed (${shortOutcome(call.exchange.result)}); tests that depend on it are skipped.`);
    return { identity, capabilities: call.capabilities };
  }

  /** Records a resource a business suite created (listed in results and the report). */
  recordCreated(resource: Omit<CreatedResource, "testId">): void {
    if (this.created.some((c) => c.type === resource.type && c.id === resource.id)) return;
    this.created.push({ ...resource, testId: this.currentTestId });
  }

  /** Waits (cancellably) and reports the wait as progress, e.g. for a simulated delay to elapse. */
  async wait(ms: number, reason: string): Promise<void> {
    if (ms <= 0) return;
    this.#onWait(ms, reason);
    await new Promise<void>((resolve, reject) => {
      const t = setTimeout(resolve, ms);
      this.signal?.addEventListener("abort", () => {
        clearTimeout(t);
        reject(new Cancelled());
      }, { once: true });
    });
    this.checkCancelled();
  }

  /** A negative authentication request to `GET /me`, once per mode and run (shared by two suites). */
  negativeMe(auth: NegativeAuth): Promise<Exchange> {
    return this.request({ key: `negative:${auth}`, operationId: "me", auth });
  }
}

/** A unique, sortable, obviously synthetic tag for one run's test data: `atr-<utc time>-<random>`. */
export function runTag(now = new Date()): string {
  const t = now.toISOString().replace(/[-:T]/g, "").slice(0, 14);
  return `atr-${t}-${Math.random().toString(36).slice(2, 6)}`;
}

export function shortOutcome(result: ExecutionResult): string {
  switch (result.kind) {
    case "refused":
      return `refused locally, ${result.refusal.code}`;
    case "invalid-request":
      return "the request is invalid";
    case "transport-error":
      return `${result.error.code}: ${result.error.message}`;
    case "response":
      return `HTTP ${result.response.status}${result.response.error ? ` ${result.response.error.code}` : ""}`;
  }
}

/** The redacted final URL, with values from existing resources replaced by `{name}`. */
function displayUrl(preparedUrl: string, registry: OperationRegistry, planned: PlannedRequest): string {
  const hidden = planned.hiddenPathParams ?? [];
  const op = planned.operationId ? registry.get(planned.operationId) : undefined;
  if (!op || hidden.length === 0) return preparedUrl;
  try {
    const u = new URL(preparedUrl);
    const template = op.pathTemplate;
    const prefix = u.pathname.slice(0, u.pathname.length - fill(template, planned.pathParams ?? {}, []).length);
    return `${u.origin}${prefix}${fill(template, planned.pathParams ?? {}, hidden)}${u.search}`;
  } catch {
    return preparedUrl;
  }
}

function fill(template: string, params: Readonly<Record<string, string>>, hidden: readonly string[]): string {
  return template.replace(/\{([^}]+)\}/g, (_m, name: string) => (hidden.includes(name) ? `{${name}}` : encodeURIComponent(params[name] ?? "")));
}
