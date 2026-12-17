// Shared support of the business workflow suites: synthetic, run-tagged test data; the judgement of a write and of
// an expected refusal; and the prerequisites (contacts, an item, drafts, issued documents) that several suites use.
// Each prerequisite is created once per run (memoised) and reused; a test that needs one that failed is SKIPPED
// with the reason, never run against missing data.
//
// Everything here runs on DEMO only (the run context refuses a write anywhere else, and the Core refuses automated
// PROD writes). Nothing is reset or deleted afterwards except the drafts a test deletes on purpose; the created
// resources are listed in the report, and every external reference, SKU and name carries the run's unique tag, so
// the suites can run again and again against the same DEMO company.

import type { ApiResponse, CapabilitiesSummary, OperationInfo } from "@easyinvoice/api-core";
import { Skip, type Exchange, type PlannedRequest, type RunContext } from "../../context.ts";
import { fail, judgeNoResponse, pass, skip, statusText, type CaseOutcome } from "../common.ts";

export type Obj = Record<string, unknown>;
export const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
export const str = (v: unknown): string | undefined => (typeof v === "string" ? v : typeof v === "number" ? String(v) : undefined);

export function responseOf(ex: Exchange | undefined): ApiResponse | undefined {
  return ex?.result.kind === "response" ? ex.result.response : undefined;
}

export function jsonOf(ex: Exchange | undefined): Obj | undefined {
  const res = responseOf(ex);
  return res?.body.kind === "json" && isObj(res.body.json) ? res.body.json : undefined;
}

// --- money ------------------------------------------------------------------------------------------------------

/** A decimal string as integer cents (the suites use amounts with at most two decimals). */
export function cents(value: unknown): number | undefined {
  const s = str(value);
  if (s === undefined || !/^-?\d+(\.\d+)?$/.test(s)) return undefined;
  return Math.round(Number(s) * 100);
}

export function money(c: number): string {
  const sign = c < 0 ? "-" : "";
  const a = Math.abs(c);
  return `${sign}${Math.floor(a / 100)}.${String(a % 100).padStart(2, "0")}`;
}

// --- judging ----------------------------------------------------------------------------------------------------

/**
 * Error codes that describe the DEMO company's configuration or state, not the API's behaviour: a write refused
 * with one of them is SKIPPED (not configured), with the server's message, never FAILED and never PASSED.
 */
export const CONFIGURATION_CODES = new Set([
  "seller_identity_incomplete", "working_hours", "legal_pending", "capability_unavailable", "feature_disabled", "company_state",
  "api_disabled", "maintenance", "environment_resetting", "environment_reset", "restore_reconciliation", "vat_status_mismatch",
]);

export interface BodyCheck {
  readonly problems: string[];
  readonly checks: string[];
}

export interface WriteJudgement {
  readonly expected: string;
  /** Success statuses (default 200, 201). */
  readonly statuses?: readonly number[];
  /** Business assertions on the JSON reply; problems make the test FAIL (business-assertion). */
  readonly check?: (json: Obj, res: ApiResponse) => BodyCheck;
}

