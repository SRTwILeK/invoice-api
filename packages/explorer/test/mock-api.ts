// A local mock of the EasyInvoice API for the Explorer's tests and the browser end-to-end test: loopback only,
// synthetic data only (the repository's example responses), synthetic keys generated at run time.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = path.resolve(here, "..", "..", "..");
const example = (name: string): Record<string, unknown> => JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "examples", "responses", name), "utf8"));

/** A synthetic key of the documented shape, random per call (no key-shaped literal in the repository). */
export function syntheticKey(environment: "demo" | "prod", company = "a1b2c3d4e5"): string {
  const secret = Array.from({ length: 32 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
  return [`inv`, environment, company].join("_") + "." + secret;
}

export interface Recorded {
  readonly method: string;
  readonly url: string;
  readonly headers: IncomingMessage["headers"];
  readonly body: string;
}

export interface MockApi {
  readonly baseUrl: string;
  readonly requests: Recorded[];
  /** Keys the mock accepts, per environment. */
  readonly keys: { demo: string; prod: string };
  /** Milliseconds to wait before answering (to test cancellation). */
  delayMs: number;
  /** Changes the synthetic GET /me and GET /capabilities replies (long lists, missing fields, other contracts). */
  overrides: { me?: (value: Record<string, unknown>) => Record<string, unknown>; capabilities?: (value: Record<string, unknown>) => Record<string, unknown>;
    /** Answers a write (POST/PUT/PATCH/DELETE) instead of the default reply; undefined keeps the default. */
    write?: (method: string, path: string, body: string) => { status: number; value: unknown } | undefined;
  };
  close(): Promise<void>;
}

function send(res: ServerResponse, status: number, value: unknown, requestId: string, headers: Record<string, string> = {}): void {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json", "x-request-id": requestId, ...headers });
  res.end(body);
}

export async function startMockApi(): Promise<MockApi> {
  const requests: Recorded[] = [];
  let n = 0;
  const mock: MockApi = {
    baseUrl: "",
    requests,
    keys: { demo: syntheticKey("demo"), prod: syntheticKey("prod") },
    delayMs: 0,
    overrides: {},
    close: async () => {},
  };
  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks).toString("utf8");
      requests.push({ method: req.method ?? "", url: req.url ?? "", headers: req.headers, body });
      const answer = () => route(req, res, body);
      if (mock.delayMs > 0) setTimeout(answer, mock.delayMs);
      else answer();
    });
  });

  function route(req: IncomingMessage, res: ServerResponse, body: string): void {
    const rid = `req_mock_${String(++n).padStart(4, "0")}`;
    const m = /^\/api\/v1\/(demo|prod)(\/[^?]*)?(\?.*)?$/.exec(req.url ?? "");
    if (!m) return send(res, 404, { error: { code: "not_found", message: "Not found.", request_id: rid } }, rid);
    const env = m[1] as "demo" | "prod";
    const p = m[2] ?? "/";
    const auth = req.headers.authorization;
    if (!auth) return send(res, 401, { error: { code: "unauthorized", message: "Missing API key.", request_id: rid } }, rid);
    const key = auth.replace(/^Bearer\s+/i, "");
    // As documented: the key is verified first, then its environment.
    if (key !== mock.keys.demo && key !== mock.keys.prod) return send(res, 401, { error: { code: "unauthorized", message: "The API key is not valid.", request_id: rid } }, rid);
    if (key !== mock.keys[env]) return send(res, 403, { error: { code: "environment_mismatch", message: `This is the ${env.toUpperCase()} API; the key belongs to another environment.`, request_id: rid } }, rid);

    if (req.method === "GET" && p === "/me") {
      const me = example("me.json");
      (me.key as Record<string, unknown>).environment = env;
      return send(res, 200, mock.overrides.me ? mock.overrides.me(me) : me, rid);
    }
    if (req.method === "GET" && p === "/capabilities") {
      const caps = example("capabilities.json");
      caps.environment = env;
      if (env === "prod") delete caps.demo;
      return send(res, 200, mock.overrides.capabilities ? mock.overrides.capabilities(caps) : caps, rid);
    }
    if (req.method !== "GET" && mock.overrides.write) {
      const answer = mock.overrides.write(req.method ?? "", p, body);
      if (answer) return send(res, answer.status, answer.value, rid);
    }
    if (p === "/invoices/1/pdf") {
      res.writeHead(200, { "content-type": "application/pdf", "x-request-id": rid });
      res.end(Buffer.from("%PDF-1.7\nsynthetic\n%%EOF\n"));
      return;
    }
    if (p.startsWith("/invoices") || p.startsWith("/contacts") || p.startsWith("/items")) {
      return send(res, 403, { error: { code: "forbidden", message: "The key lacks the required scope.", request_id: rid, required_scopes: ["invoices.read"] } }, rid);
    }
    if (req.method !== "GET") return send(res, 201, { ok: true, received: body.length }, rid);
    return send(res, 404, { error: { code: "not_found", message: "Not found.", request_id: rid } }, rid);
  }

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

/** Runs the mock on its own (for trying the Explorer by hand): node packages/explorer/test/mock-api.ts */
if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const m = await startMockApi();
  process.stdout.write(`Mock EasyInvoice API: ${m.baseUrl}\nDEMO key: ${m.keys.demo}\nPROD key: ${m.keys.prod}\n(synthetic keys, valid only for this mock run)\n`);
}
