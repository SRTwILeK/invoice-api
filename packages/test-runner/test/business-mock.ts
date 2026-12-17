// A stateful loopback mock of the EasyInvoice API's document workflows, for the business suites' tests: contacts,
// items, drafts, issuing (with the DEMO simulation), idempotency, external references, payments, storno, credit
// and debit notes, operations with lazily resolved simulated timeouts. It follows the documented rules closely
// enough to exercise every assertion; it is not the server. Synthetic data and keys only, generated at run time.
//
// `businessRegistry()` is the test specification: the PUBLISHED preview specification with the document
// operations (planned there) marked available. No unpublished contract text is used.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { loadSpecification, type OperationRegistry } from "@easyinvoice/api-core";
import { REPOSITORY_ROOT, syntheticKey, type Recorded, type Reply } from "./mock-api.ts";

export const BUSINESS_OPERATIONS = [
  "invoiceCreateAndIssue", "invoiceIssue", "invoiceStorno", "invoiceCreditNote", "invoiceDebitNote", "invoiceApplyCredit",
  "paymentRecord", "paymentDelete", "fiscalizationGet", "eracunGet", "operationsList", "operationGet",
  "advanceCandidates", "advancesGet", "advancePlan", "advanceUnplan",
];

/**
 * The published preview specification with the document and advance operations marked available.
 * `reversedStatus`: also accept the paid_status `reversed` of a later revision (one enum value), to exercise the
 * tests that need it; without it those tests are SKIPPED, as against any contract that lacks the value.
 */
export function businessRegistry(options: { reversedStatus?: boolean } = {}): OperationRegistry {
  const dir = path.join(REPOSITORY_ROOT, "openapi");
  const doc = JSON.parse(readFileSync(path.join(dir, "openapi-preview.json"), "utf8")) as { paths: Record<string, Record<string, Record<string, unknown>>> };
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of Object.values(doc.paths)) {
    for (const op of Object.values(item)) {
      if (!op || typeof op !== "object") continue;
      byId.set(String(op.operationId), op);
      if (BUSINESS_OPERATIONS.includes(String(op.operationId))) op["x-status"] = "available";
    }
  }
  // Two additions of the document-workflow contract the suites rely on, built from the preview's own definitions:
  // include= on the by-reference lookup (as on GET /invoices/{id}), and 200 for a payment repeated by reference.
  const get = byId.get("invoiceGet") as { parameters: Array<Record<string, unknown>> };
  const byRef = byId.get("invoiceByRef") as { parameters?: Array<Record<string, unknown>> };
  byRef.parameters = [...(byRef.parameters ?? []), ...get.parameters.filter((p) => p.name === "include")];
  const record = byId.get("paymentRecord") as { responses: Record<string, unknown> };
  record.responses["200"] = record.responses["201"];
  // An issued final's settlement plan has no room left to plan: null (the preview types it as a plain decimal).
  const schemas = (doc as unknown as { components: { schemas: Record<string, { properties: Record<string, Record<string, unknown>> }> } }).components.schemas;
  const plan = schemas.SettlementPlan;
  if (plan) plan.properties.room = { type: ["string", "null"] };
  if (options.reversedStatus) {
    const rollup = schemas.PaymentRollup;
    const values = rollup?.properties.paid_status?.enum;
    if (Array.isArray(values)) values.push("reversed");
  }
  return loadSpecification(JSON.stringify(doc), { type: "preview", manifest: readFileSync(path.join(dir, "manifest.json"), "utf8") });
}

export const ALL_SCOPES = [
  "company.read", "reference_data.read", "contacts.read", "contacts.write", "items.read", "items.write", "invoices.read",
  "invoices.draft.create", "invoices.draft.update", "invoices.draft.delete", "invoices.issue", "invoices.storno", "invoices.credit_note",
  "invoices.debit_note", "payments.read", "payments.record", "payments.correct", "documents.pdf.read", "documents.ubl.read",
  "fiscalization.read", "eracun.read", "external_refs.claim", "advances.read", "advances.create", "advances.settle", "advances.reverse",
];

type J = Record<string, unknown>;

interface Line {
  description: string;
  quantity: number;
  price: number; // cents
  rate: number; // percent
}

interface Doc {
  id: number;
  kind: string;
  status: "draft" | "issued";
  number: string | null;
  typeCode: string | null;
  externalRef: string | null;
  contactId: number;
  privateBuyer: boolean;
  paymentMethod: string;
  lines: Line[];
  parentId: number | null;
  version: number;
  dateIssued: string | null;
  body: string;
  reversed: "storno" | "credited" | null;
  credited: number; // cents of credit issued against it
  payments: J[];
  operations: string[];
  related: Array<{ id: number; relation: string }>;
  applied: boolean;
  /** A final invoice's settlements of advances (cents). */
  settlements: Settlement[];
}

interface Settlement {
  advanceId: number;
  amount: number;
  state: "planned" | "settled";
  stornoId: number | null;
}

interface Op {
  id: string;
  type: string;
  resource: number;
  fiscal: string | null; // simulated scenario of a required step; null: not required
  eracun: string | null;
  simulation: J | null;
  at: number;
  rid: string;
}

export interface BusinessMock {
  readonly baseUrl: string;
  readonly requests: Recorded[];
  readonly keys: { demo: string; prod: string };
  scopes: string[];
  /** The company is a fiscal obligor: consumer invoices need fiscalization. */
  fiscalObligor: boolean;
  /** Domestic business invoices route to FINA (eRačun). */
  eracunRoute: boolean;
  /** Seconds until a simulated timeout resolves. */
  pollAfterSeconds: number;
  /** Answer paid_status `reversed` (stornoed original and storno) and `credit` (credit note), as later revisions do. */
  reversedStatus: boolean;
  /** Break a rule on purpose (to prove the suites catch it). */
  defects: { noReplayHeader?: boolean; wrongTotals?: boolean; secondIssue?: boolean };
  /** Every write that reached a handler (after authentication and scopes). */
  readonly writes: Array<{ method: string; path: string }>;
  close(): Promise<void>;
}

const money = (c: number) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const cents = (s: unknown) => Math.round(Number(s) * 100);

