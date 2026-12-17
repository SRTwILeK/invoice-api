// The UI's pure logic, tested without a browser: endpoint search and grouping, availability indicators, outcome
// presentation, routing, URL preview and formatting.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { parseCapabilities } from "@easyinvoice/api-core";
import { loadPublishedSpecs, specView } from "../src/server/specs.ts";
import { availability } from "../src/ui/lib/availability.ts";
import { formatBytes, formatDuration, prettyJson } from "../src/ui/lib/format.ts";
import { OUTCOMES } from "../src/ui/lib/outcome.ts";
import { parseRoute } from "../src/ui/lib/router.ts";
import { groupOperations, matchesQuery } from "../src/ui/lib/search.ts";
import { previewUrl } from "../src/ui/lib/url.ts";
import { REPOSITORY_ROOT } from "./mock-api.ts";

const specs = loadPublishedSpecs(path.join(REPOSITORY_ROOT, "openapi"));
const preview = specView("preview", specs.preview);
const release = specView("release", specs.release);
const caps = parseCapabilities(JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "examples", "responses", "capabilities.json"), "utf8")));

describe("endpoint navigation", () => {
  it("is generated from the specification, grouped by tag", () => {
    const groups = groupOperations(preview, { query: "", status: "all" });
    assert.equal(groups.reduce((n, g) => n + g.operations.length, 0), preview.operations.length);
    assert.equal(groups[0]?.tag, "identity");
    assert.ok(groups.length > 3);
  });

  it("searches path, id, summary, tags; method words match the method", () => {
    const me = release.operations.find((o) => o.operationId === "me");
    assert.ok(me);
    assert.ok(matchesQuery(me, "me"));
    assert.ok(matchesQuery(me, "GET /me"));
    assert.ok(!matchesQuery(me, "post"));
    const posts = groupOperations(preview, { query: "post invoices", status: "all" }).flatMap((g) => g.operations);
    assert.ok(posts.length > 0 && posts.every((o) => o.method === "POST" && /invoice/i.test(`${o.path} ${o.tags.join(" ")} ${o.summary}`)));
    assert.equal(groupOperations(preview, { query: "zzz-nothing", status: "all" }).length, 0);
  });

  it("separates implemented from planned operations", () => {
    const planned = groupOperations(preview, { query: "", status: "planned" }).flatMap((g) => g.operations);
    const available = groupOperations(preview, { query: "", status: "available" }).flatMap((g) => g.operations);
    assert.ok(planned.every((o) => o.status === "planned"));
    assert.equal(planned.length + available.length, preview.operations.length);
    assert.ok(available.length > 0 && available.every((o) => o.status === "available"));
    assert.deepEqual(available.map((o) => o.operationId).sort(), release.operations.map((o) => o.operationId).sort());
  });
});

describe("availability indicators", () => {
  it("claims nothing before a connection test", () => {
    const me = release.operations.find((o) => o.operationId === "me");
    assert.ok(me);
    assert.equal(availability(me, undefined, "demo").server, "not-checked");
  });

  it("uses the key's scopes and the server's capabilities", () => {
    assert.ok(caps);
    const me = release.operations.find((o) => o.operationId === "me");
    assert.ok(me);
    assert.equal(availability(me, caps, "demo").server, "available");
    // Implemented in the contract, but the example server reports the scope as not implemented: blocked.
    const list = preview.operations.find((o) => o.operationId === "invoicesList");
    assert.ok(list);
    const a = availability(list, caps, "demo");
    assert.equal(a.contract, "implemented");
    assert.deepEqual(a.missingScopes, ["invoices.read"]);
    assert.equal(a.server, "blocked");
    assert.ok(a.reasons.some((r) => r.includes("not_implemented")));
    const unknownScope = preview.operations.find((o) => o.scopes.length > 0 && !o.scopes.includes("invoices.read"));
    if (unknownScope) assert.notEqual(availability(unknownScope, caps, "demo").server, "available");
  });
});

describe("presentation helpers", () => {
  it("has a distinct label for every outcome kind", () => {
    const labels = Object.values(OUTCOMES).map((o) => o.label);
    assert.equal(new Set(labels).size, labels.length);
    for (const k of ["local-validation", "policy-refusal", "auth-failure", "network-failure", "api-error", "success"] as const) assert.ok(OUTCOMES[k]);
  });

  it("routes by hash", () => {
    assert.deepEqual(parseRoute("#/explorer/me"), { view: "explorer", params: ["me"] });
    assert.deepEqual(parseRoute("#/docs/errors/error-envelope"), { view: "docs", params: ["errors", "error-envelope"] });
    assert.deepEqual(parseRoute(""), { view: "overview", params: [] });
    assert.deepEqual(parseRoute("#/nonsense"), { view: "overview", params: [] });
  });

  it("previews URLs and formats values", () => {
    assert.equal(previewUrl("https://x.example/", "demo", "/invoices/{id}", { id: "a b" }, [{ name: "limit", value: "5", enabled: true }, { name: "off", value: "1", enabled: false }]), "https://x.example/api/v1/demo/invoices/a%20b?limit=5");
    assert.equal(formatBytes(2048), "2.0 KB");
    assert.equal(formatDuration(1500), "1.50 s");
    assert.equal(prettyJson('{"a":1}'), '{\n  "a": 1\n}');
  });
});
