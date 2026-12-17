// The Test Runner page's presentation logic: pure functions (no DOM), so they are unit-tested in Node.js.

import type { Counts, ResultCategory, TestRunResult, TestRunView } from "../../server/types.ts";

export type ResultFilter = "all" | "passed" | "failed" | "skipped";

export const STATUS_INFO = {
  PASS: { label: "Passed", short: "PASS", tone: "success", icon: "check" },
  FAIL: { label: "Failed", short: "FAIL", tone: "danger", icon: "x" },
  SKIPPED: { label: "Skipped", short: "SKIP", tone: "neutral", icon: "skip" },
} as const;

/** Every category the runner reports, in words a developer recognises. */
export const CATEGORY_LABEL: Readonly<Record<ResultCategory, string>> = {
  "unexpected-response": "Unexpected response",
  "api-error": "API error",
  "contract-mismatch": "Contract mismatch",
  "business-assertion": "Business rule not met",
  authentication: "Authentication failure",
  "missing-permission": "Missing permission",
  "not-available": "Not available on this server",
  "missing-prerequisite": "Missing prerequisite",
  "not-configured": "Not configured",
  network: "Network failure",
  timeout: "Timeout",
  tls: "TLS failure",
  "policy-refusal": "Local safety policy",
  "prod-restricted": "PROD restriction",
  "rate-limited": "Rate limited",
  "not-verifiable": "Not verifiable",
  cancelled: "Cancelled",
};

export const VERIFICATION_LABEL = {
  remote: "verified by the API",
  local: "verified locally (nothing sent)",
  none: "not verified",
} as const;

export const OUTCOME_INFO = {
  passed: { label: "Passed", tone: "success", text: "Every executed test passed." },
  failed: { label: "Failed", tone: "danger", text: "At least one test failed." },
  "not-verified": { label: "Not verified", tone: "warn", text: "Nothing passed: every test was skipped, so the API was not verified." },
  cancelled: { label: "Cancelled", tone: "warn", text: "The run was cancelled; the results are incomplete." },
} as const;

export function matchesFilter(r: TestRunResult, filter: ResultFilter): boolean {
  return filter === "all" || (filter === "passed" && r.status === "PASS") || (filter === "failed" && r.status === "FAIL") || (filter === "skipped" && r.status === "SKIPPED");
}

export function countOf(results: readonly TestRunResult[]): Counts {
  return {
    total: results.length,
    passed: results.filter((r) => r.status === "PASS").length,
    failed: results.filter((r) => r.status === "FAIL").length,
    skipped: results.filter((r) => r.status === "SKIPPED").length,
  };
}

export interface SuiteGroup {
  readonly id: string;
  readonly title: string;
  readonly total: number;
  readonly counts: Counts;
  /** The results that pass the filter, failures first. */
  readonly shown: readonly TestRunResult[];
}

const ORDER = { FAIL: 0, SKIPPED: 1, PASS: 2 } as const;

/** Results grouped by suite in run order; failures first inside a group so they are easy to find. */
export function groupResults(view: Pick<TestRunView, "suites" | "results">, filter: ResultFilter): SuiteGroup[] {
  return view.suites.map((s) => {
    const all = view.results.filter((r) => r.suite === s.id);
    const shown = all.filter((r) => matchesFilter(r, filter)).map((r, i) => ({ r, i })).sort((a, b) => ORDER[a.r.status] - ORDER[b.r.status] || a.i - b.i).map((x) => x.r);
    return { id: s.id, title: s.title, total: s.total, counts: countOf(all), shown };
  });
}

/** Done / total as a whole percentage (0 when nothing is planned). */
export function progressPercent(view: Pick<TestRunView, "total" | "counts">): number {
  return view.total === 0 ? 0 : Math.min(100, Math.round((view.counts.total / view.total) * 100));
}

export function formatElapsed(ms: number): string {
  const s = Math.floor(ms / 1000);
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, "0")} s`;
}
