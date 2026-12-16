// Shared basic types.

export type Environment = "demo" | "prod";
export const ENVIRONMENTS: readonly Environment[] = ["demo", "prod"];
export const DEFAULT_ENVIRONMENT: Environment = "demo";

/** HTTP methods the Core sends. Anything else is refused before preparation. */
export const HTTP_METHODS = ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"] as const;
export type HttpMethod = (typeof HTTP_METHODS)[number];

/** Methods that do not modify anything on the server. Every other method is a write. */
export const SAFE_METHODS: ReadonlySet<string> = new Set(["GET", "HEAD", "OPTIONS"]);

export function isWriteMethod(method: string): boolean {
  return !SAFE_METHODS.has(method.toUpperCase());
}
