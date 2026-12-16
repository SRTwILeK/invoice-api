// The Explorer session: connection profiles, API keys (memory only), prepared requests, executions and history.
// Every request goes through the shared API Core: preparation, validation, the DEMO/PROD policy, transport and
// redaction all happen there. The Explorer only ever executes in manual mode.

import { randomUUID } from "node:crypto";
import {
  ApiClient,
  ApiKey,
  CoreError,
  createConnection,
  getCapabilities,
  getIdentity,
  redactText,
  redactValue,
  resolveProfile,
  toDiagnostic,
  type ExecutionContext,
  type ExecutionResult,
  type IdentityOutcome,
  type OperationRegistry,
  type PreparedRequest,
  type RequestInput,
  type SpecificationType,
} from "@easyinvoice/api-core";
import { generateCode } from "./codegen.ts";
import type { ProfileStore, StoredProfile } from "./profiles.ts";
import type {
  BuilderInput,
  CallSummary,
  CodeSamples,
  ConnectionInput,
  ConnectionView,
  HistoryEntry,
  HistorySummary,
  KeyStatus,
  OutcomeKind,
  OverviewView,
  PrepareResponse,
} from "./types.ts";

export class SessionError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, message: string, status = 400) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

/** API error codes that mean the request was not authenticated as the configured key. */
const AUTH_ERROR_CODES = new Set(["unauthorized", "environment_mismatch", "ip_not_allowed", "integration_disabled", "invalid_api_key", "key_expired", "key_revoked"]);

export function classifyOutcome(result: ExecutionResult): OutcomeKind {
  switch (result.kind) {
    case "refused":
      return "policy-refusal";
    case "invalid-request":
      return "local-validation";
    case "transport-error":
      return "network-failure";
    case "response": {
      const r = result.response;
      if (r.status >= 200 && r.status < 300) return "success";
      if (r.status >= 300 && r.status < 400) return "redirect";
      if (r.status === 401 || (r.error && AUTH_ERROR_CODES.has(r.error.code))) return "auth-failure";
      return "api-error";
    }
  }
}

interface PreparedEntry {
  readonly prepared: PreparedRequest;
  readonly client: ApiClient;
  readonly connectionId: string;
  readonly input: BuilderInput;
  readonly negative: boolean;
  readonly allowPlanned: boolean;
}

interface StoredHistory extends HistoryEntry {
  readonly binary: Uint8Array | undefined;
}

const MAX_PREPARED = 100;
const MAX_HISTORY = 200;
const MAX_BINARY_TOTAL = 64 * 1024 * 1024;

export interface SessionOptions {
  readonly store: ProfileStore;
  readonly specs: Readonly<Record<SpecificationType, OperationRegistry>>;
}

export class Session {
  readonly #store: ProfileStore;
  readonly #specs: Readonly<Record<SpecificationType, OperationRegistry>>;
  #profiles: StoredProfile[];
  #active: string | undefined;
  readonly #keys = new Map<string, ApiKey>();
  readonly #prepared = new Map<string, PreparedEntry>();
  readonly #running = new Map<string, AbortController>();
  #history: StoredHistory[] = [];
  readonly #overview = new Map<string, OverviewView>();
  readonly #lastSuccess = new Map<string, string>();

  constructor(options: SessionOptions) {
    this.#store = options.store;
    this.#specs = options.specs;
    const loaded = this.#store.load();
    this.#profiles = [...loaded.profiles];
    this.#active = loaded.activeConnectionId ?? this.#profiles[0]?.id;
  }

  get persistenceLocation(): string | undefined {
    return this.#store.location;
  }

  get activeConnectionId(): string | undefined {
    return this.#active;
  }

  get historySize(): number {
    return this.#history.length;
  }

