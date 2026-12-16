// Tests of the integration examples. No real API request is sent: the examples run against a mock server on
// the loopback interface, with a synthetic key.

import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020.js";
import { ROOT } from "../contract/helpers.ts";

const EXAMPLES = path.join(ROOT, "examples");
const RESPONSES = path.join(EXAMPLES, "responses");
// Built at run time so that no credential-shaped literal exists in this file.
const DEMO_KEY = ["inv", "demo", "a1b2c3d4e5"].join("_") + "." + "t".repeat(43);
const PROD_KEY = DEMO_KEY.replace("inv_demo_", "inv_prod_");

function response(name: string): unknown {
  return JSON.parse(readFileSync(path.join(RESPONSES, name), "utf8"));
}

describe("example replies", () => {
  const spec = JSON.parse(readFileSync(path.join(ROOT, "openapi", "openapi.json"), "utf8"));
  const ajv = new Ajv2020({ strict: false, validateFormats: false, allErrors: true });
  ajv.addSchema(spec, "release");
  const cases: Array<[string, string]> = [
    ["me.json", "Me"],
    ["capabilities.json", "Capabilities"],
    ...readdirSync(RESPONSES).filter((f) => f.startsWith("error-")).map((f): [string, string] => [f, "Error"]),
  ];
  for (const [file, schema] of cases) {
    test(`${file} is valid against the release schema ${schema}`, () => {
      const validate = ajv.getSchema(`release#/components/schemas/${schema}`);
      assert.ok(validate, `schema ${schema} not found`);
      const ok = validate(response(file));
      assert.ok(ok, JSON.stringify(validate.errors));
    });
  }
});

interface Seen {
  path: string | undefined;
  authorization: string | undefined;
}

type Reply = { status: number; body?: unknown; headers?: Record<string, string> };

function available(command: string, args: string[]): boolean {
  try {
    execFileSync(command, args, { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

const RUNNERS: Array<{ name: string; command: string; args: string[]; skip: string | false }> = [
  { name: "javascript", command: process.execPath, args: [path.join(EXAMPLES, "javascript", "easyinvoice.mjs")], skip: false },
  {
    name: "python",
    command: process.platform === "win32" ? "python" : "python3",
    args: [path.join(EXAMPLES, "python", "easyinvoice.py")],
    skip: available(process.platform === "win32" ? "python" : "python3", ["--version"]) ? false : "python is not installed",
  },
  {
    name: "php",
    command: "php",
    args: [path.join(EXAMPLES, "php", "easyinvoice.php")],
    skip: available("php", ["-r", "exit(function_exists('curl_init') ? 0 : 1);"]) ? false : "php with curl is not installed",
  },
];

for (const runner of RUNNERS) {
  describe(`${runner.name} example against a local mock server`, { skip: runner.skip }, () => {
    let server: Server;
    let baseUrl: string;
    let seen: Seen[] = [];
    let reply: Reply = { status: 200 };

    before(async () => {
      server = createServer((req: IncomingMessage, res) => {
        seen.push({ path: req.url, authorization: req.headers.authorization });
        res.writeHead(reply.status, { "Content-Type": "application/json", "X-Request-Id": "req_test_0001", ...reply.headers });
        res.end(reply.body === undefined ? "" : JSON.stringify(reply.body));
      });
      await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
      baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    });
    after(() => new Promise<void>((resolve) => server.close(() => resolve())));

    function run(operation: string, env: Record<string, string>): Promise<{ code: number; stdout: string; stderr: string }> {
      seen = [];
      return new Promise((resolve) => {
        execFile(runner.command, [...runner.args, operation], { env: { ...process.env, ...env }, timeout: 20_000 },
          (error, stdout, stderr) => resolve({ code: error ? Number(error.code ?? 1) : 0, stdout, stderr }));
      });
    }

    const demoEnv = (): Record<string, string> => ({ EASYINVOICE_BASE_URL: baseUrl, EASYINVOICE_API_KEY: DEMO_KEY, EASYINVOICE_ENVIRONMENT: "demo" });

    test("GET /me sends the key as a bearer token to the DEMO path and prints the reply", async () => {
      reply = { status: 200, body: response("me.json") };
      const r = await run("me", demoEnv());
      assert.equal(r.code, 0, r.stderr);
      assert.deepEqual(seen, [{ path: "/api/v1/demo/me", authorization: `Bearer ${DEMO_KEY}` }]);
      assert.match(r.stdout, /req_test_0001/);
      assert.match(r.stdout, /example-webshop/);
      assert.ok(!r.stdout.includes(DEMO_KEY) && !r.stderr.includes(DEMO_KEY), "the key must never be printed");
    });

    test("GET /capabilities", async () => {
      reply = { status: 200, body: response("capabilities.json") };
      const r = await run("capabilities", demoEnv());
      assert.equal(r.code, 0, r.stderr);
      assert.equal(seen[0]?.path, "/api/v1/demo/capabilities");
    });

    test("an API error is reported with its code, request id and Retry-After", async () => {
      reply = { status: 429, body: response("error-rate-limited.json"), headers: { "Retry-After": "12" } };
      const r = await run("me", demoEnv());
      assert.equal(r.code, 1);
      assert.match(r.stderr, /429 rate_limited/);
      assert.match(r.stderr, /req_0example0000000000000003/);
      assert.match(r.stderr, /retry after: 12/);
      assert.ok(!r.stderr.includes(DEMO_KEY));
    });

    test("missing scopes are reported", async () => {
      reply = { status: 403, body: response("error-forbidden.json") };
      const r = await run("me", demoEnv());
      assert.equal(r.code, 1);
      assert.match(r.stderr, /forbidden/);
      assert.match(r.stderr, /missing scopes: invoices\.read/);
    });

    test("a redirect is not followed", async () => {
      reply = { status: 302, headers: { Location: "https://elsewhere.example.invalid/api/v1/demo/me" } };
      const r = await run("me", demoEnv());
      assert.equal(r.code, 2);
      assert.match(r.stderr, /redirect/i);
      assert.equal(seen.length, 1);
    });

    test("a key of the other environment is refused before any request", async () => {
      const r = await run("me", { ...demoEnv(), EASYINVOICE_API_KEY: PROD_KEY });
      assert.equal(r.code, 2);
      assert.equal(seen.length, 0);
    });

    test("plain http is refused for a non-local server", async () => {
      const r = await run("me", { ...demoEnv(), EASYINVOICE_BASE_URL: "http://api.example.invalid" });
      assert.equal(r.code, 2);
      assert.equal(seen.length, 0);
    });
  });
}
