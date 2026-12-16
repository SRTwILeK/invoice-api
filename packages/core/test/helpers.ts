// Test helpers: loopback mock servers that record every request, synthetic keys assembled at run time (no
// key-shaped literal in the repository) and the synthetic fixture specification.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ApiClient, createConnection, loadSpecification, type ConnectionProfile, type OperationRegistry } from "../src/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const REPOSITORY_ROOT = path.resolve(here, "..", "..", "..");

/** A synthetic key of the documented shape. Its secret is random per run. */
export function syntheticKey(environment: "demo" | "prod", company = "testco01"): string {
  const secret = Array.from({ length: 32 }, () => "abcdefghijklmnopqrstuvwxyz0123456789"[Math.floor(Math.random() * 36)]).join("");
  return [`inv`, environment, company].join("_") + "." + secret;
}

export function fixtureRegistry(): OperationRegistry {
  return loadSpecification(readFileSync(path.join(here, "fixtures", "spec.yaml"), "utf8"));
}

export interface RecordedRequest {
  method: string;
  url: string;
  headers: IncomingMessage["headers"];
  body: Buffer;
}

export type Handler = (req: RecordedRequest, res: ServerResponse) => void | Promise<void>;

export interface MockServer {
  readonly baseUrl: string;
  readonly origin: string;
  readonly requests: RecordedRequest[];
  /** Raw TCP connections accepted, also ones that never formed a complete request. */
  connections: number;
  handler: Handler;
  close(): Promise<void>;
}

export function json(res: ServerResponse, status: number, value: unknown, headers: Record<string, string> = {}): void {
  const body = JSON.stringify(value);
  res.writeHead(status, { "content-type": "application/json", "content-length": String(Buffer.byteLength(body)), ...headers });
  res.end(body);
}

export async function startMock(handler: Handler = (_req, res) => json(res, 200, { ok: true })): Promise<MockServer> {
  const requests: RecordedRequest[] = [];
  const mock: MockServer = {
    baseUrl: "",
    origin: "",
    requests,
    connections: 0,
    handler,
    close: async () => {},
  };
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const recorded: RecordedRequest = { method: req.method ?? "", url: req.url ?? "", headers: req.headers, body: Buffer.concat(chunks) };
      requests.push(recorded);
      Promise.resolve(mock.handler(recorded, res)).catch(() => res.destroy());
    });
  });
  server.on("connection", () => {
    mock.connections++;
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  Object.assign(mock, {
    baseUrl: `http://127.0.0.1:${port}`,
    origin: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
  return mock;
}

export function client(mock: MockServer, options: Partial<ConnectionProfile> & { key?: string | null; registry?: OperationRegistry | null } = {}): ApiClient {
  const environment = options.environment ?? "demo";
  const key = options.key === null ? undefined : (options.key ?? syntheticKey(environment));
  const profile: ConnectionProfile = { name: "mock", baseUrl: mock.baseUrl, environment, ...pick(options) };
  const registry = options.registry === null ? undefined : (options.registry ?? fixtureRegistry());
  return new ApiClient(createConnection(profile, key), registry ? { registry } : {});
}

function pick(o: Partial<ConnectionProfile>): Partial<ConnectionProfile> {
  const out: Partial<ConnectionProfile> = {};
  if (o.timeoutMs !== undefined) out.timeoutMs = o.timeoutMs;
  if (o.maxResponseBytes !== undefined) out.maxResponseBytes = o.maxResponseBytes;
  return out;
}
