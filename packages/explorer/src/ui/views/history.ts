// History: this session's requests (memory only, credentials redacted). Inspect an entry, or load it into the
// Request Builder: loading never sends anything.

import type { HistoryEntry, HistorySummary } from "../../server/types.ts";
import { api } from "../lib/api.ts";
import { h, replace } from "../lib/dom.ts";
import { formatDuration, formatTime } from "../lib/format.ts";
import { icon } from "../lib/icons.ts";
import { OUTCOMES, statusTone } from "../lib/outcome.ts";
import { go } from "../lib/navigate.ts";
import type { Route } from "../lib/router.ts";
import { store } from "../lib/store.ts";
import { button, dialog, emptyState, envBadge, methodBadge, toast } from "../lib/ui.ts";
import { builderFromHistory } from "./builder.ts";
import { findOperation } from "./explorer.ts";
import { renderInspector } from "./inspector.ts";

export function mountHistory(host: HTMLElement, route: Route): void {
  const listEl = h("div", { class: "history-list", "data-testid": "history-list" });
  const detail = h("section", { class: "panel history-detail" });
  const filter = h("input", { type: "search", class: "ep-search", placeholder: "Filter by URL, status, connection or request id", "aria-label": "Filter history" });
  let entries: HistorySummary[] = [];
  let selected = route.params[0];

  const loadInto = async (entry: HistoryEntry) => {
    if (entry.input?.operationId) await store.spec(entry.input.spec);
    const b = builderFromHistory(entry, findOperation);
    if (!b) return;
    store.builder = b;
    store.specType = b.spec;
    store.lastEntry = undefined;
    toast("Loaded into the Request Builder. Nothing was sent.");
    if (b.operationId) go("explorer", b.operationId);
    else go("explorer");
  };

  const showDetail = async (id: string | undefined) => {
    selected = id;
    for (const row of listEl.querySelectorAll<HTMLElement>(".h-row")) row.classList.toggle("selected", row.dataset.id === id);
    if (!id) {
      replace(detail, h("div", { class: "insp-empty" }, h("div", { class: "insp-empty-icon" }, icon("history", 26)), h("h3", null, "Select a request"), h("p", { class: "muted" }, "Inspect the response, the request as sent and its validation.")));
      return;
    }
    try {
      const entry = await api.get<HistoryEntry>(`/history/${encodeURIComponent(id)}`);
      const host2 = h("div");
      renderInspector(host2, { kind: "entry", entry }, { onLoad: (e) => void loadInto(e) });
      replace(detail, h("div", { class: "history-detail-head" }, methodBadge(entry.method), h("code", { class: "wrap" }, entry.url)), host2);
    } catch (e) {
      replace(detail, h("p", { class: "callout tone-danger" }, (e as Error).message));
    }
  };

  const renderList = () => {
    const q = filter.value.toLowerCase();
    const shown = entries.filter((e) => !q || [e.url, e.method, String(e.status ?? ""), e.connectionName, e.requestId ?? "", e.operationId ?? "", OUTCOMES[e.outcome].label].join(" ").toLowerCase().includes(q));
    if (entries.length === 0) {
      replace(listEl, emptyState("history", "No requests yet", "Requests you send in this session appear here. History stays in memory and is discarded when the Explorer stops.", h("a", { class: "btn btn-primary", href: "#/explorer" }, "Open the Explorer")));
      return;
    }
    replace(
      listEl,
      shown.map((e) =>
        h(
          "button",
          { type: "button", class: `h-row${e.id === selected ? " selected" : ""}`, "data-id": e.id, "data-testid": "history-row", onclick: () => { history.replaceState(null, "", `#/history/${e.id}`); void showDetail(e.id); } },
          h("span", { class: "h-time mono" }, formatTime(e.at)),
          methodBadge(e.method),
          h("span", { class: "h-main" }, h("span", { class: "h-url mono" }, e.url.replace(/^https?:\/\/[^/]+/, "")), h("span", { class: "h-sub muted" }, e.connectionName, " · ", e.source === "connection-test" ? "connection test" : e.operationId ?? "custom", e.requestId ? ` · ${e.requestId}` : "")),
          envBadge(e.environment),
          h("span", { class: `h-status tone-${e.status !== undefined ? statusTone(e.status) : OUTCOMES[e.outcome].tone}`, title: OUTCOMES[e.outcome].label }, e.status !== undefined ? String(e.status) : icon(OUTCOMES[e.outcome].icon, 14), e.negative ? icon("flask", 12) : null),
          h("span", { class: "h-dur muted" }, formatDuration(e.durationMs)),
        ),
      ),
    );
  };

  const refresh = async () => {
    entries = (await api.get<{ entries: HistorySummary[] }>("/history")).entries;
    renderList();
  };
  filter.addEventListener("input", renderList);

  replace(
    host,
    h(
      "div",
      { class: "page history" },
      h(
        "div",
        { class: "section-head" },
        h("div", null, h("h2", null, "Request history"), h("p", { class: "muted" }, icon("lock", 12), " This session only, in memory. Keys are redacted; nothing is written to disk.")),
        h("div", { class: "head-actions" }, filter, button("Clear history", { kind: "ghost", icon: "trash", testid: "clear-history", onClick: async () => {
          const ok = await dialog({ title: "Clear the request history?", icon: "trash", body: [h("p", null, "All entries of this session are discarded, including downloadable response bodies.")], actions: [{ label: "Cancel", value: false }, { label: "Clear", value: true, kind: "danger", testid: "confirm-clear" }] });
          if (!ok) return;
          await api.del("/history");
          store.lastEntry = undefined;
          await refresh();
          void showDetail(undefined);
        } })),
      ),
      h("div", { class: "history-layout" }, h("section", { class: "panel" }, listEl), detail),
    ),
  );
  void refresh().then(() => showDetail(selected));
}
