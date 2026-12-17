// F. Contract validation: every response this run received, checked against the selected specification with the
// Core's Ajv validation (documented status, success and error schemas, required fields, content type, request id),
// and every request it sent checked against the request schemas. It reuses the responses of the other suites; run
// alone, it collects GET /me, GET /capabilities and (DEMO) one documented error response first. A well-formed error
// response is a conforming error, never a successful operation. Fields the contract permits but does not list are
// accepted (validation fails on them only where the schema forbids additional properties).

import type { ApiResponse, ValidationIssue } from "@easyinvoice/api-core";
import { Skip, type Exchange, type RunContext } from "../context.ts";
import { fail, pass, skip, type CaseOutcome, type SuiteDefinition } from "./common.ts";

type Observed = { readonly exchange: Exchange; readonly response: ApiResponse; readonly label: string };

const PARTITIONED = new Set(["status", "contentType", "required", "json"]);

/** Makes sure some responses exist, then returns every HTTP response of the run (redirects excluded). */
async function observed(ctx: RunContext): Promise<Observed[]> {
  await ctx.memo("contract:baseline", async () => {
    for (const step of [() => ctx.me(), () => ctx.capabilities(), () => ctx.negativeMe("missing")]) {
      try {
        await step();
      } catch (e) {
        if (!(e instanceof Skip)) throw e; // cancellation ends the run
      }
    }
  });
  return ctx.exchanges
    .filter((e) => e.result.kind === "response" && !(e.result.response.status >= 300 && e.result.response.status < 400))
    .map((e) => {
      const response = (e.result as { response: ApiResponse }).response;
      return { exchange: e, response, label: `${requestLabel(ctx, e)} → ${response.status}${e.negative ? ` (negative: ${e.result.request.auth})` : ""}` };
    });
}

function requestLabel(ctx: RunContext, e: Exchange): string {
  const op = e.result.request.operationId ? ctx.registry.get(e.result.request.operationId) : undefined;
  return `${e.result.request.method} ${op?.pathTemplate ?? e.displayUrl}`;
}

function issuesOf(o: Observed, keep: (i: ValidationIssue) => boolean): string[] {
  return o.response.validation.status === "invalid" ? o.response.validation.issues.filter(keep).map((i) => `${o.label}: ${i.path} ${i.message}`) : [];
}

function verdict(id: string, items: readonly Observed[], problems: string[], expected: string, what: string): CaseOutcome {
  void id;
  if (items.length === 0) return skip("not-verifiable", `No ${what} was observed in this run.`, { expected });
  const actual = `${items.length} ${what}${items.length === 1 ? "" : "s"} checked, ${problems.length} problem(s)`;
  if (problems.length > 0) return fail("contract-mismatch", problems.slice(0, 5).join(" | ") + (problems.length > 5 ? ` (+${problems.length - 5} more)` : ""), { expected, actual, checks: problems.slice(0, 20) });
  return pass(actual, { expected, checks: items.map((o) => o.label) });
}

export const contractSuite: SuiteDefinition = {
  id: "contract",
  title: "Contract validation",
  description: "Every response of the run against the selected specification (Ajv, JSON Schema 2020-12): documented status, success and error schemas, required fields, content type and request id; every request against its request schema. Reuses the other suites' responses; a valid error envelope is never counted as a successful operation.",
  negative: false,
  writes: false,
  plan: () => [
    {
      id: "contract.documented-status",
      title: "Every response status is documented",
      async run(ctx) {
        const all = await observed(ctx);
        return verdict(this.id, all, all.flatMap((o) => issuesOf(o, (i) => i.keyword === "status")), "each status documented for its operation", "response");
      },
    },
    {
      id: "contract.success-schemas",
      title: "Successful responses match their schemas",
      async run(ctx) {
        const ok = (await observed(ctx)).filter((o) => o.response.ok);
        const notValidated = ok.filter((o) => o.response.validation.status === "not-validated");
        const outcome = verdict(this.id, ok, ok.flatMap((o) => issuesOf(o, (i) => !PARTITIONED.has(i.keyword))), "2xx bodies valid against the documented schema", "successful response");
        return notValidated.length && outcome.status === "PASS" ? { ...outcome, checks: [...(outcome.checks ?? []), `${notValidated.length} not schema-validated (no JSON schema documented)`] } : outcome;
      },
    },
    {
      id: "contract.required-fields",
      title: "Required response fields are present",
      async run(ctx) {
        const all = (await observed(ctx)).filter((o) => o.response.body.kind === "json");
        return verdict(this.id, all, all.flatMap((o) => issuesOf(o, (i) => i.keyword === "required")), "every field the schema requires", "JSON response");
      },
    },
    {
      id: "contract.error-schemas",
      title: "Error responses use the documented error envelope",
      async run(ctx) {
        const errors = (await observed(ctx)).filter((o) => o.response.status >= 400);
        const problems = errors.flatMap((o) => [
          ...(o.response.error ? [] : [`${o.label}: no API error envelope`]),
          ...issuesOf(o, (i) => !PARTITIONED.has(i.keyword) || i.keyword === "required"),
        ]);
        const outcome = verdict(this.id, errors, problems, "4xx/5xx bodies valid against the error schema", "error response");
        return outcome.status === "PASS" ? { ...outcome, reason: "Conforming error responses; they are not successful operations." } : outcome;
      },
    },
    {
      id: "contract.content-type",
      title: "Responses have the documented content type",
      async run(ctx) {
        const withBody = (await observed(ctx)).filter((o) => o.response.body.kind !== "empty");
        const problems = withBody.flatMap((o) => [
          ...issuesOf(o, (i) => i.keyword === "contentType" || i.keyword === "json"),
          ...(o.response.body.kind === "invalid-json" ? [`${o.label}: the JSON body does not parse`] : []),
        ]);
        return verdict(this.id, withBody, problems, "the content type documented for the status", "response with a body");
      },
    },
    {
      id: "contract.request-id",
      title: "Responses carry a request id",
      async run(ctx) {
        const all = await observed(ctx);
        const problems = all.flatMap((o) => {
          const header = o.response.headers["x-request-id"];
          if (!header) return [`${o.label}: no X-Request-Id header`];
          if (o.response.error?.requestId !== undefined && o.response.error.requestId !== header) return [`${o.label}: error.request_id differs from X-Request-Id`];
          return [];
        });
        return verdict(this.id, all, problems, "X-Request-Id on every response (and the same id in error envelopes)", "response");
      },
    },
    {
      id: "contract.requests",
      title: "Requests sent by the runner match the contract",
      async run(ctx) {
        await observed(ctx);
        const sent = ctx.exchanges.filter((e) => e.result.sent && !e.negative);
        const problems = sent.flatMap((e) => {
          const v = e.result.request.validation;
          return v.status === "invalid" ? v.issues.map((i) => `${requestLabel(ctx, e)}: ${i.path} ${i.message}`) : [];
        });
        const items = sent.map((e) => ({ exchange: e, response: undefined as never, label: requestLabel(ctx, e) }));
        const outcome = verdict(this.id, items, problems, "parameters valid against the request schema", "request");
        return { ...outcome, verification: outcome.status === "SKIPPED" ? "none" : "local" };
      },
    },
  ],
};
