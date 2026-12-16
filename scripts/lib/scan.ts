// Public content scan of the repository: credentials, absolute paths and internal references.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  ABSOLUTE_PATH_PATTERNS,
  CREDENTIAL_PATTERNS,
  INTERNAL_REFERENCE_PATTERNS,
  MILESTONE_PATTERNS,
  displayMatch,
  findMatches,
  type ContentPattern,
} from "./patterns.ts";

export interface ScanFinding {
  file: string;
  line: number;
  patternId: string;
  excerpt: string;
}

/** Tooling and its synthetic fixtures contain internal-looking text on purpose; only secrets and paths apply. */
const TOOLING = /^(?:scripts|tests)\//;
/** Server-side file names are only forbidden in the specification: the examples folder has its own `.php` files. */
const PROSE_INTERNAL = INTERNAL_REFERENCE_PATTERNS.filter((p) => p.id !== "source-file");
/** In a stylesheet, `selector::pseudo-element` is CSS syntax, not a class member; every other rule still applies. */
const STYLESHEET_INTERNAL = PROSE_INTERNAL.filter((p) => p.id !== "class-member");

export function patternsFor(file: string): ContentPattern[] {
  const always = [...CREDENTIAL_PATTERNS, ...ABSOLUTE_PATH_PATTERNS];
  if (TOOLING.test(file)) return always;
  if (file.startsWith("openapi/")) return [...always, ...INTERNAL_REFERENCE_PATTERNS, ...MILESTONE_PATTERNS];
  if (file.endsWith(".css")) return [...always, ...STYLESHEET_INTERNAL];
  return [...always, ...PROSE_INTERNAL];
}

/** The files Git would commit: tracked and untracked, without ignored ones. */
export function repositoryFiles(root: string): string[] {
  const out = execFileSync("git", ["-C", root, "ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    encoding: "utf8",
  });
  return out.split("\0").filter((f) => f !== "").sort();
}

export function scanText(file: string, text: string, patterns: readonly ContentPattern[] = patternsFor(file)): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const m of findMatches(text, patterns)) {
    const line = text.slice(0, m.index).split("\n").length;
    findings.push({ file, line, patternId: m.pattern.id, excerpt: displayMatch(m) });
  }
  return findings;
}

export function scanRepository(root: string, files: string[] = repositoryFiles(root)): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const file of files) {
    let buffer: Buffer;
    try {
      buffer = readFileSync(path.join(root, file));
    } catch {
      continue; // deleted in the working tree
    }
    if (buffer.includes(0)) continue; // binary
    findings.push(...scanText(file, buffer.toString("utf8")));
  }
  return findings;
}
