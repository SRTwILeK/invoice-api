// The command line: options, key handling, PROD opt-in, exit codes and the report file. `main` runs in-process
// with captured output against a loopback mock.

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { ApiKey } from "@easyinvoice/api-core";
import { main, type SavedConnectionSource } from "../src/cli.ts";
import { RequestPacer } from "../src/pacer.ts";
import { startBusinessMock, type BusinessMock } from "./business-mock.ts";
import { REPOSITORY_ROOT, startRunnerMock, type RunnerMock } from "./mock-api.ts";

let m: RunnerMock;
let dir: string;
before(async () => {
  m = await startRunnerMock();
  dir = mkdtempSync(path.join(tmpdir(), "easyinvoice-runner-"));
});
after(async () => {
  await m.close();
  rmSync(dir, { recursive: true, force: true });
});

async function cli(args: string[], env: Record<string, string | undefined> = {}, promptKey?: () => Promise<string>, connections?: SavedConnectionSource) {
  let out = "";
  let err = "";
  const code = await main(args, {
    env,
    stdout: { write: (s: string) => (out += s) },
    stderr: { write: (s: string) => (err += s) },
    ...(promptKey ? { promptKey } : {}),
    ...(connections ? { connections } : {}),
  });
  return { code, out, err };
}

describe("CLI", () => {
  it("shows help and lists suites without sending anything", async () => {
    const help = await cli(["--help"]);
    assert.equal(help.code, 0);
    assert.match(help.out, /EASYINVOICE_API_KEY/);
    const list = await cli(["--list-suites"]);
    assert.equal(list.code, 0);
    for (const id of ["connection", "authentication", "capabilities", "environment", "smoke", "contract"]) assert.match(list.out, new RegExp(`^${id}\\b`, "m"));
    assert.match(list.out, /smoke\.contactsList/);
    assert.equal(m.requests.length, 0);
  });

  it("rejects configuration errors with exit code 2", async () => {
    assert.equal((await cli(["--suite", "connection"], { EASYINVOICE_API_KEY: m.keys.demo })).code, 2, "no base URL");
    const unknown = await cli(["--base-url", m.baseUrl, "--suite", "nope"], { EASYINVOICE_API_KEY: m.keys.demo });
    assert.equal(unknown.code, 2);
    assert.match(unknown.err, /Unknown suite/);
    const noKey = await cli(["--base-url", m.baseUrl]);
    assert.equal(noKey.code, 2);
    assert.match(noKey.err, /No API key/);
    assert.equal((await cli(["--base-url", "http://example.invalid"], { EASYINVOICE_API_KEY: m.keys.demo })).code, 2, "plain http to a remote host");
    assert.equal(m.requests.length, 0);
  });

  it("never accepts a key as an argument, and never echoes it", async () => {
    const r = await cli(["--base-url", m.baseUrl, "--report", m.keys.demo]);
    assert.equal(r.code, 2);
    assert.match(r.err, /never accepted/);
    assert.ok(!(r.out + r.err).includes(m.keys.demo.split(".")[1] as string));
  });

  it("refuses PROD without --allow-prod-reads before sending anything", async () => {
    const r = await cli(["--base-url", m.baseUrl, "--env", "prod"], { EASYINVOICE_API_KEY: m.keys.prod });
    assert.equal(r.code, 2);
    assert.match(r.err, /allow-prod-reads/);
    assert.equal(m.requests.length, 0);
  });

  it("exits 0 when every executed test passed, and writes a credential-free report", async () => {
    const file = path.join(dir, "nested", "report.json");
    const r = await cli(["--base-url", m.baseUrl, "--suite", "connection,capabilities", "--report", file], { EASYINVOICE_API_KEY: m.keys.demo });
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /PASSED/);
    const text = readFileSync(file, "utf8");
    assert.equal(JSON.parse(text).run.outcome, "passed");
    assert.ok(!text.includes(m.keys.demo.split(".")[1] as string));
    assert.ok(!r.out.includes(m.keys.demo.split(".")[1] as string), "the console shows the key's hint only");
  });

  it("asks for the key when none is set", async () => {
    let asked = 0;
    const r = await cli(["--base-url", m.baseUrl, "--suite", "connection"], {}, async () => {
      asked++;
      return m.keys.demo;
    });
    assert.equal(asked, 1);
    assert.equal(r.code, 0);
  });

  it("exits 1 on a failure, and 1 (not verified) when nothing passed", async () => {
    m.override = (_m, p) => (p === "/company" ? { status: 500, body: { error: { code: "internal", message: "x", request_id: "r" } } } : undefined);
    const failed = await cli(["--base-url", m.baseUrl, "--suite", "smoke"], { EASYINVOICE_API_KEY: m.keys.demo });
    m.override = undefined;
    assert.equal(failed.code, 1);
    assert.match(failed.out, /FAIL {2}GET \/company/);
    const nothing = await cli(["--base-url", m.baseUrl, "--suite", "smoke", "--no-key"]);
    assert.equal(nothing.code, 1);
    assert.match(nothing.out, /NOT VERIFIED/);
  });

  it("--strict also fails on skipped tests", async () => {
    const r = await cli(["--base-url", m.baseUrl, "--suite", "environment", "--strict"], { EASYINVOICE_API_KEY: m.keys.demo });
    assert.equal(r.code, 1, "environment.data-isolation is always skipped");
  });

  it("cancels on interrupt, writes the partial report and exits 130", async () => {
    const file = path.join(dir, "cancelled.json");
    m.delayMs = 1500;
    m.delayPath = /^\/company$/;
    let cancel: () => void = () => {};
    setTimeout(() => cancel(), 400);
    let out = "";
    const code = await main(["--base-url", m.baseUrl, "--suite", "connection,smoke", "--report", file], {
      env: { EASYINVOICE_API_KEY: m.keys.demo },
      stdout: { write: (s: string) => (out += s) },
      stderr: { write: () => {} },
      onInterrupt: (c) => (cancel = c),
    });
    m.delayMs = 0;
    assert.equal(code, 130, out);
    const report = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(report.run.outcome, "cancelled");
    assert.equal(report.run.complete, false);
  });
});

