// The request body form in the DOM, generated from the operation's schema (model.ts). It reads the body's JSON
// value and reports every edit as a new value; it holds no copy of the request. Untouched fields are omitted from
// the body; an emptied text field is an empty string; null is set explicitly. Field errors (the Core's validation
// of the prepared request, or the server's validation_failed details) are shown next to the controls and can be
// refreshed without rebuilding the form, so typing is never interrupted.

import { h } from "../dom.ts";
import { helpButton } from "../help.ts";
import { fieldHelp, type HelpContent } from "../help-content.ts";
import { icon } from "../icons.ts";
import { button, iconButton, pill } from "../ui.ts";
import { getAt, inspect, matches, pathKey, setAt, deleteAt, moveAt, type FieldErrors, type FieldModel, type Json, type Path, type PropertyModel } from "./model.ts";

export interface FormOptions {
  readonly model: FieldModel;
  readonly value: unknown;
  /**
   * A new body value. `key` is the field that changed; `structural` is true when the form must be rebuilt (a field
   * appeared or disappeared, an item was added, a choice changed), false while text is typed into a control.
   */
  readonly onChange: (next: unknown, key: string, structural: boolean) => void;
}

export interface FormHandle {
  readonly element: HTMLElement;
  /** Shows these errors next to their fields; errors of fields that are not on the form go to the form's summary. */
  setErrors(errors: FieldErrors): void;
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const text = (v: unknown): string => (typeof v === "string" ? v : JSON.stringify(v));

function typeLabel(m: FieldModel): string {
  const t =
    m.kind === "decimal" ? "decimal string"
    : m.kind === "enum" ? "one of the values"
    : m.kind === "dictionary" ? "key → value"
    : m.kind === "array" ? `list of ${m.items ? typeLabel(m.items) : "values"}`
    : m.kind === "unsupported" ? "JSON"
    : m.kind;
  return [t, m.format, m.nullable ? "or null" : undefined].filter(Boolean).join(" · ");
}

function stateText(v: unknown, m: FieldModel): string | undefined {
  if (v === undefined) return m.schema.default !== undefined ? `omitted · server default ${text(m.schema.default)}` : "omitted";
  if (v === null) return "null";
  if (v === "") return "empty string";
  return undefined;
}

export function renderForm(opts: FormOptions): FormHandle {
  let value = opts.value;
  const errorSlots = new Map<string, HTMLElement>();
  const summary = h("div", { class: "sf-summary", "data-testid": "form-errors", hidden: true });

  const change = (next: unknown, path: Path, structural: boolean) => {
    value = next;
    opts.onChange(next, pathKey(path), structural);
  };
  const set = (path: Path, v: unknown, structural = true) => change(setAt(value, path, v), path, structural);
  const omit = (path: Path) => change(deleteAt(value, path), path, true);

  function errorSlot(path: Path): HTMLElement {
    const key = pathKey(path);
    const el = h("p", { class: "sf-err", role: "alert", "data-testid": `err:${key}`, hidden: true });
    errorSlots.set(key, el);
    return el;
  }

  function help(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined): HTMLButtonElement {
    const key = pathKey(path);
    return helpButton(key || "Request body", (): HelpContent => {
      const base = fieldHelp({ path: key, name, depth: path.length, required, schema: m.schema, type: typeLabel(m) });
      const facts = [...base.facts];
      if (m.nullable && !facts.some((f) => f.label === "Type" && f.value.includes("null"))) facts.push({ label: "Null", value: "accepted" });
      if (unavailable) facts.unshift({ label: "Availability", value: "documented as not available in this contract revision" });
      const rules = parent && typeof parent.schema.description === "string" ? parent.schema.description : undefined;
      if (rules) facts.push({ label: "Rules of the enclosing object", value: rules });
      return { ...base, facts };
    }, `fhelp:${key}`);
  }

  function label(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined, v: unknown): HTMLElement {
    const st = stateText(v, m);
    return h(
      "div",
      { class: "sf-label" },
      h("code", { class: "sf-name" }, name),
      required ? h("span", { class: "req", title: "required" }, "*") : null,
      help(path, name, required, m, parent, unavailable),
      h("small", { class: "muted" }, typeLabel(m)),
      unavailable ? pill("not available", "warn") : null,
      st ? h("span", { class: `sf-state${v === undefined ? " omitted" : ""}`, "data-testid": `state:${pathKey(path)}` }, st) : null,
    );
  }

  /** A JSON editor for a part the form cannot show as controls; the reason is stated, the value kept. */
  function rawField(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, reason: string, v: unknown): HTMLElement {
    const err = h("p", { class: "sf-err", role: "alert", hidden: true });
    const ta = h("textarea", { class: "mono sf-raw-input", rows: 4, spellcheck: "false", "data-testid": `f:${pathKey(path)}`, "aria-label": `${pathKey(path)} as JSON` }, v === undefined ? "" : JSON.stringify(v, null, 2));
    ta.addEventListener("change", () => {
      if (ta.value.trim() === "") return omit(path);
      try {
        const parsed = JSON.parse(ta.value) as Json;
        err.hidden = true;
        set(path, parsed);
      } catch (e) {
        err.textContent = `Not valid JSON: ${(e as Error).message}. Not applied.`;
        err.hidden = false;
      }
    });
    return h(
      "div",
      { class: "sf-field sf-rawfield", "data-key": pathKey(path) },
      label(path, name, required, m, parent, undefined, v),
      h("p", { class: "sf-note" }, icon("info", 13), h("span", null, `Shown as JSON: ${reason}. The Core validates it like any other field.`)),
      ta,
      err,
      errorSlot(path),
    );
  }

  function omitButton(path: Path, v: unknown): HTMLElement | null {
    return v === undefined ? null : iconButton("x", "Omit this field (remove it from the body)", () => omit(path), `omit:${pathKey(path)}`);
  }

  function nullButton(path: Path, m: FieldModel, v: unknown): HTMLElement | null {
    return m.nullable && v !== null ? h("button", { type: "button", class: "btn btn-ghost btn-sm sf-null", title: "Send null", "data-testid": `null:${pathKey(path)}`, onclick: () => set(path, null) }, "null") : null;
  }

  function primitive(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined): HTMLElement {
    const v = getAt(value, path);
    const key = pathKey(path);
    const row = h("div", { class: `sf-field${required ? " sf-required" : ""}${unavailable ? " sf-unavail" : ""}`, "data-key": key });
    const lab = label(path, name, required, m, parent, unavailable, v);
    const refreshState = (nv: unknown) => {
      const old = lab.querySelector(".sf-state");
      const st = stateText(nv, m);
      if (old) old.remove();
      if (st) lab.append(h("span", { class: `sf-state${nv === undefined ? " omitted" : ""}`, "data-testid": `state:${key}` }, st));
    };
    let control: HTMLElement;
    if (m.kind === "boolean" || m.kind === "enum" || m.kind === "const") {
      const values: Json[] = m.kind === "boolean" ? [true, false] : m.kind === "const" ? [m.constValue as Json] : [...(m.enumValues ?? [])];
      const current = v === undefined ? "omit" : v === null ? "null" : String(values.findIndex((x) => x === v));
      const sel = h(
        "select",
        { "data-testid": `f:${key}`, "aria-label": key, onchange: (e: Event) => {
          const choice = (e.target as HTMLSelectElement).value;
          if (choice === "omit") omit(path);
          else if (choice === "null") set(path, null);
          else if (choice !== "-1") set(path, values[Number(choice)]);
        } },
        h("option", { value: "omit", selected: current === "omit" }, m.schema.default !== undefined ? `— omitted (default ${text(m.schema.default)}) —` : "— omitted —"),
        values.map((x, i) => h("option", { value: String(i), selected: current === String(i) }, text(x))),
        m.nullable ? h("option", { value: "null", selected: current === "null" }, "null") : null,
        current === "-1" ? h("option", { value: "-1", selected: true }, `${text(v)} (not an accepted value)`) : null,
      );
      control = sel;
    } else {
      const numeric = m.kind === "integer" || m.kind === "number";
      const shown = v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v);
      const type =
        m.format === "email" ? "email"
        : m.format === "uri" || m.format === "url" ? "url"
        : m.format === "date" && (v === undefined || v === null || /^\d{4}-\d{2}-\d{2}$/.test(String(v))) ? "date"
        : "text";
      const input = h("input", {
        type,
        value: shown,
        spellcheck: "false",
        autocomplete: "off",
        inputmode: numeric || m.kind === "decimal" ? "decimal" : undefined,
        placeholder: v === null ? "null" : m.format === "date-time" ? "2026-01-31T09:00:00Z" : m.kind === "decimal" ? "e.g. 10.00" : "",
        disabled: v === null,
        "data-testid": `f:${key}`,
        "aria-label": key,
      });
      input.addEventListener("input", () => {
        const t = input.value;
        let nv: unknown;
        if (numeric) {
          // Numbers are numbers in the body; text that is not a number is kept as typed, and the Core says so.
          if (t.trim() === "") nv = undefined;
          else if (m.kind === "integer" ? /^-?\d+$/.test(t.trim()) : /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(t.trim())) nv = Number(t.trim());
          else nv = t;
        } else nv = t; // strings, decimal strings, dates: always the text as typed, never converted
        change(nv === undefined ? deleteAt(value, path) : setAt(value, path, nv), path, false);
        refreshState(nv);
        omitSlot.replaceChildren(...[omitButton(path, nv)].filter((x): x is HTMLElement => x !== null));
      });
      control = input;
    }
    const omitSlot = h("span", { class: "sf-omit" }, omitButton(path, v));
    row.append(lab, h("div", { class: "sf-control" }, control, nullButton(path, m, v), omitSlot));
    if (v !== undefined && !matches(v, m)) row.append(h("p", { class: "sf-note tone-warn" }, `The body has ${text(v)} here, which is not a ${typeLabel(m)}; it is kept until you change it.`));
    row.append(errorSlot(path));
    return row;
  }

