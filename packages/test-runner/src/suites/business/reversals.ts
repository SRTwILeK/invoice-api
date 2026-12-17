// Reversals: storno, full and partial credit notes (with apply-credit and the over-credit ceiling), the credit
// note's system payment row, and debit notes. Each starts from its own freshly issued invoice.

import { Skip, type RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import {
  cents, checkIssueResult, idemKey, invoiceOf, isObj, issueDraft, issued, jsonOf, judgeRefusal, judgeWrite, line, money, needs, recordInvoice, ref, requireOperation,
  requireScopes, send, setup, step, str, type BodyCheck, type Obj, type Step,
} from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `reversals.${id}`, title, run });

const grossOf = (inv: Obj) => cents(isObj(inv.totals) ? inv.totals.gross : undefined);

/** The reversing document's gross is the parent's, negated. */
function negates(parent: Obj): (j: Obj) => BodyCheck {
  return (j) => {
    const inv = isObj(j.invoice) ? j.invoice : {};
    const pg = grossOf(parent);
    const g = grossOf(inv);
    if (pg === undefined || g === undefined) return { problems: ["A gross total is missing."], checks: [] };
    return g === -pg ? { problems: [], checks: [`gross ${money(g)} = −${money(pg)}`] } : { problems: [`gross is ${money(g)}, expected −${money(pg)} (the parent's, negated).`], checks: [] };
  };
}

function both(...fns: Array<(j: Obj) => BodyCheck>): (j: Obj) => BodyCheck {
  return (j) => fns.map((f) => f(j)).reduce((a, b) => ({ problems: [...a.problems, ...b.problems], checks: [...a.checks, ...b.checks] }), { problems: [], checks: [] });
}

