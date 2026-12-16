// Settings: connection profiles (create, rename, edit, delete, activate), API keys (for the session, or saved in
// the operating system's credential store when the developer chooses to remember them), theme and information
// about what the Explorer stores. The page never receives a key back from the server, only its status.

import type { AppState, ConnectionView, CredentialStorageView, KeyChangeResult, OverviewView } from "../../server/types.ts";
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
  const keyNote = existing ? h("p", { class: "field-hint" }, existing.key.storage === "device" ? "Changing the server or the environment removes this connection's API key, including the key saved on this device. Renaming keeps it." : "Changing the server or the environment forgets the API key entered for this connection.") : null;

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
      if (saved.warning) toast(saved.warning, "danger");
      return saved;
    } catch (e) {
      error.textContent = (e as Error).message;
      error.hidden = false;
    }
  }
}

/** The sentence below the "Remember" checkbox: where the key goes, in one line. */
function storageNote(storage: CredentialStorageView): string {
  return storage.available
    ? `Checked: saved in the ${storage.name} on this computer and used again after a restart. Unchecked: kept for this session only.`
    : `Saving keys is not available (${storage.reason ?? "no credential store"}). The key is kept for this session only.`;
}

/** Key entry: shown when there is no key, or when the developer replaces one. */
function keyEntry(c: ConnectionView, storage: CredentialStorageView, onCancel?: () => void): HTMLElement {
  const input = h("input", {
    type: "password",
    autocomplete: "off",
    spellcheck: "false",
    placeholder: `inv_${c.environment}_<company>.<secret>`,
    "data-testid": "key-input",
    "aria-label": `API key for ${c.name}`,
  });
  const reveal = h("button", { type: "button", class: "icon-btn", title: "Show or hide", "aria-label": "Show or hide the key", onclick: () => (input.type = input.type === "password" ? "text" : "password") }, icon("eye", 16));
  const remember = h("input", { type: "checkbox", checked: storage.available, disabled: !storage.available, "data-testid": "key-remember" });
  const error = h("p", { class: "form-error", role: "alert", hidden: true });
  const save = async () => {
    error.hidden = true;
    const value = input.value;
    input.value = "";
    try {
      const r = await api.put<KeyChangeResult>(`/connections/${encodeURIComponent(c.id)}/key`, { apiKey: value, remember: remember.checked && storage.available });
      store.overviews.delete(c.id);
      await store.refresh();
      if (r.warning) toast(r.warning, "danger");
      else toast(r.storage === "device" ? `API key saved in the ${storage.name}.` : "API key held in memory for this session.", "success");
    } catch (e) {
      error.textContent = (e as Error).message;
      error.hidden = false;
    }
  };
  input.addEventListener("keydown", (e) => {
    if (e.key === "Enter") void save();
  });
  return h(
    "div",
    { class: "key-form" },
    h("div", { class: "input-with-btn" }, input, reveal),
    h("div", { class: "key-buttons" }, button("Use key", { kind: "primary", small: true, icon: "key", testid: "key-save", onClick: () => void save() }), onCancel ? button("Cancel", { kind: "ghost", small: true, testid: "key-cancel", onClick: onCancel }) : null),
    h("div", { class: "key-remember" }, h("label", { class: "check" }, remember, "Remember API key on this device"), h("p", { class: "field-hint", "data-testid": "key-storage-note" }, storageNote(storage))),
    error,
  );
}

