// A mock credential store for automated tests: an in-memory map standing in for the operating system's store,
// with switches to make it unavailable or make single operations fail. CI never touches a real keychain.

import { CredentialStoreError, type CredentialStore, type CredentialStoreStatus } from "../src/server/credentials.ts";

export class MockCredentialStore implements CredentialStore {
  readonly name = "Mock credential store";
  readonly entries = new Map<string, string>();
  /** Every operation in order, with the account: `get:<id>`, `set:<id>`, `delete:<id>`, `probe`. */
  readonly calls: string[] = [];
  available = true;
  failSet: Error | undefined;
  failGet: Error | undefined;
  failDelete: Error | undefined;

  async probe(): Promise<CredentialStoreStatus> {
    this.calls.push("probe");
    return this.available ? { available: true, name: this.name, reason: undefined } : { available: false, name: this.name, reason: "No credential store on this test machine." };
  }

  async get(account: string): Promise<string | undefined> {
    this.calls.push(`get:${account}`);
    this.#check(this.failGet);
    return this.entries.get(account);
  }

  async set(account: string, secret: string): Promise<void> {
    this.calls.push(`set:${account}`);
    this.#check(this.failSet);
    this.entries.set(account, secret);
  }

  async delete(account: string): Promise<boolean> {
    this.calls.push(`delete:${account}`);
    this.#check(this.failDelete);
    return this.entries.delete(account);
  }

  #check(failure: Error | undefined): void {
    if (!this.available) throw new CredentialStoreError("unavailable", "No credential store on this test machine.");
    if (failure) throw failure;
  }
}
