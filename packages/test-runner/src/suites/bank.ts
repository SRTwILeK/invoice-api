// Bank ledger and reconciliation (contract revision r19 and later; company-model keys only, feature `bank`).
//
// `bank` (read-only): the accounts and transactions of the imported bank statements, page-based, with filters; one
// transaction with its match candidates; an unknown transaction is 404. Statements are imported in the web
// application only, so a DEMO company's bank ledger is usually empty: then the single-transaction read is SKIPPED as
// a missing prerequisite, never passed.
//
// `bank-reconcile` (DEMO, opt-in, POST): the preview and the refusals of an apply and of a reversal. It never applies
// a reconciliation that holds: every allocation names a transaction that does not exist, so nothing is written. A
// reconciliation that succeeds needs an imported statement and is verified in the web application.
//
// Against a contract without these operations every test is SKIPPED `not-available`; a company without the bank
// feature is SKIPPED `not-configured`; another key model is SKIPPED `missing-permission`.

import { Skip, type Exchange, type RunContext } from "../context.ts";
import { fail, skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "./common.ts";
import { accessModelRefusal, CONFIGURATION_CODES, isObj, jsonOf, judgeRefusal, judgeWrite, requireCompanyOperation, responseOf, str, type BodyCheck, type Obj } from "./business/support.ts";

const read = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `bank.${id}`, title, run });
const write = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `bank-reconcile.${id}`, title, run });

/** An id no DEMO bank ledger holds (32-bit, so it is a valid integer everywhere). */
export const UNKNOWN_ID = 2147483646;
const UNKNOWN_ALLOCATION = { transaction_id: UNKNOWN_ID, invoice_id: UNKNOWN_ID, mode: "new_payment", amount: "1.00" };
const TOKEN = /^[0-9a-f]{64}$/;
const EMPTY_LEDGER = "The bank ledger has no transaction (statements are imported in the web application only; a DEMO company's ledger is usually empty).";

const ok = (checks: string[]): BodyCheck => ({ problems: [], checks });
const items = (j: Obj): Obj[] => (Array.isArray(j.items) ? j.items.filter(isObj) : []);

function list(ctx: RunContext): Promise<Exchange> {
  return ctx.request({ key: "bank:transactions", operationId: "bankTransactionsList", query: { page: "1", limit: "10" } });
}

/** A 404 proves "unknown" only when the family answers at all (otherwise the route itself may be missing). */
function familyAnswers(ex: Exchange, what: string): void {
  const res = responseOf(ex);
  const code = res?.error?.code;
  if (code !== undefined && CONFIGURATION_CODES.has(code)) {
    throw new Skip("not-configured", `${what} was refused by the company's configuration or state (HTTP ${res?.status} ${code}). This is not an API defect.`);
  }
  if (res?.status !== 200) throw new Skip("not-verifiable", `${what} did not answer 200, so a 404 here could not be told apart from a missing route.`);
}

function judgeRead(ex: Exchange, expected: string, check?: (j: Obj) => BodyCheck): CaseOutcome {
  return accessModelRefusal(ex, expected) ?? judgeWrite(ex, { expected, statuses: [200], check });
}