function keyForm(c: ConnectionView, app: AppState): HTMLElement {
  const storage = app.credentialStorage;
  if (!c.key.present) return keyEntry(c, storage);
  const host = h("div", { class: "key-block" });
  const saved = c.key.storage === "device";
  const status = h(
    "div",
    { class: "key-row" },
    saved ? pill("Saved on this device", "success", "lock") : pill("This session only", "info", "key"),
    c.key.hint
      ? h("code", { class: "key-hint", "data-testid": "key-hint" }, c.key.hint)
      : h("span", { class: "muted small", "data-testid": "key-not-loaded" }, storage.available ? `In the ${storage.name}; read when first used.` : `In the ${storage.name}, which is not available now.`),
    button("Test connection", { small: true, kind: "secondary", icon: "activity", testid: "key-test", onClick: async () => {
      try {
        const o = await api.post<OverviewView>(`/connections/${encodeURIComponent(c.id)}/test`);
        store.overviews.set(c.id, o);
        toast(o.ok ? `Connected: ${c.name}.` : "The connection test failed. See the Overview for details.", o.ok ? "success" : "danger");
      } catch (e) {
        toast((e as Error).message, "danger");
      }
      await store.refresh();
    } }),
    button("Replace key", { small: true, kind: "ghost", icon: "edit", testid: "key-replace", onClick: () => replace(host, keyEntry(c, storage, () => replace(host, status))) }),
    button(saved ? "Remove saved key" : "Forget key", { small: true, kind: "ghost", icon: "x", testid: "key-forget", onClick: async () => {
      const r = await api.del<KeyChangeResult>(`/connections/${encodeURIComponent(c.id)}/key`);
      store.overviews.delete(c.id);
      await store.refresh();
      if (r.warning) toast(r.warning, "danger");
      else toast(saved ? `Key removed from this session and from the ${storage.name}.` : "Key removed from memory.");
    } }),
  );
  replace(host, status);
  return host;
}

function connectionCard(c: ConnectionView, active: boolean, app: AppState): HTMLElement {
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
          const ok = await dialog({ title: `Delete “${c.name}”?`, icon: "trash", tone: "danger", body: [h("p", null, c.key.storage === "device" ? "The profile and its API key are removed, in memory and from this device's credential store. History entries stay until you clear the history." : "The profile and the key held in memory for it are removed. History entries stay until you clear the history.")], actions: [{ label: "Cancel", value: false }, { label: "Delete", value: true, kind: "danger", testid: "confirm-delete" }] });
          if (!ok) return;
          const r = await api.del<{ warning?: string }>(`/connections/${encodeURIComponent(c.id)}`);
          store.overviews.delete(c.id);
          await store.refresh();
          toast("Connection deleted.");
          if (r.warning) toast(r.warning, "danger");
        } }),
      ),
    ),
    h("div", { class: "conn-url mono" }, icon("server", 14), c.baseUrl, h("span", { class: "muted" }, `/api/v1/${c.environment}/`)),
    h("div", { class: "conn-meta muted" }, `Timeout ${Math.round(c.timeoutMs / 1000)} s · ${c.lastCheck ? `last tested ${relativeTime(c.lastCheck.checkedAt)} (${c.lastCheck.ok ? "connected" : "failed"})` : "not tested in this session"}`),
    h("div", { class: "conn-key" }, h("span", { class: "field-label" }, "API key"), keyForm(c, app)),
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
        ? h("div", { class: "card onboarding" }, h("div", { class: "onboarding-icon" }, icon("plug", 26)), h("div", null, h("h3", null, "Connect to an EasyInvoice server"), h("p", null, "Create a connection with your server's address. DEMO is the default environment. Then enter a DEMO API key that you created in EasyInvoice: for this session only, or saved in your system's credential store if you choose to remember it.")), button("New connection", { kind: "primary", icon: "plus", testid: "new-connection", onClick: () => void editConnection() }))
        : app.connections.map((c) => connectionCard(c, c.id === app.activeConnectionId, app)),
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
        h("li", null, h("strong", null, "API keys: "), app.credentialStorage.available ? `in the memory of the local Explorer process for the session; a key you choose to remember is saved in the ${app.credentialStorage.name} and read from there when first needed after a restart.` : `in the memory of the local Explorer process for the session only; enter them again after a restart. Saving keys is not available: ${app.credentialStorage.reason ?? "no credential store"}.`, " Never written to a file, the browser's storage, logs, history or generated code, and never sent to this page."),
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
