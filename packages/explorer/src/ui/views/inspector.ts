// Response Inspector: one execution (a history entry) or a request that could not be formed. Every outcome kind
// is shown as what it is: a local validation failure, a local policy refusal, a network failure, an
// authentication failure, an API error response or a successful response. Never as an application crash.

import type { HistoryEntry } from "../../server/types.ts";
import type { ValidationResult } from "@easyinvoice/api-core";
import { api } from "../lib/api.ts";
import { copyText, downloadBlob, h, replace } from "../lib/dom.ts";
import { formatBytes, formatDuration, formatTime, prettyJson } from "../lib/format.ts";
import { icon } from "../lib/icons.ts";
import { jsonView } from "../lib/json-view.ts";
import { OUTCOMES, statusTone } from "../lib/outcome.ts";
import { button, envBadge, kv, methodBadge, pill, toast } from "../lib/ui.ts";

export type InspectorContent =
  | { readonly kind: "empty" }
  | { readonly kind: "sending"; readonly method: string; readonly url: string }
  | { readonly kind: "input-error"; readonly code: string; readonly message: string }
  | { readonly kind: "entry"; readonly entry: HistoryEntry };

type Tab = "formatted" | "raw" | "headers" | "request" | "validation";

export function validationBlock(v: ValidationResult | undefined, what: string): HTMLElement {
  if (!v) return h("p", { class: "muted" }, `No ${what} validation.`);
  if (v.status === "valid") return h("div", { class: "val val-ok" }, icon("check", 15), h("span", null, `The ${what} matches the contract`), "schema" in v && v.schema ? h("code", { class: "muted" }, v.schema) : null);
  if (v.status === "not-validated") return h("div", { class: "val val-skip" }, icon("info", 15), h("span", null, `${what[0]?.toUpperCase()}${what.slice(1)} not validated: ${v.reason}`));
  return h(
    "div",
    { class: "val val-bad" },
    h("div", { class: "val-title" }, icon("alert", 15), h("span", null, `The ${what} does not match the contract (${v.issues.length} issue${v.issues.length === 1 ? "" : "s"})`)),
    h("ul", { class: "issues" }, v.issues.map((i) => h("li", null, h("code", null, i.path), " ", i.message))),
  );
}

function headerTable(headers: Readonly<Record<string, string>>): HTMLElement {
  const entries = Object.entries(headers);
  if (entries.length === 0) return h("p", { class: "muted" }, "No headers.");
  return h("table", { class: "htable" }, h("tbody", null, entries.map(([k, v]) => h("tr", null, h("th", null, k), h("td", { class: "mono" }, v)))));
}

function bodyText(entry: HistoryEntry): string | undefined {
  const b = entry.record.response?.body;
  return b && (b.kind === "json" || b.kind === "text" || b.kind === "invalid-json") ? b.text : undefined;
}

