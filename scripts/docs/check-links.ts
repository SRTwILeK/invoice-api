// Checks relative links in the repository's Markdown files: the target file must exist, and a `#fragment` into a
// Markdown file must name one of its headings. External links are not fetched (no network in checks).
//
//   npm run check:links

import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { repositoryFiles } from "../lib/scan.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

/** GitHub-style heading anchors. */
export function anchorsOf(markdown: string): Set<string> {
  const anchors = new Set<string>();
  const counts = new Map<string, number>();
  let inFence = false;
  for (const line of markdown.split("\n")) {
    if (/^\s*```/.test(line)) inFence = !inFence;
    if (inFence) continue;
    const m = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    if (!m?.[1]) continue;
    const base = m[1]
      .toLowerCase()
      .replace(/[`*~]|(?<!\w)_|_(?!\w)/g, "") // an underscore inside a word stays, as on GitHub
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[^\p{L}\p{N}\s_-]/gu, "")
      .trim()
      .replace(/\s/g, "-");
    const n = counts.get(base) ?? 0;
    counts.set(base, n + 1);
    anchors.add(n === 0 ? base : `${base}-${n}`);
  }
  return anchors;
}

export function checkLinks(root: string, files: string[]): string[] {
  const problems: string[] = [];
  const markdown = files.filter((f) => f.endsWith(".md"));
  for (const file of markdown) {
    const text = readFileSync(path.join(root, file), "utf8").replace(/```[\s\S]*?```/g, "");
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g)) {
      const target = m[1] as string;
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue; // http:, https:, mailto:
      const [rawPath, fragment] = target.split("#", 2) as [string, string | undefined];
      const resolved = rawPath === "" ? path.join(root, file) : path.resolve(path.dirname(path.join(root, file)), decodeURIComponent(rawPath));
      if (!existsSync(resolved)) {
        problems.push(`${file}: broken link ${target}`);
        continue;
      }
      if (fragment && resolved.endsWith(".md") && statSync(resolved).isFile()) {
        if (!anchorsOf(readFileSync(resolved, "utf8")).has(fragment)) problems.push(`${file}: no heading #${fragment} in ${rawPath || file}`);
      }
    }
  }
  return problems;
}

const isMain = process.argv[1] !== undefined && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const files = repositoryFiles(ROOT).filter((f) => !f.startsWith("node_modules/") && existsSync(path.join(ROOT, f)));
  const problems = checkLinks(ROOT, files);
  if (problems.length > 0) {
    console.error(`Link check failed:\n  - ${problems.join("\n  - ")}`);
    process.exit(1);
  }
  console.log(`Link check passed (${files.filter((f) => f.endsWith(".md")).length} Markdown files).`);
}
