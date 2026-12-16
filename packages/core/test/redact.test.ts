import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { maskApiKey, redactHeaders, redactText, redactUrl, redactValue } from "../src/index.ts";
import { syntheticKey } from "./helpers.ts";

describe("redaction", () => {
  const key = syntheticKey("prod", "acme42");
  const secret = key.split(".")[1] as string;

  it("masks the secret and keeps the public prefix", () => {
    assert.equal(maskApiKey(key), "inv_prod_acme42.[REDACTED]");
    assert.equal(maskApiKey("something else"), "[REDACTED]");
  });

  it("redacts keys in headers", () => {
    const h = redactHeaders({ Authorization: `Bearer ${key}`, Cookie: "a=b", "X-Echo": `got ${key}`, Accept: "application/json" });
    assert.equal(h.Authorization, "Bearer inv_prod_acme42.[REDACTED]");
    assert.equal(h.Cookie, "[REDACTED]");
    assert.equal(h["X-Echo"], "got inv_prod_acme42.[REDACTED]");
    assert.equal(h.Accept, "application/json");
  });

  it("redacts keys and secret-named parameters in URLs", () => {
    const u = redactUrl(`https://u:p@a.example.invalid/x?api_key=${secret}&token=t0k3n&q=${encodeURIComponent(key)}&page=2`);
    assert.ok(!u.includes(secret) && !u.includes("t0k3n") && !u.includes("u:p@"), u);
    assert.ok(u.includes("page=2"));
  });

  it("redacts keys in bodies and error messages, keeping legitimate key metadata", () => {
    const v = redactValue({ key: { id: 1, label: "Shop" }, nested: [{ note: `Bearer ${key}` }] }) as Record<string, unknown>;
    assert.ok(!JSON.stringify(v).includes(secret));
    assert.deepEqual(v.key, { id: 1, label: "Shop" });
    assert.ok(!redactText(`Error: rejected ${key} at line 1`).includes(secret));
  });

  it("redacts an exact secret given explicitly, but not short strings", () => {
    assert.equal(redactText("value=abcdefghij", ["abcdefghij"]), "value=[REDACTED]");
    assert.equal(redactText("a b c", ["a"]), "a b c");
  });
});
