// The Explorer's JSON interface against a local mock EasyInvoice API: connections, API-key handling, connection
// test, request preparation and execution, every outcome kind, negative testing, the PROD confirmation, history
// and persistence. No real server, no real key.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { AppState, ConnectionView, ExecuteResponse, HistoryEntry, HistorySummary, OverviewView, PrepareResponse, SpecView } from "../src/server/types.ts";
import { explorer, input, type Client } from "./helpers.ts";
import { REPOSITORY_ROOT, startMockApi, type MockApi } from "./mock-api.ts";

let mock: MockApi;
let c: Client;
before(async () => {
  mock = await startMockApi();
});
after(() => mock.close());
beforeEach(async () => {
  mock.requests.length = 0;
  mock.delayMs = 0;
  c = await explorer();
});
afterEach(() => c.ex.close());

async function connection(environment: "demo" | "prod" = "demo", withKey = true, name = `Mock ${environment}`): Promise<ConnectionView> {
  const r = await c.call<ConnectionView>("POST", "/connections", { name, baseUrl: mock.baseUrl, environment });
  assert.equal(r.status, 201, r.text);
  if (withKey) assert.equal((await c.call("PUT", `/connections/${r.body.id}/key`, { apiKey: mock.keys[environment] })).status, 200);
  return r.body;
}

async function send(connectionId: string, patch: Record<string, unknown>, confirm?: (p: PrepareResponse) => string | undefined): Promise<{ prepared: PrepareResponse; entry: HistoryEntry }> {
  const p = await c.call<PrepareResponse>("POST", "/prepare", { connectionId, input: input(patch) });
  assert.equal(p.status, 200, p.text);
  const e = await c.call<ExecuteResponse>("POST", "/execute", { prepareId: p.body.prepareId, execId: crypto.randomUUID(), confirmedFingerprint: confirm?.(p.body) });
  assert.equal(e.status, 200, e.text);
  return { prepared: p.body, entry: e.body.entry };
}

function assertNoKey(text: string): void {
  for (const k of [mock.keys.demo, mock.keys.prod]) {
    assert.ok(!text.includes(k), "a key leaked");
    assert.ok(!text.includes(k.split(".")[1] ?? "§"), "a key secret leaked");
  }
}

describe("connections", () => {
  it("creates, renames, switches and deletes profiles; DEMO is the default", async () => {
    const a = (await c.call<ConnectionView>("POST", "/connections", { name: "First", baseUrl: `${mock.baseUrl}/` })).body;
    assert.equal(a.environment, "demo");
    assert.equal(a.baseUrl, mock.baseUrl);
    const b = await connection("prod", false, "Second");
    let state = (await c.call<AppState>("GET", "/state")).body;
    assert.equal(state.activeConnectionId, a.id, "the first connection becomes active");
    assert.equal((await c.call("POST", `/connections/${b.id}/activate`)).status, 200);
    state = (await c.call<AppState>("GET", "/state")).body;
    assert.equal(state.activeConnectionId, b.id);
    const renamed = await c.call<ConnectionView>("PATCH", `/connections/${a.id}`, { name: "Renamed" });
    assert.equal(renamed.body.name, "Renamed");
    assert.equal((await c.call("PATCH", `/connections/${a.id}`, { name: "second" })).status, 400, "names are unique");
    assert.equal((await c.call("DELETE", `/connections/${b.id}`)).status, 200);
    state = (await c.call<AppState>("GET", "/state")).body;
    assert.deepEqual(state.connections.map((x) => x.name), ["Renamed"]);
    assert.equal(state.activeConnectionId, a.id);
  });

  it("validates server URLs through the Core", async () => {
    for (const baseUrl of ["http://api.example.invalid", "ftp://x.example", "https://user:pw@x.example", "https://x.example/api/v1/demo", "not a url"]) {
      const r = await c.call<{ error: { code: string } }>("POST", "/connections", { name: "x", baseUrl });
      assert.equal(r.status, 400, baseUrl);
    }
  });
});

