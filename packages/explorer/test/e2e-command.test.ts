// The browser test command must not succeed without proof: no browser, or no executed test, ends with exit code 1.

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("./e2e/run.ts", import.meta.url));
const dir = mkdtempSync(path.join(os.tmpdir(), "explorer-e2e-command-"));
after(() => rmSync(dir, { recursive: true, force: true }));

function command(browser: string, source: string) {
  const file = path.join(dir, "sample.e2e.mjs");
  writeFileSync(file, source);
  // Without NODE_TEST_CONTEXT: the command is a test run of its own, not a part of this one.
  const { NODE_TEST_CONTEXT: _context, ...env } = process.env;
  const r = spawnSync(process.execPath, [script, file], { encoding: "utf8", env: { ...env, EXPLORER_E2E_BROWSER: browser } });
  return { code: r.status, text: r.stdout + r.stderr };
}

describe("npm run test:e2e", () => {
  it("fails when no browser is found and names EXPLORER_E2E_BROWSER", () => {
    const r = command(path.join(dir, "no-browser"), `import { it } from "node:test"; it("runs", () => {});`);
    assert.equal(r.code, 1);
    assert.match(r.text, /EXPLORER_E2E_BROWSER/);
  });

  // Any existing file serves as the browser here: the samples do not start it.
  it("fails when no test was executed: an empty file, or only skipped tests", () => {
    for (const source of ["", `import { it } from "node:test"; it.skip("later", () => {});`]) {
      const r = command(process.execPath, source);
      assert.equal(r.code, 1, r.text);
      assert.match(r.text, /no test was executed/);
    }
  });

  it("fails with a failing test and passes with a passing one, stating the count", () => {
    assert.equal(command(process.execPath, `import { it } from "node:test"; it("breaks", () => { throw new Error("x"); });`).code, 1);
    const r = command(process.execPath, `import { it } from "node:test"; it("runs", () => {});`);
    assert.equal(r.code, 0, r.text);
    assert.match(r.text, /1 executed/);
  });
});
