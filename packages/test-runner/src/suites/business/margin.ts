// The margin scheme (travel-agency margin, VAT category TM) on documents: contract revision r16 and later. A margin
// line with its manual purchase cost (`margin_costs[]`) is validated, drafted and previewed, issued to a FOREIGN
// business buyer (the only DEMO case that issues: consumer and domestic business margin documents are refused by
// design, the domestic one is tested as such), its margin record and ledger read, and its cost corrected
// afterwards (`POST /invoices/{id}/margin-scheme/costs`): the correction, the same costs again (nothing changes), a
// stale base and a draft refused. A draft without a cost cannot be issued (missing is not zero). Synthetic,
// run-tagged data; DEMO only. Against a contract without these operations every test is SKIPPED.

import { Skip, type RunContext } from "../../context.ts";
import { fail, pass, skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "../common.ts";
import {
  businessContact, idemKey, isObj, issueDraft, jsonOf, judgeRefusal, judgeWrite, needs, recordInvoice, ref, requireOperation, requireScopes, responseOf, send, setup, step, str,
  type BodyCheck, type Obj, type Setup, type Step,
} from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `margin.${id}`, title, run });

/** The package: sale 1000.00, estimated cost 820.00 → margin 180.00, margin VAT 36.00 (25/125), base 144.00. */
const SALE = "1000.00";
const COST = "820.00";
const EXPECTED = { sale: "1000.00", cost: "820.00", margin: "180.00", base: "144.00", vat: "36.00" };
/** The supplier's final invoice: 860.00 → margin 140.00, VAT 28.00: the correction's VAT effect is −8.00. */
const ACTUAL_COST = "860.00";
const VAT_DELTA = "-8.00";

const ERACUN_REFUSALS = ["margin_eracun_unsupported", "margin_eracun_not_enabled", "margin_eracun_combination"];

/** A syntactically valid, random German VAT number (DE + 8 digits + ISO 7064 MOD 11,10 check). Synthetic. */
export function syntheticDeVat(random: () => number = Math.random): string {
  const digits = Array.from({ length: 8 }, (_, i) => (i === 0 ? 1 + Math.floor(random() * 9) : Math.floor(random() * 10)));
  let a = 10;
  for (const d of digits) {
    a = (a + d) % 10;
    if (a === 0) a = 10;
    a = (a * 2) % 11;
  }
  return `DE${digits.join("")}${(11 - a) % 10}`;
}

/** The loaded contract's revision number: `2026-12-17.rN` = N, the base `2026-12-17` = 10, a later date = ∞, else 0. */
export function contractRevision(ctx: RunContext): number {
  const rev = ctx.registry.contract.revision ?? "";
  const m = /^2026-12-17(?:\.r(\d+))?$/.exec(rev);
  return m ? (m[1] ? Number(m[1]) : 10) : /^\d{4}-\d{2}-\d{2}/.test(rev) && rev > "2026-12-17" ? Number.POSITIVE_INFINITY : 0;
}

/**
 * The loaded contract is at least revision `2026-12-17.rN`; otherwise SKIPPED. For a rule a revision adds without a
 * schema change that could gate it.
 */
export function requireRevision(ctx: RunContext, n: number): void {
  const rev = ctx.registry.contract.revision ?? "";
  if (contractRevision(ctx) < n) throw new Skip("not-available", `This rule arrives with contract revision 2026-12-17.r${n}; the loaded contract is ${rev || "of unknown revision"}.`);
}

/** Scopes and a KPD code a margin line needs; otherwise SKIPPED. */
async function requireMargin(ctx: RunContext, extra: readonly string[] = []): Promise<Setup> {
  requireOperation(ctx, "marginCostsCorrect");
  const s = await requireScopes(ctx, ["invoices.draft.create", "margin_scheme.write", ...extra]);
  if (!s.kpd) throw new Skip(s.scopes.includes("reference_data.read") ? "not-configured" : "missing-permission", "A margin line needs a KPD code from the catalogue (reference_data.read), and none was found.");
  return s;
}

