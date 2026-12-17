// DEMO simulation of the external services (X-EasyInvoice-Simulate): fiscalization success / failure / timeout /
// unknown on a consumer invoice, eRačun accepted / rejected / timeout on a domestic business invoice, and the
// refusal of an unknown value. A simulated step exists only where the document requires the channel (the DEMO
// company's fiscal and e-invoicing set-up decides that): where it does not, the scenario is SKIPPED with the
// server's reason, never PASSED.

import { Skip, type RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import { idemKey, invoiceBody, isObj, issued, judgeRefusal, judgeWrite, needs, operationOf, ref, requireOperation, requireScopes, send, stepState, str, type Obj, type Step } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `simulation.${id}`, title, run });

export type Channel = "fiscalization" | "eracun";

export interface Scenario {
  readonly name: string;
  readonly channel: Channel;
  readonly value: string;
  /** Accepted step states and operation states right after the issue. */
  readonly step: readonly string[];
  readonly operation: readonly string[];
}

export const SCENARIOS: Readonly<Record<string, Scenario>> = {
  "fiscal-success": { name: "fiscal-success", channel: "fiscalization", value: "success", step: ["completed"], operation: ["completed"] },
  "fiscal-failure": { name: "fiscal-failure", channel: "fiscalization", value: "failure", step: ["failed"], operation: ["failed"] },
  "fiscal-timeout": { name: "fiscal-timeout", channel: "fiscalization", value: "timeout", step: ["pending", "processing"], operation: ["external_pending", "processing"] },
  // Documented as "like timeout, but resolves to external_unknown": either shape is right at issue time; the
  // operations suite checks that it ends in external_unknown and stays there.
  "fiscal-unknown": { name: "fiscal-unknown", channel: "fiscalization", value: "unknown", step: ["pending", "processing", "unknown"], operation: ["external_pending", "processing", "external_unknown"] },
  "eracun-accepted": { name: "eracun-accepted", channel: "eracun", value: "accepted", step: ["completed"], operation: ["completed"] },
  "eracun-rejected": { name: "eracun-rejected", channel: "eracun", value: "rejected", step: ["failed"], operation: ["failed"] },
  "eracun-timeout": { name: "eracun-timeout", channel: "eracun", value: "timeout", step: ["pending", "processing"], operation: ["external_pending", "processing"] },
};

/** When each scenario's document was issued (for the polling tests). */
const issuedAt = new WeakMap<RunContext, Map<string, number>>();

export function issuedAtOf(ctx: RunContext, name: string): number | undefined {
  return issuedAt.get(ctx)?.get(name);
}

/** The scenario's issue step: consumer (cash) for fiscalization, domestic business (bank transfer) for eRačun. */
export function scenarioStep(ctx: RunContext, sc: Scenario): Promise<Step> {
  // The time is taken before the request: a poll then never comes too early.
  const map = issuedAt.get(ctx) ?? new Map<string, number>();
  if (!map.has(sc.name)) map.set(sc.name, Date.now());
  issuedAt.set(ctx, map);
  return issued(ctx, `sim-${sc.name}`, { buyer: sc.channel === "fiscalization" ? "private" : "business", simulate: `${sc.channel}=${sc.value}` });
}

export async function scenarioDoc(ctx: RunContext, sc: Scenario): Promise<Obj> {
  return needs(await scenarioStep(ctx, sc), `The ${sc.name} document`);
}

/** The step of the channel; SKIPPED when the document does not require the channel on this DEMO company. */
export function channelStep(operation: Obj | undefined, channel: Channel): Obj {
  const s = stepState(operation, channel);
  const why = s ? [str(s.reason), str(s.code)].filter(Boolean).join(", ") : "";
  if (!s || s.state === "not_required") {
    throw new Skip("not-configured", `The DEMO company does not require ${channel === "fiscalization" ? "fiscalization of this consumer invoice" : "eRačun delivery of this domestic business invoice"}${why ? ` (${why})` : " (no such step in the operation)"}, so the simulation does not apply. It applies only where the company's ${channel === "fiscalization" ? "fiscal obligation (fiscal obligor)" : "e-invoicing route (FINA)"} requires the channel.`);
  }
  if (s.state === "not_configured" || s.state === "blocked") {
    throw new Skip("not-configured", `The ${channel} step is ${str(s.state)}${why ? ` (${why})` : ""}: the DEMO company's set-up refuses the channel.`);
  }
  return s;
}