describe("API keys", () => {
  it("keeps the key in memory only and never returns it", async () => {
    const conn = await connection();
    const state = await c.call<AppState>("GET", "/state");
    const view = state.body.connections[0];
    assert.equal(view?.key.present, true);
    assert.match(view?.key.hint ?? "", /^inv_demo_[a-z0-9]+\.\[REDACTED\]$/);
    assertNoKey(state.text);
    const test = await c.call<OverviewView>("POST", `/connections/${conn.id}/test`);
    assertNoKey(test.text);
    const { entry } = await send(conn.id, { operationId: "me" });
    assertNoKey(JSON.stringify(entry));
    assertNoKey((await c.call("GET", "/history")).text);
    assert.equal(mock.requests.at(-1)?.headers.authorization, `Bearer ${mock.keys.demo}`, "the key is sent to the API");
  });

  it("refuses malformed keys and keys of the other environment, without echoing them", async () => {
    const conn = await connection("demo", false);
    for (const apiKey of ["not-a-key", mock.keys.prod, ""]) {
      const r = await c.call<{ error: { code: string; message: string } }>("PUT", `/connections/${conn.id}/key`, { apiKey });
      assert.equal(r.status, 400);
      assertNoKey(r.text);
    }
  });

  it("forgets the key when the server or environment changes, and on request", async () => {
    const conn = await connection();
    await c.call("PATCH", `/connections/${conn.id}`, { baseUrl: "https://other.example.invalid" });
    let s = (await c.call<AppState>("GET", "/state")).body;
    assert.equal(s.connections[0]?.key.present, false);
    await c.call("PATCH", `/connections/${conn.id}`, { baseUrl: mock.baseUrl });
    await c.call("PUT", `/connections/${conn.id}/key`, { apiKey: mock.keys.demo });
    await c.call("DELETE", `/connections/${conn.id}/key`);
    s = (await c.call<AppState>("GET", "/state")).body;
    assert.equal(s.connections[0]?.key.present, false);
  });

  it("persists profiles without keys; after a restart the key must be entered again", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "explorer-profiles-"));
    try {
      const first = await explorer({ persist: true, dataDir: dir });
      const conn = (await first.call<ConnectionView>("POST", "/connections", { name: "Saved", baseUrl: mock.baseUrl })).body;
      await first.call("PUT", `/connections/${conn.id}/key`, { apiKey: mock.keys.demo });
      await first.call("POST", `/connections/${conn.id}/test`);
      await first.ex.close();
      for (const f of readdirSync(dir)) assertNoKey(readFileSync(path.join(dir, f), "utf8"));
      const second = await explorer({ persist: true, dataDir: dir });
      const s = (await second.call<AppState>("GET", "/state")).body;
      assert.equal(s.connections[0]?.name, "Saved");
      assert.equal(s.connections[0]?.key.present, false);
      assert.equal(s.activeConnectionId, conn.id);
      assert.equal(s.historySize, 0, "history is not persisted");
      await second.ex.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("connection test (Overview)", () => {
  it("sends nothing on startup; the explicit test reads /me and /capabilities through the Core", async () => {
    const conn = await connection();
    assert.equal(mock.requests.length, 0, "nothing is sent without an explicit action");
    assert.equal((await c.call<{ overview: null }>("GET", `/connections/${conn.id}/overview`)).body.overview, null);
    const o = (await c.call<OverviewView>("POST", `/connections/${conn.id}/test`)).body;
    assert.equal(o.ok, true);
    assert.equal(o.identity.value?.company?.name, "Example Trade d.o.o.");
    assert.equal(o.capabilities.value?.limits.rate.keyPerMinute, 60);
    assert.ok(o.capabilities.value?.restrictions.some((r) => r.startsWith("invoices.read")));
    assert.ok(o.lastSuccessAt);
    assert.deepEqual(mock.requests.map((r) => `${r.method} ${r.url}`), ["GET /api/v1/demo/me", "GET /api/v1/demo/capabilities"]);
    const hist = (await c.call<{ entries: HistorySummary[] }>("GET", "/history")).body.entries;
    assert.equal(hist.filter((h) => h.source === "connection-test").length, 2);
  });

  it("reports an authentication failure as such", async () => {
    const conn = await connection("demo", false);
    // A well-formed key the mock does not know.
    await c.call("PUT", `/connections/${conn.id}/key`, { apiKey: `${mock.keys.demo.split(".")[0]}.${"x".repeat(32)}` });
    const o = (await c.call<OverviewView>("POST", `/connections/${conn.id}/test`)).body;
    assert.equal(o.ok, false);
    assert.equal(o.identity.outcome, "auth-failure");
    assert.equal(o.identity.errorCode, "unauthorized");
    assert.equal(o.identity.status, 401);
  });
});

describe("operations and request execution", () => {
  it("lists the operations of the published specifications, with planned ones only in preview", async () => {
    const release = (await c.call<SpecView>("GET", "/spec/release")).body;
    const preview = (await c.call<SpecView>("GET", "/spec/preview")).body;
    const manifest = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "openapi", "manifest.json"), "utf8")) as { operations: { operationId: string; inReleaseSpecification: boolean }[] };
    assert.deepEqual(release.operations.map((o) => o.operationId).sort(), manifest.operations.filter((o) => o.inReleaseSpecification).map((o) => o.operationId).sort());
    assert.ok(release.operations.every((o) => o.status === "available"));
    // The preview adds exactly the planned operations (r21 has none).
    assert.equal(preview.operations.length, release.operations.length + preview.operations.filter((o) => o.status === "planned").length);
    assert.equal(release.contract.revision, "2026-12-18.r21");
  });

  it("executes GET /me: success with contract validation, request id, size and duration", async () => {
    const conn = await connection();
    const { prepared, entry } = await send(conn.id, { operationId: "me" });
    assert.equal(prepared.prepared.url, `${mock.baseUrl}/api/v1/demo/me`);
    assert.equal(prepared.confirmationRequired, false);
    assert.equal(entry.outcome, "success");
    assert.equal(entry.status, 200);
    assert.match(entry.requestId ?? "", /^req_mock_/);
    assert.equal(entry.record.response?.validation.status, "valid");
    assert.ok((entry.record.response?.size ?? 0) > 0);
    assert.equal(typeof entry.durationMs, "number");
  });

  it("shows API error responses, policy refusals, local validation and network failures as distinct outcomes", async () => {
    const conn = await connection();
    // API error (403 with envelope) through a custom URL that no released operation matches.
    let r = await send(conn.id, { method: "GET", customUrl: `${mock.baseUrl}/api/v1/demo/invoices` });
    assert.equal(r.entry.outcome, "api-error");
    assert.equal(r.entry.record.response?.error?.code, "forbidden");
    // Policy refusal: a URL for the other environment.
    r = await send(conn.id, { method: "GET", customUrl: `${mock.baseUrl}/api/v1/prod/me` });
    assert.equal(r.entry.outcome, "policy-refusal");
    assert.equal(r.entry.record.refusal?.code, "environment_mismatch");
    // Local validation: an unknown query parameter on a documented operation.
    r = await send(conn.id, { operationId: "me", query: [{ name: "unexpected", value: "1", enabled: true }] });
    assert.equal(r.entry.outcome, "local-validation");
    assert.equal(r.entry.record.sent, false);
    // Request that cannot be formed: reported as an input error, not executed.
    const bad = await c.call<{ error: { code: string } }>("POST", "/prepare", { connectionId: conn.id, input: input({ method: "POST", customUrl: `${mock.baseUrl}/api/v1/demo/x`, body: { type: "json", text: "{nope", contentType: "application/json" } }) });
    assert.equal(bad.status, 400);
    assert.equal(bad.body.error.code, "invalid_json_body");
    const reserved = await c.call<{ error: { code: string } }>("POST", "/prepare", { connectionId: conn.id, input: input({ operationId: "me", headers: [{ name: "Authorization", value: "Bearer other", enabled: true }] }) });
    assert.equal(reserved.status, 400);
    const before = mock.requests.length;
    // Network failure: nothing listens there.
    const dead = (await c.call<ConnectionView>("POST", "/connections", { name: "Dead", baseUrl: "http://127.0.0.1:9" })).body;
    await c.call("PUT", `/connections/${dead.id}/key`, { apiKey: mock.keys.demo });
    r = await send(dead.id, { operationId: "me" });
    assert.equal(r.entry.outcome, "network-failure");
    assert.equal(r.entry.record.transportError?.code, "network");
    assert.equal(mock.requests.length, before);
  });

  it("refuses a request without a key locally; it is a negative test only when asked", async () => {
    const conn = await connection("demo", false);
    const r = await send(conn.id, { operationId: "me" });
    assert.equal(r.entry.outcome, "policy-refusal");
    assert.equal(r.entry.record.refusal?.code, "missing_api_key");
    assert.equal(mock.requests.length, 0);
  });

  it("cancels a running request", async () => {
    const conn = await connection();
    mock.delayMs = 2000;
    const p = (await c.call<PrepareResponse>("POST", "/prepare", { connectionId: conn.id, input: input({ operationId: "me" }) })).body;
    const execId = crypto.randomUUID();
    const running = c.call<ExecuteResponse>("POST", "/execute", { prepareId: p.prepareId, execId });
    await new Promise((r) => setTimeout(r, 150));
    assert.deepEqual((await c.call("POST", "/cancel", { execId })).body, { cancelled: true });
    const entry = (await running).body.entry;
    assert.equal(entry.outcome, "network-failure");
    assert.equal(entry.record.transportError?.code, "aborted");
  });

  it("is not an open proxy: URLs outside the connection's server are refused and never contacted", async () => {
    const conn = await connection();
    const other = await startMockApi();
    try {
      for (const customUrl of [`${other.baseUrl}/api/v1/demo/me`, "http://example.com/api/v1/demo/me"]) {
        const r = await send(conn.id, { method: "GET", customUrl });
        assert.equal(r.entry.outcome, "policy-refusal", customUrl);
        assert.equal(r.entry.record.refusal?.code, "foreign_origin");
      }
      assert.equal(other.requests.length, 0);
      assert.equal(mock.requests.length, 0);
    } finally {
      await other.close();
    }
  });

  it("uses a prepared request once", async () => {
    const conn = await connection();
    const p = (await c.call<PrepareResponse>("POST", "/prepare", { connectionId: conn.id, input: input({ operationId: "me" }) })).body;
    assert.equal((await c.call("POST", "/execute", { prepareId: p.prepareId, execId: crypto.randomUUID() })).status, 200);
    assert.equal((await c.call("POST", "/execute", { prepareId: p.prepareId, execId: crypto.randomUUID() })).status, 404);
    assert.equal(mock.requests.length, 1);
  });
});