  #save(): void {
    this.#store.save({ profiles: this.#profiles, activeConnectionId: this.#active });
  }

  // --- connections ------------------------------------------------------------------------------------------

  #profile(id: string): StoredProfile {
    const p = this.#profiles.find((x) => x.id === id);
    if (!p) throw new SessionError("unknown_connection", "No such connection.", 404);
    return p;
  }

  #keyStatus(id: string): KeyStatus {
    const k = this.#keys.get(id);
    return { present: k !== undefined, hint: k?.hint, environment: k?.environment, companyId: k?.companyId };
  }

  connections(): ConnectionView[] {
    return this.#profiles.map((p) => {
      const o = this.#overview.get(p.id);
      return { ...p, key: this.#keyStatus(p.id), lastCheck: o ? { checkedAt: o.checkedAt, ok: o.ok } : undefined };
    });
  }

  #validated(input: ConnectionInput, id: string): StoredProfile {
    if (typeof input !== "object" || input === null) throw new SessionError("invalid_connection", "Connection details are missing.");
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (name === "" || name.length > 80) throw new SessionError("invalid_connection", "A connection needs a name of at most 80 characters.");
    if (this.#profiles.some((p) => p.id !== id && p.name.toLowerCase() === name.toLowerCase())) {
      throw new SessionError("invalid_connection", `A connection named "${name}" already exists.`);
    }
    try {
      const resolved = resolveProfile({ name, baseUrl: String(input.baseUrl ?? "").trim(), environment: input.environment ?? "demo", timeoutMs: input.timeoutMs ?? 30_000 });
      return { id, name: resolved.name, baseUrl: resolved.baseUrl, environment: resolved.environment, timeoutMs: resolved.timeoutMs };
    } catch (e) {
      if (e instanceof CoreError) throw new SessionError(e.code, e.message);
      throw e;
    }
  }

  createConnection(input: ConnectionInput): ConnectionView {
    const profile = this.#validated(input, randomUUID());
    this.#profiles.push(profile);
    if (!this.#active) this.#active = profile.id;
    this.#save();
    return this.connections().find((c) => c.id === profile.id) as ConnectionView;
  }

  updateConnection(id: string, input: ConnectionInput): ConnectionView {
    const old = this.#profile(id);
    const next = this.#validated({ ...old, ...input }, id);
    // A key belongs to one server and one environment: it is dropped when either changes.
    if (next.baseUrl !== old.baseUrl || next.environment !== old.environment) {
      this.#keys.delete(id);
      this.#overview.delete(id);
    }
    this.#profiles = this.#profiles.map((p) => (p.id === id ? next : p));
    this.#forgetPrepared(id);
    this.#save();
    return this.connections().find((c) => c.id === id) as ConnectionView;
  }

  deleteConnection(id: string): void {
    this.#profile(id);
    this.#profiles = this.#profiles.filter((p) => p.id !== id);
    this.#keys.delete(id);
    this.#overview.delete(id);
    this.#forgetPrepared(id);
    if (this.#active === id) this.#active = this.#profiles[0]?.id;
    this.#save();
  }

  activate(id: string): void {
    this.#profile(id);
    this.#active = id;
    this.#save();
  }

  setKey(id: string, key: unknown): KeyStatus {
    const profile = this.#profile(id);
    if (typeof key !== "string" || key.trim() === "") throw new SessionError("invalid_api_key_format", "Enter an API key.");
    try {
      const apiKey = ApiKey.from(key);
      createConnection({ name: profile.name, baseUrl: profile.baseUrl, environment: profile.environment }, apiKey);
      this.#keys.set(id, apiKey);
    } catch (e) {
      // Core messages never contain the key.
      if (e instanceof CoreError) throw new SessionError(e.code, e.message);
      throw new SessionError("invalid_api_key_format", "The API key could not be used.");
    }
    this.#overview.delete(id);
    this.#forgetPrepared(id);
    return this.#keyStatus(id);
  }

  clearKey(id: string): KeyStatus {
    this.#profile(id);
    this.#keys.delete(id);
    this.#overview.delete(id);
    this.#forgetPrepared(id);
    return this.#keyStatus(id);
  }

  #client(id: string, spec: SpecificationType): ApiClient {
    const p = this.#profile(id);
    const registry = this.#specs[spec];
    if (!registry) throw new SessionError("unknown_specification", "Unknown specification.");
    const connection = createConnection({ name: p.name, baseUrl: p.baseUrl, environment: p.environment, timeoutMs: p.timeoutMs }, this.#keys.get(id));
    return new ApiClient(connection, { registry });
  }

  #forgetPrepared(connectionId: string): void {
    for (const [k, v] of this.#prepared) if (v.connectionId === connectionId) this.#prepared.delete(k);
  }

  // --- prepare / execute ------------------------------------------------------------------------------------

  prepare(connectionId: string, input: BuilderInput): PrepareResponse {
    if (typeof input !== "object" || input === null) throw new SessionError("invalid_request_input", "The request is missing.");
    const spec: SpecificationType = input.spec === "preview" ? "preview" : "release";
    const client = this.#client(connectionId, spec);
    const negative = input.negative === true;
    const request = toRequestInput(input, negative);
    let prepared: PreparedRequest;
    try {
      prepared = client.prepare(request, { negative });
    } catch (e) {
      if (e instanceof CoreError) throw new SessionError(e.code, e.message);
      throw e;
    }
    const prepareId = randomUUID();
    this.#prepared.set(prepareId, { prepared, client, connectionId, input: redactInput(input), negative, allowPlanned: input.allowPlanned === true });
    while (this.#prepared.size > MAX_PREPARED) this.#prepared.delete(this.#prepared.keys().next().value as string);
    return { prepareId, prepared, confirmationRequired: prepared.write && prepared.environment === "prod" };
  }

  code(prepareId: string): CodeSamples {
    const entry = this.#prepared.get(prepareId);
    if (!entry) throw new SessionError("unknown_prepared_request", "The prepared request has expired; prepare it again.", 404);
    return generateCode(entry.prepared);
  }

  async execute(prepareId: string, execId: string, confirmedFingerprint: string | undefined): Promise<HistoryEntry> {
    const entry = this.#prepared.get(prepareId);
    if (!entry) throw new SessionError("unknown_prepared_request", "The prepared request has expired or the connection changed; prepare it again.", 404);
    if (typeof execId !== "string" || execId === "" || this.#running.has(execId)) throw new SessionError("invalid_exec_id", "Invalid execution id.");
    const { prepared } = entry;
    // The Explorer is a person sending one request: always manual mode. A PROD write carries the confirmation
    // only when the developer confirmed exactly this request (the fingerprint shown in the dialog); the Core
    // checks it again against what is actually sent.
    const context: ExecutionContext = {
      mode: "manual",
      negative: entry.negative,
      allowPlanned: entry.allowPlanned,
      ...(confirmedFingerprint !== undefined && confirmedFingerprint === prepared.confirmationTarget.fingerprint
        ? { prodWriteConfirmation: prepared.confirmationTarget }
        : {}),
    };
    const controller = new AbortController();
    this.#running.set(execId, controller);
    let result: ExecutionResult;
    try {
      result = await entry.client.execute(prepared, context, { signal: controller.signal });
    } finally {
      this.#running.delete(execId);
    }
    // A prepared request is used once; sending again prepares again (and, on PROD, confirms again).
    this.#prepared.delete(prepareId);
    return this.#record("explorer", entry.connectionId, result, entry.input);
  }

  cancel(execId: string): boolean {
    const c = this.#running.get(execId);
    if (!c) return false;
    c.abort();
    return true;
  }

  #record(source: HistoryEntry["source"], connectionId: string, result: ExecutionResult, input: BuilderInput | undefined): StoredHistory {
    const profile = this.#profile(connectionId);
    const record = toDiagnostic(result, { maxBodyChars: 2 * 1024 * 1024 });
    const response = result.kind === "response" ? result.response : undefined;
    const binary = response?.body.kind === "binary" ? response.body.bytes : undefined;
    const entry: StoredHistory = {
      id: randomUUID(),
      at: new Date().toISOString(),
      source,
      connectionId,
      connectionName: profile.name,
      environment: result.request.environment,
      method: result.request.method,
      url: result.request.url,
      operationId: result.request.operationId,
      outcome: classifyOutcome(result),
      status: response?.status ?? (result.kind === "transport-error" ? result.status : undefined),
      durationMs: response?.durationMs ?? (result.kind === "transport-error" ? result.durationMs : undefined),
      requestId: response?.requestId,
      negative: result.request.negative,
      input,
      record,
      binaryAvailable: binary !== undefined,
      binary,
    };
    this.#history.unshift(entry);
    this.#history = this.#history.slice(0, MAX_HISTORY);
    // Bound the memory held by binary bodies kept for download.
    let total = 0;
    this.#history = this.#history.map((h) => {
      if (!h.binary) return h;
      total += h.binary.byteLength;
      return total > MAX_BINARY_TOTAL ? { ...h, binary: undefined, binaryAvailable: false } : h;
    });
    return entry;
  }

  // --- history ----------------------------------------------------------------------------------------------

  history(): HistorySummary[] {
    return this.#history.map(({ input: _i, record: _r, binary: _b, binaryAvailable: _a, ...summary }) => summary);
  }

  historyEntry(id: string): HistoryEntry {
    const h = this.#history.find((x) => x.id === id);
    if (!h) throw new SessionError("unknown_history_entry", "No such history entry.", 404);
    const { binary: _b, ...entry } = h;
    return entry;
  }

  historyBody(id: string): { bytes: Uint8Array; contentType: string | undefined } {
    const h = this.#history.find((x) => x.id === id);
    if (!h?.binary) throw new SessionError("no_binary_body", "This entry has no downloadable binary body.", 404);
    return { bytes: h.binary, contentType: h.record.response?.contentType };
  }

  clearHistory(): void {
    this.#history = [];
  }

  // --- overview ---------------------------------------------------------------------------------------------

  overview(id: string): OverviewView | undefined {
    this.#profile(id);
    return this.#overview.get(id);
  }

  /** The explicit connection test: GET /me and GET /capabilities, manual mode, through the Core. */
  async testConnection(id: string): Promise<OverviewView> {
    const profile = this.#profile(id);
    const client = this.#client(id, "release");
    const context: ExecutionContext = { mode: "manual" };
    const identity = this.#summarize(id, await getIdentity(client, context));
    const capabilities = this.#summarize(id, await getCapabilities(client, context));
    const checkedAt = new Date().toISOString();
    const ok = identity.kind === "ok" && capabilities.kind === "ok";
    if (ok) this.#lastSuccess.set(id, checkedAt);
    const view: OverviewView = {
      connectionId: id,
      connectionName: profile.name,
      baseUrl: profile.baseUrl,
      environment: profile.environment,
      checkedAt,
      ok,
      key: this.#keyStatus(id),
      identity,
      capabilities,
      lastSuccessAt: this.#lastSuccess.get(id),
    };
    this.#overview.set(id, view);
    return view;
  }

  #summarize<T>(connectionId: string, outcome: IdentityOutcome<T>): CallSummary<T> {
    const entry = this.#record("connection-test", connectionId, outcome.result, undefined);
    const response = outcome.result.kind === "response" ? outcome.result.response : undefined;
    return {
      kind: outcome.kind,
      value: outcome.kind === "ok" ? outcome.value : undefined,
      status: response?.status,
      errorCode: outcome.kind === "api-error" ? outcome.error?.code : outcome.result.kind === "refused" ? outcome.result.refusal.code : outcome.result.kind === "transport-error" ? outcome.result.error.code : undefined,
      message: outcome.kind === "api-error" ? outcome.error?.message : outcome.kind === "failed" ? outcome.reason : undefined,
      requestId: response?.requestId,
      durationMs: entry.durationMs,
      historyId: entry.id,
      outcome: entry.outcome,
    };
  }
}

