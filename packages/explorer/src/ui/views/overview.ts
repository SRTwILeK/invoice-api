// Overview: the active connection and, after an explicit connection test (GET /me and GET /capabilities through
// the Core), who the key belongs to and what it can do. Nothing is requested automatically.
//
// Layout, top to bottom: the connection banner; a row of API status figures; standalone alerts (a failed test,
// pending legal acceptance, a contract mismatch, switches, unavailable sources); then the main area: company and
// integration, the unified API capabilities table, and a sidebar with scopes, rate limits and environment details.
// Each section sizes to its own content, so a long list never pushes unrelated information down a shared grid row.

import type { CapabilitiesSummary, Identity } from "@easyinvoice/api-core";
import type { CallSummary, OverviewView } from "../../server/types.ts";
import { api } from "../lib/api.ts";
import { h, replace } from "../lib/dom.ts";
import { formatBytes, formatDateTime, formatDuration, relativeTime } from "../lib/format.ts";
import { helpButton } from "../lib/help.ts";
import { scopeHelp } from "../lib/help-content.ts";
import { icon } from "../lib/icons.ts";
import { OUTCOMES } from "../lib/outcome.ts";
import { CAPABILITY_FILTERS, capabilityRows, compatibility, filterCounts, matchesCapability, type CapabilityFilter, type CapabilityRow, type Tone } from "../lib/overview-model.ts";
import { store } from "../lib/store.ts";
import { button, envBadge, pill, toast } from "../lib/ui.ts";

type Row = [string, Node | string | number | undefined | null];

/** A definition list with only the rows that have a value. */
function facts(rows: Row[], testid?: string): HTMLElement | null {
  const present = rows.filter(([, v]) => v !== undefined && v !== null && v !== "");
  if (!present.length) return null;
  return h("dl", { class: "kv ov-kv", "data-testid": testid }, present.map(([k, v]) => [h("dt", null, k), h("dd", null, v as Node | string)]));
}

function card(title: string, ic: string, opts: { testid?: string; extra?: Node | null; cls?: string }, ...body: Array<Node | null>): HTMLElement {
  return h(
    "section",
    { class: `card ov-card${opts.cls ? ` ${opts.cls}` : ""}`, "data-testid": opts.testid },
    h("header", { class: "ov-card-head" }, h("h3", { class: "card-title" }, icon(ic, 17), title), opts.extra ?? null),
    ...body,
  );
}

function notReported(): HTMLElement {
  return h("p", { class: "muted" }, "Not reported by the server.");
}

function callStatus(label: string, c: CallSummary<unknown>): HTMLElement {
  const o = OUTCOMES[c.outcome];
  return h(
    "a",
    { class: `call-status tone-${c.kind === "ok" ? "success" : o.tone}`, href: `#/history/${c.historyId}`, title: "Open in history", "data-testid": `call-${label.replace(/\W+/g, "-")}` },
    icon(c.kind === "ok" ? "check" : o.icon, 15),
    h("span", { class: "mono" }, label),
    h("span", null, c.status !== undefined ? `HTTP ${c.status}` : o.label),
    h("span", { class: "call-ms" }, formatDuration(c.durationMs)),
  );
}

// --- A. connection banner ---------------------------------------------------------------------------------

