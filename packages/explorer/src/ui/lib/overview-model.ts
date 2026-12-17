// The Overview's pure logic: how a capability from GET /capabilities is classified and filtered, and how the
// server's contract compares with the Explorer's. No DOM, so it is tested without a browser.

import type { CapabilityState, ContractInfo } from "@easyinvoice/api-core";

export type Tone = "success" | "warn" | "danger" | "info" | "neutral";

/**
 * The reason kinds a capability can have. A capability can have several (a missing scope and two blockers), and
 * filtering uses all of them; the row shows the primary one.
 */
export type CapabilityFilter = "all" | "available" | "unavailable" | "missing-scope" | "not-implemented" | "configuration" | "other-blocker" | "unknown";

export const CAPABILITY_FILTERS: ReadonlyArray<{ readonly id: CapabilityFilter; readonly label: string }> = [
  { id: "all", label: "All" },
  { id: "available", label: "Available" },
  { id: "unavailable", label: "Unavailable" },
  { id: "missing-scope", label: "Missing scope" },
  { id: "not-implemented", label: "Not implemented" },
  { id: "configuration", label: "Configuration" },
  { id: "other-blocker", label: "Other blockers" },
  { id: "unknown", label: "Unknown" },
];

/** Blocker codes that mean "switched off by configuration" (documented error codes); a blocker naming a `feature` counts too. */
const CONFIGURATION_CODES = new Set(["feature_disabled", "api_disabled", "integration_disabled"]);
const NOT_IMPLEMENTED = "not_implemented";

export type BlockerKind = "not-implemented" | "configuration" | "other-blocker";

export function blockerKind(b: { readonly code: string; readonly feature?: string | undefined }): BlockerKind {
  if (b.code === NOT_IMPLEMENTED) return "not-implemented";
  if (CONFIGURATION_CODES.has(b.code) || (b.feature !== undefined && b.feature !== "")) return "configuration";
  return "other-blocker";
}

export interface CapabilityRow {
  readonly capability: CapabilityState;
  /** The row's primary state. */
  readonly state: Exclude<CapabilityFilter, "all" | "unavailable">;
  readonly label: string;
  readonly tone: Tone;
  /** Every filter the capability matches (except "all"). */
  readonly matches: ReadonlySet<CapabilityFilter>;
}

const STATE_INFO: Record<CapabilityRow["state"], { label: string; tone: Tone }> = {
  available: { label: "Available", tone: "success" },
  "not-implemented": { label: "Not implemented", tone: "neutral" },
  "missing-scope": { label: "Missing scope", tone: "info" },
  configuration: { label: "Switched off", tone: "warn" },
  "other-blocker": { label: "Blocked", tone: "warn" },
  unknown: { label: "Unknown", tone: "neutral" },
};

export function capabilityRow(c: CapabilityState): CapabilityRow {
  const matches = new Set<CapabilityFilter>();
  const kinds = new Set(c.blockers.map(blockerKind));
  for (const k of kinds) matches.add(k);
  if (c.inScope === false) matches.add("missing-scope");
  let state: CapabilityRow["state"];
  if (c.available === null) {
    state = "unknown";
    matches.add("unknown");
  } else if (c.available === true && c.inScope !== false) {
    state = "available";
    matches.add("available");
  } else {
    matches.add("unavailable");
    // The most actionable reason first: configuration and other readiness blockers before a missing scope, and
    // "not implemented" only when nothing else applies.
    state = kinds.has("configuration") ? "configuration" : kinds.has("other-blocker") ? "other-blocker" : c.inScope === false ? "missing-scope" : kinds.has("not-implemented") ? "not-implemented" : "other-blocker";
  }
  return { capability: c, state, ...STATE_INFO[state], matches };
}

export function capabilityRows(list: readonly CapabilityState[]): CapabilityRow[] {
  return list.map(capabilityRow).sort((a, b) => a.capability.name.localeCompare(b.capability.name));
}

