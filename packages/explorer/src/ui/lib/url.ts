// The request URL the builder shows while editing (the Core builds the real one when preparing).

import type { KeyValueRow } from "../../server/types.ts";

export function apiBase(baseUrl: string, environment: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/api/v1/${environment}`;
}

export function previewUrl(baseUrl: string, environment: string, pathTemplate: string, pathParams: Readonly<Record<string, string>>, query: readonly KeyValueRow[]): string {
  const path = pathTemplate.replace(/\{([^}]+)\}/g, (m, name: string) => {
    const v = pathParams[name];
    return v === undefined || v === "" ? m : encodeURIComponent(v);
  });
  const qs = new URLSearchParams();
  for (const r of query) if (r.enabled && r.name.trim() !== "") qs.append(r.name.trim(), r.value);
  const q = qs.toString();
  return `${apiBase(baseUrl, environment)}${path}${q ? `?${q}` : ""}`;
}

/** A new random UUID v4 for an Idempotency-Key. */
export function newIdempotencyKey(): string {
  return globalThis.crypto.randomUUID();
}
