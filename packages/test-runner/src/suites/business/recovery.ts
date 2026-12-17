// Recovery of the external steps (contract revision r14 and later): a manual fiscalization retry, the first eRačun
// send and an eRačun retry of an issued document, and the retry of an operation's external step. On DEMO the
// simulation header of the retry or send chooses THAT attempt's outcome, so a simulated failure, unknown outcome
// or rejection is recovered here without reaching Porezna or FINA. Every mutation needs an Idempotency-Key and
// answers 202 with the new operation (one step) and `attempt`; a step that already succeeded or is running is a
// 202 that sends nothing, never an error. Each test issues its own DEMO documents (run-tagged), so the suite does
// not depend on the simulation suite. Against a contract without these operations every test is SKIPPED.

import { Skip, type Exchange, type RunContext } from "../../context.ts";
import { skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "../common.ts";
import { SCENARIOS, channelStep, type Channel, type Scenario } from "./simulation.ts";
import { idemKey, isObj, issued, jsonOf, judgeRefusal, judgeWrite, needs, operationOf, ref, requireOperation, requireScopes, responseOf, send, stepState, str, type BodyCheck, type Obj } from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `recovery.${id}`, title, run });

/** The longest the suite waits for a simulated unknown outcome to settle. */
const MAX_WAIT_S = 90;
const MARGIN_MS = 1500;

/**
 * 409 `conflict` detail codes that describe the DEMO company's set-up or the document's route, not the rule under
 * test: such a refusal is SKIPPED (not configured), with the server's reason.
 */
const SETUP_DETAILS = /^(fiscal_not_configured|fiscal_review|fiscal_external_.*|fiscal_environment|route_.*|not_sendable)$/;

const SCOPE: Readonly<Record<Channel, { retry: string }>> = {
  fiscalization: { retry: "fiscalization.retry" },
  eracun: { retry: "eracun.retry" },
};

/** When each recovery document was issued (to wait for a simulated unknown outcome to settle). */
const issuedAt = new WeakMap<RunContext, Map<string, number>>();

/** A run-tagged DEMO document issued with a simulated outcome; SKIPPED when the company does not require the channel. */
async function recoveryDoc(ctx: RunContext, name: string, sc: Scenario): Promise<{ invoice: Obj; operation: Obj }> {
  const times = issuedAt.get(ctx) ?? new Map<string, number>();
  if (!times.has(name)) times.set(name, Date.now());
  issuedAt.set(ctx, times);
  const res = needs(await issued(ctx, `rec-${name}`, { buyer: sc.channel === "fiscalization" ? "private" : "business", simulate: `${sc.channel}=${sc.value}` }), `The ${sc.name} document for the recovery test`);
  const operation = operationOf(res);
  channelStep(operation, sc.channel);
  if (!operation || !str(operation.id) || !isObj(res.invoice)) throw new Skip("missing-prerequisite", "The issue reply has no invoice or operation id.");
  return { invoice: res.invoice, operation };
}

const detailCodes = (ex: Exchange): string[] => (responseOf(ex)?.error?.details ?? []).map((d) => (isObj(d) ? str(d.code) : undefined)).filter((c): c is string => c !== undefined);

interface AttemptExpectation {
  readonly type: string;
  readonly channel: Channel;
  readonly outcomes: readonly string[];
  readonly states: readonly string[];
  readonly simulate?: string;
  /** The expected attempt.code and operation state (a retry whose simulated outcome fails again). */
  readonly code?: string;
  readonly operationState?: string;
}

