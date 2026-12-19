// The local Explorer server: node:http on a loopback address only. It serves the UI and a small JSON interface to
// the session; it is not a proxy: it sends API requests only through the Core, for configured connections.
//
// Protection against other web pages and other hosts:
// - listens on 127.0.0.1 (or ::1) only;
// - the Host header must name the loopback address and port it listens on (defeats DNS rebinding);
// - a present Origin must be this server's own origin; cross-site fetch metadata is refused;
// - every JSON call needs the random per-start session token in a custom header (which no other origin can set
//   without a CORS preflight, and no CORS headers are ever sent);
// - strict Content-Security-Policy; every asset is local; no third-party script, font or telemetry.

import { randomBytes, timingSafeEqual } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { stripTypeScriptTypes } from "node:module";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSpecification, redactText } from "@easyinvoice/api-core";
import type { CredentialStore } from "./credentials.ts";
import { Docs } from "./docs.ts";
import { fileStore, memoryStore, type ProfileStore } from "./profiles.ts";
import { Session, SessionError } from "./session.ts";
import { loadPublishedSpecs, specView } from "./specs.ts";
import { TestRuns } from "./test-runs.ts";
import type { AppState, SpecView } from "./types.ts";
import { WebhookInputError, WebhookTools } from "./webhooks.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const UI_DIR = path.resolve(here, "..", "ui");
export const REPOSITORY_ROOT = path.resolve(here, "..", "..", "..", "..");
export const VERSION = "0.1.0-dev";

export const SESSION_HEADER = "x-explorer-session";
const MAX_JSON_BODY = 4 * 1024 * 1024;

export interface ExplorerOptions {
  /** 0 picks a free port. */
  readonly port?: number;
  /** `127.0.0.1` (default) or `::1`. Nothing else is accepted. */
  readonly host?: "127.0.0.1" | "::1";
  /** Where connection profiles are saved; omit (or `persist: false`) to keep them in memory. */
  readonly dataDir?: string;
  readonly persist?: boolean;
  /**
   * Where keys are saved when the developer asks to remember them. Default: none, so keys are session-only
   * (the command-line start passes the operating system's credential store unless `--no-keychain` is given).
   */
  readonly credentials?: CredentialStore;
  /**
   * A local, unpublished candidate specification (YAML or JSON) offered to the Test Runner only, for testing a
   * server ahead of the published contract. Its path never reaches the browser or a report.
   */
  readonly candidateSpec?: string;
  /** Repository root holding `openapi/`, `docs/` and `examples/`. */
  readonly repositoryRoot?: string;
  /** Logger for server-side errors (already redacted). */
  readonly log?: (line: string) => void;
}

export interface ExplorerServer {
  readonly server: Server;
  readonly url: string;
  readonly port: number;
  readonly session: Session;
  readonly testRuns: TestRuns;
  /** The per-start session token (embedded in the served page; tests use it directly). */
  readonly token: string;
  close(): Promise<void>;
}

const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");

const BASE_HEADERS: Record<string, string> = {
  "Content-Security-Policy": CSP,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Resource-Policy": "same-origin",
  "Permissions-Policy": "camera=(), microphone=(), geolocation=(), payment=()",
};

const STATIC_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".ts": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

