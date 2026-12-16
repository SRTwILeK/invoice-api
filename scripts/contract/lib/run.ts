// One export run in memory: source text -> the five public files. No file writes, no git, no clock.

import { isDeepStrictEqual } from "node:util";
import { isObject, deepFreeze, type JsonObject } from "./json.ts";
import { buildManifest, SPECIFICATION_FILES } from "./manifest.ts";
import { publish, sha256, PublicationError, type PublicationConfig, type PublishResult, type TextRules } from "./publish.ts";
import { parseSourceYaml, parseYamlBoth, toJson, toYaml } from "./serialize.ts";
import { validateOpenApi31 } from "./validate.ts";

export interface ExportInput {
  sourceText: string;
  config: PublicationConfig;
  rules: TextRules;
  toolVersion: string;
}

export interface ExportOutput {
  /** File name (relative to the output folder) -> content. */
  files: Record<string, string>;
  result: PublishResult;
  manifest: JsonObject;
}

export const OUTPUT_FILES = [
  SPECIFICATION_FILES.release.yaml,
  SPECIFICATION_FILES.release.json,
  SPECIFICATION_FILES.preview.yaml,
  SPECIFICATION_FILES.preview.json,
  "manifest.json",
] as const;

export async function runExport(input: ExportInput): Promise<ExportOutput> {
  const parsed = parseSourceYaml(input.sourceText);
  if (!isObject(parsed)) throw new PublicationError(["the source is not a YAML mapping"]);
  // The transform must never modify its input; freezing makes any attempt fail loudly.
  const source = deepFreeze(parsed);

  const result = publish(source, input.config, input.rules);

  const files: Record<string, string> = {};
  const problems: string[] = [];
  const serialized = {
    release: { yaml: toYaml(result.release), json: toJson(result.release) },
    preview: { yaml: toYaml(result.preview), json: toJson(result.preview) },
  };
  for (const type of ["release", "preview"] as const) {
    const doc = type === "release" ? result.release : result.preview;
    const { yaml, json } = serialized[type];

    // The YAML and JSON files must carry the same document, for YAML 1.1 and 1.2 readers alike.
    const { yaml12, yaml11 } = parseYamlBoth(yaml);
    const fromJson = JSON.parse(json) as unknown;
    if (!isDeepStrictEqual(yaml12, fromJson)) problems.push(`${type}: YAML (1.2) and JSON differ`);
    if (!isDeepStrictEqual(yaml11, fromJson)) problems.push(`${type}: YAML (1.1) and JSON differ`);
    if (!isDeepStrictEqual(fromJson, doc)) problems.push(`${type}: JSON does not round-trip`);

    const validation = await validateOpenApi31(doc);
    for (const p of validation.problems) problems.push(`${type}: ${p}`);

    files[SPECIFICATION_FILES[type].yaml] = yaml;
    files[SPECIFICATION_FILES[type].json] = json;
  }
  if (problems.length > 0) throw new PublicationError(problems);

  const manifest = buildManifest({
    config: input.config,
    sourceSha256: sha256(input.sourceText),
    toolVersion: input.toolVersion,
    release: result.release,
    preview: result.preview,
    files: serialized,
    operations: result.operations,
  });
  files["manifest.json"] = toJson(manifest);
  return { files, result, manifest };
}