function banner(o: OverviewView | undefined, testBtn: HTMLElement): HTMLElement {
  const c = store.active;
  if (!c) throw new Error("no connection");
  const status = !c.key.present
    ? pill("No API key", "neutral", "key")
    : !o
      ? pill("Not tested", "neutral", "clock")
      : o.ok
        ? pill("Connected", "success", "check")
        : pill("Connection failed", "danger", "alert");
  const checks: Node[] = [];
  if (o) {
    checks.push(h("span", { title: formatDateTime(o.checkedAt) }, icon("clock", 14), `Last check ${relativeTime(o.checkedAt)}`));
    if (!o.ok) checks.push(h("span", null, icon("check", 14), o.lastSuccessAt ? `Last success ${relativeTime(o.lastSuccessAt)}` : "No successful check yet"));
  }
  return h(
    "section",
    { class: `hero hero-conn env-${c.environment}`, "data-testid": "overview-hero" },
    h(
      "div",
      { class: "hero-text" },
      h("div", { class: "hero-badges" }, envBadge(c.environment, true), status),
      h("h2", null, c.name),
      h("p", { class: "mono hero-url" }, `${c.baseUrl}/api/v1/${c.environment}/`),
      checks.length ? h("div", { class: "hero-facts" }, checks) : null,
    ),
    h("div", { class: "hero-actions" }, testBtn, o ? h("div", { class: "calls" }, callStatus("GET /me", o.identity), callStatus("GET /capabilities", o.capabilities)) : null),
  );
}

// --- B. API status figures --------------------------------------------------------------------------------

function stat(label: string, value: string | undefined, tone: Tone = "neutral", hint?: string, testid?: string): HTMLElement | null {
  if (value === undefined || value === "") return null;
  return h("div", { class: `ov-stat tone-${tone}`, title: hint ?? "", "data-testid": testid }, h("span", { class: "ov-stat-label" }, label), h("span", { class: "ov-stat-value" }, value));
}

function statusRow(id: Identity | undefined, caps: CapabilitiesSummary | undefined): HTMLElement | null {
  const serverContract = id?.api.contract ?? caps?.api.contract;
  const serverVersion = id?.api.version ?? caps?.api.version;
  const local = store.app?.contracts.release;
  const compat = id || caps ? compatibility({ apiVersion: serverVersion, contract: serverContract }, local) : undefined;
  const rows = caps ? capabilityRows(caps.capabilities) : [];
  const usable = rows.filter((r) => r.state === "available").length;
  const switchTone = (v: string | undefined): Tone => (v === undefined ? "neutral" : v === "on" ? "success" : "danger");
  const tiles = [
    stat("API version", serverVersion),
    stat("Server contract", serverContract),
    stat("Explorer contract", local?.revision, "neutral", "The release specification this Explorer loaded"),
    compat ? stat("Contract compatibility", compat.label, compat.tone, compat.message, "compat") : null,
    stat("Platform API switch", caps?.api.platformSwitch, switchTone(caps?.api.platformSwitch)),
    stat("Company API switch", caps?.api.companySwitch, switchTone(caps?.api.companySwitch)),
    stat("Key rate limit", caps?.limits.rate.keyPerMinute !== undefined ? `${caps.limits.rate.keyPerMinute} / min` : undefined),
    caps ? stat("Capabilities available", `${usable} of ${rows.length}`, "neutral", "Usable by this key right now", "cap-count") : null,
  ].filter((x): x is HTMLElement => x !== null);
  return tiles.length ? h("section", { class: "ov-stats", "aria-label": "API status", "data-testid": "ov-stats" }, tiles) : null;
}

// --- alerts -----------------------------------------------------------------------------------------------

function alertBox(tone: Tone, ic: string, title: string, testid: string, ...body: Array<Node | string | null>): HTMLElement {
  return h("section", { class: `ov-alert tone-${tone}`, role: tone === "danger" ? "alert" : "status", "data-testid": testid }, h("span", { class: "ov-alert-icon" }, icon(ic, 18)), h("div", { class: "ov-alert-body" }, h("h3", null, title), ...body));
}

const NEXT_STEP: Partial<Record<CallSummary<unknown>["outcome"], [string, string]>> = {
  "auth-failure": ["Check the API key and environment", "#/settings"],
  "network-failure": ["Check the server address", "#/settings"],
  redirect: ["Check the server address", "#/settings"],
};