/** A write (or read) that must succeed: the status, the contract, then the business assertions. */
export function judgeWrite(ex: Exchange, j: WriteJudgement): CaseOutcome {
  const early = judgeNoResponse(ex, j.expected);
  if (early) return early;
  const res = responseOf(ex) as ApiResponse;
  const statuses = j.statuses ?? [200, 201];
  const actual = `${statusText(res)}; contract ${res.validation.status}`;
  const base = { expected: j.expected, actual, exchange: ex };
  const code = res.error?.code;
  const message = res.error?.message ? `: ${res.error.message}` : "";
  if (res.status === 429) return skip("rate-limited", "The API answered 429 rate_limited; a write is never repeated automatically, so this test could not be verified.", base);
  if (res.status === 401) return fail("authentication", `The API did not accept the credential (${statusText(res)}).`, base);
  if (res.status === 403 && code === "forbidden") {
    return fail("missing-permission", `The API refused the request for a missing scope${res.error?.requiredScopes?.length ? ` (${res.error.requiredScopes.join(", ")})` : ""} although the key reports holding every scope the operation lists.`, base);
  }
  if (code !== undefined && CONFIGURATION_CODES.has(code)) {
    return skip("not-configured", `The DEMO company's configuration or state refused this (${statusText(res)}${message}). This is not an API defect; complete the company's set-up and run again.`, base);
  }
  if (!statuses.includes(res.status)) {
    return fail(res.ok ? "unexpected-response" : "api-error", `Expected ${statuses.join(" or ")}, the API answered ${statusText(res)}${message}.`, base);
  }
  if (res.validation.status === "invalid") {
    return fail("contract-mismatch", `The response does not match the contract: ${res.validation.issues.slice(0, 3).map((i) => `${i.path} ${i.message}`).join("; ")}${res.validation.issues.length > 3 ? ` (+${res.validation.issues.length - 3} more)` : ""}.`, base);
  }
  const checks = [`${statusText(res)} in ${res.durationMs} ms`, res.validation.status === "valid" ? `response matches the contract (${res.validation.schema ?? "schema"})` : "response not schema-validated"];
  if (j.check) {
    const json = res.body.kind === "json" && isObj(res.body.json) ? res.body.json : {};
    const r = j.check(json, res);
    checks.push(...r.checks);
    if (r.problems.length > 0) return fail("business-assertion", r.problems.join(" "), { ...base, checks });
  }
  return pass(actual, { expected: j.expected, exchange: ex, checks });
}

export interface RefusalJudgement {
  readonly expected: string;
  readonly statuses: readonly number[];
  /** Accepted API error codes. */
  readonly codes: readonly string[];
  /** Accepted `details[].code` values (any one), when the refusal must name a specific reason. */
  readonly detailCodes?: readonly string[];
}

/** A request the API must refuse with a documented status and error code. A success is a defect. */
export function judgeRefusal(ex: Exchange, j: RefusalJudgement): CaseOutcome {
  const early = judgeNoResponse(ex, j.expected);
  if (early) return early;
  const res = responseOf(ex) as ApiResponse;
  const actual = `${statusText(res)}; contract ${res.validation.status}`;
  const base = { expected: j.expected, actual, exchange: ex };
  if (res.status === 429) return skip("rate-limited", "The API answered 429 rate_limited; the request is not repeated, so this test could not be verified.", base);
  if (res.ok) return fail("unexpected-response", `The API ACCEPTED a request it must refuse (${statusText(res)}).`, base);
  const code = res.error?.code;
  if (code !== undefined && CONFIGURATION_CODES.has(code) && !j.codes.includes(code)) {
    return skip("not-configured", `The DEMO company's configuration or state refused this first (${statusText(res)}${res.error?.message ? `: ${res.error.message}` : ""}), so the rule under test was not reached.`, base);
  }
  if (!j.statuses.includes(res.status) || code === undefined || !j.codes.includes(code)) {
    return fail("unexpected-response", `Expected ${j.statuses.join(" or ")} ${j.codes.join(" or ")}, the API answered ${statusText(res)}${res.error?.message ? `: ${res.error.message}` : ""}.`, base);
  }
  const detailCodes = (res.error?.details ?? []).map((d) => (isObj(d) ? str(d.code) : undefined)).filter((c): c is string => c !== undefined);
  if (j.detailCodes && !detailCodes.some((c) => j.detailCodes?.includes(c))) {
    return fail("business-assertion", `The refusal has the right code but names ${detailCodes.length ? detailCodes.join(", ") : "no detail code"}; expected ${j.detailCodes.join(" or ")}.`, base);
  }
  if (res.validation.status === "invalid") return fail("contract-mismatch", `The error response does not match the contract: ${res.validation.issues.slice(0, 2).map((i) => `${i.path} ${i.message}`).join("; ")}.`, base);
  const checks = [`${statusText(res)} as documented`, res.requestId ? `request id ${res.requestId}` : "no request id"];
  if (detailCodes.length) checks.push(`details: ${detailCodes.join(", ")}`);
  return pass(actual, { expected: j.expected, exchange: ex, checks });
}

// --- requirements -----------------------------------------------------------------------------------------------