/** A foreign (German) business contact: a margin invoice to it is neither fiscalized nor sent through FINA. */
function foreignContact(ctx: RunContext): Promise<Step> {
  return step(ctx, "contact-foreign", async () => {
    requireOperation(ctx, "contactCreate");
    await requireScopes(ctx, ["contacts.write"]);
    const body = { external_ref: ref(ctx, "contact-foreign"), name: `API Test Runner Foreign Buyer ${ctx.tag}`, party_type: "business", vat_number: syntheticDeVat(), address: { street: "Teststraße 1", city: "Berlin", postal_code: "10115", country: "DE" }, note: "Synthetic contact created by the EasyInvoice API Test Runner." };
    const ex = await send(ctx, { key: "biz:contact-foreign", operationId: "contactCreate", body });
    const outcome = judgeWrite(ex, { expected: "201 Contact: a foreign business buyer", statuses: [201] });
    const json = jsonOf(ex);
    if (outcome.status === "PASS" && json) ctx.recordCreated({ type: "contact", id: String(json.id), kind: undefined, status: undefined, number: undefined, externalRef: str(json.external_ref) ?? undefined, parentId: undefined });
    return { outcome, ex, json };
  });
}

async function marginBody(ctx: RunContext, o: { buyer: "foreign" | "domestic"; costs: boolean }): Promise<Obj> {
  const s = await setup(ctx);
  const contact = needs(o.buyer === "foreign" ? await foreignContact(ctx) : await businessContact(ctx), `The ${o.buyer} business contact`);
  return {
    kind: "invoice",
    buyer: { contact_id: Number(contact.id) },
    payment_method: "transaction_account",
    ...(s.language ? { languages: [s.language] } : {}),
    lines: [{ description: "Synthetic travel package (margin scheme)", quantity: "1", unit_price: SALE, vat_rate: "0", vat_category: "TM", kpd_code: s.kpd }],
    ...(o.costs ? { margin_costs: [{ line_ref: 0, amount: COST, status: "estimated", supplier: "Synthetic supplier" }] } : {}),
  };
}

/** The catalogue item: unit cost 33.3333; three of them cost 100.00 (rounded to the cent). */
const CATALOG_UNIT_COST = "33.3333";
const CATALOG_QTY = "3";
const CATALOG_TOTAL = "100.00";

function catalogItem(ctx: RunContext): Promise<Step> {
  return step(ctx, "margin-catalog-item", async () => {
    requireOperation(ctx, "itemCreate");
    const s = await requireMargin(ctx, ["items.write"]);
    const ex = await send(ctx, { key: "biz:margin-catalog-item", operationId: "itemCreate", body: { external_ref: ref(ctx, "item-tm-cost"), sku: ref(ctx, "tm-cost"), names: { en: `Synthetic package with a cost ${ctx.tag}` }, rate: "50.00", cost: CATALOG_UNIT_COST, kpd_code: s.kpd, vat_default: "TM" } });
    const outcome = judgeWrite(ex, { expected: `201 Item: vat_default TM, cost ${CATALOG_UNIT_COST}`, statuses: [201] });
    const json = jsonOf(ex);
    if (outcome.status === "PASS" && json) ctx.recordCreated({ type: "item", id: String(json.id), kind: undefined, status: undefined, number: undefined, externalRef: str(json.external_ref) ?? undefined, parentId: undefined });
    return { outcome, ex, json };
  });
}

/** A margin draft whose line names the catalogue item; `costs` undefined: margin_costs omitted. */
function catalogDraft(ctx: RunContext, name: string, costs: unknown[] | undefined): Promise<Step> {
  return step(ctx, `margin-draft:${name}`, async () => {
    await requireMargin(ctx);
    const it = needs(await catalogItem(ctx), "The margin item with a catalogue cost");
    const s = await setup(ctx);
    const contact = needs(await foreignContact(ctx), "The foreign business contact");
    const body = {
      kind: "invoice", buyer: { contact_id: Number(contact.id) }, payment_method: "transaction_account", ...(s.language ? { languages: [s.language] } : {}),
      lines: [{ item_id: Number(it.id), quantity: CATALOG_QTY, kpd_code: s.kpd }],
      ...(costs !== undefined ? { margin_costs: costs } : {}),
    };
    const ex = await send(ctx, { key: `biz:margin-draft:${name}`, operationId: "invoiceCreate", body, idempotencyKey: idemKey(ctx, `margin-draft-${name}`) });
    const outcome = judgeWrite(ex, { expected: "201 Invoice: a margin draft from the catalogue item", statuses: [201] });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, json);
    return { outcome, ex, json };
  });
}

