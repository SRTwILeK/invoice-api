// Advance invoices and their settlement on a final invoice: an issued advance (386), the candidates of a final
// draft, the settlement plan (plan, change, remove, read), issuing the final with its settlement storno (381),
// create-and-issue with settle_advances[], the advance's remaining value (exhausted, stornoed) and the documented
// refusals. Every advance and final is created by the run itself (run-tagged), on DEMO only.

import { Skip, type RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import {
  cents, checkIssueResult, draft, idemKey, invoiceOf, isObj, issueDraft, issued, jsonOf, judgeRefusal, judgeWrite, line, money, needs, recordInvoice, ref,
  requireOperation, requireScopes, send, setup, step, str, type BodyCheck, type Obj, type Step,
} from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `advances.${id}`, title, run });

const grossOf = (inv: Obj): number | undefined => cents(isObj(inv.totals) ? inv.totals.gross : undefined);

/** Net of an advance's single line, in cents: 1 × 50.00. Smaller than the final's gross, so it can be settled in full. */
const ADVANCE_NET = 5000;

/** An issued advance invoice (386), once per name. Its lines carry a KPD code (the issue gate requires it). */
async function advance(ctx: RunContext, name: string): Promise<Obj> {
  requireOperation(ctx, "invoiceCreateAndIssue");
  const s = await requireScopes(ctx, ["advances.create"]);
  if (!s.kpd) {
    throw new Skip(
      s.scopes.includes("reference_data.read") ? "not-configured" : "missing-permission",
      "An advance invoice's lines need a KPD code, and the suites take one from the KPD catalogue (GET /reference-data/kpd, scope reference_data.read), which gave none.",
    );
  }
  return invoiceOf(await issued(ctx, `advance-${name}`, { kind: "advance", externalRef: ref(ctx, `advance-${name}`), lines: [line(s, "1", ADVANCE_NET, "Synthetic advance payment")] }), `The advance invoice "${name}"`);
}

/** A final invoice draft with the advance planned through settle_advances[] (amount omitted: the default). */
function finalDraft(ctx: RunContext): Promise<Step> {
  return step(ctx, "advances:final-draft", async () => {
    const adv = await advance(ctx, "main");
    return draft(ctx, "advance-final", { externalRef: ref(ctx, "advance-final"), settleAdvances: [{ advance_id: Number(adv.id) }] });
  });
}

/** A final invoice draft without settlements, for the plan / change / remove / refusal tests. */
function freeDraft(ctx: RunContext): Promise<Step> {
  return draft(ctx, "advance-free", { externalRef: ref(ctx, "advance-free") });
}

function settlementsOf(plan: Obj): Obj[] {
  return Array.isArray(plan.settlements) ? plan.settlements.filter(isObj) : [];
}

/** A SettlementPlan check: status, room and the one settlement of the advance. */
function checkPlan(e: { advanceId: string; status: string; amount?: number; state?: string; room?: number | null; count?: number }): (j: Obj) => BodyCheck {
  return (j) => {
    const problems: string[] = [];
    const checks: string[] = [];
    if (j.status !== undefined && j.status !== e.status) problems.push(`status is ${str(j.status)}, expected ${e.status}.`);
    if (e.room !== undefined) {
      if (e.room === null ? j.room !== null : cents(j.room) !== e.room) problems.push(`room is ${JSON.stringify(j.room)}, expected ${e.room === null ? "null (an issued final)" : money(e.room)}.`);
      else checks.push(`room ${e.room === null ? "null" : money(e.room)}`);
    }
    const rows = settlementsOf(j);
    if (e.count !== undefined && rows.length !== e.count) problems.push(`${rows.length} settlements listed, expected ${e.count}.`);
    if (e.count === 0) return { problems, checks: [...checks, "no settlement planned"] };
    const row = rows.find((r) => str(r.advance_id) === e.advanceId);
    if (!row) return { problems: [...problems, `The plan lists no settlement of advance ${e.advanceId}.`], checks };
    if (e.amount !== undefined && cents(row.amount) !== e.amount) problems.push(`The settlement's amount is ${str(row.amount) ?? "null"}, expected ${money(e.amount)}.`);
    if (e.state !== undefined && row.state !== e.state) problems.push(`The settlement's state is ${str(row.state)}, expected ${e.state}.`);
    checks.push(`advance ${e.advanceId}: ${str(row.amount)} ${str(row.state)}`);
    return { problems, checks };
  };
}

