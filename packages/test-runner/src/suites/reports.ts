// Informational reports (contract revision r14 and later): the sales summary, the VAT summary of a period and the
// aged receivables, and (r15 and later) the margin-scheme report of a period, read with documented parameters. Read-only; company-model keys only (another key is SKIPPED).
// Checks the envelope every report shares (informational: true, a notice, decimal numbers as strings) and the VAT
// period rules (one period, at most 366 days, none = the previous month). The figures themselves are the
// company's and are not asserted. Against a contract without these operations every test is SKIPPED.

import { Skip, type Exchange, type RunContext } from "../context.ts";
import { fail, skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "./common.ts";
import { accessModelRefusal, isObj, jsonOf, requireCompanyOperation, judgeRefusal, judgeWrite, requireOperation, responseOf, str, zagrebDate, type BodyCheck, type Obj } from "./business/support.ts";
import { contractRevision } from "./business/margin.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `reports.${id}`, title, run });

type ReportOp = "reportSales" | "reportVat" | "reportReceivables" | "reportMarginScheme";

/** The operation, its scope and a company-model key; otherwise SKIPPED. */
const requireReport = (ctx: RunContext, operationId: ReportOp) => requireCompanyOperation(ctx, operationId, "Reports");

/** Numbers that are not whole: the contract carries decimals as strings. */
function fractionalNumbers(value: unknown, path = "", out: string[] = []): string[] {
  if (typeof value === "number" && !Number.isInteger(value)) out.push(`${path || "/"} = ${value}`);
  else if (Array.isArray(value)) value.forEach((v, i) => fractionalNumbers(v, `${path}/${i}`, out));
  else if (isObj(value)) for (const [k, v] of Object.entries(value)) fractionalNumbers(v, `${path}/${k}`, out);
  return out;
}

/** The envelope every report shares. */
function envelope(j: Obj, report: string): BodyCheck {
  const problems: string[] = [];
  if (j.report !== report) problems.push(`report is ${str(j.report)}, expected ${report}.`);
  if (j.informational !== true) problems.push("informational is not true: every report is informational only.");
  if (typeof j.notice !== "string" || j.notice.trim() === "") problems.push("The report has no notice (the statement that it is informational).");
  if (typeof j.truncated !== "boolean") problems.push("truncated is not a boolean.");
  const fractions = fractionalNumbers(j);
  if (fractions.length) problems.push(`Decimal numbers must be strings; found ${fractions.slice(0, 3).join(", ")}${fractions.length > 3 ? ` (+${fractions.length - 3} more)` : ""}.`);
  return { problems, checks: [`report ${str(j.report)}, informational, notice present`, "no fractional JSON numbers"] };
}

function periodCheck(j: Obj, from: string | null, to: string | null): BodyCheck {
  const p = isObj(j.period) ? j.period : null;
  if (from === null) return p === null ? { problems: [], checks: ["period null"] } : { problems: [`period is ${JSON.stringify(j.period)}, expected null.`], checks: [] };
  if (!p || p.from !== from || p.to !== to) return { problems: [`period is ${JSON.stringify(j.period)}, expected ${from} – ${to}.`], checks: [] };
  return { problems: [], checks: [`period ${from} – ${to}`] };
}

const merge = (...c: BodyCheck[]): BodyCheck => ({ problems: c.flatMap((x) => x.problems), checks: c.flatMap((x) => x.checks) });

const pad = (n: number) => String(n).padStart(2, "0");
const lastDay = (y: number, m: number) => new Date(Date.UTC(y, m, 0)).getUTCDate();

/** The previous calendar month in the company's time zone. */
export function previousMonth(today = zagrebDate()): { month: string; from: string; to: string } {
  const [y, m] = today.split("-").map(Number) as [number, number];
  const py = m === 1 ? y - 1 : y;
  const pm = m === 1 ? 12 : m - 1;
  return { month: `${py}-${pad(pm)}`, from: `${py}-${pad(pm)}-01`, to: `${py}-${pad(pm)}-${pad(lastDay(py, pm))}` };
}

async function read(ctx: RunContext, operationId: ReportOp, key: string, query: Record<string, string>, report: string, expected: string, extra: (j: Obj) => BodyCheck = () => ({ problems: [], checks: [] })): Promise<CaseOutcome> {
  await requireReport(ctx, operationId);
  const ex = await ctx.request({ key, operationId, query });
  return accessModelRefusal(ex, expected) ?? judgeWrite(ex, { expected, statuses: [200], check: (j) => merge(envelope(j, report), extra(j)) });
}

async function refused(ctx: RunContext, key: string, query: Record<string, string>, expected: string): Promise<CaseOutcome> {
  await requireReport(ctx, "reportVat");
  const ex = await ctx.request({ key, operationId: "reportVat", query });
  return accessModelRefusal(ex, expected) ?? judgeRefusal(ex, { expected, statuses: [400], codes: ["validation_failed"] });
}

export const reportsSuite: SuiteDefinition = {
  id: "reports",
  title: "Informational reports",
  description: "Reads the sales, VAT and receivables reports (contract revision r14 and later; company-model keys only) and, where the contract has it (r15 and later), the margin-scheme report; checks the shared envelope (informational, notice, decimals as strings) and the VAT period rules: one period, at most 366 days, none = the previous month. Read-only; the figures are not asserted. Sends up to nine requests of the reports rate class.",
  negative: false,
  writes: false,
  plan: () => [
    t("sales", "GET /reports/sales: the default year and currency, informational", (ctx) => read(ctx, "reportSales", "rep:sales", {}, "sales", "200 Report sales: informational, notice, decimals as strings")),
    t("sales-all-years", "GET /reports/sales?year=all: over all years, no period", (ctx) => read(ctx, "reportSales", "rep:sales-all", { year: "all" }, "sales", "200 Report sales over all years: period null", (j) => periodCheck(j, null, null))),
    t("vat-month", "GET /reports/vat?month=…: the previous month's period", (ctx) => {
      const pm = previousMonth();
      return read(ctx, "reportVat", "rep:vat-month", { month: pm.month }, "vat", `200 Report vat: period ${pm.from} – ${pm.to}`, (j) => periodCheck(j, pm.from, pm.to));
    }),
    t("vat-default", "GET /reports/vat without a period: the previous month", (ctx) => {
      const pm = previousMonth();
      return read(ctx, "reportVat", "rep:vat-default", {}, "vat", `200 Report vat: no period given = the previous month (${pm.from} – ${pm.to})`, (j) => periodCheck(j, pm.from, pm.to));
    }),
    t("vat-quarter", "GET /reports/vat?quarter=YYYY-Q1: January to March", (ctx) => {
      const y = zagrebDate().slice(0, 4);
      return read(ctx, "reportVat", "rep:vat-quarter", { quarter: `${y}-Q1` }, "vat", `200 Report vat: period ${y}-01-01 – ${y}-03-31`, (j) => periodCheck(j, `${y}-01-01`, `${y}-03-31`));
    }),
    t("vat-two-periods", "GET /reports/vat with two periods is refused (400 validation_failed)", (ctx) => {
      const pm = previousMonth();
      return refused(ctx, "rep:vat-two", { month: pm.month, quarter: `${pm.month.slice(0, 4)}-Q1` }, "400 validation_failed: exactly one period");
    }),
    t("vat-too-long", "GET /reports/vat over more than 366 days is refused (400 validation_failed)", (ctx) => {
      const y = Number(zagrebDate().slice(0, 4)) - 2;
      return refused(ctx, "rep:vat-long", { from: `${y}-01-01`, to: `${y + 1}-01-03` }, "400 validation_failed: a period of at most 366 days");
    }),
    t("margin-scheme", "GET /reports/margin-scheme?month=…: the previous month's margin-scheme report (r15 and later; r18: also while the margin_scheme feature is off)", async (ctx) => {
      const pm = previousMonth();
      const expected = `200 Report margin_scheme: period ${pm.from} – ${pm.to}`;
      const outcome = await read(ctx, "reportMarginScheme", "rep:margin", { month: pm.month }, "margin_scheme", expected, (j) => periodCheck(j, pm.from, pm.to));
      // r18: no route is gated by margin_scheme; the report stays readable while the feature is off.
      const e = jsonOf(outcome.exchange)?.error;
      if (contractRevision(ctx) >= 18 && isObj(e) && e.code === "feature_disabled" && e.feature === "margin_scheme") {
        return fail("business-assertion", "403 feature_disabled naming margin_scheme: from contract revision r18 the margin report is readable while the margin_scheme feature is off.", { expected: `${expected} (r18: also while margin_scheme is off)`, actual: outcome.actual, exchange: outcome.exchange });
      }
      return outcome;
    }),
    t("receivables", "GET /reports/receivables?as_of=today: aged receivables at a point in time", (ctx) =>
      read(ctx, "reportReceivables", "rep:receivables", { as_of: zagrebDate() }, "receivables", "200 Report receivables: period null (a point in time), a currency", (j) =>
        merge(periodCheck(j, null, null), j.currency === null || typeof j.currency === "string" ? { problems: [], checks: [`currency ${str(j.currency) ?? "null (nothing to report)"}`] } : { problems: ["currency is neither a string nor null."], checks: [] }),
      ),
    ),
  ],
};
