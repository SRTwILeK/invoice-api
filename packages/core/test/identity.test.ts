import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import { capabilityStatus, getCapabilities, getIdentity, parseCapabilities, parseIdentity, skipped, expectStatus } from "../src/index.ts";
import { client, json, REPOSITORY_ROOT, startMock, type MockServer } from "./helpers.ts";

const example = (name: string): unknown => JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "examples", "responses", name), "utf8"));

describe("identity and capabilities parsing", () => {
  it("parses the documented /me example", () => {
    const me = parseIdentity(example("me.json"));
    assert.equal(me?.key.environment, "demo");
    assert.equal(me?.key.accessModel, "integration");
    assert.equal(me?.key.expiresAt, null);
    assert.equal(me?.company?.publicId, "a1b2c3d4e5");
    assert.equal(me?.integration?.name, "example-webshop");
    assert.deepEqual(me?.api, { version: "1", contract: "2026-12-25.r42" });
  });

  it("parses the documented /capabilities example", () => {
    const caps = parseCapabilities(example("capabilities.json"));
    assert.ok(caps);
    assert.equal(caps.environment, "demo");
    assert.equal(caps.api.platformSwitch, "on");
    assert.equal(caps.limits.rate.keyPerMinute, 60);
    assert.equal(caps.limits.rate.classes.pdf_render, 30);
    assert.equal(caps.limits.pageSizeMax, 200);
    assert.equal(caps.demo?.generation, 1);
    assert.deepEqual(caps.reference.currencies, ["EUR"]);
    assert.deepEqual(caps.capabilities.map((c) => [c.name, c.available]), [["me", true], ["capabilities", true], ["invoices.read", false]]);
    assert.deepEqual(caps.restrictions, ["invoices.read: not_implemented"]);
    assert.deepEqual(capabilityStatus(caps, "invoices.read"), { usable: false, reasons: ["missing scope", "not_implemented: Not available in this release."] });
    assert.deepEqual(capabilityStatus(caps, "me"), { usable: true, reasons: [] });
    assert.equal(capabilityStatus(caps, "unknown.thing").usable, null);
  });

  it("is tolerant of missing fields and unknown availability", () => {
    const caps = parseCapabilities({ capabilities: { a: { available: null } }, sources_unavailable: ["legal"], api: { company_switch: "off" } });
    assert.deepEqual(caps?.restrictions, ["API company switch: off", "a: unknown (readiness source unavailable)", "source unavailable: legal"]);
    assert.equal(parseCapabilities("x"), undefined);
    assert.equal(parseIdentity([]), undefined);
  });

  it("keeps every blocker's feature and retryable flag, and a capability's warnings", () => {
    const caps = parseCapabilities({
      capabilities: { "invoices.issue": { available: false, blockers: [{ code: "feature_disabled", feature: "fiscalization", retryable: false }, { code: "certificate_missing", message: "m" }], warnings: ["w", 1] } },
    });
    const c = caps?.capabilities[0];
    assert.deepEqual(c?.blockers, [
      { code: "feature_disabled", message: undefined, feature: "fiscalization", retryable: false },
      { code: "certificate_missing", message: "m", feature: undefined, retryable: undefined },
    ]);
    assert.deepEqual(c?.warnings, ["w"]);
  });
});

describe("identity helpers over the client", () => {
  let mock: MockServer;
  before(async () => {
    mock = await startMock();
  });
  after(() => mock.close());

  it("returns the identity of the key", async () => {
    mock.handler = (_req, res) => json(res, 200, example("me.json"));
    const out = await getIdentity(client(mock, { registry: null }), { mode: "automated" });
    assert.equal(out.kind, "ok");
    assert.equal(out.kind === "ok" && out.value.key.label, "Webshop sync (DEMO)");
    assert.equal(mock.requests.at(-1)?.url, "/api/v1/demo/me");
  });

  it("reports a missing scope as an API error, not a network or authentication failure", async () => {
    mock.handler = (_req, res) => json(res, 403, example("error-forbidden.json"));
    const out = await getCapabilities(client(mock), { mode: "automated" });
    assert.equal(out.kind, "api-error");
    assert.ok(out.kind === "api-error" && out.status === 403 && out.error?.code === "forbidden");
    assert.deepEqual(out.kind === "api-error" && out.error?.requiredScopes, ["invoices.read"]);
  });

  it("goes through the policy: PROD automated reads need the opt-in", async () => {
    const out = await getIdentity(client(mock, { environment: "prod" }), { mode: "automated" });
    assert.ok(out.kind === "failed" && out.reason.startsWith("refused"));
  });
});

describe("test result primitives", () => {
  it("never reports a refused or unverifiable test as PASS", async () => {
    const s = skipped("t1", "unreleased", "not-released", "planned operation");
    assert.equal(s.status, "SKIPPED");
    const mock = await startMock((_req, res) => json(res, 200, example("me.json")));
    try {
      const c = client(mock, { environment: "prod" });
      const refused = await c.send({ operationId: "me" }, { mode: "automated" });
      assert.equal(expectStatus("t2", "me", refused, 200).status, "SKIPPED");
      const ok = await client(mock).send({ operationId: "me" }, { mode: "automated" });
      assert.equal(expectStatus("t3", "me", ok, 200).status, "PASS");
      assert.equal(expectStatus("t4", "me", ok, 401, "unauthorized").status, "FAIL");
    } finally {
      await mock.close();
    }
  });
});