export const bankSuite: SuiteDefinition = {
  id: "bank",
  title: "Bank ledger (read)",
  description: "Reads the bank accounts and transactions of the imported statements (contract revision r19 and later; company-model keys only): paging, filters, one transaction with its outgoing-invoice match candidates, and an unknown transaction (404). Read-only. A DEMO ledger is usually empty, so the single-transaction read is then SKIPPED.",
  negative: false,
  writes: false,
  plan: () => [
    read("accounts", "GET /bank/accounts: the accounts of the imported statements", async (ctx) => {
      await requireCompanyOperation(ctx, "bankAccountsLedger", "Bank reads");
      const ex = await ctx.request({ key: "bank:accounts", operationId: "bankAccountsLedger" });
      return judgeRead(ex, "200 BankAccountList", (j) => ok([`${items(j).length} account(s)`]));
    }),
    read("transactions", "GET /bank/transactions?page=1&limit=10: one page, its paging fields consistent", async (ctx) => {
      await requireCompanyOperation(ctx, "bankTransactionsList", "Bank reads");
      return judgeRead(await list(ctx), "200 BankTransactionList: page 1, limit 10, total, has_more", (j) => {
        const n = items(j).length;
        const total = typeof j.total === "number" ? j.total : -1;
        const problems: string[] = [];
        if (j.page !== 1) problems.push(`page is ${String(j.page)}, expected 1.`);
        if (j.limit !== 10) problems.push(`limit is ${String(j.limit)}, expected 10.`);
        if (n > 10) problems.push(`${n} items on a page of 10.`);
        if (total < n) problems.push(`total ${total} is smaller than the ${n} items on the page.`);
        if (j.has_more !== total > 10) problems.push(`has_more is ${String(j.has_more)} with total ${total} and limit 10.`);
        return { problems, checks: [`page 1, limit 10, ${n} item(s) of total ${total}, has_more ${String(j.has_more)}`] };
      });
    }),
    read("transactions-filtered", "GET /bank/transactions?direction=credit&sort=date_asc: only credits, oldest first", async (ctx) => {
      await requireCompanyOperation(ctx, "bankTransactionsList", "Bank reads");
      const ex = await ctx.request({ key: "bank:credits", operationId: "bankTransactionsList", query: { direction: "credit", sort: "date_asc", limit: "50" } });
      const first = jsonOf(ex);
      const outcome = judgeRead(ex, "200 BankTransactionList: every item a credit, booking dates ascending", (j) => {
        const rows = items(j);
        const problems: string[] = [];
        const debit = rows.filter((r) => r.direction !== "credit").length;
        if (debit > 0) problems.push(`${debit} item(s) are not credits.`);
        const dates = rows.map((r) => str(r.booking_date)).filter((d): d is string => d !== undefined);
        if (dates.some((d, i) => i > 0 && d < (dates[i - 1] as string))) problems.push("booking dates are not ascending.");
        return { problems, checks: [`${rows.length} credit(s), booking dates ascending`] };
      });
      // An empty answer proves neither the filter nor the order.
      return outcome.status === "PASS" && first && items(first).length === 0
        ? skip("missing-prerequisite", "The ledger has no credit, so the filter and the order could not be checked.", { expected: outcome.expected, actual: outcome.actual, exchange: ex })
        : outcome;
    }),
    read("transaction", "GET /bank/transactions/{id}: one transaction with its match candidates", async (ctx) => {
      await requireCompanyOperation(ctx, "bankTransactionGet", "Bank reads");
      const first = jsonOf(await list(ctx));
      const id = first ? items(first)[0]?.id : undefined;
      if (typeof id !== "number") return skip("missing-prerequisite", EMPTY_LEDGER);
      const ex = await ctx.request({ key: "bank:transaction", operationId: "bankTransactionGet", pathParams: { id: String(id) }, hiddenPathParams: ["id"] });
      return judgeRead(ex, "200 BankTransaction with `match` (candidates are outgoing invoices only)", (j) => {
        const m = isObj(j.match) ? j.match : undefined;
        if (!m) return { problems: ["the single transaction has no `match`."], checks: [] };
        if (j.id !== id) return { problems: [`id is ${String(j.id)}, expected ${id}.`], checks: [] };
        const c = Array.isArray(m.candidates) ? m.candidates.length : 0;
        return ok([`match ${str(m.state) ?? "?"}: ${c} candidate(s), ${String(m.other_candidates)} for the web application only`]);
      });
    }),
    read("transaction-unknown", "GET /bank/transactions/{unknown id}: 404 not_found", async (ctx) => {
      await requireCompanyOperation(ctx, "bankTransactionGet", "Bank reads");
      familyAnswers(await list(ctx), "GET /bank/transactions");
      const ex = await ctx.request({ key: "bank:transaction-unknown", operationId: "bankTransactionGet", pathParams: { id: String(UNKNOWN_ID) } });
      return judgeRefusal(ex, { expected: "404 not_found", statuses: [404], codes: ["not_found"] });
    }),
  ],
};

/** The preview of an allocation to a transaction that does not exist: 200, ok false, a token (memoised). */
async function unknownPreview(ctx: RunContext): Promise<Exchange> {
  await requireCompanyOperation(ctx, "bankReconcilePreview", "Bank reconciliations");
  return ctx.request({ key: "bank:preview-unknown", operationId: "bankReconcilePreview", body: { allocations: [UNKNOWN_ALLOCATION] } });
}

async function previewToken(ctx: RunContext): Promise<string> {
  const ex = await unknownPreview(ctx);
  const token = str(jsonOf(ex)?.token);
  const res = responseOf(ex);
  const code = res?.error?.code;
  if (code !== undefined && CONFIGURATION_CODES.has(code)) {
    throw new Skip("not-configured", `The preview was refused by the company's configuration or state (HTTP ${res?.status} ${code}, for example pending legal documents or the bank feature off), so the apply cannot be tested. This is not an API defect.`);
  }
  if (res?.status !== 200 || token === undefined || !TOKEN.test(token)) {
    throw new Skip("missing-prerequisite", "The preview of the unknown allocation did not return a token, so the apply cannot be tested.");
  }
  return token;
}

