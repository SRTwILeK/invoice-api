// Request Builder: method, URL, path and query parameters, headers, the body (a form generated from the operation's
// schema, raw JSON, or the schema itself) and Idempotency-Key; a live prepared-request preview with contract
// validation (prepared by the Core), with its findings shown next to the form's fields; negative testing mode;
// Send / Cancel / Reset / Generate code; the PROD write confirmation. The body text is the only representation of
// the body: the form reads and writes it, and it is what the Core prepares and sends.

import type { BuilderInput, CodeSamples, ConnectionView, ExecuteResponse, HistoryEntry, KeyValueRow, OperationView, ParameterView, PrepareResponse, SpecificationType } from "../../server/types.ts";
import type { PreparedRequest } from "@easyinvoice/api-core";
import { api, ExplorerApiError } from "../lib/api.ts";
import { closeHelp, helpButton } from "../lib/help.ts";
import { bodyFields, bodyHelp, fieldHelp, operationHelp, parameterHelp } from "../lib/help-content.ts";
import { copyText, debounce, h, replace } from "../lib/dom.ts";
import { icon } from "../lib/icons.ts";
import { jsonView } from "../lib/json-view.ts";
import { store, type BuilderState } from "../lib/store.ts";
import { button, dialog, envBadge, iconButton, methodBadge, pill, toast } from "../lib/ui.ts";
import { apiBase, newIdempotencyKey, previewUrl } from "../lib/url.ts";
import { validationBlock, type InspectorContent } from "./inspector.ts";
import { bodyIssues, classify, clearRelated, jsonTextRisks, sampleFor, serverIssues, type FieldModel } from "../lib/schema-form/model.ts";
import { renderForm, type FormHandle } from "../lib/schema-form/render.ts";

const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);

function exampleText(v: unknown): string {
  if (v === undefined || v === null) return "";
  return typeof v === "string" ? v : JSON.stringify(v);
}

export function builderFromOperation(op: OperationView, spec: SpecificationType): BuilderState {
  const pathParams: Record<string, string> = {};
  for (const p of op.parameters) if (p.in === "path") pathParams[p.name] = "";
  const query: KeyValueRow[] = op.parameters.filter((p) => p.in === "query").map((p) => ({ name: p.name, value: p.required ? exampleText(p.example) : "", enabled: p.required }));
  const headers: KeyValueRow[] = op.parameters.filter((p) => p.in === "header").map((p) => ({ name: p.name, value: "", enabled: p.required }));
  const rb = op.requestBody;
  const jsonType = rb?.contentTypes.find((t) => /json/i.test(t));
  return {
    spec,
    operation: op,
    operationId: op.operationId,
    method: op.method,
    customUrl: undefined,
    pathParams,
    query,
    headers,
    // No business data is filled in: a required JSON body starts as an empty object, an optional one as no body.
    // "Generate sample" fills synthetic values on request.
    body: rb
      ? jsonType
        ? { type: "json", text: rb.required ? "{}" : "", contentType: jsonType }
        : { type: "raw", text: "", contentType: rb.contentTypes[0] ?? "application/octet-stream" }
      : { type: "none", text: "", contentType: "application/json" },
    idempotencyKey: op.idempotencyKey === "required" ? newIdempotencyKey() : "",
    negative: false,
    negativeAuth: "none",
    allowPlanned: false,
  };
}

export function freeBuilder(conn: ConnectionView | undefined, spec: SpecificationType): BuilderState {
  return {
    spec,
    operation: undefined,
    operationId: undefined,
    method: "GET",
    customUrl: conn ? `${apiBase(conn.baseUrl, conn.environment)}/me` : "",
    pathParams: {},
    query: [],
    headers: [],
    body: { type: "none", text: "", contentType: "application/json" },
    idempotencyKey: "",
    negative: false,
    negativeAuth: "none",
    allowPlanned: false,
  };
}

export function toInput(s: BuilderState): BuilderInput {
  const { operation: _op, ...input } = s;
  return { ...input, query: s.customUrl !== undefined ? [] : s.query };
}

function schemaHint(schema: unknown): string {
  if (!isObj(schema)) return "";
  const t = Array.isArray(schema.type) ? schema.type.join(" | ") : typeof schema.type === "string" ? schema.type : "";
  const parts = [t];
  if (typeof schema.format === "string") parts.push(schema.format);
  if (typeof schema.minimum === "number" || typeof schema.maximum === "number") parts.push(`${schema.minimum ?? ""}…${schema.maximum ?? ""}`);
  if (typeof schema.pattern === "string") parts.push(`/${schema.pattern}/`);
  return parts.filter(Boolean).join(" · ");
}

function valueControl(p: ParameterView | undefined, value: string, onInput: (v: string) => void, testid: string): HTMLElement {
  const schema = p?.schema;
  const enumValues = isObj(schema) && Array.isArray(schema.enum) ? schema.enum : isObj(schema) && isObj(schema.items) && Array.isArray(schema.items.enum) ? schema.items.enum : undefined;
  if (enumValues && !(isObj(schema) && schema.type === "array")) {
    const sel = h(
      "select",
      { "data-testid": testid, onchange: (e: Event) => onInput((e.target as HTMLSelectElement).value) },
      h("option", { value: "" }, "—"),
      enumValues.map((v) => h("option", { value: String(v), selected: String(v) === value }, String(v))),
    );
    return sel;
  }
  if (isObj(schema) && schema.type === "boolean") {
    return h("select", { "data-testid": testid, onchange: (e: Event) => onInput((e.target as HTMLSelectElement).value) }, h("option", { value: "" }, "—"), ["true", "false"].map((v) => h("option", { value: v, selected: v === value }, v)));
  }
  return h("input", { type: "text", value, spellcheck: "false", placeholder: exampleText(p?.example) || (p ? schemaHint(p.schema) : "value"), "data-testid": testid, oninput: (e: Event) => onInput((e.target as HTMLInputElement).value) });
}

