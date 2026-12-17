// D. Environment isolation: what can be checked locally (the key's prefix, the paths this run used, the Core
// refusing the other environment's path before sending) and what the remote API verifies (a key of the other
// environment is rejected). Proof of business-data isolation needs credentials and known resources in both
// environments; it is reported as not verified, never as passed.

import type { RunContext } from "../context.ts";
import { judgeRejection, REJECTION_NOTE, WRONG_ENVIRONMENT_REJECTIONS } from "./authentication.ts";
import { fail, pass, skip, type SuiteDefinition } from "./common.ts";

export const environmentSuite: SuiteDefinition = {
  id: "environment",
  title: "Environment isolation",
  description: "Local checks (the key's environment prefix, the /api/v1/{environment}/ path of every request, the Core refusing the other environment's path before sending) and one remote check (a key of the other environment is rejected; DEMO only). Each result says whether it was verified locally or by the API.",
  negative: false,
  writes: false,
  plan: () => [
    {
      id: "environment.key-prefix",
      title: "The key belongs to the connection's environment",
      async run(ctx) {
        const key = ctx.client.connection.apiKey;
        const env = ctx.environment;
        if (!key) return skip("not-configured", "No API key is configured for this run.");
        // The Core refuses to create a connection whose key prefix names another environment; this re-states it.
        if (key.environment !== env) return fail("unexpected-response", `The key is a ${key.environment.toUpperCase()} key on a ${env.toUpperCase()} connection.`, { verification: "local" });
        return pass(`inv_${key.environment}_… key on a ${env.toUpperCase()} connection`, { verification: "local", expected: `an inv_${env}_… key`, checks: ["checked locally by the Core before any request"] });
      },
    },
    {
      id: "environment.request-paths",
      title: "Every request of this run addressed the selected environment",
      async run(ctx) {
        const env = ctx.environment;
        const base = ctx.client.connection.profile.apiBasePath;
        const sent = ctx.exchanges.filter((e) => e.result.sent);
        if (sent.length === 0) {
          // Nothing sent yet (this suite runs alone): the path the Core builds, prepared without sending.
          const prepared = ctx.client.prepare({ operationId: "me" });
          const ok = new URL(prepared.url).pathname.startsWith(`${base}/`);
          if (!ok) return fail("unexpected-response", `The Core built ${prepared.url}.`, { verification: "local" });
          return pass(`requests are built below ${base}/`, { verification: "local", expected: `${base}/…`, checks: ["prepared GET /me locally (not sent)"] });
        }
        const off = sent.filter((e) => !new URL(e.result.request.url).pathname.startsWith(`${base}/`));
        if (off.length > 0) return fail("unexpected-response", `${off.length} request(s) left ${base}/.`, { verification: "local" });
        return pass(`${sent.length} request(s), all below ${base}/`, { verification: "local", expected: `only /api/v1/${env}/ paths`, checks: [`checked the final URL of every request sent so far in this run`] });
      },
    },
    {
      id: "environment.other-path-refused",
      title: "The other environment's path is refused before sending",
      async run(ctx) {
        const other = ctx.environment === "demo" ? "prod" : "demo";
        const profile = ctx.client.connection.profile;
        const url = `${profile.origin}${profile.apiBasePath.replace(/\/api\/v1\/(demo|prod)$/, `/api/v1/${other}`)}/me`;
        // The Core's policy must refuse this before any byte is sent: the request is only prepared and executed
        // locally, and a result that was sent counts as a failure.
        const prepared = ctx.client.prepare({ method: "GET", url });
        const result = await ctx.client.execute(prepared, { mode: "automated", allowProdReads: false });
        const expected = "refused locally (environment_mismatch); nothing sent";
        if (result.kind === "refused" && !result.sent) {
          return pass(`refused locally (${result.refusal.code}); nothing sent`, { verification: "local", expected, checks: [`GET …/api/v1/${other}/me with this connection's key: refused by the Core policy`] });
        }
        return fail("unexpected-response", `The Core did not refuse a request to the ${other.toUpperCase()} path (${result.kind}).`, { verification: "local", expected });
      },
    },
    {
      id: "environment.other-environment-key",
      title: "The API rejects a key of the other environment",
      async run(ctx) {
        const outcome = judgeRejection(await ctx.negativeMe("environment-mismatch"), WRONG_ENVIRONMENT_REJECTIONS);
        return outcome;
      },
    },
    {
      id: "environment.data-isolation",
      title: "Business data is isolated between environments",
      async run(ctx: RunContext) {
        void ctx;
        return skip("not-configured", `Not verified. Proving that data of one environment is invisible in the other needs working keys for both environments and known resources in each; this run has one connection. ${REJECTION_NOTE}`);
      },
    },
  ],
};
