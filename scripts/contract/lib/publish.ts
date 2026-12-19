// The publication transform: backend contract (parsed) -> public release and preview specifications.
//
// Pure: no file system, no network, no clock. The same input and configuration always give the same output.
// The input object is never modified.

import { createHash } from "node:crypto";
import { findMatches, displayMatch, SPECIFICATION_PATTERNS, type PatternMatch } from "../../lib/patterns.ts";
import { deepClone, isObject, pointerOf, resolvePointer, walk, type Json, type JsonObject } from "./json.ts";

export const HTTP_METHODS = ["get", "put", "post", "delete", "options", "head", "patch", "trace"] as const;
export const OPERATION_STATUSES = ["available", "planned"] as const;
export type OperationStatus = (typeof OPERATION_STATUSES)[number];
export type SpecificationType = "release" | "preview";

export interface PublicationConfig {
  /** D11: the one place the public documentation URL is configured. */
  documentationBaseUrl: string;
  /** D08: licence of the published specification. */
  specificationLicense: { name: string; identifier: string };
  /** D08: licence of the public developer documentation (named in the specification, not applied to it). */
  documentationLicense: { name: string; identifier: string; url: string };
  /** D09: "candidate" until the owner accepts the export, then "released" (deployment is never implied). */
  releaseStatus: "candidate" | "released";
  /** Vendor extensions published unchanged. */
  publicExtensions: string[];
  /** Backend-internal vendor extensions removed with their whole value (D10). */
  removedExtensions: string[];
  /** Per-specification `info.summary`. */
  summaries: Record<SpecificationType, string>;
}

export interface TextRule {
  /** SHA-256 (hex) of the exact source text this rule was reviewed against. */
  sourceSha256: string;
  /** The public replacement; `null` removes the text. `{documentationBaseUrl}` is substituted. */
  text: string | null;
}

export interface TextRules {
  texts: Record<string, TextRule>;
}

export interface OperationInfo {
  operationId: string;
  method: string;
  path: string;
  status: OperationStatus;
}

export interface PublishResult {
  release: JsonObject;
  preview: JsonObject;
  operations: OperationInfo[];
  report: {
    removedExtensions: Record<string, number>;
    rewrittenTexts: number;
    removedTexts: number;
    releaseRemovedPaths: string[];
    releaseRemovedComponents: string[];
    releaseRemovedTags: string[];
  };
}

export class PublicationError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`The contract cannot be published:\n  - ${problems.join("\n  - ")}`);
    this.name = "PublicationError";
    this.problems = problems;
  }
}

export function sha256(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

const TEXT_KEYS = new Set(["description", "summary"]);
/** Keys whose children are names chosen by the API, not keywords: an `x-` child there is not an extension. */
const NAME_MAP_KEYS = new Set(["properties", "patternProperties", "$defs"]);

function isExtensionKey(path: (string | number)[]): boolean {
  const key = path[path.length - 1];
  const parent = path[path.length - 2];
  return typeof key === "string" && key.startsWith("x-") && !(typeof parent === "string" && NAME_MAP_KEYS.has(parent));
}

function isTextPath(path: (string | number)[]): boolean {
  const key = path[path.length - 1];
  const parent = path[path.length - 2];
  return typeof key === "string" && TEXT_KEYS.has(key) && !(typeof parent === "string" && NAME_MAP_KEYS.has(parent));
}

function describeMatches(matches: PatternMatch[]): string {
  return matches.map((m) => `${m.pattern.id} "${displayMatch(m)}"`).join(", ");
}

function deleteAt(root: JsonObject, path: (string | number)[]): void {
  const parent = resolvePointer(root, pointerOf(path.slice(0, -1)));
  const key = path[path.length - 1];
  if (isObject(parent) && typeof key === "string") delete parent[key];
}

function setAt(root: JsonObject, path: (string | number)[], value: Json): void {
  const parent = resolvePointer(root, pointerOf(path.slice(0, -1)));
  const key = path[path.length - 1];
  if (isObject(parent) && typeof key === "string") parent[key] = value;
}

export function listOperations(doc: JsonObject): OperationInfo[] {
  const ops: OperationInfo[] = [];
  const paths = isObject(doc.paths) ? doc.paths : {};
  for (const [path, item] of Object.entries(paths)) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (!isObject(op)) continue;
      const status = op["x-status"];
      ops.push({
        operationId: typeof op.operationId === "string" ? op.operationId : "",
        method: method.toUpperCase(),
        path,
        status: status as OperationStatus,
      });
    }
  }
  return ops;
}

