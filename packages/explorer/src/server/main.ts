#!/usr/bin/env node
// Starts the EasyInvoice API Explorer: `npm start` (or `node packages/explorer/src/server/main.ts`).

import { spawn } from "node:child_process";
import { parseArgs } from "node:util";
import { redactText } from "@easyinvoice/api-core";
import { systemCredentialStore, unavailableCredentialStore } from "./credentials.ts";
import { defaultDataDir } from "./profiles.ts";
import { startExplorer, VERSION, type ExplorerServer } from "./app.ts";

const DEFAULT_PORT = 4780;

const HELP = `EasyInvoice API Explorer ${VERSION}

Usage: npm start -- [options]

Options:
  --port <n>        Port on 127.0.0.1 (default ${DEFAULT_PORT}; 0 picks a free port)
  --ipv6            Listen on ::1 instead of 127.0.0.1
  --no-open         Do not open the browser
  --data-dir <dir>  Where connection profiles are saved (default: your user settings folder)
  --no-persist      Keep connection profiles in memory only (implies --no-keychain)
  --no-keychain     Never save API keys; every key is used for the current session only
  --candidate-spec <file>
                    Offer a local, unpublished candidate specification (YAML or JSON) to the Test Runner
                    (or EASYINVOICE_CANDIDATE_SPEC); it is reported as a candidate, never as the contract
  -h, --help        Show this help

The Explorer listens on your computer only. An API key is kept in memory for the session, or, when you choose
"Remember API key on this device", in the operating system's credential store (macOS Keychain, Windows
Credential Manager or a Linux Secret Service). It is never written to a file, the browser, logs or history.
Environment: EASYINVOICE_EXPLORER_PORT, EASYINVOICE_EXPLORER_DATA_DIR, EASYINVOICE_EXPLORER_NO_OPEN=1.
`;

function fail(message: string): never {
  process.stderr.write(`\n  ${message}\n\n`);
  process.exit(1);
}

let args;
try {
  args = parseArgs({
    options: {
      port: { type: "string" },
      ipv6: { type: "boolean", default: false },
      "no-open": { type: "boolean", default: false },
      "data-dir": { type: "string" },
      "no-persist": { type: "boolean", default: false },
      "no-keychain": { type: "boolean", default: false },
      "candidate-spec": { type: "string" },
      help: { type: "boolean", short: "h", default: false },
    },
    strict: true,
  }).values;
} catch (e) {
  fail(`${(e as Error).message}\n  Run with --help for the options.`);
}
if (args.help) {
  process.stdout.write(HELP);
  process.exit(0);
}

const portText = args.port ?? process.env.EASYINVOICE_EXPLORER_PORT ?? String(DEFAULT_PORT);
const port = Number(portText);
if (!Number.isInteger(port) || port < 0 || port > 65535) fail(`Invalid port "${portText}": use a number from 0 to 65535.`);
const persist = !args["no-persist"];
const dataDir = args["data-dir"] ?? process.env.EASYINVOICE_EXPLORER_DATA_DIR ?? defaultDataDir();
const host = args.ipv6 ? "::1" : "127.0.0.1";
// Without saved profiles a saved key could never be found again, so --no-persist also turns saving keys off.
const keychain = persist && !args["no-keychain"];
const candidateSpec = args["candidate-spec"] ?? (process.env.EASYINVOICE_CANDIDATE_SPEC?.trim() || undefined);
const credentials = keychain ? systemCredentialStore() : unavailableCredentialStore(persist ? "Saving keys is turned off (--no-keychain)." : "Saving keys is turned off (--no-persist).");

let explorer: ExplorerServer;
try {
  explorer = await startExplorer({ port, host, persist, dataDir, credentials, ...(candidateSpec ? { candidateSpec } : {}), log: (line) => process.stderr.write(`[explorer] ${line}\n`) });
} catch (e) {
  const err = e as NodeJS.ErrnoException;
  if (err.code === "EADDRINUSE") {
    fail(`Port ${port} on ${host} is already in use. Another Explorer may already be running: open http://${host === "::1" ? "[::1]" : host}:${port}/\n  Or start on another port:  npm start -- --port ${port + 1}   (or --port 0 for any free port)`);
  }
  if (err.code === "EACCES") fail(`Not allowed to listen on port ${port}. Choose a port above 1024: npm start -- --port ${DEFAULT_PORT}`);
  if (err.code === "EADDRNOTAVAIL") fail(`The loopback address ${host} is not available on this computer.${host === "::1" ? " Start without --ipv6." : ""}`);
  fail(`The Explorer could not start: ${redactText(err.message)}`);
}

function apiKeyLine(): string {
  const status = explorer.session.credentialStatus;
  if (status.available) return `session only, or saved in the ${status.name} when you choose to remember a key`;
  return `session only (${status.reason ?? "saving keys is not available"})`;
}

process.stdout.write(
  [
    "",
    `  EasyInvoice API Explorer ${VERSION}`,
    "",
    `  Open:         ${explorer.url}`,
    `  Listening on: ${host} (this computer only)`,
    `  Profiles:     ${persist ? dataDir : "in memory only (--no-persist)"}`,
    `  API keys:     ${apiKeyLine()}`,
    "",
    "  Press Ctrl+C to stop.",
    "",
  ].join("\n") + "\n",
);

if (!args["no-open"] && process.env.EASYINVOICE_EXPLORER_NO_OPEN !== "1" && !process.env.CI) openBrowser(explorer.url);

let stopping = false;
async function stop(signal: string): Promise<void> {
  if (stopping) return;
  stopping = true;
  process.stdout.write(`\n  ${signal} received: stopping the Explorer. Session keys and history are discarded; saved keys stay in the credential store.\n`);
  const timer = setTimeout(() => process.exit(0), 3000);
  timer.unref();
  await explorer.close();
  process.exit(0);
}
process.on("SIGINT", () => void stop("SIGINT"));
process.on("SIGTERM", () => void stop("SIGTERM"));
if (process.platform === "win32") process.on("SIGBREAK", () => void stop("SIGBREAK"));

/** Opens the default browser without a shell; failure is not an error (the URL is printed). */
function openBrowser(url: string): void {
  const [command, argv] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32"
        ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
        : ["xdg-open", [url]];
  try {
    const child = spawn(command, argv, { stdio: "ignore", detached: true, shell: false });
    child.on("error", () => process.stdout.write(`  (Could not open a browser automatically; open ${url} yourself.)\n`));
    child.unref();
  } catch {
    process.stdout.write(`  (Could not open a browser automatically; open ${url} yourself.)\n`);
  }
}
