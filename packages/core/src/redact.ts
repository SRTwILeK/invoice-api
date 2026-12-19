// Redaction: the one place that decides how credentials are hidden in everything that leaves the Core
// (inspected requests, diagnostics, logs, reports, generated code).

export const REDACTED = "[REDACTED]";

/** Any EasyInvoice API key, also keys the Core was never given (for example echoed by a server or a test). */
const API_KEY_PATTERN = /\binv_(demo|prod)_([a-z0-9]{1,64})\.[A-Za-z0-9_-]{4,}/g;

/** Any webhook signing secret. */
const WEBHOOK_SECRET_PATTERN = /\bwhsec_[A-Za-z0-9_-]{16,}/g;

/** Header names whose values are always hidden. */
const SECRET_HEADERS = new Set(["authorization", "proxy-authorization", "cookie", "set-cookie", "x-api-key"]);

/** Query parameter names whose values are always hidden. */
const SECRET_QUERY = /^(api[_-]?key|key|token|access[_-]?token|secret|password|authorization)$/i;

/** Keeps the public part of a key (environment and company), hides the secret. */
export function maskApiKey(key: string): string {
  const m = /^inv_(demo|prod)_([a-z0-9]{1,64})\./.exec(key);
  return m ? `inv_${m[1]}_${m[2]}.${REDACTED}` : REDACTED;
}

/**
 * Removes credentials from text: every given secret (exact match) and every API-key-shaped string. Secrets shorter
 * than 8 characters are ignored, so that redaction cannot destroy ordinary text.
 */
export function redactText(text: string, secrets: readonly string[] = []): string {
  let out = text;
  for (const secret of secrets) {
    if (secret.length >= 8) out = out.split(secret).join(maskApiKey(secret));
  }
  return out.replace(API_KEY_PATTERN, (_m, env: string, company: string) => `inv_${env}_${company}.${REDACTED}`).replace(WEBHOOK_SECRET_PATTERN, REDACTED);
}

/** Header values for display: secret headers masked, other values redacted as text. */
export function redactHeaders(headers: Readonly<Record<string, string>>, secrets: readonly string[] = []): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [name, value] of Object.entries(headers)) {
    const lower = name.toLowerCase();
    if (lower === "authorization" && /^Bearer\s+/i.test(value)) {
      out[name] = `Bearer ${maskApiKey(value.replace(/^Bearer\s+/i, ""))}`;
    } else if (SECRET_HEADERS.has(lower)) {
      out[name] = REDACTED;
    } else {
      out[name] = redactText(value, secrets);
    }
  }
  return out;
}

/** A URL for display: secret-looking query values hidden, user info removed, keys redacted. */
export function redactUrl(url: string, secrets: readonly string[] = []): string {
  try {
    const u = new URL(url);
    u.username = "";
    u.password = "";
    for (const name of [...u.searchParams.keys()]) {
      if (SECRET_QUERY.test(name)) u.searchParams.set(name, REDACTED);
    }
    return redactText(u.toString(), secrets);
  } catch {
    return redactText(url, secrets);
  }
}

/**
 * A JSON-like value with every string (keys and values) redacted. Property names do not decide: API data has
 * legitimate `key` objects (the calling key's public metadata), which must stay readable.
 */
export function redactValue(value: unknown, secrets: readonly string[] = []): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map((v) => redactValue(v, secrets));
  if (value !== null && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) out[redactText(k, secrets)] = redactValue(v, secrets);
    return out;
  }
  return value;
}
