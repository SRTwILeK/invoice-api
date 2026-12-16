// Verifies the committed `openapi/` folder without access to the private contract.
//
//   npm run verify:contract -- [--dir <folder>]

import path from "node:path";
import { parseArgs } from "node:util";
import { verifyPublishedFolder } from "./lib/verify.ts";
import { loadPublicationSettings, REPOSITORY_ROOT } from "./settings.ts";

const { values } = parseArgs({ options: { dir: { type: "string" } } });
const dir = path.resolve(REPOSITORY_ROOT, values.dir ?? "openapi");
const { config } = loadPublicationSettings();
const problems = await verifyPublishedFolder(dir, config);
if (problems.length > 0) {
  console.error(`Contract verification failed:\n  - ${problems.join("\n  - ")}`);
  process.exit(1);
}
console.log("Contract verification passed: both specifications are valid OpenAPI 3.1, consistent with each other and with the manifest.");