export function matchesCapability(r: CapabilityRow, filter: CapabilityFilter, query: string): boolean {
  if (filter !== "all" && !r.matches.has(filter)) return false;
  const q = query.trim().toLowerCase();
  if (!q) return true;
  const c = r.capability;
  return [c.name, r.label, ...c.blockers.flatMap((b) => [b.code, b.message ?? "", b.feature ?? ""]), ...c.warnings].some((t) => t.toLowerCase().includes(q));
}

export function filterCounts(rows: readonly CapabilityRow[]): Record<CapabilityFilter, number> {
  const counts = Object.fromEntries(CAPABILITY_FILTERS.map((f) => [f.id, 0])) as Record<CapabilityFilter, number>;
  counts.all = rows.length;
  for (const r of rows) for (const m of r.matches) counts[m] += 1;
  return counts;
}

// --- contract compatibility -------------------------------------------------------------------------------

export type CompatibilityState = "compatible" | "same-revision" | "server-newer" | "explorer-newer" | "revision-differs" | "api-version-differs" | "unknown";

export interface Compatibility {
  readonly state: CompatibilityState;
  readonly label: string;
  readonly tone: Tone;
  readonly message: string;
}

const normVersion = (v: string | undefined) => v?.trim().replace(/^v/i, "") || undefined;
/** A contract revision `YYYY-MM-DD` or `YYYY-MM-DD.rN` as an orderable pair; undefined for any other form. */
function revisionKey(v: string): [string, number] | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})(?:\.r(\d+))?$/.exec(v);
  return m ? [m[1] as string, m[2] ? Number(m[2]) : 0] : undefined;
}

/**
 * Compares the server's reported API version and contract revision with the Explorer's loaded contract. Both the
 * API version and the revision must agree for "compatible"; a matching revision alone is not enough.
 */
export function compatibility(server: { apiVersion: string | undefined; contract: string | undefined }, local: Pick<ContractInfo, "apiVersion" | "revision"> | undefined): Compatibility {
  const sv = normVersion(server.apiVersion);
  const lv = normVersion(local?.apiVersion);
  const sr = server.contract?.trim() || undefined;
  const lr = local?.revision?.trim() || undefined;
  if (!sv && !sr) return { state: "unknown", label: "Not reported", tone: "neutral", message: "The server reported neither an API version nor a contract revision." };
  if (sv && lv && sv !== lv) {
    return { state: "api-version-differs", label: "Different API version", tone: "danger", message: `The server runs API version ${sv}; this Explorer's contract is for version ${lv}. Requests and validation may not match the server.` };
  }
  if (!sr || !lr) return { state: "unknown", label: "Not comparable", tone: "neutral", message: "A contract revision is missing on one side, so the contracts cannot be compared." };
  if (sr === lr) {
    return sv && lv
      ? { state: "compatible", label: "Compatible", tone: "success", message: `Same API version (${sv}) and contract revision (${sr}).` }
      : { state: "same-revision", label: "Same revision", tone: "neutral", message: `Same contract revision (${sr}), but the API version was not reported, so compatibility is not confirmed.` };
  }
  const sk = revisionKey(sr);
  const lk = revisionKey(lr);
  if (sk && lk) {
    return sk[0] > lk[0] || (sk[0] === lk[0] && sk[1] > lk[1])
      ? { state: "server-newer", label: "Server is newer", tone: "warn", message: `The server reports contract ${sr}; this Explorer loaded ${lr}. Operations added since are missing here, and changed ones may validate differently.` }
      : { state: "explorer-newer", label: "Explorer is newer", tone: "warn", message: `The server reports contract ${sr}; this Explorer loaded ${lr}. Operations the Explorer lists may not exist on this server yet.` };
  }
  return { state: "revision-differs", label: "Different revision", tone: "warn", message: `The server reports contract ${sr}; this Explorer loaded ${lr}. Operations may differ.` };
}
