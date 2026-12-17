// Environment isolation for writes: a write addressed to PROD is refused locally (nothing sent); a write with a key
// of the other environment, or without a key, is rejected and creates nothing; every DEMO issue reply is marked
// simulated; and no write of the run went anywhere but the DEMO path. The PROD side of the simulation header
// (400 simulation_not_allowed) is never tested: the Test Runner sends nothing modifying to PROD.

import type { RunContext } from "../../context.ts";
import { pass, fail, skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "../common.ts";
import { isObj, jsonOf, judgeRefusal, ref, requireOperation, requireScopes, send, setup, syntheticOib, contactBody } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `write-isolation.${id}`, title, run });

async function rejectedWrite(ctx: RunContext, name: string, auth: "missing" | "environment-mismatch"): Promise<CaseOutcome> {
  requireOperation(ctx, "contactCreate");
  await requireScopes(ctx, ["contacts.write", "contacts.read"]);
  const reference = ref(ctx, `isolation-${name}`);
  const body = { ...contactBody(ctx, "business", syntheticOib()), external_ref: reference };
  const ex = await send(ctx, { key: `biz:isolation:${name}`, operationId: "contactCreate", body, auth });
  const outcome = judgeRefusal(ex, {
    expected: auth === "missing" ? "401 unauthorized; nothing created" : "401 unauthorized (or 403 environment_mismatch); nothing created",
    statuses: auth === "missing" ? [401] : [401, 403],
    codes: auth === "missing" ? ["unauthorized"] : ["unauthorized", "environment_mismatch"],
  });
  if (outcome.status !== "PASS") return outcome;
  const look = await send(ctx, { key: `biz:isolation:${name}:lookup`, operationId: "contactByRef", pathParams: { external_ref: reference } });
  const none = judgeRefusal(look, { expected: "404: no contact under the rejected request's reference", statuses: [404], codes: ["not_found"] });
  return none.status === "PASS" ? { ...outcome, checks: [...(outcome.checks ?? []), "nothing was created (by-ref with the configured key: 404)"] } : { ...none, reason: `The write was rejected, but: ${none.reason ?? none.actual}` };
}

export const writeIsolationSuite: SuiteDefinition = {
  id: "write-isolation",
  title: "Environment isolation for writes",
  description: "A write addressed to the PROD path is refused by the Core before sending; a write with a key of the other environment or without a key is rejected and creates nothing; every DEMO issue reply of the run is marked simulated; and every write of the run went to the DEMO path. DEMO only.",
  negative: true,
  writes: true,
  plan: () => [
    t("prod-path-refused", "A write addressed to PROD is refused locally (nothing sent)", async (ctx) => {
      await setup(ctx);
      const base = ctx.client.connection.profile.baseUrl.replace(/\/+$/, "");
      const ex = await send(ctx, { key: "biz:isolation:prod-path", url: `${base}/api/v1/prod/contacts`, method: "POST", body: { name: "never sent", party_type: "business", address: { street: "x", city: "x", postal_code: "10000", country: "HR" } } });
      const r = ex.result;
      if (r.kind === "refused") return pass(`refused locally (${r.refusal.code}); not sent`, { verification: "local", expected: "refused by the Core before sending", exchange: ex, checks: [r.refusal.message] });
      return r.sent ? fail("unexpected-response", "A write addressed to the PROD path was SENT.", { exchange: ex, expected: "refused before sending" }) : skip("not-verifiable", "The request was not formed.", { exchange: ex });
    }),
    t("other-environment-key", "A write with a key of the other environment is rejected; nothing created", (ctx) => rejectedWrite(ctx, "other-env", "environment-mismatch")),
    t("missing-key", "A write without a key is rejected (401); nothing created", (ctx) => rejectedWrite(ctx, "no-key", "missing")),
    t("simulated-markers", "Every DEMO issue reply of the run says simulated: true", async (ctx) => {
      await setup(ctx);
      const issues = ctx.exchanges.filter((e) => ["invoiceIssue", "invoiceCreateAndIssue", "invoiceStorno", "invoiceCreditNote"].includes(e.replay.operationId ?? "") && e.result.kind === "response" && e.result.response.status === 201);
      if (issues.length === 0) return skip("missing-prerequisite", "No document was issued in this run (select the issuing, reversals or simulation suites).");
      const unmarked = issues.filter((e) => {
        const j = jsonOf(e);
        const op = isObj(j?.operation) ? j.operation : undefined;
        return j?.simulated !== true || (op !== undefined && op.simulated !== true);
      });
      return unmarked.length
        ? fail("business-assertion", `${unmarked.length} of ${issues.length} DEMO issue replies are not marked simulated (tests: ${[...new Set(unmarked.map((e) => e.testId))].join(", ")}).`, { expected: "simulated: true on every DEMO issue reply and operation", actual: `${issues.length - unmarked.length}/${issues.length} marked` })
        : pass(`${issues.length}/${issues.length} issue replies marked simulated`, { expected: "simulated: true on every DEMO issue reply and operation", checks: [`${issues.length} issue replies checked (reused, nothing sent)`] });
    }),
    t("demo-path-only", "Every write of the run went to the DEMO path", async (ctx) => {
      await setup(ctx);
      const writes = ctx.exchanges.filter((e) => e.result.sent && !["GET", "HEAD"].includes(e.result.request.method));
      const elsewhere = writes.filter((e) => !new URL(e.result.request.url).pathname.includes("/api/v1/demo/"));
      return elsewhere.length
        ? fail("unexpected-response", `${elsewhere.length} write(s) were sent outside /api/v1/demo/.`, { expected: "every write under /api/v1/demo/" })
        : pass(`${writes.length} writes, all under /api/v1/demo/`, { verification: "local", expected: "every write under /api/v1/demo/", checks: ["checked from the run's own request log"] });
    }),
  ],
};
