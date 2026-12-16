// The manifest of one export: what was published, from which contract revision, with which checksums.
//
// Deliberately without a generation time and without the private repository's commit id: the same contract
// revision and configuration give a byte-identical manifest (decision P05).

import { createHash } from "node:crypto";
import { isObject, type JsonObject } from "./json.ts";
import { listOperations, type OperationInfo, type PublicationConfig, type SpecificationType } from "./publish.ts";

export const MANIFEST_VERSION = 1;

export const SPECIFICATION_FILES: Record<SpecificationType, { yaml: string; json: string }> = {
  release: { yaml: "openapi.yaml", json: "openapi.json" },
  preview: { yaml: "openapi-preview.yaml", json: "openapi-preview.json" },
};

export function sha256Bytes(text: string): string {
  return createHash("sha256").update(Buffer.from(text, "utf8")).digest("hex");
}

function count(doc: JsonObject, section: string): number {
  const components = isObject(doc.components) ? doc.components : {};
  const entries = components[section];
  return isObject(entries) ? Object.keys(entries).length : 0;
}

export function apiVersionOf(doc: JsonObject): string | null {
  const servers = Array.isArray(doc.servers) ? doc.servers : [];
  for (const server of servers) {
    const url = isObject(server) && typeof server.url === "string" ? server.url : "";
    const m = /\/api\/(v\d+)(?:\/|$)/.exec(url);
    if (m?.[1]) return m[1];
  }
  return null;
}

export function specificationSummary(type: SpecificationType, doc: JsonObject, files: { yaml: string; json: string }) {
  const ops = listOperations(doc);
  return {
    type,
    files: {
      yaml: { path: SPECIFICATION_FILES[type].yaml, sha256: sha256Bytes(files.yaml) },
      json: { path: SPECIFICATION_FILES[type].json, sha256: sha256Bytes(files.json) },
    },
    openapi: typeof doc.openapi === "string" ? doc.openapi : null,
    pathCount: isObject(doc.paths) ? Object.keys(doc.paths).length : 0,
    operationCount: ops.length,
    availableOperationCount: ops.filter((o) => o.status === "available").length,
    plannedOperationCount: ops.filter((o) => o.status === "planned").length,
    schemaCount: count(doc, "schemas"),
    componentCounts: {
      schemas: count(doc, "schemas"),
      parameters: count(doc, "parameters"),
      responses: count(doc, "responses"),
      securitySchemes: count(doc, "securitySchemes"),
    },
  };
}

export interface ManifestInput {
  config: PublicationConfig;
  sourceSha256: string;
  toolVersion: string;
  release: JsonObject;
  preview: JsonObject;
  files: Record<SpecificationType, { yaml: string; json: string }>;
  operations: OperationInfo[];
}

export function buildManifest(input: ManifestInput): JsonObject {
  const { config, release, preview } = input;
  const releaseIds = new Set(listOperations(release).map((o) => `${o.method} ${o.path}`));
  const info = isObject(preview.info) ? preview.info : {};
  const releaseSummary = specificationSummary("release", release, input.files.release);
  const previewSummary = specificationSummary("preview", preview, input.files.preview);
  return {
    manifestVersion: MANIFEST_VERSION,
    title: typeof info.title === "string" ? info.title : null,
    api: {
      version: apiVersionOf(preview),
      contractRevision: typeof info.version === "string" ? info.version : null,
      sourceSha256: input.sourceSha256,
    },
    release: {
      status: config.releaseStatus,
      statusNote:
        config.releaseStatus === "released"
          ? "The release specification is released by the owner as the public contract. This does not mean that its operations are deployed or enabled on any server: only a server's GET /capabilities says that."
          : "Release candidate: the release specification is not yet confirmed as released by the owner.",
    },
    licenses: {
      specification: config.specificationLicense.identifier,
      documentation: config.documentationLicense.identifier,
    },
    documentationBaseUrl: config.documentationBaseUrl,
    exportTool: { name: "easyinvoice-contract-export", version: input.toolVersion },
    lifecycle: {
      planned: "designed in the contract, not implemented (x-status: planned); preview specification only",
      implemented: "implemented in this contract revision (x-status: available)",
      released: "implemented and in the release specification, with release.status \"released\"",
      serverAvailable:
        "not recorded here: whether an operation is available on a given server, for a given key, is only known from that server's GET /capabilities",
    },
    specifications: [releaseSummary, previewSummary],
    operations: input.operations.map((op) => {
      const inRelease = releaseIds.has(`${op.method} ${op.path}`);
      return {
        operationId: op.operationId,
        method: op.method,
        path: op.path,
        status: op.status,
        lifecycle: op.status === "available" ? "implemented" : "planned",
        inReleaseSpecification: inRelease,
        released: inRelease && config.releaseStatus === "released",
      };
    }),
  };
}
