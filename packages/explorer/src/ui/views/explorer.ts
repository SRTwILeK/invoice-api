// Explorer: endpoint navigation (from the loaded specification), Request Builder and Response Inspector, in three
// resizable panels on a desktop and one panel at a time on a small screen.

import type { OperationView, SpecView, SpecificationType } from "../../server/types.ts";
import { availability } from "../lib/availability.ts";
import { h, replace } from "../lib/dom.ts";
import { icon } from "../lib/icons.ts";
import { go } from "../lib/navigate.ts";
import type { Route } from "../lib/router.ts";
import { groupOperations } from "../lib/search.ts";
import { store } from "../lib/store.ts";
import { methodBadge, toast } from "../lib/ui.ts";
import { builderFromHistory, builderFromOperation, createBuilder, freeBuilder } from "./builder.ts";
import { renderInspector, type InspectorContent } from "./inspector.ts";

let query = "";
let statusFilter: "all" | "available" | "planned" = "all";
const collapsed = new Set<string>();

export function findOperation(spec: SpecificationType, id: string): OperationView | undefined {
  return store.specs[spec]?.operations.find((o) => o.operationId === id);
}

export function mountExplorer(host: HTMLElement, route: Route): () => void {
  const inspector = h("section", { class: "panel panel-response", "aria-label": "Response" });
  const showResult = (c: InspectorContent) => {
    renderInspector(inspector, c, {
      onLoad: (entry) => {
        const b = builderFromHistory(entry, findOperation);
        if (b) builder.load(b);
      },
    });
    if (c.kind !== "empty") setMobilePanel("response");
  };
  const builder = createBuilder(showResult);
  const list = h("div", { class: "ep-list", role: "navigation", "aria-label": "Endpoints" });
  const search = h("input", { type: "search", class: "ep-search", placeholder: "Search endpoints", value: query, "aria-label": "Search endpoints", "data-testid": "endpoint-search" });
  const specSelect = h(
    "select",
    { class: "spec-select", "aria-label": "Specification", "data-testid": "spec-select" },
    h("option", { value: "release", selected: store.specType === "release" }, "Release contract"),
    h("option", { value: "preview", selected: store.specType === "preview" }, "Preview (incl. planned)"),
  );
  const filters = h("div", { class: "segmented small ep-filter" });
  const contractLine = h("div", { class: "ep-contract muted" });

  const endpoints = h(
    "section",
    { class: "panel panel-endpoints", "aria-label": "Endpoints" },
    h("div", { class: "ep-top" }, h("div", { class: "search-wrap" }, icon("search", 15), search), h("div", { class: "ep-controls" }, specSelect, filters), contractLine),
    list,
  );
  const builderPanel = h("section", { class: "panel panel-request", "aria-label": "Request" }, builder.element);

  const mobileTabs = h("div", { class: "mobile-tabs segmented" });
  let mobilePanel: "endpoints" | "request" | "response" = route.params[0] ? "request" : "endpoints";
  function setMobilePanel(p: typeof mobilePanel): void {
    mobilePanel = p;
    layout.dataset.mobile = p;
    replace(mobileTabs, (["endpoints", "request", "response"] as const).map((x) => h("button", { type: "button", class: x === p ? "active" : "", onclick: () => setMobilePanel(x) }, x[0]?.toUpperCase() + x.slice(1))));
  }

  const handleA = h("div", { class: "resizer", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize endpoint list", tabindex: "0" });
  const handleB = h("div", { class: "resizer", role: "separator", "aria-orientation": "vertical", "aria-label": "Resize request and response", tabindex: "0" });
  const layout = h("div", { class: "explorer-layout" }, endpoints, handleA, builderPanel, handleB, inspector);
  resizable(layout, handleA, "--col-endpoints", 220, 480, 1);
  resizable(layout, handleB, "--col-response", 320, 900, -1);
  setMobilePanel(mobilePanel);

  let spec: SpecView | undefined;

  const renderFilters = () =>
    replace(
      filters,
      ([["all", "All"], ["available", "Implemented"], ["planned", "Planned"]] as const).map(([v, l]) => h("button", { type: "button", class: statusFilter === v ? "active" : "", "data-testid": `filter-${v}`, onclick: () => { statusFilter = v; renderFilters(); renderList(); } }, l)),
    );

  function renderList(): void {
    if (!spec) return;
    const caps = store.activeOverview?.capabilities.value;
    const env = store.active?.environment;
    const groups = groupOperations(spec, { query, status: statusFilter });
    const selected = store.builder?.operationId;
    replace(contractLine, icon("layers", 12), ` ${spec.type === "release" ? "Release" : "Preview"} ${spec.contract.revision ?? ""} · ${spec.operations.length} operations${caps ? "" : " · test the connection for server availability"}`);
    if (groups.length === 0) {
      replace(list, h("div", { class: "ep-empty" }, h("p", null, "No endpoint matches."), query ? h("button", { type: "button", class: "btn btn-ghost btn-sm", onclick: () => { query = ""; search.value = ""; renderList(); } }, "Clear search") : null));
      return;
    }
    replace(
      list,
      h(
        "button",
        { type: "button", class: `ep-item ep-custom${store.builder && !store.builder.operationId ? " selected" : ""}`, "data-testid": "ep-custom", onclick: () => { builder.load(freeBuilder(store.active, store.specType)); go("explorer"); renderList(); } },
        h("span", { class: "method m-any" }, icon("edit", 12)),
        h("span", { class: "ep-path" }, "Custom request"),
      ),
      groups.map((g) => {
        const isCollapsed = collapsed.has(g.tag) && query === "";
        return h(
          "div",
          { class: `ep-group${isCollapsed ? " collapsed" : ""}` },
          h("button", { type: "button", class: "ep-group-head", title: g.description ?? "", "aria-expanded": String(!isCollapsed), onclick: () => { if (collapsed.has(g.tag)) collapsed.delete(g.tag); else collapsed.add(g.tag); renderList(); } }, icon("chevronDown", 14, "caret"), h("span", null, g.tag), h("span", { class: "count" }, String(g.operations.length))),
          isCollapsed
            ? null
            : g.operations.map((op) => {
                const a = availability(op, caps, env);
                const indicators: Node[] = [];
                if (a.contract === "planned") indicators.push(h("span", { class: "ep-tag planned", title: "Planned: not implemented yet" }, "planned"));
                if (a.missingScopes.length) indicators.push(h("span", { class: "ep-ind scope", title: `Missing scope: ${a.missingScopes.join(", ")}` }, icon("lock", 12)));
                if (a.server !== "not-checked") indicators.push(h("span", { class: `ep-dot ${a.server}`, title: `On this server: ${a.server}${a.reasons.length ? ` · ${a.reasons.join(" ")}` : ""}` }));
                return h(
                  "a",
                  { href: `#/explorer/${encodeURIComponent(op.operationId)}`, class: `ep-item${op.operationId === selected ? " selected" : ""}${a.contract === "planned" ? " is-planned" : ""}`, "data-testid": `ep-${op.operationId}`, title: op.summary ?? op.operationId },
                  methodBadge(op.method),
                  h("span", { class: "ep-text" }, h("span", { class: "ep-path mono" }, op.path), op.summary ? h("span", { class: "ep-summary" }, op.summary) : null),
                  h("span", { class: "ep-indicators" }, indicators),
                );
              }),
        );
      }),
    );
  }

  async function loadSpec(type: SpecificationType): Promise<void> {
    try {
      spec = await store.spec(type);
      store.specType = type;
      specSelect.value = type;
      renderList();
    } catch (e) {
      replace(list, h("p", { class: "callout tone-danger" }, (e as Error).message));
    }
  }

  async function selectFromRoute(): Promise<void> {
    const id = route.params[0];
    if (!id) {
      if (store.lastEntry) showResult({ kind: "entry", entry: store.lastEntry });
      else showResult({ kind: "empty" });
      return;
    }
    let op = findOperation(store.specType, id);
    if (!op && store.specType === "release") {
      // Planned operations exist only in the preview specification.
      await loadSpec("preview");
      op = findOperation("preview", id);
    }
    if (!op) {
      toast(`Unknown operation ${id}.`, "danger");
      return;
    }
    if (store.builder?.operationId !== op.operationId || store.builder.spec !== store.specType) {
      builder.load(builderFromOperation(op, store.specType));
      showResult({ kind: "empty" });
    } else if (store.lastEntry) showResult({ kind: "entry", entry: store.lastEntry });
    else showResult({ kind: "empty" });
    renderList();
    setMobilePanel("request");
  }

  search.addEventListener("input", () => {
    query = search.value;
    renderList();
  });
  search.addEventListener("keydown", (e) => {
    if (e.key === "Enter") list.querySelector<HTMLAnchorElement>("a.ep-item")?.click();
  });
  specSelect.addEventListener("change", () => void (async () => {
    const type = specSelect.value as SpecificationType;
    await loadSpec(type);
    // The open operation follows the selected contract, so its form and help come from it.
    const b = store.builder;
    if (!b?.operationId || b.spec === type) return;
    const op = findOperation(type, b.operationId);
    if (op) builder.retarget(op, type);
    else toast(`${b.operationId} is not in the ${type} specification; the form keeps the ${b.spec} contract.`);
  })());

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "/" && document.activeElement?.tagName !== "INPUT" && document.activeElement?.tagName !== "TEXTAREA") {
      e.preventDefault();
      search.focus();
    }
  };
  document.addEventListener("keydown", onKey);
  const off = store.on(renderList);

  replace(host, h("div", { class: "explorer" }, mobileTabs, layout));
  renderFilters();
  void loadSpec(store.specType).then(selectFromRoute);
  return () => {
    off();
    document.removeEventListener("keydown", onKey);
  };
}