class HttpError extends Error {
  readonly status: number;
  readonly code: string;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

export async function startExplorer(options: ExplorerOptions = {}): Promise<ExplorerServer> {
  const host = options.host ?? "127.0.0.1";
  if (host !== "127.0.0.1" && host !== "::1") throw new Error("The Explorer listens on a loopback address only (127.0.0.1 or ::1).");
  const root = options.repositoryRoot ?? REPOSITORY_ROOT;
  const log = options.log ?? (() => {});
  const specs = loadPublishedSpecs(path.join(root, "openapi"));
  const store: ProfileStore = options.persist !== false && options.dataDir ? fileStore(options.dataDir) : memoryStore();
  const session = new Session({ store, specs: { release: specs.release, preview: specs.preview }, ...(options.credentials ? { credentials: options.credentials } : {}) });
  // Saved profiles are restored either way; an unavailable credential store only means session-only keys.
  const credentialStatus = await session.initCredentials();
  if (options.credentials && !credentialStatus.available) log(`saved keys unavailable: ${credentialStatus.reason ?? "unknown reason"}`);
  const repositoryUrl = typeof specs.manifest.documentationBaseUrl === "string" ? specs.manifest.documentationBaseUrl : "https://github.com/SRTwILeK/invoice-api";
  const candidate = options.candidateSpec ? loadSpecification(readFileSync(options.candidateSpec, "utf8"), { type: "preview" }) : undefined;
  const testRuns = new TestRuns(session, { release: specs.release, preview: specs.preview }, candidate);
  const webhooks = new WebhookTools(specs.release.contract.revision ?? "unknown");
  const docs = new Docs(root, repositoryUrl, specs.release.contract.revision);
  const specViews: Record<string, SpecView> = { release: specView("release", specs.release), preview: specView("preview", specs.preview) };
  const token = randomBytes(32).toString("base64url");
  const tokenBuffer = Buffer.from(token);
  const staticCache = new Map<string, { body: Buffer; type: string }>();

  let allowedHosts: Set<string> = new Set();
  let allowedOrigins: Set<string> = new Set();
  let origin = "";

  const server = createServer((req, res) => {
    handle(req, res).catch((e: unknown) => {
      log(`internal error: ${redactText(e instanceof Error ? e.message : String(e))}`);
      if (!res.headersSent) sendJson(res, 500, { error: { code: "internal", message: "Internal Explorer error." } });
      else res.destroy();
    });
  });
  server.headersTimeout = 30_000;
  server.requestTimeout = 15 * 60_000;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    // 1. Host: only the exact loopback authority this server listens on.
    const hostHeader = (req.headers.host ?? "").toLowerCase();
    if (!allowedHosts.has(hostHeader)) return sendJson(res, 421, { error: { code: "invalid_host", message: "Unexpected Host header." } });
    // 2. Origin and fetch metadata: same origin only.
    const requestOrigin = req.headers.origin;
    if (requestOrigin !== undefined && !allowedOrigins.has(requestOrigin)) return sendJson(res, 403, { error: { code: "invalid_origin", message: "Cross-origin requests are refused." } });
    const site = req.headers["sec-fetch-site"];
    if (site !== undefined && site !== "same-origin" && site !== "none") return sendJson(res, 403, { error: { code: "cross_site", message: "Cross-site requests are refused." } });

    // Origin-form targets only ("/path"): an absolute-form target ("http://host/…") is a proxy request.
    if (!(req.url ?? "").startsWith("/") || (req.url ?? "").startsWith("//")) return sendJson(res, 400, { error: { code: "bad_request_target", message: "This server is not a proxy." } });
    const url = new URL(req.url ?? "/", origin);
    if (url.pathname.startsWith("/api/")) return api(req, res, url);
    if (req.method !== "GET" && req.method !== "HEAD") return sendJson(res, 405, { error: { code: "method_not_allowed", message: "Method not allowed." } });
    return serveStatic(res, url.pathname);
  }

  function serveStatic(res: ServerResponse, pathname: string): void {
    if (pathname === "/" || pathname === "/index.html") {
      const html = readFileSync(path.join(UI_DIR, "index.html"), "utf8").replace("__SESSION_TOKEN__", token).replace("__VERSION__", VERSION);
      res.writeHead(200, { ...BASE_HEADERS, "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(html);
      return;
    }
    if (pathname === "/favicon.ico") pathname = "/assets/logo.svg";
    // Only plain relative names below the UI folder: no dot segments, no encoded separators, no hidden files.
    let decoded: string;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      return void sendJson(res, 400, { error: { code: "bad_path", message: "Bad path." } });
    }
    const segments = decoded.split("/").slice(1);
    if (segments.some((s) => s === "" || s.startsWith(".") || /[\\:\u0000]/.test(s)) || !STATIC_TYPES[path.extname(decoded)]) {
      return void sendJson(res, 404, { error: { code: "not_found", message: "Not found." } });
    }
    const file = path.join(UI_DIR, ...segments);
    if (!file.startsWith(UI_DIR + path.sep)) return void sendJson(res, 404, { error: { code: "not_found", message: "Not found." } });
    let cached = staticCache.get(file);
    if (!cached) {
      try {
        if (!statSync(file).isFile()) throw new Error("not a file");
      } catch {
        return void sendJson(res, 404, { error: { code: "not_found", message: "Not found." } });
      }
      const ext = path.extname(file);
      let body = readFileSync(file);
      // The UI is written in TypeScript; type annotations are stripped on the fly (no build step, no bundler).
      if (ext === ".ts") body = Buffer.from(stripTypeScriptTypes(body.toString("utf8"), { mode: "strip" }));
      cached = { body, type: STATIC_TYPES[ext] as string };
      staticCache.set(file, cached);
    }
    res.writeHead(200, { ...BASE_HEADERS, "Content-Type": cached.type, "Cache-Control": "no-cache" });
    res.end(cached.body);
  }

  async function readJson(req: IncomingMessage): Promise<unknown> {
    const type = (req.headers["content-type"] ?? "").split(";")[0]?.trim().toLowerCase();
    if (type !== "application/json") throw new HttpError(415, "unsupported_media_type", "JSON requests only.");
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const chunk of req) {
      size += (chunk as Buffer).byteLength;
      if (size > MAX_JSON_BODY) throw new HttpError(413, "too_large", "The request is too large.");
      chunks.push(chunk as Buffer);
    }
    try {
      return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
    } catch {
      throw new HttpError(400, "invalid_json", "The request body is not JSON.");
    }
  }

