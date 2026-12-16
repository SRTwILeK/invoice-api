// The UI's only network access: JSON calls to its own local Explorer server, with the per-start session token.
// External API requests are made by the server, through the shared API Core.

const token = document.querySelector<HTMLMetaElement>('meta[name="explorer-session"]')?.content ?? "";

export class ExplorerApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: { "X-Explorer-Session": token, ...(body === undefined ? {} : { "Content-Type": "application/json" }) },
      body: body === undefined ? undefined : JSON.stringify(body),
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    throw new ExplorerApiError(0, "explorer_unreachable", "The Explorer server is not reachable. Is it still running?");
  }
  const text = await res.text();
  let value: unknown;
  try {
    value = text === "" ? null : JSON.parse(text);
  } catch {
    throw new ExplorerApiError(res.status, "bad_response", "Unexpected response from the Explorer server.");
  }
  if (!res.ok) {
    const e = (value as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ExplorerApiError(res.status, e?.code ?? "error", e?.message ?? `Explorer server error ${res.status}.`);
  }
  return value as T;
}

export const api = {
  get: <T>(path: string) => call<T>("GET", path),
  post: <T>(path: string, body: unknown = {}) => call<T>("POST", path, body),
  put: <T>(path: string, body: unknown) => call<T>("PUT", path, body),
  patch: <T>(path: string, body: unknown) => call<T>("PATCH", path, body),
  del: <T>(path: string) => call<T>("DELETE", path),
  async blob(path: string): Promise<Blob> {
    const res = await fetch(`/api${path}`, { headers: { "X-Explorer-Session": token }, cache: "no-store" });
    if (!res.ok) throw new ExplorerApiError(res.status, "download_failed", "The download failed.");
    return res.blob();
  },
};