type BuilderTab = "params" | "headers" | "body" | "preview";
type BodyMode = "form" | "raw" | "schema";

/** The form model of an operation's JSON body, or undefined when it has none the form can render. */
export function bodyModel(op: OperationView | undefined): FieldModel | undefined {
  const rb = op?.requestBody;
  if (!rb || !rb.contentTypes.some((t) => /json/i.test(t)) || rb.schema === undefined) return undefined;
  const m = classify(rb.schema);
  return m.kind === "unsupported" && m.reason === "no schema" ? undefined : m;
}

/**
 * The tab an operation opens on, decided by its definition (not its method): the body when the body is required;
 * otherwise the parameters when a path or query parameter is required; otherwise an optional body; else parameters.
 */
export function initialTab(op: OperationView | undefined): BuilderTab {
  if (!op) return "params";
  if (op.requestBody?.required) return "body";
  if (op.parameters.some((p) => p.required && (p.in === "path" || p.in === "query"))) return "params";
  return op.requestBody ? "body" : "params";
}

export interface BuilderHandle {
  readonly element: HTMLElement;
  load(state: BuilderState): void;
  /** The same operation from another specification: the inputs stay, the contract (and its help) changes. */
  retarget(op: OperationView, spec: SpecificationType): void;
  send(): Promise<void>;
}

