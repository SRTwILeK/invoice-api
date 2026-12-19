// Drafts and issuing: create, validate, replace (If-Match), issue, create-and-issue in one request, the issued
// document with its operation, the PDF and the UBL, and deleting a draft.

import { Skip, type RunContext } from "../../context.ts";
import { judgeNoResponse, skip, statusText, type CaseOutcome, type SuiteDefinition, type TestCase } from "../common.ts";
import {
  CONFIGURATION_CODES, checkTotals, draft, idemKey, invoiceBody, invoiceOf, isObj, issueDraft, issued, jsonOf, judgeRefusal, judgeWrite, line, needs,
  ref, requireOperation, requireScopes, responseOf, send, setup, step, str, type Step,
} from "./support.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `issuing.${id}`, title, run });

/** The draft after its replacement: 3 × 40.00 + 1 × 20.00 = net 140.00. */
const UPDATED_NET = 14000;

function updatedDraft(ctx: RunContext): Promise<Step> {
  return step(ctx, "draft-updated", async () => {
    requireOperation(ctx, "invoiceUpdate");
    const s = await requireScopes(ctx, ["invoices.draft.update"]);
    const d = needs(await draft(ctx, "main"), "The test draft");
    const version = str(d.version);
    if (!version) throw new Skip("not-verifiable", "The draft reply carries no version token for If-Match.");
    const body = await invoiceBody(ctx, { buyer: "business", lines: [line(s, "3", 4000), line(s, "1", 2000, "Synthetic test item")] });
    const ex = await send(ctx, { key: "biz:draft-update", operationId: "invoiceUpdate", pathParams: { id: String(d.id) }, headers: { "If-Match": version }, body });
    const outcome = judgeWrite(ex, {
      expected: "200 Invoice: the replaced draft with recomputed totals and a new version token",
      statuses: [200],
      check: (j) => {
        const totals = checkTotals(j, s, UPDATED_NET);
        const problems = [...totals.problems];
        if (j.status !== "draft") problems.push(`status is ${str(j.status)}, expected draft.`);
        if (str(j.version) === version) problems.push("The version token did not change after a replacement.");
        return { problems, checks: [...totals.checks, "new version token"] };
      },
    });
    return { outcome, ex, json: jsonOf(ex) };
  });
}

/** The main draft issued with POST /invoices/{id}/issue. */
export async function issuedMain(ctx: RunContext): Promise<Step> {
  const d = needs(await draft(ctx, "main"), "The test draft");
  return issueDraft(ctx, "main", String(d.id), { kind: "invoice", typeCode: "380" });
}

/** A draft with an external reference, deleted (DELETE /invoices/{id}); its reference stays reserved. */
export function deletedDraft(ctx: RunContext): Promise<Step> {
  return step(ctx, "draft-deleted", async () => {
    requireOperation(ctx, "invoiceDelete");
    await requireScopes(ctx, ["invoices.draft.delete"]);
    const d = needs(await draft(ctx, "to-delete", { externalRef: ref(ctx, "draft-deleted") }), "The draft to delete");
    const ex = await send(ctx, { key: "biz:draft-delete", operationId: "invoiceDelete", pathParams: { id: String(d.id) } });
    const outcome = judgeWrite(ex, { expected: "204 No Content: the draft is deleted", statuses: [204] });
    if (outcome.status !== "PASS") return { outcome, ex, json: undefined };
    const after = await send(ctx, { key: "biz:draft-deleted-get", operationId: "invoiceGet", pathParams: { id: String(d.id) } });
    const gone = judgeRefusal(after, { expected: "404 not_found after the delete", statuses: [404, 410], codes: ["not_found", "gone"] });
    if (gone.status !== "PASS") return { outcome: { ...gone, reason: `The draft was deleted (204), but reading it again gave: ${gone.reason ?? gone.actual}` }, ex: after, json: undefined };
    const created = ctx.created.find((c) => c.type === "invoice" && c.id === String(d.id));
    if (created) Object.assign(created, { status: "deleted" });
    return { outcome: { ...outcome, checks: [...(outcome.checks ?? []), "GET afterwards: 404 not_found"] }, ex, json: d };
  });
}

