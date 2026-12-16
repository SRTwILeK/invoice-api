// Connection profiles: name, server URL, environment and timeout. They may be saved to a local file so they
// survive a restart. API keys are never written here: a key the developer chose to remember is kept in the
// operating system's credential store (credentials.ts); the profile records only that one exists (`keySaved`).

import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Environment } from "@easyinvoice/api-core";

export interface StoredProfile {
  readonly id: string;
  readonly name: string;
  readonly baseUrl: string;
  readonly environment: Environment;
  readonly timeoutMs: number;
  /** A key for this profile is saved in the credential store (a marker only; never the key). */
  readonly keySaved?: boolean;
}

export interface StoredState {
  readonly profiles: readonly StoredProfile[];
  readonly activeConnectionId: string | undefined;
}

/** The per-user data folder: `%APPDATA%`, `~/Library/Application Support` or `$XDG_CONFIG_HOME` / `~/.config`. */
export function defaultDataDir(): string {
  const home = os.homedir();
  if (process.platform === "win32") return path.join(process.env.APPDATA ?? path.join(home, "AppData", "Roaming"), "EasyInvoice API Explorer");
  if (process.platform === "darwin") return path.join(home, "Library", "Application Support", "EasyInvoice API Explorer");
  return path.join(process.env.XDG_CONFIG_HOME ?? path.join(home, ".config"), "easyinvoice-api-explorer");
}

export interface ProfileStore {
  readonly location: string | undefined;
  load(): StoredState;
  save(state: StoredState): void;
}

/** Profiles kept in memory only (`--no-persist`, and tests). */
export function memoryStore(initial: StoredState = { profiles: [], activeConnectionId: undefined }): ProfileStore {
  let state = initial;
  return {
    location: undefined,
    load: () => state,
    save: (s) => {
      state = s;
    },
  };
}

const ENVS = new Set(["demo", "prod"]);

/** Profiles in `<dataDir>/connections.json`. Only the listed fields are ever written. */
export function fileStore(dataDir: string): ProfileStore {
  const file = path.join(dataDir, "connections.json");
  return {
    location: file,
    load(): StoredState {
      let raw: unknown;
      try {
        raw = JSON.parse(readFileSync(file, "utf8"));
      } catch {
        return { profiles: [], activeConnectionId: undefined };
      }
      const o = (raw ?? {}) as { profiles?: unknown; activeConnectionId?: unknown };
      const profiles: StoredProfile[] = [];
      for (const p of Array.isArray(o.profiles) ? o.profiles : []) {
        const q = p as Record<string, unknown>;
        if (typeof q.id !== "string" || typeof q.name !== "string" || typeof q.baseUrl !== "string") continue;
        profiles.push({
          id: q.id,
          name: q.name,
          baseUrl: q.baseUrl,
          environment: typeof q.environment === "string" && ENVS.has(q.environment) ? (q.environment as Environment) : "demo",
          timeoutMs: typeof q.timeoutMs === "number" ? q.timeoutMs : 30_000,
          ...(q.keySaved === true ? { keySaved: true } : {}),
        });
      }
      const active = typeof o.activeConnectionId === "string" && profiles.some((p) => p.id === o.activeConnectionId) ? o.activeConnectionId : undefined;
      return { profiles, activeConnectionId: active };
    },
    save(state: StoredState): void {
      mkdirSync(dataDir, { recursive: true });
      const data = {
        version: 1,
        note: "EasyInvoice API Explorer connection profiles. API keys are never stored here; a remembered key is kept in the operating system's credential store.",
        activeConnectionId: state.activeConnectionId,
        profiles: state.profiles.map((p) => ({ id: p.id, name: p.name, baseUrl: p.baseUrl, environment: p.environment, timeoutMs: p.timeoutMs, ...(p.keySaved ? { keySaved: true } : {}) })),
      };
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, `${JSON.stringify(data, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
      renameSync(tmp, file);
    },
  };
}