/** A retry or send that must be accepted: 202, the new operation of one step, and what this request did. */
function judgeAttempt(ex: Exchange, e: AttemptExpectation, extra?: (j: Obj) => BodyCheck): CaseOutcome {
  const res = responseOf(ex);
  const codes = detailCodes(ex);
  const setupCode = codes.find((c) => SETUP_DETAILS.test(c));
  if (res?.status === 409 && res.error?.code === "conflict" && setupCode) {
    return skip("not-configured", `The DEMO company's set-up or the document's route refused this (409 conflict, ${setupCode}${res.error.message ? `: ${res.error.message}` : ""}); nothing was sent. Not an API defect.`, { expected: "202 Operation", actual: `${res.status} conflict (${setupCode})`, exchange: ex });
  }
  return judgeWrite(ex, {
    expected: `202 Operation: type ${e.type}, one ${e.channel} step ${e.states.join(" or ")}, attempt.outcome ${e.outcomes.join(" or ")}${e.simulate ? ` (simulation ${e.simulate})` : ""}`,
    statuses: [202],
    check: (j) => {
      const problems: string[] = [];
      if (j.type !== e.type) problems.push(`type is ${str(j.type)}, expected ${e.type}.`);
      const steps = Array.isArray(j.steps) ? j.steps.filter(isObj) : [];
      if (steps.length !== 1 || steps[0]?.name !== e.channel) problems.push(`The operation has the steps [${steps.map((s) => str(s.name)).join(", ")}], expected exactly one ${e.channel} step.`);
      const s = stepState(j, e.channel);
      if (!e.states.includes(String(s?.state))) problems.push(`The ${e.channel} step is ${str(s?.state)}, expected ${e.states.join(" or ")}.`);
      const attempt = isObj(j.attempt) ? j.attempt : undefined;
      if (!e.outcomes.includes(String(attempt?.outcome))) problems.push(`attempt.outcome is ${attempt ? str(attempt.outcome) : "missing"}, expected ${e.outcomes.join(" or ")}.`);
      if (e.code !== undefined && attempt?.code !== e.code) problems.push(`attempt.code is ${JSON.stringify(attempt?.code)}, expected ${e.code}.`);
      if (e.operationState !== undefined && j.state !== e.operationState) problems.push(`The operation is ${str(j.state)}, expected ${e.operationState}.`);
      if (j.simulated !== true) problems.push("The operation is not marked simulated: true.");
      const more = extra?.(j) ?? { problems: [], checks: [] };
      return { problems: [...problems, ...more.problems], checks: [`${str(j.type)}: ${e.channel} ${str(s?.state)}, attempt ${str(attempt?.outcome)}`, ...more.checks] };
    },
  });
}

/** A refusal of the rule under test: 409 conflict with the given detail code; a set-up refusal is SKIPPED. */
function judgeConflict(ex: Exchange, expected: string, details: readonly string[]): CaseOutcome {
  const res = responseOf(ex);
  const setupCode = detailCodes(ex).find((c) => SETUP_DETAILS.test(c) && !details.includes(c));
  if (res?.status === 409 && res.error?.code === "conflict" && setupCode) {
    return skip("not-configured", `The DEMO company's set-up or the document's route refused this first (409 conflict, ${setupCode}), so the rule under test was not reached.`, { expected, actual: `${res.status} conflict (${setupCode})`, exchange: ex });
  }
  return judgeRefusal(ex, { expected, statuses: [409], codes: ["conflict"], detailCodes: details });
}

interface Retry {
  readonly operationId: "fiscalizationRetry" | "eracunSend" | "eracunRetry";
  readonly invoiceId: string;
  readonly simulate?: string;
  readonly idempotencyKey?: string;
  readonly key: string;
}

function retry(ctx: RunContext, r: Retry): Promise<Exchange> {
  return send(ctx, {
    key: r.key,
    operationId: r.operationId,
    pathParams: { id: r.invoiceId },
    idempotencyKey: r.idempotencyKey ?? idemKey(ctx, r.key.replace(/^biz:/, "")),
    ...(r.simulate ? { headers: { "X-EasyInvoice-Simulate": r.simulate } } : {}),
  });
}

/** Prerequisites of a document retry or send: the operation in the contract and its scope. */
async function requireRetry(ctx: RunContext, operationId: Retry["operationId"] | "operationRetry", scope: string): Promise<void> {
  requireOperation(ctx, operationId);
  await requireScopes(ctx, [scope]);
}