/** The operation exists and is implemented in the selected specification; otherwise SKIPPED (not available). */
export function requireOperation(ctx: RunContext, operationId: string): OperationInfo {
  const op = ctx.registry.get(operationId);
  if (!op || op.status !== "available") {
    const contract = ctx.registry.contract;
    throw new Skip("not-available", `${operationId} is not an implemented operation of the selected specification (${contract.specificationType}, revision ${contract.revision ?? "unknown"}). The business suites need a contract that includes it (for an unpublished candidate: --candidate-spec).`);
  }
  return op;
}

/**
 * An operation for company-model keys only (company-wide data): available, its scopes held and the key's access
 * model allowed; otherwise SKIPPED (`what` names the family in the reason).
 */
export async function requireCompanyOperation(ctx: RunContext, operationId: string, what: string): Promise<OperationInfo> {
  const op = requireOperation(ctx, operationId);
  const { identity, capabilities } = await ctx.requireReady();
  const scopes = identity.key.scopes.length > 0 ? identity.key.scopes : capabilities.key.scopes;
  const missing = op.scopes.filter((s) => !scopes.includes(s));
  if (missing.length > 0) throw new Skip("missing-permission", `The API key lacks the scope ${missing.join(", ")}. A key does not need every scope; this is not a failure.`);
  const model = identity.key.accessModel ?? capabilities.key.accessModel;
  if (op.accessModels?.length && model !== undefined && !op.accessModels.includes(model)) {
    throw new Skip("missing-permission", `${what} are for ${op.accessModels.join(" or ")}-model keys only (company-wide data); this key's access model is ${model}.`);
  }
  return op;
}

/** A refusal for the key's access model (403 forbidden, reason access_model) is SKIPPED, never FAILED. */
export function accessModelRefusal(ex: Exchange, expected: string): CaseOutcome | undefined {
  const res = responseOf(ex);
  const raw = res?.body.kind === "json" && isObj(res.body.json) && isObj(res.body.json.error) ? res.body.json.error : undefined;
  if (res?.status === 403 && res.error?.code === "forbidden" && raw?.reason === "access_model") {
    return skip("missing-permission", "The API refused this for the key's access model (403 forbidden, reason access_model): company-model keys only.", { expected, actual: "403 forbidden (access_model)", exchange: ex });
  }
  return undefined;
}

export interface Setup {
  readonly scopes: readonly string[];
  readonly caps: CapabilitiesSummary;
  readonly vatRegistered: boolean;
  /** The VAT percent the suites put on their lines (undefined: the document's default). */
  readonly vatRate: string | undefined;
  readonly language: string | undefined;
  /** A KPD code from the server's catalogue, when the key may read it. */
  readonly kpd: string | undefined;
  readonly today: string;
}

/** Everything every business test needs first: a working key on DEMO, its scopes, capabilities and reference values. */
export function setup(ctx: RunContext): Promise<Setup> {
  return ctx.memo("biz:setup", async () => {
    if (ctx.environment !== "demo") throw new Skip("prod-restricted", "Business workflow tests create and change data: they run on DEMO only, never on PROD.");
    if (!ctx.allowDemoWrites) throw new Skip("policy-refusal", "Business workflow tests create data on DEMO and need the explicit DEMO write opt-in (--allow-demo-writes).");
    const { identity, capabilities } = await ctx.requireReady();
    const scopes = identity.key.scopes.length > 0 ? identity.key.scopes : capabilities.key.scopes;
    const vatRegistered = capabilities.company.vatStatus !== "not_registered";
    const rates = (capabilities.reference.vat_rates ?? []).filter((r) => Number(r) > 0);
    const vatRate = vatRegistered ? (rates.includes("25") ? "25" : rates[0]) : undefined;
    const languages = capabilities.reference.languages ?? [];
    const language = languages.includes("hr") ? "hr" : languages[0];
    let kpd: string | undefined;
    const ref = ctx.registry.get("referenceData");
    if (ref?.status === "available" && scopes.includes("reference_data.read")) {
      const ex = await ctx.request({ key: "biz:kpd", operationId: "referenceData", pathParams: { set: "kpd" }, query: { limit: "5" } });
      const items = jsonOf(ex)?.items;
      if (Array.isArray(items)) {
        for (const it of items) {
          const code = isObj(it) ? str(it.code) ?? str(it.id) : undefined;
          if (code) {
            kpd = code;
            break;
          }
        }
      }
    }
    return { scopes, caps: capabilities, vatRegistered, vatRate, language, kpd, today: zagrebDate() };
  });
}

