// How each execution outcome is presented: the six kinds are never confused with one another.

import type { OutcomeKind } from "../../server/types.ts";

export interface OutcomeInfo {
  readonly label: string;
  readonly tone: "success" | "warn" | "danger" | "info" | "neutral";
  readonly icon: string;
  readonly explanation: string;
}

export const OUTCOMES: Readonly<Record<OutcomeKind, OutcomeInfo>> = {
  success: { label: "Success", tone: "success", icon: "check", explanation: "The API answered with a 2xx status." },
  redirect: { label: "Redirect (not followed)", tone: "warn", icon: "external", explanation: "The server answered with a redirect. The Explorer never follows redirects, so the key cannot reach another host." },
  "api-error": { label: "API error response", tone: "danger", icon: "alert", explanation: "The request reached the API, which answered with an error. The error envelope explains why." },
  "auth-failure": { label: "Authentication failure", tone: "danger", icon: "lock", explanation: "The API did not accept the credentials: missing, invalid or expired key, wrong environment, or a blocked integration." },
  "network-failure": { label: "Network or timeout failure", tone: "warn", icon: "wifiOff", explanation: "No complete HTTP response arrived. For a write, the outcome is unknown: it may have been applied. The Explorer never retries automatically." },
  "policy-refusal": { label: "Local policy refusal", tone: "info", icon: "shield", explanation: "The Explorer's safety policy stopped the request before anything was sent." },
  "local-validation": { label: "Local validation failure", tone: "info", icon: "x", explanation: "The request does not match the contract, so it was not sent. Fix it, or use negative testing mode to send it deliberately." },
};

export function statusTone(status: number | undefined): "success" | "warn" | "danger" | "neutral" {
  if (status === undefined) return "neutral";
  if (status < 300) return "success";
  if (status < 400) return "warn";
  return "danger";
}
