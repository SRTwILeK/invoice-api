// The Test Runner page's presentation logic: filtering, grouping (failures first), progress and labels.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { CATEGORY_LABEL, countOf, formatElapsed, groupResults, matchesFilter, progressPercent } from "../src/ui/lib/runner-model.ts";
import type { ResultCategory, TestRunResult } from "../src/server/types.ts";

function result(id: string, suite: TestRunResult["suite"], status: TestRunResult["status"]): TestRunResult {
  return {
    id, title: id, suite, status, category: undefined, skipReason: undefined, reason: undefined, verification: "remote", startedAt: "", durationMs: 1,
    expected: undefined, actual: undefined, checks: [], request: undefined, response: undefined, transportError: undefined, refusal: undefined, builder: undefined,
  };
}

const results = [result("a", "connection", "PASS"), result("b", "connection", "FAIL"), result("c", "smoke", "SKIPPED"), result("d", "smoke", "PASS")];
const suites = [{ id: "connection" as const, title: "Connection", total: 2 }, { id: "smoke" as const, title: "Smoke", total: 3 }];

describe("Test Runner page logic", () => {
  it("filters by status", () => {
    assert.deepEqual(results.filter((r) => matchesFilter(r, "failed")).map((r) => r.id), ["b"]);
    assert.deepEqual(results.filter((r) => matchesFilter(r, "skipped")).map((r) => r.id), ["c"]);
    assert.equal(results.filter((r) => matchesFilter(r, "all")).length, 4);
  });

  it("groups by suite in run order, failures first, with counts of every result", () => {
    const groups = groupResults({ suites, results }, "all");
    assert.deepEqual(groups.map((g) => g.id), ["connection", "smoke"]);
    assert.deepEqual(groups[0]?.shown.map((r) => r.id), ["b", "a"]);
    assert.deepEqual(groups[1]?.shown.map((r) => r.id), ["c", "d"]);
    const passed = groupResults({ suites, results }, "passed");
    assert.deepEqual(passed[0]?.counts, { total: 2, passed: 1, failed: 1, skipped: 0 }, "counts ignore the filter");
    assert.deepEqual(countOf(results), { total: 4, passed: 2, failed: 1, skipped: 1 });
  });

  it("computes progress and elapsed time", () => {
    assert.equal(progressPercent({ total: 5, counts: { total: 2, passed: 2, failed: 0, skipped: 0 } }), 40);
    assert.equal(progressPercent({ total: 0, counts: { total: 0, passed: 0, failed: 0, skipped: 0 } }), 0);
    assert.equal(formatElapsed(4200), "4 s");
    assert.equal(formatElapsed(125_000), "2 min 05 s");
  });

  it("has a label for every result category", () => {
    const all: ResultCategory[] = ["unexpected-response", "api-error", "contract-mismatch", "business-assertion", "authentication", "missing-permission", "not-available", "missing-prerequisite", "not-configured", "network", "timeout", "tls", "policy-refusal", "prod-restricted", "rate-limited", "not-verifiable", "cancelled"];
    for (const c of all) assert.ok(CATEGORY_LABEL[c], c);
  });
});
