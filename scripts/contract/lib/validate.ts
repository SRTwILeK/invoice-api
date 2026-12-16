// OpenAPI 3.1 validation with an existing validator (decision P02), plus the local `$ref` check.

import { Validator } from "@seriousme/openapi-schema-validator";
import { checkRefs } from "./publish.ts";
import type { JsonObject } from "./json.ts";

export interface ValidationOutcome {
  valid: boolean;
  problems: string[];
}

export async function validateOpenApi31(doc: JsonObject): Promise<ValidationOutcome> {
  const problems: string[] = [];
  if (typeof doc.openapi !== "string" || !doc.openapi.startsWith("3.1.")) {
    problems.push(`openapi is ${JSON.stringify(doc.openapi)}, expected 3.1.x`);
  }
  const validator = new Validator();
  const result = await validator.validate(structuredClone(doc) as Record<string, unknown>);
  if (!result.valid) {
    const errors = Array.isArray(result.errors) ? result.errors : [result.errors];
    for (const e of errors) problems.push(`schema: ${typeof e === "string" ? e : JSON.stringify(e)}`);
  }
  problems.push(...checkRefs(doc));
  return { valid: problems.length === 0, problems };
}
