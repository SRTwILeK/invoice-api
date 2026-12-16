// Settings: connection profiles (create, rename, edit, delete, activate), API-key entry (memory only), theme and
// information about what the Explorer stores.

import type { ConnectionView, KeyStatus } from "../../server/types.ts";
import { api } from "../lib/api.ts";
import { h, replace } from "../lib/dom.ts";
import { icon } from "../lib/icons.ts";
import { go } from "../lib/navigate.ts";
import { store } from "../lib/store.ts";
import { setThemePreference, themePreference } from "../lib/theme.ts";
import { button, dialog, envBadge, field, pill, toast } from "../lib/ui.ts";
import { relativeTime } from "../lib/format.ts";

function envChooser(name: string, value: string): HTMLElement {
  return h(
    "div",
    { class: "env-choose", role: "radiogroup" },
    h("label", { class: "env-option demo" }, h("input", { type: "radio", name, value: "demo", checked: value === "demo", "data-testid": "env-demo" }), h("span", null, h("strong", null, "DEMO"), h("small", null, "Test data. The default."))),
    h("label", { class: "env-option prod" }, h("input", { type: "radio", name, value: "prod", checked: value === "prod", "data-testid": "env-prod" }), h("span", null, h("strong", null, "PROD"), h("small", null, "Real business data."))),
  );
}

/** The create/edit form. Resolves when saved or cancelled. */
export async function editConnection(existing?: ConnectionView): Promise<ConnectionView | undefined> {
  const name = h("input", { type: "text", value: existing?.name ?? "", placeholder: "My DEMO company", maxlength: 80, required: true, "data-testid": "conn-name" });
  const baseUrl = h("input", { type: "url", value: existing?.baseUrl ?? "", placeholder: "https://your-easyinvoice-server.example", required: true, spellcheck: "false", "data-testid": "conn-url" });
  const timeout = h("input", { type: "number", min: 1, max: 600, value: String(Math.round((existing?.timeoutMs ?? 30000) / 1000)), "data-testid": "conn-timeout" });
  const envName = `env-${Math.random().toString(36).slice(2)}`;
  const env = envChooser(envName, existing?.environment ?? "demo");
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const prodNote = h("p", { class: "callout tone-danger", hidden: (existing?.environment ?? "demo") !== "prod" }, icon("alert", 16), h("span", null, "PROD requests reach real business data. Modifying requests always need your confirmation, request by request."));
  env.addEventListener("change", () => (prodNote.hidden = (env.querySelector("input:checked") as HTMLInputElement | null)?.value !== "prod"));
  const keyNote = existing ? h("p", { class: "field-hint" }, "Changing the server or the environment forgets the API key entered for this connection.") : null;

  for (;;) {
    const choice = await dialog<"save">({
      title: existing ? `Edit connection` : "New connection",
      icon: "plug",
      body: [
        h("div", { class: "form" }, field("Name", name, undefined, true), field("Server URL", baseUrl, "The server address only; the Explorer adds /api/v1/{environment}/ itself. https:// is required (http:// only for localhost).", true), field("Environment", env), prodNote, field("Timeout (seconds)", timeout), keyNote, error),
      ],
      actions: [
        { label: "Cancel", value: undefined as never, kind: "secondary" },
        { label: existing ? "Save" : "Create connection", value: "save", kind: "primary", testid: "conn-save", enabledWhen: () => name.value.trim() !== "" && baseUrl.value.trim() !== "" },
      ],
    });
    if (choice !== "save") return undefined;
    const body = {
      name: name.value,
      baseUrl: baseUrl.value,
      environment: (env.querySelector("input:checked") as HTMLInputElement | null)?.value ?? "demo",
      timeoutMs: Math.max(1, Math.min(600, Number(timeout.value) || 30)) * 1000,
    };
    try {
      const saved = existing
        ? await api.patch<ConnectionView>(`/connections/${encodeURIComponent(existing.id)}`, body)
        : await api.post<ConnectionView>("/connections", body);
      await store.refresh();
      toast(existing ? "Connection saved." : "Connection created. Enter its API key to use it.", "success");
      return saved;
    } catch (e) {
      error.textContent = (e as Error).message;
      error.hidden = false;
    }
  }
}

function keyForm(c: ConnectionView): HTMLElement {
  const input = h("input", {
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: `inv_${c.environment}_<company>.<secret>`,
    "data-testid": "key-input",
    "aria-label": `API key for ${c.name}`,
  });
  const reveal = h("button", { type: "button", class: "icon-btn", title: "Show or hide", "aria-label": "Show or hide the key", onclick: () => (input.type = input.type === "password" ? "text" : "password") }, icon("eye", 16));
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const save = async () => {
    error.hidden = true;
    const value = input.value;
    input.value = "";
    try {
      await api.put<KeyStatus>(`/connections/${encodeURIComponent(c.id)}/key`, { apiKey: value });
      await store.refresh();
      toast("API key held in memory for this session.", "success");
    } catch (e) {
      error.textContent = (e as Error).message;
      error.hidden = false;
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void save();
  });
  if (c.key.present) {
    return h(
      "div",
      { class: "key-row" },
      pill("Key in memory", "success", "key"),
      h("code", { class: "key-hint", "data-testid": "key-hint" }, c.key.hint ?? ""),
      button("Forget key", { small: true, kind: "ghost", icon: "x", testid: "key-forget", onClick: async () => {
        await api.del(`/connections/${encodeURIComponent(c.id)}/key`);
        store.overviews.delete(c.id);
        await store.refresh();
        toast("Key removed from memory.");
      } }),
    );
  }
  return h(
    "div",
    { class: "key-form" },
    h("div", { class: "input-with-btn" }, input, reveal),
    button("Use key", { kind: "primary", small: true, icon: "key", testid: "key-save", onClick: () => void save() }),
    error,
  );
}