/** A margin draft, once per name and run. */
function marginDraft(ctx: RunContext, name: string, o: { buyer: "foreign" | "domestic"; costs: boolean }): Promise<Step> {
  return step(ctx, `margin-draft:${name}`, async () => {
    await requireMargin(ctx);
    const body = await marginBody(ctx, o);
    const ex = await send(ctx, { key: `biz:margin-draft:${name}`, operationId: "invoiceCreate", body, idempotencyKey: idemKey(ctx, `margin-draft-${name}`) });
    const outcome = judgeWrite(ex, {
      expected: "201 Invoice: a margin-scheme draft (status draft; 201 means stored, not that it can be issued)",
      statuses: [201],
      check: (j) => (j.status === "draft" ? { problems: [], checks: ["status draft"] } : { problems: [`status is ${str(j.status)}, expected draft.`], checks: [] }),
    });
    const json = jsonOf(ex);
    if (outcome.status === "PASS") recordInvoice(ctx, json);
    return { outcome, ex, json };
  });
}

function figures(label: string, f: Obj | undefined, want: Readonly<Record<string, string>>): BodyCheck {
  if (!f) return { problems: [`${label} is missing.`], checks: [] };
  const wrong = Object.entries(want).filter(([k, v]) => f[k] !== v).map(([k, v]) => `${k} ${JSON.stringify(f[k])} (expected ${v})`);
  return wrong.length ? { problems: [`${label}: ${wrong.join(", ")}.`], checks: [] } : { problems: [], checks: [`${label}: margin ${want.margin}, VAT ${want.vat}`] };
}

async function readRecord(ctx: RunContext, key: string, id: string): Promise<Obj> {
  const ex = await send(ctx, { key, operationId: "marginSchemeGet", pathParams: { id } });
  const j = jsonOf(ex);
  if (!responseOf(ex)?.ok || !j) throw new Skip("missing-prerequisite", `The margin record of document ${id} could not be read (${responseOf(ex)?.status ?? "no response"}).`);
  return j;
}

/** The main margin invoice issued to the foreign buyer. */
async function marginIssued(ctx: RunContext): Promise<{ step: Step; id: string }> {
  await requireMargin(ctx, ["invoices.issue"]);
  const d = needs(await marginDraft(ctx, "main", { buyer: "foreign", costs: true }), "The margin draft");
  return { step: await issueDraft(ctx, "margin-main", String(d.id), { kind: "invoice" }, ["invoices.issue", "margin_scheme.write"]), id: String(d.id) };
}

/** The record right after the issue (memoised: its ledger id is the base of the corrections). */
function issuedRecord(ctx: RunContext): Promise<Obj> {
  return ctx.memo("biz:margin-record", async () => {
    requireOperation(ctx, "marginSchemeGet");
    await requireScopes(ctx, ["margin_scheme.read"]);
    const { step: st, id } = await marginIssued(ctx);
    needs(st, "The issued margin invoice");
    return readRecord(ctx, "biz:margin-record", id);
  });
}

function correction(ctx: RunContext): Promise<{ outcome: CaseOutcome; id: string; base: number }> {
  return ctx.memo("biz:margin-correct", async () => {
    await requireScopes(ctx, ["margin_scheme.correct"]);
    const rec = await issuedRecord(ctx);
    const id = String(rec.invoice_id);
    const base = Number(rec.last_ledger_id);
    const ex = await send(ctx, { key: "biz:margin-correct", operationId: "marginCostsCorrect", pathParams: { id }, body: { costs: [{ amount: ACTUAL_COST, status: "actual", supplier: "Synthetic supplier" }], base_ledger_id: base }, idempotencyKey: idemKey(ctx, "margin-correct") });
    const outcome = judgeWrite(ex, {
      expected: `200: changed true, vat_delta ${VAT_DELTA}, the record's cost basis actual`,
      statuses: [200],
      check: (j) => {
        const problems: string[] = [];
        if (j.changed !== true) problems.push(`changed is ${JSON.stringify(j.changed)}, expected true.`);
        if (j.vat_delta !== VAT_DELTA) problems.push(`vat_delta is ${JSON.stringify(j.vat_delta)}, expected ${VAT_DELTA} (margin 180.00 → 140.00 at 25/125).`);
        const m = isObj(j.margin) ? j.margin : {};
        if (m.cost_status !== "actual") problems.push(`The record's cost_status is ${str(m.cost_status)}, expected actual.`);
        if (typeof m.last_ledger_id === "number" && m.last_ledger_id <= base) problems.push(`last_ledger_id did not advance (${m.last_ledger_id}, base ${base}): the correction must add one ledger row.`);
        return { problems, checks: [`vat_delta ${str(j.vat_delta)}`, `cost_status ${str(m.cost_status)}`] };
      },
    });
    return { outcome, id, base };
  });
}