async function planRead(ctx: RunContext, key: string, finalId: string): Promise<{ ex: Awaited<ReturnType<typeof send>> }> {
  requireOperation(ctx, "advancesGet");
  await requireScopes(ctx, ["advances.read"]);
  return { ex: await send(ctx, { key: `biz:${key}`, operationId: "advancesGet", pathParams: { id: finalId } }) };
}

function finalIssued(ctx: RunContext): Promise<Step> {
  return step(ctx, "advances:final-issued", async () => {
    const final = needs(await finalDraft(ctx), "The final invoice draft");
    const adv = await advance(ctx, "main");
    const expectSettled = Math.min(grossOf(adv) ?? 0, grossOf(final) ?? 0);
    const s = await issueDraft(ctx, "advance-final", String(final.id), { kind: "invoice" }, ["invoices.issue", "advances.settle"]);
    if (s.outcome.status !== "PASS" || !s.json) return s;
    // The issue itself passed; now the settlement it must have made.
    const stornos = Array.isArray(s.json.settlement_stornos) ? s.json.settlement_stornos.filter(isObj) : [];
    const problems: string[] = [];
    if (stornos.length !== 1) problems.push(`settlement_stornos lists ${stornos.length} documents, expected 1 (the advance's settlement storno).`);
    const st = stornos[0];
    if (st) {
      if (str(st.type_code) !== "381") problems.push(`The settlement storno's type_code is ${str(st.type_code) ?? "null"}, expected 381.`);
      if (st.status !== "issued" || !str(st.number)) problems.push("The settlement storno is not issued with a number.");
      if (grossOf(st) !== -expectSettled) problems.push(`The settlement storno's gross is ${str(isObj(st.totals) ? st.totals.gross : undefined)}, expected −${money(expectSettled)}.`);
      recordInvoice(ctx, st);
    }
    if (problems.length) return { ...s, outcome: { ...s.outcome, status: "FAIL", category: "business-assertion", reason: problems.join(" ") } };
    return { ...s, outcome: { ...s.outcome, checks: [...(s.outcome.checks ?? []), `settlement storno ${str(st?.number)} (381) −${money(expectSettled)}`] } };
  });
}