describe("request pacing", () => {
  it("keeps within the budget of a rolling minute, waiting instead of exceeding it", async () => {
    let now = 0;
    const waits: number[] = [];
    const pacer = new RequestPacer({ perMinute: 5, share: 0.8, now: () => now, sleep: async (ms) => { waits.push(ms); now += ms; } });
    assert.equal(pacer.budget, 4);
    for (let i = 0; i < 4; i++) await pacer.acquire(undefined);
    assert.deepEqual(waits, []);
    now += 1000;
    await pacer.acquire(undefined);
    assert.deepEqual(waits, [59_000]);
    pacer.pauseUntil(now + 5000);
    await pacer.acquire(undefined);
    assert.equal(waits.at(-1), 5000);
  });

  it("stops waiting when the run is cancelled", async () => {
    const pacer = new RequestPacer({ perMinute: 1, share: 1 });
    await pacer.acquire(undefined);
    const c = new AbortController();
    setTimeout(() => c.abort(), 20);
    await assert.rejects(pacer.acquire(c.signal));
  });
});

describe("CLI: business suites", () => {
  let b: BusinessMock;
  let spec: string;
  before(async () => {
    b = await startBusinessMock();
    // A local candidate file: here the published preview with the document operations marked available.
    const doc = JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "openapi", "openapi-preview.json"), "utf8")) as { paths: Record<string, Record<string, Record<string, unknown>>> };
    for (const item of Object.values(doc.paths)) for (const op of Object.values(item)) if (op && typeof op === "object" && op["x-status"] === "planned" && /^(invoice(CreateAndIssue|Issue)|contactCreate)$/.test(String(op.operationId))) op["x-status"] = "available";
    spec = path.join(dir, "candidate-spec.json");
    writeFileSync(spec, JSON.stringify(doc));
  });
  after(async () => {
    await b.close();
  });
  const key = () => ({ EASYINVOICE_API_KEY: b.keys.demo });

  it("marks the business suites in the list and keeps them out of the default selection", async () => {
    const list = await cli(["--list-suites"]);
    assert.match(list.out, /^master-data .*business: creates data, DEMO only, --allow-demo-writes/m);
    assert.match((await cli(["--help"])).out, /--allow-demo-writes/);
  });

  it("refuses the business suites without --allow-demo-writes, and on PROD, before sending anything", async () => {
    const before = b.requests.length;
    const noOptIn = await cli(["--base-url", b.baseUrl, "--suite", "business"], key());
    assert.equal(noOptIn.code, 2);
    assert.match(noOptIn.err, /--allow-demo-writes/);
    const prod = await cli(["--base-url", b.baseUrl, "--env", "prod", "--allow-prod-reads", "--allow-demo-writes", "--suite", "issuing"], { EASYINVOICE_API_KEY: b.keys.prod });
    assert.equal(prod.code, 2);
    assert.match(prod.err, /never run against PROD/);
    const optInOnProd = await cli(["--base-url", b.baseUrl, "--env", "prod", "--allow-prod-reads", "--allow-demo-writes"], { EASYINVOICE_API_KEY: b.keys.prod });
    assert.equal(optInOnProd.code, 2);
    assert.equal(b.requests.length, before);
  });

  it("runs against a local candidate specification, reports it as a candidate and lists what it created", async () => {
    const file = path.join(dir, "business.json");
    const r = await cli(["--base-url", b.baseUrl, "--candidate-spec", spec, "--suite", "master-data,contract", "--allow-demo-writes", "--report", file], key());
    assert.equal(r.code, 0, r.out + r.err);
    assert.match(r.out, /CANDIDATE file, not published/);
    assert.match(r.out, /run tag atr-/);
    assert.match(r.out, /Created on DEMO \(\d+\):/);
    const report = JSON.parse(readFileSync(file, "utf8"));
    assert.equal(report.contract.source, "candidate");
    assert.equal(report.target.allowDemoWrites, true);
    assert.ok(report.created.length >= 3);
    const text = readFileSync(file, "utf8");
    assert.ok(!text.includes(spec) && !text.includes(dir), "a local path leaked into the report");
    assert.ok(!text.includes(b.keys.demo.split(".")[1] as string));
    assert.equal((await cli(["--candidate-spec", spec, "--spec", "preview", "--list-suites"])).code, 2, "--spec and --candidate-spec together");
    assert.equal((await cli(["--candidate-spec", path.join(dir, "missing.yaml"), "--list-suites"])).code, 2, "a missing candidate file");
  });

  it("uses a saved Explorer connection and its stored key, never one from the command line", async () => {
    const opened: string[] = [];
    const source = (apiKey: string | undefined): SavedConnectionSource => ({
      open: async (name) => {
        opened.push(name);
        return { name: "Saved DEMO", baseUrl: b.baseUrl, environment: "demo", apiKey: apiKey ? ApiKey.from(apiKey) : undefined };
      },
    });
    const r = await cli(["--connection", "saved demo", "--suite", "connection"], {}, undefined, source(b.keys.demo));
    assert.equal(r.code, 0, r.out + r.err);
    assert.deepEqual(opened, ["saved demo"]);
    assert.ok(!r.out.includes(b.keys.demo.split(".")[1] as string));
    const noKey = await cli(["--connection", "saved demo", "--suite", "connection"], {}, undefined, source(undefined));
    assert.equal(noKey.code, 2);
    assert.match(noKey.err, /no key saved/);
    assert.equal((await cli(["--connection", "x", "--base-url", b.baseUrl], {}, undefined, source(b.keys.demo))).code, 2, "--connection with --base-url");
    assert.equal((await cli(["--connection", "x"], {})).code, 2, "no saved connections available");
  });
});