/** Every local `$ref` target in `value`. External references are reported as problems by `checkRefs`. */
function collectRefs(value: Json): string[] {
  const refs: string[] = [];
  for (const entry of walk(value)) {
    if (entry.parentKey === "$ref" && typeof entry.value === "string") refs.push(entry.value);
  }
  return refs;
}

/** Problems with `$ref`s: non-local references and references that do not resolve. */
export function checkRefs(doc: JsonObject): string[] {
  const problems: string[] = [];
  for (const entry of walk(doc)) {
    if (entry.parentKey !== "$ref" || typeof entry.value !== "string") continue;
    const ref = entry.value;
    const where = pointerOf(entry.path);
    if (!ref.startsWith("#")) {
      problems.push(`${where}: external $ref "${ref}" is not allowed in a public specification`);
    } else if (resolvePointer(doc, decodeURIComponent(ref.slice(1))) === undefined) {
      problems.push(`${where}: $ref "${ref}" does not resolve`);
    }
  }
  return problems;
}

/** Problems with content: every string and every key of the document against the specification patterns. */
export function scanSpecification(doc: JsonObject): string[] {
  const problems: string[] = [];
  for (const entry of walk(doc)) {
    const key = entry.parentKey;
    if (typeof key === "string") {
      const keyMatches = findMatches(key, SPECIFICATION_PATTERNS);
      if (keyMatches.length > 0) problems.push(`${pointerOf(entry.path)}: key contains ${describeMatches(keyMatches)}`);
    }
    if (typeof entry.value === "string") {
      const matches = findMatches(entry.value, SPECIFICATION_PATTERNS);
      if (matches.length > 0) problems.push(`${pointerOf(entry.path)}: ${describeMatches(matches)}`);
    }
  }
  return problems;
}

