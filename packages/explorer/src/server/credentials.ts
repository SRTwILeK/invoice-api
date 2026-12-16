// Saved API keys: the operating system's credential store (macOS Keychain, Windows Credential Manager, Linux
// Secret Service) through `@napi-rs/keyring` (decision P16). Nothing here encrypts anything itself, and nothing
// ever falls back to a file: when the store cannot be used, keys are kept for the session only.
//
// The library is an optional dependency, loaded on first use. A missing or failing native binary, a locked
// store or a Linux desktop without a Secret Service makes the store "unavailable"; the Explorer keeps working.

import { redactText } from "@easyinvoice/api-core";

/** The service name under which the Explorer's entries appear in the credential store. */
export const CREDENTIAL_SERVICE = "EasyInvoice API Explorer";

export interface CredentialStoreStatus {
  readonly available: boolean;
  /** A display name, such as `macOS Keychain`. */
  readonly name: string;
  /** Why the store cannot be used (never contains a key). */
  readonly reason: string | undefined;
}

/**
 * A place for secrets outside the Explorer's own files. `account` is an opaque, stable identifier; the secret is
 * an opaque string. Implementations never log or echo the secret, and their error messages never contain it.
 */
export interface CredentialStore {
  readonly name: string;
  /** Checks once whether the store can be used; never throws. */
  probe(): Promise<CredentialStoreStatus>;
  /** `undefined` when there is no entry. Throws when the store cannot be read. */
  get(account: string): Promise<string | undefined>;
  /** Throws when the entry could not be written; then nothing is saved. */
  set(account: string, secret: string): Promise<void>;
  /** `true` when an entry was deleted, `false` when there was none. Throws when it could not be deleted. */
  delete(account: string): Promise<boolean>;
}

export class CredentialStoreError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

/** No credential store: session-only operation (`--no-keychain`, tests, and the library default). */
export function unavailableCredentialStore(reason: string, name = "System credential store"): CredentialStore {
  const fail = async (): Promise<never> => {
    throw new CredentialStoreError("unavailable", reason);
  };
  return {
    name,
    probe: async () => ({ available: false, name, reason }),
    get: fail,
    set: fail,
    delete: fail,
  };
}

export function platformStoreName(platform: NodeJS.Platform = process.platform): string {
  if (platform === "darwin") return "macOS Keychain";
  if (platform === "win32") return "Windows Credential Manager";
  return "Secret Service keyring";
}

interface KeyringEntry {
  getPassword(): Promise<string | null>;
  setPassword(password: string): Promise<void>;
  deleteCredential(): Promise<boolean>;
}
type KeyringEntryClass = new (service: string, account: string, options?: { linux?: { store?: string } }) => KeyringEntry;

/** The operating system's credential store. */
export function systemCredentialStore(): CredentialStore {
  const name = platformStoreName();
  let loaded: Promise<KeyringEntryClass> | undefined;

  function load(): Promise<KeyringEntryClass> {
    loaded ??= import("@napi-rs/keyring").then(
      (m) => (m as unknown as { AsyncEntry: KeyringEntryClass }).AsyncEntry,
      (e: unknown) => {
        throw new CredentialStoreError("unavailable", `The credential store library could not be loaded on this platform (${describe(e)}).`);
      },
    );
    return loaded;
  }

  async function entry(account: string): Promise<KeyringEntry> {
    const AsyncEntry = await load();
    try {
      // On Linux, require the Secret Service: the alternative kernel keyring forgets everything on logout, and
      // a silent fallback would report a key as saved that is not kept.
      return new AsyncEntry(CREDENTIAL_SERVICE, account, process.platform === "linux" ? { linux: { store: "secret-service" } } : undefined);
    } catch (e) {
      throw wrap(e);
    }
  }

  return {
    name,
    async probe() {
      try {
        // Reading an entry that does not exist touches the store without showing a prompt on macOS or Windows.
        await (await entry("availability-check")).getPassword();
        return { available: true, name, reason: undefined };
      } catch (e) {
        return { available: false, name, reason: e instanceof CredentialStoreError ? e.message : describe(e) };
      }
    },
    async get(account) {
      const e = await entry(account);
      try {
        return (await e.getPassword()) ?? undefined;
      } catch (err) {
        throw wrap(err);
      }
    },
    async set(account, secret) {
      const e = await entry(account);
      try {
        await e.setPassword(secret);
      } catch (err) {
        throw wrap(err);
      }
    },
    async delete(account) {
      const e = await entry(account);
      try {
        return await e.deleteCredential();
      } catch (err) {
        throw wrap(err);
      }
    },
  };
}

function describe(e: unknown): string {
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : undefined;
  const message = e instanceof Error ? e.message : String(e);
  return redactText(code && !message.includes(code) ? `${code}: ${message}` : message).slice(0, 300);
}

function wrap(e: unknown): CredentialStoreError {
  if (e instanceof CredentialStoreError) return e;
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : "failure";
  const hint =
    code === "NoStorageAccess"
      ? "The credential store is locked or access was denied."
      : code === "PlatformFailure"
        ? "The credential store is not available (on Linux: is a Secret Service such as GNOME Keyring or KWallet running?)."
        : "The credential store reported an error.";
  return new CredentialStoreError(code, `${hint} (${describe(e)})`);
}