/** The first fiscalization retry of the simulated failure, with a chosen key (memoised: the replay test reuses it). */
function fiscalRetry(ctx: RunContext): Promise<{ ex: Exchange; outcome: CaseOutcome; invoiceId: string }> {
  return ctx.memo("biz:rec:fiscal-retry", async () => {
    await requireRetry(ctx, "fiscalizationRetry", SCOPE.fiscalization.retry);
    const { invoice } = await recoveryDoc(ctx, "fiscal-failure", SCENARIOS["fiscal-failure"] as Scenario);
    const ex = await retry(ctx, { key: "biz:rec:fiscal-retry", operationId: "fiscalizationRetry", invoiceId: String(invoice.id), simulate: "fiscalization=success", idempotencyKey: ref(ctx, "rec-fiscal-retry-key") });
    const outcome = judgeAttempt(ex, { type: "fiscalization.retry", channel: "fiscalization", outcomes: ["attempted"], states: ["completed"], simulate: "fiscalization=success" });
    return { ex, outcome, invoiceId: String(invoice.id) };
  });
}

/** Waits until a simulated unknown outcome has settled (it is pending at first, like a timeout). */
async function settled(ctx: RunContext, name: string, op: Obj): Promise<void> {
  if (op.state === "external_unknown") return;
  const after = typeof op.poll_after_seconds === "number" && op.poll_after_seconds > 0 ? op.poll_after_seconds : 20;
  if (after > MAX_WAIT_S) throw new Skip("not-verifiable", `The server asks to poll after ${after} s; the suite waits at most ${MAX_WAIT_S} s.`);
  const since = Date.now() - (issuedAt.get(ctx)?.get(name) ?? Date.now());
  await ctx.wait(Math.max(0, after * 1000 + MARGIN_MS - since), `waiting for the simulated unknown fiscal outcome to settle (${after} s after the issue)`);
}