export function createBuilder(onResult: (c: InspectorContent) => void): BuilderHandle {
  let s: BuilderState = store.builder ?? freeBuilder(store.active, store.specType);
  let tab: BuilderTab = initialTab(s.operation);
  let bodyMode: BodyMode = bodyModel(s.operation) ? "form" : "raw";
  /** Form fields the developer has edited: their validation findings are shown at once, the others after a send. */
  let touched = new Set<string>();
  let showAllErrors = false;
  /** The server's validation_failed details of the last response, by field, until the field is edited. */
  let serverErrors = new Map<string, string[]>();
  let form: FormHandle | undefined;
  /** The developer chose to edit a body in the form although its text has duplicate keys or imprecise numbers. */
  let formOverride = false;
  let preview: PrepareResponse | { error: { code: string; message: string } } | undefined;
  let sending: { execId: string } | undefined;
  let previewSeq = 0;

  const root = h("div", { class: "builder", "data-testid": "builder" });
  const head = h("div", { class: "builder-head" });
  const line = h("div", { class: "request-line" });
  const negBar = h("div", { class: "neg-bar" });
  const tabBar = h("div", { class: "tabs", role: "tablist" });
  const panel = h("div", { class: "tab-panel builder-panel" });
  const status = h("div", { class: "builder-status" });
  const toolbar = h("div", { class: "builder-toolbar" });
  root.append(head, line, negBar, tabBar, panel, status, toolbar);

  const update = (patch: Partial<BuilderState>, rerender = false) => {
    s = { ...s, ...patch };
    store.builder = s;
    if (rerender) render();
    else {
      renderLine();
      renderTabs();
    }
    schedulePreview();
  };

  const conn = () => store.active;

  // --- preview (prepared by the Core) -------------------------------------------------------------------
  const runPreview = async () => {
    const c = conn();
    const seq = ++previewSeq;
    if (!c) {
      preview = undefined;
      renderStatus();
      return;
    }
    // An incomplete form is not sent to be prepared: say what is missing instead (negative mode prepares anyway).
    const missing = s.customUrl === undefined && !s.negative ? Object.entries(s.pathParams).filter(([, v]) => v.trim() === "").map(([k]) => k) : [];
    if (missing.length) {
      preview = { error: { code: "missing_path_parameter", message: `Enter the path parameter${missing.length === 1 ? "" : "s"} ${missing.join(", ")}.` } };
      renderStatus();
      if (tab === "preview") renderPanel();
      return;
    }
    try {
      const p = await api.post<PrepareResponse>("/prepare", { connectionId: c.id, input: toInput(s) });
      if (seq === previewSeq) preview = p;
    } catch (e) {
      if (seq === previewSeq) preview = { error: { code: e instanceof ExplorerApiError ? e.code : "error", message: (e as Error).message } };
    }
    if (seq === previewSeq) {
      renderStatus();
      renderTabs();
      refreshFormErrors();
      if (tab === "preview") renderPanel();
    }
  };

  /** The Core's findings for the body (edited fields, or all after a send attempt) and the server's, by field. */
  function fieldErrors(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    if (preview && !("error" in preview) && preview.prepared.validation.status === "invalid" && !s.negative) {
      for (const [k, list] of bodyIssues(preview.prepared.validation.issues)) {
        if (showAllErrors || touched.has(k) || [...touched].some((t) => t !== "" && (k.startsWith(`${t}.`) || k.startsWith(`${t}[`)))) out.set(k, [...list]);
      }
    }
    for (const [k, list] of serverErrors) out.set(k, [...(out.get(k) ?? []), ...list.map((m) => `Server: ${m}`)]);
    return out;
  }

  function refreshFormErrors(): void {
    form?.setErrors(fieldErrors());
  }

  function bodyIssueCount(): number {
    if (!preview || "error" in preview || preview.prepared.validation.status !== "invalid") return 0;
    return preview.prepared.validation.issues.filter((i) => i.path === "body" || i.path.startsWith("body.") || i.path.startsWith("body[")).length;
  }
  const schedulePreview = debounce(() => void runPreview(), 250);

  // --- rendering --------------------------------------------------------------------------------------------
  function renderHead(): void {
    const op = s.operation;
    const c = conn();
    if (!op) {
      replace(head, h("div", { class: "op-title" }, h("h2", null, "Custom request"), h("p", { class: "muted small" }, "A request to any path of the connection's server. It is matched to the contract when a published operation fits, and the safety policy always applies.")));
      return;
    }
    replace(
      head,
      h(
        "div",
        { class: "op-title" },
        h("div", { class: "op-title-row" }, methodBadge(op.method), h("h2", { class: "mono" }, op.path), helpButton(`${op.method} ${op.path}`, () => operationHelp(op), "help-operation"), op.status === "planned" ? pill("planned", "warn") : pill("implemented", "success"), op.deprecated ? pill("deprecated", "danger") : null),
        op.summary ? h("p", { class: "op-summary" }, op.summary) : null,
        h(
          "div",
          { class: "op-meta" },
          h("span", null, h("span", { class: "muted" }, "operationId "), h("code", null, op.operationId)),
          h("span", null, h("span", { class: "muted" }, "scopes "), op.scopes.length ? op.scopes.map((x) => h("code", { class: "scope" }, x)) : h("span", { class: "muted" }, "any valid key")),
          op.idempotencyKey !== "none" ? h("span", null, h("span", { class: "muted" }, "Idempotency-Key "), op.idempotencyKey) : null,
          h("a", { href: `#/docs/reference`, class: "small" }, icon("docs", 12), " Reference"),
        ),
        op.status === "planned"
          ? h("p", { class: "callout tone-warn small" }, icon("info", 14), h("span", null, "Planned: designed in the contract, not implemented yet. You can build the request and generate code; sending it needs an explicit opt-in below."))
          : null,
        c && !op.environments.includes(c.environment) ? h("p", { class: "callout tone-warn small" }, icon("alert", 14), `Not offered in ${c.environment.toUpperCase()}.`) : null,
      ),
    );
  }

  function renderLine(): void {
    const c = conn();
    const url = s.customUrl ?? (c && s.operation ? previewUrl(c.baseUrl, c.environment, s.operation.path, s.pathParams, s.query) : "");
    const method = h(
      "select",
      { class: `method-select m-${s.method.toLowerCase()}`, "aria-label": "HTTP method", "data-testid": "method", onchange: (e: Event) => {
        const m = (e.target as HTMLSelectElement).value;
        // Another method than the operation's: a custom request to the current URL.
        if (s.operation && m !== s.operation.method && s.customUrl === undefined) update({ method: m, customUrl: url }, true);
        else update({ method: m }, true);
      } },
      METHODS.map((m) => h("option", { value: m, selected: m === s.method }, m)),
    );
    const urlInput = h("input", {
      type: "text",
      class: "url-input mono",
      value: url,
      spellcheck: "false",
      "aria-label": "Request URL",
      "data-testid": "url",
      placeholder: c ? `${apiBase(c.baseUrl, c.environment)}/…` : "Create a connection first",
      onchange: (e: Event) => update({ customUrl: (e.target as HTMLInputElement).value }, true),
    });
    const existing = line.querySelector<HTMLInputElement>(".url-input");
    if (existing && document.activeElement === existing) {
      // Do not disturb typing; only keep the value in sync from parameter edits.
      return;
    }
    replace(
      line,
      method,
      urlInput,
      s.customUrl !== undefined && s.operation ? iconButton("reset", "Back to the operation's URL", () => update({ customUrl: undefined, method: s.operation?.method ?? s.method }, true), "url-revert") : null,
    );
  }

  function renderNeg(): void {
    const c = conn();
    const toggle = h(
      "label",
      { class: `switch${s.negative ? " on" : ""}`, title: "Send deliberately invalid requests" },
      h("input", { type: "checkbox", checked: s.negative, "data-testid": "negative-toggle", onchange: (e: Event) => update({ negative: (e.target as HTMLInputElement).checked, negativeAuth: "none" }, true) }),
      h("span", { class: "switch-track" }),
      h("span", null, icon("flask", 14), " Negative testing"),
    );
    const planned = s.operation?.status === "planned"
      ? h("label", { class: "check" }, h("input", { type: "checkbox", checked: s.allowPlanned, "data-testid": "allow-planned", onchange: (e: Event) => update({ allowPlanned: (e.target as HTMLInputElement).checked }) }), "Send although planned")
      : null;
    if (!s.negative) {
      replace(negBar, toggle, planned);
      negBar.classList.remove("active");
      return;
    }
    negBar.classList.add("active");
    const auth = h(
      "select",
      { "data-testid": "negative-auth", "aria-label": "Authentication for the negative test", onchange: (e: Event) => update({ negativeAuth: (e.target as HTMLSelectElement).value as BuilderInput["negativeAuth"] }) },
      ([["none", "Connection's API key"], ["missing", "Missing key (no Authorization)"], ["invalid", "Invalid key (synthetic)"], ["environment-mismatch", "Key of the other environment (synthetic)"]] as const).map(([v, l]) => h("option", { value: v, selected: s.negativeAuth === v }, l)),
    );
    replace(
      negBar,
      toggle,
      h("span", { class: "neg-auth" }, icon("key", 14), auth),
      planned,
      h(
        "p",
        { class: "neg-note" },
        icon("info", 14),
        h("span", null, "Negative mode sends requests that fail contract validation: missing or invalid parameters, invalid JSON, missing or invalid keys. It cannot bypass transport security or the PROD protections", c?.environment === "prod" ? ": negative testing against PROD is refused." : "."),
      ),
    );
  }

  function tabCount(n: number): HTMLElement | null {
    return n > 0 ? h("span", { class: "count" }, String(n)) : null;
  }

  function renderTabs(): void {
    const qCount = s.query.filter((r) => r.enabled).length + Object.values(s.pathParams).filter((v) => v !== "").length;
    const hCount = s.headers.filter((r) => r.enabled).length + (s.idempotencyKey ? 1 : 0);
    // Incomplete information is marked on the tab that needs it.
    const missingParams = s.customUrl === undefined && (Object.values(s.pathParams).some((v) => v.trim() === "") || s.query.some((r) => r.value === "" && s.operation?.parameters.some((p) => p.in === "query" && p.required && p.name === r.name)));
    const missingHeaders = s.headers.some((r) => (!r.enabled || r.value === "") && s.operation?.parameters.some((p) => p.in === "header" && p.required && p.name === r.name));
    const bodyCount = s.negative ? 0 : bodyIssueCount();
    const warn = (title: string) => h("span", { class: "count warn", title }, "!");
    const tabs: Array<[BuilderTab, string, HTMLElement | null]> = [
      ["params", "Parameters", missingParams ? warn("Required parameters are missing") : tabCount(qCount)],
      ["headers", "Headers", missingHeaders ? warn("A required header is missing") : tabCount(hCount)],
      ["body", "Body", bodyCount > 0 ? h("span", { class: "count warn", title: "Contract findings in the body", "data-testid": "body-issue-count" }, String(bodyCount)) : s.body.type !== "none" ? h("span", { class: "dot" }) : null],
      ["preview", "Prepared request", null],
    ];
    replace(tabBar, tabs.map(([id, label, extra]) => h("button", { type: "button", role: "tab", class: tab === id ? "active" : "", "aria-selected": String(tab === id), "data-testid": `btab-${id}`, onclick: () => { tab = id; renderTabs(); renderPanel(); } }, label, extra)));
  }

  function rowsEditor(kind: "query" | "headers", params: readonly ParameterView[]): HTMLElement {
    const rows = s[kind];
    const set = (i: number, patch: Partial<KeyValueRow>) => {
      const next = rows.map((r, k) => (k === i ? { ...r, ...patch } : r));
      update({ [kind]: next } as Partial<BuilderState>);
      s = { ...s, [kind]: next };
    };
    const table = h(
      "div",
      { class: "rows" },
      rows.map((r, i) => {
        const p = params.find((x) => x.name === r.name);
        return h(
          "div",
          { class: `row${r.enabled ? "" : " disabled"}`, "data-testid": `${kind}-row-${r.name || i}` },
          h("input", { type: "checkbox", checked: r.enabled, title: "Send this parameter", "aria-label": `Send ${r.name}`, onchange: (e: Event) => { set(i, { enabled: (e.target as HTMLInputElement).checked }); renderPanel(); } }),
          p
            ? h("span", { class: "row-name" }, h("code", null, r.name), p.required ? h("span", { class: "req", title: "required" }, "*") : null, helpButton(r.name, () => parameterHelp(p), `help-${kind}-${r.name}`), h("small", { class: "muted" }, schemaHint(p.schema)))
            : h("input", { type: "text", class: "row-name-input mono", value: r.name, placeholder: "name", spellcheck: "false", oninput: (e: Event) => set(i, { name: (e.target as HTMLInputElement).value }) }),
          valueControl(p, r.value, (v) => {
            set(i, { value: v, enabled: v !== "" || r.enabled });
            const box = table.querySelectorAll<HTMLInputElement>(".row > input[type=checkbox]")[i];
            if (box && v !== "") box.checked = true;
          }, `${kind}-${r.name || i}`),
          p ? h("span", { class: "row-spacer" }) : iconButton("trash", "Remove", () => { update({ [kind]: rows.filter((_, k) => k !== i) } as Partial<BuilderState>); renderPanel(); }),
        );
      }),
    );
    return h(
      "div",
      null,
      table,
      button(kind === "query" ? "Add query parameter" : "Add header", { small: true, kind: "ghost", icon: "plus", testid: `add-${kind}`, onClick: () => { update({ [kind]: [...rows, { name: "", value: "", enabled: true }] } as Partial<BuilderState>); renderPanel(); } }),
    );
  }

  function renderPanel(): void {
    const op = s.operation;
    switch (tab) {
      case "params": {
        const pathNames = Object.keys(s.pathParams);
        const parts: HTMLElement[] = [];
        if (s.customUrl !== undefined) {
          parts.push(h("p", { class: "callout tone-info small" }, icon("info", 14), h("span", null, "Edited URL: path and query come from the URL field. ", op ? "Use the reset button next to the URL to go back to the form." : "")));
        } else {
          if (pathNames.length) {
            parts.push(
              h("h4", null, "Path parameters"),
              h(
                "div",
                { class: "rows" },
                pathNames.map((name) => {
                  const p = op?.parameters.find((x) => x.in === "path" && x.name === name);
                  return h("div", { class: "row" }, h("span", { class: "row-check-spacer" }), h("span", { class: "row-name" }, h("code", null, name), h("span", { class: "req", title: "required" }, "*"), p ? helpButton(name, () => parameterHelp(p), `help-path-${name}`) : null, h("small", { class: "muted" }, schemaHint(p?.schema))), valueControl(p, s.pathParams[name] ?? "", (v) => update({ pathParams: { ...s.pathParams, [name]: v } }), `path-${name}`), h("span", { class: "row-spacer" }));
                }),
              ),
            );
          }
          parts.push(h("h4", null, "Query parameters"), rowsEditor("query", op?.parameters.filter((p) => p.in === "query") ?? []));
        }
        replace(panel, ...parts);
        break;
      }
      case "headers": {
        const idem = h("input", { type: "text", class: "mono", value: s.idempotencyKey, placeholder: op?.idempotencyKey === "required" ? "required" : "optional", spellcheck: "false", "data-testid": "idempotency-key", oninput: (e: Event) => update({ idempotencyKey: (e.target as HTMLInputElement).value }) });
        replace(
          panel,
          h("h4", { class: "with-help" }, "Idempotency-Key", op?.idempotencyKey === "required" ? h("span", { class: "req" }, " *") : null, op?.idempotencyParameter ? helpButton("Idempotency-Key", () => parameterHelp(op.idempotencyParameter as ParameterView), "help-idempotency") : null),
          h("div", { class: "input-with-btn" }, idem, button("New", { small: true, kind: "ghost", icon: "reset", testid: "idempotency-new", onClick: () => { update({ idempotencyKey: newIdempotencyKey() }); renderPanel(); } })),
          h("p", { class: "field-hint" }, "Repeat a write with the same key to get the original outcome instead of a duplicate. ", h("a", { href: "#/docs/idempotency" }, "Idempotency")),
          h("h4", null, "Headers"),
          rowsEditor("headers", op?.parameters.filter((p) => p.in === "header") ?? []),
          h("p", { class: "field-hint" }, icon("lock", 12), " Authorization is set from the connection's key and cannot be entered here. Use negative testing mode for missing or invalid keys."),
        );
        break;
      }
      case "body":
        renderBody();
        break;
      case "preview":
        renderPreview();
        break;
    }
  }

  // --- body: form, raw JSON, schema ---------------------------------------------------------------------------
  function setBodyText(text: string, rerender: boolean): void {
    s = { ...s, body: { type: "json", text, contentType: s.body.type === "json" ? s.body.contentType : (s.operation?.requestBody?.contentTypes.find((t) => /json/i.test(t)) ?? "application/json") } };
    update({ body: s.body });
    if (rerender) renderPanel();
  }

  async function generateSample(): Promise<void> {
    const rb = s.operation?.requestBody;
    if (!rb) return;
    const sample = sampleFor(rb.schema);
    if (sample === undefined) return void toast("The schema gives no basis for a sample; use Raw JSON.", "danger");
    const current = s.body.text.trim();
    if (current !== "" && current !== "{}") {
      const ok = await dialog<boolean>({ title: "Replace the body with a sample?", icon: "info", body: [h("p", null, "The current body is replaced by synthetic values generated from the schema. Nothing is sent.")], actions: [{ label: "Cancel", value: false }, { label: "Replace", value: true, kind: "primary", testid: "sample-confirm" }] });
      if (!ok) return;
    }
    touched = new Set();
    showAllErrors = false;
    serverErrors = new Map();
    formOverride = false;
    setBodyText(JSON.stringify(sample, null, 2), true);
    toast("Sample generated from the schema. Synthetic values: review them before sending.", "success");
  }

  function bodyTools(op: OperationView | undefined, model: FieldModel | undefined): HTMLElement {
    const rb = op?.requestBody;
    const modes: Array<[BodyMode, string]> = [["form", "Form"], ["raw", "Raw JSON"], ["schema", "Schema"]];
    return h(
      "div",
      { class: "body-tools" },
      h(
        "div",
        { class: "segmented", role: "tablist", "aria-label": "Body view" },
        modes.map(([m, l]) => h("button", { type: "button", class: bodyMode === m ? "active" : "", disabled: (m === "form" && !model) || (m === "schema" && rb?.schema === undefined), title: m === "form" && !model ? "This request has no JSON body schema to build a form from" : undefined, "data-testid": `body-mode-${m}`, onclick: () => { bodyMode = m; renderPanel(); } }, l)),
      ),
      op && rb ? helpButton("Request body", () => bodyHelp(op) as NonNullable<ReturnType<typeof bodyHelp>>, "help-body") : null,
      h("span", { class: "spacer" }),
      rb?.schema !== undefined ? button("Generate sample", { small: true, kind: "ghost", icon: "flask", testid: "body-sample", title: "Fill the body with synthetic values from the schema (nothing is sent)", onClick: () => void generateSample() }) : null,
    );
  }

  function renderBody(): void {
    const op = s.operation;
    const rb = op?.requestBody;
    const model = bodyModel(op);
    if (bodyMode === "form" && !model) bodyMode = "raw";
    if (bodyMode === "schema" && rb?.schema === undefined) bodyMode = "raw";
    form = undefined;
    const tools = bodyTools(op, model);
    if (bodyMode === "schema" && rb) {
      replace(panel, tools, h("p", { class: "muted small" }, "Every field of the request body, from the selected specification. Open a field's help for its description, type, constraints and rules."), fieldsView(rb.schema, true), h("details", { class: "schema-view" }, h("summary", null, "Body schema (JSON)"), jsonView(rb.schema)));
      return;
    }
    if (bodyMode === "form" && model) {
      const text = s.body.type === "json" ? s.body.text : "";
      let value: unknown;
      if (s.body.type === "raw") {
        replace(panel, tools, h("div", { class: "callout tone-info" }, icon("info", 16), h("span", null, "The body is set to raw content, which the form cannot show. ", button("Edit in Raw JSON", { small: true, kind: "secondary", onClick: () => { bodyMode = "raw"; renderPanel(); } }))));
        return;
      }
      if (text.trim() !== "") {
        try {
          value = JSON.parse(text);
        } catch (e) {
          replace(panel, tools, h("div", { class: "callout tone-warn", "data-testid": "form-unparsable" }, icon("alert", 16), h("span", null, `The body is not valid JSON (${(e as Error).message}), so the form cannot show it. It is kept as it is${s.negative ? " and, in negative mode, sent as it is" : ""}. `, button("Edit in Raw JSON", { small: true, kind: "secondary", testid: "goto-raw", onClick: () => { bodyMode = "raw"; renderPanel(); } }))));
          return;
        }
        const risks = jsonTextRisks(text);
        if (!formOverride && (risks.duplicateKeys.length || risks.impreciseNumbers.length)) {
          const what = [risks.duplicateKeys.length ? `duplicate keys (${[...new Set(risks.duplicateKeys)].join(", ")}): only the last of each would remain` : "", risks.impreciseNumbers.length ? `numbers too long to keep exactly (${risks.impreciseNumbers.join(", ")})` : ""].filter(Boolean).join("; ");
          replace(panel, tools, h("div", { class: "callout tone-warn", "data-testid": "form-lossy" }, icon("alert", 16), h("span", null, `The body text has ${what}. Editing it in the form would change it, so it is kept as it is. `, button("Edit in Raw JSON", { small: true, kind: "secondary", onClick: () => { bodyMode = "raw"; renderPanel(); } }), " ", button("Edit in the form anyway", { small: true, kind: "ghost", testid: "form-override", onClick: () => { formOverride = true; renderPanel(); } }))));
          return;
        }
      }
      const f = renderForm({
        model,
        value,
        onChange: (next, key, structural) => {
          touched.add(key);
          clearRelated(serverErrors, key);
          setBodyText(next === undefined ? "" : JSON.stringify(next, null, 2), false);
          if (structural) {
            const focusId = (document.activeElement as HTMLElement | null)?.dataset?.testid;
            renderPanel();
            if (focusId) panel.querySelector<HTMLElement>(`[data-testid="${CSS.escape(focusId)}"]`)?.focus();
          } else refreshFormErrors();
        },
      });
      form = f;
      replace(
        panel,
        tools,
        s.negative ? h("p", { class: "callout tone-warn small" }, icon("flask", 14), h("span", null, "Negative testing: the body is sent even if it breaks the contract. Raw JSON lets you send anything, invalid JSON included.")) : null,
        f.element,
      );
      refreshFormErrors();
      return;
    }
    // Raw JSON (and other content types)
    const err = h("p", { class: "json-error", role: "alert", hidden: true });
    const ta = h("textarea", { class: "body-editor mono", spellcheck: "false", "data-testid": "body", rows: 14, "aria-label": "Request body" }, s.body.text);
    const check = () => {
      if (s.body.type !== "json" || s.body.text.trim() === "") return void (err.hidden = true);
      try {
        JSON.parse(s.body.text);
        err.hidden = true;
      } catch (e) {
        err.textContent = `Invalid JSON: ${(e as Error).message}${s.negative ? " (negative mode: it will be sent as is)" : ""}`;
        err.hidden = false;
      }
    };
    ta.addEventListener("input", () => {
      s = { ...s, body: { ...s.body, text: ta.value } };
      formOverride = false;
      update({ body: s.body });
      check();
    });
    ta.addEventListener("keydown", (e) => {
      if (e.key === "Tab") {
        e.preventDefault();
        ta.setRangeText("  ", ta.selectionStart, ta.selectionEnd, "end");
        ta.dispatchEvent(new Event("input"));
      }
    });
    const type = h(
      "select",
      { "data-testid": "body-type", onchange: (e: Event) => { update({ body: { ...s.body, type: (e.target as HTMLSelectElement).value as "none" } }); renderPanel(); } },
      ([["none", "No body"], ["json", "JSON"], ["raw", "Raw"]] as const).map(([v, l]) => h("option", { value: v, selected: s.body.type === v }, l)),
    );
    replace(
      panel,
      tools,
      h(
        "div",
        { class: "body-tools" },
        type,
        s.body.type === "raw" ? h("input", { type: "text", class: "mono ct-input", value: s.body.contentType, placeholder: "content type", "aria-label": "Content type", oninput: (e: Event) => update({ body: { ...s.body, contentType: (e.target as HTMLInputElement).value } }) }) : null,
        h("span", { class: "spacer" }),
        s.body.type === "json" ? button("Format", { small: true, kind: "ghost", testid: "body-format", onClick: () => { try { update({ body: { ...s.body, text: JSON.stringify(JSON.parse(s.body.text), null, 2) } }); renderPanel(); } catch { toast("The body is not valid JSON.", "danger"); } } }) : null,
      ),
      s.body.type === "none" ? h("p", { class: "muted" }, rb ? `This operation takes a ${rb.required ? "required " : ""}body (${rb.contentTypes.join(", ")}).` : "This request has no body.") : ta,
      err,
      rb?.schema !== undefined ? fieldsView(rb.schema) : null,
    );
    check();
  }

  function renderPreview(): void {
    if (!conn()) return void replace(panel, h("p", { class: "muted" }, "Create a connection to prepare requests."));
    if (!preview) return void replace(panel, h("p", { class: "muted" }, "Preparing…"));
    if ("error" in preview) return void replace(panel, h("div", { class: "callout tone-info" }, icon("x", 16), h("span", null, preview.error.message)));
    const p = preview.prepared;
    replace(
      panel,
      h("p", { class: "muted small" }, "Exactly what will be sent, prepared by the API Core. The key is shown masked; it is added only while sending."),
      h("div", { class: "sent-line" }, methodBadge(p.method), h("code", { class: "wrap", "data-testid": "prepared-url" }, p.url)),
      h("pre", { class: "code prepared", "data-testid": "prepared" }, preparedText(p)),
    );
  }

  function renderStatus(): void {
    if (!preview || !conn()) return void replace(status);
    if ("error" in preview) {
      replace(status, h("div", { class: "val val-bad compact" }, icon("x", 14), h("span", null, preview.error.message)));
      return;
    }
    const v = preview.prepared.validation;
    replace(status, validationBlock(v, "request"), preview.confirmationRequired ? h("div", { class: "val val-prod compact" }, icon("alert", 14), "PROD write: you will be asked to confirm this exact request.") : null);
  }

  function renderToolbar(): void {
    const c = conn();
    replace(
      toolbar,
      sending
        ? button("Cancel", { kind: "danger", icon: "stop", testid: "cancel", onClick: () => void api.post("/cancel", { execId: sending?.execId }) })
        : button("Send", { kind: "primary", icon: "send", testid: "send", disabled: !c, title: c ? `Send to ${c.environment.toUpperCase()} (Ctrl+Enter)` : "Create a connection first", onClick: () => void send() }),
      c ? envBadge(c.environment) : null,
      h("span", { class: "spacer" }),
      button("Code", { kind: "ghost", icon: "code", testid: "generate-code", disabled: !c, title: "Generate cURL, PHP, Python and JavaScript", onClick: () => void showCode() }),
      button("Reset", { kind: "ghost", icon: "reset", testid: "reset", title: "Reset the form", onClick: () => {
        load(s.operation ? builderFromOperation(s.operation, s.spec) : freeBuilder(conn(), s.spec));
        onResult({ kind: "empty" });
      } }),
    );
  }

  function render(): void {
    closeHelp();
    renderHead();
    renderLine();
    renderNeg();
    renderTabs();
    renderPanel();
    renderStatus();
    renderToolbar();
  }

  // --- actions ----------------------------------------------------------------------------------------------
  async function prepareNow(): Promise<PrepareResponse | undefined> {
    const c = conn();
    if (!c) {
      toast("Create a connection first.", "danger");
      return undefined;
    }
    try {
      return await api.post<PrepareResponse>("/prepare", { connectionId: c.id, input: toInput(s) });
    } catch (e) {
      onResult({ kind: "input-error", code: e instanceof ExplorerApiError ? e.code : "error", message: (e as Error).message });
      return undefined;
    }
  }

  async function send(): Promise<void> {
    if (sending) return;
    const prepared = await prepareNow();
    if (!prepared) return;
    if (!s.negative && prepared.prepared.validation.status === "invalid") {
      // The Core refuses to send it; show every finding next to its field.
      showAllErrors = true;
      preview = prepared;
      if (bodyMode === "form" && bodyModel(s.operation) && bodyIssueCount() > 0 && tab !== "body") {
        tab = "body";
        renderTabs();
        renderPanel();
      }
      renderTabs();
      renderStatus();
      refreshFormErrors();
    }
    let confirmedFingerprint: string | undefined;
    if (prepared.confirmationRequired) {
      confirmedFingerprint = await confirmProdWrite(prepared.prepared);
      if (!confirmedFingerprint) {
        toast("Not sent: the PROD request was not confirmed.");
        return;
      }
    }
    const execId = globalThis.crypto.randomUUID();
    sending = { execId };
    renderToolbar();
    onResult({ kind: "sending", method: prepared.prepared.method, url: prepared.prepared.url });
    try {
      const r = await api.post<ExecuteResponse>("/execute", { prepareId: prepared.prepareId, execId, confirmedFingerprint });
      store.lastEntry = r.entry;
      onResult({ kind: "entry", entry: r.entry });
      // A server's validation_failed details are shown next to the fields they name (the full error stays in the
      // Response Inspector); a field's message goes away when the field is edited.
      const error = r.entry.record.response?.error;
      serverErrors = error?.code === "validation_failed" ? serverIssues(error.details) : new Map();
      if (serverErrors.size && bodyModel(s.operation) && [...serverErrors.keys()].some((k) => k !== "")) {
        if (tab !== "body" || bodyMode !== "form") {
          tab = "body";
          bodyMode = "form";
          renderTabs();
          renderPanel();
        }
      }
      refreshFormErrors();
    } catch (e) {
      onResult({ kind: "input-error", code: e instanceof ExplorerApiError ? e.code : "error", message: (e as Error).message });
    } finally {
      sending = undefined;
      renderToolbar();
      schedulePreview();
    }
  }

  async function showCode(): Promise<void> {
    const prepared = await prepareNow();
    if (!prepared) return;
    let code: CodeSamples;
    try {
      code = await api.post<CodeSamples>("/code", { prepareId: prepared.prepareId });
    } catch (e) {
      toast((e as Error).message, "danger");
      return;
    }
    let lang: keyof CodeSamples = "curl";
    const tabs = h("div", { class: "tabs" });
    const pre = h("pre", { class: "code codegen", "data-testid": "code" });
    const draw = () => {
      replace(tabs, (["curl", "php", "python", "javascript"] as const).map((l) => h("button", { type: "button", class: l === lang ? "active" : "", "data-testid": `code-${l}`, onclick: () => { lang = l; draw(); } }, l === "curl" ? "cURL" : l === "php" ? "PHP" : l === "python" ? "Python" : "JavaScript")));
      pre.textContent = code[lang];
    };
    draw();
    await dialog({
      title: "Example code",
      icon: "code",
      wide: true,
      body: [
        h("p", { class: "muted small" }, "Generated from the prepared request. The key is read from the EASYINVOICE_API_KEY environment variable; it is never part of the code."),
        h("div", { class: "codegen-head" }, tabs, button("Copy", { small: true, kind: "secondary", icon: "copy", testid: "code-copy", onClick: async () => toast((await copyText(code[lang])) ? "Code copied." : "Copy failed.", "success") })),
        pre,
      ],
      actions: [{ label: "Close", value: true, kind: "secondary" }],
    });
  }

  function retarget(op: OperationView, spec: SpecificationType): void {
    s = { ...s, operation: op, spec };
    store.builder = s;
    preview = undefined;
    render();
    schedulePreview();
  }

  function load(state: BuilderState): void {
    s = state;
    store.builder = s;
    tab = initialTab(s.operation);
    bodyMode = bodyModel(s.operation) ? "form" : "raw";
    touched = new Set();
    showAllErrors = false;
    serverErrors = new Map();
    formOverride = false;
    preview = undefined;
    render();
    schedulePreview();
  }

  root.addEventListener("keydown", (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.preventDefault();
      void send();
    }
  });

  render();
  schedulePreview();
  return { element: root, load, retarget, send };
}