export function renderInspector(host: HTMLElement, content: InspectorContent, opts: { onLoad?: (entry: HistoryEntry) => void } = {}): void {
  host.classList.add("inspector");
  if (content.kind === "empty") {
    replace(host, h("div", { class: "insp-empty" }, h("div", { class: "insp-empty-icon" }, icon("send", 26)), h("h3", null, "No response yet"), h("p", { class: "muted" }, "Build a request and press Send. The response, its headers, the request as sent and the contract validation appear here.")));
    return;
  }
  if (content.kind === "sending") {
    replace(host, h("div", { class: "insp-empty sending", "data-testid": "sending" }, h("div", { class: "spinner" }), h("h3", null, "Waiting for the response…"), h("p", { class: "mono muted" }, `${content.method} ${content.url}`)));
    return;
  }
  if (content.kind === "input-error") {
    const info = OUTCOMES["local-validation"];
    replace(
      host,
      h(
        "div",
        { class: "insp-outcome tone-info", "data-testid": "outcome", "data-outcome": "input-error" },
        h("div", { class: "outcome-head" }, icon("x", 20), h("div", null, h("h3", null, "Request not formed: nothing was sent"), h("p", null, content.message))),
        h("p", { class: "muted small" }, h("code", null, content.code), " · ", info.explanation),
      ),
    );
    return;
  }

  const entry = content.entry;
  const rec = entry.record;
  const r = rec.response;
  const info = OUTCOMES[entry.outcome];
  let tab: Tab = r ? "formatted" : "request";

  const summary = h(
    "div",
    { class: "insp-summary", "data-testid": "outcome", "data-outcome": entry.outcome },
    h(
      "div",
      { class: "insp-status-row" },
      r ? h("span", { class: `status-big tone-${statusTone(r.status)}`, "data-testid": "status" }, String(r.status), h("small", null, r.statusText)) : h("span", { class: `status-big tone-${info.tone}` }, icon(info.icon, 18)),
      h("div", { class: "insp-outcome-label" }, h("strong", null, info.label), entry.negative ? pill("negative test", "warn", "flask") : null, envBadge(entry.environment)),
    ),
    h(
      "div",
      { class: "insp-metrics" },
      metric("clock", "Duration", formatDuration(entry.durationMs)),
      r ? metric("download", "Size", formatBytes(r.size)) : null,
      r?.contentType ? metric("docs", "Type", r.contentType.split(";")[0] ?? "") : null,
      entry.requestId ? metric("activity", "Request ID", entry.requestId, true) : null,
      r ? metric(r.validation.status === "valid" ? "check" : r.validation.status === "invalid" ? "alert" : "info", "Contract", r.validation.status === "valid" ? "valid" : r.validation.status === "invalid" ? "mismatch" : "not validated") : null,
    ),
  );

  const notices: HTMLElement[] = [];
  if (r?.error) {
    notices.push(
      h(
        "div",
        { class: "api-error", "data-testid": "api-error" },
        h("div", { class: "api-error-head" }, icon("alert", 16), h("code", null, r.error.code), h("span", null, r.error.message)),
        r.error.requiredScopes?.length ? h("p", { class: "small" }, "Required scopes: ", r.error.requiredScopes.map((s) => h("code", null, s))) : null,
        r.error.details?.length ? h("pre", { class: "mono small" }, JSON.stringify(r.error.details, null, 2)) : null,
        h("a", { class: "small", href: "#/docs/errors" }, "Error codes explained"),
      ),
    );
  }
  if (rec.refusal) {
    notices.push(h("div", { class: "insp-outcome tone-info" }, h("div", { class: "outcome-head" }, icon("shield", 20), h("div", null, h("h3", null, "Refused by the local safety policy: nothing was sent"), h("p", null, rec.refusal.message), h("p", { class: "small muted" }, h("code", null, rec.refusal.code))))));
  }
  if (rec.kind === "invalid-request") {
    notices.push(h("div", { class: "insp-outcome tone-info" }, h("div", { class: "outcome-head" }, icon("x", 20), h("div", null, h("h3", null, "Local validation failure: nothing was sent"), h("p", null, info.explanation))), validationBlock(rec.validation, "request")));
  }
  if (rec.transportError) {
    const t = rec.transportError;
    notices.push(
      h(
        "div",
        { class: "insp-outcome tone-warn" },
        h("div", { class: "outcome-head" }, icon("wifiOff", 20), h("div", null, h("h3", null, t.code === "timeout" ? "Timed out" : t.code === "aborted" ? "Cancelled" : "Network failure"), h("p", null, t.message), h("p", { class: "small muted" }, h("code", null, t.code)))),
        t.writeOutcome === "unknown" ? h("p", { class: "callout tone-danger small" }, icon("alert", 14), h("span", null, "This was a modifying request. Its outcome is unknown: it may have been applied. It is not retried automatically; check the state before sending it again.")) : null,
      ),
    );
  }
  if (r?.redirect) {
    notices.push(h("p", { class: "callout tone-warn small" }, icon("external", 14), h("span", null, `Redirect to ${r.redirect.location ?? "(no Location)"} ${r.redirect.sameOrigin === false ? "(another host) " : ""}was not followed.`)));
  }

  const tabs: Array<[Tab, string, boolean]> = [
    ["formatted", "Response", r !== undefined],
    ["raw", "Raw", r !== undefined],
    ["headers", "Headers", r !== undefined],
    ["request", "Sent request", true],
    ["validation", "Validation", true],
  ];
  const tabBar = h("div", { class: "tabs", role: "tablist" });
  const panel = h("div", { class: "tab-panel" });

  const renderTab = () => {
    replace(
      tabBar,
      tabs.filter(([, , show]) => show).map(([id, label]) => h("button", { type: "button", role: "tab", class: tab === id ? "active" : "", "aria-selected": String(tab === id), "data-testid": `tab-${id}`, onclick: () => { tab = id; renderTab(); } }, label)),
    );
    switch (tab) {
      case "formatted": {
        const b = r?.body;
        if (!b || b.kind === "empty") replace(panel, h("p", { class: "muted" }, "Empty body."));
        else if (b.kind === "json") {
          let value: unknown;
          try {
            value = JSON.parse(b.text);
          } catch {
            value = b.text;
          }
          replace(panel, jsonView(value));
        } else if (b.kind === "invalid-json") replace(panel, h("p", { class: "callout tone-warn small" }, icon("alert", 14), `The body is declared as JSON but does not parse: ${b.parseError}`), h("pre", { class: "code" }, b.text));
        else if (b.kind === "text") replace(panel, h("pre", { class: "code" }, b.text));
        else replace(panel, h("div", { class: "binary" }, icon("download", 22), h("p", null, `Binary content (${b.contentType ?? "unknown type"}, ${formatBytes(b.size)}).`), h("p", { class: "muted small" }, "Binary bodies are not shown or included in reports. Download it explicitly."), entry.binaryAvailable ? downloadBinary(entry) : h("p", { class: "muted small" }, "No longer held in memory.")));
        break;
      }
      case "raw": {
        const text = bodyText(entry);
        replace(panel, text === undefined ? h("p", { class: "muted" }, r?.body.kind === "binary" ? "Binary body: use Download." : "Empty body.") : h("pre", { class: "code", "data-testid": "raw-body" }, text));
        break;
      }
      case "headers":
        replace(panel, r ? headerTable(r.headers) : h("p", { class: "muted" }, "No response."));
        break;
      case "request": {
        const q = rec.request;
        replace(
          panel,
          h("div", { class: "sent-line" }, methodBadge(q.method), h("code", { class: "wrap" }, q.url)),
          kv([
            ["Connection", `${q.connection} (${q.environment.toUpperCase()})`],
            ["Operation", q.operationId ? h("code", null, q.operationId) : "none matched"],
            ["Authentication", q.auth === "api-key" ? "connection's API key" : `negative test: ${q.auth}`],
            ["Sent", rec.sent ? "yes" : "no: stopped locally"],
            ["At", formatTime(entry.at)],
          ]),
          h("h4", null, "Headers"),
          headerTable(q.headers),
          h("h4", null, "Body"),
          q.body.kind === "none" ? h("p", { class: "muted" }, "No body.") : q.body.kind === "json" ? jsonView(q.body.value) : h("pre", { class: "code" }, q.body.text ?? `(${formatBytes(q.body.size)} binary)`),
        );
        break;
      }
      case "validation":
        replace(panel, h("h4", null, "Response"), r ? validationBlock(r.validation, "response") : h("p", { class: "muted" }, "No response to validate."), h("h4", null, "Request"), validationBlock(rec.request.validation, "request"));
        break;
    }
  };

  const text = bodyText(entry);
  const actions = h(
    "div",
    { class: "insp-actions" },
    text !== undefined ? button("Copy", { small: true, kind: "ghost", icon: "copy", testid: "copy-response", title: "Copy the response body (credentials already redacted)", onClick: async () => toast((await copyText(prettyJson(text))) ? "Response copied." : "Copy failed.", "success") }) : null,
    text !== undefined ? button("Download", { small: true, kind: "ghost", icon: "download", title: "Download the response body", onClick: () => downloadBlob(new Blob([text], { type: r?.contentType ?? "text/plain" }), `response-${entry.id.slice(0, 8)}.${r?.body.kind === "json" ? "json" : "txt"}`) }) : null,
    entry.binaryAvailable ? downloadBinary(entry) : null,
    opts.onLoad && entry.input ? button("Load into builder", { small: true, kind: "ghost", icon: "edit", testid: "load-into-builder", onClick: () => opts.onLoad?.(entry) }) : null,
  );
  const sensitivity = r && r.body.kind !== "empty" ? h("p", { class: "sensitivity" }, icon("lock", 12), "Response data may contain business or personal data. Copies and downloads leave the Explorer; keys are always redacted.") : null;

  replace(host, summary, ...notices, h("div", { class: "insp-tabs-row" }, tabBar, actions), panel, sensitivity);
  renderTab();
}

function metric(ic: string, label: string, value: string, copyable = false): HTMLElement {
  return h(
    "div",
    { class: "metric" },
    h("span", { class: "metric-label" }, icon(ic, 12), label),
    copyable
      ? h("button", { type: "button", class: "metric-value mono copyable", title: "Copy", onclick: async () => { await copyText(value); toast("Copied.", "success"); } }, value)
      : h("span", { class: "metric-value" }, value),
  );
}

function downloadBinary(entry: HistoryEntry): HTMLElement {
  return button("Download file", {
    small: true,
    kind: "secondary",
    icon: "download",
    testid: "download-binary",
    onClick: async () => {
      try {
        const blob = await api.blob(`/history/${encodeURIComponent(entry.id)}/body`);
        const type = entry.record.response?.contentType ?? "";
        downloadBlob(blob, `response-${entry.id.slice(0, 8)}${type.includes("pdf") ? ".pdf" : type.includes("xml") ? ".xml" : ".bin"}`);
      } catch (e) {
        toast((e as Error).message, "danger");
      }
    },
  });
}