function storno(ctx: RunContext): Promise<Step> {
  return step(ctx, "storno", async () => {
    requireOperation(ctx, "invoiceStorno");
    await requireScopes(ctx, ["invoices.storno"]);
    const parent = invoiceOf(await issued(ctx, "storno-parent"), "The invoice to cancel");
    const ex = await send(ctx, { key: "biz:storno", operationId: "invoiceStorno", pathParams: { id: String(parent.id) }, body: { reason: "API Test Runner storno", external_ref: ref(ctx, "storno") }, idempotencyKey: idemKey(ctx, "storno") });
    const outcome = judgeWrite(ex, {
      expected: "201 IssueResult: a storno (type 384) of the parent, issued under the next number, gross negated",
      statuses: [201],
      check: both((j) => checkIssueResult(j, { typeCode: "384", parentId: String(parent.id) }), negates(parent)),
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, isObj(json?.invoice) ? json.invoice : undefined);
    return { outcome, ex, json };
  });
}

function fullCredit(ctx: RunContext): Promise<Step> {
  return step(ctx, "credit-full", async () => {
    requireOperation(ctx, "invoiceCreditNote");
    await requireScopes(ctx, ["invoices.credit_note"]);
    const parent = invoiceOf(await issued(ctx, "credit-full-parent"), "The invoice to credit in full");
    const ex = await send(ctx, { key: "biz:credit-full", operationId: "invoiceCreditNote", pathParams: { id: String(parent.id) }, body: { mode: "full", settle_parent: true, reason: "API Test Runner full credit", external_ref: ref(ctx, "credit-full") }, idempotencyKey: idemKey(ctx, "credit-full") });
    const outcome = judgeWrite(ex, {
      expected: "201 IssueResult: an issued credit note (381) for the whole amount, settled on the parent (settled: true)",
      statuses: [201],
      check: both((j) => checkIssueResult(j, { kind: "credit_note", typeCode: "381", parentId: String(parent.id) }), negates(parent), (j) =>
        j.settled === true ? { problems: [], checks: ["settled on the parent"] } : { problems: [`settle_parent was asked for, but settled is ${JSON.stringify(j.settled)}${j.settle_warning ? ` (${str(j.settle_warning)})` : ""}.`], checks: [] }),
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, isObj(json?.invoice) ? json.invoice : undefined);
    return { outcome, ex, json: json ? { ...json, parent } : undefined };
  });
}

function partialCredit(ctx: RunContext): Promise<Step> {
  return step(ctx, "credit-partial", async () => {
    requireOperation(ctx, "invoiceCreditNote");
    const s = await requireScopes(ctx, ["invoices.credit_note"]);
    const parent = invoiceOf(await issued(ctx, "partial-parent"), "The invoice to credit in part");
    const ex = await send(ctx, { key: "biz:credit-partial", operationId: "invoiceCreditNote", pathParams: { id: String(parent.id) }, body: { mode: "partial", lines: [line(s, "1", -1000, "Synthetic partial credit")], reason: "API Test Runner partial credit", external_ref: ref(ctx, "credit-partial") }, idempotencyKey: idemKey(ctx, "credit-partial") });
    const outcome = judgeWrite(ex, {
      expected: "201 IssueResult: a credit note DRAFT (no number yet) on the parent",
      statuses: [201],
      check: (j) => {
        const inv = isObj(j.invoice) ? j.invoice : {};
        const problems: string[] = [];
        if (inv.status !== "draft") problems.push(`status is ${str(inv.status)}, expected draft.`);
        if (inv.kind !== "credit_note") problems.push(`kind is ${str(inv.kind)}, expected credit_note.`);
        if (str(inv.parent_id) !== str(parent.id)) problems.push(`parent_id is ${str(inv.parent_id)}, expected ${str(parent.id)}.`);
        if (inv.number !== null && inv.number !== undefined) problems.push("A credit note draft must have no number yet.");
        return { problems, checks: ["credit_note draft on the parent, no number"] };
      },
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, isObj(json?.invoice) ? json.invoice : undefined);
    return { outcome, ex, json: json ? { ...json, parent } : undefined };
  });
}

async function partialIssued(ctx: RunContext): Promise<Step> {
  const p = needs(await partialCredit(ctx), "The partial credit note draft");
  const cn = isObj(p.invoice) ? p.invoice : {};
  return issueDraft(ctx, "credit-partial", String(cn.id), { kind: "credit_note", typeCode: "381", parentId: str((p.parent as Obj).id) }, ["invoices.issue", "invoices.credit_note"]);
}

function debitDraft(ctx: RunContext): Promise<Step> {
  return step(ctx, "debit", async () => {
    requireOperation(ctx, "invoiceDebitNote");
    const s = await requireScopes(ctx, ["invoices.debit_note"]);
    const parent = invoiceOf(await issued(ctx, "partial-parent"), "The invoice to charge more");
    const ex = await send(ctx, { key: "biz:debit", operationId: "invoiceDebitNote", pathParams: { id: String(parent.id) }, body: { lines: [line(s, "1", 1500, "Synthetic additional charge")], reason: "API Test Runner debit note", external_ref: ref(ctx, "debit") }, idempotencyKey: idemKey(ctx, "debit") });
    const outcome = judgeWrite(ex, {
      expected: "201 Invoice: a debit note draft on the parent",
      statuses: [201],
      check: (j) => {
        const problems: string[] = [];
        if (j.kind !== "debit_note") problems.push(`kind is ${str(j.kind)}, expected debit_note.`);
        if (j.status !== "draft") problems.push(`status is ${str(j.status)}, expected draft.`);
        if (str(j.parent_id) !== str(parent.id)) problems.push(`parent_id is ${str(j.parent_id)}, expected ${str(parent.id)}.`);
        return { problems, checks: ["debit_note draft on the parent"] };
      },
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, json);
    return { outcome, ex, json: json ? { ...json, parentId: str(parent.id) } : undefined };
  });
}

/**
 * The paid_status `reversed` (a fully stornoed original and its storno; a credit note says `credit` everywhere)
 * came with a later contract revision. Older contracts do not know it: the tests are SKIPPED there, not failed.
 */
function requireReversedStatus(ctx: RunContext): void {
  const rollup = ctx.registry.resolve("/components/schemas/PaymentRollup");
  const props = isObj(rollup) && isObj(rollup.properties) ? rollup.properties : {};
  const status = isObj(props.paid_status) ? props.paid_status : {};
  const values = Array.isArray(status.enum) ? status.enum : [];
  if (!values.includes("reversed")) {
    const c = ctx.registry.contract;
    throw new Skip("not-available", `The selected contract (${c.specificationType}, revision ${c.revision ?? "unknown"}) has no paid_status reversed; this rule belongs to a later revision.`);
  }
}

/** A reversed rollup: nothing outstanding; `overpaid` as given (null: nothing received; undefined: not checked). */
function reversedRollup(overpaid: null | undefined): (j: Obj) => BodyCheck {
  return (j) => {
    const r = isObj(j.rollup) ? j.rollup : {};
    const problems: string[] = [];
    if (r.paid_status !== "reversed") problems.push(`rollup.paid_status is ${str(r.paid_status)}, expected reversed.`);
    if (cents(r.outstanding) !== 0) problems.push(`rollup.outstanding is ${str(r.outstanding)}, expected 0.00.`);
    if (overpaid === null && r.overpaid !== null && r.overpaid !== undefined) problems.push(`rollup.overpaid is ${str(r.overpaid)}, expected null (no money was received).`);
    return { problems, checks: ["reversed, outstanding 0.00"] };
  };
}

export const reversalsSuite: SuiteDefinition = {
  id: "reversals",
  title: "Storno, credit and debit notes",
  description: "Cancels an issued invoice with a storno (and refuses a second), lists it as related; credits an invoice in full with settlement (refuses a second; its CN payment row cannot be deleted); credits another in part (draft, issue, apply-credit), refuses a credit above the remainder; creates and issues a debit note. DEMO only; issues numbered DEMO documents.",
  negative: false,
  writes: true,
  plan: () => [
    t("storno", "Storno an issued invoice (POST /invoices/{id}/storno)", async (ctx) => (await storno(ctx)).outcome),
    t("storno-again", "A second storno is refused (409 already_reversed)", async (ctx) => {
      needs(await storno(ctx), "The storno");
      const parent = invoiceOf(await issued(ctx, "storno-parent"), "The cancelled invoice");
      const ex = await send(ctx, { key: "biz:storno-again", operationId: "invoiceStorno", pathParams: { id: String(parent.id) }, body: { reason: "second storno" }, idempotencyKey: idemKey(ctx, "storno-again") });
      return judgeRefusal(ex, { expected: "409 already_reversed: no second storno", statuses: [409], codes: ["already_reversed"] });
    }),
    t("related", "GET /invoices/{id}/related lists the storno", async (ctx) => {
      requireOperation(ctx, "invoiceRelated");
      await requireScopes(ctx, ["invoices.read"]);
      const s = needs(await storno(ctx), "The storno");
      const stornoId = str(isObj(s.invoice) ? s.invoice.id : undefined);
      const parent = invoiceOf(await issued(ctx, "storno-parent"), "The cancelled invoice");
      const ex = await send(ctx, { key: "biz:related", operationId: "invoiceRelated", pathParams: { id: String(parent.id) } });
      return judgeWrite(ex, {
        expected: "200: the family lists the storno with relation storno",
        statuses: [200],
        check: (j) => {
          const items = Array.isArray(j.items) ? j.items.filter(isObj) : [];
          return items.some((i) => str(i.id) === stornoId && i.relation === "storno")
            ? { problems: [], checks: [`storno ${stornoId} listed`] }
            : { problems: [`The related documents do not list the storno ${stornoId} with relation storno.`], checks: [] };
        },
      });
    }),
    t("storno-reversed", "After a full storno, the original and the storno are reversed (nothing outstanding)", async (ctx) => {
      requireReversedStatus(ctx);
      requireOperation(ctx, "paymentsList");
      await requireScopes(ctx, ["payments.read"]);
      const st = needs(await storno(ctx), "The storno");
      const parent = invoiceOf(await issued(ctx, "storno-parent"), "The cancelled invoice");
      const stornoId = str(isObj(st.invoice) ? st.invoice.id : undefined) ?? "";
      const original = await send(ctx, { key: "biz:storno-parent-payments", operationId: "paymentsList", pathParams: { id: String(parent.id) } });
      const first = judgeWrite(original, { expected: "200 PaymentList of the original: paid_status reversed, outstanding 0.00, overpaid null (nothing was received)", statuses: [200], check: reversedRollup(null) });
      if (first.status !== "PASS") return first;
      const own = await send(ctx, { key: "biz:storno-payments", operationId: "paymentsList", pathParams: { id: stornoId } });
      const second = judgeWrite(own, { expected: "200 PaymentList of the storno: paid_status reversed, outstanding 0.00", statuses: [200], check: reversedRollup(undefined) });
      return second.status === "PASS" ? { ...second, checks: [...(first.checks ?? []), ...(second.checks ?? [])] } : second;
    }),
    t("credit-full", "Full credit note with settlement on the parent (mode full)", async (ctx) => (await fullCredit(ctx)).outcome),
    t("credit-note-status", "A credit note's own payment rollup says credit", async (ctx) => {
      requireReversedStatus(ctx);
      requireOperation(ctx, "paymentsList");
      await requireScopes(ctx, ["payments.read"]);
      const c = needs(await fullCredit(ctx), "The full credit note");
      const cnId = str(isObj(c.invoice) ? c.invoice.id : undefined) ?? "";
      const ex = await send(ctx, { key: "biz:credit-note-payments", operationId: "paymentsList", pathParams: { id: cnId } });
      return judgeWrite(ex, {
        expected: "200 PaymentList of the credit note: paid_status credit",
        statuses: [200],
        check: (j) => {
          const r = isObj(j.rollup) ? j.rollup : {};
          return r.paid_status === "credit" ? { problems: [], checks: ["credit note rollup: credit"] } : { problems: [`rollup.paid_status is ${str(r.paid_status)}, expected credit.`], checks: [] };
        },
      });
    }),
    t("credit-full-again", "A second full credit note is refused (409 already_reversed)", async (ctx) => {
      const c = needs(await fullCredit(ctx), "The full credit note");
      const parent = c.parent as Obj;
      const ex = await send(ctx, { key: "biz:credit-full-again", operationId: "invoiceCreditNote", pathParams: { id: String(parent.id) }, body: { mode: "full" }, idempotencyKey: idemKey(ctx, "credit-full-again") });
      return judgeRefusal(ex, { expected: "409 already_reversed (fully credited)", statuses: [409], codes: ["already_reversed"] });
    }),
    t("credit-row-protected", "The credit note's CN payment row cannot be deleted (422 system_payment)", async (ctx) => {
      requireOperation(ctx, "paymentDelete");
      await requireScopes(ctx, ["payments.read", "payments.correct"]);
      const c = needs(await fullCredit(ctx), "The full credit note");
      const parent = c.parent as Obj;
      const list = await send(ctx, { key: "biz:credit-full-payments", operationId: "paymentsList", pathParams: { id: String(parent.id) } });
      const listed = judgeWrite(list, { expected: "200 PaymentList of the parent", statuses: [200] });
      if (listed.status !== "PASS") return listed;
      const items = Array.isArray(jsonOf(list)?.items) ? (jsonOf(list)?.items as unknown[]).filter(isObj) : [];
      const cnRow = items.find((i) => i.system_kind === "CN");
      if (!cnRow) return { ...listed, status: "FAIL", category: "business-assertion", reason: "The credit note was settled on the parent (settled: true), but the parent lists no CN payment row." };
      const ex = await send(ctx, { key: "biz:delete-cn-row", operationId: "paymentDelete", pathParams: { id: String(parent.id), payment_id: String(cnRow.id) }, idempotencyKey: idemKey(ctx, "delete-cn-row") });
      return judgeRefusal(ex, { expected: "422 system_payment: a credit note's settlement row is never deleted", statuses: [422], codes: ["system_payment"] });
    }),
    t("credit-partial", "Partial credit note: a draft with the given lines (mode partial)", async (ctx) => (await partialCredit(ctx)).outcome),
    t("credit-partial-issue", "Issue the partial credit note (POST /invoices/{id}/issue)", async (ctx) => (await partialIssued(ctx)).outcome),
    t("apply-credit", "Apply the issued credit note to its parent (POST /invoices/{id}/apply-credit)", async (ctx) => {
      requireOperation(ctx, "invoiceApplyCredit");
      await requireScopes(ctx, ["invoices.credit_note"]);
      const cnIssue = needs(await partialIssued(ctx), "The issued partial credit note");
      const cn = isObj(cnIssue.invoice) ? cnIssue.invoice : {};
      const credit = -(grossOf(cn) ?? 0);
      const ex = await send(ctx, { key: "biz:apply-credit", operationId: "invoiceApplyCredit", pathParams: { id: String(cn.id) }, idempotencyKey: idemKey(ctx, "apply-credit") });
      return judgeWrite(ex, {
        expected: `200 PaymentRollup of the parent: ${money(credit)} paid by the credit note, partial`,
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (cents(j.amount_paid) !== credit) problems.push(`amount_paid is ${str(j.amount_paid) ?? "missing"}, expected the credit ${money(credit)}.`);
          if (j.paid_status !== "partial") problems.push(`paid_status is ${str(j.paid_status)}, expected partial.`);
          return { problems, checks: [`parent paid ${money(credit)} by the credit note`] };
        },
      });
    }),
    t("over-credit", "A credit above the remaining amount is refused (409 over_credit)", async (ctx) => {
      const s = await setup(ctx);
      await requireScopes(ctx, ["invoices.credit_note", "invoices.issue"]);
      needs(await partialIssued(ctx), "The issued partial credit note");
      const parent = invoiceOf(await issued(ctx, "partial-parent"), "The partly credited invoice");
      const g = grossOf(parent) ?? 0;
      const body = { mode: "partial", lines: [line(s, "1", -2 * g, "Synthetic excessive credit")], reason: "API Test Runner over-credit check" };
      const ex = await send(ctx, { key: "biz:over-credit", operationId: "invoiceCreditNote", pathParams: { id: String(parent.id) }, body, idempotencyKey: idemKey(ctx, "over-credit") });
      const expected = { expected: "409 over_credit, at creation or at issue: never more credit than the remainder", statuses: [409], codes: ["over_credit"] };
      const r = ex.result.kind === "response" ? ex.result.response : undefined;
      if (!r || r.status !== 201) return judgeRefusal(ex, expected);
      // The ceiling is enforced when the number is claimed: issue the draft and expect the refusal there.
      const d = isObj(jsonOf(ex)?.invoice) ? (jsonOf(ex)?.invoice as Obj) : {};
      recordInvoice(ctx, d);
      const issue = await send(ctx, { key: "biz:over-credit-issue", operationId: "invoiceIssue", pathParams: { id: String(d.id) }, idempotencyKey: idemKey(ctx, "over-credit-issue") });
      const outcome = judgeRefusal(issue, expected);
      if (outcome.status === "PASS" && ctx.registry.get("invoiceDelete")?.status === "available" && s.scopes.includes("invoices.draft.delete")) {
        const del = await send(ctx, { key: "biz:over-credit-delete", operationId: "invoiceDelete", pathParams: { id: String(d.id) } });
        if (del.result.kind === "response" && del.result.response.status === 204) {
          const c = ctx.created.find((x) => x.type === "invoice" && x.id === String(d.id));
          if (c) Object.assign(c, { status: "deleted" });
          return { ...outcome, checks: [...(outcome.checks ?? []), "the refused draft was deleted again"] };
        }
      }
      return outcome;
    }),
    t("debit-note", "Debit note draft on an issued invoice (POST /invoices/{id}/debit-notes)", async (ctx) => (await debitDraft(ctx)).outcome),
    t("debit-note-issue", "Issue the debit note", async (ctx) => {
      const d = needs(await debitDraft(ctx), "The debit note draft");
      if (!d.id) throw new Skip("not-verifiable", "The debit note reply has no id.");
      return (await issueDraft(ctx, "debit", String(d.id), { kind: "debit_note", typeCode: "383", parentId: str(d.parentId) }, ["invoices.issue", "invoices.debit_note"])).outcome;
    }),
  ],
};
