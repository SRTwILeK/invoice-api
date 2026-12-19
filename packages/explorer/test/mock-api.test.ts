// The Explorer's mock API rejects credentials as the contract documents: the key is verified first (401
// unauthorized), then its environment (403 environment_mismatch). Checked by the Test Runner's own suites.

import assert from "node:assert/strict";
import { after, it } from "node:test";
import { ApiClient, createConnection, loadSpecification } from "@easyinvoice/api-core";
import { runTests } from "@easyinvoice/api-test-runner";
import { readFileSync } from "node:fs";
import { startMockApi } from "./mock-api.ts";

const mock = await startMockApi();
after(() => mock.close());

it("passes the Test Runner's authentication and environment suites", async () => {
  const registry = loadSpecification(readFileSync(new URL("../../../openapi/openapi.json", import.meta.url), "utf8"), { type: "release" });
  const client = new ApiClient(createConnection({ name: "mock", baseUrl: mock.baseUrl, environment: "demo" }, mock.keys.demo), { registry });
  const { results } = await runTests({ client, suites: ["authentication", "environment"] });
  assert.deepEqual(results.filter((r) => r.status === "FAIL").map((r) => `${r.id}: ${r.reason}`), []);
  assert.equal(results.find((r) => r.id === "authentication.wrong-environment-key")?.status, "PASS");
});

it("answers a valid key on the other environment's path with 403 environment_mismatch", async () => {
  const res = await fetch(`${mock.baseUrl}/api/v1/prod/me`, { headers: { Authorization: `Bearer ${mock.keys.demo}` } });
  assert.equal(res.status, 403);
  assert.equal(((await res.json()) as { error: { code: string } }).error.code, "environment_mismatch");
});
