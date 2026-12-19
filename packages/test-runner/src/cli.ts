#!/usr/bin/env node
// The Test Runner's command line: `npm run api:test -- [options]`. The API key comes from a saved Explorer
// connection (--connection, OS credential store), EASYINVOICE_API_KEY or a hidden interactive prompt, never from an
// argument. DEMO is the default; PROD needs --allow-prod-reads and then runs read-only tests only. The business
// suites write to DEMO only, with --allow-demo-writes. Exit codes: 0 passed, 1 failed or not verified, 2
// configuration error, 130 cancelled.

import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { ApiClient, CoreError, createConnection, loadSpecification, redactText, type ApiKey, type Environment, type OperationRegistry, type SpecificationType } from "@easyinvoice/api-core";
import { runTag } from "./context.ts";
import { runTests, type RunEvent } from "./engine.ts";
import { isWriteSuite, RUNNER_VERSION, SUITE_IDS, type SuiteId, type TestCaseResult } from "./model.ts";
import { exitCode, serializeReport } from "./report.ts";
import { isSuiteId, listSuites, SUITE_GROUPS } from "./suites/index.ts";

const here = path.dirname(fileURLToPath(import.meta.url));
export const DEFAULT_OPENAPI_DIR = path.resolve(here, "..", "..", "..", "openapi");

const HELP = `EasyInvoice API Test Runner ${RUNNER_VERSION}

Usage: npm run api:test -- [options]

Connection:
  --connection <name>   A connection saved in the API Explorer, with its key from the OS credential store
  --base-url <url>      Server address, e.g. https://your-easyinvoice-server.example (or EASYINVOICE_BASE_URL)
  --env <demo|prod>     Environment (default demo; or EASYINVOICE_ENVIRONMENT)
  --allow-prod-reads    Required for PROD: run the read-only tests there (nothing is ever written)
  --timeout <ms>        Per-request timeout (default 30000)
  --no-key              Run without an API key (only tests that need none can pass)

Tests:
  --suite <ids>         Suites to run, comma-separated or repeated. "all" (default): every read-only suite.
                        "business": every business workflow suite (creates data; DEMO only)
  --allow-demo-writes   Required for the business suites: they create contacts, items, invoices, payments,
                        stornos and credit/debit notes on DEMO (run-tagged; nothing is reset or deleted)
  --list-suites         List the suites and their tests, then exit
  --spec <type>         Specification: release (default) or preview (implemented operations only)
  --openapi-dir <dir>   Folder with the published specifications (default: this repository's openapi/)
  --candidate-spec <f>  Test against a local, unpublished candidate specification file (YAML or JSON) instead
                        (or EASYINVOICE_CANDIDATE_SPEC); reported as a candidate, never as the accepted contract

Output:
  --report <file>       Write the JSON report to this file (written also when the run is cancelled)
  --strict              Exit 1 also when a test was skipped
  --verbose             Show the checks of passing tests too
  --no-color            Plain output (also NO_COLOR=1)
  -h, --help            Show this help

API key: --connection (a key saved in the Explorer), EASYINVOICE_API_KEY, or typed when asked (hidden). Keys
are never accepted as arguments.
Exit codes: 0 every executed test passed; 1 a test failed, or nothing was verified (all skipped), or --strict
and a test was skipped; 2 configuration or start-up error; 130 cancelled (Ctrl+C; the partial report is written).
Suites: ${SUITE_IDS.join(", ")}.
`;

/** A connection saved by the API Explorer (provided by the Explorer's command-line entry). */
export interface SavedConnectionSource {
  open(name: string): Promise<{ readonly name: string; readonly baseUrl: string; readonly environment: Environment; readonly timeoutMs?: number; readonly apiKey: ApiKey | undefined }>;
}

export interface CliIo {
  readonly env: Readonly<Record<string, string | undefined>>;
  readonly stdout: { write(s: string): unknown; isTTY?: boolean };
  readonly stderr: { write(s: string): unknown };
  /** Asks for the key without echo; undefined when there is no terminal to ask on. */
  readonly promptKey?: () => Promise<string>;
  /** Called with an abort function so that Ctrl+C cancels the run. */
  readonly onInterrupt?: (cancel: () => void) => void;
  /** The Explorer's saved connections, for --connection. */
  readonly connections?: SavedConnectionSource;
}

class ConfigError extends Error {}

const KEY_LIKE = /inv_(demo|prod)_[a-z0-9]/i;

