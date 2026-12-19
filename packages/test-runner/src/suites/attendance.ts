// Attendance reads (contract revision r19 and later; scope attendance.read, feature `attendance`, company-model keys
// only). The employees, the projects, the saved monthly sheets of a year (default: the current year; optionally one
// month) and one sheet with its days. Read-only. A DEMO company has no attendance data unless someone entered it in
// the web application: then the single-sheet read is SKIPPED as a missing prerequisite, never passed.

import { Skip, type Exchange, type RunContext } from "../context.ts";
import { skip, type CaseOutcome, type SuiteDefinition, type TestCase } from "./common.ts";
import { accessModelRefusal, isObj, jsonOf, judgeRefusal, judgeWrite, requireCompanyOperation, responseOf, zagrebDate, type BodyCheck, type Obj } from "./business/support.ts";
import { UNKNOWN_ID } from "./bank.ts";

const t = (id: string, title: string, run: (ctx: RunContext) => Promise<CaseOutcome>): TestCase => ({ id: `attendance.${id}`, title, run });
const WHAT = "Attendance reads";
const items = (j: Obj): Obj[] => (Array.isArray(j.items) ? j.items.filter(isObj) : []);

function judgeRead(ex: Exchange, expected: string, check?: (j: Obj) => BodyCheck): CaseOutcome {
  return accessModelRefusal(ex, expected) ?? judgeWrite(ex, { expected, statuses: [200], check });
}

function sheets(ctx: RunContext): Promise<Exchange> {
  return ctx.request({ key: "att:sheets", operationId: "attendanceSheets" });
}

/** Every sheet of the list belongs to `year` (and `month`, when given). */
function sheetPeriod(j: Obj, year: number, month?: number): BodyCheck {
  const rows = items(j);
  const problems: string[] = [];
  if (j.year !== year) problems.push(`year is ${String(j.year)}, expected ${year}.`);
  const off = rows.filter((r) => r.year !== year || (month !== undefined && r.month !== month)).length;
  if (off > 0) problems.push(`${off} sheet(s) outside ${year}${month !== undefined ? `-${String(month).padStart(2, "0")}` : ""}.`);
  return { problems, checks: [`year ${year}${month !== undefined ? `, month ${month}` : ""}: ${rows.length} sheet(s)`] };
}

export const attendanceSuite: SuiteDefinition = {
  id: "attendance",
  title: "Attendance (read)",
  description: "Reads the attendance module (contract revision r19 and later; company-model keys only): employees, projects, the saved sheets of the current year and of one month, one sheet with its days, and an unknown sheet (404). Read-only. Without attendance data the single-sheet read is SKIPPED.",
  negative: false,
  writes: false,
  plan: () => [
    t("employees", "GET /attendance/employees: the employees, name-sorted", async (ctx) => {
      await requireCompanyOperation(ctx, "attendanceEmployees", WHAT);
      const ex = await ctx.request({ key: "att:employees", operationId: "attendanceEmployees" });
      return judgeRead(ex, "200 AttendanceEmployeeList", (j) => ({ problems: [], checks: [`${items(j).length} employee(s)`] }));
    }),
    t("projects", "GET /attendance/projects: the projects a working day may be tagged with", async (ctx) => {
      await requireCompanyOperation(ctx, "attendanceProjects", WHAT);
      const ex = await ctx.request({ key: "att:projects", operationId: "attendanceProjects" });
      return judgeRead(ex, "200 AttendanceProjectList", (j) => ({ problems: [], checks: [`${items(j).length} project(s)`] }));
    }),
    t("sheets-default", "GET /attendance/sheets without a year: the current year", async (ctx) => {
      await requireCompanyOperation(ctx, "attendanceSheets", WHAT);
      const year = Number(zagrebDate().slice(0, 4));
      return judgeRead(await sheets(ctx), `200 AttendanceSheetList: no year given = the current year (${year})`, (j) => sheetPeriod(j, year));
    }),
    t("sheets-month", "GET /attendance/sheets?year=…&month=1: only January's sheets", async (ctx) => {
      await requireCompanyOperation(ctx, "attendanceSheets", WHAT);
      const year = Number(zagrebDate().slice(0, 4));
      const ex = await ctx.request({ key: "att:sheets-month", operationId: "attendanceSheets", query: { year: String(year), month: "1" } });
      const outcome = judgeRead(ex, `200 AttendanceSheetList: year ${year}, month 1 only`, (j) => sheetPeriod(j, year, 1));
      // Without any sheet this year an empty answer does not prove the filter.
      const all = jsonOf(await sheets(ctx));
      return outcome.status === "PASS" && (!all || items(all).length === 0)
        ? skip("missing-prerequisite", "No saved attendance sheet this year, so the month filter could not be checked.", { expected: outcome.expected, actual: outcome.actual, exchange: ex })
        : outcome;
    }),
    t("sheet", "GET /attendance/sheets/{id}: one saved sheet with its days", async (ctx) => {
      await requireCompanyOperation(ctx, "attendanceSheetGet", WHAT);
      const first = jsonOf(await sheets(ctx));
      const id = first ? items(first)[0]?.id : undefined;
      if (typeof id !== "number") return skip("missing-prerequisite", "No saved attendance sheet this year (sheets are saved in the web application; a DEMO company usually has none).");
      const ex = await ctx.request({ key: "att:sheet", operationId: "attendanceSheetGet", pathParams: { id: String(id) }, hiddenPathParams: ["id"] });
      return judgeRead(ex, "200 AttendanceSheet with its days", (j) => {
        const problems: string[] = [];
        if (j.id !== id) problems.push(`id is ${String(j.id)}, expected ${id}.`);
        if (!Array.isArray(j.days)) problems.push("the sheet has no `days`.");
        return { problems, checks: [`${Array.isArray(j.days) ? j.days.length : 0} day(s)`] };
      });
    }),
    t("sheet-unknown", "GET /attendance/sheets/{unknown id}: 404 not_found", async (ctx) => {
      await requireCompanyOperation(ctx, "attendanceSheetGet", WHAT);
      if (responseOf(await sheets(ctx))?.status !== 200) {
        throw new Skip("not-verifiable", "GET /attendance/sheets did not answer 200, so a 404 here could not be told apart from a missing route.");
      }
      const ex = await ctx.request({ key: "att:sheet-unknown", operationId: "attendanceSheetGet", pathParams: { id: String(UNKNOWN_ID) } });
      return judgeRefusal(ex, { expected: "404 not_found", statuses: [404], codes: ["not_found"] });
    }),
  ],
};
