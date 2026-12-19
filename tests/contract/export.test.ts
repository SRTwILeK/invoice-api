// Tests of the contract export against the synthetic fixture contract (tests/fixtures/contract).

import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, statSync, copyFileSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, test } from "node:test";
import { isDeepStrictEqual } from "node:util";
import { parse } from "yaml";
import { walk, type JsonObject } from "../../scripts/contract/lib/json.ts";
import { checkRefs, listOperations, PublicationError, sha256 } from "../../scripts/contract/lib/publish.ts";
import { OUTPUT_FILES } from "../../scripts/contract/lib/run.ts";
import { validateOpenApi31 } from "../../scripts/contract/lib/validate.ts";
import { verifyPublishedFolder } from "../../scripts/contract/lib/verify.ts";
import { exportFixture, fixtureConfig, fixtureRules, fixtureSource, FIXTURES, ROOT } from "./helpers.ts";

const PUBLIC_EXTENSIONS = fixtureConfig().publicExtensions;

function json(files: Record<string, string>, name: string): JsonObject {
  return JSON.parse(files[name] as string) as JsonObject;
}

function extensionCounts(doc: JsonObject): Map<string, number> {
  const counts = new Map<string, number>();
  for (const e of walk(doc)) {
    const key = e.path[e.path.length - 1];
    const parent = e.path[e.path.length - 2];
    if (typeof key === "string" && key.startsWith("x-") && parent !== "properties") counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return counts;
}

function allStrings(doc: JsonObject): string {
  const parts: string[] = [];
  for (const e of walk(doc)) {
    if (typeof e.path[e.path.length - 1] === "string") parts.push(String(e.path[e.path.length - 1]));
    if (typeof e.value === "string") parts.push(e.value);
  }
  return parts.join("\n");
}

function runCli(args: string[]) {
  return spawnSync(process.execPath, [path.join(ROOT, "scripts", "contract", "export.ts"), ...args], { encoding: "utf8" });
}

describe("contract export", () => {
  test("1. the export does not modify the source file", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ei-export-"));
    try {
      const source = path.join(dir, "contract.yaml");
      copyFileSync(path.join(FIXTURES, "source.yaml"), source);
      const before = { bytes: readFileSync(source), mtime: statSync(source).mtimeMs };
      const out = path.join(dir, "out");
      const result = runCli([
        "--source", source, "--out", out, "--allow-uncommitted",
        "--config", path.join(FIXTURES, "publication.config.json"),
        "--rules", path.join(FIXTURES, "public-text.json"),
      ]);
      assert.equal(result.status, 0, result.stderr);
      assert.deepEqual(readFileSync(source), before.bytes);
      assert.equal(statSync(source).mtimeMs, before.mtime);
      assert.deepEqual(readdirSync(dir).sort(), ["contract.yaml", "out"]);
      assert.deepEqual(readdirSync(out).sort(), [...OUTPUT_FILES].sort());
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("1b. the transform never mutates its parsed input (the input is frozen)", async () => {
    // runExport deep-freezes the parsed source; any write would throw in strict mode.
    await assert.doesNotReject(exportFixture());
  });

  test("1c. a source outside a committed git revision is refused without --allow-uncommitted", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ei-export-"));
    try {
      const source = path.join(dir, "contract.yaml");
      copyFileSync(path.join(FIXTURES, "source.yaml"), source);
      const result = runCli(["--source", source, "--out", path.join(dir, "out"),
        "--config", path.join(FIXTURES, "publication.config.json"), "--rules", path.join(FIXTURES, "public-text.json")]);
      assert.equal(result.status, 2);
      assert.match(result.stderr, /Refusing to export/);
      assert.deepEqual(readdirSync(dir), ["contract.yaml"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("1d. a committed source in a git repository is accepted", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "ei-export-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@example.invalid", "-c", "commit.gpgsign=false", ...args], { stdio: "ignore" });
      git("init", "-q");
      copyFileSync(path.join(FIXTURES, "source.yaml"), path.join(dir, "contract.yaml"));
      git("add", "contract.yaml");
      git("commit", "-q", "-m", "fixture");
      const result = runCli(["--source", path.join(dir, "contract.yaml"), "--out", path.join(dir, "out"),
        "--config", path.join(FIXTURES, "publication.config.json"), "--rules", path.join(FIXTURES, "public-text.json")]);
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(readFileSync(path.join(dir, "out", "manifest.json"), "utf8"), /"commit"/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("2. YAML and JSON are semantically identical (YAML 1.1 and 1.2 readings)", async () => {
    const { files } = await exportFixture();
    for (const [yamlName, jsonName] of [["openapi.yaml", "openapi.json"], ["openapi-preview.yaml", "openapi-preview.json"]] as const) {
      const fromJson = json(files, jsonName);
      assert.deepEqual(parse(files[yamlName] as string, { version: "1.2" }), fromJson);
      assert.deepEqual(parse(files[yamlName] as string, { version: "1.1" }), fromJson);
    }
    // Strings that YAML 1.1 reads as booleans stay strings.
    const release = json(files, "openapi.json");
    assert.deepEqual((release as any).components.schemas.Status.properties.switch.enum, ["on", "off"]);
    assert.match(files["openapi.yaml"] as string, /- "on"/);
  });

  test("3. the release specification has no planned operation", async () => {
    const { files, result } = await exportFixture();
    const ops = listOperations(json(files, "openapi.json"));
    assert.deepEqual(ops.map((o) => `${o.method} ${o.path}`), ["GET /ping", "GET /status"]);
    assert.ok(ops.every((o) => o.status === "available"));
    // Emptied path items are removed, including one with only path-level parameters left.
    assert.deepEqual(result.report.releaseRemovedPaths, ["/widgets", "/widgets/{id}"]);
    assert.deepEqual(Object.keys((json(files, "openapi.json") as any).paths), ["/ping", "/status"]);
  });

  test("3b. the release drops components and tags only planned operations used", async () => {
    const { files, result } = await exportFixture();
    const release = json(files, "openapi.json") as any;
    assert.deepEqual(Object.keys(release.components.schemas), ["Error", "Pong", "Timestamp", "Status"]);
    assert.equal(release.components.parameters, undefined);
    assert.deepEqual(release.tags.map((t: any) => t.name), ["health"]);
    assert.deepEqual(result.report.releaseRemovedComponents.sort(), [
      "parameters/id", "parameters/limit", "schemas/Widget", "schemas/WidgetList", "schemas/WidgetPart",
    ]);
    // Transitively referenced schemas stay (Pong -> Timestamp).
    assert.ok(release.components.schemas.Timestamp);
  });

  test("3c. a planned webhook is in the preview only, an available one also in the release", async () => {
    const hook = (id: string, status: string, schema: string) => `  ${id}:
    post:
      operationId: ${id}
      tags: [hooks]
      x-status: ${status}
      requestBody: {content: {application/json: {schema: {$ref: "#/components/schemas/${schema}"}}}}
      responses: {"200": {description: OK}}
`;
    const source = fixtureSource();
    const planned = await exportFixture({ sourceText: `${source}\nwebhooks:\n${hook("widgetMade", "planned", "Widget")}` });
    const release = json(planned.files, "openapi.json") as any;
    assert.equal(release.webhooks, undefined);
    assert.equal(release.components.schemas.Widget, undefined);
    assert.deepEqual(Object.keys((json(planned.files, "openapi-preview.json") as any).webhooks), ["widgetMade"]);
    const both = await exportFixture({ sourceText: `${source}\nwebhooks:\n${hook("widgetMade", "planned", "Widget")}${hook("ponged", "available", "Pong")}` });
    assert.deepEqual(Object.keys((json(both.files, "openapi.json") as any).webhooks), ["ponged"]);
  });

  test("4. the preview specification keeps the planned operations", async () => {
    const { files } = await exportFixture();
    const ops = listOperations(json(files, "openapi-preview.json"));
    assert.equal(ops.length, 5);
    assert.deepEqual(ops.filter((o) => o.status === "planned").map((o) => o.operationId), ["widgetsList", "widgetCreate", "widgetGet"]);
    const preview = json(files, "openapi-preview.json") as any;
    assert.deepEqual(Object.keys(preview.components.schemas).sort(), ["Error", "Pong", "Status", "Timestamp", "Widget", "WidgetList", "WidgetPart"]);
  });

  test("5. every $ref resolves, and an unresolvable $ref stops the export", async () => {
    const { files } = await exportFixture();
    for (const name of ["openapi.json", "openapi-preview.json"]) assert.deepEqual(checkRefs(json(files, name)), []);
    const broken = fixtureSource().replace('$ref: "#/components/schemas/WidgetPart"', '$ref: "#/components/schemas/Missing"');
    await assert.rejects(exportFixture({ sourceText: broken }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.includes("does not resolve")));
  });

  test("6. both outputs are valid OpenAPI 3.1, and an invalid contract is refused", async () => {
    const { files } = await exportFixture();
    for (const name of ["openapi.json", "openapi-preview.json"]) {
      const outcome = await validateOpenApi31(json(files, name));
      assert.deepEqual(outcome.problems, []);
    }
    const invalid = fixtureSource().replace("      operationId: status\n", "      operationId: status\n      parameters: [{name: q}]\n");
    await assert.rejects(exportFixture({ sourceText: invalid }), PublicationError);
    await assert.rejects(exportFixture({ sourceText: fixtureSource().replace("openapi: 3.1.0", "openapi: 3.0.3") }), /only OpenAPI 3.1/);
  });

  test("7. internal milestone identifiers and backend-internal extensions do not reach the output", async () => {
    const { files, result } = await exportFixture();
    assert.deepEqual(result.report.removedExtensions, { "x-deferred-routes": 1, "x-unrouted-scopes": 1, "x-milestone": 5 });
    for (const name of OUTPUT_FILES) {
      const text = files[name] as string;
      assert.doesNotMatch(text, /x-milestone|x-deferred-routes|x-unrouted-scopes/, name);
      assert.doesNotMatch(text, /\bM0\d\b|PRJ-07|FAKE-02|OD-ABC-3|WidgetStore|docs\/internal/, name);
    }
  });

  test("8. public vendor extensions are preserved unchanged", async () => {
    const { files } = await exportFixture();
    const preview = json(files, "openapi-preview.json") as any;
    const counts = extensionCounts(preview);
    for (const name of counts.keys()) assert.ok(PUBLIC_EXTENSIONS.includes(name), name);
    assert.equal(counts.get("x-status"), 5);
    assert.equal(counts.get("x-scopes"), 5);
    assert.equal(counts.get("x-scope"), 1);
    assert.deepEqual(preview.paths["/widgets"].post["x-conditional-scopes"], {
      description: "added by the server from the request body",
      kind: { premium: ["widgets.premium"] },
    });
    assert.deepEqual(preview.paths["/status"].get["x-access-models"], ["company"]);
    const release = json(files, "openapi.json") as any;
    assert.equal(release.components.schemas.Status.properties.secret_field["x-scope"], "status.secrets");
    // A schema property that is merely named like a keyword is not touched.
    assert.deepEqual(preview.components.schemas.Widget.properties.description, { type: "string", description: "free text of the widget" });
  });

  test("8b. an unknown vendor extension stops the export", async () => {
    const source = fixtureSource().replace("      x-milestone: M01\n", "      x-milestone: M01\n      x-internal-owner: team-a\n");
    await assert.rejects(exportFixture({ sourceText: source }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.includes('unknown vendor extension "x-internal-owner"')));
  });

  test("9. the licence follows decision D08 and the documentation URL is configurable (D11)", async () => {
    const { files, manifest } = await exportFixture();
    for (const name of ["openapi.json", "openapi-preview.json"]) {
      const doc = json(files, name) as any;
      assert.deepEqual(doc.info.license, { name: "MIT", identifier: "MIT" });
      assert.equal(doc.externalDocs.url, "https://docs.example.invalid/billing");
      assert.match(doc.externalDocs.description, /CC BY 4\.0/);
      assert.match(doc.info.description, /https:\/\/docs\.example\.invalid\/billing \(CC BY 4\.0\)/);
    }
    assert.deepEqual(manifest.licenses, { specification: "MIT", documentation: "CC-BY-4.0" });
    const config = { ...fixtureConfig(), documentationBaseUrl: "https://elsewhere.example.invalid/docs" };
    const moved = await exportFixture({ config });
    assert.equal((json(moved.files, "openapi.json") as any).externalDocs.url, "https://elsewhere.example.invalid/docs");
  });

  test("10. the export is deterministic", async () => {
    const first = await exportFixture();
    const second = await exportFixture();
    assert.deepEqual(first.files, second.files);
    assert.doesNotMatch(first.files["manifest.json"] as string, /generated|timestamp|"commit"/i);
  });

  test("11. no internal text gets through: unclassified text and stale rules stop the export", async () => {
    const leaked = fixtureSource().replace("summary: Create a widget", "summary: Create a widget (handled by `WidgetStore::create`)");
    await assert.rejects(exportFixture({ sourceText: leaked }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.startsWith("/paths/~1widgets/post/summary: unclassified internal content")));

    // A project identifier with a suffix letter (a sub-project) is internal too.
    const project = fixtureSource().replace("summary: Create a widget", "summary: Create a widget (ABCDE-01G)");
    await assert.rejects(exportFixture({ sourceText: project }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.startsWith("/paths/~1widgets/post/summary: unclassified internal content")));

    const changed = fixtureSource().replace("summary: List widgets (WidgetStore::list)", "summary: List widgets (WidgetStore::listAll)");
    await assert.rejects(exportFixture({ sourceText: changed }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.includes("source text changed")));

    const rules = fixtureRules();
    rules.texts["/paths/~1nowhere/get/summary"] = { sourceSha256: sha256("x"), text: "y" };
    await assert.rejects(exportFixture({ rules }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.includes("stale rule")));
  });

  test("11b. credential-shaped strings are refused even where no text rule applies", async () => {
    const secret = `inv_demo_abcd1234.${"Q".repeat(43)}`;
    const source = fixtureSource().replace('bearerFormat: "exk_<env>_<account>.<secret>"', `bearerFormat: "${secret}"`);
    await assert.rejects(exportFixture({ sourceText: source }), (e: unknown) =>
      e instanceof PublicationError && e.problems.some((p) => p.includes("easyinvoice-key") && !p.includes(secret)));
  });

  test("the manifest describes both specifications and verifies against the files", async () => {
    const { files, manifest } = await exportFixture();
    const m = manifest as any;
    assert.equal(m.api.version, "v1");
    assert.equal(m.api.contractRevision, "2030-01-15");
    assert.equal(m.api.sourceSha256, sha256(fixtureSource()));
    assert.equal(m.release.status, "candidate");
    assert.deepEqual(m.specifications.map((s: any) => [s.type, s.operationCount, s.availableOperationCount, s.plannedOperationCount, s.schemaCount]), [
      ["release", 2, 2, 0, 4],
      ["preview", 5, 2, 3, 7],
    ]);
    assert.ok(m.operations.every((o: any) => o.released === false), "nothing is released while the status is candidate");
    assert.deepEqual(m.operations.filter((o: any) => o.inReleaseSpecification).map((o: any) => o.operationId), ["ping", "status"]);

    const dir = mkdtempSync(path.join(tmpdir(), "ei-verify-"));
    try {
      const { writeFileSync } = await import("node:fs");
      for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
      assert.deepEqual(await verifyPublishedFolder(dir, fixtureConfig()), []);
      writeFileSync(path.join(dir, "openapi.yaml"), `${files["openapi.yaml"]}# tampered\n`);
      const problems = await verifyPublishedFolder(dir, fixtureConfig());
      assert.ok(problems.some((p) => p.includes("checksum of openapi.yaml")), problems.join("\n"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("released operations are flagged only when the release status is released", async () => {
    const { manifest } = await exportFixture({ config: { ...fixtureConfig(), releaseStatus: "released" } });
    const released = (manifest as any).operations.filter((o: any) => o.released).map((o: any) => o.operationId);
    assert.deepEqual(released, ["ping", "status"]);
  });

  test("outputs carry no trace of the synthetic internal content", async () => {
    const { files } = await exportFixture();
    const text = allStrings(json(files, "openapi-preview.json"));
    assert.ok(!isDeepStrictEqual(text, ""));
    assert.doesNotMatch(text, /Proprietary|::|docs\/internal/);
  });
});
