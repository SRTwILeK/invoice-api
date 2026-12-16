// Test helpers: an Explorer on a free loopback port with in-memory profiles, and a JSON client for its interface.

import { startExplorer, type ExplorerOptions, type ExplorerServer } from "../src/server/app.ts";

export interface Client {
  readonly ex: ExplorerServer;
  readonly origin: string;
  call<T = unknown>(method: string, path: string, body?: unknown, headers?: Record<string, string>): Promise<{ status: number; body: T; text: string; headers: Headers }>;
}

export async function explorer(options: ExplorerOptions = {}): Promise<Client> {
  const ex = await startExplorer({ port: 0, persist: false, ...options });
  const origin = ex.url.replace(/\/$/, "");
  return {
    ex,
    origin,
    async call(method, path, body, headers = {}) {
      const res = await fetch(`${origin}/api${path}`, {
        method,
        headers: { "X-Explorer-Session": ex.token, Origin: origin, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...headers },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const text = await res.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = undefined;
      }
      return { status: res.status, body: parsed as never, text, headers: res.headers };
    },
  };
}

/** A builder input with defaults. */
export function input(patch: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    spec: "release",
    operationId: undefined,
    method: "GET",
    customUrl: undefined,
    pathParams: {},
    query: [],
    headers: [],
    body: { type: "none", text: "", contentType: "application/json" },
    idempotencyKey: "",
    negative: false,
    negativeAuth: "none",
    allowPlanned: false,
    ...patch,
  };
}