function failureAlert(o: OverviewView): HTMLElement | null {
  const calls: Array<[string, CallSummary<unknown>]> = [["GET /me", o.identity], ["GET /capabilities", o.capabilities]];
  const failed = calls.filter(([, c]) => c.kind !== "ok");
  if (!failed.length) return null;
  const first = failed[0]?.[1];
  const next = first ? NEXT_STEP[first.outcome] : undefined;
  return alertBox(
    "danger",
    "alert",
    failed.length === 2 ? "The connection test did not succeed" : `${failed[0]?.[0]} did not succeed`,
    "overview-error",
    h(
      "ul",
      { class: "ov-fail-list" },
      failed.map(([label, f]) =>
        h(
          "li",
          null,
          h("code", { class: "ov-fail-call" }, label),
          h("strong", null, OUTCOMES[f.outcome].label),
          f.status !== undefined ? h("span", null, `HTTP ${f.status}`) : null,
          f.errorCode ? h("code", null, f.errorCode) : null,
          f.message ? h("span", { class: "ov-fail-msg" }, f.message) : null,
          f.requestId ? h("span", { class: "muted mono small" }, `X-Request-Id ${f.requestId}`) : null,
          h("a", { href: `#/history/${f.historyId}`, class: "small" }, "Details in history"),
        ),
      ),
    ),
    h("p", { class: "muted" }, OUTCOMES[first?.outcome ?? "api-error"].explanation),
    next ? h("a", { class: "btn btn-secondary btn-sm", href: next[1] }, icon("settings", 14), h("span", null, next[0])) : null,
  );
}

function alerts(o: OverviewView, id: Identity | undefined, caps: CapabilitiesSummary | undefined): HTMLElement[] {
  const out: HTMLElement[] = [];
  const fail = failureAlert(o);
  if (fail) out.push(fail);
  if (caps && (caps.legal.operate === false || caps.legal.pendingDocuments.length > 0)) {
    const n = caps.legal.pendingDocuments.length;
    out.push(
      alertBox(
        "warn",
        "alert",
        "Legal acceptance pending",
        "ov-legal",
        h("p", null, caps.legal.operate === false ? "The company has not accepted the current terms: writes are refused with 403 legal_pending until it does." : "Documents are waiting for the company's acceptance.", n ? ` ${n} document${n === 1 ? "" : "s"} pending.` : ""),
      ),
    );
  }
  for (const [name, v] of [["platform", caps?.api.platformSwitch], ["company", caps?.api.companySwitch]] as const) {
    if (v !== undefined && v !== "on") out.push(alertBox("danger", "power", `The ${name} API switch is ${v}`, `ov-switch-${name}`, h("p", null, name === "platform" ? "A platform-wide switch-off answers 503 api_disabled on every request." : "A company-level switch-off answers 403 feature_disabled on the affected operations.")));
  }
  if (id || caps) {
    const compat = compatibility({ apiVersion: id?.api.version ?? caps?.api.version, contract: id?.api.contract ?? caps?.api.contract }, store.app?.contracts.release);
    if (compat.tone === "warn" || compat.tone === "danger") out.push(alertBox(compat.tone, "layers", `Contract mismatch: ${compat.label.toLowerCase()}`, "ov-contract", h("p", null, compat.message, " The connection itself works.")));
  }
  if (caps?.sourcesUnavailable.length) {
    out.push(alertBox("info", "info", "Some readiness sources could not be read", "ov-sources", h("p", null, "Capabilities that depend on them are reported as unknown. Test again later. Sources: "), h("div", { class: "chips" }, caps.sourcesUnavailable.map((s) => h("span", { class: "chip tone-neutral" }, s)))));
  }
  return out;
}

// --- C. company and integration ---------------------------------------------------------------------------

function companyCard(id: Identity | undefined, caps: CapabilitiesSummary | undefined): HTMLElement {
  const publicId = id?.company?.publicId ?? caps?.company.publicId;
  return card(
    "Company",
    "building",
    { testid: "ov-company" },
    facts([
      ["Name", id?.company?.name],
      ["Public id", publicId ? h("code", null, publicId) : undefined],
      ["State", caps?.company.state],
      ["Country", caps?.company.country],
      ["VAT status", caps?.company.vatStatus?.replace(/_/g, " ")],
    ]) ?? notReported(),
  );
}

