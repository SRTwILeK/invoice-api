// Endpoint search and grouping: pure functions (tested without a browser).

import type { OperationView, SpecView } from "../../server/types.ts";

export interface OperationGroup {
  readonly tag: string;
  readonly description: string | undefined;
  readonly operations: readonly OperationView[];
}

/**
 * Matches every whitespace-separated term against method, path, operationId, summary and tags. A term that is an
 * HTTP method matches the method exactly ("post invoices").
 */
export function matchesQuery(op: OperationView, query: string): boolean {
  const terms = query.toLowerCase().split(/\s+/).filter((t) => t !== "");
  if (terms.length === 0) return true;
  const hay = [op.path, op.operationId, op.summary ?? "", ...op.tags, ...op.scopes].join(" ").toLowerCase();
  return terms.every((t) => (/^(get|post|put|patch|delete|head|options)$/.test(t) ? op.method.toLowerCase() === t : hay.includes(t)));
}

export interface FilterOptions {
  readonly query: string;
  readonly status: "all" | "available" | "planned";
}

export function groupOperations(spec: SpecView, filter: FilterOptions): OperationGroup[] {
  const groups: OperationGroup[] = [];
  for (const tag of spec.tags) {
    const operations = spec.operations.filter(
      (op) => (op.tags.length > 0 ? op.tags[0] === tag.name : tag.name === "other") && (filter.status === "all" || op.status === filter.status) && matchesQuery(op, filter.query),
    );
    if (operations.length > 0) groups.push({ tag: tag.name, description: tag.description, operations });
  }
  return groups;
}