describe("negative testing", () => {
  it("sends invalid JSON, invalid parameters and missing or invalid keys, and reports them", async () => {
    const conn = await connection();
    let r = await send(conn.id, { negative: true, method: "POST", customUrl: `${mock.baseUrl}/api/v1/demo/anything`, body: { type: "json", text: "{nope", contentType: "application/json" } });
    assert.equal(r.entry.outcome, "success");
    assert.equal(mock.requests.at(-1)?.body, "{nope");
    r = await send(conn.id, { negative: true, operationId: "me", query: [{ name: "unexpected", value: "1", enabled: true }] });
    assert.equal(r.entry.record.request.validation.status, "invalid");
    assert.equal(r.entry.record.sent, true);
    r = await send(conn.id, { negative: true, negativeAuth: "missing", operationId: "me" });
    assert.equal(r.entry.outcome, "auth-failure");
    assert.equal(mock.requests.at(-1)?.headers.authorization, undefined);
    r = await send(conn.id, { negative: true, negativeAuth: "environment-mismatch", operationId: "me" });
    // A synthetic key of the other environment is an unknown key: rejected as such.
    assert.equal(r.entry.record.response?.status, 401);
    assert.equal(r.entry.record.response?.error?.code, "unauthorized");
    assert.match(String(mock.requests.at(-1)?.headers.authorization), /^Bearer inv_prod_/);
    assert.ok(r.entry.negative);
  });

  it("negative auth only in negative mode; negative mode cannot bypass the PROD protections", async () => {
    const demo = await connection();
    const ignored = await send(demo.id, { negative: false, negativeAuth: "missing", operationId: "me" });
    assert.equal(mock.requests.at(-1)?.headers.authorization, `Bearer ${mock.keys.demo}`, "negativeAuth is ignored outside negative mode");
    assert.equal(ignored.entry.outcome, "success");
    const prod = await connection("prod", true, "Prod");
    const before = mock.requests.length;
    const r = await send(prod.id, { negative: true, negativeAuth: "missing", operationId: "me" });
    assert.equal(r.entry.outcome, "policy-refusal");
    assert.equal(r.entry.record.refusal?.code, "negative_testing_on_prod");
    assert.equal(mock.requests.length, before);
  });
});

