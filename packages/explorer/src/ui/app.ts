// The EasyInvoice API Explorer UI: shell (navigation, connection switcher, environment indicator, theme) and the
// view router. Every view talks only to the local Explorer server.

import { api, ExplorerApiError } from "./lib/api.ts";
import { h, replace } from "./lib/dom.ts";
import { icon } from "./lib/icons.ts";
import { go } from "./lib/navigate.ts";
import { parseRoute, type Route } from "./lib/router.ts";
import { store } from "./lib/store.ts";
import { setThemePreference, themePreference, type ThemePreference } from "./lib/theme.ts";
import { envBadge, toast } from "./lib/ui.ts";
import { mountDocs } from "./views/docs.ts";
import { mountExplorer } from "./views/explorer.ts";
import { mountHistory } from "./views/history.ts";
import { mountOverview } from "./views/overview.ts";
import { mountRunner } from "./views/runner.ts";
import { mountSettings } from "./views/settings.ts";

type Mount = (host: HTMLElement, route: Route) => void | (() => void);

const VIEWS: Record<Route["view"], { title: string; icon: string; mount: Mount }> = {
  overview: { title: "Overview", icon: "overview", mount: mountOverview },
  explorer: { title: "Explorer", icon: "explorer", mount: mountExplorer },
  history: { title: "History", icon: "history", mount: mountHistory },
  docs: { title: "Documentation", icon: "docs", mount: mountDocs },
  settings: { title: "Settings", icon: "settings", mount: mountSettings },
  runner: { title: "Test Runner", icon: "runner", mount: mountRunner },
};

const NAV: Array<Route["view"]> = ["overview", "explorer", "history", "docs", "settings"];

const root = document.getElementById("app") as HTMLElement;
const view = h("main", { class: "view", id: "view", tabindex: "-1" });
const title = h("h1", { class: "page-title" });
const connectionSlot = h("div", { class: "topbar-connection" });
const envBanner = h("div", { class: "env-banner", role: "note", hidden: true });
const navLinks = new Map<string, HTMLAnchorElement>();

function themeSwitch(): HTMLElement {
  const options: Array<[ThemePreference, string, string]> = [
    ["light", "sun", "Light theme"],
    ["system", "monitor", "Follow system theme"],
    ["dark", "moon", "Dark theme"],
  ];
  const group = h("div", { class: "segmented theme-switch", role: "radiogroup", "aria-label": "Theme" });
  const render = () =>
    replace(
      group,
      options.map(([value, ic, label]) =>
        h("button", { type: "button", role: "radio", "aria-checked": String(themePreference() === value), title: label, "aria-label": label, "data-testid": `theme-${value}`, class: themePreference() === value ? "active" : "", onclick: () => setThemePreference(value) }, icon(ic, 15)),
      ),
    );
  window.addEventListener("themechange", render);
  render();
  return group;
}

function shell(): void {
  const nav = h(
    "nav",
    { class: "nav", "aria-label": "Main" },
    NAV.map((v) => {
      const a = h("a", { href: `#/${v}`, class: "nav-link", "data-view": v }, icon(VIEWS[v].icon, 18), h("span", null, VIEWS[v].title));
      navLinks.set(v, a);
      return a;
    }),
    h("div", { class: "nav-sep" }),
    (() => {
      const a = h("a", { href: "#/runner", class: "nav-link soon", "data-view": "runner" }, icon("runner", 18), h("span", null, "Test Runner"), h("span", { class: "soon-badge" }, "M04"));
      navLinks.set("runner", a);
      return a;
    })(),
  );
  const contract = h("div", { class: "sidebar-foot" });
  const renderFoot = () => {
    const c = store.app?.contracts.release;
    replace(contract, h("div", { class: "foot-line" }, icon("layers", 14), h("span", null, "Contract "), h("strong", null, c?.revision ?? "–")), h("div", { class: "foot-line muted" }, `Explorer ${store.app?.version ?? ""}`));
  };
  store.on(renderFoot);

  root.append(
    h(
      "aside",
      { class: "sidebar" },
      h("a", { class: "brand", href: "#/overview", "aria-label": "EasyInvoice API Explorer home" }, h("img", { src: "/assets/logo.svg", alt: "", width: 30, height: 30 }), h("span", { class: "brand-text" }, h("strong", null, "EasyInvoice"), h("span", null, "API Explorer"))),
      nav,
      contract,
    ),
    h("div", { class: "main" }, h("header", { class: "topbar" }, title, h("div", { class: "topbar-right" }, connectionSlot, themeSwitch())), envBanner, view),
  );
}

function renderConnection(): void {
  const app = store.app;
  const active = store.active;
  const env = active?.environment ?? "demo";
  document.documentElement.dataset.env = active ? env : "none";
  envBanner.hidden = env !== "prod" || !active;
  if (active && env === "prod") {
    replace(envBanner, icon("alert", 16), h("strong", null, "PROD connection: "), "requests reach real business data. Every modifying request needs your explicit confirmation; automated writes are never sent.");
  }
  if (!app || app.connections.length === 0) {
    replace(connectionSlot, h("a", { class: "btn btn-primary btn-sm", href: "#/settings", "data-testid": "add-connection-top" }, icon("plus", 14), h("span", null, "Add connection")));
    return;
  }
  const select = h(
    "select",
    { class: "conn-select", "aria-label": "Active connection", "data-testid": "connection-switch", onchange: async (e: Event) => {
      const id = (e.target as HTMLSelectElement).value;
      try {
        await api.post(`/connections/${encodeURIComponent(id)}/activate`);
        await store.refresh();
        await store.loadOverview(id);
        store.emit();
      } catch (err) {
        toast((err as Error).message, "danger");
      }
    } },
    app.connections.map((c) => h("option", { value: c.id, selected: c.id === app.activeConnectionId }, `${c.name} · ${c.environment.toUpperCase()}`)),
  );
  const key = active?.key;
  const keyChip = h(
    "a",
    { href: "#/settings", class: `key-chip ${key?.present ? "ok" : "missing"}`, title: key?.present ? `API key in memory: ${key.hint}` : "No API key entered for this connection", "data-testid": "key-status" },
    icon("key", 14),
    h("span", null, key?.present ? "Key set" : "No key"),
  );
  replace(connectionSlot, active ? envBadge(env) : null, h("div", { class: "select-wrap" }, icon("server", 15), select, icon("chevronDown", 14, "select-caret")), keyChip);
}

let unmount: void | (() => void);
function route(): void {
  const r = parseRoute(location.hash);
  const v = VIEWS[r.view];
  if (typeof unmount === "function") unmount();
  for (const [name, a] of navLinks) a.classList.toggle("active", name === r.view);
  title.textContent = v.title;
  document.title = `${v.title} · EasyInvoice API Explorer`;
  replace(view);
  view.dataset.view = r.view;
  unmount = v.mount(view, r);
}

async function start(): Promise<void> {
  shell();
  store.on(renderConnection);
  try {
    await store.refresh();
    const a = store.active;
    if (a) await store.loadOverview(a.id);
  } catch (e) {
    const msg = e instanceof ExplorerApiError ? e.message : "The Explorer could not load its state.";
    replace(view, h("div", { class: "fatal" }, icon("alert", 24), h("p", null, msg)));
    return;
  }
  window.addEventListener("hashchange", route);
  if (!location.hash) history.replaceState(null, "", store.app?.connections.length ? "#/overview" : "#/settings");
  route();
  document.documentElement.classList.add("ready");
}

void start();
export { go };
