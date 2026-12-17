// Idempotency: a required key is enforced, a repeat with the same key returns the stored reply (never a second
// document), the same key with another body is refused, and an optional key on a draft create replays too.

import type { RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import { draft, idemKey, invoiceBody, invoiceOf, isObj, issued, jsonOf, judgeRefusal, judgeWrite, line, needs, ref, requireOperation, requireScopes, send, setup, str, type Obj } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `idempotency.${id}`, title, run });

const replayed = (headers: Readonly<Record<string, string>>) => headers["idempotent-replayed"] === "true";

export const idempotencySuite: SuiteDefinition = {
  id: "idempotency",
  title: "Idempotent replay",
  description: "A required Idempotency-Key is enforced; repeating a create-and-issue with the same key returns the stored reply (same document and number, Idempotent-Replayed: true) and issues nothing; the same key with another body is refused; an optional key on a draft create replays as well. DEMO only; creates data.",
  negative: false,
  writes: true,
  plan: () => [
    t("issue-without-key", "Issuing without Idempotency-Key is refused (400 idempotency_key_required)", async (ctx) => {
      requireOperation(ctx, "invoiceIssue");
      await requireScopes(ctx, ["invoices.issue"]);
      const d = needs(await draft(ctx, "idem"), "A draft for the idempotency test");
      const ex = await send(ctx, { key: "biz:issue-no-key", operationId: "invoiceIssue", pathParams: { id: String(d.id) }, withoutIdempotencyKey: true });
      return judgeRefusal(ex, { expected: "400 idempotency_key_required: nothing issued", statuses: [400], codes: ["idempotency_key_required"] });
    }),
    t("issue", "Create and issue with a chosen Idempotency-Key", async (ctx) => (await issued(ctx, "idem", { idempotencyKey: ref(ctx, "idem-key") })).outcome),
    t("replay", "The same key and body return the stored reply, nothing issued again", async (ctx) => {
      const first = invoiceOf(await issued(ctx, "idem", { idempotencyKey: ref(ctx, "idem-key") }), "The first issue");
      const body = await invoiceBody(ctx, { buyer: "business" });
      const ex = await send(ctx, { key: "biz:idem-replay", operationId: "invoiceCreateAndIssue", body, idempotencyKey: ref(ctx, "idem-key") });
      return judgeWrite(ex, {
        expected: "201, the same document id and number, Idempotent-Replayed: true",
        statuses: [201],
        check: (j, res) => {
          const inv = isObj(j.invoice) ? j.invoice : {};
          const problems: string[] = [];
          if (str(inv.id) !== str(first.id)) problems.push(`The replay names document ${str(inv.id)}, the first request ${str(first.id)}: a second document was created.`);
          if (str(inv.number) !== str(first.number)) problems.push(`The replay has number ${str(inv.number)}, the first ${str(first.number)}.`);
          if (!replayed(res.headers)) problems.push("The reply lacks Idempotent-Replayed: true.");
          return { problems, checks: [`same document ${str(first.id)} and number ${str(first.number)}`, "Idempotent-Replayed: true"] };
        },
      });
    }),
    t("conflict", "The same key with another body is refused (409 idempotency_conflict)", async (ctx) => {
      const s = await setup(ctx);
      invoiceOf(await issued(ctx, "idem", { idempotencyKey: ref(ctx, "idem-key") }), "The first issue");
      const body = await invoiceBody(ctx, { buyer: "business", lines: [line(s, "5", 1000)] });
      const ex = await send(ctx, { key: "biz:idem-conflict", operationId: "invoiceCreateAndIssue", body, idempotencyKey: ref(ctx, "idem-key") });
      return judgeRefusal(ex, { expected: "409 idempotency_conflict: the key belongs to another request; nothing issued", statuses: [409], codes: ["idempotency_conflict"] });
    }),
    t("draft-replay", "An optional key on a draft create replays the first reply", async (ctx) => {
      requireOperation(ctx, "invoiceCreate");
      await requireScopes(ctx, ["invoices.draft.create"]);
      const body = await invoiceBody(ctx, { buyer: "business" });
      const key = idemKey(ctx, "draft-replay");
      const first = await send(ctx, { key: "biz:draft-replay-1", operationId: "invoiceCreate", body, idempotencyKey: key });
      const one = judgeWrite(first, { expected: "201 Invoice (draft)", statuses: [201] });
      if (one.status !== "PASS") return one;
      const created = jsonOf(first) as Obj;
      ctx.recordCreated({ type: "invoice", id: String(created.id), kind: str(created.kind), status: str(created.status), number: undefined, externalRef: undefined, parentId: undefined });
      const second = await send(ctx, { key: "biz:draft-replay-2", operationId: "invoiceCreate", body, idempotencyKey: key });
      return judgeWrite(second, {
        expected: "201, the same draft id, Idempotent-Replayed: true",
        statuses: [201],
        check: (j, res) => {
          const problems: string[] = [];
          if (str(j.id) !== str(created.id)) problems.push(`The repeat created draft ${str(j.id)}; the first was ${str(created.id)}.`);
          if (!replayed(res.headers)) problems.push("The reply lacks Idempotent-Replayed: true.");
          return { problems, checks: [`same draft ${str(created.id)}`, "Idempotent-Replayed: true"] };
        },
      });
    }),
  ],
};
