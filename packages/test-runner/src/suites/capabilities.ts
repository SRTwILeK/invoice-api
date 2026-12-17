// C. Capabilities and permissions: the meaning of GET /capabilities, checked against GET /me and the selected
// contract. No request of its own: it reuses the two identity calls. A key without some optional scope is not a
// failure; only contradictions in what the server reports are.

import { capabilityStatus, type CapabilitiesSummary, type Identity, type OperationInfo } from "@easyinvoice/api-core";
import type { RunContext } from "../context.ts";
import { fail, pass, skip, type SuiteDefinition } from "./common.ts";

const sameSet = (a: readonly string[], b: readonly string[]) => a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

async function ready(ctx: RunContext): Promise<{ identity: Identity; caps: CapabilitiesSummary; exchange: Awaited<ReturnType<RunContext["capabilities"]>>["exchange"] }> {
  const { identity, capabilities } = await ctx.requireReady();
  const { exchange } = await ctx.capabilities();
  return { identity, caps: capabilities, exchange };
}

/** How each released, implemented operation stands for this key: usable, missing scope, or blocked on the server. */
export function operationStanding(ops: readonly OperationInfo[], caps: CapabilitiesSummary): { usable: string[]; missingScope: string[]; blocked: string[]; unknown: string[] } {
  const out = { usable: [] as string[], missingScope: [] as string[], blocked: [] as string[], unknown: [] as string[] };
  for (const op of ops) {
    if (op.scopes.some((s) => !caps.key.scopes.includes(s))) {
      out.missingScope.push(op.operationId);
      continue;
    }
    const states = op.scopes.map((s) => capabilityStatus(caps, s));
    const reported = op.scopes.filter((s) => caps.capabilities.some((c) => c.name === s));
    if (states.some((s, i) => s.usable === false && reported.includes(op.scopes[i] as string))) out.blocked.push(op.operationId);
    else if (states.some((s, i) => s.usable === null && reported.includes(op.scopes[i] as string))) out.unknown.push(op.operationId);
    else out.usable.push(op.operationId);
  }
  return out;
}

