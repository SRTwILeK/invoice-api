// Loads the publication configuration and the public text rules of this repository.

import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PublicationConfig, TextRules } from "./lib/publish.ts";

export const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

export const CONFIG_FILE = path.join(REPOSITORY_ROOT, "scripts", "contract", "publication.config.json");
export const TEXT_RULES_FILE = path.join(REPOSITORY_ROOT, "scripts", "contract", "public-text.json");

export function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, "utf8")) as T;
}

export function toolVersion(): string {
  const pkg = readJson<{ version: string }>(path.join(REPOSITORY_ROOT, "package.json"));
  return pkg.version;
}

export function loadPublicationSettings(
  configFile: string = CONFIG_FILE,
  rulesFile: string = TEXT_RULES_FILE,
): { config: PublicationConfig; rules: TextRules; toolVersion: string } {
  const config = readJson<PublicationConfig & { $comment?: string }>(configFile);
  delete config.$comment;
  const rules = readJson<TextRules & { $comment?: string }>(rulesFile);
  return { config, rules: { texts: rules.texts }, toolVersion: toolVersion() };
}
