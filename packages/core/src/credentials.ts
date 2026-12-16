// Runtime credentials. An API key is held in memory only, in a module-private map: it is not a property of any
// object, so it cannot leak through JSON serialization, `util.inspect`, structured cloning or error messages.

import { inspect } from "node:util";
import { CoreError } from "./errors.ts";
import { maskApiKey } from "./redact.ts";
import type { Environment } from "./types.ts";

const secrets = new WeakMap<ApiKey, string>();

/** The documented key shape: inv_<env>_<company public id>.<secret>. */
const KEY_SHAPE = /^inv_(demo|prod)_([a-z0-9]{1,64})\.([A-Za-z0-9_-]{16,})$/;

export class ApiKey {
  /** The environment named in the key's prefix. */
  readonly environment: Environment;
  /** The company public id named in the key (public information). */
  readonly companyId: string;
  /** A display form with the secret hidden. */
  readonly hint: string;

  private constructor(key: string, environment: Environment, companyId: string) {
    this.environment = environment;
    this.companyId = companyId;
    this.hint = maskApiKey(key);
    secrets.set(this, key);
    Object.freeze(this);
  }

  /** Checks the shape; the error message never contains the key. */
  static from(key: string): ApiKey {
    const trimmed = typeof key === "string" ? key.trim() : "";
    const m = KEY_SHAPE.exec(trimmed);
    if (!m) {
      throw new CoreError(
        "invalid_api_key_format",
        "The API key does not have the form inv_<demo|prod>_<company>.<secret>.",
      );
    }
    return new ApiKey(trimmed, m[1] as Environment, m[2] as string);
  }

  toJSON(): { type: "api-key"; hint: string } {
    return { type: "api-key", hint: this.hint };
  }

  toString(): string {
    return this.hint;
  }

  [inspect.custom](): string {
    return `ApiKey(${this.hint})`;
  }
}

/** For the transport and the redaction of outputs only. Not exported from the package. */
export function revealApiKey(key: ApiKey): string {
  const value = secrets.get(key);
  if (value === undefined) throw new CoreError("invalid_api_key_format", "Unknown API key object.");
  return value;
}
