// B. Authentication: the configured key is accepted; a missing key, an invalid key and a key of the other
// environment are rejected. The negative requests use the Core's negative authentication (fixed synthetic
// placeholders, never real credentials) against GET /me, on DEMO only. No credential is created, changed or revoked.
//
// These tests show that the server rejects a credential. They do not prove that business data is isolated
// between environments or companies.

import type { NegativeAuth } from "@easyinvoice/api-core";
import type { Exchange, RunContext } from "../context.ts";
import { fail, judgeNoResponse, judgeSuccess, pass, skip, statusText, type CaseOutcome, type SuiteDefinition } from "./common.ts";

export const REJECTION_NOTE = "Shows that the server rejects this credential; it does not prove that business data is isolated between environments or companies.";

/** Judges a negative authentication request: PASS only for one of the accepted rejections, with its envelope. */
export function judgeRejection(ex: Exchange, accepted: ReadonlyArray<readonly [number, string]>): CaseOutcome {
  const expected = `rejected: ${accepted.map(([s, c]) => `HTTP ${s} ${c}`).join(" or ")}`;
  const early = judgeNoResponse(ex, expected);
  if (early) return early;
  const res = (ex.result as Extract<Exchange["result"], { kind: "response" }>).response;
  const actual = statusText(res);
  const base = { expected, actual, exchange: ex };
  if (res.ok) return fail("unexpected-response", "A request without a valid credential was ACCEPTED (2xx). This is a security defect: report it to the API owner.", base);
  if (res.status === 429) return skip("rate-limited", "The API answered 429 (failed authentication attempts are throttled per address); not repeated.", base);
  if (!res.error) return fail("contract-mismatch", `The rejection (HTTP ${res.status}) has no API error envelope.`, base);
  const match = accepted.some(([s, c]) => s === res.status && c === res.error?.code);
  if (!match) return fail("unexpected-response", `The credential was rejected, but not as documented (${actual}).`, base);
  return pass(actual, { ...base, reason: REJECTION_NOTE, checks: [`rejected with ${actual}`, "error envelope present", res.requestId ? `request id ${res.requestId}` : "no request id"] });
}

function negativeCase(id: string, title: string, auth: NegativeAuth, accepted: ReadonlyArray<readonly [number, string]>) {
  return {
    id,
    title,
    async run(ctx: RunContext): Promise<CaseOutcome> {
      return judgeRejection(await ctx.negativeMe(auth), accepted);
    },
  };
}

/** The server verifies the key before anything else: an unknown key of the other environment is a credential failure. */
export const WRONG_ENVIRONMENT_REJECTIONS = [[401, "unauthorized"], [403, "environment_mismatch"]] as const;

export const authenticationSuite: SuiteDefinition = {
  id: "authentication",
  title: "Authentication",
  description: "The configured key is accepted; a missing key, an invalid key and a key of the other environment are rejected (synthetic placeholders, GET /me, DEMO only). Credential rejection is not proof of data isolation. No credential is created, changed or revoked.",
  negative: true,
  writes: false,
  plan: () => [
    {
      id: "authentication.valid-key",
      title: "The configured API key is accepted",
      async run(ctx) {
        const { exchange } = await ctx.me();
        const outcome = judgeSuccess(exchange, { expected: "HTTP 200 from GET /me with the configured key" });
        return outcome.status === "PASS" ? { ...outcome, checks: ["the key was accepted by GET /me", ...(outcome.checks ?? [])] } : outcome;
      },
    },
    negativeCase("authentication.missing-key", "A request without an API key is rejected", "missing", [[401, "unauthorized"]]),
    negativeCase("authentication.invalid-key", "An invalid API key is rejected", "invalid", [[401, "unauthorized"]]),
    negativeCase("authentication.wrong-environment-key", "A key of the other environment is rejected", "environment-mismatch", WRONG_ENVIRONMENT_REJECTIONS),
  ],
};