/** The key holds every scope; otherwise SKIPPED (a key does not need every scope). */
export async function requireScopes(ctx: RunContext, scopes: readonly string[]): Promise<Setup> {
  const s = await setup(ctx);
  const missing = scopes.filter((x) => !s.scopes.includes(x));
  if (missing.length > 0) throw new Skip("missing-permission", `The API key lacks the scope ${missing.join(", ")}; this workflow cannot be tested with it. A key does not need every scope; this is not a failure.`);
  return s;
}

/** Today in the company's time zone (EasyInvoice dates documents in Croatian time). */
export function zagrebDate(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb", year: "numeric", month: "2-digit", day: "2-digit" }).format(now);
}

// --- steps (memoised prerequisites) -----------------------------------------------------------------------------

/** The result of a prerequisite: its own judgement (the test that creates it returns it) and the resource. */
export interface Step {
  readonly outcome: CaseOutcome;
  readonly ex: Exchange | undefined;
  readonly json: Obj | undefined;
}

/** The resource of a prerequisite that succeeded; otherwise the dependent test is SKIPPED with the reason. */
export function needs(step: Step, what: string): Obj {
  if (step.outcome.status === "PASS" && step.json) return step.json;
  if (step.outcome.status === "SKIPPED") throw new Skip(step.outcome.category ?? "missing-prerequisite", `${what} could not be prepared: ${step.outcome.reason ?? "skipped"}`);
  throw new Skip("missing-prerequisite", `${what} failed (${step.outcome.reason ?? step.outcome.actual ?? "no detail"}); tests that depend on it are skipped.`);
}

/** Runs a prerequisite once per run; a Skip inside it becomes a SKIPPED step (and is shared by every dependant). */
export function step(ctx: RunContext, key: string, fn: () => Promise<Step>): Promise<Step> {
  return ctx.memo(`biz:${key}`, async () => {
    try {
      return await fn();
    } catch (e) {
      if (e instanceof Skip) return { outcome: skip(e.category, e.message), ex: undefined, json: undefined };
      throw e;
    }
  });
}

/** A write with a fresh idempotency key: the run tag plus a counter (readable in the server's records). */
let keyCounter = 0;
export function idemKey(ctx: RunContext, name: string): string {
  keyCounter += 1;
  return `${ctx.tag}-${name}-${keyCounter}`.slice(0, 128);
}

export function ref(ctx: RunContext, name: string): string {
  return `${ctx.tag}-${name}`;
}

export function send(ctx: RunContext, planned: PlannedRequest): Promise<Exchange> {
  return ctx.request(planned);
}

// --- synthetic data ---------------------------------------------------------------------------------------------

/** A syntactically valid, random Croatian OIB (ISO 7064 MOD 11,10). Synthetic: not a real person's number. */
export function syntheticOib(random: () => number = Math.random): string {
  const digits = Array.from({ length: 10 }, (_, i) => (i === 0 ? 1 + Math.floor(random() * 9) : Math.floor(random() * 10)));
  let a = 10;
  for (const d of digits) {
    a = (a + d) % 10;
    if (a === 0) a = 10;
    a = (a * 2) % 11;
  }
  const check = (11 - a) % 10;
  return `${digits.join("")}${check}`;
}

export function validOib(oib: string): boolean {
  if (!/^\d{11}$/.test(oib)) return false;
  let a = 10;
  for (const ch of oib.slice(0, 10)) {
    a = (a + Number(ch)) % 10;
    if (a === 0) a = 10;
    a = (a * 2) % 11;
  }
  return (11 - a) % 10 === Number(oib[10]);
}

const ADDRESS = { street: "Testna ulica 1", city: "Zagreb", postal_code: "10000", country: "HR" };

