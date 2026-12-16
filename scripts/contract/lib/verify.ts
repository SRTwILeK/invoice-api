// Verification of a published `openapi/` folder, using only public files. Runs in public CI, which has no
// access to the private contract: it cannot repeat the export, but it can prove the files are consistent.

import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { isObject, walk, type JsonObject } from "./json.ts";
import { sha256Bytes, SPECIFICATION_FILES } from "./manifest.ts";
import { listOperations, scanSpecification, type PublicationConfig, type SpecificationType } from "./publish.ts";
import { parseYamlBoth } from "./serialize.ts";
import { validateOpenApi31 } from "./validate.ts";

export async function verifyPublishedFolder(dir: string, config: PublicationConfig): Promise<string[]> {
  const problems: string[] = [];
  const manifestFile = path.join(dir, "manifest.json");
  if (!existsSync(manifestFile)) return [`${manifestFile} is missing`];
  const manifest = JSON.parse(readFileSync(manifestFile, "utf8")) as JsonObject;
  const specs = Array.isArray(manifest.specifications) ? (manifest.specifications as JsonObject[]) : [];

  const docs: Partial<Record<SpecificationType, JsonObject>> = {};
  for (const type of ["release", "preview"] as const) {
    const names = SPECIFICATION_FILES[type];
    const yamlFile = path.join(dir, names.yaml);
    const jsonFile = path.join(dir, names.json);
    if (!existsSync(yamlFile) || !existsSync(jsonFile)) {
      problems.push(`${type}: ${names.yaml} or ${names.json} is missing`);
      continue;
    }
    const yamlText = readFileSync(yamlFile, "utf8");
    const jsonText = readFileSync(jsonFile, "utf8");
    const doc = JSON.parse(jsonText) as JsonObject;
    docs[type] = doc;

    const { yaml12, yaml11 } = parseYamlBoth(yamlText);
    if (!isDeepStrictEqual(yaml12, doc)) problems.push(`${type}: YAML (1.2 reading) and JSON differ`);
    if (!isDeepStrictEqual(yaml11, doc)) problems.push(`${type}: YAML (1.1 reading) and JSON differ`);

    const validation = await validateOpenApi31(doc);
    for (const p of validation.problems) problems.push(`${type}: ${p}`);
    for (const p of scanSpecification(doc)) problems.push(`${type}: ${p}`);

    for (const entry of walk(doc)) {
      const key = entry.parentKey;
      if (typeof key === "string" && config.removedExtensions.includes(key)) {
        problems.push(`${type}: backend-internal extension ${key} is present`);
      }
    }

    const info = isObject(doc.info) ? doc.info : {};
    const license = isObject(info.license) ? info.license : {};
    if (license.identifier !== config.specificationLicense.identifier) {
      problems.push(`${type}: info.license.identifier is ${JSON.stringify(license.identifier)}, expected ${config.specificationLicense.identifier}`);
    }

    const entry = specs.find((s) => s.type === type);
    const files = entry && isObject(entry.files) ? entry.files : {};
    const yamlSum = isObject(files.yaml) ? files.yaml.sha256 : undefined;
    const jsonSum = isObject(files.json) ? files.json.sha256 : undefined;
    if (yamlSum !== sha256Bytes(yamlText)) problems.push(`${type}: manifest checksum of ${names.yaml} does not match`);
    if (jsonSum !== sha256Bytes(jsonText)) problems.push(`${type}: manifest checksum of ${names.json} does not match`);

    const ops = listOperations(doc);
    const expect = (field: string, actual: number): void => {
      if (entry?.[field] !== actual) problems.push(`${type}: manifest ${field} is ${String(entry?.[field])}, the file has ${actual}`);
    };
    expect("operationCount", ops.length);
    expect("availableOperationCount", ops.filter((o) => o.status === "available").length);
    expect("plannedOperationCount", ops.filter((o) => o.status === "planned").length);
    expect("pathCount", isObject(doc.paths) ? Object.keys(doc.paths).length : 0);
    const schemas = isObject(doc.components) && isObject(doc.components.schemas) ? doc.components.schemas : {};
    expect("schemaCount", Object.keys(schemas).length);
  }

  const release = docs.release;
  const preview = docs.preview;
  if (release && preview) {
    const releaseOps = listOperations(release);
    for (const op of releaseOps) {
      if (op.status !== "available") problems.push(`release: ${op.method} ${op.path} has x-status ${String(op.status)}`);
    }
    const previewOps = listOperations(preview);
    const listed = Array.isArray(manifest.operations) ? (manifest.operations as JsonObject[]) : [];
    const key = (o: { method?: unknown; path?: unknown }): string => `${String(o.method)} ${String(o.path)}`;
    const releaseKeys = new Set(releaseOps.map(key));
    if (listed.length !== previewOps.length) problems.push(`manifest lists ${listed.length} operations, the preview has ${previewOps.length}`);
    for (const op of previewOps) {
      const m = listed.find((l) => key(l) === key(op));
      if (!m) {
        problems.push(`manifest does not list ${key(op)}`);
        continue;
      }
      if (m.status !== op.status) problems.push(`manifest status of ${key(op)} differs from the preview`);
      if (m.inReleaseSpecification !== releaseKeys.has(key(op))) problems.push(`manifest release flag of ${key(op)} is wrong`);
      if (m.released === true && (manifest.release as JsonObject | undefined)?.status !== "released") {
        problems.push(`manifest marks ${key(op)} released while the release status is not "released"`);
      }
    }
    for (const op of releaseOps) {
      if (!previewOps.some((p) => key(p) === key(op))) problems.push(`release operation ${key(op)} is missing from the preview`);
    }
    const releaseInfo = isObject(release.info) ? release.info : {};
    const previewInfo = isObject(preview.info) ? preview.info : {};
    const api = isObject(manifest.api) ? manifest.api : {};
    if (releaseInfo.version !== previewInfo.version || api.contractRevision !== previewInfo.version) {
      problems.push("release, preview and manifest name different contract revisions");
    }
  }
  const licenses = isObject(manifest.licenses) ? manifest.licenses : {};
  if (licenses.specification !== config.specificationLicense.identifier || licenses.documentation !== config.documentationLicense.identifier) {
    problems.push("manifest licences differ from the publication configuration");
  }
  return problems;
}