export function loadRegistry(dir: string, type: SpecificationType): OperationRegistry {
  const manifest = readFileSync(path.join(dir, "manifest.json"), "utf8");
  const file = type === "preview" ? "openapi-preview.json" : "openapi.json";
  return loadSpecification(readFileSync(path.join(dir, file), "utf8"), { type, manifest });
}

/** A local candidate specification file (YAML or JSON), loaded with its planned operations (never sent). */
export function loadCandidate(file: string): OperationRegistry {
  return loadSpecification(readFileSync(file, "utf8"), { type: "preview" });
}

export async function main(argv: readonly string[], io: CliIo): Promise<number> {
  const err = (s: string) => io.stderr.write(`${s}\n`);
  try {
    if (argv.some((a) => KEY_LIKE.test(a))) {
      throw new ConfigError("An API key was given as a command-line argument. Keys are never accepted there (they end up in shell history and process lists): set EASYINVOICE_API_KEY or type the key when asked.");
    }
    let values;
    try {
      values = parseArgs({
        args: [...argv],
        options: {
          connection: { type: "string" },
          "base-url": { type: "string" },
          "allow-demo-writes": { type: "boolean", default: false },
          "candidate-spec": { type: "string" },
          env: { type: "string" },
          "allow-prod-reads": { type: "boolean", default: false },
          timeout: { type: "string" },
          "no-key": { type: "boolean", default: false },
          suite: { type: "string", multiple: true },
          "list-suites": { type: "boolean", default: false },
          spec: { type: "string" },
          "openapi-dir": { type: "string" },
          report: { type: "string" },
          strict: { type: "boolean", default: false },
          verbose: { type: "boolean", default: false },
          "no-color": { type: "boolean", default: false },
          help: { type: "boolean", short: "h", default: false },
        },
        strict: true,
        allowPositionals: false,
      }).values;
    } catch (e) {
      throw new ConfigError(`${(e as Error).message} Run with --help for the options.`);
    }
    if (values.help) {
      io.stdout.write(HELP);
      return 0;
    }
    const color = !values["no-color"] && !io.env.NO_COLOR && io.stdout.isTTY === true;
    const paint = (code: string, s: string) => (color ? `\u001b[${code}m${s}\u001b[0m` : s);

    const candidateFile = values["candidate-spec"] ?? (io.env.EASYINVOICE_CANDIDATE_SPEC?.trim() || undefined);
    const spec = (candidateFile ? "preview" : values.spec ?? "release") as SpecificationType;
    if (candidateFile && values.spec) throw new ConfigError("--spec and --candidate-spec exclude each other.");
    if (spec !== "release" && spec !== "preview") throw new ConfigError(`Unknown --spec ${values.spec}: use release or preview.`);
    let registry: OperationRegistry;
    try {
      registry = candidateFile ? loadCandidate(candidateFile) : loadRegistry(values["openapi-dir"] ?? DEFAULT_OPENAPI_DIR, spec);
    } catch (e) {
      throw new ConfigError(`The specification could not be loaded: ${e instanceof CoreError ? e.message : (e as Error).message}`);
    }

    // A saved Explorer connection supplies server, environment and key.
    let saved: Awaited<ReturnType<SavedConnectionSource["open"]>> | undefined;
    if (values.connection !== undefined) {
      if (values["base-url"] || values.env || values["no-key"]) throw new ConfigError("--connection already names the server, environment and key: leave out --base-url, --env and --no-key.");
      if (!io.connections) throw new ConfigError("--connection needs the API Explorer's saved connections: run it as npm run api:test from the repository.");
      try {
        saved = await io.connections.open(values.connection);
      } catch (e) {
        throw new ConfigError(redactText((e as Error).message));
      }
      if (!saved.apiKey) throw new ConfigError(`The connection "${saved.name}" has no key saved on this device. Save it in the Explorer ("Remember API key on this device"), or use --base-url with EASYINVOICE_API_KEY.`);
    }
    const environment = (saved?.environment ?? values.env ?? io.env.EASYINVOICE_ENVIRONMENT ?? "demo").toLowerCase() as Environment;
    if (environment !== "demo" && environment !== "prod") throw new ConfigError(`Unknown environment ${environment}: use demo or prod.`);

    if (values["list-suites"]) {
      for (const s of listSuites(registry, environment)) {
        io.stdout.write(`${paint("1", s.id)}  ${s.title}${s.writes ? " (business: creates data, DEMO only, --allow-demo-writes)" : s.negative ? " (negative tests: DEMO only)" : ""}\n  ${s.description}\n`);
        for (const t of s.tests) io.stdout.write(`    ${t.id}  ${t.title}\n`);
        io.stdout.write("\n");
      }
      return 0;
    }

    const requested = (values.suite ?? []).flatMap((s) => s.split(",")).map((s) => s.trim().toLowerCase()).filter(Boolean);
    const unknown = requested.filter((s) => !(s in SUITE_GROUPS) && !isSuiteId(s));
    if (unknown.length > 0) throw new ConfigError(`Unknown suite(s): ${unknown.join(", ")}. Suites: ${SUITE_IDS.join(", ")}, or all, or business.`);
    const chosen = new Set<SuiteId>(requested.length === 0 ? SUITE_GROUPS.all : requested.flatMap((s) => (s === "all" || s === "business" ? SUITE_GROUPS[s] : [s as SuiteId])));
    const suites: SuiteId[] = SUITE_IDS.filter((id) => chosen.has(id));
    const writes = suites.some((id) => isWriteSuite(id));
    const allowDemoWrites = values["allow-demo-writes"] === true;
    if (writes && environment !== "demo") throw new ConfigError("The business suites create and change data: they never run against PROD. Nothing was sent.");
    if (writes && !allowDemoWrites) throw new ConfigError(`The business suites create data on DEMO (contacts, items, issued documents, payments). Confirm with --allow-demo-writes. Nothing was sent.`);
    if (allowDemoWrites && environment !== "demo") throw new ConfigError("--allow-demo-writes is for DEMO only.");

    const baseUrl = saved?.baseUrl ?? values["base-url"] ?? io.env.EASYINVOICE_BASE_URL;
    if (!baseUrl) throw new ConfigError("No server given: use --base-url <https://…> or set EASYINVOICE_BASE_URL.");
    const timeoutMs = values.timeout === undefined ? undefined : Number(values.timeout);
    if (timeoutMs !== undefined && (!Number.isInteger(timeoutMs) || timeoutMs < 1)) throw new ConfigError("--timeout must be a positive number of milliseconds.");
    const allowProdReads = values["allow-prod-reads"] === true;
    if (environment === "prod" && !allowProdReads) {
      throw new ConfigError("PROD selected without --allow-prod-reads. Automated tests never write to PROD, and even reads need this explicit opt-in. Nothing was sent.");
    }

    let key: string | ApiKey | undefined = saved?.apiKey;
    if (!saved && !values["no-key"]) {
      key = io.env.EASYINVOICE_API_KEY?.trim() || undefined;
      if (!key && io.promptKey) key = (await io.promptKey()).trim() || undefined;
      if (!key) throw new ConfigError("No API key: set EASYINVOICE_API_KEY, run in a terminal to type it, or pass --no-key to run only the tests that need none.");
    }
    let client: ApiClient;
    try {
      const t = timeoutMs ?? saved?.timeoutMs;
      const connection = createConnection({ name: saved?.name ?? "cli", baseUrl, environment, ...(t ? { timeoutMs: t } : {}) }, key);
      client = new ApiClient(connection, { registry });
    } catch (e) {
      throw new ConfigError(e instanceof CoreError ? e.message : "The connection could not be created.");
    }

    const controller = new AbortController();
    io.onInterrupt?.(() => {
      if (!controller.signal.aborted) err("\nCancelling: the active request is aborted and no further test runs…");
      controller.abort();
    });

    const out = (s: string) => io.stdout.write(`${s}\n`);
    const label = { PASS: paint("32", "PASS"), FAIL: paint("31", "FAIL"), SKIPPED: paint("33", "SKIP") };
    out(`EasyInvoice API Test Runner ${RUNNER_VERSION}`);
    out(`Server ${client.connection.profile.baseUrl} · ${environment.toUpperCase()}${environment === "prod" ? " (read-only, opt-in)" : ""} · key ${client.connection.apiKey ? client.connection.apiKey.hint : "not configured"}`);
    out(`Contract ${registry.contract.revision ?? "–"} (${candidateFile ? "CANDIDATE file, not published" : spec}) · suites: ${suites.join(", ")}`);
    const onEvent = (e: RunEvent) => {
      if (e.type === "suite-start") out(`\n${paint("1", e.title)}`);
      else if (e.type === "wait") out(paint("2", `  … waiting ${Math.ceil(e.ms / 1000)} s (${e.reason})`));
      else if (e.type === "test-end") out(resultLine(e.result, label, paint, values.verbose === true));
    };
    const tag = runTag();
    if (writes) out(paint("33", `Business suites: creating synthetic test data on DEMO, run tag ${tag} (in every external reference, SKU and name); nothing is reset or deleted afterwards.`));
    const { report } = await runTests({ client, suites, allowProdReads, allowDemoWrites, tag, contractSource: candidateFile ? "candidate" : "published", signal: controller.signal, onEvent });

    const s = report.summary;
    const outcomeText = { passed: paint("32", "PASSED"), failed: paint("31", "FAILED"), "not-verified": paint("33", "NOT VERIFIED (nothing passed)"), cancelled: paint("33", "CANCELLED (incomplete)") }[report.run.outcome];
    if (report.created.length > 0) {
      out(`\nCreated on DEMO (${report.created.length}):`);
      for (const c of report.created) out(`  ${c.type} ${c.id}${c.kind ? ` ${c.kind}` : ""}${c.number ? ` ${c.number}` : ""}${c.status ? ` (${c.status})` : ""}${c.externalRef ? ` ref ${c.externalRef}` : ""}${c.parentId ? ` on ${c.parentId}` : ""}`);
    }
    out(`\n${outcomeText}  ${s.passed} passed · ${s.failed} failed · ${s.skipped} skipped · ${s.total} tests · ${s.requestsSent} requests · ${(report.run.durationMs / 1000).toFixed(1)} s`);
    if (values.report) {
      const file = path.resolve(values.report);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, serializeReport(report), "utf8");
      out(`Report: ${file} (no credentials, response bodies or server messages; keep reports out of version control: reports/ is git-ignored)`);
    }
    return exitCode(report, values.strict === true);
  } catch (e) {
    if (e instanceof ConfigError) {
      err(`Error: ${redactText(e.message)}`);
      return 2;
    }
    err(`Error: ${redactText(e instanceof Error ? e.message : String(e))}`);
    return 2;
  }
}

