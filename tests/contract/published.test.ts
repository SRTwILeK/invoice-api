// Tests of the committed public files. They need no access to the private backend repository.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { listOperations } from "../../scripts/contract/lib/publish.ts";
import { verifyPublishedFolder } from "../../scripts/contract/lib/verify.ts";
import { loadPublicationSettings } from "../../scripts/contract/settings.ts";
import { scanRepository, scanText } from "../../scripts/lib/scan.ts";
import { ROOT } from "./helpers.ts";

const OPENAPI = path.join(ROOT, "openapi");
const published = existsSync(path.join(OPENAPI, "manifest.json"));

describe("published contract (openapi/)", { skip: published ? false : "openapi/ has not been exported yet" }, () => {
  test("is valid, consistent and matches its manifest", async () => {
    const { config } = loadPublicationSettings();
    assert.deepEqual(await verifyPublishedFolder(OPENAPI, config), []);
  });

  test("the release specification contains only available operations; the preview keeps the planned ones", () => {
    const release = JSON.parse(readFileSync(path.join(OPENAPI, "openapi.json"), "utf8"));
    const preview = JSON.parse(readFileSync(path.join(OPENAPI, "openapi-preview.json"), "utf8"));
    assert.ok(listOperations(release).every((o) => o.status === "available"));
    const planned = listOperations(preview).filter((o) => o.status === "planned");
    assert.ok(planned.length > 0);
    const releaseIds = new Set(listOperations(release).map((o) => o.operationId));
    assert.ok(planned.every((o) => !releaseIds.has(o.operationId)));
  });

  test("carries the approved licences (D08) and the configured documentation URL (D11)", () => {
    const { config } = loadPublicationSettings();
    for (const name of ["openapi.json", "openapi-preview.json"]) {
      const doc = JSON.parse(readFileSync(path.join(OPENAPI, name), "utf8"));
      assert.deepEqual(doc.info.license, { name: "MIT", identifier: "MIT" });
      assert.equal(doc.externalDocs.url, config.documentationBaseUrl);
    }
    const manifest = JSON.parse(readFileSync(path.join(OPENAPI, "manifest.json"), "utf8"));
    assert.deepEqual(manifest.licenses, { specification: "MIT", documentation: "CC-BY-4.0" });
  });
});

describe("public content safety", () => {
  test("the repository contains no credentials, absolute paths or internal references", () => {
    const findings = scanRepository(ROOT);
    assert.deepEqual(findings.map((f) => `${f.file}:${f.line} ${f.patternId} ${f.excerpt}`), []);
  });

  test("the scanner detects what it must, and does not print secrets", () => {
    const secret = `inv_prod_k7m2qd4x3a.${"Z".repeat(43)}`;
    const home = ["", "Users", "someone", "project"].join("/");
    const findings = scanText("docs/x.md", `key ${secret}\npath ${home}\nsee InvFakeService::run and tbl_things`);
    assert.deepEqual(findings.map((f) => f.patternId).sort(), ["class-member", "easyinvoice-key", "prefixed-class", "table-name", "unix-home"]);
    assert.ok(findings.every((f) => !f.excerpt.includes(secret)));
    // Documented placeholders are not credentials.
    assert.deepEqual(scanText("docs/x.md", "Authorization: Bearer inv_demo_<company>.<secret>"), []);
    // Milestone identifiers are only forbidden in the published specification.
    assert.equal(scanText("openapi/openapi.yaml", "delivered in M04").length, 1);
    assert.equal(scanText("docs/roadmap.md", "API-DEV-M04").length, 0);
    // CSS pseudo-elements are not class members; secrets, paths and other internal shapes are still found in CSS.
    assert.deepEqual(scanText("ui/styles.css", "input::placeholder { color: red }"), []);
    assert.equal(scanText("ui/styles.css", "/* see tbl_things */").length, 1);
    assert.equal(scanText("docs/x.md", "input::placeholder").length, 1);
  });
});