function connectionCard(c: ConnectionView, active: boolean): HTMLElement {
  return h(
    "article",
    { class: `card conn-card${active ? " active" : ""} env-${c.environment}`, "data-testid": `conn-${c.name}` },
    h(
      "header",
      { class: "conn-head" },
      h("div", { class: "conn-title" }, h("h3", null, c.name), envBadge(c.environment), active ? pill("Active", "info") : null),
      h(
        "div",
        { class: "conn-actions" },
        active ? null : button("Use", { small: true, kind: "secondary", testid: "conn-activate", onClick: async () => {
          await api.post(`/connections/${encodeURIComponent(c.id)}/activate`);
          await store.refresh();
          await store.loadOverview(c.id);
          store.emit();
        } }),
        button("Edit", { small: true, kind: "ghost", icon: "edit", testid: "conn-edit", onClick: () => void editConnection(c) }),
        button("Delete", { small: true, kind: "ghost", icon: "trash", testid: "conn-delete", onClick: async () => {
          const ok = await dialog({ title: `Delete “${c.name}”?`, icon: "trash", tone: "danger", body: [h("p", null, "The profile and the key held in memory for it are removed. History entries stay until you clear the history.")], actions: [{ label: "Cancel", value: false }, { label: "Delete", value: true, kind: "danger", testid: "confirm-delete" }] });
          if (!ok) return;
          await api.del(`/connections/${encodeURIComponent(c.id)}`);
          store.overviews.delete(c.id);
          await store.refresh();
          toast("Connection deleted.");
        } }),
      ),
    ),
    h("div", { class: "conn-url mono" }, icon("server", 14), c.baseUrl, h("span", { class: "muted" }, `/api/v1/${c.environment}/`)),
    h("div", { class: "conn-meta muted" }, `Timeout ${Math.round(c.timeoutMs / 1000)} s · ${c.lastCheck ? `last tested ${relativeTime(c.lastCheck.checkedAt)} (${c.lastCheck.ok ? "connected" : "failed"})` : "not tested in this session"}`),
    h("div", { class: "conn-key" }, h("span", { class: "field-label" }, "API key"), keyForm(c)),
  );
}

export function mountSettings(host: HTMLElement): () => void {
  const list = h("div", { class: "conn-list" });
  const info = h("div", { class: "card prose-small" });
  const themeOptions = h("div", { class: "segmented big" });

  const render = () => {
    const app = store.app;
    if (!app) return;
    replace(
      list,
      app.connections.length === 0
        ? h("div", { class: "card onboarding" }, h("div", { class: "onboarding-icon" }, icon("plug", 26)), h("div", null, h("h3", null, "Connect to an EasyInvoice server"), h("p", null, "Create a connection with your server's address. DEMO is the default environment. Then enter a DEMO API key that you created in EasyInvoice: it stays in this session's memory only.")), button("New connection", { kind: "primary", icon: "plus", testid: "new-connection", onClick: () => void editConnection() }))
        : app.connections.map((c) => connectionCard(c, c.id === app.activeConnectionId)),
    );
    replace(
      themeOptions,
      (["system", "light", "dark"] as const).map((t) =>
        h("button", { type: "button", class: themePreference() === t ? "active" : "", onclick: () => { setThemePreference(t); render(); } }, icon(t === "system" ? "monitor" : t === "light" ? "sun" : "moon", 15), h("span", null, t === "system" ? "System" : t === "light" ? "Light" : "Dark")),
      ),
    );
    replace(
      info,
      h("h3", null, icon("lock", 16), " What the Explorer keeps"),
      h(
        "ul",
        { class: "checklist" },
        h("li", null, h("strong", null, "API keys: "), "in the memory of the local Explorer process only. Never written to disk, the browser's storage, logs, history or generated code. Enter them again after a restart."),
        h("li", null, h("strong", null, "Connection profiles: "), app.persistence.enabled ? ["saved without keys in ", h("code", null, app.persistence.location ?? "")] : "kept in memory only (started with --no-persist)."),
        h("li", null, h("strong", null, "Request history: "), "in memory for this session only; credentials are redacted. Clear it any time on the History page."),
        h("li", null, h("strong", null, "Network: "), "the page talks only to the local Explorer on this computer; API requests go out only to your configured server. No analytics, telemetry or remote scripts."),
      ),
      h("p", { class: "muted small" }, `Explorer ${app.version} · release contract ${app.contracts.release.revision ?? "–"} · preview contract ${app.contracts.preview.revision ?? "–"}`),
    );
  };
  const off = store.on(render);
  replace(
    host,
    h(
      "div",
      { class: "page settings" },
      h("section", { class: "section" }, h("div", { class: "section-head" }, h("div", null, h("h2", null, "Connections"), h("p", { class: "muted" }, "Profiles for your EasyInvoice servers. Switch between them in the top bar.")), button("New connection", { kind: "primary", icon: "plus", testid: "new-connection-top", onClick: () => void editConnection() })), list),
      h("section", { class: "section" }, h("div", { class: "section-head" }, h("div", null, h("h2", null, "Appearance"), h("p", { class: "muted" }, "Follow the system setting, or choose a theme."))), themeOptions),
      h("section", { class: "section" }, h("div", { class: "section-head" }, h("div", null, h("h2", null, "Privacy and storage"))), info),
      h("p", { class: "muted small" }, "Need help? ", h("a", { href: "#/docs/getting-started" }, "Getting started"), " · ", h("a", { href: "#/docs/api-keys" }, "API keys"), " · ", h("a", { href: "#/docs/environments" }, "DEMO and PROD")),
    ),
  );
  render();
  void go;
  return off;
}
