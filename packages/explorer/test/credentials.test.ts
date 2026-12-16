// Remembered API keys: saving in the credential store, restoring after a restart, session-only keys, replacing,
// removing, renaming, deleting, changing the server or the environment, an unavailable store, redaction and
// several profiles with different keys. A mock credential store and mock EasyInvoice servers only; synthetic keys.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import type { ExplorerOptions } from "../src/server/app.ts";
import { unavailableCredentialStore } from "../src/server/credentials.ts";
import type { AppState, ConnectionView, KeyChangeResult, OverviewView } from "../src/server/types.ts";
import { explorer, input, type Client } from "./helpers.ts";
import { startMockApi, syntheticKey, type MockApi } from "./mock-api.ts";
import { MockCredentialStore } from "./mock-credentials.ts";

let mock: MockApi;
let mock2: MockApi;
before(async () => {
  mock = await startMockApi();
  mock2 = await startMockApi();
});
after(async () => {
  await mock.close();
  await mock2.close();
});

let dir: string;
let store: MockCredentialStore;
let logs: string[];
const open: Client[] = [];

beforeEach(() => {
  dir = mkdtempSync(path.join(os.tmpdir(), "explorer-credentials-"));
  store = new MockCredentialStore();
  logs = [];
  mock.requests.length = 0;
  mock2.requests.length = 0;
});
afterEach(async () => {
  for (const c of open.splice(0)) await c.ex.close();
  rmSync(dir, { recursive: true, force: true });
});

/** An Explorer with saved profiles in `dir` and the mock credential store; a second call is a restart. */
async function start(options: ExplorerOptions = {}): Promise<Client> {
  const c = await explorer({ persist: true, dataDir: dir, credentials: store, log: (l) => logs.push(l), ...options });
  open.push(c);
  return c;
}

async function restart(c: Client, options: ExplorerOptions = {}): Promise<Client> {
  await c.ex.close();
  open.splice(open.indexOf(c), 1);
  return start(options);
}

async function create(c: Client, name = "Saved", baseUrl = mock.baseUrl, environment: "demo" | "prod" = "demo"): Promise<ConnectionView> {
  const r = await c.call<ConnectionView>("POST", "/connections", { name, baseUrl, environment });
  assert.equal(r.status, 201, r.text);
  return r.body;
}

async function setKey(c: Client, id: string, apiKey: string, remember: boolean): Promise<KeyChangeResult> {
  const r = await c.call<KeyChangeResult>("PUT", `/connections/${id}/key`, { apiKey, remember });
  assert.equal(r.status, 200, r.text);
  return r.body;
}

async function state(c: Client): Promise<AppState> {
  return (await c.call<AppState>("GET", "/state")).body;
}

async function test(c: Client, id: string): Promise<{ status: number; body: OverviewView & { error?: { code: string; message: string } }; text: string }> {
  return c.call("POST", `/connections/${id}/test`);
}

function keyOf(c: AppState, id: string): ConnectionView["key"] {
  const conn = c.connections.find((x) => x.id === id);
  assert.ok(conn, "connection exists");
  return conn.key;
}

function lastAuth(m: MockApi): string | undefined {
  return m.requests.at(-1)?.headers.authorization;
}

function secretOf(key: string): string {
  return key.split(".")[1] as string;
}

/** No key secret in any file of the data folder, in any log line, or in a given text. */
function assertNoSecret(keys: string[], ...texts: string[]): void {
  const files = readdirSync(dir).map((f) => readFileSync(path.join(dir, f), "utf8"));
  for (const k of keys) for (const t of [...files, ...logs, ...texts]) assert.ok(!t.includes(secretOf(k)), "a key secret leaked");
}

