// Diagnostics: the one serializable, credential-free form of an execution result, for history, diagnostic
// reports and exported test reports. Binary response bodies are never included: they are summarized (content type
// and size). Downloading a document is an explicit, separate action on the `ApiResponse` itself.

import type { ApiErrorInfo, ExecutionResult, PreparedRequest } from "./client.ts";
import type { Refusal } from "./policy.ts";
import type { ValidationResult } from "./validation.ts";

export type DiagnosticBody =
  | { readonly kind: "empty" }
  | { readonly kind: "json"; readonly text: string }
  | { readonly kind: "invalid-json"; readonly text: string; readonly parseError: string }
  | { readonly kind: "text"; readonly text: string }
  /** A binary body: never included in diagnostics, only described. */
  | { readonly kind: "binary"; readonly size: number; readonly contentType: string | undefined; readonly omitted: true };

export interface DiagnosticResponse {
  readonly status: number;
  readonly statusText: string;
  readonly ok: boolean;
  readonly headers: Readonly<Record<string, string>>;
  readonly contentType: string | undefined;
  readonly durationMs: number;
  readonly size: number;
  readonly requestId: string | undefined;
  readonly error: ApiErrorInfo | undefined;
  readonly redirect: { readonly location: string | undefined; readonly sameOrigin: boolean | undefined } | undefined;
  readonly validation: ValidationResult;
  readonly body: DiagnosticBody;
}

export interface DiagnosticRecord {
  readonly kind: ExecutionResult["kind"];
  readonly sent: boolean;
  /** The redacted prepared request (the fingerprint of a PROD confirmation is omitted). */
  readonly request: Omit<PreparedRequest, "confirmationTarget">;
  readonly refusal?: Refusal;
  readonly validation?: ValidationResult;
  readonly transportError?: { readonly code: string; readonly message: string; readonly durationMs: number; readonly writeOutcome: "unknown" | "not-applicable"; readonly status?: number };
  readonly response?: DiagnosticResponse;
}

export interface DiagnosticOptions {
  /** Text and JSON bodies longer than this are cut (with a marker). Default 1 MiB. */
  readonly maxBodyChars?: number;
}

function cut(text: string, max: number): string {
  return text.length > max ? `${text.slice(0, max)}\n… [${text.length - max} more characters not included]` : text;
}

/** A plain, JSON-safe, credential-free copy of an execution result. Binary bodies are summarized, not included. */
export function toDiagnostic(result: ExecutionResult, options: DiagnosticOptions = {}): DiagnosticRecord {
  const max = options.maxBodyChars ?? 1024 * 1024;
  const { confirmationTarget: _omit, ...request } = result.request;
  const base = { kind: result.kind, sent: result.sent, request: JSON.parse(JSON.stringify(request)) as DiagnosticRecord["request"] };
  switch (result.kind) {
    case "refused":
      return { ...base, refusal: result.refusal };
    case "invalid-request":
      return { ...base, validation: result.validation };
    case "transport-error":
      return {
        ...base,
        transportError: {
          code: result.error.code,
          message: result.error.message,
          durationMs: result.durationMs,
          writeOutcome: result.writeOutcome,
          ...(result.status === undefined ? {} : { status: result.status }),
        },
      };
    case "response": {
      const r = result.response;
      let body: DiagnosticBody;
      switch (r.body.kind) {
        case "empty":
          body = { kind: "empty" };
          break;
        case "json":
          body = { kind: "json", text: cut(r.body.text, max) };
          break;
        case "invalid-json":
          body = { kind: "invalid-json", text: cut(r.body.text, max), parseError: r.body.parseError };
          break;
        case "text":
          body = { kind: "text", text: cut(r.body.text, max) };
          break;
        case "binary":
          body = { kind: "binary", size: r.body.bytes.byteLength, contentType: r.contentType, omitted: true };
          break;
      }
      return {
        ...base,
        response: JSON.parse(JSON.stringify({
          status: r.status, statusText: r.statusText, ok: r.ok, headers: r.headers, contentType: r.contentType,
          durationMs: r.durationMs, size: r.size, requestId: r.requestId, error: r.error, redirect: r.redirect,
          validation: r.validation, body,
        })) as DiagnosticResponse,
      };
    }
  }
}