function integrationCard(o: OverviewView, id: Identity | undefined, caps: CapabilitiesSummary | undefined): HTMLElement {
  const expires = id?.key.expiresAt !== undefined ? id.key.expiresAt : caps?.key.expiresAt;
  return card(
    "Integration and key",
    "key",
    { testid: "ov-integration" },
    facts([
      ["Integration", id?.integration?.name ?? caps?.key.integration?.name],
      ["Key label", id?.key.label],
      ["Key", o.key.hint ? h("code", { class: "wrap" }, o.key.hint) : undefined],
      ["Access model", id?.key.accessModel ?? caps?.key.accessModel],
      ["Expires", expires !== undefined ? formatDateTime(expires) : undefined],
    ]) ?? notReported(),
  );
}

// --- D. unified capabilities ------------------------------------------------------------------------------

let capFilter: CapabilityFilter = "all";
let capQuery = "";

function capabilityDetail(r: CapabilityRow): HTMLElement | null {
  const c = r.capability;
  const parts: Node[] = [];
  if (c.inScope === false) parts.push(h("p", { class: "cap-note" }, icon("shield", 13), "The key does not hold this scope. The company may still be able to use it with another key."));
  for (const b of c.blockers) {
    parts.push(
      h(
        "div",
        { class: "cap-blocker" },
        h("code", null, b.code),
        b.message ? h("span", null, b.message) : null,
        b.feature ? h("span", { class: "muted" }, "feature ", h("code", null, b.feature)) : null,
        b.retryable !== undefined ? h("span", { class: "muted" }, b.retryable ? "retryable" : "not retryable") : null,
      ),
    );
  }
  for (const w of c.warnings) parts.push(h("p", { class: "cap-note tone-warn" }, icon("alert", 13), h("span", null, w)));
  if (c.available === null) parts.push(h("p", { class: "cap-note" }, icon("info", 13), "Unknown: a readiness source could not be read. Treat it as not available now."));
  if (c.milestone) parts.push(h("p", { class: "cap-note muted" }, icon("info", 13), `Milestone (informational): ${c.milestone}`));
  return parts.length ? h("div", { class: "cap-detail" }, parts) : null;
}

function capabilityLine(r: CapabilityRow): HTMLElement {
  const c = r.capability;
  const codes = c.blockers.map((b) => h("code", { class: "cap-code" }, b.code));
  const summary = [
    h("code", { class: "cap-name" }, c.name),
    h("span", { class: `cap-state pill tone-${r.tone}` }, r.label),
    h("span", { class: "cap-scope" }, c.inScope === false ? h("span", { class: "tone-info" }, icon("shield", 13), " scope missing") : c.inScope === true ? h("span", { class: "muted" }, "in scope") : h("span", { class: "muted" }, "–")),
    h("span", { class: "cap-reasons" }, codes, c.warnings.length ? h("span", { class: "cap-warn tone-warn" }, icon("alert", 13), ` ${c.warnings.length} warning${c.warnings.length === 1 ? "" : "s"}`) : null),
  ];
  const detail = capabilityDetail(r);
  if (!detail) return h("li", { class: `cap-row state-${r.state}`, "data-cap": c.name }, h("div", { class: "cap-line" }, summary, h("span", { class: "cap-toggle" })));
  return h("li", { class: `cap-row state-${r.state}`, "data-cap": c.name }, h("details", null, h("summary", { class: "cap-line" }, summary, h("span", { class: "cap-toggle", "aria-hidden": "true" }, icon("chevronDown", 14))), detail));
}