function resultLine(r: TestCaseResult, label: Record<string, string>, paint: (c: string, s: string) => string, verbose: boolean): string {
  const time = r.durationMs ? paint("2", ` ${r.durationMs} ms`) : "";
  const lines = [`  ${label[r.status]}  ${r.title} ${paint("2", `[${r.id}]`)}${time}`];
  if (r.status !== "PASS") {
    lines.push(`        ${r.category ? `${r.category}: ` : ""}${r.reason ?? ""}`);
    if (r.status === "FAIL" && r.expected) lines.push(`        expected ${r.expected}; actual ${r.actual ?? "–"}${r.response?.requestId ? ` · request ${r.response.requestId}` : ""}`);
  } else if (verbose) {
    for (const c of r.checks) lines.push(paint("2", `        ✓ ${c}`));
  }
  return lines.join("\n");
}

/** Reads a line from the terminal without echoing it. */
function hiddenPrompt(question: string): Promise<string> {
  const stdin = process.stdin;
  process.stderr.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding("utf8");
  return new Promise((resolve, reject) => {
    let value = "";
    const done = () => {
      stdin.off("data", onData);
      stdin.setRawMode(false);
      stdin.pause();
      process.stderr.write("\n");
    };
    const onData = (chunk: string) => {
      for (const ch of chunk) {
        if (ch === "\r" || ch === "\n") {
          done();
          return resolve(value);
        }
        if (ch === "\u0003") {
          done();
          return reject(new ConfigError("Cancelled."));
        }
        if (ch === "\u007f" || ch === "\b") value = value.slice(0, -1);
        else if (ch >= " ") value += ch;
      }
    };
    stdin.on("data", onData);
  });
}

/** Runs the CLI in this process (terminal prompt, Ctrl+C) and sets the exit code. */
export async function runCli(argv: readonly string[], extra: Pick<CliIo, "connections"> = {}): Promise<void> {
  let interrupts = 0;
  const code = await main(argv, {
    env: process.env,
    stdout: process.stdout,
    stderr: process.stderr,
    ...(process.stdin.isTTY ? { promptKey: () => hiddenPrompt("EasyInvoice API key (input hidden): ") } : {}),
    onInterrupt: (cancel) =>
      process.on("SIGINT", () => {
        if (++interrupts > 1) process.exit(130);
        cancel();
      }),
    ...extra,
  });
  process.exitCode = code;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  await runCli(process.argv.slice(2));
}