describe("PROD writes", () => {
  const write = (body = "{\"a\":1}") => ({ method: "POST", customUrl: `${mock.baseUrl}/api/v1/prod/test-write`, body: { type: "json", text: body, contentType: "application/json" } });

  it("are sent only with the confirmation of exactly the prepared request", async () => {
    const prod = await connection("prod");
    // No confirmation: refused by the Core, nothing sent.
    let r = await send(prod.id, write());
    assert.equal(r.prepared.confirmationRequired, true);
    assert.equal(r.entry.outcome, "policy-refusal");
    assert.equal(r.entry.record.refusal?.code, "prod_write_confirmation_required");
    // A confirmation of another request (different body, same method and URL) does not count.
    const other = (await c.call<PrepareResponse>("POST", "/prepare", { connectionId: prod.id, input: input(write("{\"a\":2}")) })).body;
    r = await send(prod.id, write(), () => other.prepared.confirmationTarget.fingerprint);
    assert.equal(r.entry.record.refusal?.code, "prod_write_confirmation_required");
    assert.equal(mock.requests.length, 0);
    // The exact request, confirmed: sent once.
    r = await send(prod.id, write(), (p) => p.prepared.confirmationTarget.fingerprint);
    assert.equal(r.entry.outcome, "success");
    assert.equal(mock.requests.length, 1);
    assert.equal(mock.requests[0]?.body, "{\"a\":1}");
  });

  it("reads on PROD need no confirmation; the Explorer never runs in automated mode", async () => {
    const prod = await connection("prod");
    const p = (await c.call<PrepareResponse>("POST", "/prepare", { connectionId: prod.id, input: input({ operationId: "me" }) })).body;
    assert.equal(p.confirmationRequired, false);
    // Extra fields cannot switch the execution mode or add opt-ins.
    const r = await c.call<ExecuteResponse>("POST", "/execute", { prepareId: p.prepareId, execId: crypto.randomUUID(), mode: "automated", context: { mode: "automated", allowProdReads: false } });
    assert.equal(r.body.entry.outcome, "success");
    const w = (await c.call<PrepareResponse>("POST", "/prepare", { connectionId: prod.id, input: input(write()) })).body;
    const r2 = await c.call<ExecuteResponse>("POST", "/execute", { prepareId: w.prepareId, execId: crypto.randomUUID(), mode: "automated", prodWriteConfirmation: w.prepared.confirmationTarget });
    assert.equal(r2.body.entry.record.refusal?.code, "prod_write_confirmation_required");
  });
});

