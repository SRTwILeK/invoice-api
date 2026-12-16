// Shared UI pieces: badges, toasts, dialogs, empty states, key/value lists.

import { h } from "./dom.ts";
import { icon } from "./icons.ts";

export function methodBadge(method: string): HTMLElement {
  return h("span", { class: `method m-${method.toLowerCase()}` }, method);
}

export function envBadge(env: string, large = false): HTMLElement {
  return h("span", { class: `env-badge env-${env}${large ? " large" : ""}`, title: env === "prod" ? "PROD: real business data" : "DEMO: test data, safe to experiment" }, env.toUpperCase());
}

export function pill(text: string, tone: string, iconName?: string): HTMLElement {
  return h("span", { class: `pill tone-${tone}` }, iconName ? icon(iconName, 13) : null, text);
}

export function emptyState(iconName: string, title: string, text: string, ...actions: HTMLElement[]): HTMLElement {
  return h("div", { class: "empty" }, h("div", { class: "empty-icon" }, icon(iconName, 28)), h("h3", null, title), h("p", null, text), actions.length ? h("div", { class: "empty-actions" }, actions) : null);
}

export function button(label: string, opts: { icon?: string; kind?: "primary" | "secondary" | "ghost" | "danger"; onClick?: () => void; title?: string; small?: boolean; type?: "button" | "submit"; disabled?: boolean; testid?: string } = {}): HTMLButtonElement {
  return h(
    "button",
    {
      type: opts.type ?? "button",
      class: `btn btn-${opts.kind ?? "secondary"}${opts.small ? " btn-sm" : ""}`,
      title: opts.title,
      disabled: opts.disabled === true,
      "data-testid": opts.testid,
      onclick: opts.onClick ? () => opts.onClick?.() : undefined,
    },
    opts.icon ? icon(opts.icon, opts.small ? 14 : 16) : null,
    label ? h("span", null, label) : null,
  );
}

export function iconButton(name: string, label: string, onClick: () => void, testid?: string): HTMLButtonElement {
  return h("button", { type: "button", class: "icon-btn", title: label, "aria-label": label, onclick: onClick, "data-testid": testid }, icon(name, 16));
}

export function kv(rows: Array<[string, Node | string | number | undefined | null]>): HTMLElement {
  return h(
    "dl",
    { class: "kv" },
    rows.map(([k, v]) => [h("dt", null, k), h("dd", null, v === undefined || v === null || v === "" ? h("span", { class: "muted" }, "–") : v)]),
  );
}

let toastHost: HTMLElement | undefined;
export function toast(message: string, tone: "success" | "danger" | "info" = "info"): void {
  if (!toastHost) {
    toastHost = h("div", { class: "toasts", role: "status", "aria-live": "polite" });
    document.body.appendChild(toastHost);
  }
  const t = h("div", { class: `toast tone-${tone}` }, icon(tone === "success" ? "check" : tone === "danger" ? "alert" : "info", 16), h("span", null, message));
  toastHost.appendChild(t);
  while (toastHost.children.length > 3) toastHost.firstElementChild?.remove();
  setTimeout(() => t.classList.add("leaving"), 3200);
  setTimeout(() => t.remove(), 3600);
}

/** A modal dialog. Resolves with the value of the button pressed, or undefined when dismissed. */
export function dialog<T>(opts: {
  title: string;
  icon?: string;
  tone?: "danger" | "info";
  body: Node[];
  actions: Array<{ label: string; value: T; kind?: "primary" | "secondary" | "danger"; enabledWhen?: () => boolean; testid?: string }>;
  wide?: boolean;
}): Promise<T | undefined> {
  return new Promise((resolve) => {
    const d = h("dialog", { class: `modal${opts.tone ? ` modal-${opts.tone}` : ""}${opts.wide ? " modal-wide" : ""}` });
    const buttons = opts.actions.map((a) =>
      h("button", { type: "button", class: `btn btn-${a.kind ?? "secondary"}`, "data-testid": a.testid, onclick: () => finish(a.value) }, a.label),
    );
    const refresh = () => opts.actions.forEach((a, i) => ((buttons[i] as HTMLButtonElement).disabled = a.enabledWhen ? !a.enabledWhen() : false));
    d.addEventListener("input", refresh);
    d.addEventListener("change", refresh);
    let done = false;
    const finish = (value: T | undefined) => {
      if (done) return;
      done = true;
      d.close();
      d.remove();
      resolve(value);
    };
    d.addEventListener("cancel", (e) => {
      e.preventDefault();
      finish(undefined);
    });
    d.append(
      h("header", { class: "modal-head" }, opts.icon ? h("span", { class: "modal-icon" }, icon(opts.icon, 20)) : null, h("h2", null, opts.title)),
      h("div", { class: "modal-body" }, opts.body),
      h("footer", { class: "modal-foot" }, buttons),
    );
    document.body.appendChild(d);
    refresh();
    d.showModal();
  });
}

export function field(label: string, control: HTMLElement, hint?: string | Node, required = false): HTMLElement {
  return h("label", { class: "field" }, h("span", { class: "field-label" }, label, required ? h("span", { class: "req", title: "required" }, " *") : null), control, hint ? h("span", { class: "field-hint" }, hint) : null);
}
