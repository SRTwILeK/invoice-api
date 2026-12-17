// Permission enforcement for writes: a write whose scope the key lacks is refused with 403 forbidden naming the
// missing scope (before anything is done), and an include= needs its own scope. These need a key WITHOUT the
// scope: with a key that holds every scope used here they are SKIPPED (not verifiable), never PASSED.

import { Skip, type RunContext } from "../../context.ts";
import { judgeNoResponse, type CaseOutcome, type SuiteDefinition, type TestCase } from "../common.ts";
import { idemKey, invoiceBody, invoiceOf, isObj, issued, judgeRefusal, requireOperation, responseOf, send, setup, type Obj } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `permissions.${id}`, title, run });

interface Candidate {
  readonly scope: string;
  readonly operationId: string;
  /** Builds the request; may need an issued document. */
  readonly build: (ctx: RunContext) => Promise<{ pathParams?: Record<string, string>; body?: unknown; idempotent?: boolean }>;
}

const issuedDoc = async (ctx: RunContext): Promise<Obj> => invoiceOf(await issued(ctx, "ref-permissions"), "An issued invoice");

/** Writes in order of preference: the least consequential first. */
const CANDIDATES: readonly Candidate[] = [
  { scope: "payments.correct", operationId: "paymentDelete", build: async (ctx) => ({ pathParams: { id: String((await issuedDoc(ctx)).id), payment_id: "1" }, idempotent: true }) },
  { scope: "advances.create", operationId: "invoiceCreate", build: async (ctx) => ({ body: await invoiceBody(ctx, { buyer: "business", kind: "advance" }) }) },
  { scope: "invoices.storno", operationId: "invoiceStorno", build: async (ctx) => ({ pathParams: { id: String((await issuedDoc(ctx)).id) }, body: { reason: "permission check" }, idempotent: true }) },
  { scope: "invoices.debit_note", operationId: "invoiceDebitNote", build: async (ctx) => ({ pathParams: { id: String((await issuedDoc(ctx)).id) }, body: { lines: [{ description: "permission check", quantity: "1", unit_price: "1.00" }] } }) },
  { scope: "invoices.credit_note", operationId: "invoiceCreditNote", build: async (ctx) => ({ pathParams: { id: String((await issuedDoc(ctx)).id) }, body: { mode: "full" }, idempotent: true }) },
  { scope: "payments.record", operationId: "paymentRecord", build: async (ctx) => ({ pathParams: { id: String((await issuedDoc(ctx)).id) }, body: { amount: "1.00", paid_on: (await setup(ctx)).today }, idempotent: true }) },
  { scope: "invoices.issue", operationId: "invoiceCreateAndIssue", build: async (ctx) => ({ body: await invoiceBody(ctx, { buyer: "business" }), idempotent: true }) },
  { scope: "items.write", operationId: "itemCreate", build: async () => ({ body: { names: { en: "permission check" }, rate: "1.00" } }) },
  { scope: "contacts.write", operationId: "contactCreate", build: async () => ({ body: { name: "permission check", party_type: "business", address: { street: "x", city: "x", postal_code: "10000", country: "HR" } } }) },
];

const INCLUDES: ReadonlyArray<{ include: string; scope: string }> = [
  { include: "fiscalization", scope: "fiscalization.read" },
  { include: "eracun", scope: "eracun.read" },
  { include: "payments", scope: "payments.read" },
];

export const permissionsSuite: SuiteDefinition = {
  id: "permissions",
  title: "Permission enforcement",
  description: "Sends one write whose scope the key lacks and expects 403 forbidden naming that scope, with nothing done; and one include= whose scope the key lacks. With a key that holds every scope used here, these are SKIPPED (a restricted DEMO key is needed to verify them). DEMO only.",
  negative: false,
  writes: true,
  plan: () => [
    t("write-without-scope", "A write without its scope is refused (403 forbidden, required_scopes)", async (ctx) => {
      const s = await setup(ctx);
      const c = CANDIDATES.find((x) => !s.scopes.includes(x.scope) && ctx.registry.get(x.operationId)?.status === "available");
      if (!c) throw new Skip("not-configured", "The API key holds every scope these suites use, so enforcement of a missing write scope cannot be observed with it. Run this suite with a restricted DEMO key (for example without payments.correct) to verify it.");
      requireOperation(ctx, c.operationId);
      const built = await c.build(ctx);
      const ex = await send(ctx, {
        key: "biz:perm-write",
        operationId: c.operationId,
        ...(built.pathParams ? { pathParams: built.pathParams } : {}),
        ...(built.body !== undefined ? { body: built.body } : {}),
        ...(built.idempotent ? { idempotencyKey: idemKey(ctx, "perm-write") } : {}),
      });
      const outcome = judgeRefusal(ex, { expected: `403 forbidden naming ${c.scope} in required_scopes; nothing done`, statuses: [403], codes: ["forbidden"] });
      const res = responseOf(ex);
      if (outcome.status === "PASS" && !(res?.error?.requiredScopes ?? []).includes(c.scope)) {
        return { ...outcome, status: "FAIL", category: "business-assertion", reason: `The refusal does not name the missing scope ${c.scope} in required_scopes (${(res?.error?.requiredScopes ?? []).join(", ") || "none"}).` };
      }
      return { ...outcome, checks: [...(outcome.checks ?? []), `${c.operationId} without ${c.scope}`] };
    }),
    t("include-without-scope", "An include= without its scope is refused (403 forbidden)", async (ctx) => {
      requireOperation(ctx, "invoiceGet");
      const s = await setup(ctx);
      const c = INCLUDES.find((x) => !s.scopes.includes(x.scope));
      if (!c) throw new Skip("not-configured", "The API key holds every scope an include= needs here; a restricted DEMO key is needed to verify this.");
      if (!s.scopes.includes("invoices.read")) throw new Skip("missing-permission", "The API key lacks invoices.read, which this check needs.");
      const inv = await issuedDoc(ctx);
      const ex = await send(ctx, { key: "biz:perm-include", operationId: "invoiceGet", pathParams: { id: String(inv.id) }, query: { include: [c.include] } });
      const early = judgeNoResponse(ex, "403 forbidden");
      if (early) return early;
      const outcome = judgeRefusal(ex, { expected: `403 forbidden naming ${c.scope}; never silently dropped`, statuses: [403], codes: ["forbidden"] });
      const body = responseOf(ex);
      if (outcome.status === "FAIL" && body?.ok && isObj(body.body.kind === "json" ? body.body.json : undefined)) {
        return { ...outcome, reason: `The include=${c.include} without ${c.scope} was answered with 200 instead of a refusal.` };
      }
      return outcome;
    }),
  ],
};
