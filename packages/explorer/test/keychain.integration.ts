// Integration test against the real operating system credential store (macOS Keychain, Windows Credential
// Manager, Linux Secret Service). Not part of `npm test` or CI: it writes to the developer's own store.
//
// Run it deliberately:  EXPLORER_KEYCHAIN_TEST=1 node --test packages/explorer/test/keychain.integration.ts
//
// It uses synthetic keys against a local mock server only (never a real EasyInvoice key or server), random
// profile ids, and removes every entry it creates.

import assert from "node:assert/strict";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { systemCredentialStore } from "../src/server/credentials.ts";
import type { AppState, ConnectionView, KeyChangeResult, OverviewView } from "../src/server/types.ts";
import { explorer, type Client } from "./helpers.ts";
import { startMockApi, type MockApi } from "./mock-api.ts";

const enabled = process.env.EXPLORER_KEYCHAIN_TEST === "1";

describe("system credential store (integration)", { skip: enabled ? false : "set EXPLORER_KEYCHAIN_TEST=1 to run" }, () => {
  let mock: MockApi;
  let dir: string;
  const created: string[] = [];
  const store = systemCredentialStore();

  before(async () => {
    mock = await startMockApi();
    dir = mkdtempSync(path.join(os.tmpdir(), "explorer-keychain-"));
  });
  after(async () => {
    for (const id of created) await store.delete(id).catch(() => false);
    await mock.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it("is available on this machine", async () => {
    const status = await store.probe();
    assert.equal(status.available, true, status.reason);
  });

  it("set, get, overwrite and delete one entry", async () => {
    const id = `integration-${crypto.randomUUID()}`;
    created.push(id);
    assert.equal(await store.get(id), undefined);
    await store.set(id, "first synthetic value");
    assert.equal(await store.get(id), "first synthetic value");
    await store.set(id, "second synthetic value");
    assert.equal(await store.get(id), "second synthetic value");
    assert.equal(await store.delete(id), true);
    assert.equal(await store.delete(id), false);
    assert.equal(await store.get(id), undefined);
  });

  it("the Explorer saves a key, restores it after a restart, and removes it when the connection is deleted", async () => {
    const start = () => explorer({ persist: true, dataDir: dir, credentials: store });
    let c: Client = await start();
    const conn = (await c.call<ConnectionView>("POST", "/connections", { name: "Keychain test", baseUrl: mock.baseUrl })).body;
    created.push(conn.id);
    const saved = (await c.call<KeyChangeResult>("PUT", `/connections/${conn.id}/key`, { apiKey: mock.keys.demo, remember: true })).body;
    assert.equal(saved.storage, "device", saved.warning);
    assert.ok((await store.get(conn.id))?.includes(mock.keys.demo), "the entry is in the system store");
    for (const f of readdirSync(dir)) assert.ok(!readFileSync(path.join(dir, f), "utf8").includes(mock.keys.demo.split(".")[1] as string), "no key in the profile file");
    await c.ex.close();

    c = await start();
    const s = (await c.call<AppState>("GET", "/state")).body;
    assert.equal(s.credentialStorage.available, true);
    assert.equal(s.connections[0]?.key.storage, "device");
    const t = await c.call<OverviewView>("POST", `/connections/${conn.id}/test`);
    assert.equal(t.body.ok, true, t.text);
    assert.equal(mock.requests.at(-1)?.headers.authorization, `Bearer ${mock.keys.demo}`);

    await c.call("DELETE", `/connections/${conn.id}`);
    assert.equal(await store.get(conn.id), undefined, "deleting the connection removed the entry");
    await c.ex.close();
  });
});