/** The body's documented fields beside the raw JSON editor: name, type, required, and help for each. */
function fieldsView(schema: unknown, open = fieldsOpen): HTMLElement | null {
  const fields = bodyFields(schema);
  if (fields.length === 0) return null;
  return h(
    "details",
    { class: "schema-view body-fields", "data-testid": "body-fields", open, ontoggle: (e: Event) => (fieldsOpen = (e.target as HTMLDetailsElement).open) },
    h("summary", null, `Body fields (${fields.length})`),
    h(
      "ul",
      { class: "field-tree" },
      fields.map((f) => {
        const li = h(
          "li",
          { class: "field-row", "data-field": f.path },
          h("code", { class: "field-name", title: f.path }, f.depth > 0 ? h("span", { class: "field-parent" }, f.path.slice(0, f.path.length - f.name.length)) : null, f.name),
          f.required ? h("span", { class: "req", title: "required" }, "*") : null,
          helpButton(f.path, () => fieldHelp(f), `help-field-${f.path}`),
          h("small", { class: "muted" }, f.type),
        );
        // The CSP allows no style attributes; a CSSOM property is not one.
        li.style.setProperty("--depth", String(f.depth));
        return li;
      }),
    ),
  );
}
let fieldsOpen = false;

export function preparedText(p: PreparedRequest): string {
  const lines = [`${p.method} ${p.url}`];
  for (const [k, v] of Object.entries(p.headers)) lines.push(`${k}: ${v}`);
  if (p.body.kind === "json") lines.push("", JSON.stringify(p.body.value, null, 2));
  else if (p.body.kind === "raw") lines.push("", p.body.text ?? `(${p.body.size} bytes of binary data)`);
  return lines.join("\n");
}