function capabilitiesSection(caps: CapabilitiesSummary): HTMLElement {
  const rows = capabilityRows(caps.capabilities);
  const counts = filterCounts(rows);
  const list = h("ul", { class: "cap-table", "data-testid": "capabilities" });
  const filters = h("div", { class: "cap-filters", role: "group", "aria-label": "Filter capabilities" });
  const search = h("input", { type: "search", class: "cap-search", placeholder: "Search capabilities and blockers", value: capQuery, "aria-label": "Search capabilities", "data-testid": "cap-search" });
  const shown = h("span", { class: "muted small", "aria-live": "polite", "data-testid": "cap-shown" });

  const draw = () => {
    replace(
      filters,
      CAPABILITY_FILTERS.filter((f) => f.id === "all" || counts[f.id] > 0 || f.id === capFilter).map((f) =>
        h("button", { type: "button", class: `cap-filter${capFilter === f.id ? " active" : ""}`, "aria-pressed": String(capFilter === f.id), "data-testid": `cap-filter-${f.id}`, onclick: () => { capFilter = f.id; draw(); } }, f.label, h("span", { class: "count" }, String(counts[f.id]))),
      ),
    );
    const visible = rows.filter((r) => matchesCapability(r, capFilter, capQuery));
    replace(shown, visible.length === rows.length ? `${rows.length} capabilities` : `${visible.length} of ${rows.length} shown`);
    replace(
      list,
      visible.length
        ? visible.map(capabilityLine)
        : h("li", { class: "cap-empty" }, "No capability matches.", " ", h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => { capFilter = "all"; capQuery = ""; search.value = ""; draw(); } }, "Show all")),
    );
  };
  search.addEventListener("input", () => {
    capQuery = search.value;
    draw();
  });
  draw();
  return card(
    "API capabilities",
    "activity",
    { testid: "ov-capabilities", cls: "ov-caps", extra: shown },
    h("p", { class: "muted ov-lead" }, "What this server allows this key right now, with every blocker it reports. Only these answers say what is available; planned features show as not implemented."),
    h("div", { class: "cap-tools" }, h("div", { class: "search-wrap" }, icon("search", 15), search), filters),
    h("div", { class: "cap-head", "aria-hidden": "true" }, h("span", null, "Capability"), h("span", null, "Availability"), h("span", null, "Key scope"), h("span", null, "Blocker codes"), h("span", null)),
    list,
  );
}

// --- E–G. sidebar -----------------------------------------------------------------------------------------

function scopesCard(id: Identity | undefined, caps: CapabilitiesSummary | undefined): HTMLElement {
  // Both replies carry the key's scopes; show every scope either reports.
  const scopes = [...new Set([...(id?.key.scopes ?? []), ...(caps?.key.scopes ?? [])])];
  const ops = () => (store.specs.preview ?? store.specs.release)?.operations ?? [];
  return card(
    "Key scopes",
    "shield",
    { testid: "ov-scopes", extra: h("span", { class: "muted small" }, scopes.length ? String(scopes.length) : "") },
    scopes.length
      ? h("ul", { class: "scope-list" }, scopes.map((s) => h("li", { class: "scope-chip" }, h("code", null, s), helpButton(s, () => scopeHelp(s, ops()), `help-scope-${s}`))))
      : h("p", { class: "muted" }, "The key holds no scopes."),
    h("p", { class: "muted small ov-foot" }, "Granted scopes permit calls; they do not say what is available now. See API capabilities."),
  );
}

function limitsCard(caps: CapabilitiesSummary): HTMLElement {
  const r = caps.limits.rate;
  const classes = Object.entries(r.classes);
  return card(
    "Rate limits",
    "gauge",
    { testid: "ov-limits", extra: h("a", { class: "small", href: "#/docs/rate-limits" }, "Docs") },
    facts([
      ["Per key", r.keyPerMinute !== undefined ? `${r.keyPerMinute} / min` : undefined],
      ["Per company", r.companyPerMinute !== undefined ? `${r.companyPerMinute} / min` : undefined],
      ["Max body", caps.limits.bodyBytes !== undefined ? formatBytes(caps.limits.bodyBytes) : undefined],
      ["Max page size", caps.limits.pageSizeMax],
    ]) ?? notReported(),
    classes.length ? h("div", { class: "ov-sub" }, h("h4", null, "Operation classes"), facts(classes.map(([k, v]): Row => [k.replace(/_/g, " "), `${v} / min`]))) : null,
  );
}