export const bankReconcileSuite: SuiteDefinition = {
  id: "bank-reconcile",
  title: "Bank reconciliation (preview and refusals)",
  description: "The reconciliation of bank credits with outgoing invoices (contract revision r19 and later; company-model keys, bank.reconcile): the preview of an allocation to a transaction that does not exist (ok false, its problems, a token), and the refusals of an apply (the preview does not hold, a stale token, no Idempotency-Key) and of a reversal (unknown allocation). DEMO only; nothing is written, as no allocation can hold. A successful reconciliation needs an imported statement and is verified in the web application.",
  negative: true,
  writes: true,
  plan: () => [
    write("preview-unknown", "POST /bank/reconciliations/preview naming an unknown transaction: 200, ok false, entry_not_found, a token", async (ctx) => {
      const ex = await unknownPreview(ctx);
      return judgeRead(ex, "200 BankReconciliationPreview: ok false, allocations[0].problems include entry_not_found, a 64-hex token", (j) => {
        const a = Array.isArray(j.allocations) && isObj(j.allocations[0]) ? j.allocations[0] : undefined;
        const problems: string[] = [];
        if (j.ok !== false) problems.push(`ok is ${String(j.ok)}, expected false.`);
        if (!TOKEN.test(str(j.token) ?? "")) problems.push("token is not 64 hex characters.");
        const codes = a && Array.isArray(a.problems) ? a.problems.map(String) : [];
        if (!a || a.ok !== false) problems.push("allocations[0].ok is not false.");
        if (!codes.includes("entry_not_found")) problems.push(`allocations[0].problems are [${codes.join(", ")}], expected entry_not_found.`);
        return { problems, checks: [`ok false, problems [${codes.join(", ")}], token`] };
      });
    }),
    write("apply-refused", "POST /bank/reconciliations with the preview's token, the preview not holding: 422 reconciliation_refused", async (ctx) => {
      const token = await previewToken(ctx);
      const ex = await ctx.request({ key: "bank:apply-refused", operationId: "bankReconcile", body: { allocations: [UNKNOWN_ALLOCATION], token } });
      const outcome = judgeRefusal(ex, { expected: "422 reconciliation_refused, one problem per details entry; nothing written", statuses: [422], codes: ["reconciliation_refused"] });
      const details = jsonOf(ex)?.error;
      if (outcome.status === "PASS" && !(isObj(details) && Array.isArray(details.details) && details.details.length > 0)) {
        return fail("business-assertion", "422 reconciliation_refused without any `details` entry naming the problem.", { expected: outcome.expected, actual: outcome.actual, exchange: ex });
      }
      return outcome;
    }),
    write("apply-stale", "POST /bank/reconciliations with a token of another state: 409 conflict, stale, a fresh preview", async (ctx) => {
      await previewToken(ctx);
      const ex = await ctx.request({ key: "bank:apply-stale", operationId: "bankReconcile", body: { allocations: [UNKNOWN_ALLOCATION], token: "0".repeat(64) } });
      const outcome = judgeRefusal(ex, { expected: "409 conflict, details[0].code stale, the fresh preview; nothing written", statuses: [409], codes: ["conflict"], detailCodes: ["stale"] });
      const e = jsonOf(ex)?.error;
      if (outcome.status === "PASS" && !(isObj(e) && isObj(e.preview) && TOKEN.test(str(e.preview.token) ?? ""))) {
        return fail("business-assertion", "409 stale without the fresh `preview` (and its token) in the error.", { expected: outcome.expected, actual: outcome.actual, exchange: ex });
      }
      return outcome;
    }),
    write("apply-without-key", "POST /bank/reconciliations without an Idempotency-Key: 400 idempotency_key_required", async (ctx) => {
      const token = await previewToken(ctx);
      const ex = await ctx.request({ key: "bank:apply-no-key", operationId: "bankReconcile", body: { allocations: [UNKNOWN_ALLOCATION], token }, withoutIdempotencyKey: true });
      return judgeRefusal(ex, { expected: "400 idempotency_key_required", statuses: [400], codes: ["idempotency_key_required"] });
    }),
    write("reverse-unknown", "POST /bank/allocations/{unknown id}/reverse: 404 not_found", async (ctx) => {
      await requireCompanyOperation(ctx, "bankAllocationReverse", "Bank reconciliations");
      familyAnswers(await unknownPreview(ctx), "POST /bank/reconciliations/preview");
      const ex = await ctx.request({ key: "bank:reverse-unknown", operationId: "bankAllocationReverse", pathParams: { id: String(UNKNOWN_ID) }, body: { reason: `${ctx.tag} test of an unknown allocation` } });
      return judgeRefusal(ex, { expected: "404 not_found (an unknown allocation, or one not to an outgoing invoice)", statuses: [404], codes: ["not_found"] });
    }),
  ],
};
