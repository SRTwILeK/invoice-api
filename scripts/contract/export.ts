// Contract export: the private backend contract -> the public `openapi/` files.
//
//   npm run export:contract -- [--source <contract.yaml>] [--out <folder>] [--check] [--allow-uncommitted]
//                              [--config <publication.config.json>] [--rules <public-text.json>]
//
// The source is only read. Git is used read-only (no optional locks), to make sure the exported text is the
// committed text of a real revision. The private commit id is printed locally and never written to a file.

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { PublicationError } from "./lib/publish.ts";
import { OUTPUT_FILES, runExport } from "./lib/run.ts";
import { loadPublicationSettings, REPOSITORY_ROOT } from "./settings.ts";

const DEFAULT_SOURCE = path.join("..", "invoice", "docs", "api", "openapi.yaml");

function git(cwd: string, args: string[]): string {
  return execFileSync("git", ["--no-optional-locks", "-C", cwd, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, GIT_OPTIONAL_LOCKS: "0" },
  });
}

interface SourceRevision {
  commit: string | null;
  problem: string | null;
  /** The committed text of the source (LF line breaks as stored by git), when it could be read. */
  committedText: string | null;
}

const toLf = (text: string): string => text.replace(/\r\n/g, "\n");

/**
 * The commit the source file is committed in, or why the file cannot be tied to one. Every git call runs in the
 * file's own folder with paths relative to it (`HEAD:./name`), so no path arithmetic is needed (symlinked temp
 * folders, Windows drive letters and short names).
 */
function sourceRevision(sourcePath: string, sourceText: string): SourceRevision {
  const dir = path.dirname(sourcePath);
  const name = path.basename(sourcePath);
  let commit: string;
  try {
    commit = git(dir, ["rev-parse", "HEAD"]).trim();
  } catch {
    return { commit: null, problem: "the source file is not inside a git working tree with a commit", committedText: null };
  }
  let committed: string;
  try {
    const status = git(dir, ["status", "--porcelain", "--", name]).trim();
    if (status !== "") return { commit, problem: `the source file has uncommitted changes (${status})`, committedText: null };
    committed = git(dir, ["show", `HEAD:./${name}`]);
  } catch {
    return { commit, problem: "the source file is not committed in this repository", committedText: null };
  }
  // A checkout may convert line breaks (Windows); the content must otherwise be identical.
  if (toLf(committed) !== toLf(sourceText)) {
    return { commit, problem: "the source file differs from its committed version", committedText: null };
  }
  return { commit, problem: null, committedText: committed };
}

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      out: { type: "string" },
      check: { type: "boolean", default: false },
      "allow-uncommitted": { type: "boolean", default: false },
      config: { type: "string" },
      rules: { type: "string" },
    },
  });
  const sourcePath = path.resolve(REPOSITORY_ROOT, values.source ?? DEFAULT_SOURCE);
  const outDir = path.resolve(REPOSITORY_ROOT, values.out ?? "openapi");

  if (!existsSync(sourcePath)) {
    console.error(`Source contract not found: ${values.source ?? DEFAULT_SOURCE}`);
    console.error("Pass --source <path to the backend contract openapi.yaml>.");
    return 2;
  }
  const fileText = readFileSync(sourcePath, "utf8");

  const revision = sourceRevision(sourcePath, fileText);
  if (revision.problem !== null) {
    if (!values["allow-uncommitted"]) {
      console.error(`Refusing to export: ${revision.problem}.`);
      console.error("A published export must come from a committed contract revision (--allow-uncommitted overrides for local trials).");
      return 2;
    }
    console.warn(`Warning: ${revision.problem}; exporting anyway (--allow-uncommitted).`);
  }
  // Export the committed text, so that the result does not depend on how the checkout stores line breaks.
  const sourceText = revision.committedText ?? toLf(fileText);

  const settings = loadPublicationSettings(
    values.config ? path.resolve(REPOSITORY_ROOT, values.config) : undefined,
    values.rules ? path.resolve(REPOSITORY_ROOT, values.rules) : undefined,
  );
  const output = await runExport({ sourceText, ...settings });

  if (values.check) {
    const differing = OUTPUT_FILES.filter((f) => {
      const file = path.join(outDir, f);
      return !existsSync(file) || readFileSync(file, "utf8") !== output.files[f];
    });
    if (differing.length > 0) {
      console.error(`The committed export is out of date: ${differing.join(", ")}`);
      return 1;
    }
    console.log("The export in the output folder is up to date.");
    return 0;
  }

  mkdirSync(outDir, { recursive: true });
  for (const name of OUTPUT_FILES) {
    const target = path.join(outDir, name);
    const temporary = `${target}.tmp`;
    writeFileSync(temporary, output.files[name] as string, "utf8");
    renameSync(temporary, target);
  }

  const { report } = output.result;
  const [release, preview] = output.manifest.specifications as Array<Record<string, number>>;
  console.log(`Exported contract revision ${String((output.manifest.api as Record<string, unknown>).contractRevision)}`);
  console.log(`  source commit (local only, not published): ${revision.commit ?? "unknown"}`);
  console.log(`  release: ${release?.operationCount} operations, ${release?.schemaCount} schemas, ${release?.pathCount} paths`);
  console.log(`  preview: ${preview?.operationCount} operations (${preview?.availableOperationCount} available, ${preview?.plannedOperationCount} planned), ${preview?.schemaCount} schemas`);
  console.log(`  removed extensions: ${JSON.stringify(report.removedExtensions)}`);
  console.log(`  texts rewritten: ${report.rewrittenTexts}, removed: ${report.removedTexts}`);
  console.log(`  release pruned: ${report.releaseRemovedPaths.length} paths, ${report.releaseRemovedComponents.length} components, ${report.releaseRemovedTags.length} tags`);
  const shown = path.relative(REPOSITORY_ROOT, outDir);
  console.log(`  written to ${shown.startsWith("..") ? outDir : `${shown}/`}`);
  return 0;
}

main().then(
  (code) => process.exit(code),
  (error: unknown) => {
    if (error instanceof PublicationError) {
      console.error(error.message);
      process.exit(1);
    }
    console.error(error);
    process.exit(1);
  },
);
