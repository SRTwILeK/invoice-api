// What the Explorer can say about an operation on the active connection, from what is actually known: the
// contract status (implemented / planned) and, after a connection test, the key's scopes and the server's
// capabilities. Nothing is claimed available without a server answer.

import type { CapabilitiesSummary } from "@easyinvoice/api-core";
import type { OperationView } from "../../server/types.ts";

export type ServerState = "available" | "blocked" | "unknown" | "not-checked";

export interface Availability {
  readonly contract: "implemented" | "planned" | "unknown";
  /** Scopes the operation needs that the key does not hold (empty when unknown or none missing). */
  readonly missingScopes: readonly string[];
  readonly server: ServerState;
  readonly reasons: readonly string[];
}

export function availability(op: OperationView, caps: CapabilitiesSummary | undefined, environment: string | undefined): Availability {
  const contract = op.status === "available" ? "implemented" : op.status === "planned" ? "planned" : "unknown";
  if (!caps) return { contract, missingScopes: [], server: "not-checked", reasons: ["Run a connection test to check this server."] };
  const reasons: string[] = [];
  const keyScopes = new Set(caps.key.scopes);
  const missingScopes = op.scopes.filter((s) => !keyScopes.has(s));
  if (missingScopes.length > 0) reasons.push(`The key lacks scope ${missingScopes.join(", ")}.`);
  if (environment && !op.environments.includes(environment as "demo" | "prod")) reasons.push(`Not offered in ${environment.toUpperCase()}.`);

  let server: ServerState;
  if (op.scopes.length === 0) {
    // Operations without a scope (identity) need only a valid key: known to work after a successful test.
    server = contract === "implemented" ? "available" : "unknown";
  } else {
    const states = op.scopes.map((s) => caps.capabilities.find((c) => c.name === s));
    if (states.some((c) => c === undefined)) {
      server = "unknown";
      reasons.push("The server reports no capability for this operation's scope.");
    } else if (states.some((c) => c?.available === false)) {
      server = "blocked";
      for (const c of states) for (const b of c?.blockers ?? []) reasons.push(b.message ? `${b.code}: ${b.message}` : b.code);
    } else if (states.some((c) => c?.available === null)) {
      server = "unknown";
      reasons.push("Availability unknown: a readiness source was unavailable.");
    } else {
      server = "available";
    }
  }
  if (contract === "planned") {
    reasons.unshift("Planned: designed in the contract, not implemented yet.");
    if (server === "available") server = "unknown";
  }
  if (missingScopes.length > 0 && server === "available") server = "blocked";
  return { contract, missingScopes, server, reasons };
}
