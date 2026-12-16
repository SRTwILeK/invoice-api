// The local server: loopback only, Host / Origin / session-token protection, security headers, static files,
// startup errors and clean shutdown.

import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer, request } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { startExplorer } from "../src/server/app.ts";
import { explorer, type Client } from "./helpers.ts";

const MAIN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "server", "main.ts");

/** A raw request with full control over the Host header (fetch does not allow that). */
function raw(port: number, p: string, headers: Record<string, string>, method = "GET"): Promise<{ status: number; body: string }> {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: p, method, headers }, (res) => {
      let body = "";
      res.on("data", (c) => (body += c));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, body }));
    });
    req.on("error", reject);
    req.end();
  });
}

let c: Client;
before(async () => {
  c = await explorer();
});
after(() => c.ex.close());

describe("Explorer server: startup", () => {
  it("listens on 127.0.0.1 only and refuses any other address", async () => {
    const addr = c.ex.server.address() as AddressInfo;
    assert.equal(addr.address, "127.0.0.1");
    await assert.rejects(startExplorer({ port: 0, host: "0.0.0.0" as never }), /loopback/);
  });

  it("reports a port that is in use", async () => {
    const blocker = createServer();
    await new Promise<void>((r) => blocker.listen(0, "127.0.0.1", r));
    const port = (blocker.address() as AddressInfo).port;
    try {
      await assert.rejects(startExplorer({ port }), (e: NodeJS.ErrnoException) => e.code === "EADDRINUSE");
      const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", MAIN, "--port", String(port), "--no-open", "--no-persist"], { stdio: ["ignore", "pipe", "pipe"] });
      let err = "";
      child.stderr.on("data", (d) => (err += d));
      const code = await new Promise<number | null>((r) => child.on("exit", r));
      assert.equal(code, 1);
      assert.match(err, new RegExp(`Port ${port} on 127\\.0\\.0\\.1 is already in use`));
      assert.match(err, /--port/);
    } finally {
      blocker.close();
    }
  });

  it("starts from the command line, prints the URL and stops cleanly", { skip: process.platform === "win32" ? "POSIX signals" : false }, async () => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", MAIN, "--port", "0", "--no-open", "--no-persist"], { stdio: ["ignore", "pipe", "pipe"] });
    let out = "";
    const url = await new Promise<string>((resolve, reject) => {
      const t = setTimeout(() => reject(new Error(`no URL: ${out}`)), 15000);
      child.stdout.on("data", (d) => {
        out += d;
        const m = /Open:\s+(http:\/\/127\.0\.0\.1:\d+\/)/.exec(out);
        if (m?.[1]) {
          clearTimeout(t);
          resolve(m[1]);
        }
      });
    });
    assert.match(out, /this computer only/);
    assert.match(out, /API keys:\s+session only \(Saving keys is turned off \(--no-persist\)\.\)/, "--no-persist never saves keys");
    const res = await fetch(url);
    assert.equal(res.status, 200);
    child.kill("SIGTERM");
    const code = await new Promise<number | null>((r) => child.on("exit", r));
    assert.equal(code, 0);
    assert.match(out, /stopping the Explorer/);
  });

  it("rejects invalid command-line options clearly", async () => {
    const child = spawn(process.execPath, ["--disable-warning=ExperimentalWarning", MAIN, "--port", "99999", "--no-open"], { stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    child.stderr.on("data", (d) => (err += d));
    assert.equal(await new Promise((r) => child.on("exit", r)), 1);
    assert.match(err, /Invalid port/);
  });
});

describe("Explorer server: protection against other origins and hosts", () => {
  it("serves the page with the session token and strict security headers", async () => {
    const res = await fetch(c.ex.url);
    const html = await res.text();
    assert.ok(html.includes(c.ex.token));
    const csp = res.headers.get("content-security-policy") ?? "";
    for (const part of ["default-src 'none'", "script-src 'self'", "connect-src 'self'", "frame-ancestors 'none'"]) assert.ok(csp.includes(part), part);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("access-control-allow-origin"), null);
    assert.ok(!/https?:\/\/(?!127\.0\.0\.1)/.test(html.replace(/http:\/\/www\.w3\.org\/2000\/svg/g, "")), "no remote asset in the page");
  });

  it("refuses a foreign Host header (DNS rebinding)", async () => {
    const port = c.ex.port;
    for (const host of ["evil.example", `evil.example:${port}`, `127.0.0.1:${port + 1}`, "127.0.0.1"]) {
      const r = await raw(port, "/api/state", { Host: host, "X-Explorer-Session": c.ex.token });
      assert.equal(r.status, 421, host);
      assert.ok(!r.body.includes(c.ex.token));
      assert.equal((await raw(port, "/", { Host: host })).status, 421, `page via ${host}`);
    }
    assert.equal((await raw(port, "/api/state", { Host: `localhost:${port}`, "X-Explorer-Session": c.ex.token })).status, 200);
  });

  it("refuses cross-origin and cross-site requests", async () => {
    assert.equal((await c.call("GET", "/state", undefined, { Origin: "https://evil.example" })).status, 403);
    assert.equal((await c.call("POST", "/connections", { name: "x", baseUrl: "https://a.example" }, { Origin: "null" })).status, 403);
    assert.equal((await c.call("GET", "/state", undefined, { "Sec-Fetch-Site": "cross-site" })).status, 403);
    assert.equal((await c.call("GET", "/state", undefined, { "Sec-Fetch-Site": "same-site" })).status, 403);
  });

  it("requires the session token on every JSON call", async () => {
    for (const token of ["", "wrong", c.ex.token.slice(1)]) {
      const r = await c.call("GET", "/state", undefined, { "X-Explorer-Session": token });
      assert.equal(r.status, 403);
      assert.equal((r.body as { error: { code: string } }).error.code, "invalid_session");
    }
    const r = await fetch(`${c.origin}/api/state`);
    assert.equal(r.status, 403);
    assert.equal(r.headers.get("access-control-allow-origin"), null);
  });

  it("accepts JSON bodies only", async () => {
    const r = await fetch(`${c.origin}/api/connections`, { method: "POST", headers: { "X-Explorer-Session": c.ex.token, "Content-Type": "text/plain" }, body: "{}" });
    assert.equal(r.status, 415);
  });

  it("serves only UI files, TypeScript as JavaScript, never anything outside the UI folder", async () => {
    const js = await fetch(`${c.origin}/app.ts`);
    assert.equal(js.status, 200);
    assert.match(js.headers.get("content-type") ?? "", /text\/javascript/);
    const code = await js.text();
    assert.ok(!/:\s*Route\["view"\]/.test(code), "types are stripped");
    for (const p of ["/../package.json", "/%2e%2e/package.json", "/..%2fpackage.json", "/lib/../../server/app.ts", "/.hidden.ts", "/index.html%00.ts", "/views", "/package.json"]) {
      const r = await raw(c.ex.port, p, { Host: `127.0.0.1:${c.ex.port}` });
      assert.ok(r.status === 404 || r.status === 400, `${p}: ${r.status}`);
    }
  });

  it("is not a proxy: absolute-form request targets and unknown endpoints are refused", async () => {
    const r = await raw(c.ex.port, "http://example.com/", { Host: `127.0.0.1:${c.ex.port}` });
    assert.notEqual(r.status, 200);
    assert.equal((await c.call("GET", "/proxy?url=https://example.com")).status, 404);
  });
});