  function field(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined): HTMLElement {
    const v = getAt(value, path);
    if (m.kind === "unsupported") return rawField(path, name, required, m, parent, m.reason ?? "this structure is not supported by the form", v);
    if ((m.kind === "object" || m.kind === "dictionary" || m.kind === "array") && v !== undefined && v !== null && !matches(v, m)) {
      return rawField(path, name, required, m, parent, `the value does not have the structure of the schema (${typeLabel(m)})`, v);
    }
    if (m.kind === "object") return objectGroup(path, name, required, m, parent, unavailable);
    if (m.kind === "array") return arrayGroup(path, name, required, m, parent, unavailable);
    if (m.kind === "dictionary") return dictionaryGroup(path, name, required, m, parent, unavailable);
    return primitive(path, name, required, m, parent, unavailable);
  }

  function groupHead(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined, v: unknown, extra: Array<HTMLElement | null> = []): HTMLElement {
    return h(
      "legend",
      { class: "sf-legend" },
      h("code", { class: "sf-name" }, name),
      required ? h("span", { class: "req", title: "required" }, "*") : null,
      help(path, name, required, m, parent, unavailable),
      h("small", { class: "muted" }, typeLabel(m)),
      unavailable ? pill("not available", "warn") : null,
      v === null ? h("span", { class: "sf-state" }, "null") : null,
      ...extra,
      v !== undefined && !required ? omitButton(path, v) : null,
    );
  }

