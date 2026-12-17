// External references: finding a document by its reference (with its operation, the recovery path after a lost
// reply), the repeat that returns the existing document, the conflict on different content, claiming a reference
// for an existing document, and a deleted draft's reference staying reserved.

import type { RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import { issuedMain, deletedDraft } from "./issuing.ts";
import { idemKey, invoiceBody, invoiceOf, isObj, issued, judgeRefusal, judgeWrite, line, needs, ref, requireOperation, requireScopes, send, setup, str } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `external-refs.${id}`, title, run });

const refDoc = (ctx: RunContext) => issued(ctx, "ref", { externalRef: ref(ctx, "invoice") });

export const externalRefsSuite: SuiteDefinition = {
  id: "external-refs",
  title: "External references",
  description: "Finds an issued document by its external reference with its operation (the recovery path after a lost reply), checks that repeating create-and-issue with the same reference returns that document without issuing again, that different content is refused, that a reference can be claimed for an existing document, and that a deleted draft's reference stays reserved. DEMO only; creates data.",
  negative: false,
  writes: true,
  plan: () => [
    t("by-ref", "GET /invoices/by-ref/{external_ref}?include=operations finds the document and its operation", async (ctx) => {
      requireOperation(ctx, "invoiceByRef");
      await requireScopes(ctx, ["invoices.read"]);
      const res = needs(await refDoc(ctx), "The created-and-issued invoice");
      const inv = isObj(res.invoice) ? res.invoice : {};
      const opId = isObj(res.operation) ? str(res.operation.id) : undefined;
      const ex = await send(ctx, { key: "biz:by-ref", operationId: "invoiceByRef", pathParams: { external_ref: ref(ctx, "invoice") }, query: { include: ["operations"] } });
      return judgeWrite(ex, {
        expected: "200 Invoice: the same document, with its issue operation",
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (str(j.id) !== str(inv.id)) problems.push(`by-ref returned document ${str(j.id)}, expected ${str(inv.id)}.`);
          const ops = Array.isArray(j.operations) ? j.operations.filter(isObj) : [];
          if (opId && !ops.some((o) => str(o.id) === opId)) problems.push(`operations does not list ${opId}.`);
          return { problems, checks: [`document ${str(inv.id)}`, `operation ${opId ?? "?"} listed`] };
        },
      });
    }),
    t("repeat", "Create-and-issue with the same reference returns the issued document; nothing issued again", async (ctx) => {
      const inv = invoiceOf(await refDoc(ctx), "The created-and-issued invoice");
      const body = await invoiceBody(ctx, { buyer: "business", externalRef: ref(ctx, "invoice") });
      const ex = await send(ctx, { key: "biz:ref-repeat", operationId: "invoiceCreateAndIssue", body, idempotencyKey: idemKey(ctx, "ref-repeat") });
      return judgeWrite(ex, {
        expected: "200 IssueResult: the existing document, same id and number",
        statuses: [200],
        check: (j) => {
          const got = isObj(j.invoice) ? j.invoice : {};
          const problems: string[] = [];
          if (str(got.id) !== str(inv.id)) problems.push(`The repeat names document ${str(got.id)}, expected the existing ${str(inv.id)}.`);
          if (str(got.number) !== str(inv.number)) problems.push(`The repeat has number ${str(got.number)}, expected ${str(inv.number)}.`);
          return { problems, checks: [`existing document ${str(inv.id)}, number ${str(inv.number)}`] };
        },
      });
    }),
    t("conflict", "The same reference with different content is refused (409 external_ref_conflict)", async (ctx) => {
      const s = await setup(ctx);
      invoiceOf(await refDoc(ctx), "The created-and-issued invoice");
      const body = await invoiceBody(ctx, { buyer: "business", externalRef: ref(ctx, "invoice"), lines: [line(s, "7", 1000)] });
      const ex = await send(ctx, { key: "biz:ref-conflict", operationId: "invoiceCreateAndIssue", body, idempotencyKey: idemKey(ctx, "ref-conflict") });
      return judgeRefusal(ex, { expected: "409 external_ref_conflict: nothing created or issued", statuses: [409], codes: ["external_ref_conflict"] });
    }),
    t("claim", "Claim a reference for an existing document (POST /invoices/{id}/external-refs)", async (ctx) => {
      requireOperation(ctx, "invoiceClaimRef");
      await requireScopes(ctx, ["external_refs.claim", "invoices.read"]);
      const inv = invoiceOf(await issuedMain(ctx), "The issued test invoice");
      const claimed = ref(ctx, "claimed");
      const ex = await send(ctx, { key: "biz:claim", operationId: "invoiceClaimRef", pathParams: { id: String(inv.id) }, body: { external_ref: claimed } });
      const outcome = judgeWrite(ex, { expected: "200 Invoice carrying the claimed reference", statuses: [200], check: (j) => (j.external_ref === claimed ? { problems: [], checks: ["external_ref claimed"] } : { problems: [`external_ref is ${JSON.stringify(j.external_ref)}, expected ${claimed}.`], checks: [] }) });
      if (outcome.status !== "PASS") return outcome;
      const look = await send(ctx, { key: "biz:claim-lookup", operationId: "invoiceByRef", pathParams: { external_ref: claimed } });
      const found = judgeWrite(look, { expected: "200: by-ref finds the document under the claimed reference", statuses: [200], check: (j) => (str(j.id) === str(inv.id) ? { problems: [], checks: ["found by the claimed reference"] } : { problems: [`by-ref found ${str(j.id)}, expected ${str(inv.id)}.`], checks: [] }) });
      return found.status === "PASS" ? { ...outcome, checks: [...(outcome.checks ?? []), ...(found.checks ?? [])] } : found;
    }),
    t("deleted-draft-reference", "A deleted draft's reference stays reserved (409 external_ref_exists)", async (ctx) => {
      needs(await deletedDraft(ctx), "The deleted draft");
      requireOperation(ctx, "invoiceCreate");
      const body = await invoiceBody(ctx, { buyer: "business", externalRef: ref(ctx, "draft-deleted") });
      const ex = await send(ctx, { key: "biz:tombstone", operationId: "invoiceCreate", body });
      return judgeRefusal(ex, { expected: "409 external_ref_exists: the reference of a deleted draft is never reused", statuses: [409], codes: ["external_ref_exists"] });
    }),
  ],
};