export function contactBody(ctx: RunContext, kind: "business" | "private", oib: string): Obj {
  return kind === "business"
    ? { external_ref: ref(ctx, "contact-business"), name: `API Test Runner Buyer ${ctx.tag}`, party_type: "business", address: ADDRESS, registration_id: oib, note: "Synthetic contact created by the EasyInvoice API Test Runner." }
    : { external_ref: ref(ctx, "contact-private"), name: `API Test Runner Consumer ${ctx.tag}`, party_type: "private", address: ADDRESS, note: "Synthetic contact created by the EasyInvoice API Test Runner." };
}

export function itemBody(ctx: RunContext, s: Setup, overrides: Obj = {}): Obj {
  return {
    external_ref: ref(ctx, "item"),
    sku: `${ctx.tag}-sku`.slice(0, 40),
    names: { en: `API Test Runner service ${ctx.tag}`, hr: `Usluga API Test Runnera ${ctx.tag}` },
    rate: "20.00",
    ...(s.kpd ? { kpd_code: s.kpd } : {}),
    ...overrides,
  };
}

/** A line with a free description; `unitPrice` in cents (negative for a credit). */
export function line(s: Setup, quantity: string, unitPriceCents: number, description = "Synthetic test service"): Obj {
  return {
    description,
    quantity,
    unit_price: money(unitPriceCents),
    ...(s.vatRate ? { vat_rate: s.vatRate } : {}),
    ...(s.kpd ? { kpd_code: s.kpd } : {}),
  };
}

/** The standard lines: 2 × 40.00 free text and 1 × the test item (20.00) = net 100.00. */
export function standardLines(s: Setup, itemId: string | undefined): Obj[] {
  const lines: Obj[] = [line(s, "2", 4000)];
  lines.push(itemId ? { item_id: Number(itemId), quantity: "1", ...(s.vatRate ? { vat_rate: s.vatRate } : {}) } : line(s, "1", 2000, "Synthetic test item"));
  return lines;
}

/** Net of the standard lines, in cents. */
export const STANDARD_NET = 10000;

/** The expected VAT of a net amount with the suites' rate (undefined when the document default applies). */
export function expectedVat(s: Setup, netCents: number): number | undefined {
  return s.vatRate !== undefined ? Math.round((netCents * Number(s.vatRate)) / 100) : s.vatRegistered ? undefined : 0;
}

export interface DocOptions {
  readonly buyer: "business" | "private";
  readonly externalRef?: string;
  readonly lines?: Obj[];
  readonly paymentMethod?: string;
  /** The document kind (default invoice). */
  readonly kind?: "invoice" | "advance";
  /** Issued advances to settle on this final invoice (`settle_advances[]`). */
  readonly settleAdvances?: ReadonlyArray<{ advance_id: number; amount?: string }>;
  /** The document note (stored from contract revision r13). */
  readonly note?: string;
}

/** An invoice body for the given buyer; the contact must exist (created by the master data steps). */
export async function invoiceBody(ctx: RunContext, o: DocOptions): Promise<Obj> {
  const s = await setup(ctx);
  const contact = needs(o.buyer === "business" ? await businessContact(ctx) : await privateContact(ctx), `The ${o.buyer} test contact`);
  const itemStep = s.scopes.includes("items.write") ? await item(ctx) : undefined;
  const itemId = itemStep?.outcome.status === "PASS" ? str(itemStep.json?.id) : undefined;
  return {
    kind: o.kind ?? "invoice",
    ...(o.externalRef ? { external_ref: o.externalRef } : {}),
    buyer: { contact_id: Number(contact.id) },
    payment_method: o.paymentMethod ?? (o.buyer === "private" ? "cash" : "transaction_account"),
    ...(s.language ? { languages: [s.language] } : {}),
    lines: o.lines ?? standardLines(s, itemId),
    ...(o.settleAdvances ? { settle_advances: o.settleAdvances } : {}),
    ...(o.note !== undefined ? { note: o.note } : {}),
  };
}

// --- totals and issue checks ------------------------------------------------------------------------------------