function resizable(layout: HTMLElement, handle: HTMLElement, variable: string, min: number, max: number, direction: 1 | -1): void {
  const saved = sessionStorageGet(variable);
  if (saved) layout.style.setProperty(variable, saved);
  handle.addEventListener("pointerdown", (e) => {
    e.preventDefault();
    handle.setPointerCapture(e.pointerId);
    const startX = e.clientX;
    const target = direction === 1 ? handle.previousElementSibling : handle.nextElementSibling;
    const start = (target as HTMLElement).getBoundingClientRect().width;
    const move = (ev: PointerEvent) => {
      const w = Math.max(min, Math.min(max, start + (ev.clientX - startX) * direction));
      layout.style.setProperty(variable, `${w}px`);
    };
    const up = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", up);
      sessionStorageSet(variable, layout.style.getPropertyValue(variable));
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", up);
  });
  handle.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    const target = direction === 1 ? handle.previousElementSibling : handle.nextElementSibling;
    const w = (target as HTMLElement).getBoundingClientRect().width + (e.key === "ArrowRight" ? 24 : -24) * direction;
    layout.style.setProperty(variable, `${Math.max(min, Math.min(max, w))}px`);
  });
}

// Panel widths only (layout preference, no data) for this tab.
function sessionStorageGet(k: string): string | null {
  try {
    return sessionStorage.getItem(`explorer-layout${k}`);
  } catch {
    return null;
  }
}
function sessionStorageSet(k: string, v: string): void {
  try {
    sessionStorage.setItem(`explorer-layout${k}`, v);
  } catch {
    // ignore
  }
}