export async function startBusinessMock(options: Partial<Pick<BusinessMock, "scopes" | "fiscalObligor" | "eracunRoute" | "pollAfterSeconds" | "reversedStatus">> = {}): Promise<BusinessMock> {
  const requests: Recorded[] = [];
  const writes: Array<{ method: string; path: string }> = [];
  let n = 0;
  let nextId = 1000;
  let numberSeq = 0;
  const contacts = new Map<number, J>();
  const items = new Map<number, J>();
  const docs = new Map<number, Doc>();
  const ops = new Map<string, Op>();
  const refs = { contact: new Map<string, number>(), item: new Map<string, number>(), invoice: new Map<string, number>() };
  const tombstones = new Set<string>();
  const idem = new Map<string, { fingerprint: string; reply: Reply }>();

  const mock: BusinessMock = {
    baseUrl: "",
    requests,
    keys: { demo: syntheticKey("demo"), prod: syntheticKey("prod") },
    scopes: options.scopes ?? [...ALL_SCOPES],
    fiscalObligor: options.fiscalObligor ?? true,
    eracunRoute: options.eracunRoute ?? true,
    pollAfterSeconds: options.pollAfterSeconds ?? 1,
    reversedStatus: options.reversedStatus ?? false,
    defects: {},
    writes,
    close: async () => {},
  };

  const now = () => new Date().toISOString();
  const today = () => now().slice(0, 10);
  const err = (status: number, code: string, message: string, rid: string, extra: J = {}): Reply => ({ status, body: { error: { code, message, request_id: rid, ...extra } } });
  const opId = () => `op_${Array.from({ length: 16 }, () => "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789"[Math.floor(Math.random() * 56)]).join("")}`;

  // --- documents --------------------------------------------------------------------------------------------------

  const lineNet = (l: Line) => Math.round(l.quantity * l.price);
  const lineVat = (l: Line) => Math.round((lineNet(l) * l.rate) / 100);
  function totals(d: Doc) {
    const net = d.lines.reduce((a, l) => a + lineNet(l), 0);
    const vat = d.lines.reduce((a, l) => a + lineVat(l), 0);
    return { net, vat, gross: net + vat + (mock.defects.wrongTotals ? 1 : 0) };
  }
  function parseLines(raw: unknown): Line[] | string {
    if (!Array.isArray(raw) || raw.length === 0) return "lines must not be empty";
    const out: Line[] = [];
    for (const r of raw as J[]) {
      if (r.item_id !== undefined && r.item_id !== null) {
        const it = items.get(Number(r.item_id));
        if (!it) return "unknown item";
        out.push({ description: String((it.names as J).en ?? "item"), quantity: Number(r.quantity ?? 1), price: r.unit_price !== undefined ? cents(r.unit_price) : cents(it.rate), rate: Number(r.vat_rate ?? 25) });
      } else {
        if (typeof r.description !== "string" || r.quantity === undefined || r.unit_price === undefined) return "description, quantity and unit_price are required";
        out.push({ description: r.description, quantity: Number(r.quantity), price: cents(r.unit_price), rate: Number(r.vat_rate ?? 25) });
      }
    }
    return out;
  }
  function rollup(d: Doc): J {
    const paid = d.payments.reduce((a, p) => a + cents(p.amount), 0);
    const gross = totals(d).gross;
    if (mock.reversedStatus && (d.reversed === "storno" || d.typeCode === "384")) return { amount_paid: money(paid), outstanding: "0.00", overpaid: d.typeCode === "384" || paid === 0 ? null : money(paid), paid_status: "reversed", currency: "EUR" };
    if (mock.reversedStatus && d.kind === "credit_note") return { amount_paid: money(paid), outstanding: "0.00", overpaid: null, paid_status: "credit", currency: "EUR" };
    return { amount_paid: money(paid), outstanding: money(Math.max(0, gross - paid)), overpaid: null, paid_status: paid >= gross ? "paid" : paid > 0 ? "partial" : "unpaid", currency: "EUR" };
  }
  function invoiceView(d: Doc, include: string[] = []): J {
    const t = totals(d);
    return {
      id: d.id,
      kind: d.kind,
      type_code: d.typeCode,
      status: d.status,
      number: d.number,
      external_ref: d.externalRef,
      external_refs: [],
      integration: {},
      buyer: { contact_id: d.contactId, name: String(contacts.get(d.contactId)?.name ?? ""), party_type: d.privateBuyer ? "private" : "business" },
      currency: "EUR",
      date_issued: d.dateIssued,
      payment_method: d.paymentMethod,
      languages: ["hr"],
      totals: { net: money(t.net), vat: money(t.vat), gross: money(t.gross) },
      parent_id: d.parentId,
      version: `v${d.version}`,
      sample: false,
      ...(include.includes("lines") ? { lines: d.lines.map((l) => ({ section: false, description: l.description, quantity: String(l.quantity), unit_price: money(l.price), vat_rate: String(l.rate), net: money(lineNet(l)), vat: money(lineVat(l)), gross: money(lineNet(l) + lineVat(l)) })) } : {}),
      ...(include.includes("operations") ? { operations: d.operations.map((id) => opView(ops.get(id) as Op)) } : {}),
      ...(include.includes("payments") ? { payments: d.payments } : {}),
    };
  }
  function newDoc(fields: Partial<Doc> & Pick<Doc, "kind" | "contactId" | "privateBuyer" | "lines" | "paymentMethod">): Doc {
    const d: Doc = { id: ++nextId, status: "draft", number: null, typeCode: null, externalRef: null, parentId: null, version: 1, dateIssued: null, body: "", reversed: null, credited: 0, payments: [], operations: [], related: [], applied: false, settlements: [], ...fields };
    docs.set(d.id, d);
    if (d.externalRef) refs.invoice.set(d.externalRef, d.id);
    return d;
  }
  function issueDoc(d: Doc): void {
    d.status = "issued";
    d.number = `${++numberSeq}-1-1`;
    d.dateIssued = today();
    d.typeCode = d.kind === "credit_note" ? "381" : d.kind === "debit_note" ? "383" : d.kind === "advance" ? d.typeCode ?? "386" : d.typeCode ?? "380";
    d.version += 1;
    // An advance records the money received at issue (paid in full).
    if (d.typeCode === "386") d.payments.push({ id: ++nextId, amount: money(totals(d).gross), currency: "EUR", paid_on: today(), method: "bank", reference: null, note: null, system_kind: "PRE", credit_note_number: null, external_ref: null, created_at: now() });
  }

  // --- advances ---------------------------------------------------------------------------------------------------

  /** What an issued advance still holds: its gross less what finals settled, nothing once stornoed. */
  function remaining(a: Doc): number {
    if (a.reversed === "storno") return 0;
    let used = 0;
    for (const f of docs.values()) for (const st of f.settlements) if (st.advanceId === a.id && st.state === "settled") used += st.amount;
    return totals(a).gross - used;
  }
  const room = (f: Doc) => totals(f).gross - f.settlements.reduce((x, st) => x + st.amount, 0);
  /** Plans (or re-plans) one advance on a final draft; a string is the refusal. */
  function plan(f: Doc, advanceId: number, amount: string | null | undefined, rid: string): Reply | undefined {
    const a = docs.get(advanceId);
    if (!a) return err(404, "not_found", "No such advance.", rid);
    if (a.kind !== "advance" || a.status !== "issued") return err(422, "validation_failed", "Not an issued advance.", rid, { details: [{ field: "advance_id", code: "advance_not_an_advance" }] });
    if (a.contactId !== f.contactId) return err(409, "advance_mismatch", "Another buyer's advance.", rid);
    const others = f.settlements.filter((x) => x.advanceId !== advanceId);
    const left = remaining(a);
    const free = totals(f).gross - others.reduce((x, st) => x + st.amount, 0);
    const want = amount === undefined || amount === null ? Math.min(left, free) : cents(amount);
    if (left <= 0 || want > left) return err(409, "advance_exhausted", "The advance holds less.", rid, { remaining: money(Math.max(0, left)), details: [{ advance_id: a.id, advance_number: a.number }] });
    if (want > free) return err(409, "over_settled", "More than the final leaves to settle.", rid);
    f.settlements = [...others, { advanceId, amount: want, state: "planned", stornoId: null }];
    return undefined;
  }
  function planView(f: Doc): J {
    return {
      final_id: f.id, status: f.status, currency: "EUR", room: f.status === "draft" ? money(room(f)) : null, prepaid_received: "0.00",
      settlements: f.settlements.map((st) => {
        const a = docs.get(st.advanceId) as Doc;
        const sd = st.stornoId !== null ? docs.get(st.stornoId) : undefined;
        return { advance_id: st.advanceId, advance_number: a.number, advance_gross: money(totals(a).gross), advance_remaining: money(remaining(a)), amount: money(st.amount), state: st.state, storno_id: st.stornoId, storno_number: sd?.number ?? null };
      }),
    };
  }
  /** Issues the settlement storno (381) of every planned advance and records the final's ADV payment rows. */
  function settle(f: Doc): Doc[] {
    const out: Doc[] = [];
    for (const st of f.settlements) {
      const a = docs.get(st.advanceId) as Doc;
      const rate = a.lines[0]?.rate ?? 25;
      const cn = newDoc({ kind: "credit_note", contactId: a.contactId, privateBuyer: a.privateBuyer, paymentMethod: a.paymentMethod, lines: [{ description: "Advance settlement", quantity: -1, price: Math.round((st.amount * 100) / (100 + rate)), rate }], parentId: a.id });
      issueDoc(cn);
      Object.assign(st, { state: "settled", stornoId: cn.id });
      f.payments.push({ id: ++nextId, amount: money(st.amount), currency: "EUR", paid_on: today(), method: "other", reference: cn.number, note: null, system_kind: "ADV", credit_note_number: cn.number, external_ref: null, created_at: now() });
      out.push(cn);
    }
    return out;
  }

  // --- operations -------------------------------------------------------------------------------------------------

  function newOp(type: string, d: Doc, sim: { fiscalization?: string; eracun?: string }, rid: string): Op {
    const fiscal = mock.fiscalObligor && d.privateBuyer ? sim.fiscalization ?? "success" : null;
    const eracun = mock.eracunRoute && !d.privateBuyer && d.kind !== "credit_note" ? sim.eracun ?? "accepted" : null;
    const op: Op = { id: opId(), type, resource: d.id, fiscal, eracun, simulation: Object.keys(sim).length ? { ...sim } : null, at: Date.now(), rid };
    ops.set(op.id, op);
    d.operations.push(op.id);
    return op;
  }
  const elapsed = (op: Op) => Date.now() - op.at >= mock.pollAfterSeconds * 1000;
  function fiscalState(op: Op): string {
    switch (op.fiscal) {
      case null: return "not_required";
      case "failure": return "failed";
      case "timeout": return elapsed(op) ? "completed" : "pending";
      case "unknown": return elapsed(op) ? "unknown" : "pending";
      default: return "completed";
    }
  }
  function eracunState(op: Op): string {
    switch (op.eracun) {
      case null: return "not_required";
      case "rejected": return "failed";
      case "timeout": return elapsed(op) ? "completed" : "pending";
      default: return "completed";
    }
  }
  function opView(op: Op): J {
    const d = docs.get(op.resource) as Doc;
    const steps = [
      { name: "issue", state: d.status === "issued" ? "completed" : "pending" },
      { name: "fiscalization", state: fiscalState(op), ...(op.fiscal === null ? { reason: "not_required" } : {}) },
      { name: "eracun", state: eracunState(op), ...(op.eracun === null ? { reason: "no_route" } : {}) },
    ];
    const states = steps.map((s) => s.state);
    const state = states.includes("unknown") ? "external_unknown" : states.includes("pending") ? "external_pending" : states.includes("failed") ? "failed" : "completed";
    const waiting = states.includes("pending");
    return {
      id: op.id, type: op.type, state, resource: { type: "invoice", id: d.id, number: d.number }, steps, attention: null,
      simulation: op.simulation, poll_after_seconds: waiting ? Math.max(1, Math.ceil((op.at + mock.pollAfterSeconds * 1000 - Date.now()) / 1000)) : null,
      request_id: op.rid, simulated: true, revoked_during_operation: false, created_at: new Date(op.at).toISOString(), updated_at: now(),
    };
  }
  const issueResult = (d: Doc, op: Op, extra: J = {}): J => ({ invoice: invoiceView(d), operation: opView(op), simulated: true, ...extra });

  // --- routing ----------------------------------------------------------------------------------------------------

  function parseSimulate(v: string | undefined): { fiscalization?: string; eracun?: string } | string {
    if (!v) return {};
    const out: { fiscalization?: string; eracun?: string } = {};
    for (const part of v.split(",").map((x) => x.trim()).filter(Boolean)) {
      const [k, val] = part.split("=");
      if (k === "fiscalization" && ["success", "failure", "timeout", "unknown"].includes(val ?? "")) out.fiscalization = val;
      else if (k === "eracun" && ["accepted", "rejected", "timeout"].includes(val ?? "")) out.eracun = val;
      else return `Unknown simulation value ${part}.`;
    }
    return out;
  }

  const REQUIRED_KEY = new Set(["POST /invoices/issue", "POST /invoices/{id}/issue", "POST /invoices/{id}/storno", "POST /invoices/{id}/credit-notes", "POST /invoices/{id}/apply-credit", "POST /invoices/{id}/payments", "DELETE /invoices/{id}/payments/{pid}", "POST /invoices/{id}/advances", "DELETE /invoices/{id}/advances/{pid}"]);
  const SCOPES: Record<string, string[]> = {
    "GET /reference-data/{x}": ["reference_data.read"],
    "GET /contacts": ["contacts.read"], "GET /items": ["items.read"], "GET /invoices": ["invoices.read"],
    "POST /contacts": ["contacts.write"], "PUT /contacts/{id}": ["contacts.write"], "GET /contacts/by-ref/{x}": ["contacts.read"], "GET /contacts/{id}": ["contacts.read"],
    "POST /items": ["items.write"], "GET /items/by-sku/{x}": ["items.read"], "GET /items/by-ref/{x}": ["items.read"], "GET /items/{id}": ["items.read"],
    "POST /invoices": ["invoices.draft.create"], "POST /invoices/validate": ["invoices.draft.create"], "POST /invoices/issue": ["invoices.draft.create", "invoices.issue"],
    "GET /invoices/{id}": ["invoices.read"], "PUT /invoices/{id}": ["invoices.draft.update"], "DELETE /invoices/{id}": ["invoices.draft.delete"], "GET /invoices/by-ref/{x}": ["invoices.read"],
    "POST /invoices/{id}/issue": ["invoices.issue"], "POST /invoices/{id}/storno": ["invoices.storno"], "POST /invoices/{id}/credit-notes": ["invoices.credit_note"],
    "POST /invoices/{id}/debit-notes": ["invoices.debit_note"], "POST /invoices/{id}/apply-credit": ["invoices.credit_note"], "GET /invoices/{id}/related": ["invoices.read"],
    "GET /invoices/{id}/pdf": ["documents.pdf.read"], "GET /invoices/{id}/ubl": ["documents.ubl.read"], "GET /invoices/{id}/payments": ["payments.read"],
    "POST /invoices/{id}/payments": ["payments.record"], "DELETE /invoices/{id}/payments/{pid}": ["payments.correct"], "GET /invoices/{id}/fiscalization": ["fiscalization.read"],
    "GET /invoices/{id}/eracun": ["eracun.read"], "POST /invoices/{id}/external-refs": ["external_refs.claim", "invoices.read"], "GET /operations": [], "GET /operations/{x}": [],
    "GET /advances/candidates": ["advances.read"], "GET /invoices/{id}/advances": ["advances.read"], "POST /invoices/{id}/advances": ["advances.settle"], "DELETE /invoices/{id}/advances/{pid}": ["advances.settle"],
  };
  const INCLUDE_SCOPE: Record<string, string> = { payments: "payments.read", fiscalization: "fiscalization.read", eracun: "eracun.read" };

  function pattern(method: string, p: string): { key: string; params: string[] } {
    const params: string[] = [];
    const key = p
      .replace(/^\/invoices\/(\d+)\/payments\/(\d+)$/, (_m, a: string, b: string) => (params.push(a, b), "/invoices/{id}/payments/{pid}"))
      .replace(/^\/invoices\/(\d+)\/advances\/(\d+)$/, (_m, a: string, b: string) => (params.push(a, b), "/invoices/{id}/advances/{pid}"))
      .replace(/^\/(contacts|invoices|items)\/by-(ref|sku)\/(.+)$/, (_m, r: string, k: string, v: string) => (params.push(decodeURIComponent(v)), `/${r}/by-${k}/{x}`))
      .replace(/^\/(operations|reference-data)\/([^/]+)$/, (_m, r: string, v: string) => (params.push(decodeURIComponent(v)), `/${r}/{x}`))
      .replace(/^\/(contacts|invoices|items)\/(\d+)(\/[a-z-]+)?$/, (_m, r: string, id: string, rest: string | undefined) => (params.push(id), `/${r}/{id}${rest ?? ""}`));
    return { key: `${method} ${key}`, params };
  }

  function handle(method: string, key: string, params: string[], q: URLSearchParams, body: J, h: IncomingMessage["headers"], rid: string, sim: { fiscalization?: string; eracun?: string }): Reply {
    const id = Number(params[0]);
    const doc = docs.get(id);
    const notFound = () => err(404, "not_found", "Not found.", rid);
    const include = (q.get("include") ?? "").split(",").filter(Boolean);
    switch (key) {
      case "GET /reference-data/{x}":
        return { status: 200, body: { set: params[0], items: [{ code: "62.01.11", label: "Synthetic KPD" }], next_cursor: null } };
      case "GET /contacts":
        return { status: 200, body: { items: [...contacts.values()].reverse().slice(0, 20), next_cursor: null } };
      case "GET /items":
        return { status: 200, body: { items: [...items.values()].reverse().slice(0, 20), next_cursor: null } };
      case "GET /invoices":
        // Newest first: a draft is often the first item.
        return { status: 200, body: { items: [...docs.values()].reverse().slice(0, 20).map((d) => invoiceView(d)), next_cursor: null } };
      case "POST /contacts": {
        const ref = typeof body.external_ref === "string" ? body.external_ref : undefined;
        const existing = ref ? refs.contact.get(ref) : undefined;
        if (existing !== undefined) return { status: 200, body: contacts.get(existing), headers: { "x-easyinvoice-existing": "true" } };
        const c: J = { id: ++nextId, name: body.name, party_type: body.party_type, address: { ...(body.address as J), country_name: "Croatia" }, registration_id: body.registration_id ?? null, note: body.note ?? null, external_ref: ref ?? null, external_refs: [], integration: {}, sample: false };
        contacts.set(c.id as number, c);
        if (ref) refs.contact.set(ref, c.id as number);
        return { status: 201, body: c };
      }
      case "PUT /contacts/{id}": {
        const c = contacts.get(id);
        if (!c) return notFound();
        Object.assign(c, { name: body.name, party_type: body.party_type, address: { ...(body.address as J), country_name: "Croatia" }, note: body.note ?? null });
        return { status: 200, body: c };
      }
      case "GET /contacts/by-ref/{x}": {
        const cid = refs.contact.get(params[0] as string);
        return cid === undefined ? notFound() : { status: 200, body: contacts.get(cid) };
      }
      case "GET /contacts/{id}":
        return contacts.has(id) ? { status: 200, body: contacts.get(id) } : notFound();
      case "POST /items": {
        if (body.sku && [...items.values()].some((i) => i.sku === body.sku)) return err(409, "duplicate_sku", "An item with this SKU exists.", rid);
        const it: J = { id: ++nextId, sku: body.sku ?? null, names: body.names, rate: body.rate, kpd_code: body.kpd_code ?? null, external_ref: body.external_ref ?? null, external_refs: [], integration: {}, sample: false };
        items.set(it.id as number, it);
        return { status: 201, body: it };
      }
      case "GET /items/{id}":
        return items.has(id) ? { status: 200, body: items.get(id) } : notFound();
      case "GET /items/by-ref/{x}": {
        const it = [...items.values()].find((i) => i.external_ref === params[0]);
        return it ? { status: 200, body: it } : notFound();
      }
      case "GET /items/by-sku/{x}": {
        const it = [...items.values()].find((i) => i.sku === params[0]);
        return it ? { status: 200, body: it } : notFound();
      }
      case "POST /invoices/validate": {
        const lines = parseLines(body.lines);
        if (typeof lines === "string") return err(422, "validation_failed", lines, rid);
        return { status: 200, body: { would_issue: true, complete: true, checks: [], totals: {}, refusals: [], warnings: [] } };
      }
      case "POST /invoices":
      case "POST /invoices/issue": {
        const issue = key === "POST /invoices/issue";
        const text = JSON.stringify(body);
        const ref = typeof body.external_ref === "string" ? body.external_ref : undefined;
        if (ref && tombstones.has(ref)) return err(409, "external_ref_exists", "The reference belonged to a deleted draft.", rid);
        const existing = ref ? refs.invoice.get(ref) : undefined;
        if (existing !== undefined) {
          const d = docs.get(existing) as Doc;
          if (d.body !== text) return err(409, "external_ref_conflict", "Another document holds this reference with different content.", rid);
          if (issue && d.status === "issued") return { status: 200, body: issueResult(d, ops.get(d.operations[0] as string) as Op), headers: { "x-easyinvoice-existing": "true" } };
          if (!issue) return { status: 200, body: invoiceView(d), headers: { "x-easyinvoice-existing": "true" } };
        }
        const contactId = Number((body.buyer as J | undefined)?.contact_id);
        const contact = contacts.get(contactId);
        if (!contact) return err(422, "validation_failed", "Unknown buyer contact.", rid);
        const lines = parseLines(body.lines);
        if (typeof lines === "string") return err(422, "validation_failed", lines, rid);
        if (body.kind === "advance" && !mock.scopes.includes("advances.create")) return err(403, "forbidden", "An advance needs advances.create.", rid, { required_scopes: ["advances.create"] });
        const toSettle = Array.isArray(body.settle_advances) ? (body.settle_advances as J[]) : [];
        if (toSettle.length && !mock.scopes.includes("advances.settle")) return err(403, "forbidden", "settle_advances needs advances.settle.", rid, { required_scopes: ["advances.settle"] });
        const d = newDoc({ kind: String(body.kind), contactId, privateBuyer: contact.party_type === "private", lines, paymentMethod: String(body.payment_method ?? "transaction_account"), externalRef: ref ?? null, body: text });
        for (const sa of toSettle) {
          const refusal = plan(d, Number(sa.advance_id), sa.amount as string | null | undefined, rid);
          if (refusal) {
            docs.delete(d.id);
            if (ref) refs.invoice.delete(ref);
            return refusal;
          }
        }
        if (!issue) return { status: 201, body: invoiceView(d) };
        const stornos = settle(d);
        issueDoc(d);
        return { status: 201, body: issueResult(d, newOp("invoice.issue", d, sim, rid), { settlement_stornos: stornos.map((x) => invoiceView(x)) }) };
      }
      case "GET /invoices/by-ref/{x}":
      case "GET /invoices/{id}": {
        const d = key === "GET /invoices/{id}" ? doc : docs.get(refs.invoice.get(params[0] as string) ?? -1);
        if (!d) return notFound();
        const missing = include.map((i) => INCLUDE_SCOPE[i]).filter((s): s is string => s !== undefined && !mock.scopes.includes(s));
        if (missing.length) return err(403, "forbidden", "The API key lacks a scope this include needs.", rid, { required_scopes: missing });
        return { status: 200, body: invoiceView(d, include), headers: { etag: `"v${d.version}"` } };
      }
      case "PUT /invoices/{id}": {
        if (!doc) return notFound();
        if (doc.status !== "draft") return err(409, "not_a_draft", "Only a draft can be replaced.", rid);
        if (h["if-match"] !== `v${doc.version}`) return err(409, "version_conflict", "The draft changed since that version.", rid);
        const lines = parseLines(body.lines);
        if (typeof lines === "string") return err(422, "validation_failed", lines, rid);
        Object.assign(doc, { lines, version: doc.version + 1, body: JSON.stringify(body) });
        return { status: 200, body: invoiceView(doc) };
      }
      case "DELETE /invoices/{id}": {
        if (!doc) return notFound();
        if (doc.status !== "draft") return err(409, "not_a_draft", "Only a draft can be deleted.", rid);
        docs.delete(id);
        if (doc.externalRef) {
          refs.invoice.delete(doc.externalRef);
          tombstones.add(doc.externalRef);
        }
        return { status: 204 };
      }
      case "POST /invoices/{id}/issue": {
        if (!doc) return notFound();
        if (doc.status !== "draft" && !mock.defects.secondIssue) return err(409, "already_issued", "The document is issued.", rid);
        if (doc.kind === "credit_note" && doc.parentId !== null) {
          const parent = docs.get(doc.parentId) as Doc;
          const credit = -totals(doc).gross;
          if (parent.credited + credit > totals(parent).gross) return err(409, "over_credit", "The credit exceeds the remaining amount.", rid);
          parent.credited += credit;
        }
        if (doc.settlements.length && !mock.scopes.includes("advances.settle")) return err(403, "forbidden", "A final with planned settlements needs advances.settle.", rid, { required_scopes: ["advances.settle"] });
        const stornos = doc.status === "draft" ? settle(doc) : [];
        issueDoc(doc);
        const op = newOp(doc.kind === "credit_note" ? "invoice.credit_note" : doc.kind === "debit_note" ? "invoice.debit_note" : "invoice.issue", doc, sim, rid);
        return { status: 201, body: issueResult(doc, op, doc.kind === "invoice" ? { settlement_stornos: stornos.map((x) => invoiceView(x)) } : {}) };
      }
      case "POST /invoices/{id}/storno": {
        if (!doc || doc.status !== "issued") return doc ? err(409, "conflict", "Not issued.", rid, { details: [{ code: "not_issued" }] }) : notFound();
        if (doc.reversed) return err(409, "already_reversed", "The document is already reversed.", rid, { details: [{ code: "already_reversed" }] });
        if (doc.kind === "advance" && !mock.scopes.includes("advances.reverse")) return err(403, "forbidden", "Reversing an advance needs advances.reverse.", rid, { required_scopes: ["advances.reverse"] });
        const s = newDoc({ kind: doc.kind, contactId: doc.contactId, privateBuyer: doc.privateBuyer, paymentMethod: doc.paymentMethod, lines: doc.lines.map((l) => ({ ...l, quantity: -l.quantity })), parentId: doc.id, typeCode: "384", externalRef: (body.external_ref as string | undefined) ?? null });
        issueDoc(s);
        doc.reversed = "storno";
        doc.related.push({ id: s.id, relation: "storno" });
        return { status: 201, body: issueResult(s, newOp("invoice.storno", s, sim, rid)) };
      }
      case "POST /invoices/{id}/credit-notes": {
        if (!doc || doc.status !== "issued") return doc ? err(409, "conflict", "Not issued.", rid, { details: [{ code: "not_issued" }] }) : notFound();
        if (doc.reversed === "storno") return err(409, "already_reversed", "Cancelled by a storno.", rid, { details: [{ code: "already_reversed" }] });
        const g = totals(doc).gross;
        if (body.mode === "full") {
          if (doc.credited > 0) return err(409, "already_reversed", "Already credited.", rid, { details: [{ code: doc.credited >= g ? "fully_credited" : "partly_credited" }] });
          const cn = newDoc({ kind: "credit_note", contactId: doc.contactId, privateBuyer: doc.privateBuyer, paymentMethod: doc.paymentMethod, lines: doc.lines.map((l) => ({ ...l, quantity: -l.quantity })), parentId: doc.id, externalRef: (body.external_ref as string | undefined) ?? null });
          issueDoc(cn);
          doc.credited = g;
          doc.reversed = "credited";
          doc.related.push({ id: cn.id, relation: "credit_note" });
          const settled = body.settle_parent === true;
          if (settled) doc.payments.push({ id: ++nextId, amount: money(g), currency: "EUR", paid_on: today(), method: "other", reference: null, note: null, system_kind: "CN", credit_note_number: cn.number, external_ref: null, created_at: now() });
          return { status: 201, body: issueResult(cn, newOp("invoice.credit_note", cn, sim, rid), { settled }) };
        }
        const lines = parseLines(body.lines);
        if (typeof lines === "string") return err(422, "validation_failed", lines, rid);
        const cn = newDoc({ kind: "credit_note", contactId: doc.contactId, privateBuyer: doc.privateBuyer, paymentMethod: doc.paymentMethod, lines, parentId: doc.id, externalRef: (body.external_ref as string | undefined) ?? null });
        if (doc.credited - totals(cn).gross > g) {
          docs.delete(cn.id);
          return err(409, "over_credit", "The credit exceeds the remaining amount.", rid);
        }
        doc.related.push({ id: cn.id, relation: "credit_note" });
        return { status: 201, body: { invoice: invoiceView(cn), operation: opView(newOp("invoice.credit_note", cn, sim, rid)), simulated: true } };
      }
      case "POST /invoices/{id}/debit-notes": {
        if (!doc || doc.status !== "issued") return doc ? err(409, "conflict", "Not issued.", rid, { details: [{ code: "not_issued" }] }) : notFound();
        if (doc.kind === "advance") return err(422, "unsupported_kind", "An advance takes no debit note.", rid, { details: [{ field: "id", code: "not_debitable", message: "advance" }] });
        const lines = parseLines(body.lines);
        if (typeof lines === "string") return err(422, "validation_failed", lines, rid);
        const dn = newDoc({ kind: "debit_note", contactId: doc.contactId, privateBuyer: doc.privateBuyer, paymentMethod: doc.paymentMethod, lines, parentId: doc.id, externalRef: (body.external_ref as string | undefined) ?? null });
        doc.related.push({ id: dn.id, relation: "debit_note" });
        return { status: 201, body: invoiceView(dn) };
      }
      case "POST /invoices/{id}/apply-credit": {
        if (!doc || doc.kind !== "credit_note" || doc.status !== "issued" || doc.parentId === null) return doc ? err(409, "conflict", "Not an issued credit note.", rid) : notFound();
        const parent = docs.get(doc.parentId) as Doc;
        if (!doc.applied) {
          parent.payments.push({ id: ++nextId, amount: money(-totals(doc).gross), currency: "EUR", paid_on: today(), method: "other", reference: null, note: null, system_kind: "CN", credit_note_number: doc.number, external_ref: null, created_at: now() });
          doc.applied = true;
        }
        return { status: 200, body: rollup(parent) };
      }
      case "GET /invoices/{id}/related":
        if (!doc) return notFound();
        return { status: 200, body: { items: doc.related.map((r) => { const o = docs.get(r.id); return { id: r.id, relation: r.relation, kind: o?.kind, status: o?.status, number: o?.number ?? null, gross: o ? money(totals(o).gross) : null, currency: "EUR" }; }) } };
      case "GET /invoices/{id}/pdf":
        if (!doc) return notFound();
        if (doc.status === "draft") return err(409, "conflict", "A draft has no PDF.", rid, { details: [{ code: "draft" }] });
        return { status: 200, body: new TextEncoder().encode(`%PDF-1.7\n% synthetic ${doc.number}\n${"0".repeat(700)}\n%%EOF\n`), headers: { "content-type": "application/pdf" } };
      case "GET /invoices/{id}/ubl":
        if (!doc) return notFound();
        if (doc.status === "draft") return err(409, "conflict", "A draft has no UBL.", rid, { details: [{ code: "draft" }] });
        return { status: 200, body: new TextEncoder().encode(`<?xml version="1.0" encoding="UTF-8"?>\n<Invoice xmlns="urn:oasis:names:specification:ubl:schema:xsd:Invoice-2"><ID>${doc.number}</ID></Invoice>\n`), headers: { "content-type": "application/xml" } };
      case "GET /invoices/{id}/payments":
        return doc ? { status: 200, body: { items: doc.payments, rollup: rollup(doc) } } : notFound();
      case "POST /invoices/{id}/payments": {
        if (!doc) return notFound();
        if (doc.status !== "issued") return err(409, "conflict", "Only an issued document takes payments.", rid, { details: [{ code: "not_issued" }] });
        const ref = typeof body.external_ref === "string" ? body.external_ref : undefined;
        const prior = ref ? doc.payments.find((p) => p.external_ref === ref) : undefined;
        if (prior) return { status: 200, body: { payment: prior, rollup: rollup(doc), obligations: {} } };
        const p: J = { id: ++nextId, amount: body.amount, currency: "EUR", paid_on: body.paid_on, method: body.method ?? "bank", reference: body.reference ?? null, note: null, system_kind: null, credit_note_number: null, external_ref: ref ?? null, created_at: now() };
        doc.payments.push(p);
        return { status: 201, body: { payment: p, rollup: rollup(doc), obligations: {} } };
      }
      case "DELETE /invoices/{id}/payments/{pid}": {
        if (!doc) return notFound();
        const p = doc.payments.find((x) => String(x.id) === params[1]);
        if (!p) return notFound();
        if (p.system_kind === "CN") return err(422, "system_payment", "A credit note's settlement row cannot be deleted.", rid);
        doc.payments = doc.payments.filter((x) => x !== p);
        return { status: 200, body: rollup(doc) };
      }
      case "GET /invoices/{id}/fiscalization": {
        if (!doc) return notFound();
        if (doc.status === "draft") return err(409, "conflict", "A draft is not fiscalized.", rid, { details: [{ code: "draft" }] });
        const op = ops.get(doc.operations[0] as string);
        const st = op ? fiscalState(op) : "not_required";
        const status = { completed: "confirmed", failed: "action_required", pending: "pending", unknown: "pending", not_required: "not_required" }[st] ?? "pending";
        return { status: 200, body: { obligation: op?.fiscal ? "REQUIRED" : "NOT_REQUIRED", execution: "simulated", environment: "DEMO", status, jir: status === "confirmed" ? `DEMO-${doc.id}-0000` : null, attempts: 1, last_code: st === "failed" ? "simulated:refused" : null, simulated: true } };
      }
      case "GET /invoices/{id}/eracun": {
        if (!doc) return notFound();
        if (doc.status === "draft") return err(409, "conflict", "A draft is not delivered.", rid, { details: [{ code: "draft" }] });
        const op = ops.get(doc.operations[0] as string);
        const st = op ? eracunState(op) : "not_required";
        const submission = st === "not_required" ? null : { state: st === "completed" ? "accepted" : st === "failed" ? "rejected" : "in_flight", operation: "send", message_id: null, at: now(), error_code: null };
        return { status: 200, body: { route: op?.eracun ? "FINA_EINVOICE" : null, route_reason: null, recipient: { state: "AVAILABLE", checked_at: null }, job: null, submission, blocked_code: null, simulated: true } };
      }
      case "POST /invoices/{id}/external-refs": {
        if (!doc) return notFound();
        const ref = String(body.external_ref);
        const holder = refs.invoice.get(ref);
        if (holder !== undefined && holder !== doc.id) return err(409, "external_ref_conflict", "Another document holds this reference.", rid);
        doc.externalRef = ref;
        refs.invoice.set(ref, doc.id);
        return { status: 200, body: invoiceView(doc) };
      }
      case "GET /advances/candidates": {
        const f = docs.get(Number(q.get("for")));
        if (!f) return notFound();
        if (f.status !== "draft") return err(409, "not_a_draft", "Not a draft.", rid);
        if (f.kind !== "invoice") return err(422, "unsupported_kind", "Not a final invoice.", rid);
        const list = [...docs.values()].filter((a) => a.kind === "advance" && a.status === "issued" && remaining(a) > 0);
        list.sort((a, b) => Number(b.contactId === f.contactId) - Number(a.contactId === f.contactId));
        return { status: 200, body: { final_id: f.id, items: list.map((a) => ({ id: a.id, number: a.number, date_issued: a.dateIssued, gross: money(totals(a).gross), remaining: money(remaining(a)), currency: "EUR", buyer_match: a.contactId === f.contactId ? "same" : "unknown", external_ref: a.externalRef })) } };
      }
      case "GET /invoices/{id}/advances":
        if (!doc) return notFound();
        if (doc.kind !== "invoice") return err(422, "unsupported_kind", "Only a final invoice has a settlement plan.", rid);
        return { status: 200, body: planView(doc) };
      case "POST /invoices/{id}/advances": {
        if (!doc) return notFound();
        if (doc.status !== "draft") return err(409, "not_a_draft", "Not a draft.", rid);
        if (doc.kind !== "invoice") return err(422, "unsupported_kind", "Not a final invoice.", rid);
        return plan(doc, Number(body.advance_id), body.amount as string | undefined, rid) ?? { status: 200, body: planView(doc) };
      }
      case "DELETE /invoices/{id}/advances/{pid}": {
        if (!doc) return notFound();
        if (doc.status !== "draft") return err(409, "not_a_draft", "Not a draft.", rid);
        doc.settlements = doc.settlements.filter((x) => String(x.advanceId) !== params[1]);
        return { status: 200, body: planView(doc) };
      }
      case "GET /operations": {
        let list = [...ops.values()].map(opView);
        for (const f of ["state", "type"] as const) if (q.get(f)) list = list.filter((o) => o[f] === q.get(f));
        if (q.get("resource_id")) list = list.filter((o) => String((o.resource as J).id) === q.get("resource_id"));
        return { status: 200, body: { items: list.slice(0, Number(q.get("limit") ?? 50)), next_cursor: null } };
      }
      case "GET /operations/{x}": {
        const op = ops.get(params[0] as string);
        return op ? { status: 200, body: opView(op) } : notFound();
      }
    }
    return notFound();
  }

  function route(req: IncomingMessage, env: "demo" | "prod", p: string, query: string, raw: string, rid: string): Reply {
    const key = req.headers.authorization?.replace(/^Bearer\s+/i, "");
    if (!key || (key !== mock.keys.demo && key !== mock.keys.prod)) return { ...err(401, "unauthorized", "The API key is missing, malformed, unknown, revoked or expired.", rid), headers: { "www-authenticate": "Bearer" } };
    if (key !== mock.keys[env]) return err(403, "environment_mismatch", "This key belongs to another environment.", rid);
    const method = req.method ?? "GET";
    if (p === "/me" || p === "/capabilities") return identity(p, env);
    const { key: pk, params } = pattern(method, p);
    const scopes = SCOPES[pk];
    if (!scopes) return err(404, "not_found", "Not found.", rid);
    const missing = scopes.filter((s) => !mock.scopes.includes(s));
    if (missing.length) return err(403, "forbidden", "The API key lacks a required scope.", rid, { required_scopes: missing });
    const simHeader = req.headers["x-easyinvoice-simulate"] as string | undefined;
    if (simHeader !== undefined && env === "prod") return err(400, "simulation_not_allowed", "Simulation exists in DEMO only.", rid);
    const sim = parseSimulate(simHeader);
    if (typeof sim === "string") return err(400, "validation_failed", sim, rid);
    let body: J = {};
    if (raw) {
      try {
        body = JSON.parse(raw) as J;
      } catch {
        return err(400, "validation_failed", "The body is not JSON.", rid);
      }
    }
    if (method === "GET") return handle(method, pk, params, new URLSearchParams(query), body, req.headers, rid, sim);
    writes.push({ method, path: p });
    const idemKey = req.headers["idempotency-key"] as string | undefined;
    if (!idemKey && REQUIRED_KEY.has(pk)) return err(400, "idempotency_key_required", "This operation needs an Idempotency-Key.", rid);
    if (!idemKey) return handle(method, pk, params, new URLSearchParams(query), body, req.headers, rid, sim);
    const fingerprint = `${method} ${p} ${raw} ${simHeader ?? ""}`;
    const stored = idem.get(idemKey);
    if (stored) {
      if (stored.fingerprint !== fingerprint) return err(409, "idempotency_conflict", "The key was used for another request.", rid);
      return { ...stored.reply, headers: { ...(stored.reply.headers ?? {}), ...(mock.defects.noReplayHeader ? {} : { "idempotent-replayed": "true" }) } };
    }
    const reply = handle(method, pk, params, new URLSearchParams(query), body, req.headers, rid, sim);
    if (reply.status < 500) idem.set(idemKey, { fingerprint, reply });
    return reply;
  }

  function identity(p: string, env: "demo" | "prod"): Reply {
    const example = (name: string): J => JSON.parse(readFileSync(path.join(REPOSITORY_ROOT, "examples", "responses", name), "utf8")) as J;
    if (p === "/me") {
      const me = example("me.json");
      Object.assign(me.key as object, { environment: env, scopes: [...mock.scopes] });
      return { status: 200, body: me };
    }
    const caps = example("capabilities.json");
    caps.environment = env;
    (caps.key as J).scopes = [...mock.scopes];
    caps.limits = { rate: { key_per_minute: 6000, company_per_minute: 6000, classes: { document_issue: 6000, pdf_render: 6000, reports: 600 } }, body_bytes: 1048576, page_size_max: 200 };
    if (env === "demo") caps.demo = { generation: 1, simulate_header: "X-EasyInvoice-Simulate", simulate_values: ["fiscalization=success", "fiscalization=failure", "fiscalization=timeout", "fiscalization=unknown", "eracun=accepted", "eracun=rejected", "eracun=timeout"], email: "sink" };
    else delete caps.demo;
    const capabilities: J = { me: { available: true, in_scope: true }, capabilities: { available: true, in_scope: true } };
    for (const s of ALL_SCOPES) capabilities[s] = { available: true, in_scope: mock.scopes.includes(s) };
    caps.capabilities = capabilities;
    return { status: 200, body: caps };
  }

  const server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (c: Buffer) => chunks.push(c));
    req.on("end", () => {
      const url = req.url ?? "";
      const m = /^\/api\/v1\/(demo|prod)(\/[^?]*)?(?:\?(.*))?$/.exec(url);
      const p = m?.[2] ?? "/";
      requests.push({ method: req.method ?? "", url, path: p, headers: req.headers });
      const rid = `req_bmock_${String(++n).padStart(4, "0")}`;
      const reply = m ? route(req, m[1] as "demo" | "prod", p, m[3] ?? "", Buffer.concat(chunks).toString("utf8"), rid) : err(404, "environment_required", "No environment in the path.", rid);
      const isBytes = reply.body instanceof Uint8Array;
      const body = reply.body === undefined ? "" : isBytes ? (reply.body as Uint8Array) : JSON.stringify(reply.body);
      res.writeHead(reply.status, { ...(isBytes || reply.body === undefined ? {} : { "content-type": "application/json" }), "x-request-id": rid, ...(reply.headers ?? {}) });
      res.end(body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  Object.assign(mock, {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  });
  return mock;
}
