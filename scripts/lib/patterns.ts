// Content patterns that must never appear in public files.
//
// The patterns are generic shapes, not lists of real internal names: listing the real names here would publish
// them. They are used by the contract export (to classify description texts) and by the content scan.

export type PatternCategory = "credential" | "absolute-path" | "internal-reference" | "milestone";

export interface ContentPattern {
  id: string;
  category: PatternCategory;
  description: string;
  regex: RegExp;
}

/** Credentials and secrets: forbidden in every file of the repository, fixtures included. */
export const CREDENTIAL_PATTERNS: readonly ContentPattern[] = [
  {
    id: "easyinvoice-key",
    category: "credential",
    description: "an EasyInvoice API key with a real-looking secret (placeholders use <company>.<secret>)",
    regex: /\binv_(?:demo|prod)_[a-z0-9]{4,}\.[A-Za-z0-9_-]{16,}/g,
  },
  {
    id: "webhook-secret",
    category: "credential",
    description: "a webhook signing secret of the real length",
    regex: /\bwhsec_[A-Za-z0-9_-]{43}(?![A-Za-z0-9_-])/g,
  },
  {
    id: "private-key",
    category: "credential",
    description: "a PEM private key block",
    regex: /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g,
  },
  {
    id: "github-token",
    category: "credential",
    description: "a GitHub token",
    regex: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/g,
  },
  {
    id: "aws-access-key",
    category: "credential",
    description: "an AWS access key id",
    regex: /\bAKIA[0-9A-Z]{16}\b/g,
  },
  {
    id: "bearer-literal",
    category: "credential",
    description: "a literal bearer token that is not a placeholder or an environment variable",
    regex: /Bearer\s+(?![<$%{]|inv_<|inv_(?:demo|prod)_<|\.\.\.|…|YOUR|\$\{)[A-Za-z0-9._~+/-]{24,}/g,
  },
];

/** Absolute paths of a developer's machine or a server: forbidden in every file. */
export const ABSOLUTE_PATH_PATTERNS: readonly ContentPattern[] = [
  {
    id: "unix-home",
    category: "absolute-path",
    description: "an absolute home or volume path",
    regex: /(?<![\w.])\/(?:Users|home|Volumes|root|private\/var|var\/www|srv|opt)\/[A-Za-z0-9._-]+/g,
  },
  {
    id: "windows-path",
    category: "absolute-path",
    description: "an absolute Windows path",
    regex: /\b[A-Za-z]:\\(?:Users|Windows|inetpub|Program Files)\\/g,
  },
];

/**
 * Shapes of private implementation detail: class and method names, table names, internal document paths,
 * internal decision, audit and project identifiers, migration numbers. Checked in public prose, examples and
 * the published specification.
 */
export const INTERNAL_REFERENCE_PATTERNS: readonly ContentPattern[] = [
  {
    id: "class-member",
    category: "internal-reference",
    description: "a Class::member reference",
    regex: /\b[A-Za-z_][A-Za-z0-9_]*::[A-Za-z_$][A-Za-z0-9_]*/g,
  },
  {
    id: "prefixed-class",
    category: "internal-reference",
    description: "an internal class name shape (Inv + CamelCase)",
    regex: /\bInv[A-Z][a-z]+[A-Za-z]*\b/g,
  },
  {
    id: "internal-function",
    category: "internal-reference",
    description: "an internal function name shape (inv_ + snake_case)",
    regex: /\binv_(?!demo_|prod_)[a-z0-9]+(?:_[a-z0-9]+){1,}\b/g,
  },
  {
    id: "table-name",
    category: "internal-reference",
    description: "a database table name shape",
    regex: /\btbl_[a-z0-9_]+/g,
  },
  {
    id: "internal-doc-path",
    category: "internal-reference",
    description: "a path into the private repository (the contract source docs/api/openapi.yaml, the export's documented input, excepted)",
    regex: /(?<![\w./-])(?:docs\/(?:api\/(?!openapi\.yaml\b)|modules\/|architecture\/|internal\/)|tasks\/missing\/|www\/|tools\/tests\/)[\w./-]*/g,
  },
  {
    id: "source-file",
    category: "internal-reference",
    description: "a server-side source or migration file name",
    regex: /\b[\w-]+\.(?:php|sql|phtml)\b/g,
  },
  {
    id: "decision-id",
    category: "internal-reference",
    description: "an internal decision identifier (OD-…, Q-…)",
    regex: /\b(?:OD|Q)-[A-Z]{2,6}-\d+\b/g,
  },
  {
    id: "audit-id",
    category: "internal-reference",
    description: "an internal audit finding identifier",
    regex: /\baudit\s+A\d{2}\b|\b[A-Z]\d{2}-A\d{2}\b/gi,
  },
  {
    id: "migration-number",
    category: "internal-reference",
    description: "a migration number",
    regex: /\bmigration\s+\d{3,}\b/gi,
  },
  {
    id: "commit-reference",
    category: "internal-reference",
    description: "a commit reference",
    regex: /\bcommit\s+[0-9a-f]{7,40}\b/gi,
  },
];

/**
 * Internal milestone and project identifiers. Only for the published specification: the public project
 * documents legitimately name this repository's own milestones (API-DEV-M01) and the backend project (API-01).
 */
export const MILESTONE_PATTERNS: readonly ContentPattern[] = [
  {
    id: "milestone-id",
    category: "milestone",
    description: "a development milestone identifier (M01, API-M08, …)",
    regex: /\b(?:[A-Z]{2,6}-)?M\d{2}\+?(?![\w])/g,
  },
  {
    id: "project-id",
    category: "milestone",
    description: "an internal project identifier (ABC-01, API-F01, …)",
    regex: /\b(?!BT-|BG-)[A-Z]{2,6}-[A-Z]?\d{2}[A-Z]?\b/g,
  },
  {
    id: "section-reference",
    category: "milestone",
    description: "a section reference into an internal document",
    regex: /§/g,
  },
];

export const SPECIFICATION_PATTERNS: readonly ContentPattern[] = [
  ...CREDENTIAL_PATTERNS,
  ...ABSOLUTE_PATH_PATTERNS,
  ...INTERNAL_REFERENCE_PATTERNS,
  ...MILESTONE_PATTERNS,
];

export interface PatternMatch {
  pattern: ContentPattern;
  match: string;
  index: number;
}

export function findMatches(text: string, patterns: readonly ContentPattern[]): PatternMatch[] {
  const found: PatternMatch[] = [];
  for (const pattern of patterns) {
    const regex = new RegExp(pattern.regex.source, pattern.regex.flags.includes("g") ? pattern.regex.flags : `${pattern.regex.flags}g`);
    for (const m of text.matchAll(regex)) {
      found.push({ pattern, match: m[0], index: m.index ?? 0 });
    }
  }
  return found.sort((a, b) => a.index - b.index);
}

/** Shows a match without revealing a secret: credentials are cut to their first characters. */
export function displayMatch(m: PatternMatch): string {
  if (m.pattern.category === "credential") {
    return `${m.match.slice(0, 10)}…(redacted)`;
  }
  return m.match.length > 80 ? `${m.match.slice(0, 80)}…` : m.match;
}