export const issuingSuite: SuiteDefinition = {
  id: "issuing",
  title: "Drafts and issuing",
  description: "Creates, validates and replaces a draft (If-Match), refuses a stale version and a draft's PDF, issues it, refuses a second issue, creates and issues a document in one request, reads it with its operation, downloads its PDF and UBL, and deletes a draft. DEMO only; issues numbered DEMO documents.",
  negative: false,
  writes: true,
  plan: () => [
    t("draft-create", "Create an invoice draft (POST /invoices)", async (ctx) => (await draft(ctx, "main")).outcome),
    t("draft-validate", "Validate a document body without creating it (POST /invoices/validate)", async (ctx) => {
      requireOperation(ctx, "invoiceValidate");
      await requireScopes(ctx, ["invoices.draft.create"]);
      const body = await invoiceBody(ctx, { buyer: "business" });
      const ex = await send(ctx, { key: "biz:validate", operationId: "invoiceValidate", body });
      const outcome = judgeWrite(ex, { expected: "200 ValidationResult with no refusal for the suites' standard document", statuses: [200] });
      if (outcome.status !== "PASS") return outcome;
      const refusals = (Array.isArray(jsonOf(ex)?.refusals) ? (jsonOf(ex)?.refusals as unknown[]) : []).filter(isObj);
      if (refusals.length === 0) return { ...outcome, checks: [...(outcome.checks ?? []), "no refusals"] };
      const codes = refusals.map((r) => str(r.code) ?? "?");
      const text = refusals.map((r) => `${str(r.code)}${r.field ? ` (${str(r.field)})` : ""}${r.message ? `: ${str(r.message)}` : ""}`).join("; ");
      if (codes.every((c) => CONFIGURATION_CODES.has(c))) return skip("not-configured", `The DEMO company cannot issue this document yet: ${text}. Complete the company's set-up and run again.`, { exchange: ex, expected: outcome.expected });
      return { ...outcome, status: "FAIL", category: "business-assertion", reason: `The standard test document is refused: ${text}.` };
    }),
    t("draft-update", "Replace the draft with If-Match (PUT /invoices/{id})", async (ctx) => (await updatedDraft(ctx)).outcome),
    t("draft-stale-version", "A stale If-Match is refused (409 version_conflict)", async (ctx) => {
      const s = await setup(ctx);
      const d = needs(await draft(ctx, "main"), "The test draft");
      needs(await updatedDraft(ctx), "The draft replacement");
      const body = await invoiceBody(ctx, { buyer: "business", lines: [line(s, "1", 1000)] });
      const ex = await send(ctx, { key: "biz:draft-stale", operationId: "invoiceUpdate", pathParams: { id: String(d.id) }, headers: { "If-Match": String(d.version) }, body });
      return judgeRefusal(ex, { expected: "409 version_conflict: the draft changed since that version", statuses: [409], codes: ["version_conflict"] });
    }),
    t("pdf-draft", "A draft has no PDF (409 conflict, draft)", async (ctx) => {
      requireOperation(ctx, "invoicePdf");
      await requireScopes(ctx, ["documents.pdf.read"]);
      const d = needs(await draft(ctx, "main"), "The test draft");
      const ex = await send(ctx, { key: "biz:pdf-draft", operationId: "invoicePdf", pathParams: { id: String(d.id) } });
      return judgeRefusal(ex, { expected: "409 conflict with details code draft", statuses: [409], codes: ["conflict"], detailCodes: ["draft"] });
    }),
    t("issue", "Issue the draft (POST /invoices/{id}/issue)", async (ctx) => {
      needs(await updatedDraft(ctx), "The draft replacement");
      return (await issuedMain(ctx)).outcome;
    }),
    t("issue-again", "Issuing an issued document is refused (409)", async (ctx) => {
      const inv = invoiceOf(await issuedMain(ctx), "The issued test invoice");
      const ex = await send(ctx, { key: "biz:issue-again", operationId: "invoiceIssue", pathParams: { id: String(inv.id) }, idempotencyKey: idemKey(ctx, "issue-again") });
      return judgeRefusal(ex, { expected: "409 already_issued (or not_a_draft): never a second number", statuses: [409], codes: ["already_issued", "not_a_draft"] });
    }),
    t("create-and-issue", "Create and issue in one request (POST /invoices/issue)", async (ctx) => (await issued(ctx, "ref", { externalRef: ref(ctx, "invoice") })).outcome),
    t("get-issued", "GET /invoices/{id}?include=operations shows the document and its operation", async (ctx) => {
      requireOperation(ctx, "invoiceGet");
      await requireScopes(ctx, ["invoices.read"]);
      const res = needs(await issued(ctx, "ref", { externalRef: ref(ctx, "invoice") }), "The created-and-issued invoice");
      const inv = isObj(res.invoice) ? res.invoice : {};
      const opId = isObj(res.operation) ? str(res.operation.id) : undefined;
      const ex = await send(ctx, { key: "biz:get-issued", operationId: "invoiceGet", pathParams: { id: String(inv.id) }, query: { include: ["lines", "operations"] } });
      return judgeWrite(ex, {
        expected: "200 Invoice: issued, the same number, lines, and the issue operation in operations",
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (j.status !== "issued") problems.push(`status is ${str(j.status)}, expected issued.`);
          if (str(j.number) !== str(inv.number)) problems.push(`number is ${str(j.number)}, the issue reply said ${str(inv.number)}.`);
          const ops = Array.isArray(j.operations) ? j.operations.filter(isObj) : [];
          if (opId && !ops.some((o) => str(o.id) === opId)) problems.push(`operations does not list the issue operation ${opId}.`);
          if (!Array.isArray(j.lines) || j.lines.length === 0) problems.push("The document has no lines.");
          return { problems, checks: [`status issued, number ${str(inv.number)}`, `operation ${opId ?? "?"} listed`] };
        },
      });
    }),
    t("margin-scheme-none", "GET /invoices/{id}/margin-scheme of an ordinary invoice: applies false and nothing else (r15 and later)", async (ctx) => {
      requireOperation(ctx, "marginSchemeGet");
      await requireScopes(ctx, ["margin_scheme.read"]);
      const inv = invoiceOf(await issued(ctx, "ref", { externalRef: ref(ctx, "invoice") }), "The created-and-issued invoice");
      const ex = await send(ctx, { key: "biz:margin-none", operationId: "marginSchemeGet", pathParams: { id: String(inv.id) } });
      return judgeWrite(ex, {
        expected: `200 MarginScheme: invoice_id ${str(inv.id)}, applies false, no other property (the invoice has no margin lines)`,
        statuses: [200],
        check: (j) => {
          const problems: string[] = [];
          if (str(j.invoice_id) !== str(inv.id)) problems.push(`invoice_id is ${str(j.invoice_id)}, expected ${str(inv.id)}.`);
          if (j.applies !== false) problems.push(`applies is ${JSON.stringify(j.applies)}, expected false: the invoice has no margin-scheme lines.`);
          const extra = Object.keys(j).filter((k) => k !== "invoice_id" && k !== "applies");
          if (extra.length) problems.push(`A record that does not apply carries other properties (${extra.join(", ")}).`);
          return { problems, checks: ["applies false, nothing else"] };
        },
      });
    }),
    t("pdf", "Download the PDF of the issued invoice (GET /invoices/{id}/pdf)", async (ctx) => {
      requireOperation(ctx, "invoicePdf");
      await requireScopes(ctx, ["documents.pdf.read"]);
      const inv = invoiceOf(await issued(ctx, "ref", { externalRef: ref(ctx, "invoice") }), "The created-and-issued invoice");
      const ex = await send(ctx, { key: "biz:pdf", operationId: "invoicePdf", pathParams: { id: String(inv.id) } });
      return judgeWrite(ex, {
        expected: "200 application/pdf starting with %PDF- (the body is checked, never stored or reported)",
        statuses: [200],
        check: (_j, res) => {
          const problems: string[] = [];
          if (!/application\/pdf/i.test(res.contentType ?? "")) problems.push(`Content type is ${res.contentType ?? "missing"}, expected application/pdf.`);
          const head = res.body.kind === "binary" ? new TextDecoder().decode(res.body.bytes.slice(0, 5)) : res.body.kind === "text" ? res.body.text.slice(0, 5) : "";
          if (head !== "%PDF-") problems.push("The body does not start with %PDF-.");
          if (res.size < 500) problems.push(`The PDF is implausibly small (${res.size} bytes).`);
          return { problems, checks: [`${res.contentType ?? "?"}, ${res.size} bytes, %PDF- signature`] };
        },
      });
    }),
    t("ubl", "Download the UBL XML of the issued invoice (GET /invoices/{id}/ubl)", async (ctx) => {
      requireOperation(ctx, "invoiceUbl");
      await requireScopes(ctx, ["documents.ubl.read"]);
      const inv = invoiceOf(await issued(ctx, "ref", { externalRef: ref(ctx, "invoice") }), "The created-and-issued invoice");
      const ex = await send(ctx, { key: "biz:ubl", operationId: "invoiceUbl", pathParams: { id: String(inv.id) } });
      const early = judgeNoResponse(ex, "200 XML");
      if (early) return early;
      const r = responseOf(ex);
      if (r && r.status === 409 && r.error?.code === "conflict") {
        return skip("not-available", `No UBL for this document (${statusText(r)}${r.error.message ? `: ${r.error.message}` : ""}); UBL exists only where it applies.`, { exchange: ex });
      }
      return judgeWrite(ex, {
        expected: "200 application/xml: a UBL Invoice naming the document's number (checked, never stored or reported)",
        statuses: [200],
        check: (_j, res) => {
          const text = res.body.kind === "text" ? res.body.text : res.body.kind === "binary" ? new TextDecoder().decode(res.body.bytes) : "";
          const problems: string[] = [];
          if (!/xml/i.test(res.contentType ?? "")) problems.push(`Content type is ${res.contentType ?? "missing"}, expected XML.`);
          if (!/<([A-Za-z0-9]+:)?Invoice[\s>]/.test(text)) problems.push("The XML has no UBL Invoice root element.");
          const number = str(inv.number);
          if (number && !text.includes(number)) problems.push(`The XML does not contain the document number ${number}.`);
          return { problems, checks: [`${res.contentType ?? "?"}, ${res.size} bytes, Invoice root, number present`] };
        },
      });
    }),
    t("note", "The document note is stored and normalised (CRLF as LF, trimmed) on a draft (r13 and later)", async (ctx) => {
      const invoice = ctx.registry.resolve("/components/schemas/Invoice");
      const props = isObj(invoice) && isObj(invoice.properties) ? invoice.properties : {};
      if (!("note" in props)) throw new Skip("not-available", "The selected contract does not return the document note (Invoice.note, revision r13 and later); this test needs such a contract.");
      const d = await draft(ctx, "note", { note: "  Synthetic note, line one\r\nline two  " });
      if (d.outcome.status !== "PASS") return d.outcome;
      const j = d.json ?? {};
      const want = "Synthetic note, line one\nline two";
      return j.note === want
        ? { ...d.outcome, checks: [...(d.outcome.checks ?? []), "note stored with LF line breaks, trimmed"] }
        : { ...d.outcome, status: "FAIL", category: "business-assertion", reason: `note is ${JSON.stringify(j.note)}, expected ${JSON.stringify(want)} (CRLF stored as LF, trimmed).` };
    }),
    t("price-basis", "A draft made by the API has prices excluding VAT: price_basis net, no unit_price_gross (r20 and later)", async (ctx) => {
      const invoice = ctx.registry.resolve("/components/schemas/Invoice");
      const props = isObj(invoice) && isObj(invoice.properties) ? invoice.properties : {};
      if (!("price_basis" in props)) throw new Skip("not-available", "The selected contract does not return the price basis (Invoice.price_basis, revision r20 and later); this test needs such a contract.");
      const d = await draft(ctx, "main");
      if (d.outcome.status !== "PASS") return d.outcome;
      const j = d.json ?? {};
      const problems: string[] = [];
      if (j.price_basis !== "net") problems.push(`price_basis is ${JSON.stringify(j.price_basis)}, expected "net": the API writes prices excluding VAT.`);
      const lines = Array.isArray(j.lines) ? j.lines.filter(isObj) : [];
      const gross = lines.filter((l) => l.unit_price_gross !== null && l.unit_price_gross !== undefined);
      if (gross.length > 0) problems.push(`${gross.length} of ${lines.length} lines have a unit_price_gross, expected null on a net document.`);
      return problems.length === 0
        ? { ...d.outcome, checks: [...(d.outcome.checks ?? []), "price_basis net", ...(lines.length > 0 ? ["no unit_price_gross on its lines"] : [])] }
        : { ...d.outcome, status: "FAIL", category: "business-assertion", reason: problems.join(" ") };
    }),
    t("draft-delete", "Delete a draft (DELETE /invoices/{id}); it is gone afterwards", async (ctx) => (await deletedDraft(ctx)).outcome),
  ],
};