async function scenarioCase(ctx: RunContext, sc: Scenario): Promise<CaseOutcome> {
  const st = await scenarioStep(ctx, sc);
  if (st.outcome.status !== "PASS") return st.outcome;
  const op = operationOf(st.json);
  const s = channelStep(op, sc.channel);
  const problems: string[] = [];
  if (!sc.step.includes(String(s.state))) problems.push(`The ${sc.channel} step is ${str(s.state)}, expected ${sc.step.join(" or ")}.`);
  if (!sc.operation.includes(String(op?.state))) problems.push(`The operation is ${str(op?.state)}, expected ${sc.operation.join(" or ")}.`);
  const sim = isObj(op?.simulation) ? op.simulation : undefined;
  if (sim && str(sim[sc.channel]) !== sc.value) problems.push(`operation.simulation.${sc.channel} is ${str(sim[sc.channel])}, expected ${sc.value}.`);
  if (op?.simulated !== true) problems.push("The operation is not marked simulated: true.");
  if ((sc.value === "timeout" || (sc.value === "unknown" && op?.state !== "external_unknown")) && !(typeof op?.poll_after_seconds === "number" && op.poll_after_seconds > 0)) problems.push("A simulated timeout should tell the client when to poll (poll_after_seconds).");
  const checks = [...(st.outcome.checks ?? []), `${sc.channel} step ${str(s.state)}, operation ${str(op?.state)}`];
  return problems.length
    ? { ...st.outcome, status: "FAIL", category: "business-assertion", reason: problems.join(" "), checks }
    : { ...st.outcome, actual: `${st.outcome.actual}; ${sc.channel} ${str(s.state)}, operation ${str(op?.state)}`, checks };
}

async function recordCase(ctx: RunContext, sc: Scenario): Promise<CaseOutcome> {
  const opId = sc.channel === "fiscalization" ? "fiscalizationGet" : "eracunGet";
  requireOperation(ctx, opId);
  await requireScopes(ctx, [sc.channel === "fiscalization" ? "fiscalization.read" : "eracun.read"]);
  const doc = await scenarioDoc(ctx, sc);
  channelStep(operationOf(doc), sc.channel);
  const inv = isObj(doc.invoice) ? doc.invoice : {};
  const ex = await send(ctx, { key: `biz:record:${sc.name}`, operationId: opId, pathParams: { id: String(inv.id) } });
  return judgeWrite(ex, {
    expected: sc.channel === "fiscalization" ? "200 Fiscalization: confirmed, a simulated JIR (DEMO-…), simulated: true" : "200 Eracun: submission accepted, simulated: true",
    statuses: [200],
    check: (j) => {
      const problems: string[] = [];
      if (j.simulated !== true) problems.push("The record is not marked simulated: true.");
      if (sc.channel === "fiscalization") {
        if (j.status !== "confirmed") problems.push(`status is ${str(j.status)}, expected confirmed.`);
        if (!/^DEMO-/.test(str(j.jir) ?? "")) problems.push(`The JIR ${JSON.stringify(j.jir)} does not look simulated (DEMO-…): a DEMO document must never carry an official-looking JIR.`);
        if (j.environment !== undefined && j.environment !== null && j.environment !== "DEMO") problems.push(`environment is ${str(j.environment)}, expected DEMO.`);
        return { problems, checks: ["status confirmed", "JIR DEMO-…", "simulated"] };
      }
      const sub = isObj(j.submission) ? j.submission : {};
      if (sub.state !== "accepted") problems.push(`submission.state is ${str(sub.state)}, expected accepted.`);
      return { problems, checks: [`route ${str(j.route)}`, "submission accepted", "simulated"] };
    },
  });
}