function environmentCard(o: OverviewView, caps: CapabilitiesSummary | undefined): HTMLElement | null {
  if (o.environment === "prod") {
    return card(
      "PROD environment",
      "alert",
      { testid: "ov-env", cls: "ov-env-prod" },
      h(
        "ul",
        { class: "ov-points" },
        h("li", null, "Real business data of the company."),
        h("li", null, "Every modifying request asks you to confirm that exact request; it is never retried automatically."),
        h("li", null, "Negative testing is refused, and simulation is not accepted (400 simulation_not_allowed)."),
      ),
    );
  }
  const d = caps?.demo;
  return card(
    "DEMO environment",
    "flask",
    { testid: "ov-env" },
    d
      ? facts([
          ["Data generation", d.generation],
          ["Simulation header", d.simulateHeader ? h("code", { class: "wrap" }, d.simulateHeader) : undefined],
          ["Simulated outcomes", d.simulateValues.length ? h("div", { class: "chips" }, d.simulateValues.map((v) => h("span", { class: "chip tone-neutral" }, v))) : "none listed"],
          ["E-mail delivery", d.email ? h("code", null, d.email) : undefined],
        ])
      : h("p", { class: "muted" }, caps ? "The server sent no DEMO details." : "Not reported by the server."),
    h("p", { class: "muted small ov-foot" }, "DEMO simulates fiscalization and eRačun; it never contacts the tax authority. The Explorer never resets DEMO data."),
  );
}

function details(o: OverviewView): HTMLElement {
  const id = o.identity.value;
  const caps = o.capabilities.value;
  const nothing = !id && !caps;
  return h(
    "div",
    { class: "ov-body" },
    nothing ? null : statusRow(id, caps),
    (() => {
      const a = alerts(o, id, caps);
      return a.length ? h("div", { class: "ov-alerts" }, a) : null;
    })(),
    nothing
      ? null
      : h(
          "div",
          { class: "ov-main" },
          h("div", { class: "ov-primary" }, h("div", { class: "ov-info" }, companyCard(id, caps), integrationCard(o, id, caps)), caps ? capabilitiesSection(caps) : null),
          h("aside", { class: "ov-side", "aria-label": "Scopes, limits and environment" }, scopesCard(id, caps), caps ? limitsCard(caps) : null, environmentCard(o, caps)),
        ),
  );
}

// --- setup (no connection, no key, not tested) -----------------------------------------------------------

function welcome(): HTMLElement[] {
  return [
    h(
      "section",
      { class: "hero" },
      h("div", { class: "hero-text" }, h("p", { class: "eyebrow" }, "EasyInvoice API Explorer"), h("h2", null, "Explore the EasyInvoice API with your own key"), h("p", null, "Connect to your EasyInvoice server, check what your key can do, then build and send requests with validation against the published contract. DEMO first, always.")),
      h("div", { class: "hero-actions" }, h("a", { class: "btn btn-primary btn-lg", href: "#/settings", "data-testid": "hero-add-connection" }, icon("plus", 16), h("span", null, "Create a connection")), h("a", { class: "btn btn-glass btn-lg", href: "#/docs/getting-started" }, icon("docs", 16), h("span", null, "Getting started"))),
    ),
    h(
      "div",
      { class: "steps" },
      [
        ["plug", "1. Connect", "Add your server's address. DEMO is the default."],
        ["key", "2. Enter a key", "Your own DEMO key. It stays in memory only."],
        ["activity", "3. Test", "GET /me and GET /capabilities show who you are and what you can do."],
        ["send", "4. Explore", "Every operation of the contract, validated before and after sending."],
      ].map(([ic, t, d]) => h("div", { class: "step card" }, h("span", { class: "step-icon" }, icon(ic as string, 18)), h("h3", null, t as string), h("p", { class: "muted" }, d as string))),
    ),
  ];
}

