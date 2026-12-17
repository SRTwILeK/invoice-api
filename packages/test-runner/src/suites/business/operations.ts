// Operations: reading an issue's operation, listing the integration's operations, an unknown id, and polling the
// simulated timeouts until they resolve (the server resolves them on the first read at least poll_after_seconds
// after the issue), and an unknown outcome that stays unknown (no automatic resend).

import { Skip, type RunContext } from "../../context.ts";
import type { CaseOutcome, SuiteDefinition, TestCase } from "../common.ts";
import { SCENARIOS, channelStep, issuedAtOf, scenarioDoc, type Scenario } from "./simulation.ts";
import { isObj, issued, jsonOf, judgeRefusal, judgeWrite, needs, operationOf, ref, requireOperation, send, stepState, str, type Obj } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `operations.${id}`, title, run });

/** The longest the suite waits for a simulated delay. */
const MAX_WAIT_S = 90;
/** Margin after the announced delay, so the read is surely "at least that much later". */
const MARGIN_MS = 1500;

async function refOperation(ctx: RunContext): Promise<{ op: Obj; invoice: Obj }> {
  const res = needs(await issued(ctx, "ref", { externalRef: ref(ctx, "invoice") }), "The created-and-issued invoice");
  const op = operationOf(res);
  if (!op || !str(op.id)) throw new Skip("missing-prerequisite", "The issue reply has no operation id.");
  return { op, invoice: isObj(res.invoice) ? res.invoice : {} };
}

async function poll(ctx: RunContext, sc: Scenario): Promise<CaseOutcome> {
  requireOperation(ctx, "operationGet");
  const doc = await scenarioDoc(ctx, sc);
  const op = operationOf(doc);
  channelStep(op, sc.channel);
  if (!op || !str(op.id)) throw new Skip("missing-prerequisite", "The timeout scenario's reply has no operation id.");
  const after = typeof op.poll_after_seconds === "number" && op.poll_after_seconds > 0 ? op.poll_after_seconds : 20;
  if (after > MAX_WAIT_S) throw new Skip("not-verifiable", `The server asks to poll after ${after} s; the suite waits at most ${MAX_WAIT_S} s.`);
  const since = Date.now() - (issuedAtOf(ctx, sc.name) ?? Date.now());
  await ctx.wait(Math.max(0, after * 1000 + MARGIN_MS - since), `waiting for the simulated ${sc.channel} timeout to resolve (${after} s after the issue)`);
  const ex = await send(ctx, { key: `biz:poll:${sc.name}`, operationId: "operationGet", pathParams: { operation_id: String(op.id) } });
  return judgeWrite(ex, {
    expected: `200 Operation: completed after the simulated delay (${after} s), ${sc.channel} step completed`,
    statuses: [200],
    check: (j) => {
      const s = stepState(j, sc.channel);
      const problems: string[] = [];
      if (j.state !== "completed") problems.push(`The operation is ${str(j.state)} ${after} s after the issue, expected completed.`);
      if (s?.state !== "completed") problems.push(`The ${sc.channel} step is ${str(s?.state)}, expected completed.`);
      return { problems, checks: [`polled after ${Math.round((Date.now() - (issuedAtOf(ctx, sc.name) ?? Date.now())) / 1000)} s`, `operation ${str(j.state)}, ${sc.channel} ${str(s?.state)}`] };
    },
  });
}