function stornoedAdvance(ctx: RunContext): Promise<Step> {
  return step(ctx, "advances:stornoed", async () => {
    requireOperation(ctx, "invoiceStorno");
    await requireScopes(ctx, ["invoices.storno", "advances.reverse"]);
    const adv = await advance(ctx, "storno");
    const ex = await send(ctx, { key: "biz:advance-storno", operationId: "invoiceStorno", pathParams: { id: String(adv.id) }, body: { reason: "API Test Runner advance storno", external_ref: ref(ctx, "advance-storno") }, idempotencyKey: idemKey(ctx, "advance-storno") });
    const outcome = judgeWrite(ex, {
      expected: "201 IssueResult: a storno (384) of the advance, gross negated",
      statuses: [201],
      check: (j) => {
        const r = checkIssueResult(j, { typeCode: "384", parentId: String(adv.id) });
        const g = isObj(j.invoice) ? grossOf(j.invoice) : undefined;
        const pg = grossOf(adv);
        if (g !== undefined && pg !== undefined && g !== -pg) r.problems.push(`gross is ${money(g)}, expected −${money(pg)}.`);
        return r;
      },
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, isObj(json?.invoice) ? json.invoice : undefined);
    return { outcome, ex, json: outcome.status === "PASS" ? { ...json, advance: adv } : json };
  });
}

export const advancesSuite: SuiteDefinition = {
  id: "advances",
  title: "Advances and settlement",
  description: "Issues advance invoices (386) and settles them on final invoices: candidates, the settlement plan (plan, change, remove, read), issuing the final with its settlement storno (381) and payment, create-and-issue with settle_advances[], exhausted and stornoed advances refused, and the documented refusals. Needs the advances.* scopes and a KPD code. DEMO only, with the DEMO write opt-in.",
  negative: false,
  writes: true,
  plan: () => [
    t("advance-issue", "Issue an advance invoice (kind advance, 386)", async (ctx) => {
      await advance(ctx, "main");
      return (await issued(ctx, "advance-main")).outcome;
    }),
    t("advance-paid", "The issued advance is paid in full (its rollup: paid, outstanding 0.00)", async (ctx) => {
      requireOperation(ctx, "paymentsList");
      await requireScopes(ctx, ["payments.read"]);
      const adv = await advance(ctx, "main");
      const ex = await send(ctx, { key: "biz:advance-payments", operationId: "paymentsList", pathParams: { id: String(adv.id) } });
      return judgeWrite(ex, {
        expected: "200 PaymentList: the advance records the money received (paid, outstanding 0.00)",
        statuses: [200],
        check: (j) => {
          const r = isObj(j.rollup) ? j.rollup : {};
          const problems: string[] = [];
          if (r.paid_status !== "paid") problems.push(`rollup.paid_status is ${str(r.paid_status)}, expected paid.`);
          if (cents(r.outstanding) !== 0) problems.push(`rollup.outstanding is ${str(r.outstanding)}, expected 0.00.`);
          return { problems, checks: [`advance ${str(adv.number)} paid ${str(r.amount_paid)}`] };
        },
      });
    }),
    t("final-draft", "A final invoice draft with settle_advances[] (the advance planned with the draft)", async (ctx) => (await finalDraft(ctx)).outcome),
    t("plan-read", "The final draft's settlement plan: the advance planned, room = gross − settled", async (ctx) => {
      const final = needs(await finalDraft(ctx), "The final invoice draft");
      const adv = await advance(ctx, "main");
      const amount = Math.min(grossOf(adv) ?? 0, grossOf(final) ?? 0);
      const { ex } = await planRead(ctx, "advances-plan-read", String(final.id));
      return judgeWrite(ex, {
        expected: `200 SettlementPlan: status draft, advance ${str(adv.number)} planned for ${money(amount)} (the default: as much as the advance and the final allow), room ${money((grossOf(final) ?? 0) - amount)}`,
        statuses: [200],
        check: checkPlan({ advanceId: String(adv.id), status: "draft", amount, state: "planned", room: (grossOf(final) ?? 0) - amount, count: 1 }),
      });
    }),
    t("candidates", "Advance candidates of a final draft list the run's advance (same buyer)", async (ctx) => {
      requireOperation(ctx, "advanceCandidates");
      await requireScopes(ctx, ["advances.read"]);
      const adv = await advance(ctx, "main");
      const free = needs(await freeDraft(ctx), "A final invoice draft without settlements");
      const ex = await send(ctx, { key: "biz:advance-candidates", operationId: "advanceCandidates", query: { for: String(free.id) } });
      return judgeWrite(ex, {
        expected: `200: final_id ${str(free.id)}; items include advance ${str(adv.number)} with remaining ${money(grossOf(adv) ?? 0)} (only planned on another draft, which reduces nothing), buyer_match same`,
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (str(j.final_id) !== str(free.id)) problems.push(`final_id is ${str(j.final_id)}, expected ${str(free.id)}.`);
          const items = Array.isArray(j.items) ? j.items.filter(isObj) : [];
          const c = items.find((i) => str(i.id) === str(adv.id));
          if (!c) return { problems: [...problems, `The run's advance ${str(adv.number)} is not among the ${items.length} candidates.`], checks: [] };
          const rem = cents(c.remaining);
          // This test runs before the final is issued: a planned settlement on another draft does not reduce remaining.
          if (rem !== grossOf(adv)) problems.push(`remaining is ${str(c.remaining)}, expected the advance's gross ${money(grossOf(adv) ?? 0)} (a planned settlement on another draft reduces nothing).`);
          if (c.buyer_match !== undefined && c.buyer_match !== "same") problems.push(`buyer_match is ${str(c.buyer_match)}, expected same (both documents name the same contact).`);
          return { problems, checks: [`candidate ${str(c.number)} remaining ${str(c.remaining)}`] };
        },
      });
    }),
    t("plan-change", "Plan, then change, a settlement on a draft (POST /invoices/{id}/advances)", async (ctx) => {
      requireOperation(ctx, "advancePlan");
      await requireScopes(ctx, ["advances.settle"]);
      const adv = await advance(ctx, "main");
      const free = needs(await freeDraft(ctx), "A final invoice draft without settlements");
      const first = await send(ctx, { key: "biz:advance-plan", operationId: "advancePlan", pathParams: { id: String(free.id) }, body: { advance_id: Number(adv.id), amount: "20.00" }, idempotencyKey: idemKey(ctx, "advance-plan") });
      const planned = judgeWrite(first, { expected: "200 SettlementPlan: the advance planned for 20.00", statuses: [200], check: checkPlan({ advanceId: String(adv.id), status: "draft", amount: 2000, state: "planned", room: (grossOf(free) ?? 0) - 2000, count: 1 }) });
      if (planned.status !== "PASS") return planned;
      const second = await send(ctx, { key: "biz:advance-replan", operationId: "advancePlan", pathParams: { id: String(free.id) }, body: { advance_id: Number(adv.id), amount: "10.00" }, idempotencyKey: idemKey(ctx, "advance-replan") });
      return judgeWrite(second, { expected: "200 SettlementPlan: a second call for the same advance changes the amount to 10.00 (still one settlement)", statuses: [200], check: checkPlan({ advanceId: String(adv.id), status: "draft", amount: 1000, state: "planned", room: (grossOf(free) ?? 0) - 1000, count: 1 }) });
    }),
    t("plan-exhausted-amount", "Planning more than the advance holds is refused (409 advance_exhausted)", async (ctx) => {
      requireOperation(ctx, "advancePlan");
      await requireScopes(ctx, ["advances.settle"]);
      const adv = await advance(ctx, "main");
      const free = needs(await freeDraft(ctx), "A final invoice draft without settlements");
      const ex = await send(ctx, { key: "biz:advance-over", operationId: "advancePlan", pathParams: { id: String(free.id) }, body: { advance_id: Number(adv.id), amount: money((grossOf(adv) ?? 0) + 100) }, idempotencyKey: idemKey(ctx, "advance-over") });
      return judgeRefusal(ex, { expected: "409 advance_exhausted: never more than the advance holds", statuses: [409], codes: ["advance_exhausted"] });
    }),
    t("unplan", "Remove the planned settlement (DELETE /invoices/{id}/advances/{advance_id})", async (ctx) => {
      requireOperation(ctx, "advanceUnplan");
      await requireScopes(ctx, ["advances.settle"]);
      const adv = await advance(ctx, "main");
      const free = needs(await freeDraft(ctx), "A final invoice draft without settlements");
      const ex = await send(ctx, { key: "biz:advance-unplan", operationId: "advanceUnplan", pathParams: { id: String(free.id), advance_id: String(adv.id) }, idempotencyKey: idemKey(ctx, "advance-unplan") });
      return judgeWrite(ex, { expected: "200 SettlementPlan: no settlement left, room = the final's gross", statuses: [200], check: checkPlan({ advanceId: String(adv.id), status: "draft", room: grossOf(free) ?? 0, count: 0 }) });
    }),
    t("final-issue", "Issue the final: the settlement storno (381) is issued first and listed in settlement_stornos[]", async (ctx) => (await finalIssued(ctx)).outcome),
    t("settled", "The issued final's plan: the settlement settled, its storno named, room null", async (ctx) => {
      const final = invoiceOf(await finalIssued(ctx), "The issued final invoice");
      const adv = await advance(ctx, "main");
      const stornoId = str(((needs(await finalIssued(ctx), "The issued final").settlement_stornos as Obj[] | undefined) ?? [])[0]?.id);
      const { ex } = await planRead(ctx, "advances-settled", String(final.id));
      return judgeWrite(ex, {
        expected: `200 SettlementPlan: status issued, room null, advance ${str(adv.number)} settled by storno ${stornoId ?? "?"}`,
        statuses: [200],
        check: (j) => {
          const r = checkPlan({ advanceId: String(adv.id), status: "issued", state: "settled", room: null, count: 1 })(j);
          const row = settlementsOf(j).find((x) => str(x.advance_id) === String(adv.id));
          if (row && stornoId && str(row.storno_id) !== stornoId) r.problems.push(`storno_id is ${str(row.storno_id) ?? "null"}, expected ${stornoId} (from settlement_stornos[]).`);
          return r;
        },
      });
    }),
    t("final-payments", "The final's payments: the settled amount is paid (outstanding = gross − settled)", async (ctx) => {
      requireOperation(ctx, "paymentsList");
      await requireScopes(ctx, ["payments.read"]);
      const final = invoiceOf(await finalIssued(ctx), "The issued final invoice");
      const adv = await advance(ctx, "main");
      const gross = grossOf(final) ?? 0;
      const settled = Math.min(grossOf(adv) ?? 0, gross);
      const ex = await send(ctx, { key: "biz:advance-final-payments", operationId: "paymentsList", pathParams: { id: String(final.id) } });
      return judgeWrite(ex, {
        expected: `200 PaymentList: amount_paid ${money(settled)} (the settlement), outstanding ${money(gross - settled)}, partial`,
        statuses: [200],
        check: (j) => {
          const r = isObj(j.rollup) ? j.rollup : {};
          const problems: string[] = [];
          if (cents(r.amount_paid) !== settled) problems.push(`rollup.amount_paid is ${str(r.amount_paid)}, expected the settled ${money(settled)}.`);
          if (cents(r.outstanding) !== gross - settled) problems.push(`rollup.outstanding is ${str(r.outstanding)}, expected ${money(gross - settled)}.`);
          if (gross > settled && r.paid_status !== "partial") problems.push(`rollup.paid_status is ${str(r.paid_status)}, expected partial.`);
          return { problems, checks: [`paid ${money(settled)} by the advance, ${money(gross - settled)} outstanding`] };
        },
      });
    }),
    t("exhausted", "A fully settled advance is no candidate and cannot be planned again (409 advance_exhausted)", async (ctx) => {
      requireOperation(ctx, "advancePlan");
      await requireScopes(ctx, ["advances.settle"]);
      needs(await finalIssued(ctx), "The issued final invoice");
      const adv = await advance(ctx, "main");
      const free = needs(await freeDraft(ctx), "A final invoice draft without settlements");
      const ex = await send(ctx, { key: "biz:advance-exhausted", operationId: "advancePlan", pathParams: { id: String(free.id) }, body: { advance_id: Number(adv.id) }, idempotencyKey: idemKey(ctx, "advance-exhausted") });
      return judgeRefusal(ex, { expected: "409 advance_exhausted: the advance was settled in full on the final", statuses: [409], codes: ["advance_exhausted"] });
    }),
    t("create-and-issue", "Create and issue a final with settle_advances[] in one request (POST /invoices/issue)", async (ctx) => {
      const adv = await advance(ctx, "one-request");
      const s = await issued(ctx, "advance-final-one-request", { externalRef: ref(ctx, "advance-final-one-request"), settleAdvances: [{ advance_id: Number(adv.id) }] });
      if (s.outcome.status !== "PASS" || !s.json) return s.outcome;
      const stornos = Array.isArray(s.json.settlement_stornos) ? s.json.settlement_stornos.filter(isObj) : [];
      for (const st of stornos) recordInvoice(ctx, st);
      if (stornos.length !== 1 || str(stornos[0]?.type_code) !== "381") {
        return { ...s.outcome, status: "FAIL", category: "business-assertion", reason: `settlement_stornos lists ${stornos.length} documents${stornos[0] ? ` (type ${str(stornos[0].type_code)})` : ""}, expected one settlement storno (381).` };
      }
      return { ...s.outcome, checks: [...(s.outcome.checks ?? []), `settlement storno ${str(stornos[0]?.number)} (381)`] };
    }),
    t("advance-storno", "Storno of an advance invoice (384; advances.reverse)", async (ctx) => (await stornoedAdvance(ctx)).outcome),
    t("stornoed-holds-nothing", "A stornoed advance holds nothing: planning it is refused (409 advance_exhausted)", async (ctx) => {
      requireOperation(ctx, "advancePlan");
      await requireScopes(ctx, ["advances.settle"]);
      const adv = needs(await stornoedAdvance(ctx), "The stornoed advance").advance as Obj;
      const free = needs(await freeDraft(ctx), "A final invoice draft without settlements");
      const ex = await send(ctx, { key: "biz:advance-stornoed-plan", operationId: "advancePlan", pathParams: { id: String(free.id) }, body: { advance_id: Number(adv.id) }, idempotencyKey: idemKey(ctx, "advance-stornoed-plan") });
      return judgeRefusal(ex, { expected: "409 advance_exhausted: a fully reversed advance has nothing left to settle", statuses: [409], codes: ["advance_exhausted"] });
    }),
    t("debit-refused", "A debit note on an advance is refused (422 unsupported_kind, not_debitable)", async (ctx) => {
      requireOperation(ctx, "invoiceDebitNote");
      const s = await requireScopes(ctx, ["invoices.debit_note"]);
      const adv = await advance(ctx, "main");
      const ex = await send(ctx, { key: "biz:advance-debit", operationId: "invoiceDebitNote", pathParams: { id: String(adv.id) }, body: { lines: [line(s, "1", 1000, "Synthetic surcharge")], reason: "API Test Runner check" }, idempotencyKey: idemKey(ctx, "advance-debit") });
      return judgeRefusal(ex, { expected: "422 unsupported_kind (details not_debitable): an advance takes no debit note", statuses: [422], codes: ["unsupported_kind"], detailCodes: ["not_debitable"] });
    }),
    t("plan-of-advance", "The settlement plan of an advance (not a final) is refused (422 unsupported_kind)", async (ctx) => {
      const adv = await advance(ctx, "main");
      const { ex } = await planRead(ctx, "advances-plan-of-advance", String(adv.id));
      return judgeRefusal(ex, { expected: "422 unsupported_kind: only an ordinary invoice has a settlement plan", statuses: [422], codes: ["unsupported_kind"] });
    }),
  ],
};
