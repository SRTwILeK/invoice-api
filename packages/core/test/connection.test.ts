import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { ApiKey, CoreError, createConnection, resolveProfile, toProfile, validateBaseUrl } from "../src/index.ts";
import { syntheticKey } from "./helpers.ts";

const code = (c: string) => (e: unknown) => e instanceof CoreError && e.code === c;

describe("connection profiles", () => {
  it("defaults to DEMO", () => {
    const p = resolveProfile({ name: "server", baseUrl: "https://api.example.invalid" });
    assert.equal(p.environment, "demo");
    assert.equal(p.apiBasePath, "/api/v1/demo");
    assert.equal(p.timeoutMs, 30_000);
  });

  it("selects PROD only when stated", () => {
    const p = resolveProfile({ name: "server", baseUrl: "https://api.example.invalid/prefix/", environment: "prod" });
    assert.equal(p.apiBasePath, "/prefix/api/v1/prod");
    assert.equal(p.baseUrl, "https://api.example.invalid/prefix");
  });

  it("rejects an unknown environment, a bad timeout and an empty name", () => {
    assert.throws(() => resolveProfile({ name: "x", baseUrl: "https://a.example.invalid", environment: "PROD" as never }), code("invalid_connection"));
    assert.throws(() => resolveProfile({ name: "x", baseUrl: "https://a.example.invalid", timeoutMs: 0 }), code("invalid_connection"));
    assert.throws(() => resolveProfile({ name: "x", baseUrl: "https://a.example.invalid", timeoutMs: 1.5 }), code("invalid_connection"));
    assert.throws(() => resolveProfile({ name: " ", baseUrl: "https://a.example.invalid" }), code("invalid_connection"));
  });
});

describe("base URL validation", () => {
  it("accepts https and loopback http", () => {
    assert.equal(validateBaseUrl("https://api.example.invalid").insecureLoopback, false);
    for (const u of ["http://localhost:8080", "http://127.0.0.1:1", "http://[::1]:3000", "http://127.0.0.2"]) {
      assert.equal(validateBaseUrl(u).insecureLoopback, true, u);
    }
  });

  it("rejects remote http, other schemes, user info, query, fragment and an API path", () => {
    for (const u of [
      "http://api.example.invalid",
      "http://localhost.example.invalid",
      "http://127.0.0.1.example.invalid",
      "ftp://api.example.invalid",
      "file:///etc/passwd",
      "ws://localhost:1",
      "https://user:pw@api.example.invalid",
      "https://api.example.invalid/?a=1",
      "https://api.example.invalid/#x",
      "https://api.example.invalid/api/v1/demo",
      "not a url",
    ]) {
      assert.throws(() => validateBaseUrl(u), code("invalid_base_url"), u);
    }
  });
});

describe("API keys", () => {
  it("checks the shape without echoing the key", () => {
    const bad = "inv_demo_abc.short";
    assert.throws(() => ApiKey.from(bad), (e: unknown) => e instanceof CoreError && !e.message.includes(bad));
    assert.throws(() => ApiKey.from(["inv", "test", "abc"].join("_") + "." + "x".repeat(20)), code("invalid_api_key_format"));
  });

  it("refuses a key of the other environment (DEMO key on PROD and PROD key on DEMO)", () => {
    assert.throws(() => createConnection({ name: "p", baseUrl: "https://a.example.invalid", environment: "prod" }, syntheticKey("demo")), code("key_environment_mismatch"));
    assert.throws(() => createConnection({ name: "d", baseUrl: "https://a.example.invalid" }, syntheticKey("prod")), code("key_environment_mismatch"));
  });

  it("never exposes the secret through serialization, inspection or string conversion", () => {
    const raw = syntheticKey("demo");
    const secret = raw.split(".")[1] as string;
    const conn = createConnection({ name: "d", baseUrl: "https://a.example.invalid" }, raw);
    const views = [JSON.stringify(conn), inspect(conn, { depth: 10, showHidden: true }), String(conn.apiKey), `${conn.apiKey}`, JSON.stringify(toProfile(conn))];
    for (const v of views) assert.ok(!v.includes(secret), v);
    assert.equal(conn.apiKey?.hint, "inv_demo_testco01.[REDACTED]");
    assert.equal(conn.apiKey?.companyId, "testco01");
  });

  it("keeps the serializable profile separate from the credential", () => {
    const conn = createConnection({ name: "d", baseUrl: "https://a.example.invalid" }, syntheticKey("demo"));
    assert.deepEqual(Object.keys(toProfile(conn)).sort(), ["baseUrl", "environment", "maxResponseBytes", "name", "timeoutMs"]);
    assert.ok(Object.isFrozen(conn) && Object.isFrozen(conn.profile));
  });
});
