// The command-line Test Runner with the Explorer's saved connections (`npm run api:test -- --connection <name>`):
// the connection and its remembered key are opened through the Explorer's own session and credential store (the
// mock store here), the run uses them, and the key never appears in output or the report.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { main } from "../../test-runner/src/cli.ts";
import { startRunnerMock, type RunnerMock } from "../../test-runner/test/mock-api.ts";
import { explorerConnections } from "../src/server/api-test.ts";
import { explorer } from "./helpers.ts";
import { MockCredentialStore } from "./mock-credentials.ts";

let m: RunnerMock;
let dir: string;
let store: MockCredentialStore;

before(async () => {
  m = await startRunnerMock();
  dir = mkdtempSync(path.join(tmpdir(), "explorer-api-test-"));
  store = new MockCredentialStore();
  const c = await explorer({ persist: true, dataDir: dir, credentials: store });
  const saved = (await c.call<{ id: string }>("POST", "/connections", { name: "Shop DEMO", baseUrl: m.baseUrl, environment: "demo" })).body.id;
  await c.call("PUT", `/connections/${saved}/key`, { apiKey: m.keys.demo, remember: true });
  await c.call<{ id: string }>("POST", "/connections", { name: "Unsaved key", baseUrl: m.baseUrl, environment: "demo" });
  await c.ex.close();
});
after(async () => {
  await m.close();
  rmSync(dir, { recursive: true, force: true });
});

async function cli(args: string[]) {
  let out = "";
  let err = "";
  const code = await main(args, { env: {}, stdout: { write: (s: string) => (out += s) }, stderr: { write: (s: string) => (err += s) }, connections: explorerConnections(dir, store) });
  return { code, out, err };
}

describe("api:test --connection", () => {
  it("runs with a saved connection and its remembered key, which never appears in the output or the report", async () => {
    const report = path.join(dir, "report.json");
    const r = await cli(["--connection", "shop demo", "--suite", "connection", "--report", report]);
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /DEMO/);
    assert.ok(m.requests.some((x) => x.headers.authorization === `Bearer ${m.keys.demo}`));
    const secret = m.keys.demo.split(".")[1] as string;
    assert.ok(!(r.out + r.err).includes(secret));
    assert.ok(!readFileSync(report, "utf8").includes(secret));
  });

  it("refuses a connection without a saved key, and an unknown name, naming the saved connections", async () => {
    const noKey = await cli(["--connection", "Unsaved key", "--suite", "connection"]);
    assert.equal(noKey.code, 2);
    assert.match(noKey.err, /no key saved/);
    const unknown = await cli(["--connection", "nope", "--suite", "connection"]);
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /"Shop DEMO"/);
  });
});
