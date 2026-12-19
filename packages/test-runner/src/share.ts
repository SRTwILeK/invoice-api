// What of a result may leave this machine. Results quote the server (an error message, a wrong value, an unexpected
// property) so that a developer can investigate locally; on a real company that text can name a customer. The report
// therefore replaces every text that came out of a response with a marker, except the contract's own vocabulary and
// harmless values (numbers, dates, the ids and numbers of what the run itself created). Nothing here guesses what
// personal data looks like: text is excluded because of where it came from.

import { redactText, type OperationRegistry } from "@easyinvoice/api-core";
import type { RunContext } from "./context.ts";
import type { CreatedResource, TestCaseResult } from "./model.ts";

export const SERVER_TEXT = "[server text]";

/** A single word of protocol text: a code, a scope, a version, an id. */
const TOKEN = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,79}$/;
const CONTENT_TYPE = /^[\w.+-]+\/[\w.+-]+(;\s*charset=[\w-]+)?$/i;
/** Decimals and short whole numbers (not an OIB or an account number), dates, currency codes, request and operation ids, contract revisions. */
const HARMLESS = /^(-?\d{1,10}(\.\d{1,6})?|\d{4}-\d\d-\d\d(T[\d:.]+(Z|[+-]\d\d:\d\d))?|[A-Z]{3}|(req|op)_[\w-]+|\d{4}-\d\d-\d\d\.r\d+|v?\d{1,3})$/;

/** The public specification's own words: property and parameter names, enum values, scopes, and the lower-case codes its texts mention. */
function vocabulary(registry: OperationRegistry): Set<string> {
  const words = new Set<string>();
  const add = (v: unknown) => {
    if (typeof v === "string") words.add(v);
  };
  const walk = (v: unknown): void => {
    if (typeof v === "string") return void v.match(/(?<![\p{L}\p{N}_.@-])[a-z][a-z0-9_]{2,60}(?![\p{L}\p{N}_@-])/gu)?.forEach(add);
    if (Array.isArray(v)) return v.forEach(walk);
    if (typeof v !== "object" || v === null) return;
    for (const [k, x] of Object.entries(v)) {
      if (k === "properties" && typeof x === "object" && x !== null) Object.keys(x).forEach(add);
      else if ((k === "enum" || k === "x-scopes") && Array.isArray(x)) x.forEach(add);
      else if (k === "const" || k === "name") add(x);
      walk(x);
    }
  };
  walk(registry.document);
  return words;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export interface ServerTextFilter {
  readonly result: (r: TestCaseResult) => TestCaseResult;
  readonly created: (c: CreatedResource) => CreatedResource;
  /** A protocol value the server sent: kept when it is a single word, otherwise the marker. */
  token<T extends string | undefined>(v: T): T;
}

export function serverTextFilter(ctx: RunContext): ServerTextFilter {
  const known = vocabulary(ctx.registry);
  for (const c of ctx.created) for (const v of [c.id, c.number]) if (v !== undefined) known.add(v);
  // Only references, SKUs and names the run made up itself carry its tag, and the tag is followed by a plain suffix.
  const own = new RegExp(`^${escape(ctx.tag)}(-[a-z0-9-]+)?$`);
  const foreign = new Set<string>();
  const collect = (v: unknown, key = ""): void => {
    if (typeof v === "string") {
      const text = v.trim();
      if (text.length < 2 || known.has(text) || HARMLESS.test(text) || own.test(text) || (key === "code" && TOKEN.test(text))) return;
      // As quoted directly, and as quoted with JSON.stringify; redacted like the results are.
      for (const s of [text, JSON.stringify(text).slice(1, -1)]) foreign.add(redactText(s));
    } else if (Array.isArray(v)) v.forEach((x) => collect(x, key));
    else if (typeof v === "object" && v !== null) {
      for (const [k, x] of Object.entries(v)) {
        collect(k);
        collect(x, k);
      }
    }
  };
  for (const e of ctx.exchanges) {
    if (e.result.kind !== "response") continue;
    const { body, error } = e.result.response;
    if (body.kind === "json") collect(body.json);
    if (error) collect(error.message);
  }
  const texts = [...foreign].sort((a, b) => b.length - a.length);

  const text = <T extends string | undefined>(value: T): T => {
    if (value === undefined) return value;
    const present = texts.filter((t) => value.includes(t));
    if (present.length === 0) return value;
    // Whole words only, longest first, in one pass.
    return value.replace(new RegExp(`(?<![\\p{L}\\p{N}])(?:${present.map(escape).join("|")})(?![\\p{L}\\p{N}])`, "gu"), SERVER_TEXT) as T;
  };
  const matching = (pattern: RegExp) => <T extends string | undefined>(v: T): T => (v === undefined || pattern.test(v) ? v : SERVER_TEXT) as T;
  const token = matching(TOKEN);

  return {
    token,
    result: (r) => ({
      ...r,
      reason: text(r.reason),
      expected: text(r.expected),
      actual: text(r.actual),
      checks: r.checks.map((c) => text(c)),
      response: r.response && {
        ...r.response,
        contentType: matching(CONTENT_TYPE)(r.response.contentType),
        requestId: token(r.response.requestId),
        errorCode: token(r.response.errorCode),
        errorMessage: undefined,
        requiredScopes: r.response.requiredScopes?.map((s) => token(s)),
        retryAfter: matching(/^[\w ,:+-]{1,40}$/)(r.response.retryAfter),
        validation: { ...r.response.validation, issues: r.response.validation.issues.map((i) => ({ ...i, path: text(i.path), message: text(i.message) })) },
      },
    }),
    created: (c) => ({
      ...c,
      id: token(c.id),
      kind: token(c.kind),
      status: token(c.status),
      number: matching(/^[\w/-]{1,40}$/)(c.number),
      externalRef: matching(own)(c.externalRef),
      parentId: token(c.parentId),
    }),
  };
}