export const recoverySuite: SuiteDefinition = {
  id: "recovery",
  title: "Retry and send of fiscalization and eRačun",
  description: "Recovers simulated external failures on DEMO (contract revision r14 and later): a fiscalization retry of a simulated failure and of an unknown outcome, one that fails again, its idempotent replay (and the same key with another simulation refused), a second retry that sends nothing (already_confirmed), the refusal of a retry where fiscalization is not required; an eRačun send refused once a rejected delivery exists and answered already_delivered for an accepted one, the retry of a simulated rejection, one rejected again and a retry that sends nothing (already_delivered); a first send is not reachable on DEMO (SKIPPED); the retry of an operation's step, with and without naming the step, and the refusal of the issue step. Issues numbered DEMO documents; never reaches Porezna or FINA. Against an earlier contract every test is SKIPPED.",
  negative: false,
  writes: true,
  plan: () => [
    t("without-key", "A fiscalization retry without Idempotency-Key is refused (400 idempotency_key_required)", async (ctx) => {
      await requireRetry(ctx, "fiscalizationRetry", SCOPE.fiscalization.retry);
      const { invoice } = await recoveryDoc(ctx, "fiscal-failure", SCENARIOS["fiscal-failure"] as Scenario);
      const ex = await send(ctx, { key: "biz:rec:no-key", operationId: "fiscalizationRetry", pathParams: { id: String(invoice.id) }, withoutIdempotencyKey: true });
      return judgeRefusal(ex, { expected: "400 idempotency_key_required: nothing sent", statuses: [400], codes: ["idempotency_key_required"] });
    }),
    t("fiscal-retry", "Fiscalization retry of a simulated failure: 202 fiscalization.retry, attempted, step completed", async (ctx) => (await fiscalRetry(ctx)).outcome),
    t("fiscal-replay", "The same retry with the same Idempotency-Key returns the stored reply (the same operation, nothing sent again)", async (ctx) => {
      const first = await fiscalRetry(ctx);
      if (first.outcome.status !== "PASS") throw new Skip("missing-prerequisite", `The first retry did not pass (${first.outcome.reason ?? first.outcome.status}).`);
      const firstId = str(jsonOf(first.ex)?.id);
      const ex = await retry(ctx, { key: "biz:rec:fiscal-replay", operationId: "fiscalizationRetry", invoiceId: first.invoiceId, simulate: "fiscalization=success", idempotencyKey: ref(ctx, "rec-fiscal-retry-key") });
      return judgeWrite(ex, {
        expected: `202, the same operation ${firstId ?? ""}, Idempotent-Replayed: true`,
        statuses: [202],
        check: (j, res) => {
          const problems: string[] = [];
          if (str(j.id) !== firstId) problems.push(`The replay names operation ${str(j.id)}, the first request ${firstId}: the retry was repeated.`);
          if (res.headers["idempotent-replayed"] !== "true") problems.push("The reply lacks Idempotent-Replayed: true.");
          return { problems, checks: [`same operation ${firstId}`, "Idempotent-Replayed: true"] };
        },
      });
    }),
    t("fiscal-replay-other-simulation", "The retry's key with another simulation header is refused (409 idempotency_conflict: the header is part of the fingerprint)", async (ctx) => {
      const first = await fiscalRetry(ctx);
      if (first.outcome.status !== "PASS") throw new Skip("missing-prerequisite", `The first retry did not pass (${first.outcome.reason ?? first.outcome.status}).`);
      const ex = await retry(ctx, { key: "biz:rec:fiscal-replay-other", operationId: "fiscalizationRetry", invoiceId: first.invoiceId, simulate: "fiscalization=failure", idempotencyKey: ref(ctx, "rec-fiscal-retry-key") });
      return judgeRefusal(ex, { expected: "409 idempotency_conflict: nothing sent", statuses: [409], codes: ["idempotency_conflict"] });
    }),
    t("fiscal-confirmed", "A second retry of the now confirmed fiscalization sends nothing (202 already_confirmed)", async (ctx) => {
      const first = await fiscalRetry(ctx);
      if (first.outcome.status !== "PASS") throw new Skip("missing-prerequisite", `The first retry did not pass (${first.outcome.reason ?? first.outcome.status}).`);
      const ex = await retry(ctx, { key: "biz:rec:fiscal-again", operationId: "fiscalizationRetry", invoiceId: first.invoiceId });
      return judgeAttempt(ex, { type: "fiscalization.retry", channel: "fiscalization", outcomes: ["already_confirmed"], states: ["completed"] });
    }),
    t("fiscal-fails-again", "A retry whose simulated outcome fails again: attempted, code simulated:failure, step and operation failed (still retryable)", async (ctx) => {
      await requireRetry(ctx, "fiscalizationRetry", SCOPE.fiscalization.retry);
      const { invoice } = await recoveryDoc(ctx, "fiscal-failure-again", SCENARIOS["fiscal-failure"] as Scenario);
      const ex = await retry(ctx, { key: "biz:rec:fiscal-fails-again", operationId: "fiscalizationRetry", invoiceId: String(invoice.id), simulate: "fiscalization=failure" });
      return judgeAttempt(ex, { type: "fiscalization.retry", channel: "fiscalization", outcomes: ["attempted"], states: ["failed"], simulate: "fiscalization=failure", code: "simulated:failure", operationState: "failed" });
    }),
    t("fiscal-unknown", "Fiscalization retry of a simulated unknown outcome (default success): attempted, step completed", async (ctx) => {
      await requireRetry(ctx, "fiscalizationRetry", SCOPE.fiscalization.retry);
      const { invoice, operation } = await recoveryDoc(ctx, "fiscal-unknown", SCENARIOS["fiscal-unknown"] as Scenario);
      await settled(ctx, "fiscal-unknown", operation);
      const ex = await retry(ctx, { key: "biz:rec:fiscal-unknown", operationId: "fiscalizationRetry", invoiceId: String(invoice.id) });
      return judgeAttempt(ex, { type: "fiscalization.retry", channel: "fiscalization", outcomes: ["attempted"], states: ["completed"] });
    }),
    t("fiscal-not-required", "A fiscalization retry where fiscalization is not required is refused (409 conflict, not_required)", async (ctx) => {
      await requireRetry(ctx, "fiscalizationRetry", SCOPE.fiscalization.retry);
      const { invoice, operation } = await recoveryDoc(ctx, "eracun-accepted", SCENARIOS["eracun-accepted"] as Scenario);
      const fs = stepState(operation, "fiscalization");
      if (fs && fs.state !== "not_required") throw new Skip("not-configured", `The DEMO company requires fiscalization of this business invoice too (step ${str(fs.state)}), so there is no document without it to try.`);
      const ex = await retry(ctx, { key: "biz:rec:fiscal-not-required", operationId: "fiscalizationRetry", invoiceId: String(invoice.id) });
      return judgeConflict(ex, "409 conflict, details not_required: nothing sent", ["not_required"]);
    }),
    t("eracun-send-submitted", "An eRačun send once a delivery exists is refused (409 conflict, already_submitted)", async (ctx) => {
      await requireRetry(ctx, "eracunSend", "eracun.send");
      const { invoice } = await recoveryDoc(ctx, "eracun-rejected", SCENARIOS["eracun-rejected"] as Scenario);
      const ex = await retry(ctx, { key: "biz:rec:eracun-send", operationId: "eracunSend", invoiceId: String(invoice.id), simulate: "eracun=accepted" });
      return judgeConflict(ex, "409 conflict, details already_submitted (use …/eracun/retry): nothing sent", ["already_submitted"]);
    }),
    t("eracun-retry", "eRačun retry of a simulated rejection: 202 eracun.retry, attempted, step completed", async (ctx) => {
      await requireRetry(ctx, "eracunRetry", SCOPE.eracun.retry);
      const { invoice } = await recoveryDoc(ctx, "eracun-rejected", SCENARIOS["eracun-rejected"] as Scenario);
      const ex = await retry(ctx, { key: "biz:rec:eracun-retry", operationId: "eracunRetry", invoiceId: String(invoice.id), simulate: "eracun=accepted" });
      return judgeAttempt(ex, { type: "eracun.retry", channel: "eracun", outcomes: ["attempted"], states: ["completed"], simulate: "eracun=accepted" });
    }),
    t("eracun-rejected-again", "An eRačun retry whose simulated outcome is rejected again: attempted, code simulated:rejected, step and operation failed", async (ctx) => {
      await requireRetry(ctx, "eracunRetry", SCOPE.eracun.retry);
      const { invoice } = await recoveryDoc(ctx, "eracun-rejected-again", SCENARIOS["eracun-rejected"] as Scenario);
      const ex = await retry(ctx, { key: "biz:rec:eracun-rejected-again", operationId: "eracunRetry", invoiceId: String(invoice.id), simulate: "eracun=rejected" });
      return judgeAttempt(ex, { type: "eracun.retry", channel: "eracun", outcomes: ["attempted"], states: ["failed"], simulate: "eracun=rejected", code: "simulated:rejected", operationState: "failed" });
    }),
    t("eracun-send-delivered", "An eRačun send of an accepted delivery sends nothing (202 eracun.send, already_delivered, never 409)", async (ctx) => {
      await requireRetry(ctx, "eracunSend", "eracun.send");
      const { invoice } = await recoveryDoc(ctx, "eracun-accepted", SCENARIOS["eracun-accepted"] as Scenario);
      const ex = await retry(ctx, { key: "biz:rec:eracun-send-delivered", operationId: "eracunSend", invoiceId: String(invoice.id) });
      return judgeAttempt(ex, { type: "eracun.send", channel: "eracun", outcomes: ["already_delivered"], states: ["completed"] });
    }),
    t("eracun-first-send", "A first eRačun send (no delivery yet): not reachable on DEMO", async (ctx) => {
      requireOperation(ctx, "eracunSend");
      throw new Skip("not-verifiable", "Every DEMO issue on a FINA route records the eRačun delivery at issue, so a document without one cannot be produced through the API; a first send is therefore not reachable from the Test Runner (confirmed by the API team). On DEMO, eracun/send answers already_submitted, already_delivered, in_progress or a route refusal.");
    }),
    t("eracun-delivered", "An eRačun retry of an accepted delivery sends nothing (202 already_delivered)", async (ctx) => {
      await requireRetry(ctx, "eracunRetry", SCOPE.eracun.retry);
      const { invoice } = await recoveryDoc(ctx, "eracun-accepted", SCENARIOS["eracun-accepted"] as Scenario);
      const ex = await retry(ctx, { key: "biz:rec:eracun-delivered", operationId: "eracunRetry", invoiceId: String(invoice.id) });
      return judgeAttempt(ex, { type: "eracun.retry", channel: "eracun", outcomes: ["already_delivered"], states: ["completed"] });
    }),
    t("operation-retry", "POST /operations/{operation_id}/retry of a failed fiscalization (no step named): fiscalization.retry, attempted; the original operation shows it", async (ctx) => {
      await requireRetry(ctx, "operationRetry", SCOPE.fiscalization.retry);
      const { operation } = await recoveryDoc(ctx, "op-fiscal", SCENARIOS["fiscal-failure"] as Scenario);
      const ex = await send(ctx, { key: "biz:rec:op-retry", operationId: "operationRetry", pathParams: { operation_id: String(operation.id) }, idempotencyKey: idemKey(ctx, "rec-op-retry"), headers: { "X-EasyInvoice-Simulate": "fiscalization=success" } });
      const outcome = judgeAttempt(ex, { type: "fiscalization.retry", channel: "fiscalization", outcomes: ["attempted"], states: ["completed"], simulate: "fiscalization=success" }, (j) =>
        str(j.id) === str(operation.id) ? { problems: [`The reply is the original operation ${str(j.id)}; a retry answers with a new operation.`], checks: [] } : { problems: [], checks: [`new operation ${str(j.id)}`] },
      );
      if (outcome.status !== "PASS" || ctx.registry.get("operationGet")?.status !== "available") return outcome;
      const read = await send(ctx, { key: "biz:rec:op-original", operationId: "operationGet", pathParams: { operation_id: String(operation.id) } });
      const original = jsonOf(read);
      const s = stepState(original, "fiscalization");
      return s?.state === "completed"
        ? { ...outcome, checks: [...(outcome.checks ?? []), `the original operation ${str(operation.id)} now shows fiscalization completed`] }
        : { ...outcome, status: "FAIL", category: "business-assertion", reason: `The original operation still shows fiscalization ${str(s?.state)} after a successful retry; it reads the same records and should show completed.` };
    }),
    t("operation-retry-issue", "Retrying an operation's issue step is refused (409 conflict, issue_not_retryable)", async (ctx) => {
      await requireRetry(ctx, "operationRetry", SCOPE.fiscalization.retry);
      const { operation } = await recoveryDoc(ctx, "op-fiscal", SCENARIOS["fiscal-failure"] as Scenario);
      const ex = await send(ctx, { key: "biz:rec:op-issue", operationId: "operationRetry", pathParams: { operation_id: String(operation.id) }, body: { step: "issue" }, idempotencyKey: idemKey(ctx, "rec-op-issue") });
      return judgeConflict(ex, "409 conflict, details issue_not_retryable: nothing done, no second document", ["issue_not_retryable"]);
    }),
    t("operation-retry-eracun", "POST /operations/{operation_id}/retry with step eracun of a simulated rejection: eracun.retry, attempted", async (ctx) => {
      await requireRetry(ctx, "operationRetry", SCOPE.eracun.retry);
      const { operation } = await recoveryDoc(ctx, "op-eracun", SCENARIOS["eracun-rejected"] as Scenario);
      const ex = await send(ctx, { key: "biz:rec:op-eracun", operationId: "operationRetry", pathParams: { operation_id: String(operation.id) }, body: { step: "eracun" }, idempotencyKey: idemKey(ctx, "rec-op-eracun"), headers: { "X-EasyInvoice-Simulate": "eracun=accepted" } });
      return judgeAttempt(ex, { type: "eracun.retry", channel: "eracun", outcomes: ["attempted"], states: ["completed"], simulate: "eracun=accepted" });
    }),
  ],
};
