// Public interface of the EasyInvoice API Test Runner, used by its CLI and by the API Explorer.

export { runTests, type RunEvent, type RunOptions, type RunResult } from "./engine.ts";
export { listSuites, isSuiteId, SUITES, SUITE_GROUPS } from "./suites/index.ts";
export { runTag } from "./context.ts";
export { buildReport, countResults, exitCode, runOutcome, serializeReport, summarizeExchange } from "./report.ts";
export { RequestPacer, DEFAULT_RATE_PER_MINUTE } from "./pacer.ts";
export { REJECTION_NOTE } from "./suites/authentication.ts";
export {
  REPORT_SCHEMA_VERSION,
  REPORT_TYPE,
  RUNNER_VERSION,
  READ_SUITE_IDS,
  SUITE_IDS,
  WRITE_SUITE_IDS,
  isWriteSuite,
  type Counts,
  type CreatedResource,
  type Replay,
  type RequestSummary,
  type ResponseSummary,
  type ResultCategory,
  type RunOutcome,
  type SuiteId,
  type SuiteInfo,
  type TestCaseResult,
  type TestReport,
  type TestStatus,
  type Verification,
} from "./model.ts";