/** Net equals the lines' net; gross equals net plus VAT; VAT equals the rate's share when the suites set the rate. */
export function checkTotals(invoice: Obj, s: Setup, netCents: number): BodyCheck {
  const problems: string[] = [];
  const checks: string[] = [];
  const t = isObj(invoice.totals) ? invoice.totals : {};
  const net = cents(t.net);
  const vat = cents(t.vat);
  const gross = cents(t.gross);
  if (net !== netCents) problems.push(`totals.net is ${str(t.net) ?? "missing"}, expected ${money(netCents)}.`);
  else checks.push(`net ${money(netCents)} as computed from the lines`);
  const ev = expectedVat(s, netCents);
  if (ev !== undefined && vat !== ev) problems.push(`totals.vat is ${str(t.vat) ?? "missing"}, expected ${money(ev)} (${s.vatRate ?? 0} %).`);
  if (net !== undefined && vat !== undefined && gross !== net + vat) problems.push(`totals.gross ${str(t.gross)} is not net + VAT (${money(net + vat)}).`);
  else if (gross !== undefined) checks.push(`gross ${money(gross)} = net + VAT`);
  return { problems, checks };
}

export interface IssueExpectation {
  readonly kind?: string;
  readonly typeCode?: string;
  readonly parentId?: string;
  readonly id?: string;
}

/** The IssueResult of an issue: an issued document with a number, its operation, and DEMO's simulation marker. */
export function checkIssueResult(json: Obj, e: IssueExpectation = {}): BodyCheck {
  const problems: string[] = [];
  const checks: string[] = [];
  const inv = isObj(json.invoice) ? json.invoice : undefined;
  const op = isObj(json.operation) ? json.operation : undefined;
  if (!inv) return { problems: ["The reply has no invoice."], checks };
  if (inv.status !== "issued") problems.push(`invoice.status is ${str(inv.status) ?? "missing"}, expected issued.`);
  const number = str(inv.number);
  if (!number) problems.push("The issued document has no number.");
  else checks.push(`issued with number ${number}`);
  if (e.id !== undefined && str(inv.id) !== e.id) problems.push(`invoice.id is ${str(inv.id)}, expected ${e.id}.`);
  if (e.kind !== undefined && inv.kind !== e.kind) problems.push(`invoice.kind is ${str(inv.kind)}, expected ${e.kind}.`);
  if (e.typeCode !== undefined && str(inv.type_code) !== e.typeCode) problems.push(`invoice.type_code is ${str(inv.type_code) ?? "null"}, expected ${e.typeCode}.`);
  if (e.parentId !== undefined && str(inv.parent_id) !== e.parentId) problems.push(`invoice.parent_id is ${str(inv.parent_id) ?? "null"}, expected ${e.parentId}.`);
  if (!op) problems.push("The reply has no operation.");
  else {
    const resource = isObj(op.resource) ? op.resource : {};
    if (str(resource.id) !== str(inv.id)) problems.push(`operation.resource.id ${str(resource.id)} does not name the document ${str(inv.id)}.`);
    const issueStep = Array.isArray(op.steps) ? op.steps.find((x) => isObj(x) && x.name === "issue") : undefined;
    if (isObj(issueStep) && issueStep.state !== "completed") problems.push(`The operation's issue step is ${str(issueStep.state)}, expected completed.`);
    checks.push(`operation ${str(op.id)} (${str(op.type)}), state ${str(op.state)}`);
  }
  if (json.simulated !== true) problems.push("A DEMO issue reply must say simulated: true.");
  return { problems, checks };
}

export function recordInvoice(ctx: RunContext, inv: Obj | undefined): void {
  if (!inv || inv.id === undefined) return;
  ctx.recordCreated({ type: "invoice", id: String(inv.id), kind: str(inv.kind), status: str(inv.status), number: str(inv.number) ?? undefined, externalRef: str(inv.external_ref) ?? undefined, parentId: str(inv.parent_id) ?? undefined });
  const known = ctx.created.find((c) => c.type === "invoice" && c.id === String(inv.id));
  if (known && (known.status !== str(inv.status) || known.number !== (str(inv.number) ?? undefined))) {
    // The same document after issue: keep the list current.
    Object.assign(known, { status: str(inv.status), number: str(inv.number) ?? undefined });
  }
}