  function state(): AppState {
    return {
      version: VERSION,
      connections: session.connections(),
      activeConnectionId: session.activeConnectionId,
      persistence: { enabled: session.persistenceLocation !== undefined, location: session.persistenceLocation },
      credentialStorage: session.credentialStatus,
      contracts: { release: specs.release.contract, preview: specs.preview.contract },
      candidate: candidate?.contract,
      historySize: session.historySize,
    };
  }

  async function api(req: IncomingMessage, res: ServerResponse, url: URL): Promise<void> {
    // 3. The session token, compared in constant time.
    const given = Buffer.from(String(req.headers[SESSION_HEADER] ?? ""));
    if (given.byteLength !== tokenBuffer.byteLength || !timingSafeEqual(given, tokenBuffer)) {
      return sendJson(res, 403, { error: { code: "invalid_session", message: "Missing or invalid Explorer session token. Reload the page." } });
    }
    const method = req.method ?? "GET";
    const parts = url.pathname.split("/").slice(2).map((p) => decodeURIComponent(p));
    const route = `${method} /${parts.map((p, i) => (i % 2 === 1 && parts[0] !== "spec" && parts[0] !== "docs" ? ":id" : p)).join("/")}`;
    const id = parts[1] ?? "";
    try {
      switch (route) {
        case "GET /state":
          return sendJson(res, 200, state());
        case "POST /connections": {
          const c = session.createConnection((await readJson(req)) as never);
          return sendJson(res, 201, c);
        }
        case "PATCH /connections/:id":
          return sendJson(res, 200, await session.updateConnection(id, (await readJson(req)) as never));
        case "DELETE /connections/:id": {
          const warning = await session.deleteConnection(id);
          return sendJson(res, 200, { ...state(), ...(warning ? { warning } : {}) });
        }
        case "POST /connections/:id/activate":
          session.activate(id);
          return sendJson(res, 200, state());
        case "PUT /connections/:id/key": {
          const body = (await readJson(req)) as { apiKey?: unknown; remember?: unknown };
          return sendJson(res, 200, await session.setKey(id, body?.apiKey, body?.remember === true));
        }
        case "DELETE /connections/:id/key":
          return sendJson(res, 200, await session.clearKey(id));
        case "POST /connections/:id/test":
          return sendJson(res, 200, await session.testConnection(id));
        case "GET /connections/:id/overview":
          return sendJson(res, 200, { overview: session.overview(id) ?? null });
        case "GET /spec/release":
        case "GET /spec/preview":
          return sendJson(res, 200, specViews[parts[1] as string]);
        case "POST /prepare": {
          const body = (await readJson(req)) as { connectionId?: unknown; input?: unknown };
          return sendJson(res, 200, await session.prepare(String(body?.connectionId ?? ""), body?.input as never));
        }
        case "POST /execute": {
          const body = (await readJson(req)) as { prepareId?: unknown; execId?: unknown; confirmedFingerprint?: unknown };
          const entry = await session.execute(String(body?.prepareId ?? ""), String(body?.execId ?? ""), typeof body?.confirmedFingerprint === "string" ? body.confirmedFingerprint : undefined);
          return sendJson(res, 200, { entry });
        }
        case "POST /cancel": {
          const body = (await readJson(req)) as { execId?: unknown };
          return sendJson(res, 200, { cancelled: session.cancel(String(body?.execId ?? "")) });
        }
        case "POST /code": {
          const body = (await readJson(req)) as { prepareId?: unknown };
          return sendJson(res, 200, session.code(String(body?.prepareId ?? "")));
        }
        case "GET /history":
          return sendJson(res, 200, { entries: session.history() });
        case "DELETE /history":
          session.clearHistory();
          return sendJson(res, 200, { entries: [] });
        case "GET /history/:id":
          return sendJson(res, 200, session.historyEntry(id));
        case "GET /history/:id/body": {
          const { bytes, contentType } = session.historyBody(id);
          res.writeHead(200, {
            ...BASE_HEADERS,
            "Content-Type": "application/octet-stream",
            "Content-Disposition": `attachment; filename="response-${id.slice(0, 8)}${extensionFor(contentType)}"`,
            "Cache-Control": "no-store",
          });
          res.end(bytes);
          return;
        }
        case "GET /docs":
          return sendJson(res, 200, docs.catalog());
        // --- Test Runner: the shared engine, started only by an explicit request of the UI.
        case "GET /test-suites/:id":
          return sendJson(res, 200, { suites: testRuns.suites(id, url.searchParams.get("environment") ?? "demo") });
        case "GET /test-runs":
          return sendJson(res, 200, { runs: testRuns.list() });
        case "POST /test-runs":
          return sendJson(res, 201, await testRuns.start((await readJson(req)) as never));
        case "DELETE /test-runs":
          testRuns.clear();
          return sendJson(res, 200, { runs: testRuns.list() });
        case "GET /test-runs/:id":
          return sendJson(res, 200, testRuns.get(id));
        case "POST /test-runs/:id/cancel":
          return sendJson(res, 200, testRuns.cancel(id));
        case "GET /test-runs/:id/report": {
          const text = testRuns.report(id);
          res.writeHead(200, {
            ...BASE_HEADERS,
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="easyinvoice-test-report-${id.slice(0, 8)}.json"`,
            "Cache-Control": "no-store",
          });
          res.end(text);
          return;
        }
        // --- Webhook tester: signed sample events to the developer's own receiver; no EasyInvoice server is called.
        case "GET /webhook-samples":
          return sendJson(res, 200, { samples: webhooks.samples() });
        case "POST /webhook-send":
          return sendJson(res, 200, await webhooks.send(await readJson(req)));
        case "POST /webhook-checks":
          return sendJson(res, 200, { checks: await webhooks.check(await readJson(req)) });
        case "POST /webhook-verify":
          return sendJson(res, 200, webhooks.verify(await readJson(req)));
        case "GET /webhook-receiver":
          return sendJson(res, 200, webhooks.receiver());
        case "POST /webhook-receiver":
          return sendJson(res, 201, await webhooks.startReceiver(await readJson(req)));
        case "PUT /webhook-receiver":
          return sendJson(res, 200, webhooks.setReply(await readJson(req)));
        case "DELETE /webhook-receiver":
          await webhooks.stopReceiver();
          return sendJson(res, 200, webhooks.receiver());
        default:
          if (method === "GET" && parts[0] === "docs" && parts.length === 2) {
            const page = docs.page(id);
            return page ? sendJson(res, 200, page) : sendJson(res, 404, { error: { code: "not_found", message: "No such page." } });
          }
          return sendJson(res, 404, { error: { code: "not_found", message: "Unknown Explorer endpoint." } });
      }
    } catch (e) {
      if (e instanceof WebhookInputError) return sendJson(res, 400, { error: { code: "invalid_webhook_input", message: redactText(e.message) } });
      if (e instanceof SessionError || e instanceof HttpError) return sendJson(res, e.status, { error: { code: e.code, message: redactText(e.message) } });
      throw e;
    }
  }

  await new Promise<void>((resolve, reject) => {
    const onError = (e: Error) => reject(e);
    server.once("error", onError);
    server.listen(options.port ?? 0, host, () => {
      server.off("error", onError);
      resolve();
    });
  });
  const port = (server.address() as AddressInfo).port;
  const authority = host === "::1" ? `[::1]:${port}` : `127.0.0.1:${port}`;
  origin = `http://${authority}`;
  allowedHosts = new Set([authority, `localhost:${port}`]);
  allowedOrigins = new Set([...allowedHosts].map((h) => `http://${h}`));
  server.on("error", (e) => log(`server error: ${e.message}`));

  return {
    server,
    url: `${origin}/`,
    port,
    session,
    testRuns,
    token,
    close: async () => {
      await webhooks.stopReceiver();
      await new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      });
    },
  };
}

function sendJson(res: ServerResponse, status: number, value: unknown): void {
  const body = JSON.stringify(value ?? null);
  res.writeHead(status, { ...BASE_HEADERS, "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" });
  res.end(body);
}

function extensionFor(contentType: string | undefined): string {
  const t = (contentType ?? "").split(";")[0]?.trim().toLowerCase();
  return t === "application/pdf" ? ".pdf" : t === "application/xml" || t === "text/xml" ? ".xml" : t === "application/zip" ? ".zip" : ".bin";
}
