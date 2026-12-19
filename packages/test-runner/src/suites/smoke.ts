// E. Endpoint smoke tests: one case per implemented, read-only operation of the selected specification (GET /me
// and GET /capabilities are covered by the connection suite). Before sending, each case checks the key's scopes and
// the server's capabilities; a missing scope or a blocked capability is SKIPPED, not FAILED. Resource ids come from
// the matching list operation (first page, small page size); nothing is created to make a test possible. Document
// downloads (PDF, XML) are not part of this suite. No undocumented route is ever requested.

import { capabilityStatus, type OperationInfo, type OperationRegistry } from "@easyinvoice/api-core";
import { Skip, type RunContext } from "../context.ts";
import { judgeSuccess, skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "./common.ts";

const SMALL_PAGE = 5;
const COVERED_ELSEWHERE = new Set(["me", "capabilities"]);

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

/** The operations the smoke suite covers: implemented GET operations for the environment, in specification order. */
export function smokeOperations(registry: OperationRegistry, environment: "demo" | "prod"): OperationInfo[] {
  return registry.list({ status: "available", method: "GET", environment }).filter((op) => !COVERED_ELSEWHERE.has(op.operationId));
}

function jsonSuccess(op: OperationInfo): boolean {
  const ok = op.responses.find((r) => /^2\d\d$/.test(r.status));
  return ok !== undefined && (ok.content.length === 0 || ok.content.some((m) => /json/i.test(m.contentType)));
}

/**
 * The list operation an operation's resource id comes from: the nearest documented GET above its first path
 * parameter (/bank/transactions/{id} → /bank/transactions; /contacts/by-ref/{external_ref} → /contacts).
 */
export function listOperationFor(registry: OperationRegistry, op: OperationInfo): OperationInfo | undefined {
  const segments = op.pathTemplate.split("/").filter(Boolean);
  const reads = registry.list({ status: "available", method: "GET" });
  for (let n = segments.findIndex((s) => s.startsWith("{")); n > 0; n--) {
    const found = reads.find((o) => o !== op && o.pathTemplate === `/${segments.slice(0, n).join("/")}`);
    if (found) return found;
  }
  return undefined;
}

function enumValue(schema: unknown): string | undefined {
  return isObj(schema) && Array.isArray(schema.enum) && schema.enum.length > 0 ? String(schema.enum[0]) : undefined;
}

/** Query values: a small page where the operation pages; a required parameter only when it has a safe documented value. */
function queryFor(op: OperationInfo, pageSizeMax: number | undefined): Record<string, string> {
  const query: Record<string, string> = {};
  for (const p of op.parameters.filter((x) => x.in === "query")) {
    if (p.name === "limit") query.limit = String(Math.min(SMALL_PAGE, pageSizeMax ?? SMALL_PAGE));
    else if (p.required) {
      const v = enumValue(p.schema) ?? (p.example !== undefined ? String(p.example) : undefined);
      if (v === undefined) throw new Skip("not-verifiable", `The required query parameter ${p.name} has no documented safe value.`);
      query[p.name] = v;
    }
  }
  return query;
}

function missingScopes(op: OperationInfo, held: readonly string[]): string[] {
  return op.scopes.filter((s) => !held.includes(s));
}

/** Skips when the key lacks a scope, or the server reports the capability as blocked or unknown. */
function checkUsable(op: OperationInfo, ctx: { scopes: readonly string[]; caps: Parameters<typeof capabilityStatus>[0] }): void {
  const missing = missingScopes(op, ctx.scopes);
  if (missing.length > 0) throw new Skip("missing-permission", `The API key lacks the scope ${missing.join(", ")}. A key does not need every scope; this is not a failure.`);
  for (const scope of op.scopes) {
    if (!ctx.caps.capabilities.some((c) => c.name === scope)) continue; // not reported: try the documented read
    const s = capabilityStatus(ctx.caps, scope);
    if (s.usable === false) throw new Skip("not-available", `The server reports ${scope} as not available: ${s.reasons.join("; ") || "blocked"}.`);
    if (s.usable === null) throw new Skip("not-available", `The server cannot say whether ${scope} is available now (${s.reasons.join("; ")}).`);
  }
}

function listKey(op: OperationInfo, query: Record<string, string>): string {
  return `op:${op.operationId}?${new URLSearchParams(query).toString()}`;
}

function smokeCase(op: OperationInfo): TestCase {
  const id = `smoke.${op.operationId}`;
  const title = `${op.method} ${op.pathTemplate}`;
  return {
    id,
    title,
    async run(ctx: RunContext): Promise<CaseOutcome> {
      if (!jsonSuccess(op)) {
        const types = op.responses.flatMap((r) => r.content.map((m) => m.contentType)).filter((t) => !/json/i.test(t));
        return skip("not-verifiable", `Returns a document (${[...new Set(types)].join(", ")}); downloads are not part of the default smoke suite.`);
      }
      const { identity, capabilities } = await ctx.requireReady();
      const held = identity.key.scopes;
      checkUsable(op, { scopes: held, caps: capabilities });
      const model = identity.key.accessModel ?? capabilities.key.accessModel;
      if (op.accessModels?.length && model !== undefined && !op.accessModels.includes(model)) {
        throw new Skip("missing-permission", `${op.operationId} is for ${op.accessModels.join(" or ")}-model keys only; this key's access model is ${model}. A key does not need every operation; this is not a failure.`);
      }
      const pageSizeMax = capabilities.limits.pageSizeMax;

      const pathParams: Record<string, string> = {};
      const hidden: string[] = [];
      for (const p of op.parameters.filter((x) => x.in === "path")) {
        const e = enumValue(p.schema);
        if (e !== undefined) {
          pathParams[p.name] = e;
          continue;
        }
        const list = listOperationFor(ctx.registry, op);
        if (!list) throw new Skip("missing-prerequisite", `No list operation documents where a ${p.name} for ${op.pathTemplate} comes from.`);
        const listMissing = missingScopes(list, held);
        if (listMissing.length > 0) throw new Skip("missing-prerequisite", `Finding an existing resource needs ${list.method} ${list.pathTemplate}, which needs the scope ${listMissing.join(", ")}.`);
        const listQuery = queryFor(list, pageSizeMax);
        const listed = await ctx.request({ key: listKey(list, listQuery), operationId: list.operationId, query: listQuery });
        const r = listed.result;
        const items = r.kind === "response" && r.response.ok && r.response.body.kind === "json" && isObj(r.response.body.json) && Array.isArray(r.response.body.json.items) ? r.response.body.json.items : undefined;
        if (!items) throw new Skip("missing-prerequisite", `${list.method} ${list.pathTemplate} did not return a list (see smoke.${list.operationId}); no resource to read.`);
        // Issued resources first: a sub-resource of a draft (its fiscal record, its delivery) does not exist yet.
        const objects = items.filter(isObj);
        const ordered = [...objects.filter((it) => it.status !== "draft"), ...objects.filter((it) => it.status === "draft")];
        // A list item names its own id `id`; an operation with a single `<thing>_id` parameter takes that.
        const single = op.parameters.filter((x) => x.in === "path").length === 1;
        const value = ordered.map((it) => it[p.name] ?? (single && p.name.endsWith("_id") ? it.id : undefined)).find((v) => (typeof v === "string" && v !== "") || typeof v === "number");
        if (value === undefined) throw new Skip("missing-prerequisite", `No existing resource with a ${p.name} was found in the first ${items.length} of ${list.pathTemplate}. Smoke tests never create data.`);
        pathParams[p.name] = String(value);
        hidden.push(p.name);
      }
      const query = queryFor(op, pageSizeMax);
      const exchange = await ctx.request({
        key: Object.keys(pathParams).length ? `op:${op.operationId}:${JSON.stringify(pathParams)}` : listKey(op, query),
        operationId: op.operationId,
        pathParams,
        query,
        hiddenPathParams: hidden,
      });
      const res = exchange.result.kind === "response" ? exchange.result.response : undefined;
      const details = (res?.error?.details ?? []).map((d) => (isObj(d) ? d.code : undefined));
      if (hidden.length > 0 && res?.status === 409 && res.error?.code === "conflict" && details.some((d) => d === "draft" || d === "not_issued")) {
        return skip("missing-prerequisite", `The only existing resource found is a draft, which has no ${op.pathTemplate.split("/").pop()} yet (409 conflict, as documented). Smoke tests never create or issue data; the business suites test this on an issued DEMO document.`, { exchange });
      }
      const outcome = judgeSuccess(exchange, { expected: `HTTP 200 matching the ${op.operationId} response schema`, addressesResource: hidden.length > 0 });
      return hidden.length > 0 && outcome.status === "PASS" ? { ...outcome, checks: [...(outcome.checks ?? []), `${hidden.join(", ")} taken from an existing resource (not shown in reports)`] } : outcome;
    },
  };
}

export const smokeSuite: SuiteDefinition = {
  id: "smoke",
  title: "Endpoint smoke tests",
  description: "Every implemented read operation of the selected specification, once, with documented parameters and small pages. Operations outside the key's scopes or blocked on the server are skipped; resource ids come from existing data (nothing is created); document downloads are skipped.",
  negative: false,
  writes: false,
  plan: ({ registry, environment }) => smokeOperations(registry, environment).map(smokeCase),
};