function setupChecklist(testBtn: () => HTMLElement): HTMLElement {
  const c = store.active;
  if (!c) throw new Error("no connection");
  const step = (done: boolean, title: string, text: string, action: Node | null, testid: string) =>
    h("li", { class: `setup-step${done ? " done" : ""}`, "data-testid": testid }, h("span", { class: "setup-mark" }, icon(done ? "check" : "chevronRight", 15)), h("div", null, h("strong", null, title), h("p", { class: "muted" }, text)), action);
  return h(
    "section",
    { class: "card setup", "data-testid": "ov-setup" },
    h("h3", { class: "card-title" }, icon("plug", 17), "Finish setting up this connection"),
    h(
      "ol",
      { class: "setup-steps" },
      step(true, "Connection created", `${c.name} · ${c.environment.toUpperCase()} · ${c.baseUrl}`, h("a", { class: "btn btn-ghost btn-sm", href: "#/settings" }, "Edit"), "setup-connection"),
      step(c.key.present, "API key entered", c.key.present ? (c.key.storage === "device" ? `Key ${c.key.hint ?? ""} saved on this device; it is read from the system's credential store when first used.` : `Key ${c.key.hint ?? ""}, held in the Explorer's memory for this session only.`) : "Your own key for this environment: for this session only, or saved in your system's credential store if you choose to remember it.", c.key.present ? null : h("a", { class: "btn btn-primary btn-sm", href: "#/settings", "data-testid": "goto-key" }, icon("key", 14), h("span", null, "Enter API key")), "setup-key"),
      step(false, "Connection tested", "Sends GET /me and GET /capabilities once. Nothing is sent before you press the button, and the server counts as connected only after a successful test.", c.key.present ? testBtn() : null, "setup-test"),
    ),
  );
}

export function mountOverview(host: HTMLElement): () => void {
  const page = h("div", { class: "page overview" });
  let testing = false;

  const makeTestBtn = (o: OverviewView | undefined) => {
    const c = store.active;
    return button(testing ? "Testing…" : o ? "Test again" : "Test connection", {
      kind: "primary",
      icon: "activity",
      disabled: testing || !c?.key.present,
      testid: "test-connection",
      title: c?.key.present ? "Send GET /me and GET /capabilities" : "Enter an API key first",
      onClick: async () => {
        if (!c) return;
        testing = true;
        render();
        try {
          const result = await api.post<OverviewView>(`/connections/${encodeURIComponent(c.id)}/test`);
          store.overviews.set(c.id, result);
          await store.refresh();
          toast(result.ok ? "Connected." : "The connection test failed. See the details.", result.ok ? "success" : "danger");
        } catch (e) {
          toast((e as Error).message, "danger");
          // A saved key that could not be used may have been discarded: show the current key status.
          await store.refresh().catch(() => undefined);
        } finally {
          testing = false;
          render();
        }
      },
    });
  };

  const render = () => {
    const app = store.app;
    const c = store.active;
    if (!app || !c) {
      page.classList.remove("wide");
      replace(page, welcome());
      return;
    }
    const o = c.key.present ? store.overviews.get(c.id) : undefined;
    page.classList.toggle("wide", Boolean(o));
    // In the setup state the test button lives in the checklist, not twice on the page.
    replace(page, banner(o, o ? makeTestBtn(o) : h("span")), o ? details(o) : setupChecklist(() => makeTestBtn(undefined)));
  };
  const off = store.on(render);
  render();
  replace(host, page);
  // The specification is loaded for the scopes' help (which operations need a scope); nothing is sent to the API.
  void store.spec("preview").catch(() => undefined);
  return off;
}