  function rules(m: FieldModel): HTMLElement | null {
    const d = typeof m.schema.description === "string" ? m.schema.description.trim() : "";
    const notes: HTMLElement[] = [];
    if (d) notes.push(h("p", { class: "sf-rules", "data-testid": "sf-rules" }, icon("info", 13), h("span", null, d)));
    if (m.conditional) notes.push(h("p", { class: "sf-note tone-warn" }, icon("alert", 13), h("span", null, "This object has conditional rules (if / then / dependent fields) that the form does not apply; the Core's validation checks them.")));
    return notes.length ? h("div", null, notes) : null;
  }

  function objectBody(path: Path, m: FieldModel, v: unknown): HTMLElement[] {
    const parts: HTMLElement[] = [];
    const req = m.properties.filter((p) => p.required);
    const opt = m.properties.filter((p) => !p.required && !p.unavailable);
    const unav = m.properties.filter((p) => !p.required && p.unavailable);
    const render = (p: PropertyModel) => field([...path, p.name], p.name, p.required, p.model, m, p.unavailable);
    for (const p of req) parts.push(render(p));
    if (opt.length) {
      const set = opt.filter((p) => getAt(v, [p.name]) !== undefined).length;
      const key = pathKey(path);
      const details = h(
        "details",
        { class: "sf-optional", "data-testid": `opt:${key}`, open: req.length === 0 || set > 0 || openSections.has(key) },
        h("summary", null, `Optional fields (${opt.length}${set ? `, ${set} set` : ""})`),
        h("p", { class: "field-hint" }, "Only fields you fill are sent; untouched fields are omitted."),
        opt.map(render),
      );
      details.addEventListener("toggle", () => (details.open ? openSections.add(key) : openSections.delete(key)));
      parts.push(details);
    }
    if (unav.length) {
      parts.push(
        h(
          "details",
          { class: "sf-unavailable", "data-testid": `unav:${pathKey(path)}` },
          h("summary", null, `Not available in this contract revision (${unav.length})`),
          h("p", { class: "field-hint" }, "The contract documents these fields but says a value is refused for now (see each field's help). They stay editable for negative tests."),
          unav.map(render),
        ),
      );
    }
    if (isObj(v)) {
      const known = new Set(m.properties.map((p) => p.name));
      if (m.additional) {
        const extra = Object.keys(v).filter((k) => !known.has(k));
        if (extra.length) parts.push(dictionaryRows(path, m.additional, m, extra));
      } else {
        const unknown = Object.keys(v).filter((k) => !known.has(k));
        if (unknown.length) parts.push(h("p", { class: "sf-note tone-warn", "data-testid": `unknown:${pathKey(path)}` }, icon("alert", 13), h("span", null, `Also in the body, not described by the schema: ${unknown.join(", ")}. Kept and sent as they are; edit them in Raw JSON.`)));
      }
    }
    return parts;
  }

