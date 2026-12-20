// A stateful loopback mock of the EasyInvoice API's document workflows, for the business suites' tests: contacts,
// items, drafts, issuing (with the DEMO simulation), idempotency, external references, payments, storno, credit
// and debit notes, operations with lazily resolved simulated timeouts. It follows the documented rules closely
// enough to exercise every assertion; it is not the server. Synthetic data and keys only, generated at run time.
//
// `businessRegistry()` is the test specification: the PUBLISHED preview specification, reduced to an older
// revision on request. No unpublished contract text is used.

import { readFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import { loadSpecification, type OperationRegistry } from "@easyinvoice/api-core";
import { REPOSITORY_ROOT, syntheticKey, type Recorded, type Reply } from "./mock-api.ts";
import { handleR19, r19Pattern, r19State, R19_REQUIRED_KEY, R19_SCOPE_OF, R19_SCOPES, type R19State } from "./bank-attendance-mock.ts";

/** The operations of the external-step recovery and the reports (contract revision r14). */
export const R14_OPERATIONS = ["fiscalizationRetry", "eracunSend", "eracunRetry", "operationRetry", "reportSales", "reportVat", "reportReceivables"];
const R15_OPERATIONS = ["marginSchemeGet", "reportMarginScheme"];
const R16_OPERATIONS = ["marginCostsCorrect"];
const R19_OPERATIONS = ["bankAccountsLedger", "bankTransactionsList", "bankTransactionGet", "bankReconcilePreview", "bankReconcile", "bankAllocationReverse", "attendanceEmployees", "attendanceProjects", "attendanceSheets", "attendanceSheetGet"];

/**
 * The test specification, from the PUBLISHED preview (contract revision r20). The options choose the revision the
 * test pretends to load, so the suites can be shown to SKIP a later rule against an older contract: without an
 * option, the document workflows of r10 to r13 without the document note and the `reversed` status; `r14` … `r20`
 * that revision. Operations a chosen revision lacks are marked planned, and the few schema members it lacks are
 * removed. `reversedStatus`: keep the paid_status `reversed` (r12) at any level.
 */
export function businessRegistry(options: { reversedStatus?: boolean; r14?: boolean; r15?: boolean; r16?: boolean; r17?: boolean; r18?: boolean; r19?: boolean; r20?: boolean } = {}): OperationRegistry {
  const level = options.r20 ? 20 : options.r19 ? 19 : options.r18 ? 18 : options.r17 ? 17 : options.r16 ? 16 : options.r15 ? 15 : options.r14 ? 14 : 0;
  const dir = path.join(REPOSITORY_ROOT, "openapi");
  const doc = JSON.parse(readFileSync(path.join(dir, "openapi-preview.json"), "utf8")) as { info: { version: string }; paths: Record<string, Record<string, Record<string, unknown>>>; components: { schemas: Record<string, { properties?: Record<string, Record<string, unknown>> }> } };
  const later = [...(level < 14 ? R14_OPERATIONS : []), ...(level < 15 ? R15_OPERATIONS : []), ...(level < 16 ? R16_OPERATIONS : []), ...(level < 19 ? R19_OPERATIONS : [])];
  for (const item of Object.values(doc.paths)) {
    for (const op of Object.values(item)) {
      if (op && typeof op === "object" && later.includes(String(op.operationId))) op["x-status"] = "planned";
    }
  }
  const schemas = doc.components.schemas;
  if (level < 14) {
    // The document note arrived with r13 and is tested from r14 on (as before the export); without it issuing.note SKIPS.
    delete schemas.Invoice?.properties?.note;
    delete schemas.InvoiceWrite?.properties?.note;
  }
  if (level < 20) {
    delete schemas.Invoice?.properties?.price_basis;
    delete schemas.InvoiceLine?.properties?.unit_price_gross;
  }
  if (!options.reversedStatus && level < 14) {
    const status = schemas.PaymentRollup?.properties?.paid_status;
    if (status && Array.isArray(status.enum)) status.enum = status.enum.filter((v: unknown) => v !== "reversed");
  }
  // A revision's own rules (the catalogue cost, the margin report while the feature is off) are gated on its number.
  doc.info.version = level >= 20 ? `2026-12-18.r${level}` : level >= 17 ? `2026-12-17.r${level}` : level > 0 ? "2026-12-17" : "2026-12-16";
  return loadSpecification(JSON.stringify(doc), { type: "preview", manifest: readFileSync(path.join(dir, "manifest.json"), "utf8") });
}

export const ALL_SCOPES = [
  "company.read", "reference_data.read", "contacts.read", "contacts.write", "items.read", "items.write", "invoices.read",
  "invoices.draft.create", "invoices.draft.update", "invoices.draft.delete", "invoices.issue", "invoices.storno", "invoices.credit_note",
  "invoices.debit_note", "payments.read", "payments.record", "payments.correct", "documents.pdf.read", "documents.ubl.read",
  "fiscalization.read", "eracun.read", "external_refs.claim", "advances.read", "advances.create", "advances.settle", "advances.reverse",
  "fiscalization.retry", "eracun.send", "eracun.retry", "reports.sales.read", "reports.tax.read", "reports.receivables.read",
  "margin_scheme.read", "margin_scheme.write", "margin_scheme.correct", ...R19_SCOPES,
];

type J = Record<string, unknown>;

interface Line {
  description: string;
  quantity: number;
  price: number; // cents
  rate: number; // percent
  /** A margin-scheme (TM) line. */
  tm?: boolean;
  /** The catalogue unit cost of the line's item. */
  itemCost?: number;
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
  /** The stored document note (r13); null: none. */
  note: string | null;
  /** The margin-scheme costs (cents) and, once issued, the ledger. */
  marginCosts: Array<{ amount: number; status: string; supplier: string | null; source?: string; lineRef?: number }>;
  ledger: J[];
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
  /** A retry or send operation: its one step, and the issue operation whose records it reads. */
  only?: "fiscalization" | "eracun";
  record?: Op;
  attempt?: J;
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
  /** The key's access model (reports need company). */
  accessModel: string;
  /** The company's margin-scheme feature is on (off: 403 feature_disabled). */
  marginScheme: boolean;
  /** r16: the record stays readable while the feature is off. */
  marginReadsWhileOff: boolean;
  /** r17: a margin line from a catalogue-costed item gets a cost row when no margin_costs are named. */
  catalogCosts: boolean;
  /** r18: the margin report stays readable while the feature is off. */
  marginReportWhileOff: boolean;
  /** r19: the bank ledger and the attendance sheets (empty by default, as on DEMO), their features and defects. */
  r19: R19State;
  /** r20: the basis every document reports; anything but `net` is a defect. */
  priceBasis: string;
  /** Break a rule on purpose (to prove the suites catch it). */
  defects: { noReplayHeader?: boolean; wrongTotals?: boolean; secondIssue?: boolean; retryResends?: boolean; marginStaleIgnored?: boolean };
  /** Every write that reached a handler (after authentication and scopes). */
  readonly writes: Array<{ method: string; path: string }>;
  close(): Promise<void>;
}

const money = (c: number) => `${c < 0 ? "-" : ""}${Math.floor(Math.abs(c) / 100)}.${String(Math.abs(c) % 100).padStart(2, "0")}`;
const cents = (s: unknown) => Math.round(Number(s) * 100);

export async function startBusinessMock(options: Partial<Pick<BusinessMock, "scopes" | "fiscalObligor" | "eracunRoute" | "pollAfterSeconds" | "reversedStatus" | "accessModel" | "marginScheme" | "catalogCosts" | "marginReportWhileOff">> = {}): Promise<BusinessMock> {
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
    accessModel: options.accessModel ?? "integration",
    marginScheme: options.marginScheme ?? true,
    marginReadsWhileOff: false,
    catalogCosts: options.catalogCosts ?? false,
    marginReportWhileOff: options.marginReportWhileOff ?? false,
    r19: r19State(),
    priceBasis: "net",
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
        const tm = r.vat_category === "TM" || (r.vat_category === undefined && it.vat_default === "TM");
        out.push({ description: String((it.names as J).en ?? "item"), quantity: Number(r.quantity ?? 1), price: r.unit_price !== undefined ? cents(r.unit_price) : cents(it.rate), rate: tm ? 0 : Number(r.vat_rate ?? 25), tm, ...(typeof it.cost === "string" ? { itemCost: Number(it.cost) } : {}) });
      } else {
        if (typeof r.description !== "string" || r.quantity === undefined || r.unit_price === undefined) return "description, quantity and unit_price are required";
        out.push({ description: r.description, quantity: Number(r.quantity), price: cents(r.unit_price), rate: r.vat_category === "TM" ? 0 : Number(r.vat_rate ?? 25), tm: r.vat_category === "TM" });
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
      price_basis: mock.priceBasis,
      date_issued: d.dateIssued,
      payment_method: d.paymentMethod,
      languages: ["hr"],
      totals: { net: money(t.net), vat: money(t.vat), gross: money(t.gross) },
      parent_id: d.parentId,
      ...(d.note !== null ? { note: d.note } : {}),
      version: `v${d.version}`,
      sample: false,
      ...(include.includes("lines") ? { lines: d.lines.map((l) => ({ section: false, description: l.description, quantity: String(l.quantity), unit_price: money(l.price), unit_price_gross: null, vat_rate: String(l.rate), net: money(lineNet(l)), vat: money(lineVat(l)), gross: money(lineNet(l) + lineVat(l)) })) } : {}),
      ...(include.includes("operations") ? { operations: d.operations.map((id) => opView(ops.get(id) as Op)) } : {}),
      ...(include.includes("payments") ? { payments: d.payments } : {}),
    };
  }
  function newDoc(fields: Partial<Doc> & Pick<Doc, "kind" | "contactId" | "privateBuyer" | "lines" | "paymentMethod">): Doc {
    const d: Doc = { id: ++nextId, status: "draft", number: null, typeCode: null, externalRef: null, parentId: null, version: 1, dateIssued: null, body: "", reversed: null, credited: 0, payments: [], operations: [], related: [], applied: false, settlements: [], note: null, marginCosts: [], ledger: [], ...fields };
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
  function fiscalState(o: Op): string {
    const op = o.record ?? o;
    switch (op.fiscal) {
      case null: return "not_required";
      case "failure": return "failed";
      case "timeout": return elapsed(op) ? "completed" : "pending";
      case "unknown": return elapsed(op) ? "unknown" : "pending";
      default: return "completed";
    }
  }
  function eracunState(o: Op): string {
    const op = o.record ?? o;
    switch (op.eracun) {
      case null: return "not_required";
      case "rejected": return "failed";
      case "timeout": return elapsed(op) ? "completed" : "pending";
      default: return "completed";
    }
  }
  function opView(op: Op): J {
    const d = docs.get(op.resource) as Doc;
    const rec = op.record ?? op;
    const steps = [
      { name: "issue", state: d.status === "issued" ? "completed" : "pending" },
      { name: "fiscalization", state: fiscalState(op), ...(rec.fiscal === null ? { reason: "not_required" } : {}) },
      { name: "eracun", state: eracunState(op), ...(rec.eracun === null ? { reason: "no_route" } : {}) },
    ].filter((s) => op.only === undefined || s.name === op.only);
    const states = steps.map((s) => s.state);
    const state = states.includes("unknown") ? "external_unknown" : states.includes("pending") ? "external_pending" : states.includes("failed") ? "failed" : "completed";
    const waiting = states.includes("pending");
    return {
      id: op.id, type: op.type, state, resource: { type: "invoice", id: d.id, number: d.number }, steps, attention: null,
      simulation: op.simulation, poll_after_seconds: waiting ? Math.max(1, Math.ceil((op.at + mock.pollAfterSeconds * 1000 - Date.now()) / 1000)) : null,
      request_id: op.rid, simulated: true, revoked_during_operation: false, ...(op.attempt ? { attempt: op.attempt } : {}), created_at: new Date(op.at).toISOString(), updated_at: now(),
    };
  }
  const issueResult = (d: Doc, op: Op, extra: J = {}): J => ({ invoice: invoiceView(d), operation: opView(op), simulated: true, ...extra });

  // --- recovery of the external steps (r14) -------------------------------------------------------------------------

  type Channel = "fiscalization" | "eracun";
  const conflict = (code: string, message: string, rid: string) => err(409, "conflict", message, rid, { details: [{ code }] });
  /** A retry or send of a document's external step: the new one-step operation with `attempt`, or the refusal. */
  function attemptStep(d: Doc, channel: Channel, type: string, sim: { fiscalization?: string; eracun?: string }, rid: string, mode: "retry" | "send"): Reply {
    if (d.status === "draft") return conflict("draft", "A draft has no external step.", rid);
    const rec = ops.get(d.operations[0] as string);
    const value = rec ? (channel === "fiscalization" ? rec.fiscal : rec.eracun) : null;
    if (!rec || value === null) return channel === "fiscalization" ? conflict("not_required", "This document requires no fiscalization.", rid) : conflict("route_NO_ERACUN", "eRačun does not apply to this document.", rid);
    const state = channel === "fiscalization" ? fiscalState(rec) : eracunState(rec);
    let outcome: string;
    let code: string | null = null;
    // The accepted check comes before the send / retry distinction.
    if (state === "completed" && !mock.defects.retryResends) outcome = channel === "fiscalization" ? "already_confirmed" : "already_delivered";
    else if (state === "pending") outcome = "in_progress";
    else if (mode === "send") return conflict("already_submitted", "A delivery exists; use the retry.", rid);
    else {
      outcome = "attempted";
      if (channel === "fiscalization") rec.fiscal = sim.fiscalization ?? "success";
      else rec.eracun = sim.eracun ?? "accepted";
      rec.at = Date.now();
      const v = channel === "fiscalization" ? rec.fiscal : rec.eracun;
      if (v === "failure" || v === "rejected") code = `simulated:${v}`;
    }
    const op: Op = { id: opId(), type, resource: d.id, fiscal: null, eracun: null, simulation: Object.keys(sim).length ? { ...sim } : null, at: Date.now(), rid, only: channel, record: rec, attempt: { outcome, code } };
    ops.set(op.id, op);
    d.operations.push(op.id);
    return { status: 202, body: opView(op) };
  }
  function operationRetry(op: Op, step: unknown, sim: { fiscalization?: string; eracun?: string }, rid: string): Reply {
    const rec = op.record ?? op;
    if (step === "settlement") return conflict("settlement_not_retryable", "A settlement is resumed by repeating the final's issue request.", rid);
    if (step === "issue") return conflict("issue_not_retryable", "The issue step is never retried.", rid);
    const value = (c: Channel) => (c === "fiscalization" ? rec.fiscal : rec.eracun);
    const done = (c: Channel) => (c === "fiscalization" ? fiscalState(rec) : eracunState(rec)) === "completed";
    let channel: Channel;
    if (step === "fiscalization" || step === "eracun") {
      if (value(step) === null) return conflict("step_not_in_operation", "The operation has no such step.", rid);
      channel = step;
    } else {
      const open = (["fiscalization", "eracun"] as const).filter((c) => value(c) !== null && !done(c));
      if (open.length === 0) return conflict("nothing_to_retry", "Every external step is done.", rid);
      if (open.length > 1) return conflict("step_required", "Two steps are open; name one.", rid);
      channel = open[0] as Channel;
    }
    const scope = channel === "fiscalization" ? "fiscalization.retry" : "eracun.retry";
    if (!mock.scopes.includes(scope)) return err(403, "forbidden", "The API key lacks a required scope.", rid, { required_scopes: [scope] });
    return attemptStep(docs.get(op.resource) as Doc, channel, channel === "fiscalization" ? "fiscalization.retry" : "eracun.retry", sim, rid, "retry");
  }

  // --- margin scheme (r15 reads, r16 writes) ---------------------------------------------------------------------------

  let ledgerSeq = 500;
  const isMargin = (d: Doc) => d.lines.some((l) => l.tm);
  /** The margin figures: margin = sale − cost, VAT = margin × 25/125, base = margin − VAT (cents). */
  function marginFigures(sale: number, cost: number | null): J {
    if (cost === null) return { mode: "cost", basis: "missing", sale: money(sale), cost: null, margin: null, base: null, vat: null, problem: "margin_cost_missing" };
    const margin = sale - cost;
    const vat = Math.round((margin * 25) / 125);
    return { mode: "cost", basis: "estimated", sale: money(sale), cost: money(cost), margin: money(margin), base: money(margin - vat), vat: money(vat), problem: null };
  }
  const marginSale = (d: Doc) => d.lines.filter((l) => l.tm).reduce((a, l) => a + lineNet(l), 0);
  const marginCost = (d: Doc) => (d.marginCosts.length ? d.marginCosts.reduce((a, c) => a + c.amount, 0) : null);
  /** Parses margin_costs; a Reply when refused. */
  function parseCosts(raw: unknown, rid: string): Doc["marginCosts"] | Reply {
    if (raw === undefined || raw === null) return [];
    if (!Array.isArray(raw)) return err(400, "validation_failed", "margin_costs must be a list.", rid);
    const out: Doc["marginCosts"] = [];
    for (const c of raw as J[]) {
      if ("source" in c || "incoming_id" in c || "vat" in c) return err(400, "not_available", "Supplier-invoice allocations are not available.", rid);
      out.push({ amount: cents(c.amount), status: String(c.status ?? "estimated"), supplier: typeof c.supplier === "string" ? c.supplier : null });
    }
    return out;
  }
  function catalogCosts(lines: Line[]): Doc["marginCosts"] {
    return lines.flatMap((l, i) => (l.tm && l.itemCost !== undefined ? [{ amount: Math.round(l.itemCost * l.quantity * 100), status: "estimated", supplier: null, source: "catalog", lineRef: i }] : []));
  }
  /** The scope and feature a new margin line, item or cost needs. */
  function marginWriteGate(rid: string): Reply | undefined {
    if (!mock.scopes.includes("margin_scheme.write")) return err(403, "forbidden", "Margin-scheme lines need margin_scheme.write.", rid, { required_scopes: ["margin_scheme.write"] });
    if (!mock.marginScheme) return err(403, "feature_disabled", "The margin scheme is off for this company.", rid, { feature: "margin_scheme" });
    return undefined;
  }
  /** Issue's margin guard. */
  function marginGuard(d: Doc, rid: string): Reply | undefined {
    if (!isMargin(d)) return undefined;
    if (!mock.scopes.includes("margin_scheme.write")) return err(403, "forbidden", "Issuing a margin document needs margin_scheme.write.", rid, { required_scopes: ["margin_scheme.write"] });
    const refuse = (code: string) => err(422, "margin_scheme_refused", "The margin guard refused the issue.", rid, { details: [{ code }] });
    if (!d.marginCosts.length) return refuse("margin_cost_missing");
    const contact = contacts.get(d.contactId) as J;
    if (contact.party_type === "private") return refuse("margin_fiscal_not_enabled");
    if ((contact.address as J | undefined)?.country === "HR") return refuse("margin_eracun_unsupported");
    return undefined;
  }
  function recordIssue(d: Doc): void {
    if (!isMargin(d)) return;
    const f = marginFigures(marginSale(d), marginCost(d));
    d.ledger.push({ id: ++ledgerSeq, event: "issue", invoice_id: d.id, tax_date: today(), mode: "cost", basis: d.marginCosts.every((c) => c.status === "actual") ? "actual" : "estimated", sale: f.sale, cost: f.cost, margin: f.margin, base: f.base, vat: f.vat });
  }
  function marginView(d: Doc): J {
    if (!isMargin(d)) return { invoice_id: d.id, applies: false };
    const cost = marginCost(d);
    const base = { invoice_id: d.id, applies: true, informational: true, notice: "Internal figures; informational only.", unit_invoice_id: d.id, is_root: true, status: d.status, cost_status: cost === null ? "missing" : d.marginCosts.every((c) => c.status === "actual") ? "actual" : "estimated", costs: d.marginCosts.map((c, i) => ({ line_ref: c.lineRef ?? i, amount: money(c.amount), status: c.status, supplier: c.supplier, source: c.source ?? "manual" })) };
    if (d.status === "draft") {
      const preview = marginFigures(marginSale(d), cost);
      return { ...base, preview, issue_check: { would_issue: null, checks: [{ check: "margin_scheme", state: cost === null ? "refused" : "passed" }], refusals: cost === null ? [{ code: "margin_scheme_refused", details: [{ code: "margin_cost_missing" }] }] : [], warnings: [] } };
    }
    const f = marginFigures(marginSale(d), cost);
    return { ...base, unit: { sale: f.sale, cost: f.cost, margin: f.margin, base: f.base, vat: f.vat }, last_ledger_id: d.ledger.at(-1)?.id ?? null, reversed: false, ledger: d.ledger, note: "Synthetic margin-scheme note." };
  }
  function correctCosts(d: Doc, body: J, rid: string): Reply {
    if (d.status !== "issued" || !isMargin(d)) return err(409, "conflict", "Not a margin unit.", rid, { details: [{ code: "margin_not_a_unit" }] });
    const last = d.ledger.at(-1)?.id;
    const parsed = parseCosts(body.costs, rid);
    if (!Array.isArray(parsed)) return parsed;
    if (!parsed.length) return err(422, "margin_scheme_refused", "A cost is required.", rid, { details: [{ code: "margin_cost_missing" }] });
    // The unchanged-cost check runs before the staleness check (as on the server).
    if (JSON.stringify(parsed) === JSON.stringify(d.marginCosts)) return { status: 200, body: { changed: false, vat_delta: "0.00", margin: marginView(d) } };
    if (body.base_ledger_id !== last && !mock.defects.marginStaleIgnored) return err(409, "conflict", "A newer correction exists.", rid, { details: [{ code: "margin_stale" }], last_ledger_id: last });
    const before = marginFigures(marginSale(d), marginCost(d));
    d.marginCosts = parsed;
    const after = marginFigures(marginSale(d), marginCost(d));
    const delta = cents(after.vat) - cents(before.vat);
    d.ledger.push({ id: ++ledgerSeq, event: "correction", invoice_id: d.id, tax_date: today(), mode: "cost", basis: "actual", sale: "0.00", cost: money(cents(after.cost) - cents(before.cost)), margin: money(cents(after.margin) - cents(before.margin)), base: money(cents(after.base) - cents(before.base)), vat: money(delta) });
    return { status: 200, body: { changed: true, vat_delta: money(delta), margin: marginView(d) } };
  }

  // --- reports (r14) ------------------------------------------------------------------------------------------------

  const zagreb = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Zagreb", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const pad2 = (x: number) => String(x).padStart(2, "0");
  const monthEnd = (y: number, m: number) => `${y}-${pad2(m)}-${pad2(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
  function report(kind: string, q: URLSearchParams, rid: string): Reply {
    if (kind === "margin-scheme" && !mock.marginScheme && !mock.marginReportWhileOff) return err(403, "feature_disabled", "The margin scheme is off for this company.", rid, { feature: "margin_scheme" });
    if (mock.accessModel !== "company") return err(403, "forbidden", "Reports are for company-model keys only.", rid, { reason: "access_model" });
    const bad = (m: string) => err(400, "validation_failed", m, rid);
    const base = { report: kind, generated_at: now(), truncated: false, informational: true, notice: "Informational only: based on the documents in the application; not an official accounting statement or tax return." };
    const issuedDocs = [...docs.values()].filter((d) => d.status === "issued");
    if (kind === "sales") {
      const y = q.get("year") ?? zagreb().slice(0, 4);
      if (y !== "all" && !/^\d{4}$/.test(y)) return bad("year is YYYY or all.");
      const sales = issuedDocs.filter((d) => d.kind === "invoice");
      return { status: 200, body: { ...base, currency: "EUR", period: y === "all" ? null : { from: `${y}-01-01`, to: `${y}-12-31` }, filters: { year: y, currency: "EUR", source: q.get("source") ?? "all" }, kpis: { documents: sales.length, revenue: money(sales.reduce((a, d) => a + totals(d).net, 0)) } } };
    }
    if (kind === "vat" || kind === "margin-scheme") {
      const given = ["month", "quarter", "year"].filter((k) => q.has(k)).length + (q.has("from") || q.has("to") ? 1 : 0);
      if (given > 1) return bad("Give exactly one period.");
      let from: string;
      let to: string;
      const qm = /^(\d{4})-[Qq]([1-4])$/.exec(q.get("quarter") ?? "");
      if (q.has("month")) {
        const [y, m] = (q.get("month") as string).split("-").map(Number) as [number, number];
        [from, to] = [`${y}-${pad2(m)}-01`, monthEnd(y, m)];
      } else if (qm) {
        const y = Number(qm[1]);
        const last = Number(qm[2]) * 3;
        [from, to] = [`${y}-${pad2(last - 2)}-01`, monthEnd(y, last)];
      } else if (q.has("quarter")) return bad("quarter is YYYY-Qn.");
      else if (q.has("year")) [from, to] = [`${q.get("year")}-01-01`, `${q.get("year")}-12-31`];
      else if (q.has("from") || q.has("to")) {
        if (!q.get("from") || !q.get("to")) return bad("from and to go together.");
        [from, to] = [q.get("from") as string, q.get("to") as string];
        const days = (Date.parse(to) - Date.parse(from)) / 86400000 + 1;
        if (!(days >= 1) || days > 366) return bad("A period of 1 to 366 days.");
      } else {
        const [y, m] = zagreb().split("-").map(Number) as [number, number];
        const [py, pm] = m === 1 ? [y - 1, 12] : [y, m - 1];
        [from, to] = [`${py}-${pad2(pm)}-01`, monthEnd(py, pm)];
      }
      const vat = issuedDocs.reduce((a, d) => a + totals(d).vat, 0);
      if (kind === "margin-scheme") return { status: 200, body: { ...base, report: "margin_scheme", currency: "EUR", period: { from, to }, totals: { sale: "0.00", cost: "0.00", margin: "0.00", vat: "0.00", units: 0 }, months: [], units: [], events: [], missing_fx: [] } };
      return { status: 200, body: { ...base, currency: "EUR", period: { from, to }, output: [{ rate: "25", base: money(issuedDocs.reduce((a, d) => a + totals(d).net, 0)), vat: money(vat) }], output_total: money(vat), missing_fx: [] } };
    }
    const owed = issuedDocs.reduce((a, d) => a + cents(rollup(d).outstanding), 0);
    return { status: 200, body: { ...base, currency: "EUR", period: null, filters: { as_of: q.get("as_of") ?? zagreb(), currencies: ["EUR"] }, buckets: [], groups: [], totals: { outstanding: money(owed), documents: issuedDocs.length } } };
  }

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

  const REQUIRED_KEY = new Set(["POST /invoices/issue", "POST /invoices/{id}/issue", "POST /invoices/{id}/storno", "POST /invoices/{id}/credit-notes", "POST /invoices/{id}/apply-credit", "POST /invoices/{id}/payments", "DELETE /invoices/{id}/payments/{pid}", "POST /invoices/{id}/advances", "DELETE /invoices/{id}/advances/{pid}",
    "POST /invoices/{id}/fiscalization/retry", "POST /invoices/{id}/eracun/send", "POST /invoices/{id}/eracun/retry", "POST /operations/{x}/retry", "POST /invoices/{id}/margin-scheme/costs", ...R19_REQUIRED_KEY]);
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
    "POST /invoices/{id}/fiscalization/retry": ["fiscalization.retry"], "POST /invoices/{id}/eracun/send": ["eracun.send"], "POST /invoices/{id}/eracun/retry": ["eracun.retry"],
    "POST /operations/{x}/retry": [], "GET /reports/sales": ["reports.sales.read"], "GET /reports/vat": ["reports.tax.read"], "GET /reports/receivables": ["reports.receivables.read"],
    "GET /reports/margin-scheme": ["margin_scheme.read"], "POST /invoices/{id}/margin-scheme/costs": ["margin_scheme.correct"], "GET /invoices/{id}/margin-scheme": ["margin_scheme.read"],
    ...R19_SCOPE_OF,
  };
  const INCLUDE_SCOPE: Record<string, string> = { payments: "payments.read", fiscalization: "fiscalization.read", eracun: "eracun.read" };

  function pattern(method: string, p: string): { key: string; params: string[] } {
    const params: string[] = [];
    const key = r19Pattern(p, params)
      .replace(/^\/invoices\/(\d+)\/payments\/(\d+)$/, (_m, a: string, b: string) => (params.push(a, b), "/invoices/{id}/payments/{pid}"))
      .replace(/^\/invoices\/(\d+)\/advances\/(\d+)$/, (_m, a: string, b: string) => (params.push(a, b), "/invoices/{id}/advances/{pid}"))
      .replace(/^\/(contacts|invoices|items)\/by-(ref|sku)\/(.+)$/, (_m, r: string, k: string, v: string) => (params.push(decodeURIComponent(v)), `/${r}/by-${k}/{x}`))
      .replace(/^\/operations\/([^/]+)\/retry$/, (_m, v: string) => (params.push(decodeURIComponent(v)), "/operations/{x}/retry"))
      .replace(/^\/(operations|reference-data)\/([^/]+)$/, (_m, r: string, v: string) => (params.push(decodeURIComponent(v)), `/${r}/{x}`))
      .replace(/^\/(contacts|invoices|items)\/(\d+)((?:\/[a-z-]+){0,2})$/, (_m, r: string, id: string, rest: string | undefined) => (params.push(id), `/${r}/{id}${rest ?? ""}`));
    return { key: `${method} ${key}`, params };
  }

  function handle(method: string, key: string, params: string[], q: URLSearchParams, body: J, h: IncomingMessage["headers"], rid: string, sim: { fiscalization?: string; eracun?: string }): Reply {
    const id = Number(params[0]);
    const doc = docs.get(id);
    const notFound = () => err(404, "not_found", "Not found.", rid);
    const include = (q.get("include") ?? "").split(",").filter(Boolean);
    const r19 = handleR19(mock.r19, mock.accessModel, key, params, q, body, rid, err);
    if (r19) return r19;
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
        if (body.vat_default === "TM") {
          const gate = marginWriteGate(rid);
          if (gate) return gate;
        }
        const it: J = { id: ++nextId, sku: body.sku ?? null, names: body.names, rate: body.rate, kpd_code: body.kpd_code ?? null, ...(body.cost !== undefined ? { cost: body.cost } : {}), ...(body.vat_default !== undefined ? { vat_default: body.vat_default } : {}), external_ref: body.external_ref ?? null, external_refs: [], integration: {}, sample: false };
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
        if (lines.some((l) => l.tm) || body.margin_costs) {
          const gate = marginWriteGate(rid);
          if (gate) return gate;
          const costs = parseCosts(body.margin_costs, rid);
          if (!Array.isArray(costs)) return costs;
          const sale = lines.filter((l) => l.tm).reduce((a, l) => a + lineNet(l), 0);
          const cost = costs.length ? costs.reduce((a, c) => a + c.amount, 0) : null;
          const refusals = cost === null ? [{ code: "margin_scheme_refused", details: [{ code: "margin_cost_missing" }] }] : [];
          return { status: 200, body: { would_issue: cost !== null, complete: true, checks: [{ check: "margin_scheme", state: cost === null ? "refused" : "passed" }], totals: {}, refusals, warnings: [], margin_scheme: marginFigures(sale, cost) } };
        }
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
        const margin = lines.some((l) => l.tm) || (Array.isArray(body.margin_costs) && body.margin_costs.length > 0);
        if (margin) {
          const gate = marginWriteGate(rid);
          if (gate) return gate;
        }
        const named = parseCosts(body.margin_costs, rid);
        if (!Array.isArray(named)) return named;
        // r17: no margin_costs named → one estimated row per catalogue-costed margin line.
        const marginCosts = !("margin_costs" in body) && mock.catalogCosts ? catalogCosts(lines) : named;
        if (marginCosts.length && !lines.some((l) => l.tm)) return err(400, "validation_failed", "margin_costs on a document without a margin line.", rid);
        const note = typeof body.note === "string" ? body.note.replace(/\r\n?/g, "\n").trim().normalize("NFC") || null : null;
        const d = newDoc({ kind: String(body.kind), contactId, privateBuyer: contact.party_type === "private", lines, paymentMethod: String(body.payment_method ?? "transaction_account"), externalRef: ref ?? null, body: text, note, marginCosts });
        for (const sa of toSettle) {
          const refusal = plan(d, Number(sa.advance_id), sa.amount as string | null | undefined, rid);
          if (refusal) {
            docs.delete(d.id);
            if (ref) refs.invoice.delete(ref);
            return refusal;
          }
        }
        if (!issue) return { status: 201, body: invoiceView(d) };
        const guard = marginGuard(d, rid);
        if (guard) return guard;
        const stornos = settle(d);
        issueDoc(d);
        recordIssue(d);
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
        const guard = doc.status === "draft" ? marginGuard(doc, rid) : undefined;
        if (guard) return guard;
        const stornos = doc.status === "draft" ? settle(doc) : [];
        issueDoc(doc);
        recordIssue(doc);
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
        if (prior) return { status: 200, body: { payment: prior, rollup: rollup(doc), obligations: null } };
        const p: J = { id: ++nextId, amount: body.amount, currency: "EUR", paid_on: body.paid_on, method: body.method ?? "bank", reference: body.reference ?? null, note: null, system_kind: null, credit_note_number: null, external_ref: ref ?? null, created_at: now() };
        doc.payments.push(p);
        return { status: 201, body: { payment: p, rollup: rollup(doc), obligations: null } };
      }
      case "DELETE /invoices/{id}/payments/{pid}": {
        if (!doc) return notFound();
        const p = doc.payments.find((x) => String(x.id) === params[1]);
        if (!p) return notFound();
        if (p.system_kind === "CN") return err(422, "system_payment", "A credit note's settlement row cannot be deleted.", rid);
        doc.payments = doc.payments.filter((x) => x !== p);
        return { status: 200, body: { ...rollup(doc), obligations: null } };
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
      case "POST /invoices/{id}/fiscalization/retry":
      case "POST /invoices/{id}/eracun/retry":
      case "POST /invoices/{id}/eracun/send": {
        if (!doc) return notFound();
        const channel = key.includes("fiscalization") ? "fiscalization" : "eracun";
        const send = key.endsWith("/send");
        return attemptStep(doc, channel, send ? "eracun.send" : `${channel}.retry`, sim, rid, send ? "send" : "retry");
      }
      case "POST /operations/{x}/retry": {
        const op = ops.get(params[0] as string);
        return op ? operationRetry(op, body.step, sim, rid) : notFound();
      }
      case "GET /reports/sales":
      case "GET /reports/vat":
      case "GET /reports/receivables":
      case "GET /reports/margin-scheme":
        return report(key.split("/")[2] as string, q, rid);
      case "GET /invoices/{id}/margin-scheme":
        if (!doc) return notFound();
        if (!mock.marginScheme && !mock.marginReadsWhileOff) return err(403, "feature_disabled", "The margin scheme is off for this company.", rid, { feature: "margin_scheme" });
        return { status: 200, body: marginView(doc) };
      case "POST /invoices/{id}/margin-scheme/costs":
        if (!doc) return notFound();
        return correctCosts(doc, body, rid);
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
      Object.assign(me.key as object, { environment: env, scopes: [...mock.scopes], access_model: mock.accessModel });
      return { status: 200, body: me };
    }
    const caps = example("capabilities.json");
    caps.environment = env;
    (caps.key as J).scopes = [...mock.scopes];
    (caps.key as J).access_model = mock.accessModel;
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
