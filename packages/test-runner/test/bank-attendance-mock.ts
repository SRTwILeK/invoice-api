// The bank and attendance operations (contract revision r19) for the business mock: handlers over an in-memory
// ledger and sheets, answering in the shapes of the published contract.
// A DEMO company's ledger and sheets are empty by default, as on the real DEMO.

type J = Record<string, unknown>;
interface Reply {
  status: number;
  body?: unknown;
  headers?: Record<string, string>;
}
type Err = (status: number, code: string, message: string, rid: string, extra?: J) => Reply;

export const R19_SCOPES = ["bank.transactions.read", "bank.reconcile", "attendance.read"];

export const R19_SCOPE_OF: Record<string, string[]> = {
  "GET /bank/accounts": ["bank.transactions.read"], "GET /bank/transactions": ["bank.transactions.read"], "GET /bank/transactions/{id}": ["bank.transactions.read"],
  "POST /bank/reconciliations/preview": ["bank.reconcile"], "POST /bank/reconciliations": ["bank.reconcile"], "POST /bank/allocations/{id}/reverse": ["bank.reconcile"],
  "GET /attendance/employees": ["attendance.read"], "GET /attendance/projects": ["attendance.read"], "GET /attendance/sheets": ["attendance.read"], "GET /attendance/sheets/{id}": ["attendance.read"],
};

export const R19_REQUIRED_KEY = ["POST /bank/reconciliations", "POST /bank/allocations/{id}/reverse"];

/** `/bank/transactions/7` → `/bank/transactions/{id}` and so on; other paths unchanged. */
export function r19Pattern(p: string, params: string[]): string {
  return p
    .replace(/^\/bank\/transactions\/(\d+)$/, (_m, id: string) => (params.push(id), "/bank/transactions/{id}"))
    .replace(/^\/bank\/allocations\/(\d+)\/reverse$/, (_m, id: string) => (params.push(id), "/bank/allocations/{id}/reverse"))
    .replace(/^\/attendance\/sheets\/(\d+)$/, (_m, id: string) => (params.push(id), "/attendance/sheets/{id}"));
}

export interface R19State {
  bank: boolean;
  attendance: boolean;
  /** The company has legal documents to accept: the bank POSTs answer 403 legal_pending, as on the web. */
  legalPending: boolean;
  transactions: J[];
  sheets: J[];
  defects: { staleWithoutPreview?: boolean; sheetsIgnoreMonth?: boolean; applyIgnoresToken?: boolean };
}

export function r19State(): R19State {
  return { bank: true, attendance: true, legalPending: false, transactions: [], sheets: [], defects: {} };
}

/** A synthetic booked credit. */
export function syntheticTransaction(id: number, date: string, amount = "100.00"): J {
  return { id, account: { id: 1, iban: "HR0000000000000000000" }, source: "statement", status: "BOOK", direction: "credit", amount, currency: "EUR", booking_date: date, reversal: false, reconciliation: { state: "unallocated", allocated: "0.00", remaining: amount, allocations: [] } };
}

/** A synthetic saved sheet. */
export function syntheticSheet(id: number, year: number, month: number): J {
  return { id, employee_id: 1, employee_name: "Example Employee", year, month, daily_hours: "8.00", signed: { worker: null, employer: null }, totals: { regular: "160.00", total: "160.00" }, days: [{ day: 1, date: `${year}-${String(month).padStart(2, "0")}-01`, status: "work", hours: { regular: "8.00", total: "8.00" } }] };
}

const TOKEN_SALT = "state";

