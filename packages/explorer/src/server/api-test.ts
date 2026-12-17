#!/usr/bin/env node
// The command-line Test Runner with the API Explorer's saved connections (`npm run api:test -- --connection <name>`):
// the same CLI, plus a resolver that opens a saved connection with its key from the OS credential store, through
// the Explorer's own Session (bound to the profile, server and environment). The key never leaves memory as text.
// Without --connection it is the plain CLI. The Test Runner itself does not depend on the Explorer.

import { runCli, type SavedConnectionSource } from "@easyinvoice/api-test-runner/cli";
import { systemCredentialStore } from "./credentials.ts";
import { defaultDataDir, fileStore } from "./profiles.ts";
import { Session } from "./session.ts";
import { loadPublishedSpecs } from "./specs.ts";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");

/** Saved connections from an Explorer data folder (default: the Explorer's own). */
export function explorerConnections(dataDir: string = process.env.EASYINVOICE_EXPLORER_DATA_DIR ?? defaultDataDir(), credentials = systemCredentialStore()): SavedConnectionSource {
  return {
    async open(name) {
      const specs = loadPublishedSpecs(path.join(REPOSITORY_ROOT, "openapi"));
      const session = new Session({ store: fileStore(dataDir), specs: { release: specs.release, preview: specs.preview }, credentials });
      const status = await session.initCredentials();
      const { profile, apiKey } = await session.savedConnection(name);
      if (!apiKey && !status.available) throw new Error(`The connection "${profile.name}" was found, but the credential store is unavailable (${status.reason ?? "unknown reason"}).`);
      return { name: profile.name, baseUrl: profile.baseUrl, environment: profile.environment, timeoutMs: profile.timeoutMs, apiKey };
    },
  };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  const argv = process.argv.slice(2);
  await runCli(argv, argv.some((a) => a === "--connection" || a.startsWith("--connection=")) ? { connections: explorerConnections() } : {});
}