  function objectGroup(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined): HTMLElement {
    const v = getAt(value, path);
    const key = pathKey(path);
    if (v === undefined && !required) {
      return h(
        "div",
        { class: `sf-field sf-collapsed${unavailable ? " sf-unavail" : ""}`, "data-key": key },
        label(path, name, required, m, parent, unavailable, v),
        h("div", { class: "sf-control" }, button(`Add ${name}`, { small: true, kind: "secondary", icon: "plus", testid: `add:${key}`, onClick: () => set(path, {}) }), nullButton(path, m, v)),
        errorSlot(path),
      );
    }
    if (v === null) {
      return h("div", { class: "sf-field", "data-key": key }, label(path, name, required, m, parent, unavailable, v), h("div", { class: "sf-control" }, button(`Set ${name}`, { small: true, kind: "secondary", testid: `add:${key}`, onClick: () => set(path, {}) }), omitButton(path, v)), errorSlot(path));
    }
    return h(
      "fieldset",
      { class: `sf-group${required ? " sf-required" : ""}`, "data-key": key, "data-testid": `group:${key}` },
      groupHead(path, name, required, m, parent, unavailable, v, [nullButton(path, m, v)]),
      rules(m),
      ...objectBody(path, m, v),
      errorSlot(path),
    );
  }

  function arrayGroup(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined): HTMLElement {
    const v = getAt(value, path);
    const key = pathKey(path);
    const items = m.items as FieldModel;
    const list = Array.isArray(v) ? v : [];
    const min = typeof m.schema.minItems === "number" ? m.schema.minItems : 0;
    const max = typeof m.schema.maxItems === "number" ? m.schema.maxItems : undefined;
    // A required list that is still omitted shows its minimum number of empty items; they enter the body when edited.
    const shown = v === undefined && required ? Math.max(min, 0) : list.length;
    const countText = [`${list.length} item${list.length === 1 ? "" : "s"}`, min || max !== undefined ? `(${min}${max !== undefined ? `–${max}` : "+"})` : undefined].filter(Boolean).join(" ");
    const blank = (): Json => (items.kind === "object" || items.kind === "dictionary" ? {} : items.kind === "boolean" ? false : "");
    const rows: HTMLElement[] = [];
    for (let i = 0; i < shown; i++) {
      const ip: Path = [...path, i];
      const real = i < list.length;
      const tools = real
        ? h(
            "span",
            { class: "sf-item-tools" },
            iconButton("chevronUp", "Move up", () => change(moveAt(value, path, i, -1), ip, true), `up:${pathKey(ip)}`),
            iconButton("chevronDown", "Move down", () => change(moveAt(value, path, i, 1), ip, true), `down:${pathKey(ip)}`),
            iconButton("trash", "Remove this item", () => omit(ip), `remove:${pathKey(ip)}`),
          )
        : null;
      if (items.kind === "object" && (list[i] === undefined || isObj(list[i]))) {
        rows.push(
          h(
            "fieldset",
            { class: "sf-group sf-item", "data-key": pathKey(ip), "data-testid": `group:${pathKey(ip)}` },
            h("legend", { class: "sf-legend" }, h("code", { class: "sf-name" }, `${name}[${i}]`), real ? null : h("span", { class: "sf-state omitted" }, "not in the body until you edit it"), tools),
            ...objectBody(ip, items, list[i]),
            errorSlot(ip),
          ),
        );
      } else {
        const row = field(ip, `[${i}]`, false, items, m, undefined);
        if (tools) row.querySelector(".sf-control")?.append(tools);
        rows.push(row);
      }
    }
    const atMax = max !== undefined && list.length >= max;
    return h(
      "fieldset",
      { class: `sf-group sf-array${required ? " sf-required" : ""}`, "data-key": key, "data-testid": `group:${key}` },
      groupHead(path, name, required, m, parent, unavailable, v, [h("span", { class: "muted small", "data-testid": `count:${key}` }, countText)]),
      items.kind === "object" ? rules(items) : null,
      rows,
      h(
        "div",
        { class: "sf-array-tools" },
        button(`Add ${items.kind === "object" ? "item" : "value"}`, { small: true, kind: "secondary", icon: "plus", testid: `add:${key}`, disabled: atMax, title: atMax ? `At most ${max} items` : undefined, onClick: () => { const now = getAt(value, path); set([...path, Array.isArray(now) ? now.length : 0], blank()); } }),
        min > 0 && list.length < min ? h("span", { class: "muted small" }, `At least ${min} required.`) : null,
      ),
      errorSlot(path),
    );
  }