/** Removes everything only planned operations used: empty path items, components, tags. */
function pruneRelease(release: JsonObject, report: PublishResult["report"]): void {
  const paths = isObject(release.paths) ? release.paths : {};
  for (const [path, item] of Object.entries(paths)) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) {
      const op = item[method];
      if (isObject(op) && op["x-status"] !== "available") delete item[method];
    }
    if (!HTTP_METHODS.some((m) => isObject(item[m]))) {
      delete paths[path];
      report.releaseRemovedPaths.push(path);
    }
  }

  // Webhooks (OpenAPI 3.1, requests the server makes): only available ones, like the operations.
  const webhooks = isObject(release.webhooks) ? release.webhooks : {};
  for (const [name, item] of Object.entries(webhooks)) {
    if (isObject(item)) for (const method of HTTP_METHODS) if (isObject(item[method]) && (item[method] as JsonObject)["x-status"] !== "available") delete item[method];
    if (!isObject(item) || !HTTP_METHODS.some((m) => isObject(item[m]))) delete webhooks[name];
  }
  if (Object.keys(webhooks).length === 0) delete release.webhooks;

  // Reachability: everything outside `components`, then transitively through components.
  const components = isObject(release.components) ? release.components : {};
  const reached = new Set<string>();
  const queue: string[] = [];
  const visit = (ref: string): void => {
    if (!ref.startsWith("#/components/")) return;
    const parts = ref.slice("#/components/".length).split("/");
    const key = `${parts[0]}/${parts[1]}`;
    if (reached.has(key)) return;
    reached.add(key);
    queue.push(key);
  };
  const outside: JsonObject = { ...release };
  delete outside.components;
  collectRefs(outside).forEach(visit);

  const securityNames = new Set<string>();
  const addSecurity = (requirements: Json | undefined): void => {
    if (!Array.isArray(requirements)) return;
    for (const req of requirements) if (isObject(req)) Object.keys(req).forEach((n) => securityNames.add(n));
  };
  addSecurity(release.security);
  for (const item of Object.values(paths)) {
    if (!isObject(item)) continue;
    for (const method of HTTP_METHODS) if (isObject(item[method])) addSecurity((item[method] as JsonObject).security);
  }
  for (const name of securityNames) visit(`#/components/securitySchemes/${name}`);

  while (queue.length > 0) {
    const key = queue.shift() as string;
    const [section, name] = key.split("/") as [string, string];
    const target = isObject(components[section]) ? (components[section] as JsonObject)[name] : undefined;
    if (target !== undefined) collectRefs(target).forEach(visit);
  }

  for (const [section, entries] of Object.entries(components)) {
    if (!isObject(entries)) continue;
    for (const name of Object.keys(entries)) {
      if (!reached.has(`${section}/${name}`)) {
        delete entries[name];
        report.releaseRemovedComponents.push(`${section}/${name}`);
      }
    }
    if (Object.keys(entries).length === 0) delete components[section];
  }
  if (isObject(release.components) && Object.keys(components).length === 0) delete release.components;

  // Tags no remaining operation uses.
  if (Array.isArray(release.tags)) {
    const used = new Set<string>();
    for (const item of [...Object.values(paths), ...Object.values(webhooks)]) {
      if (!isObject(item)) continue;
      for (const method of HTTP_METHODS) {
        const tags = isObject(item[method]) ? (item[method] as JsonObject).tags : undefined;
        if (Array.isArray(tags)) tags.forEach((t) => typeof t === "string" && used.add(t));
      }
    }
    release.tags = release.tags.filter((tag) => {
      const keep = isObject(tag) && typeof tag.name === "string" && used.has(tag.name);
      if (!keep && isObject(tag) && typeof tag.name === "string") report.releaseRemovedTags.push(tag.name);
      return keep;
    });
  }
}

function applyInfo(doc: JsonObject, config: PublicationConfig, type: SpecificationType): void {
  const info = isObject(doc.info) ? doc.info : {};
  // Rebuilt in a fixed key order, so the output does not depend on where the source put the fields.
  const rebuilt: JsonObject = {};
  if (info.title !== undefined) rebuilt.title = info.title;
  rebuilt.version = info.version ?? null;
  rebuilt.summary = config.summaries[type];
  if (info.description !== undefined) rebuilt.description = info.description;
  rebuilt.license = { name: config.specificationLicense.name, identifier: config.specificationLicense.identifier };
  for (const [key, value] of Object.entries(info)) {
    if (!(key in rebuilt) && key !== "license" && key !== "contact" && key !== "termsOfService") rebuilt[key] = value;
  }
  doc.info = rebuilt;
  doc.externalDocs = {
    description: `EasyInvoice API developer documentation (${config.documentationLicense.name})`,
    url: config.documentationBaseUrl,
  };
}

function substitute(text: string, config: PublicationConfig): string {
  return text
    .replaceAll("{documentationBaseUrl}", config.documentationBaseUrl)
    .replaceAll("{specificationLicense}", config.specificationLicense.name)
    .replaceAll("{documentationLicense}", config.documentationLicense.name)
    .replaceAll("{documentationLicenseUrl}", config.documentationLicense.url);
}

