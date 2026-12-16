// Connections: serializable metadata (a profile) kept apart from the runtime credential (an ApiKey).

import { ApiKey } from "./credentials.ts";
import { CoreError } from "./errors.ts";
import { DEFAULT_ENVIRONMENT, ENVIRONMENTS, type Environment } from "./types.ts";

export const DEFAULT_TIMEOUT_MS = 30_000;
export const DEFAULT_MAX_RESPONSE_BYTES = 10 * 1024 * 1024;
export const MAX_TIMEOUT_MS = 10 * 60_000;

/** Serializable connection metadata: safe to store, export and show. Never contains a credential. */
export interface ConnectionProfile {
  name: string;
  /** The server origin, optionally with a path prefix: `https://your-easyinvoice-server.example`. */
  baseUrl: string;
  /** `demo` when omitted. */
  environment?: Environment;
  timeoutMs?: number;
  maxResponseBytes?: number;
}

/** A validated profile with every default applied. */
export interface ResolvedProfile {
  readonly name: string;
  readonly baseUrl: string;
  readonly origin: string;
  /** `/api/v1/{environment}` below the base URL's path prefix. */
  readonly apiBasePath: string;
  readonly environment: Environment;
  readonly timeoutMs: number;
  readonly maxResponseBytes: number;
  /** True only for `http:` on a loopback host (local mock servers). */
  readonly insecureLoopback: boolean;
}

export interface Connection {
  readonly profile: ResolvedProfile;
  /** Absent for a connection used only for unauthenticated (negative) tests or offline preparation. */
  readonly apiKey: ApiKey | undefined;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function isLoopbackHost(hostname: string): boolean {
  return LOOPBACK_HOSTS.has(hostname) || /^127\.\d{1,3}\.\d{1,3}\.\d{1,3}$/.test(hostname);
}

/**
 * Validates a server base URL. `https:` is required; `http:` is accepted only for a loopback host (a local mock
 * server), which never weakens a remote connection. No credentials, query or fragment in the URL.
 */
export function validateBaseUrl(baseUrl: string): { url: URL; insecureLoopback: boolean } {
  let url: URL;
  try {
    url = new URL(baseUrl);
  } catch {
    throw new CoreError("invalid_base_url", "The base URL is not a valid absolute URL.");
  }
  const loopback = isLoopbackHost(url.hostname);
  if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
    throw new CoreError(
      "invalid_base_url",
      url.protocol === "http:"
        ? "Plain http:// is accepted only for a local server (localhost, 127.0.0.1, ::1); use https://."
        : `Unsupported URL scheme ${url.protocol}; use https://.`,
    );
  }
  if (url.username !== "" || url.password !== "") {
    throw new CoreError("invalid_base_url", "The base URL must not contain user information.");
  }
  if (url.search !== "" || url.hash !== "") {
    throw new CoreError("invalid_base_url", "The base URL must not contain a query or a fragment.");
  }
  if (/\/api\/v\d+(\/|$)/.test(url.pathname)) {
    throw new CoreError("invalid_base_url", "Give the server address only; the Core adds /api/v1/{environment}/ itself.");
  }
  return { url, insecureLoopback: url.protocol === "http:" };
}

export function resolveProfile(profile: ConnectionProfile): ResolvedProfile {
  if (typeof profile.name !== "string" || profile.name.trim() === "") {
    throw new CoreError("invalid_connection", "A connection needs a name.");
  }
  const environment = profile.environment ?? DEFAULT_ENVIRONMENT;
  if (!ENVIRONMENTS.includes(environment)) {
    throw new CoreError("invalid_connection", "The environment must be demo or prod.");
  }
  const timeoutMs = profile.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  if (!Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > MAX_TIMEOUT_MS) {
    throw new CoreError("invalid_connection", `timeoutMs must be an integer between 1 and ${MAX_TIMEOUT_MS}.`);
  }
  const maxResponseBytes = profile.maxResponseBytes ?? DEFAULT_MAX_RESPONSE_BYTES;
  if (!Number.isInteger(maxResponseBytes) || maxResponseBytes < 1) {
    throw new CoreError("invalid_connection", "maxResponseBytes must be a positive integer.");
  }
  const { url, insecureLoopback } = validateBaseUrl(profile.baseUrl);
  const prefix = url.pathname.replace(/\/+$/, "");
  return Object.freeze({
    name: profile.name.trim(),
    baseUrl: `${url.origin}${prefix}`,
    origin: url.origin,
    apiBasePath: `${prefix}/api/v1/${environment}`,
    environment,
    timeoutMs,
    maxResponseBytes,
    insecureLoopback,
  });
}

/** The serializable form of a connection: what may be saved or exported. */
export function toProfile(connection: Connection): Required<ConnectionProfile> {
  const p = connection.profile;
  return { name: p.name, baseUrl: p.baseUrl, environment: p.environment, timeoutMs: p.timeoutMs, maxResponseBytes: p.maxResponseBytes };
}

/**
 * Creates a connection from a profile and, optionally, a key. The key's environment must match the connection's:
 * a mismatch is refused here, before any request (negative environment tests are a separate, explicit request
 * option, not a property of a connection).
 */
export function createConnection(profile: ConnectionProfile, apiKey?: ApiKey | string): Connection {
  const resolved = resolveProfile(profile);
  const key = typeof apiKey === "string" ? ApiKey.from(apiKey) : apiKey;
  if (key && key.environment !== resolved.environment) {
    throw new CoreError(
      "key_environment_mismatch",
      `The API key is a ${key.environment.toUpperCase()} key; this connection is ${resolved.environment.toUpperCase()}. A key works only in its own environment.`,
    );
  }
  return Object.freeze({ profile: resolved, apiKey: key });
}
