// Public content scan: run before every commit and in CI.
//
//   npm run check:content
//
// Fails on credential-shaped strings and absolute paths anywhere, and on internal backend references in every
// public file: documentation, examples, the published specification, scripts, tests and fixtures. Intentional
// fixture text is allowed only by exact entries in scripts/lib/content-allowlist.json. Matches of credentials are
// shown redacted.

import path from "node:path";
import { fileURLToPath } from "node:url";
import { repositoryFiles, scanRepository } from "./lib/scan.ts";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const files = repositoryFiles(root);
const findings = scanRepository(root, files);
if (findings.length > 0) {
  console.error(`Public content check failed (${findings.length} findings):`);
  for (const f of findings) console.error(`  ${f.file}:${f.line}  ${f.patternId}  ${f.excerpt}`);
  process.exit(1);
}
console.log(`Public content check passed (${files.length} files).`);
