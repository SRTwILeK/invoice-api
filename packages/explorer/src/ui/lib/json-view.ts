// A formatted, collapsible JSON view built as DOM (values are text nodes, never markup).

import { h } from "./dom.ts";

function scalar(value: unknown): HTMLElement {
  if (value === null) return h("span", { class: "j-null" }, "null");
  switch (typeof value) {
    case "string":
      return h("span", { class: "j-str" }, JSON.stringify(value));
    case "number":
      return h("span", { class: "j-num" }, String(value));
    case "boolean":
      return h("span", { class: "j-bool" }, String(value));
    default:
      return h("span", null, String(value));
  }
}

function node(value: unknown, key: string | undefined, last: boolean, depth: number): HTMLElement {
  const keyEl = key === undefined ? null : [h("span", { class: "j-key" }, JSON.stringify(key)), h("span", { class: "j-punct" }, ": ")];
  const comma = last ? null : h("span", { class: "j-punct" }, ",");
  if (value === null || typeof value !== "object") return h("div", { class: "j-line" }, keyEl, scalar(value), comma);
  const isArray = Array.isArray(value);
  const entries: Array<[string | undefined, unknown]> = isArray ? (value as unknown[]).map((v) => [undefined, v]) : Object.entries(value as object);
  const [open, close] = isArray ? ["[", "]"] : ["{", "}"];
  if (entries.length === 0) return h("div", { class: "j-line" }, keyEl, h("span", { class: "j-punct" }, open + close), comma);
  const children = h("div", { class: "j-children" }, entries.map(([k, v], i) => node(v, k, i === entries.length - 1, depth + 1)));
  const summary = h("span", { class: "j-summary" }, isArray ? ` ${entries.length} items ` : ` ${entries.length} keys `);
  const block = h("div", { class: `j-block${depth > 3 ? " collapsed" : ""}` });
  const toggle = h("button", { class: "j-toggle", type: "button", "aria-label": "Collapse or expand", onclick: () => block.classList.toggle("collapsed") });
  block.append(
    h("div", { class: "j-line" }, toggle, keyEl, h("span", { class: "j-punct" }, open), summary, h("span", { class: "j-punct j-close-inline" }, close), h("span", { class: "j-comma-inline" }, comma ? "," : "")),
    children,
    h("div", { class: "j-line j-close" }, h("span", { class: "j-punct" }, close), comma),
  );
  return block;
}

export function jsonView(value: unknown): HTMLElement {
  return h("div", { class: "json-view mono" }, node(value, undefined, true, 0));
}