// --- the shared prerequisites -----------------------------------------------------------------------------------

export function businessContact(ctx: RunContext): Promise<Step> {
  return step(ctx, "contact-business", async () => {
    requireOperation(ctx, "contactCreate");
    await requireScopes(ctx, ["contacts.write"]);
    const ex = await send(ctx, { key: "biz:contact-business", operationId: "contactCreate", body: contactBody(ctx, "business", syntheticOib()) });
    return created(ctx, ex, "contact", "A new business contact: 201 Contact with the given name, party type and external reference", (j) => echo(j, { party_type: "business", external_ref: ref(ctx, "contact-business") }), [201]);
  });
}

export function privateContact(ctx: RunContext): Promise<Step> {
  return step(ctx, "contact-private", async () => {
    requireOperation(ctx, "contactCreate");
    await requireScopes(ctx, ["contacts.write"]);
    const ex = await send(ctx, { key: "biz:contact-private", operationId: "contactCreate", body: contactBody(ctx, "private", "") });
    return created(ctx, ex, "contact", "A new private contact: 201 Contact with party type private", (j) => echo(j, { party_type: "private", external_ref: ref(ctx, "contact-private") }), [201]);
  });
}

export function item(ctx: RunContext): Promise<Step> {
  return step(ctx, "item", async () => {
    requireOperation(ctx, "itemCreate");
    const s = await requireScopes(ctx, ["items.write"]);
    const body = itemBody(ctx, s);
    const ex = await send(ctx, { key: "biz:item", operationId: "itemCreate", body });
    return created(ctx, ex, "item", "A new item: 201 Item with the SKU, rate and external reference", (j) => echo(j, { sku: body.sku, rate: "20.00", external_ref: body.external_ref }), [201]);
  });
}

function echo(json: Obj, expected: Obj): BodyCheck {
  const problems: string[] = [];
  const checks: string[] = [];
  for (const [k, v] of Object.entries(expected)) {
    const got = json[k];
    const same = typeof v === "string" && /^-?\d+\.\d+$/.test(v) ? cents(got) === cents(v) : got === v;
    if (!same) problems.push(`${k} is ${JSON.stringify(got)}, expected ${JSON.stringify(v)}.`);
    else checks.push(`${k} = ${String(v)}`);
  }
  if (json.id === undefined) problems.push("The reply has no id.");
  return { problems, checks };
}

function created(ctx: RunContext, ex: Exchange, type: "contact" | "item", expected: string, check: (j: Obj) => BodyCheck, statuses: number[]): Step {
  const outcome = judgeWrite(ex, { expected, statuses, check });
  const json = jsonOf(ex);
  if (outcome.status === "PASS" && json) ctx.recordCreated({ type, id: String(json.id), kind: undefined, status: undefined, number: undefined, externalRef: str(json.external_ref) ?? undefined, parentId: undefined });
  return { outcome, ex, json };
}

/** The scopes a kind or a settlement adds (an advance: advances.create; settle_advances: advances.settle). */
function extraScopes(o: Partial<DocOptions>): string[] {
  return [...(o.kind === "advance" ? ["advances.create"] : []), ...(o.settleAdvances ? ["advances.settle"] : [])];
}

