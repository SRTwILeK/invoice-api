// The Overview's logic: capability classification and filtering (several blockers per capability), and the
// comparison of the server's contract with the Explorer's (never from matching dates alone).

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCapabilities } from "@easyinvoice/api-core";
import { CAPABILITY_FILTERS, capabilityRows, compatibility, filterCounts, matchesCapability } from "../src/ui/lib/overview-model.ts";

const caps = parseCapabilities({
  capabilities: {
    me: { available: true, in_scope: true },
    "invoices.read": { available: false, in_scope: false, blockers: [{ code: "not_implemented", message: "Not available in this release." }] },
    "invoices.issue": { available: false, in_scope: true, blockers: [{ code: "feature_disabled", feature: "fiscalization" }, { code: "certificate_missing", message: "The certificate is missing." }], warnings: ["Outside working hours."] },
    "contacts.read": { available: true, in_scope: false },
    "items.read": { available: null, in_scope: true },
    "eracun.send": { available: false, blockers: [{ code: "eracun_not_ready", feature: "eracun" }] },
    "items.write": { available: false, in_scope: true, blockers: [{ code: "not_implemented" }] },
  },
});
assert.ok(caps);
const rows = capabilityRows(caps.capabilities);
const row = (name: string) => rows.find((r) => r.capability.name === name);
const shown = (f: Parameters<typeof matchesCapability>[1], q = "") => rows.filter((r) => matchesCapability(r, f, q)).map((r) => r.capability.name);

describe("capabilities", () => {
  it("classifies each capability by its most actionable reason, keeping every reason", () => {
    assert.equal(row("me")?.state, "available");
    assert.equal(row("invoices.issue")?.state, "configuration");
    assert.deepEqual([...(row("invoices.issue")?.matches ?? [])].sort(), ["configuration", "other-blocker", "unavailable"]);
    assert.equal(row("invoices.read")?.state, "missing-scope");
    assert.ok(row("invoices.read")?.matches.has("not-implemented"));
    assert.equal(row("contacts.read")?.state, "missing-scope", "available to the company, not to this key");
    assert.equal(row("items.read")?.state, "unknown");
    assert.ok(!row("items.read")?.matches.has("unavailable"), "unknown is not reported as unavailable");
    assert.equal(row("eracun.send")?.state, "configuration", "a blocker naming a feature is configuration");
    assert.equal(row("items.write")?.state, "not-implemented");
  });

  it("uses neutral tones for planned work and warnings only for real problems", () => {
    assert.equal(row("items.write")?.tone, "neutral");
    assert.equal(row("items.read")?.tone, "neutral");
    assert.equal(row("invoices.issue")?.tone, "warn");
    assert.ok(rows.every((r) => r.tone !== "danger"), "no capability is shown as an application error");
  });

  it("filters consistently with the counts, and searches codes, messages, features and warnings", () => {
    const counts = filterCounts(rows);
    for (const f of CAPABILITY_FILTERS) assert.equal(counts[f.id], shown(f.id).length, f.id);
    assert.deepEqual(shown("other-blocker"), ["invoices.issue"]);
    assert.deepEqual(shown("configuration"), ["eracun.send", "invoices.issue"]);
    assert.deepEqual(shown("all", "certificate"), ["invoices.issue"]);
    assert.deepEqual(shown("all", "working hours"), ["invoices.issue"]);
    assert.deepEqual(shown("configuration", "fiscalization"), ["invoices.issue"]);
    assert.deepEqual(shown("available", "invoices"), []);
  });
});

describe("contract compatibility", () => {
  const local = { apiVersion: "v1", revision: "2026-12-16" };
  it("needs the API version and the revision to agree", () => {
    assert.equal(compatibility({ apiVersion: "1", contract: "2026-12-16" }, local).state, "compatible");
    assert.equal(compatibility({ apiVersion: undefined, contract: "2026-12-16" }, local).state, "same-revision", "a matching date alone is not compatibility");
    assert.equal(compatibility({ apiVersion: "2", contract: "2026-12-16" }, local).state, "api-version-differs");
    // Revisioned contracts order by date, then by revision number (the base date is revision 0).
    const r19 = { apiVersion: "v1", revision: "2026-12-17.r19" };
    assert.equal(compatibility({ apiVersion: "1", contract: "2026-12-17.r20" }, r19).state, "server-newer");
    assert.equal(compatibility({ apiVersion: "1", contract: "2026-12-17.r9" }, r19).state, "explorer-newer", "r9 is older than r19 (numeric, not text)");
    assert.equal(compatibility({ apiVersion: "1", contract: "2026-12-17" }, r19).state, "explorer-newer");
    assert.equal(compatibility({ apiVersion: "1", contract: "2027-01-01" }, r19).state, "server-newer");
    assert.equal(compatibility({ apiVersion: "1", contract: "next" }, r19).state, "revision-differs");
  });
  it("tells which side is newer, and handles revisions that are not dates", () => {
    assert.equal(compatibility({ apiVersion: "1", contract: "2027-01-01" }, local).state, "server-newer");
    assert.equal(compatibility({ apiVersion: "1", contract: "2026-11-01" }, local).state, "explorer-newer");
    assert.equal(compatibility({ apiVersion: "1", contract: "r42" }, local).state, "revision-differs");
    assert.equal(compatibility({ apiVersion: undefined, contract: undefined }, local).state, "unknown");
    assert.notEqual(compatibility({ apiVersion: "1", contract: "2027-01-01" }, local).tone, "danger", "a newer server is a warning, not a failure");
  });
});