  function dictionaryRows(path: Path, valueModel: FieldModel, owner: FieldModel, keys: readonly string[]): HTMLElement {
    const v = getAt(value, path);
    const keyInput = h("input", { type: "text", class: "mono", placeholder: "key", spellcheck: "false", "data-testid": `dkey:${pathKey(path)}`, "aria-label": `New key in ${pathKey(path) || "body"}` });
    const names = owner.schema.propertyNames;
    const keyHint = isObj(names) && Array.isArray(names.enum) ? `keys: ${(names.enum as unknown[]).map(text).join(", ")}` : undefined;
    const add = () => {
      const k = keyInput.value.trim();
      const now = getAt(value, path);
      if (k === "" || (isObj(now) && k in now)) return;
      set([...path, k], valueModel.kind === "object" || valueModel.kind === "dictionary" ? {} : valueModel.kind === "boolean" ? false : "");
    };
    keyInput.addEventListener("keydown", (e) => {
      if (e.key === "Enter") {
        e.preventDefault();
        add();
      }
    });
    return h(
      "div",
      { class: "sf-dict" },
      keys.map((k) => {
        const row = field([...path, k], k, false, valueModel, owner, undefined);
        row.querySelector(".sf-control")?.append(iconButton("trash", `Remove ${k}`, () => omit([...path, k]), `remove:${pathKey([...path, k])}`));
        return row;
      }),
      h("div", { class: "sf-dict-add" }, keyInput, button("Add entry", { small: true, kind: "secondary", icon: "plus", testid: `add:${pathKey(path)}`, onClick: add }), keyHint ? h("small", { class: "muted" }, keyHint) : null),
    );
  }

  function dictionaryGroup(path: Path, name: string, required: boolean, m: FieldModel, parent: FieldModel | undefined, unavailable: string | undefined): HTMLElement {
    const v = getAt(value, path);
    const key = pathKey(path);
    return h(
      "fieldset",
      { class: `sf-group${required ? " sf-required" : ""}${unavailable ? " sf-unavail" : ""}`, "data-key": key, "data-testid": `group:${key}` },
      groupHead(path, name, required, m, parent, unavailable, v),
      dictionaryRows(path, m.additional as FieldModel, m, isObj(v) ? Object.keys(v) : []),
      errorSlot(path),
    );
  }

  const root = opts.model;
  const rep = inspect(value, root);
  const element = h("div", { class: "sf-form", "data-testid": "body-form" });
  if (root.kind === "object") {
    element.append(summary, rules(root) ?? "", ...objectBody([], root, value), errorSlot([]));
  } else {
    element.append(summary, field([], "body", true, root, undefined, undefined));
  }
  if (rep.mismatched.length) element.prepend(h("p", { class: "callout tone-warn small", "data-testid": "form-mismatch" }, icon("alert", 14), h("span", null, `Parts of the body do not have the structure of the schema and are shown as JSON: ${rep.mismatched.map((k) => k || "body").join(", ")}.`)));

  return {
    element,
    setErrors(errors: FieldErrors): void {
      const orphans: string[] = [];
      for (const [k, slot] of errorSlots) {
        const list = errors.get(k);
        slot.textContent = list ? list.join("; ") : "";
        slot.hidden = !list;
        slot.closest(".sf-field, .sf-group")?.classList.toggle("sf-invalid", Boolean(list));
      }
      for (const [k, list] of errors) if (!errorSlots.has(k)) orphans.push(`${k || "body"}: ${list.join("; ")}`);
      summary.replaceChildren(...(orphans.length ? [h("strong", null, "Not shown on the form: "), h("span", null, orphans.join(" · "))] : []));
      summary.hidden = orphans.length === 0;
    },
  };
}

/** Optional-field sections the developer opened, kept while the form is rebuilt. */
const openSections = new Set<string>();