/** The PROD write confirmation. Resolves with the fingerprint of the exact request confirmed, or undefined. */
export async function confirmProdWrite(p: PreparedRequest): Promise<string | undefined> {
  const ack = h("input", { type: "checkbox", "data-testid": "prod-ack" });
  const ok = await dialog<boolean>({
    title: "Send a modifying request to PROD?",
    icon: "alert",
    tone: "danger",
    wide: true,
    body: [
      h("p", { class: "prod-warning" }, "This request may create, change or delete ", h("strong", null, "real business data"), " of the company. It is sent once and never retried automatically. If it fails without an answer, its outcome is unknown."),
      h(
        "dl",
        { class: "kv confirm-kv" },
        h("dt", null, "Connection"),
        h("dd", null, p.connection, " ", envBadge("prod")),
        h("dt", null, "Method"),
        h("dd", null, methodBadge(p.method)),
        h("dt", null, "Destination"),
        h("dd", null, h("code", { class: "wrap", "data-testid": "confirm-url" }, p.url)),
        h("dt", null, "Operation"),
        h("dd", null, p.operationId ? h("code", null, p.operationId) : "no operation of the contract matches"),
        p.idempotencyKey ? [h("dt", null, "Idempotency-Key"), h("dd", null, h("code", null, p.idempotencyKey))] : null,
        h("dt", null, "Request fingerprint"),
        h("dd", null, h("code", { title: p.confirmationTarget.fingerprint }, `${p.confirmationTarget.fingerprint.slice(0, 16)}…`)),
      ),
      h("details", { class: "confirm-request", open: true }, h("summary", null, "Exact request"), h("pre", { class: "code" }, preparedText(p))),
      h("label", { class: "check ack" }, ack, h("span", null, "I understand that this may change real business data in PROD.")),
      h("p", { class: "muted small" }, "Any change to the request needs a new confirmation."),
    ],
    actions: [
      { label: "Cancel", value: false, kind: "secondary", testid: "prod-cancel" },
      { label: "Send to PROD", value: true, kind: "danger", testid: "prod-confirm", enabledWhen: () => ack.checked },
    ],
  });
  return ok ? p.confirmationTarget.fingerprint : undefined;
}

export function builderFromHistory(entry: HistoryEntry, findOp: (spec: SpecificationType, id: string) => OperationView | undefined): BuilderState | undefined {
  if (!entry.input) return undefined;
  const input = entry.input;
  return { ...input, operation: input.operationId ? findOp(input.spec, input.operationId) : undefined };
}
