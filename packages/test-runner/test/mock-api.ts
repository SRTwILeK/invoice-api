// A configurable loopback mock of the EasyInvoice API for the Test Runner's tests: the documented check order
// (key first, then environment, then scope), a small synthetic dataset (no real data) and hooks to inject failures.
// Synthetic keys are generated at run time.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = path.resolve(here, "..", "..", "..");
const example = (name: string): Record<string, unknown> => JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "examples", "responses", name), "utf8"));

export function syntheticKey(environment: "demo" | "prod", company = "a1b2c3d4e5"): string {
  const secret = Array.from({ length: 32 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
  return [`inv`, environment, company].join("_") + "." + secret;
}

export const ALL_READ_SCOPES = ["company.read", "reference_data.read", "contacts.read", "items.read", "invoices.read", "payments.read", "documents.pdf.read", "documents.ubl.read"];

/** Synthetic business data with recognisable markers, so tests can prove that reports never contain it. */
export const DATA = {
  contact: { id: 501, name: "Synthetic Buyer Marker d.o.o.", party_type: "business", address: { street: "Example Street 1", city: "Zagreb", postal_code: "10000", country: "HR", country_name: "Croatia" }, external_ref: "CRM-MARKER-0001", external_refs: [], integration: {}, sample: true },
  item: { id: 601, sku: "SKU-MARKER-1", names: { hr: "Synthetic item marker" }, rate: "10.00", external_ref: "ERP-MARKER-1", external_refs: [], integration: {}, sample: true },
  invoice: { id: 701, external_ref: "SHOP-MARKER-1", sample: true },
};

export interface Reply {
  readonly status: number;
  readonly body?: unknown;
  readonly headers?: Record<string, string>;
}

export interface Recorded {
  readonly method: string;
  readonly url: string;
  readonly path: string;
  readonly headers: IncomingMessage["headers"];
}

export interface RunnerMock {
  readonly baseUrl: string;
  readonly requests: Recorded[];
  readonly keys: { demo: string; prod: string };
  /** The scopes of both keys. */
  scopes: string[];
  /** Capabilities reported as blocked (available: false). */
  blocked: string[];
  /** Serve only /me and /capabilities (every other route 404), like a server with no business operations deployed. */
  identityOnly: boolean;
  /** Return empty lists. */
  empty: boolean;
  /** A broken server: every credential, even none, is accepted. */
  acceptAnyKey: boolean;
  delayMs: number;
  /** Delay only for paths that match. */
  delayPath: RegExp | undefined;
  /** Answer a path (below /api/v1/{env}) differently; undefined keeps the default. */
  override: ((method: string, path: string) => Reply | undefined) | undefined;
  close(): Promise<void>;
}

export async function startRunnerMock(options: Partial<Pick<RunnerMock, "scopes" | "blocked" | "identityOnly" | "empty">> = {}): Promise<RunnerMock> {
  const requests: Recorded[] = [];
  let n = 0;
  const mock: RunnerMock = {
    baseUrl: "",
    requests,
    keys: { demo: syntheticKey("demo"), prod: syntheticKey("prod") },
    scopes: options.scopes ?? [...ALL_READ_SCOPES],
    blocked: options.blocked ?? [],
    identityOnly: options.identityOnly ?? false,
    empty: options.empty ?? false,
    acceptAnyKey: false,
    delayMs: 0,
    delayPath: undefined,
    override: undefined,
    close: async () => {},
  };

  const send = (res: ServerResponse, reply: Reply, rid: string) => {
    const isBytes = reply.body instanceof Uint8Array;
    const body = reply.body === undefined ? "" : isBytes ? (reply.body as Uint8Array) : JSON.stringify(reply.body);
    res.writeHead(reply.status, { ...(isBytes ? {} : { "content-type": "application/json" }), "x-request-id": rid, ...(reply.headers ?? {}) });
    res.end(body);
  };
  const error = (status: number, code: string, message: string, rid: string, extra: Record<string, unknown> = {}): Reply => ({ status, body: { error: { code, message, request_id: rid, ...extra } } });

  function route(req: IncomingMessage, env: "demo" | "prod", p: string, rid: string): Reply {
    const auth = req.headers.authorization;
    const key = mock.acceptAnyKey ? mock.keys[env] : auth?.replace(/^Bearer\s+/i, "");
    // 1. The key itself: every credential failure is the same 401.
    if (!key || (key !== mock.keys.demo && key !== mock.keys.prod)) return { ...error(401, "unauthorized", "The API key is missing, malformed, unknown, revoked or expired.", rid), headers: { "www-authenticate": "Bearer" } };
    // 2. A valid key on the other environment's path.
    if (key !== mock.keys[env]) return error(403, "environment_mismatch", "This key belongs to another environment.", rid);
    const custom = mock.override?.(req.method ?? "GET", p);
    if (custom) return custom;
    if (req.method !== "GET") return error(405, "method_not_allowed", "Method not allowed.", rid);

    if (p === "/me") {
      const me = example("me.json");
      Object.assign(me.key as object, { environment: env, scopes: [...mock.scopes] });
      return { status: 200, body: me };
    }
    if (p === "/capabilities") {
      const caps = example("capabilities.json");
      caps.environment = env;
      if (env === "prod") delete caps.demo;
      (caps.key as Record<string, unknown>).scopes = [...mock.scopes];
      const capabilities: Record<string, unknown> = { me: { available: true, in_scope: true }, capabilities: { available: true, in_scope: true } };
      for (const s of ALL_READ_SCOPES) {
        const held = mock.scopes.includes(s);
        capabilities[s] = mock.blocked.includes(s)
          ? { available: false, in_scope: held, blockers: [{ code: "feature_disabled", message: "Switched off for the company." }] }
          : { available: true, in_scope: held };
      }
      caps.capabilities = capabilities;
      return { status: 200, body: caps };
    }
    if (mock.identityOnly) return error(404, "not_found", "Not found.", rid);

    const need = (scope: string): Reply | undefined => (mock.scopes.includes(scope) ? undefined : error(403, "forbidden", "The API key lacks a required scope.", rid, { required_scopes: [scope] }));
    const list = (items: unknown[]) => ({ status: 200, body: { items: mock.empty ? [] : items, next_cursor: null } });
    const one = (v: unknown, id: string, ref: string | number) => (id === String(ref) ? { status: 200, body: v } : error(404, "not_found", "Not found.", rid));
    let m: RegExpExecArray | null;
    if (p === "/company") return need("company.read") ?? { status: 200, body: { public_id: "a1b2c3d4e5", name: "Example Trade d.o.o.", base_currency: "EUR" } };
    if (p === "/bank-accounts") return need("company.read") ?? { status: 200, body: { items: [{ iban: "HR0000000000000000000", currency: "EUR", primary: true }] } };
    if ((m = /^\/reference-data\/([a-z-]+)$/.exec(p))) return need("reference_data.read") ?? { status: 200, body: { set: m[1], items: [{ code: "25" }], next_cursor: null } };
    if (p === "/numbering/places") return need("reference_data.read") ?? { status: 200, body: { year: 2026, premises: [{ code: "SHOP1", name: "Example shop", status: "active", mode: "P", next_mode: "P", devices: [{ key: "SHOP1-1", code: "1", name: "Till 1", status: "active", default: true, usable: true }] }] } };
    if (p === "/contacts") return need("contacts.read") ?? list([DATA.contact]);
    if ((m = /^\/contacts\/by-ref\/(.+)$/.exec(p))) return need("contacts.read") ?? one(DATA.contact, decodeURIComponent(m[1] as string), DATA.contact.external_ref);
    if ((m = /^\/contacts\/(\d+)$/.exec(p))) return need("contacts.read") ?? one(DATA.contact, m[1] as string, DATA.contact.id);
    if (p === "/items") return need("items.read") ?? list([DATA.item]);
    if ((m = /^\/items\/by-ref\/(.+)$/.exec(p))) return need("items.read") ?? one(DATA.item, decodeURIComponent(m[1] as string), DATA.item.external_ref);
    if ((m = /^\/items\/by-sku\/(.+)$/.exec(p))) return need("items.read") ?? one(DATA.item, decodeURIComponent(m[1] as string), DATA.item.sku);
    if ((m = /^\/items\/(\d+)$/.exec(p))) return need("items.read") ?? one(DATA.item, m[1] as string, DATA.item.id);
    if (p === "/invoices") return need("invoices.read") ?? list([DATA.invoice]);
    if ((m = /^\/invoices\/by-ref\/(.+)$/.exec(p))) return need("invoices.read") ?? one(DATA.invoice, decodeURIComponent(m[1] as string), DATA.invoice.external_ref);
    if ((m = /^\/invoices\/(\d+)\/lifecycle$/.exec(p))) return need("invoices.read") ?? one({ start: DATA.invoice.id, documents: [{ id: DATA.invoice.id, kind: "invoice", role: "invoice", type_code: "380", status: "issued", number: "1-SHOP1-1", external_number: null, date_issued: "2026-01-15", currency: "EUR", gross: "12.50", origins: ["api"], import: null }], links: [], counts: { direct: 0, group: 1 }, completeness: { complete: true, truncated: false, restricted: false, limits: { documents: 200, levels: 25 }, anomalies: [], external_references: [] } }, m[1] as string, DATA.invoice.id);
    if ((m = /^\/invoices\/(\d+)\/related$/.exec(p))) return need("invoices.read") ?? { status: 200, body: { items: [{ id: 702, relation: "parent", kind: "invoice", status: "issued", gross: "12.50", currency: "EUR" }] } };
    if ((m = /^\/invoices\/(\d+)\/payments$/.exec(p))) return need("payments.read") ?? { status: 200, body: { items: [], rollup: {} } };
    if ((m = /^\/invoices\/(\d+)\/pdf$/.exec(p))) return need("documents.pdf.read") ?? { status: 200, body: new TextEncoder().encode("%PDF-1.7 synthetic"), headers: { "content-type": "application/pdf" } };
    if ((m = /^\/invoices\/(\d+)$/.exec(p))) return need("invoices.read") ?? one(DATA.invoice, m[1] as string, DATA.invoice.id);
    return error(404, "not_found", "Not found.", rid);
  }

  const server = createServer((req, res) => {
    req.resume();
    req.on("end", () => {
      const url = req.url ?? "";
      const m = /^\/api\/v1\/(demo|prod)(\/[^?]*)?(\?.*)?$/.exec(url);
      const p = m?.[2] ?? "/";
      requests.push({ method: req.method ?? "", url, path: p, headers: req.headers });
      const rid = `req_mock_${String(++n).padStart(4, "0")}`;
      const answer = () => send(res, m ? route(req, m[1] as "demo" | "prod", p, rid) : error(404, "environment_required", "No environment in the path.", rid), rid);
      const delay = mock.delayMs > 0 && (!mock.delayPath || mock.delayPath.test(p)) ? mock.delayMs : 0;
      if (delay > 0) setTimeout(() => (res.destroyed ? undefined : answer()), delay);
      else answer();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  Object.assign(mock, {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
  return mock;
}