/** The builder's form as a Core request. Disabled rows are left out; JSON text is parsed here. */
export function toRequestInput(input: BuilderInput, negative: boolean): RequestInput {
  const rows = (list: BuilderInput["query"] | undefined) =>
    (Array.isArray(list) ? list : []).filter((r) => r && r.enabled !== false && typeof r.name === "string" && r.name.trim() !== "");
  const query: Record<string, string | string[]> = {};
  for (const r of rows(input.query)) {
    const name = r.name.trim();
    const value = String(r.value ?? "");
    const existing = query[name];
    query[name] = existing === undefined ? value : Array.isArray(existing) ? [...existing, value] : [existing, value];
  }
  const headers: Record<string, string> = {};
  for (const r of rows(input.headers)) headers[r.name.trim()] = String(r.value ?? "");

  let body: RequestInput["body"];
  const b = input.body;
  if (b && b.type === "json" && b.text.trim() !== "") {
    try {
      body = { json: JSON.parse(b.text) };
    } catch (e) {
      if (!negative) throw new SessionError("invalid_json_body", `The JSON body does not parse: ${(e as Error).message}. Fix it, or use negative testing mode to send it as it is.`);
      body = { raw: b.text, contentType: "application/json" };
    }
  } else if (b && b.type === "raw") {
    body = { raw: b.text, contentType: b.contentType.trim() || "text/plain" };
  }

  const pathParams: Record<string, string> = {};
  for (const [k, v] of Object.entries(input.pathParams ?? {})) if (typeof v === "string" && v !== "") pathParams[k] = v;

  const common = {
    query,
    headers,
    ...(body ? { body } : {}),
    ...(typeof input.idempotencyKey === "string" && input.idempotencyKey.trim() !== "" ? { idempotencyKey: input.idempotencyKey.trim() } : {}),
    ...(negative && input.negativeAuth && input.negativeAuth !== "none" ? { auth: input.negativeAuth } : {}),
  };
  if (input.customUrl !== undefined && input.customUrl.trim() !== "") {
    return { method: input.method, url: input.customUrl.trim(), ...common };
  }
  if (input.operationId) return { operationId: input.operationId, pathParams, ...common };
  throw new SessionError("invalid_request_input", "Choose an operation or enter a URL.");
}

/** The builder input as kept in history: every string redacted (an API key pasted into a field never survives). */
export function redactInput(input: BuilderInput): BuilderInput {
  const value = redactValue(JSON.parse(JSON.stringify(input))) as BuilderInput;
  return { ...value, body: { ...value.body, text: redactText(input.body?.text ?? "") } };
}