describe("remembered API keys", () => {
  it("saves a key in the credential store, bound to the profile, server and environment; the profile file holds only a marker", async () => {
    const c = await start();
    assert.deepEqual((await state(c)).credentialStorage, { available: true, name: "Mock credential store" });
    const conn = await create(c);
    const r = await setKey(c, conn.id, mock.keys.demo, true);
    assert.equal(r.storage, "device");
    assert.equal(r.present, true);
    assert.equal(r.warning, undefined);
    const saved = JSON.parse(store.entries.get(conn.id) ?? "{}");
    assert.deepEqual(saved, { v: 1, profileId: conn.id, baseUrl: mock.baseUrl, environment: "demo", apiKey: mock.keys.demo });
    const file = JSON.parse(readFileSync(path.join(dir, "connections.json"), "utf8"));
    assert.equal(file.profiles[0].keySaved, true);
    assertNoSecret([mock.keys.demo], JSON.stringify(r), JSON.stringify(await state(c)));
  });

  it("restores the key after a restart without asking again, without reading it or connecting at start", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    c = await restart(c);
    store.calls.length = 0;
    mock.requests.length = 0;
    const s = await state(c);
    assert.deepEqual(keyOf(s, conn.id), { present: true, storage: "device", loaded: false });
    assert.equal(mock.requests.length, 0, "a saved key does not make the Explorer connect");
    assert.deepEqual(store.calls, [], "the key is read only when needed");

    const t = await test(c, conn.id);
    assert.equal(t.status, 200, t.text);
    assert.equal(t.body.ok, true);
    assert.equal(lastAuth(mock), `Bearer ${mock.keys.demo}`);
    assert.deepEqual(store.calls, [`get:${conn.id}`]);
    const after = keyOf(await state(c), conn.id);
    assert.equal(after.loaded, true);
    assert.match(after.hint ?? "", /^inv_demo_a1b2c3d4e5\./);
    assertNoSecret([mock.keys.demo], t.text, JSON.stringify(await state(c)));
  });

  it("a saved key also works for a request right after a restart", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    c = await restart(c);
    const p = await c.call<{ prepareId: string }>("POST", "/prepare", { connectionId: conn.id, input: input({ operationId: "me" }) });
    assert.equal(p.status, 200, p.text);
    const e = await c.call<{ entry: { outcome: string } }>("POST", "/execute", { prepareId: p.body.prepareId, execId: crypto.randomUUID() });
    assert.equal(e.body.entry.outcome, "success", e.text);
    assert.equal(lastAuth(mock), `Bearer ${mock.keys.demo}`);
  });

  it("session-only keys are not saved and are gone after a restart", async () => {
    let c = await start();
    const conn = await create(c);
    const r = await setKey(c, conn.id, mock.keys.demo, false);
    assert.equal(r.storage, "session");
    assert.equal(store.entries.size, 0);
    assert.ok(!store.calls.some((x) => x.startsWith("set:")));
    assert.equal((await test(c, conn.id)).body.ok, true);
    c = await restart(c);
    assert.equal(keyOf(await state(c), conn.id).present, false);
  });

  it("replaces a saved key; choosing session-only for a new key removes the saved one", async () => {
    const other = syntheticKey("demo");
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, other, true);
    await setKey(c, conn.id, mock.keys.demo, true);
    assert.equal(JSON.parse(store.entries.get(conn.id) ?? "{}").apiKey, mock.keys.demo);
    c = await restart(c);
    assert.equal((await test(c, conn.id)).body.ok, true);
    assert.equal(lastAuth(mock), `Bearer ${mock.keys.demo}`);

    const r = await setKey(c, conn.id, other, false);
    assert.equal(r.storage, "session");
    assert.equal(store.entries.has(conn.id), false, "the earlier saved key cannot come back after a restart");
    c = await restart(c);
    assert.equal(keyOf(await state(c), conn.id).present, false);
  });

  it("removes a saved key from memory and from the credential store", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    const r = (await c.call<KeyChangeResult>("DELETE", `/connections/${conn.id}/key`)).body;
    assert.deepEqual({ present: r.present, storage: r.storage, warning: r.warning }, { present: false, storage: "none", warning: undefined }, "no warning");
    assert.equal(store.entries.size, 0);
    c = await restart(c);
    assert.equal(keyOf(await state(c), conn.id).present, false);
    assert.equal(JSON.parse(readFileSync(path.join(dir, "connections.json"), "utf8")).profiles[0].keySaved, undefined);
  });

  it("a rename keeps the saved key", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    const renamed = (await c.call<ConnectionView>("PATCH", `/connections/${conn.id}`, { name: "Renamed" })).body;
    assert.equal(renamed.key.storage, "device");
    assert.equal(renamed.key.loaded, true, "the key in memory stays as well");
    c = await restart(c);
    const s = await state(c);
    assert.equal(s.connections[0]?.name, "Renamed");
    assert.equal((await test(c, conn.id)).body.ok, true);
    assert.equal(lastAuth(mock), `Bearer ${mock.keys.demo}`);
  });

  it("deleting a connection deletes its saved key", async () => {
    const c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    const r = await c.call<AppState & { warning?: string }>("DELETE", `/connections/${conn.id}`);
    assert.equal(r.status, 200);
    assert.equal(r.body.warning, undefined);
    assert.equal(store.entries.size, 0);
    assert.ok(store.calls.includes(`delete:${conn.id}`));
  });

  it("changing the server URL drops the key in memory and on the device; it is never sent to the new server", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    const changed = (await c.call<ConnectionView>("PATCH", `/connections/${conn.id}`, { baseUrl: mock2.baseUrl })).body;
    assert.deepEqual({ present: changed.key.present, storage: changed.key.storage }, { present: false, storage: "none" });
    assert.equal(store.entries.size, 0);
    await test(c, conn.id);
    assert.equal(lastAuth(mock2), undefined, "no key goes to the new server");
    c = await restart(c);
    assert.equal(keyOf(await state(c), conn.id).present, false);
  });

  it("changing DEMO to PROD drops the key in memory and on the device", async () => {
    const c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    const changed = (await c.call<ConnectionView>("PATCH", `/connections/${conn.id}`, { environment: "prod" })).body;
    assert.equal(changed.environment, "prod");
    assert.equal(changed.key.present, false);
    assert.equal(store.entries.size, 0);
  });

  it("a saved entry for another server, environment or profile is never used, and is discarded", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    c = await restart(c);
    // Simulate an entry that does not match the profile (for example written for another server).
    store.entries.set(conn.id, JSON.stringify({ v: 1, profileId: conn.id, baseUrl: mock2.baseUrl, environment: "demo", apiKey: mock.keys.demo }));
    mock.requests.length = 0;
    const t = await test(c, conn.id);
    assert.equal(t.status, 409);
    assert.equal(t.body.error?.code, "saved_key_mismatch");
    assert.equal(mock.requests.length, 0, "nothing is sent");
    assert.equal(store.entries.size, 0);
    assert.equal(keyOf(await state(c), conn.id).present, false);
    assertNoSecret([mock.keys.demo], t.text);
  });

  it("an entry removed outside the Explorer is reported, not used", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    c = await restart(c);
    store.entries.clear();
    const t = await test(c, conn.id);
    assert.equal(t.status, 409);
    assert.equal(t.body.error?.code, "saved_key_missing");
    assert.equal(keyOf(await state(c), conn.id).present, false);
  });

  it("several profiles keep their own keys; each server receives only its own key", async () => {
    let c = await start();
    const a = await create(c, "Server A", mock.baseUrl);
    const b = await create(c, "Server B", mock2.baseUrl);
    await setKey(c, a.id, mock.keys.demo, true);
    await setKey(c, b.id, mock2.keys.demo, true);
    assert.equal(store.entries.size, 2);
    c = await restart(c);
    assert.equal((await test(c, b.id)).body.ok, true);
    assert.equal((await test(c, a.id)).body.ok, true);
    assert.ok(mock.requests.length > 0 && mock.requests.every((r) => r.headers.authorization === `Bearer ${mock.keys.demo}`));
    assert.ok(mock2.requests.length > 0 && mock2.requests.every((r) => r.headers.authorization === `Bearer ${mock2.keys.demo}`));
    await c.call("DELETE", `/connections/${a.id}/key`);
    assert.deepEqual([...store.entries.keys()], [b.id], "removing one key leaves the other");
  });
});

