// The suite catalog, in run order: suites that send the shared prerequisites first, then the business workflow
// suites (DEMO writes, explicit selection only), contract validation last (it checks every response the run received).

import type { Environment, OperationRegistry } from "@easyinvoice/api-core";
import { READ_SUITE_IDS, SUITE_IDS, WRITE_SUITE_IDS, type SuiteId, type SuiteInfo } from "../model.ts";
import { attendanceSuite } from "./attendance.ts";
import { authenticationSuite } from "./authentication.ts";
import { bankReconcileSuite, bankSuite } from "./bank.ts";
import { externalRefsSuite } from "./business/external-refs.ts";
import { idempotencySuite } from "./business/idempotency.ts";
import { issuingSuite } from "./business/issuing.ts";
import { marginSuite } from "./business/margin.ts";
import { masterDataSuite } from "./business/master-data.ts";
import { operationsSuite } from "./business/operations.ts";
import { paymentsSuite } from "./business/payments.ts";
import { permissionsSuite } from "./business/permissions.ts";
import { recoverySuite } from "./business/recovery.ts";
import { reversalsSuite } from "./business/reversals.ts";
import { advancesSuite } from "./business/advances.ts";
import { simulationSuite } from "./business/simulation.ts";
import { writeIsolationSuite } from "./business/write-isolation.ts";
import { capabilitiesSuite } from "./capabilities.ts";
import type { SuiteDefinition } from "./common.ts";
import { connectionSuite } from "./connection.ts";
import { contractSuite } from "./contract.ts";
import { environmentSuite } from "./environment.ts";
import { reportsSuite } from "./reports.ts";
import { smokeSuite } from "./smoke.ts";

const BY_ID: Readonly<Record<SuiteId, SuiteDefinition>> = {
  connection: connectionSuite,
  authentication: authenticationSuite,
  capabilities: capabilitiesSuite,
  environment: environmentSuite,
  smoke: smokeSuite,
  reports: reportsSuite,
  bank: bankSuite,
  attendance: attendanceSuite,
  "master-data": masterDataSuite,
  issuing: issuingSuite,
  idempotency: idempotencySuite,
  "external-refs": externalRefsSuite,
  payments: paymentsSuite,
  reversals: reversalsSuite,
  advances: advancesSuite,
  margin: marginSuite,
  simulation: simulationSuite,
  operations: operationsSuite,
  recovery: recoverySuite,
  "bank-reconcile": bankReconcileSuite,
  permissions: permissionsSuite,
  "write-isolation": writeIsolationSuite,
  contract: contractSuite,
};

export const SUITES: readonly SuiteDefinition[] = SUITE_IDS.map((id) => BY_ID[id]);

export function isSuiteId(value: string): value is SuiteId {
  return (SUITE_IDS as readonly string[]).includes(value);
}

/**
 * Selection words of the CLI: `all` = every read-only suite plus contract validation (never a write suite);
 * `business` = every business workflow suite (plus contract validation of their responses).
 */
export const SUITE_GROUPS: Readonly<{ all: readonly SuiteId[]; business: readonly SuiteId[] }> = {
  all: [...READ_SUITE_IDS, "contract"],
  business: [...WRITE_SUITE_IDS, "contract"],
};

/** The suites and their tests for a specification and environment (the smoke suite follows the specification). */
export function listSuites(registry: OperationRegistry, environment: Environment = "demo"): SuiteInfo[] {
  return SUITES.map((s) => ({
    id: s.id,
    title: s.title,
    description: s.description,
    negative: s.negative,
    writes: s.writes,
    tests: s.plan({ registry, environment }).map((t) => ({ id: t.id, title: t.title })),
  }));
}
