// Public content scan of the repository: credentials, absolute paths and internal references.

import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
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

/**
 * Server-side file names are only forbidden in the specification and in tooling: the examples folder and the
 * documentation name the public PHP example.
 */
const PROSE_INTERNAL = INTERNAL_REFERENCE_PATTERNS.filter((p) => p.id !== "source-file");
/** Tooling (scripts and tests) gets every internal-reference rule; its intentional fixtures are allow-listed one by one. */
const TOOLING = /^(?:scripts|tests)\/|^packages\/[^/]+\/(?:scripts|test)\//;

export interface AllowEntry {
  readonly file: string;
  readonly pattern: string;
  readonly match: string;
  readonly reason: string;
}

export const ALLOWLIST_FILE = "scripts/lib/content-allowlist.json";

/**
 * The targeted exceptions: an exact text, for one internal-reference pattern, in one file. The allowlist file may
 * contain only the texts it allows; credentials and absolute paths are never allowed.
 */
export function loadAllowlist(root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..")): AllowEntry[] {
  const raw = JSON.parse(readFileSync(path.join(root, ALLOWLIST_FILE), "utf8")) as { entries: AllowEntry[] };
  for (const e of raw.entries) {
    if (!e.file || !e.pattern || !e.match || !e.reason) throw new Error(`${ALLOWLIST_FILE}: every entry needs file, pattern, match and reason`);
    if (!INTERNAL_REFERENCE_PATTERNS.some((p) => p.id === e.pattern)) throw new Error(`${ALLOWLIST_FILE}: ${e.pattern} is not an internal-reference pattern (only those can be allowed)`);
  }
  return raw.entries;
}

function allowed(finding: ScanFinding, category: string, match: string, allowlist: readonly AllowEntry[]): AllowEntry | undefined {
  if (category !== "internal-reference") return undefined;
  if (finding.file === ALLOWLIST_FILE) return allowlist.find((e) => e.match === match && e.pattern === finding.patternId);
  return allowlist.find((e) => e.file === finding.file && e.pattern === finding.patternId && e.match === match);
}
/** In a stylesheet, `selector::pseudo-element` is CSS syntax, not a class member; every other rule still applies. */
const STYLESHEET_INTERNAL = PROSE_INTERNAL.filter((p) => p.id !== "class-member");

export function patternsFor(file: string): ContentPattern[] {
  const always = [...CREDENTIAL_PATTERNS, ...ABSOLUTE_PATH_PATTERNS];
  if (TOOLING.test(file) || file === ALLOWLIST_FILE) return [...always, ...INTERNAL_REFERENCE_PATTERNS];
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

export function scanText(file: string, text: string, patterns: readonly ContentPattern[] = patternsFor(file), allowlist: readonly AllowEntry[] = [], used?: Set<AllowEntry>): ScanFinding[] {
  const findings: ScanFinding[] = [];
  for (const m of findMatches(text, patterns)) {
    const line = text.slice(0, m.index).split("\n").length;
    const finding = { file, line, patternId: m.pattern.id, excerpt: displayMatch(m) };
    const entry = allowed(finding, m.pattern.category, m.match, allowlist);
    if (entry) used?.add(entry);
    else findings.push(finding);
  }
  return findings;
}

/** Scans the files; with the whole repository, allowlist entries that no longer match anything are findings too. */
export function scanRepository(root: string, files: string[] = repositoryFiles(root), allowlist: readonly AllowEntry[] = loadAllowlist(root)): ScanFinding[] {
  const findings: ScanFinding[] = [];
  const used = new Set<AllowEntry>();
  for (const file of files) {
    let buffer: Buffer;
    try {
      buffer = readFileSync(path.join(root, file));
    } catch {
      continue; // deleted in the working tree
    }
    if (buffer.includes(0)) continue; // binary
    findings.push(...scanText(file, buffer.toString("utf8"), patternsFor(file), allowlist, used));
  }
  for (const e of allowlist) {
    if (e.file === ALLOWLIST_FILE || used.has(e) || !files.includes(e.file)) continue;
    findings.push({ file: ALLOWLIST_FILE, line: 0, patternId: "stale-allowlist-entry", excerpt: `${e.file}: ${e.pattern} ${e.match} no longer occurs` });
  }
  return findings;
}
