// The Core depends on neither the Explorer nor the CLI (nor the repository scripts): only Node.js built-ins, its
// own modules and the declared libraries.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const src = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "src");
const ALLOWED = new Set(["ajv/dist/2020.js", "ajv-formats", "yaml"]);

describe("Core dependency boundary", () => {
  it("imports only node: built-ins, its own modules, Ajv, ajv-formats and yaml", () => {
    for (const file of readdirSync(src).filter((f) => f.endsWith(".ts"))) {
      const text = readFileSync(path.join(src, file), "utf8");
      for (const m of text.matchAll(/^\s*(?:import|export)\b[^;]*?from\s+"([^"]+)"/gms)) {
        const spec = m[1] as string;
        const ok = spec.startsWith("node:") || (spec.startsWith("./") && !spec.includes("..")) || ALLOWED.has(spec);
        assert.ok(ok, `${file} imports ${spec}`);
      }
    }
  });

  it("declares exactly those libraries", () => {
    const pkg = JSON.parse(readFileSync(path.join(src, "..", "package.json"), "utf8")) as { dependencies: Record<string, string> };
    assert.deepEqual(Object.keys(pkg.dependencies).sort(), ["ajv", "ajv-formats", "yaml"]);
    for (const v of Object.values(pkg.dependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, "dependencies are pinned");
  });
});
