// Tests of the committed public files. They need no access to the private backend repository.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";
import { listOperations } from "../../scripts/contract/lib/publish.ts";
import { verifyPublishedFolder } from "../../scripts/contract/lib/verify.ts";
import { loadPublicationSettings } from "../../scripts/contract/settings.ts";
import { loadAllowlist, scanRepository, scanText } from "../../scripts/lib/scan.ts";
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
    const releaseIds = new Set(listOperations(release).map((o) => o.operationId));
    assert.ok(planned.every((o) => !releaseIds.has(o.operationId)));
    // Every operation is in exactly one of the two sets (a revision may have no planned operation at all).
    assert.equal(listOperations(preview).length, releaseIds.size + planned.length);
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

  // Fictional identifiers in the shapes the scanner looks for, assembled at run time so that this file itself
  // contains none of them.
  const fake = {
    phpClass: ["Inv", "Fake", "Ledger"].join(""),
    member: ["Inv", "Fake", "Service", ":", ":run"].join(""),
    table: ["tbl", "things"].join("_"),
    backendPath: ["docs", "internal", "fake-design.md"].join("/"),
    pseudo: ["input", "placeholder"].join("::"),
  };

  test("the scanner detects what it must, and does not print secrets", () => {
    const secret = `inv_prod_k7m2qd4x3a.${"Z".repeat(43)}`;
    const home = ["", "Users", "someone", "project"].join("/");
    const findings = scanText("docs/x.md", `key ${secret}\npath ${home}\nsee ${fake.member} and ${fake.table}`);
    assert.deepEqual(findings.map((f) => f.patternId).sort(), ["class-member", "easyinvoice-key", "prefixed-class", "table-name", "unix-home"]);
    assert.ok(findings.every((f) => !f.excerpt.includes(secret)));
    // Documented placeholders are not credentials.
    assert.deepEqual(scanText("docs/x.md", "Authorization: Bearer inv_demo_<company>.<secret>"), []);
    // Milestone identifiers are only forbidden in the published specification.
    assert.equal(scanText("openapi/openapi.yaml", "delivered in M04").length, 1);
    assert.equal(scanText("docs/roadmap.md", "API-DEV-M04").length, 0);
    // CSS pseudo-elements are not class members; secrets, paths and other internal shapes are still found in CSS.
    assert.deepEqual(scanText("ui/styles.css", `${fake.pseudo} { color: red }`), []);
    assert.equal(scanText("ui/styles.css", `/* see ${fake.table} */`).length, 1);
    assert.equal(scanText("docs/x.md", fake.pseudo).length, 1);
  });

  test("scripts and tests are checked for internal references too, with exceptions only for exact allow-listed text", () => {
    const leak = `// loads ${fake.phpClass} from ${fake.backendPath} into ${fake.table}\n`;
    for (const file of ["scripts/contract/lib/fake-tool.ts", "tests/contract/fake.test.ts", "packages/explorer/test/fake.test.ts", "scripts/contract/public-text.json"]) {
      assert.deepEqual(scanText(file, leak).map((f) => f.patternId).sort(), ["internal-doc-path", "prefixed-class", "table-name"], file);
    }
    // An allow-listed fixture text is accepted in its file only; any other match there is still found.
    const allowlist = [{ file: "tests/fixtures/fake.yaml", pattern: "table-name", match: fake.table, reason: "fixture" }];
    assert.deepEqual(scanText("tests/fixtures/fake.yaml", `${fake.table}\n`, undefined, allowlist), []);
    assert.equal(scanText("tests/fixtures/other.yaml", `${fake.table}\n`, undefined, allowlist).length, 1);
    assert.deepEqual(scanText("tests/fixtures/fake.yaml", `${fake.table} ${fake.phpClass}\n`, undefined, allowlist).map((f) => f.patternId), ["prefixed-class"]);
    // Secrets and absolute paths cannot be allow-listed.
    const home = ["", "Users", "someone"].join("/");
    assert.equal(scanText("tests/fixtures/fake.yaml", home, undefined, [{ file: "tests/fixtures/fake.yaml", pattern: "unix-home", match: home, reason: "x" }]).length, 1);
  });

  test("the allowlist holds only internal-reference exceptions, each still in use", () => {
    const entries = loadAllowlist(ROOT);
    assert.ok(entries.length > 0 && entries.every((e) => e.reason.trim() !== ""));
    const stale = scanRepository(ROOT, undefined, [...entries, { file: "tests/contract/published.test.ts", pattern: "table-name", match: ["tbl", "nothing"].join("_"), reason: "x" }]);
    assert.deepEqual(stale.map((f) => f.patternId), ["stale-allowlist-entry"]);
  });
});
