// Payments on an issued document: partial and full payment with the rollup, the external-reference repeat, the
// payment list, the correction (delete and record again), and the refusal of a payment on a draft.

import { Skip, type RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import { cents, draft, idemKey, invoiceOf, isObj, issued, jsonOf, judgeRefusal, judgeWrite, money, needs, ref, requireOperation, requireScopes, send, setup, step, str, type BodyCheck, type Obj, type Step } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `payments.${id}`, title, run });

interface Target {
  readonly id: string;
  readonly gross: number;
  readonly half: number;
  readonly paidOn: string;
}

async function target(ctx: RunContext): Promise<Target> {
  const inv = invoiceOf(await issued(ctx, "payments"), "The invoice to pay");
  const gross = cents(isObj(inv.totals) ? inv.totals.gross : undefined);
  if (gross === undefined || gross <= 0) throw new Skip("not-verifiable", `The invoice's gross total (${JSON.stringify(isObj(inv.totals) ? inv.totals.gross : undefined)}) cannot be paid in two parts.`);
  const s = await setup(ctx);
  return { id: String(inv.id), gross, half: Math.floor(gross / 2), paidOn: str(inv.date_issued) ?? s.today };
}

function rollup(expectPaid: number, gross: number, status: string): (j: Obj) => BodyCheck {
  return (j) => {
    const r = isObj(j.rollup) ? j.rollup : isObj(j.amount_paid) || j.amount_paid !== undefined ? j : {};
    const problems: string[] = [];
    if (cents(r.amount_paid) !== expectPaid) problems.push(`rollup.amount_paid is ${str(r.amount_paid) ?? "missing"}, expected ${money(expectPaid)}.`);
    if (cents(r.outstanding) !== gross - expectPaid) problems.push(`rollup.outstanding is ${str(r.outstanding) ?? "missing"}, expected ${money(gross - expectPaid)}.`);
    if (r.paid_status !== status) problems.push(`rollup.paid_status is ${str(r.paid_status) ?? "missing"}, expected ${status}.`);
    return { problems, checks: [`paid ${money(expectPaid)} of ${money(gross)}, outstanding ${money(gross - expectPaid)}, ${status}`] };
  };
}

function payment(ctx: RunContext, name: string, amount: (t: Target) => number, paidBefore: (t: Target) => number, status: (t: Target) => string): Promise<Step> {
  return step(ctx, `payment:${name}`, async () => {
    requireOperation(ctx, "paymentRecord");
    await requireScopes(ctx, ["payments.record"]);
    const tg = await target(ctx);
    const body = { amount: money(amount(tg)), paid_on: tg.paidOn, method: "bank", reference: `API test ${ctx.tag}`, external_ref: ref(ctx, `payment-${name}`) };
    const ex = await send(ctx, { key: `biz:payment:${name}`, operationId: "paymentRecord", pathParams: { id: tg.id }, body, idempotencyKey: idemKey(ctx, `payment-${name}`) });
    const after = paidBefore(tg) + amount(tg);
    const outcome = judgeWrite(ex, {
      expected: `201 PaymentResult: ${money(amount(tg))} recorded; the rollup shows ${money(after)} paid, ${status(tg)}`,
      statuses: [201],
      check: rollup(after, tg.gross, status(tg)),
    });
    const json = jsonOf(ex);
    const p = isObj(json?.payment) ? json.payment : undefined;
    if (outcome.status === "PASS" && p) ctx.recordCreated({ type: "payment", id: String(p.id), kind: undefined, status: "recorded", number: undefined, externalRef: str(p.external_ref) ?? undefined, parentId: tg.id });
    return { outcome, ex, json: json ? { ...json, body } : undefined };
  });
}

const first = (ctx: RunContext) => payment(ctx, "partial", (t) => t.half, () => 0, () => "partial");
const second = (ctx: RunContext) => payment(ctx, "rest", (t) => t.gross - t.half, (t) => t.half, () => "paid");

function corrected(ctx: RunContext): Promise<Step> {
  return step(ctx, "payment-deleted", async () => {
    requireOperation(ctx, "paymentDelete");
    await requireScopes(ctx, ["payments.correct"]);
    const tg = await target(ctx);
    const p = needs(await second(ctx), "The second payment");
    const paymentId = str(isObj(p.payment) ? p.payment.id : undefined);
    if (!paymentId) throw new Skip("not-verifiable", "The payment reply has no payment id.");
    const ex = await send(ctx, { key: "biz:payment-delete", operationId: "paymentDelete", pathParams: { id: tg.id, payment_id: paymentId }, idempotencyKey: idemKey(ctx, "payment-delete") });
    const outcome = judgeWrite(ex, { expected: `200 PaymentRollup: back to ${money(tg.half)} paid, partial`, statuses: [200], check: rollup(tg.half, tg.gross, "partial") });
    if (outcome.status === "PASS") {
      const c = ctx.created.find((x) => x.type === "payment" && x.id === paymentId);
      if (c) Object.assign(c, { status: "deleted" });
    }
    return { outcome, ex, json: jsonOf(ex) };
  });
}

