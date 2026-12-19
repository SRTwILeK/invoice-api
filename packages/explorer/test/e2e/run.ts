// Runs the real-browser tests (npm run test:e2e) and refuses a success that proves nothing: no browser, or no test
// executed, is a failure with the reason. Arguments: the test files to run (default: every *.e2e.ts of this folder).

import { readdirSync } from "node:fs";
import path from "node:path";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { fileURLToPath } from "node:url";
import { BROWSER_REQUIRED, findBrowser } from "./browser.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
const files = process.argv.length > 2
  ? process.argv.slice(2).map((f) => path.resolve(f))
  : readdirSync(here).filter((f) => f.endsWith(".e2e.ts")).sort().map((f) => path.join(here, f));

const executable = findBrowser();
if (!executable) {
  console.error(`Browser tests FAILED: ${BROWSER_REQUIRED}`);
  process.exit(1);
}
console.log(`Browser: ${executable}`);

let executed = 0;
let failed = 0;
// A file without any test is reported by node:test as one passing test named after the file: it does not count.
const isFile = (name: string) => files.some((f) => f === path.resolve(name) || path.basename(f) === path.basename(name));
const stream = run({ files, concurrency: true });
stream.on("test:pass", (t) => {
  if (t.details.type !== "suite" && t.skip === undefined && t.todo === undefined && !isFile(t.name)) executed++;
});
stream.on("test:fail", (t) => {
  failed++;
  if (t.details.type !== "suite" && !isFile(t.name)) executed++;
});
stream.on("end", () => {
  if (failed > 0) process.exitCode = 1;
  else if (executed === 0) {
    console.error("Browser tests FAILED: no test was executed.");
    process.exitCode = 1;
  } else console.log(`Browser tests passed: ${executed} executed.`);
});
stream.compose(new spec()).pipe(process.stdout);