/** The handler for the r19 routes, or undefined for any other route. */
export function handleR19(st: R19State, accessModel: string, key: string, params: string[], q: URLSearchParams, body: J, rid: string, err: Err): Reply | undefined {
  if (!(key in R19_SCOPE_OF)) return undefined;
  if (accessModel !== "company") return err(403, "forbidden", "Company-model keys only.", rid, { reason: "access_model" });
  const feature = key.includes("/attendance/") ? "attendance" : "bank";
  if (!st[feature]) return err(403, "feature_disabled", `The ${feature} feature is off for this company.`, rid, { feature });
  if (st.legalPending && key.startsWith("POST ")) return err(403, "legal_pending", "Legal documents must be accepted first.", rid);
  const id = Number(params[0]);
  const notFound = () => err(404, "not_found", "Not found.", rid);
  const evaluate = (allocations: J[]): J => {
    const rows = allocations.map((a, index) => {
      const problems: string[] = [];
      if (!st.transactions.some((t) => t.id === a.transaction_id)) problems.push("entry_not_found");
      problems.push("invoice_not_found");
      return { index, transaction_id: a.transaction_id, invoice_id: a.invoice_id, mode: a.mode, amount: a.amount, payment_id: null, ok: problems.length === 0, problems, effect: null, evidence: [] };
    });
    const token = Array.from(`${TOKEN_SALT}${st.transactions.length}${JSON.stringify(allocations)}`).reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7).toString(16).padStart(8, "0").repeat(8);
    return { ok: rows.every((r) => r.ok), token, allocations: rows, totals: { allocated: "0.00", new_payments: 0, links: 0, invoices: 0 } };
  };
  switch (key) {
    case "GET /bank/accounts":
      return { status: 200, body: { items: st.transactions.length ? [{ id: 1, iban: "HR0000000000000000000", currency: "EUR" }] : [] } };
    case "GET /bank/transactions": {
      let rows = [...st.transactions];
      if (q.get("direction")) rows = rows.filter((t) => t.direction === q.get("direction"));
      rows.sort((a, b) => String(a.booking_date).localeCompare(String(b.booking_date)) * (q.get("sort") === "date_asc" ? 1 : -1));
      const page = Number(q.get("page") ?? 1);
      const limit = Number(q.get("limit") ?? 50);
      return { status: 200, body: { items: rows.slice((page - 1) * limit, page * limit), page, limit, total: rows.length, has_more: rows.length > page * limit } };
    }
    case "GET /bank/transactions/{id}": {
      const t = st.transactions.find((x) => x.id === id);
      return t ? { status: 200, body: { ...t, match: { state: "none", remaining: t.amount, other_candidates: 0, blockers: [], candidates: [] } } } : notFound();
    }
    case "POST /bank/reconciliations/preview":
      return { status: 200, body: evaluate(body.allocations as J[]) };
    case "POST /bank/reconciliations": {
      const ev = evaluate(body.allocations as J[]);
      if (body.token !== ev.token && !st.defects.applyIgnoresToken) {
        return err(409, "conflict", "Something changed since your preview.", rid, { details: [{ field: "token", code: "stale", message: "the preview is no longer current" }], ...(st.defects.staleWithoutPreview ? {} : { preview: ev }) });
      }
      if (!ev.ok) {
        const details = (ev.allocations as J[]).flatMap((a) => (a.problems as string[]).map((code) => ({ field: `allocations[${String(a.index)}]`, code, message: code })));
        return err(422, "reconciliation_refused", "The reconciliation does not hold as requested; nothing was written.", rid, { details, preview: ev });
      }
      return { status: 201, body: { applied: [], invoices: [], payment_reports: null } };
    }
    case "POST /bank/allocations/{id}/reverse":
      return notFound();
    case "GET /attendance/employees":
      return { status: 200, body: { items: st.sheets.length ? [{ id: 1, full_name: "Example Employee", daily_hours: "8.00" }] : [] } };
    case "GET /attendance/projects":
      return { status: 200, body: { items: [] } };
    case "GET /attendance/sheets": {
      const year = Number(q.get("year") ?? new Date().getUTCFullYear());
      const month = q.get("month") && !st.defects.sheetsIgnoreMonth ? Number(q.get("month")) : undefined;
      const rows = st.sheets.filter((s) => (st.defects.sheetsIgnoreMonth || s.year === year) && (month === undefined || s.month === month));
      return { status: 200, body: { year, items: rows.map(({ days: _d, ...h }) => h) } };
    }
    case "GET /attendance/sheets/{id}": {
      const s = st.sheets.find((x) => x.id === id);
      return s ? { status: 200, body: s } : notFound();
    }
  }
  return undefined;
}