describe("history", () => {
  it("records each execution with its details, keeps binary bodies for explicit download only, and clears", async () => {
    const conn = await connection();
    await send(conn.id, { operationId: "me" });
    const pdf = await send(conn.id, { method: "GET", customUrl: `${mock.baseUrl}/api/v1/demo/invoices/1/pdf` });
    assert.equal(pdf.entry.binaryAvailable, true);
    assert.deepEqual(pdf.entry.record.response?.body, { kind: "binary", size: 25, contentType: "application/pdf", omitted: true });
    const list = (await c.call<{ entries: HistorySummary[] }>("GET", "/history")).body.entries;
    assert.equal(list.length, 2);
    const first = list[1];
    assert.equal(first?.connectionName, "Mock demo");
    assert.equal(first?.environment, "demo");
    assert.equal(first?.method, "GET");
    assert.equal(first?.status, 200);
    assert.ok(first?.requestId && first.at && first.durationMs !== undefined);
    const full = (await c.call<HistoryEntry>("GET", `/history/${first?.id}`)).body;
    assert.equal(full.input?.operationId, "me");
    const dl = await fetch(`${c.origin}/api/history/${pdf.entry.id}/body`, { headers: { "X-Explorer-Session": c.ex.token } });
    assert.equal(dl.status, 200);
    assert.match(dl.headers.get("content-disposition") ?? "", /attachment; filename="response-.*\.pdf"/);
    assert.match(await dl.text(), /^%PDF-1\.7/);
    assert.equal((await c.call("DELETE", "/history")).status, 200);
    assert.equal((await c.call<{ entries: unknown[] }>("GET", "/history")).body.entries.length, 0);
  });

  it("redacts key-shaped values typed into the builder before keeping them", async () => {
    const conn = await connection();
    const r = await send(conn.id, { negative: true, method: "POST", customUrl: `${mock.baseUrl}/api/v1/demo/echo`, body: { type: "raw", text: `token ${mock.keys.demo}`, contentType: "text/plain" } });
    assertNoKey(JSON.stringify(r.entry));
    assertNoKey((await c.call("GET", `/history/${r.entry.id}`)).text);
  });
});