export function publish(source: JsonObject, config: PublicationConfig, rules: TextRules): PublishResult {
  const problems: string[] = [];
  const report: PublishResult["report"] = {
    removedExtensions: {},
    rewrittenTexts: 0,
    removedTexts: 0,
    releaseRemovedPaths: [],
    releaseRemovedComponents: [],
    releaseRemovedTags: [],
  };

  if (typeof source.openapi !== "string" || !source.openapi.startsWith("3.1.")) {
    throw new PublicationError([`only OpenAPI 3.1 is supported (found ${JSON.stringify(source.openapi)})`]);
  }
  if (!isObject(source.info) || typeof source.info.version !== "string") {
    throw new PublicationError(["info.version is missing"]);
  }

  // 1. Classify vendor extensions.
  const removedPrefixes: string[] = [];
  for (const entry of walk(source)) {
    if (!isExtensionKey(entry.path)) continue;
    const name = entry.path[entry.path.length - 1] as string;
    const pointer = pointerOf(entry.path);
    if (removedPrefixes.some((p) => pointer.startsWith(`${p}/`))) continue;
    if (config.removedExtensions.includes(name)) {
      removedPrefixes.push(pointer);
      report.removedExtensions[name] = (report.removedExtensions[name] ?? 0) + 1;
    } else if (!config.publicExtensions.includes(name)) {
      problems.push(`${pointer}: unknown vendor extension "${name}" (classify it as public or removed)`);
    }
  }
  const underRemoved = (pointer: string): boolean =>
    removedPrefixes.some((p) => pointer === p || pointer.startsWith(`${p}/`));

  // 2. Classify free texts: a reviewed rule (with a matching source hash) or no internal content at all.
  const doc = deepClone(source);
  const usedRules = new Set<string>();
  for (const entry of walk(source)) {
    if (typeof entry.value !== "string" || !isTextPath(entry.path)) continue;
    const pointer = pointerOf(entry.path);
    if (underRemoved(pointer)) continue;
    const rule = rules.texts[pointer];
    if (rule !== undefined) {
      usedRules.add(pointer);
      if (rule.sourceSha256 !== sha256(entry.value)) {
        problems.push(`${pointer}: the source text changed since its public rewrite was reviewed (review it; new source sha256 ${sha256(entry.value)})`);
        continue;
      }
      if (rule.text === null) {
        deleteAt(doc, entry.path);
        report.removedTexts++;
      } else {
        setAt(doc, entry.path, substitute(rule.text, config));
        report.rewrittenTexts++;
      }
      continue;
    }
    const matches = findMatches(entry.value, SPECIFICATION_PATTERNS);
    if (matches.length > 0) {
      problems.push(`${pointer}: unclassified internal content: ${describeMatches(matches)} (add a public rewrite; source sha256 ${sha256(entry.value)})`);
    }
  }
  for (const pointer of Object.keys(rules.texts)) {
    if (!usedRules.has(pointer)) problems.push(`${pointer}: text rule matches no text of the source (stale rule)`);
  }

  // 3. Operation statuses.
  const operations = listOperations(source);
  for (const op of operations) {
    if (!OPERATION_STATUSES.includes(op.status)) {
      problems.push(`${op.method} ${op.path}: x-status ${JSON.stringify(op.status)} is not one of ${OPERATION_STATUSES.join(", ")}`);
    }
    if (op.operationId === "") problems.push(`${op.method} ${op.path}: operationId is missing`);
  }
  if (problems.length > 0) throw new PublicationError(problems);

  // 4. Remove the backend-internal extensions (deepest first, so parents are still there).
  for (const pointer of [...removedPrefixes].reverse()) {
    const path = pointer.slice(1).split("/").map((t) => t.replace(/~1/g, "/").replace(/~0/g, "~"));
    deleteAt(doc, path);
  }

  // 5. Build both specifications.
  const preview = deepClone(doc);
  applyInfo(preview, config, "preview");
  const release = deepClone(doc);
  pruneRelease(release, report);
  applyInfo(release, config, "release");

  // 6. Final checks on what would be published.
  for (const [type, spec] of [["release", release], ["preview", preview]] as const) {
    for (const p of checkRefs(spec)) problems.push(`${type}: ${p}`);
    for (const p of scanSpecification(spec)) problems.push(`${type}: ${p}`);
  }
  for (const op of listOperations(release)) {
    if (op.status !== "available") problems.push(`release: ${op.method} ${op.path} is not available`);
  }
  if (problems.length > 0) throw new PublicationError(problems);

  return { release, preview, operations, report };
}
