import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { PublicationConfig, TextRules } from "../../scripts/contract/lib/publish.ts";
import { runExport, type ExportOutput } from "../../scripts/contract/lib/run.ts";

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
export const FIXTURES = path.join(ROOT, "tests", "fixtures", "contract");

export function fixtureSource(): string {
  return readFileSync(path.join(FIXTURES, "source.yaml"), "utf8");
}

export function fixtureConfig(): PublicationConfig {
  return JSON.parse(readFileSync(path.join(FIXTURES, "publication.config.json"), "utf8")) as PublicationConfig;
}

export function fixtureRules(): TextRules {
  return JSON.parse(readFileSync(path.join(FIXTURES, "public-text.json"), "utf8")) as TextRules;
}

export function exportFixture(overrides: { sourceText?: string; config?: PublicationConfig; rules?: TextRules } = {}): Promise<ExportOutput> {
  return runExport({
    sourceText: overrides.sourceText ?? fixtureSource(),
    config: overrides.config ?? fixtureConfig(),
    rules: overrides.rules ?? fixtureRules(),
    toolVersion: "0.0.0-test",
  });
}