describe("unavailable credential store", () => {
  it("starts normally, says why, uses the key for the session only and never reports it as saved", async () => {
    store.available = false;
    let c = await start();
    const s = await state(c);
    assert.equal(s.credentialStorage.available, false);
    assert.match(s.credentialStorage.reason ?? "", /No credential store/);
    const conn = await create(c);
    const r = await setKey(c, conn.id, mock.keys.demo, true);
    assert.equal(r.storage, "session");
    assert.match(r.warning ?? "", /not saved.*session only/);
    assert.equal(store.entries.size, 0);
    assert.equal((await test(c, conn.id)).body.ok, true, "the Explorer keeps working");
    for (const f of readdirSync(dir)) assert.ok(!readFileSync(path.join(dir, f), "utf8").includes("keySaved"), "no plaintext fallback, no marker");
    c = await restart(c);
    assert.equal(keyOf(await state(c), conn.id).present, false);
    assertNoSecret([mock.keys.demo], JSON.stringify(r));
  });

  it("a failed save is reported, the key is used for the session only, and an older saved key is removed", async () => {
    const c = await start();
    const conn = await create(c);
    const older = syntheticKey("demo");
    await setKey(c, conn.id, older, true);
    store.failSet = new Error("write refused by the test store");
    const r = await setKey(c, conn.id, mock.keys.demo, true);
    assert.equal(r.storage, "session");
    assert.match(r.warning ?? "", /could not be saved.*write refused.*session only/);
    assert.equal(store.entries.has(conn.id), false, "the older key cannot come back after a restart");
    assert.equal((await test(c, conn.id)).body.ok, true);
  });

  it("a saved key that cannot be read after a restart gives a clear error, not a silent failure", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    store.available = false;
    c = await restart(c);
    assert.equal(keyOf(await state(c), conn.id).storage, "device", "still saved; just not readable now");
    const t = await test(c, conn.id);
    assert.equal(t.status, 409);
    assert.equal(t.body.error?.code, "saved_key_unavailable");
    assert.equal(mock.requests.length, 0);
    // A session key still works.
    await setKey(c, conn.id, mock.keys.demo, false);
    assert.equal((await test(c, conn.id)).body.ok, true);
  });

  it("the library default and --no-keychain are session only", async () => {
    const c = await start({ credentials: unavailableCredentialStore("Saving keys is turned off (--no-keychain).") });
    assert.equal((await state(c)).credentialStorage.available, false);
    const conn = await create(c);
    assert.match((await setKey(c, conn.id, mock.keys.demo, true)).warning ?? "", /--no-keychain/);
    const d = await explorer();
    open.push(d);
    assert.equal((await state(d)).credentialStorage.available, false);
  });
});