/** A draft invoice for a business buyer (POST /invoices), once per name and run. */
export function draft(ctx: RunContext, name: string, o: Partial<DocOptions> = {}): Promise<Step> {
  return step(ctx, `draft:${name}`, async () => {
    requireOperation(ctx, "invoiceCreate");
    const s = await requireScopes(ctx, ["invoices.draft.create", ...extraScopes(o)]);
    const body = await invoiceBody(ctx, { buyer: "business", ...o });
    const netCents = o.lines ? undefined : STANDARD_NET;
    const ex = await send(ctx, { key: `biz:draft:${name}`, operationId: "invoiceCreate", body, idempotencyKey: idemKey(ctx, `draft-${name}`) });
    const outcome = judgeWrite(ex, {
      expected: "201 Invoice: a draft (status draft, no number) with totals computed by the server",
      statuses: [201],
      check: (j) => {
        const problems: string[] = [];
        const checks: string[] = [];
        if (j.status !== "draft") problems.push(`status is ${str(j.status)}, expected draft.`);
        if (j.number !== null && j.number !== undefined) problems.push(`A draft must have no number (got ${str(j.number)}).`);
        if (j.kind !== (o.kind ?? "invoice")) problems.push(`kind is ${str(j.kind)}, expected ${o.kind ?? "invoice"}.`);
        const t = netCents !== undefined ? checkTotals(j, s, netCents) : { problems: [], checks: [] };
        return { problems: [...problems, ...t.problems], checks: [...checks, "status draft, no number", ...t.checks] };
      },
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, json);
    return { outcome, ex, json };
  });
}

export interface IssueOptions extends Partial<DocOptions> {
  /** The X-EasyInvoice-Simulate value. */
  readonly simulate?: string;
  readonly idempotencyKey?: string;
}

/** A document created and issued in one request (POST /invoices/issue), once per name and run. */
export function issued(ctx: RunContext, name: string, o: IssueOptions = {}): Promise<Step> {
  return step(ctx, `issued:${name}`, async () => {
    requireOperation(ctx, "invoiceCreateAndIssue");
    const s = await requireScopes(ctx, ["invoices.draft.create", "invoices.issue", ...extraScopes(o)]);
    const body = await invoiceBody(ctx, { buyer: o.buyer ?? "business", ...o });
    const ex = await send(ctx, {
      key: `biz:issued:${name}`,
      operationId: "invoiceCreateAndIssue",
      body,
      idempotencyKey: o.idempotencyKey ?? idemKey(ctx, `issue-${name}`),
      ...(o.simulate ? { headers: { "X-EasyInvoice-Simulate": o.simulate } } : {}),
    });
    const outcome = judgeWrite(ex, {
      expected: `201 IssueResult: the document issued with a final number, its operation, simulated: true${o.simulate ? ` (simulation ${o.simulate})` : ""}`,
      statuses: [201],
      check: (j) => {
        const r = checkIssueResult(j, { kind: o.kind ?? "invoice", ...(o.kind === "advance" ? { typeCode: "386" } : {}) });
        const inv = isObj(j.invoice) ? j.invoice : {};
        const t = o.lines ? { problems: [], checks: [] } : checkTotals(inv, s, STANDARD_NET);
        return { problems: [...r.problems, ...t.problems], checks: [...r.checks, ...t.checks] };
      },
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, isObj(json?.invoice) ? json.invoice : undefined);
    return { outcome, ex, json };
  });
}

/** The invoice object of an IssueResult step. */
export function invoiceOf(step: Step, what: string): Obj {
  const j = needs(step, what);
  if (!isObj(j.invoice)) throw new Skip("missing-prerequisite", `${what} has no invoice in its reply.`);
  return j.invoice;
}

export function operationOf(json: Obj | undefined): Obj | undefined {
  return isObj(json?.operation) ? json.operation : undefined;
}

export function stepState(operation: Obj | undefined, name: string): Obj | undefined {
  const steps = Array.isArray(operation?.steps) ? operation.steps : [];
  const s = steps.find((x) => isObj(x) && x.name === name);
  return isObj(s) ? s : undefined;
}

/** Issues an existing draft (POST /invoices/{id}/issue), once per name and run. */
export function issueDraft(ctx: RunContext, name: string, draftId: string, e: IssueExpectation, scopes: readonly string[] = ["invoices.issue"]): Promise<Step> {
  return step(ctx, `issue-draft:${name}`, async () => {
    requireOperation(ctx, "invoiceIssue");
    await requireScopes(ctx, scopes);
    const ex = await send(ctx, { key: `biz:issue-draft:${name}`, operationId: "invoiceIssue", pathParams: { id: draftId }, idempotencyKey: idemKey(ctx, `issue-draft-${name}`) });
    const outcome = judgeWrite(ex, {
      expected: `201 IssueResult: the same document issued with a final number${e.typeCode ? ` (type ${e.typeCode})` : ""}`,
      statuses: [201],
      check: (j) => checkIssueResult(j, { ...e, id: draftId }),
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, isObj(json?.invoice) ? json.invoice : undefined);
    return { outcome, ex, json };
  });
}