export const paymentsSuite: SuiteDefinition = {
  id: "payments",
  title: "Payments",
  description: "Issues an invoice and pays it in two parts (the rollup after each), repeats a payment by its external reference, lists the payments, corrects one (delete, then record again) and checks that a payment on a draft is refused. DEMO only; creates data.",
  negative: false,
  writes: true,
  plan: () => [
    t("partial", "Record a partial payment (POST /invoices/{id}/payments)", async (ctx) => (await first(ctx)).outcome),
    t("ref-repeat", "The same payment reference returns that payment; nothing recorded twice", async (ctx) => {
      const tg = await target(ctx);
      const p = needs(await first(ctx), "The partial payment");
      const ex = await send(ctx, { key: "biz:payment-repeat", operationId: "paymentRecord", pathParams: { id: tg.id }, body: p.body, idempotencyKey: idemKey(ctx, "payment-repeat") });
      const firstId = str(isObj(p.payment) ? p.payment.id : undefined);
      return judgeWrite(ex, {
        expected: "200 PaymentResult: the same payment; the rollup unchanged",
        statuses: [200],
        check: (j) => {
          const r = rollup(tg.half, tg.gross, "partial")(j);
          const id = str(isObj(j.payment) ? j.payment.id : undefined);
          if (id !== firstId) r.problems.push(`The repeat names payment ${id}, expected ${firstId}.`);
          return r;
        },
      });
    }),
    t("full", "Record the rest: the invoice is paid", async (ctx) => {
      needs(await first(ctx), "The partial payment");
      return (await second(ctx)).outcome;
    }),
    t("list", "GET /invoices/{id}/payments lists both payments and the rollup", async (ctx) => {
      requireOperation(ctx, "paymentsList");
      await requireScopes(ctx, ["payments.read"]);
      const tg = await target(ctx);
      const ids = [needs(await first(ctx), "The partial payment"), needs(await second(ctx), "The second payment")].map((p) => str(isObj(p.payment) ? p.payment.id : undefined));
      const ex = await send(ctx, { key: "biz:payments-list", operationId: "paymentsList", pathParams: { id: tg.id } });
      return judgeWrite(ex, {
        expected: "200 PaymentList with both payments; rollup paid",
        statuses: [200],
        check: (j) => {
          const items = Array.isArray(j.items) ? j.items.filter(isObj) : [];
          const r = rollup(tg.gross, tg.gross, "paid")(isObj(j.rollup) ? { rollup: j.rollup } : {});
          for (const id of ids) if (!items.some((i) => str(i.id) === id)) r.problems.push(`Payment ${id} is not listed.`);
          return { problems: r.problems, checks: [`${items.length} payments listed`, ...r.checks] };
        },
      });
    }),
    t("correct-delete", "Correct a payment: delete it (DELETE /invoices/{id}/payments/{payment_id})", async (ctx) => (await corrected(ctx)).outcome),
    t("correct-record", "Record the corrected payment: the invoice is paid again", async (ctx) => {
      needs(await corrected(ctx), "The payment deletion");
      return (await payment(ctx, "corrected", (t) => t.gross - t.half, (t) => t.half, () => "paid")).outcome;
    }),
    t("on-draft", "A payment on a draft is refused (409 conflict)", async (ctx) => {
      requireOperation(ctx, "paymentRecord");
      await requireScopes(ctx, ["payments.record"]);
      const s = await setup(ctx);
      const d = needs(await draft(ctx, "unpaid"), "A draft");
      const ex = await send(ctx, { key: "biz:payment-draft", operationId: "paymentRecord", pathParams: { id: String(d.id) }, body: { amount: "1.00", paid_on: s.today, method: "bank" }, idempotencyKey: idemKey(ctx, "payment-draft") });
      return judgeRefusal(ex, { expected: "409 conflict (not issued): no payment on a draft", statuses: [409], codes: ["conflict"], detailCodes: ["not_issued", "draft", "not_payable"] });
    }),
  ],
};