export const capabilitiesSuite: SuiteDefinition = {
  id: "capabilities",
  title: "Capabilities and permissions",
  description: "Granted scopes, access model, environment, capability availability and runtime blockers, rate-limit metadata, and how the selected contract's operations stand for this key. Reuses GET /me and GET /capabilities; a missing optional scope is not a failure.",
  negative: false,
  writes: false,
  plan: () => [
    {
      id: "capabilities.scopes",
      title: "Granted scopes agree between /me and /capabilities",
      async run(ctx) {
        const { identity, caps, exchange } = await ready(ctx);
        const a = identity.key.scopes;
        const b = caps.key.scopes;
        const actual = b.length === 0 ? "no scopes (only the scope-free operations are allowed)" : `${b.length} scope(s): ${b.join(", ")}`;
        if (!sameSet(a, b)) return fail("unexpected-response", `GET /me lists [${a.join(", ")}], GET /capabilities lists [${b.join(", ")}].`, { expected: "the same scopes in both", actual, exchange });
        return pass(actual, { expected: "the same scopes in both", exchange, checks: ["GET /me key.scopes = GET /capabilities key.scopes"] });
      },
    },
    {
      id: "capabilities.access-model",
      title: "Access model is reported consistently",
      async run(ctx) {
        const { identity, caps, exchange } = await ready(ctx);
        const model = caps.key.accessModel;
        const expected = "company or integration, the same in /me and /capabilities";
        const problems: string[] = [];
        if (model !== "company" && model !== "integration") problems.push(`unknown access model ${model ?? "(missing)"}`);
        if (identity.key.accessModel !== undefined && identity.key.accessModel !== model) problems.push(`GET /me says ${identity.key.accessModel}, GET /capabilities ${model}`);
        if (model === "integration" && !caps.key.integration?.id && !identity.integration?.id) problems.push("an integration-model key names no integration");
        if (problems.length > 0) return fail("unexpected-response", `${problems.join("; ")}.`, { expected, actual: `access model ${model ?? "–"}`, exchange });
        return pass(`access model ${model}`, { expected, exchange, checks: [`access_model = ${model}`, model === "integration" ? "integration named" : "company-wide key"] });
      },
    },
    {
      id: "capabilities.environment",
      title: "Capabilities describe the connection's environment",
      async run(ctx) {
        const { caps, exchange } = await ready(ctx);
        const env = ctx.environment;
        const expected = `environment ${env}${env === "prod" ? ", no DEMO block" : ""}`;
        if (caps.environment !== env) return fail("unexpected-response", `GET /capabilities reports environment ${caps.environment ?? "(missing)"}.`, { expected, actual: `environment ${caps.environment ?? "–"}`, exchange });
        if (env === "prod" && caps.demo !== undefined) return fail("unexpected-response", "A PROD reply carries the DEMO-only block.", { expected, actual: "DEMO block present", exchange });
        return pass(`environment ${env}${caps.demo ? `, DEMO generation ${caps.demo.generation ?? "–"}` : ""}`, { expected, exchange, checks: [`environment = ${env}`] });
      },
    },
    {
      id: "capabilities.availability",
      title: "Capability availability and runtime blockers",
      async run(ctx) {
        const { caps, exchange } = await ready(ctx);
        const expected = "every capability states availability; blockers carry a code";
        if (caps.capabilities.length === 0) return fail("unexpected-response", "GET /capabilities lists no capability at all.", { expected, actual: "0 capabilities", exchange });
        const available = caps.capabilities.filter((c) => c.available === true).length;
        const blocked = caps.capabilities.filter((c) => c.available === false).length;
        const unknown = caps.capabilities.filter((c) => c.available === null).length;
        const noCode = caps.capabilities.filter((c) => c.blockers.some((b) => b.code === "unknown"));
        if (noCode.length > 0) return fail("contract-mismatch", `Blockers without a code: ${noCode.map((c) => c.name).join(", ")}.`, { expected, exchange });
        const actual = `${caps.capabilities.length} capabilities: ${available} available, ${blocked} blocked, ${unknown} unknown`;
        const checks = [actual, caps.restrictions.length > 0 ? `restrictions reported: ${caps.restrictions.join("; ")}` : "no runtime restrictions reported"];
        return pass(actual, { expected, exchange, checks, reason: "Blocked capabilities and restrictions are information about the server and the key, not failures." });
      },
    },
    {
      id: "capabilities.rate-limits",
      title: "Rate-limit metadata is present",
      async run(ctx) {
        const { caps, exchange } = await ready(ctx);
        const { keyPerMinute, companyPerMinute } = caps.limits.rate;
        const expected = "limits.rate.key_per_minute, a positive integer";
        if (keyPerMinute === undefined) return skip("not-verifiable", "GET /capabilities states no per-key rate limit; the runner paces itself for the documented default of 60 per minute.", { expected, exchange });
        if (!Number.isInteger(keyPerMinute) || keyPerMinute <= 0) return fail("unexpected-response", `key_per_minute is ${keyPerMinute}.`, { expected, exchange });
        const actual = `${keyPerMinute}/min per key${companyPerMinute ? `, ${companyPerMinute}/min per company` : ""}${caps.limits.pageSizeMax ? `, page size ≤ ${caps.limits.pageSizeMax}` : ""}`;
        return pass(actual, { expected, exchange, checks: [actual, `this run used at most ${ctx.pacer.budget} requests per minute`] });
      },
    },
    {
      id: "capabilities.contract-consistency",
      title: "Operations of the selected contract and this key",
      async run(ctx) {
        const { caps, exchange } = await ready(ctx);
        const expected = "no capability contradicts the key's scopes";
        const contradictions: string[] = [];
        for (const c of caps.capabilities) {
          if (c.inScope === false && caps.key.scopes.includes(c.name)) contradictions.push(`${c.name}: in_scope false although the key holds it`);
          if (c.inScope === true && !caps.key.scopes.includes(c.name) && ctx.registry.list().some((op) => op.scopes.includes(c.name))) contradictions.push(`${c.name}: in_scope true although the key does not hold it`);
        }
        const ops = ctx.registry.list({ status: "available" }).filter((op) => op.environments.includes(ctx.environment));
        const s = operationStanding(ops, caps);
        const actual = `${ops.length} implemented operations: ${s.usable.length} usable with this key, ${s.missingScope.length} need scopes it lacks, ${s.blocked.length} blocked on the server${s.unknown.length ? `, ${s.unknown.length} unknown` : ""}`;
        if (contradictions.length > 0) return fail("unexpected-response", `${contradictions.join("; ")}.`, { expected, actual, exchange });
        return pass(actual, {
          expected,
          exchange,
          checks: [
            s.usable.length ? `usable: ${s.usable.join(", ")}` : "no operation beyond the scope-free ones is usable",
            ...(s.missingScope.length ? [`need more scopes: ${s.missingScope.join(", ")}`] : []),
            ...(s.blocked.length ? [`blocked on the server: ${s.blocked.join(", ")}`] : []),
          ],
          reason: "Implemented in the contract does not mean available: only GET /capabilities says what this key can use now.",
        });
      },
    },
  ],
};