export const simulationSuite: SuiteDefinition = {
  id: "simulation",
  title: "Fiscalization and eRačun simulation",
  description: "Issues DEMO documents with X-EasyInvoice-Simulate: fiscalization success, failure, timeout and unknown on a consumer invoice; eRačun accepted, rejected and timeout on a domestic business invoice; checks the operation, the fiscal and eRačun records (simulated JIR), and refuses an unknown value. A scenario the DEMO company's set-up does not require is SKIPPED. DEMO only; issues numbered DEMO documents.",
  negative: false,
  writes: true,
  plan: () => [
    t("fiscal-success", "Fiscalization simulated success: step completed", (ctx) => scenarioCase(ctx, SCENARIOS["fiscal-success"] as Scenario)),
    t("fiscal-record", "GET /invoices/{id}/fiscalization: confirmed with a simulated JIR", (ctx) => recordCase(ctx, SCENARIOS["fiscal-success"] as Scenario)),
    t("fiscal-failure", "Fiscalization simulated failure: operation failed", (ctx) => scenarioCase(ctx, SCENARIOS["fiscal-failure"] as Scenario)),
    t("fiscal-timeout", "Fiscalization simulated timeout: external_pending (resolved in the operations suite)", (ctx) => scenarioCase(ctx, SCENARIOS["fiscal-timeout"] as Scenario)),
    t("fiscal-unknown", "Fiscalization simulated unknown outcome: pending, resolving to external_unknown", (ctx) => scenarioCase(ctx, SCENARIOS["fiscal-unknown"] as Scenario)),
    t("eracun-accepted", "eRačun simulated acceptance: step completed", (ctx) => scenarioCase(ctx, SCENARIOS["eracun-accepted"] as Scenario)),
    t("eracun-record", "GET /invoices/{id}/eracun: submission accepted, simulated", (ctx) => recordCase(ctx, SCENARIOS["eracun-accepted"] as Scenario)),
    t("eracun-rejected", "eRačun simulated rejection: operation failed", (ctx) => scenarioCase(ctx, SCENARIOS["eracun-rejected"] as Scenario)),
    t("eracun-timeout", "eRačun simulated timeout: external_pending (resolved in the operations suite)", (ctx) => scenarioCase(ctx, SCENARIOS["eracun-timeout"] as Scenario)),
    t("invalid-value", "An unknown simulation value is refused (400 validation_failed); nothing is created", async (ctx) => {
      requireOperation(ctx, "invoiceCreateAndIssue");
      await requireScopes(ctx, ["invoices.draft.create", "invoices.issue"]);
      const reference = ref(ctx, "sim-invalid");
      const body = await invoiceBody(ctx, { buyer: "business", externalRef: reference });
      const ex = await send(ctx, { key: "biz:sim-invalid", operationId: "invoiceCreateAndIssue", body, headers: { "X-EasyInvoice-Simulate": "fiscalization=not-a-scenario" }, idempotencyKey: idemKey(ctx, "sim-invalid") });
      const outcome = judgeRefusal(ex, { expected: "400 validation_failed, nothing created", statuses: [400], codes: ["validation_failed"] });
      if (outcome.status !== "PASS" || ctx.registry.get("invoiceByRef")?.status !== "available") return outcome;
      const look = await send(ctx, { key: "biz:sim-invalid-lookup", operationId: "invoiceByRef", pathParams: { external_ref: reference } });
      const none = judgeRefusal(look, { expected: "404: no document under the refused request's reference", statuses: [404], codes: ["not_found"] });
      return none.status === "PASS" ? { ...outcome, checks: [...(outcome.checks ?? []), "no document was created (by-ref: 404)"] } : { ...none, reason: `The request was refused, but: ${none.reason ?? none.actual}` };
    }),
  ],
};