export const operationsSuite: SuiteDefinition = {
  id: "operations",
  title: "Operations and polling",
  description: "Reads an issue's operation and lists the integration's operations, refuses an unknown operation id, polls the simulated fiscalization and eRačun timeouts until they complete (waits up to about 20 s), checks that an unknown fiscal outcome stays unknown, and reads the attention list. DEMO only.",
  negative: false,
  writes: true,
  plan: () => [
    t("get", "GET /operations/{operation_id} returns the issue operation", async (ctx) => {
      requireOperation(ctx, "operationGet");
      const { op, invoice } = await refOperation(ctx);
      const ex = await send(ctx, { key: "biz:op-get", operationId: "operationGet", pathParams: { operation_id: String(op.id) } });
      return judgeWrite(ex, {
        expected: "200 Operation: the same id, type invoice.issue, the document as resource, a request id",
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (str(j.id) !== str(op.id)) problems.push(`id is ${str(j.id)}, expected ${str(op.id)}.`);
          if (j.type !== "invoice.issue") problems.push(`type is ${str(j.type)}, expected invoice.issue.`);
          const res = isObj(j.resource) ? j.resource : {};
          if (str(res.id) !== str(invoice.id)) problems.push(`resource.id is ${str(res.id)}, expected ${str(invoice.id)}.`);
          if (!str(j.request_id)) problems.push("The operation has no request_id.");
          return { problems, checks: [`operation ${str(op.id)}: ${str(j.type)}, ${str(j.state)}`] };
        },
      });
    }),
    t("list", "GET /operations?resource_id=… lists the operation", async (ctx) => {
      requireOperation(ctx, "operationsList");
      const { op, invoice } = await refOperation(ctx);
      const ex = await send(ctx, { key: "biz:op-list", operationId: "operationsList", query: { resource_id: String(invoice.id), limit: "10" } });
      return judgeWrite(ex, {
        expected: "200 with the issue operation among the items",
        statuses: [200],
        check: (j) => {
          const items = Array.isArray(j.items) ? j.items.filter(isObj) : [];
          return items.some((i) => str(i.id) === str(op.id)) ? { problems: [], checks: [`${items.length} operations, ${str(op.id)} listed`] } : { problems: [`The list does not contain ${str(op.id)}.`], checks: [] };
        },
      });
    }),
    t("unknown-id", "An unknown operation id is 404 not_found", async (ctx) => {
      requireOperation(ctx, "operationGet");
      await refOperation(ctx);
      const fake = `op_${"0".repeat(10)}${ctx.tag.replace(/[^0-9a-z]/gi, "").slice(-12)}`.slice(0, 35);
      const ex = await send(ctx, { key: "biz:op-unknown", operationId: "operationGet", pathParams: { operation_id: fake } });
      return judgeRefusal(ex, { expected: "404 not_found", statuses: [404], codes: ["not_found"] });
    }),
    t("poll-fiscal-timeout", "Poll the simulated fiscalization timeout until it completes", (ctx) => poll(ctx, SCENARIOS["fiscal-timeout"] as Scenario)),
    t("poll-eracun-timeout", "Poll the simulated eRačun timeout until it completes", (ctx) => poll(ctx, SCENARIOS["eracun-timeout"] as Scenario)),
    t("unknown-stays", "A simulated unknown fiscal outcome ends in external_unknown and stays there (never resent automatically)", async (ctx) => {
      requireOperation(ctx, "operationGet");
      const sc = SCENARIOS["fiscal-unknown"] as Scenario;
      const doc = await scenarioDoc(ctx, sc);
      const op = operationOf(doc);
      channelStep(op, sc.channel);
      if (!op || !str(op.id)) throw new Skip("missing-prerequisite", "The unknown scenario's reply has no operation id.");
      // Pending at first like a timeout: read once the announced delay has passed.
      if (op.state !== "external_unknown") {
        const after = typeof op.poll_after_seconds === "number" && op.poll_after_seconds > 0 ? op.poll_after_seconds : 20;
        if (after > MAX_WAIT_S) throw new Skip("not-verifiable", `The server asks to poll after ${after} s; the suite waits at most ${MAX_WAIT_S} s.`);
        const since = Date.now() - (issuedAtOf(ctx, sc.name) ?? Date.now());
        await ctx.wait(Math.max(0, after * 1000 + MARGIN_MS - since), `waiting for the simulated unknown fiscal outcome to settle (${after} s after the issue)`);
      }
      const read = async (key: string) => send(ctx, { key, operationId: "operationGet", pathParams: { operation_id: String(op.id) } });
      const first = await read("biz:poll:unknown");
      const outcome = judgeWrite(first, {
        expected: "200 Operation: external_unknown (the outcome stays unknown until a manual retry)",
        statuses: [200],
        check: (j) => (j.state === "external_unknown" ? { problems: [], checks: ["external_unknown after the delay"] } : { problems: [`The operation is ${str(j.state)}, expected external_unknown.`], checks: [] }),
      });
      if (outcome.status !== "PASS") return outcome;
      const second = await read("biz:poll:unknown-again");
      const again = jsonOf(second)?.state;
      return again === "external_unknown"
        ? { ...outcome, checks: [...(outcome.checks ?? []), "still external_unknown on a second read (nothing resent)"] }
        : { ...outcome, status: "FAIL", category: "business-assertion", reason: `A second read shows ${str(again)}: an unknown outcome must stay external_unknown until a manual retry.` };
    }),
    t("attention-list", "GET /operations?state=attention_required answers (the needs-attention list)", async (ctx) => {
      requireOperation(ctx, "operationsList");
      await refOperation(ctx);
      const ex = await send(ctx, { key: "biz:op-attention", operationId: "operationsList", query: { state: ["attention_required"], limit: "5" } });
      return judgeWrite(ex, {
        expected: "200: only operations in attention_required",
        statuses: [200],
        check: (j) => {
          const items = Array.isArray(j.items) ? j.items.filter(isObj) : [];
          const other = items.filter((i) => i.state !== "attention_required");
          return other.length ? { problems: [`The filter returned ${other.length} operation(s) in another state.`], checks: [] } : { problems: [], checks: [`${items.length} operation(s) need attention`] };
        },
      });
    }),
  ],
};