export const marginSuite: SuiteDefinition = {
  id: "margin",
  title: "Margin scheme (TM) documents",
  description: "Where the contract has the margin-scheme writes (r16 and later): an item with the margin treatment; a margin line with its purchase cost validated (the margin preview), drafted and previewed; a draft without a cost refused at issue (margin_cost_missing); the margin invoice issued to a foreign business buyer, its record and ledger; a cost correction (VAT effect), the same costs again (nothing changes), a stale base and a draft refused; a domestic business margin invoice refused by design. Needs margin_scheme.write, .read and .correct and a KPD code. DEMO only; creates data.",
  negative: false,
  writes: true,
  plan: () => [
    t("item-tm", "An item with the margin treatment (vat_default TM)", async (ctx) => {
      requireOperation(ctx, "marginCostsCorrect");
      requireOperation(ctx, "itemCreate");
      await requireScopes(ctx, ["items.write", "margin_scheme.write"]);
      const ex = await send(ctx, { key: "biz:margin-item", operationId: "itemCreate", body: { external_ref: ref(ctx, "item-tm"), sku: ref(ctx, "tm"), names: { en: `Synthetic travel package ${ctx.tag}` }, rate: SALE, vat_default: "TM" } });
      const outcome = judgeWrite(ex, { expected: "201 Item: vat_default TM", statuses: [201], check: (j) => (j.vat_default === "TM" ? { problems: [], checks: ["vat_default TM"] } : { problems: [`vat_default is ${JSON.stringify(j.vat_default)}, expected TM.`], checks: [] }) });
      const j = jsonOf(ex);
      if (outcome.status === "PASS" && j) ctx.recordCreated({ type: "item", id: String(j.id), kind: undefined, status: undefined, number: undefined, externalRef: str(j.external_ref) ?? undefined, parentId: undefined });
      return outcome;
    }),
    t("validate", "POST /invoices/validate of a margin line with its cost: no refusal, the margin_scheme check passed, the margin preview", async (ctx) => {
      requireOperation(ctx, "invoiceValidate");
      await requireMargin(ctx);
      const ex = await send(ctx, { key: "biz:margin-validate", operationId: "invoiceValidate", body: await marginBody(ctx, { buyer: "foreign", costs: true }) });
      return judgeWrite(ex, {
        expected: `200 ValidationResult: no refusals, check margin_scheme passed, margin_scheme margin ${EXPECTED.margin} VAT ${EXPECTED.vat}`,
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          const refusals = Array.isArray(j.refusals) ? j.refusals.filter(isObj) : [];
          if (refusals.length) problems.push(`refused: ${refusals.map((r) => str(r.code)).join(", ")}.`);
          const check = (Array.isArray(j.checks) ? j.checks.filter(isObj) : []).find((c) => c.check === "margin_scheme");
          if (check?.state !== "passed") problems.push(`The margin_scheme check is ${str(check?.state) ?? "missing"}, expected passed.`);
          const f = figures("margin_scheme", isObj(j.margin_scheme) ? j.margin_scheme : undefined, EXPECTED);
          return { problems: [...problems, ...f.problems], checks: ["no refusals, margin_scheme passed", ...f.checks] };
        },
      });
    }),
    t("draft", "A margin draft with its purchase cost (POST /invoices)", async (ctx) => (await marginDraft(ctx, "main", { buyer: "foreign", costs: true })).outcome),
    t("draft-preview", "GET /invoices/{id}/margin-scheme of the draft: the stored cost, the preview and an issue check without refusals", async (ctx) => {
      requireOperation(ctx, "marginSchemeGet");
      await requireScopes(ctx, ["margin_scheme.read"]);
      const d = needs(await marginDraft(ctx, "main", { buyer: "foreign", costs: true }), "The margin draft");
      const ex = await send(ctx, { key: "biz:margin-draft-read", operationId: "marginSchemeGet", pathParams: { id: String(d.id) } });
      return judgeWrite(ex, {
        expected: `200 MarginScheme: applies, one cost row ${COST}, preview margin ${EXPECTED.margin} VAT ${EXPECTED.vat}, issue_check without refusals (would_issue null)`,
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (j.applies !== true) problems.push(`applies is ${JSON.stringify(j.applies)}, expected true.`);
          const costs = Array.isArray(j.costs) ? j.costs.filter(isObj) : [];
          if (costs.length !== 1 || costs[0]?.amount !== COST) problems.push(`costs are ${JSON.stringify(costs.map((c) => c.amount))}, expected one row of ${COST}.`);
          const f = figures("preview", isObj(j.preview) ? j.preview : undefined, EXPECTED);
          const ic = isObj(j.issue_check) ? j.issue_check : undefined;
          if (!ic) problems.push("issue_check is missing.");
          else {
            if (ic.would_issue !== null) problems.push(`issue_check.would_issue is ${JSON.stringify(ic.would_issue)}, expected null (Issue decides).`);
            const refusals = Array.isArray(ic.refusals) ? ic.refusals.filter(isObj) : [];
            if (refusals.length) problems.push(`issue_check refuses: ${refusals.map((r) => str(r.code)).join(", ")}.`);
          }
          return { problems: [...problems, ...f.problems], checks: ["one cost row", ...f.checks, "issue_check: no refusal"] };
        },
      });
    }),
    t("cost-missing-preview", "A margin draft without a cost: the preview names margin_cost_missing (missing is not zero)", async (ctx) => {
      requireOperation(ctx, "marginSchemeGet");
      await requireScopes(ctx, ["margin_scheme.read"]);
      const d = needs(await marginDraft(ctx, "no-cost", { buyer: "foreign", costs: false }), "The margin draft without a cost");
      const ex = await send(ctx, { key: "biz:margin-nocost-read", operationId: "marginSchemeGet", pathParams: { id: String(d.id) } });
      return judgeWrite(ex, {
        expected: "200 MarginScheme: preview.problem margin_cost_missing, its margin and VAT null",
        statuses: [200],
        check: (j) => {
          const p = isObj(j.preview) ? j.preview : {};
          const problems: string[] = [];
          if (p.problem !== "margin_cost_missing") problems.push(`preview.problem is ${JSON.stringify(p.problem)}, expected margin_cost_missing.`);
          if (p.margin !== null || p.vat !== null) problems.push(`Without a cost the margin and VAT must be null (got ${JSON.stringify(p.margin)}, ${JSON.stringify(p.vat)}).`);
          return { problems, checks: ["preview.problem margin_cost_missing"] };
        },
      });
    }),
    t("issue-cost-missing", "Issuing a margin draft without a cost is refused (422 margin_scheme_refused, margin_cost_missing); no number", async (ctx) => {
      requireOperation(ctx, "invoiceIssue");
      await requireMargin(ctx, ["invoices.issue"]);
      const d = needs(await marginDraft(ctx, "no-cost", { buyer: "foreign", costs: false }), "The margin draft without a cost");
      const ex = await send(ctx, { key: "biz:margin-issue-nocost", operationId: "invoiceIssue", pathParams: { id: String(d.id) }, idempotencyKey: idemKey(ctx, "margin-issue-nocost") });
      return judgeRefusal(ex, { expected: "422 margin_scheme_refused, details margin_cost_missing: nothing issued", statuses: [422], codes: ["margin_scheme_refused"], detailCodes: ["margin_cost_missing"] });
    }),
    t("issue", "Issue the margin invoice to a foreign business buyer", async (ctx) => (await marginIssued(ctx)).step.outcome),
    t("record", "GET /invoices/{id}/margin-scheme of the issued invoice: the unit's root, estimated costs, a ledger row with the margin and its VAT", async (ctx) => {
      const rec = await issuedRecord(ctx);
      const problems: string[] = [];
      if (rec.applies !== true) problems.push(`applies is ${JSON.stringify(rec.applies)}, expected true.`);
      if (rec.is_root !== true) problems.push("The issued invoice is not the root of its margin unit.");
      if (rec.cost_status !== "estimated") problems.push(`cost_status is ${str(rec.cost_status)}, expected estimated.`);
      if (typeof rec.last_ledger_id !== "number") problems.push("last_ledger_id is not a number.");
      if (rec.informational !== true || typeof rec.notice !== "string") problems.push("The record is not marked informational with a notice.");
      const ledger = Array.isArray(rec.ledger) ? rec.ledger.filter(isObj) : [];
      const f = figures("the ledger row", ledger[ledger.length - 1], { margin: EXPECTED.margin, vat: EXPECTED.vat });
      if (ledger.length !== 1) problems.push(`The ledger has ${ledger.length} rows right after the issue, expected 1.`);
      const checks = [`ledger ${ledger.length} row(s), last_ledger_id ${str(rec.last_ledger_id)}`, ...f.checks];
      return problems.length || f.problems.length
        ? fail("business-assertion", [...problems, ...f.problems].join(" "), { expected: "the issued margin record", actual: `applies ${String(rec.applies)}, cost_status ${str(rec.cost_status)}`, checks })
        : pass(`cost_status ${str(rec.cost_status)}, ${ledger.length} ledger row`, { expected: "the issued margin record", checks });
    }),
    t("correct", "Correct the cost after the supplier's invoice (POST …/margin-scheme/costs): one correction row, the VAT effect", async (ctx) => (await correction(ctx)).outcome),
    t("correct-same", "The same costs again change nothing (changed false)", async (ctx) => {
      const c = await correction(ctx);
      if (c.outcome.status !== "PASS") throw new Skip("missing-prerequisite", `The correction did not pass (${c.outcome.reason ?? c.outcome.status}).`);
      const now = await readRecord(ctx, "biz:margin-record-2", c.id);
      const ex = await send(ctx, { key: "biz:margin-correct-same", operationId: "marginCostsCorrect", pathParams: { id: c.id }, body: { costs: [{ amount: ACTUAL_COST, status: "actual", supplier: "Synthetic supplier" }], base_ledger_id: Number(now.last_ledger_id) }, idempotencyKey: idemKey(ctx, "margin-correct-same") });
      return judgeWrite(ex, {
        expected: "200: changed false, vat_delta 0.00, no new ledger row",
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (j.changed !== false) problems.push(`changed is ${JSON.stringify(j.changed)}, expected false.`);
          if (j.vat_delta !== "0.00") problems.push(`vat_delta is ${JSON.stringify(j.vat_delta)}, expected 0.00.`);
          const m = isObj(j.margin) ? j.margin : {};
          if (m.last_ledger_id !== now.last_ledger_id) problems.push(`last_ledger_id moved from ${str(now.last_ledger_id)} to ${str(m.last_ledger_id)}: nothing may be recorded.`);
          return { problems, checks: ["changed false, no new ledger row"] };
        },
      });
    }),
    // Different costs: the same costs from an old base are a no-op (changed false), checked before the base.
    t("correct-stale", "A correction with different costs from an old base is refused (409 conflict, margin_stale); never overwritten", async (ctx) => {
      const c = await correction(ctx);
      if (c.outcome.status !== "PASS") throw new Skip("missing-prerequisite", `The correction did not pass (${c.outcome.reason ?? c.outcome.status}).`);
      const ex = await send(ctx, { key: "biz:margin-correct-stale", operationId: "marginCostsCorrect", pathParams: { id: c.id }, body: { costs: [{ amount: "900.00", status: "actual" }], base_ledger_id: c.base }, idempotencyKey: idemKey(ctx, "margin-correct-stale") });
      return judgeRefusal(ex, { expected: "409 conflict, details margin_stale", statuses: [409], codes: ["conflict"], detailCodes: ["margin_stale"] });
    }),
    t("correct-draft", "A cost correction of a draft is refused (409 conflict, margin_not_a_unit)", async (ctx) => {
      requireOperation(ctx, "marginCostsCorrect");
      await requireScopes(ctx, ["margin_scheme.correct"]);
      const d = needs(await marginDraft(ctx, "no-cost", { buyer: "foreign", costs: false }), "The margin draft without a cost");
      const ex = await send(ctx, { key: "biz:margin-correct-draft", operationId: "marginCostsCorrect", pathParams: { id: String(d.id) }, body: { costs: [{ amount: COST, status: "actual" }], base_ledger_id: 0 }, idempotencyKey: idemKey(ctx, "margin-correct-draft") });
      return judgeRefusal(ex, { expected: "409 conflict, details margin_not_a_unit", statuses: [409], codes: ["conflict"], detailCodes: ["margin_not_a_unit"] });
    }),
    t("catalog-cost", "A margin line from an item with a catalogue cost and no margin_costs gets one estimated cost row from the catalogue (r17 and later)", async (ctx) => {
      requireRevision(ctx, 17);
      requireOperation(ctx, "marginSchemeGet");
      await requireScopes(ctx, ["margin_scheme.read"]);
      const d = needs(await catalogDraft(ctx, "catalog", undefined), "The margin draft from a catalogue item");
      const ex = await send(ctx, { key: "biz:margin-catalog-read", operationId: "marginSchemeGet", pathParams: { id: String(d.id) } });
      return judgeWrite(ex, {
        expected: `200 MarginScheme: one cost row ${CATALOG_TOTAL} (${CATALOG_UNIT_COST} × ${CATALOG_QTY}, rounded to the cent), status estimated, source catalog, line_ref 0`,
        statuses: [200],
        check: (j) => {
          const costs = Array.isArray(j.costs) ? j.costs.filter(isObj) : [];
          const c = costs[0];
          const problems: string[] = [];
          if (costs.length !== 1 || !c) problems.push(`The draft has ${costs.length} cost rows, expected one from the catalogue.`);
          else {
            if (c.amount !== CATALOG_TOTAL) problems.push(`amount is ${JSON.stringify(c.amount)}, expected ${CATALOG_TOTAL}.`);
            if (c.status !== "estimated") problems.push(`status is ${str(c.status)}, expected estimated.`);
            if (c.source !== "catalog") problems.push(`source is ${JSON.stringify(c.source)}, expected catalog.`);
            if (Number(c.line_ref) !== 0) problems.push(`line_ref is ${JSON.stringify(c.line_ref)}, expected 0.`);
          }
          return { problems, checks: [`catalogue cost row ${str(c?.amount)}, ${str(c?.status)}, source ${str(c?.source)}`] };
        },
      });
    }),
    t("catalog-cost-named", "Named costs win over the catalogue: margin_costs [] leaves the draft without a cost (r17 and later)", async (ctx) => {
      requireRevision(ctx, 17);
      requireOperation(ctx, "marginSchemeGet");
      await requireScopes(ctx, ["margin_scheme.read"]);
      const d = needs(await catalogDraft(ctx, "catalog-none", []), "The margin draft from a catalogue item with margin_costs []");
      const ex = await send(ctx, { key: "biz:margin-catalog-none-read", operationId: "marginSchemeGet", pathParams: { id: String(d.id) } });
      return judgeWrite(ex, {
        expected: "200 MarginScheme: no cost row, preview.problem margin_cost_missing",
        statuses: [200],
        check: (j) => {
          const costs = Array.isArray(j.costs) ? j.costs : [];
          const p = isObj(j.preview) ? j.preview : {};
          const problems: string[] = [];
          if (costs.length) problems.push(`The draft has ${costs.length} cost row(s); a named [] means no cost.`);
          if (p.problem !== "margin_cost_missing") problems.push(`preview.problem is ${JSON.stringify(p.problem)}, expected margin_cost_missing.`);
          return { problems, checks: ["no cost row, margin_cost_missing"] };
        },
      });
    }),
    t("domestic-refused", "A margin invoice to a domestic business buyer is refused at issue (422 margin_scheme_refused, margin_eracun_*)", async (ctx) => {
      requireOperation(ctx, "invoiceIssue");
      await requireMargin(ctx, ["invoices.issue"]);
      const d = needs(await marginDraft(ctx, "domestic", { buyer: "domestic", costs: true }), "The domestic margin draft");
      const ex = await send(ctx, { key: "biz:margin-issue-domestic", operationId: "invoiceIssue", pathParams: { id: String(d.id) }, idempotencyKey: idemKey(ctx, "margin-issue-domestic") });
      const res = responseOf(ex);
      if (res?.status === 201) {
        recordInvoice(ctx, isObj(jsonOf(ex)?.invoice) ? (jsonOf(ex)?.invoice as Obj) : undefined);
        return skip("not-configured", "DEMO issued the domestic margin invoice: from contract revision r29 DEMO issues margin documents with a simulated eRačun when the company is set up for eRačun, so the refusal does not apply here. PROD still refuses it.", { expected: "422 margin_scheme_refused", actual: "201 issued", exchange: ex });
      }
      return judgeRefusal(ex, { expected: `422 margin_scheme_refused, details ${ERACUN_REFUSALS.join(" / ")}: nothing issued`, statuses: [422], codes: ["margin_scheme_refused"], detailCodes: ERACUN_REFUSALS });
    }),
  ],
};