describe("redaction", () => {
  it("store errors that echo the key never reach responses, logs or files", async () => {
    let c = await start();
    const conn = await create(c);
    const key = mock.keys.demo;
    store.failSet = new Error(`could not write ${key}`);
    const r = await c.call("PUT", `/connections/${conn.id}/key`, { apiKey: key, remember: true });
    assert.equal(r.status, 200);
    store.failSet = undefined;
    await setKey(c, conn.id, key, true);
    c = await restart(c);
    store.failGet = new Error(`read failed for ${key}`);
    const t = await test(c, conn.id);
    assert.equal(t.status, 409);
    store.failGet = undefined;
    store.failDelete = new Error(`delete failed for ${key}`);
    const d = await c.call("DELETE", `/connections/${conn.id}/key`);
    assert.match(d.text, /could not be removed/);
    assertNoSecret([key], r.text, t.text, d.text, JSON.stringify(await state(c)));
  });

  it("history and generated code of a request with a saved key contain no key", async () => {
    let c = await start();
    const conn = await create(c);
    await setKey(c, conn.id, mock.keys.demo, true);
    c = await restart(c);
    const p = await c.call<{ prepareId: string }>("POST", "/prepare", { connectionId: conn.id, input: input({ operationId: "me" }) });
    const code = await c.call("POST", "/code", { prepareId: p.body.prepareId });
    await c.call("POST", "/execute", { prepareId: p.body.prepareId, execId: crypto.randomUUID() });
    const history = await c.call<{ entries: { id: string }[] }>("GET", "/history");
    const entry = await c.call("GET", `/history/${history.body.entries[0]?.id}`);
    assertNoSecret([mock.keys.demo], p.text, code.text, history.text, entry.text);
  });
});
