// The contextual help: a small "?" button next to a name, and one shared popover that shows HelpContent.
//
// - Mouse: hovering the button opens the popover after a short delay; it stays open while the pointer is over the
//   button or the popover. A click pins it open (and a second click closes it).
// - Touch: a tap opens it (pinned); a tap outside or the close button closes it.
// - Keyboard: the button is a normal button (Tab, Enter or Space); focus moves into the popover; Escape or Tab
//   closes it and returns focus to the button.
// - Only one popover is open at a time. On a narrow screen it is a bottom sheet. It never leaves the viewport, and
//   opening it changes nothing but itself.

import { h, replace, type Child } from "./dom.ts";
import { icon } from "./icons.ts";
import type { HelpContent } from "./help-content.ts";

const HOVER_OPEN_MS = 280;
const HOVER_CLOSE_MS = 220;
const MARGIN = 8;
const SHEET_BELOW = 600;

let pop: HTMLElement | undefined;
let current: { trigger: HTMLButtonElement; pinned: boolean } | undefined;
let openTimer: ReturnType<typeof setTimeout> | undefined;
let closeTimer: ReturnType<typeof setTimeout> | undefined;
let observer: MutationObserver | undefined;
let globalsInstalled = false;

/** Inline `code` spans of a description as <code>; everything else as text. */
function richText(s: string): Node[] {
  return s.split(/(`[^`]+`)/).filter((x) => x !== "").map((part) => (part.startsWith("`") && part.endsWith("`") && part.length > 2 ? h("code", null, part.slice(1, -1)) : document.createTextNode(part)));
}

function render(c: HelpContent, close: () => void): Child[] {
  const badges = [
    c.required === true ? h("span", { class: "help-badge req" }, "required") : c.required === false ? h("span", { class: "help-badge" }, "optional") : null,
    c.deprecated ? h("span", { class: "help-badge dep" }, "deprecated") : null,
  ];
  return [
    h(
      "header",
      { class: "help-head" },
      h("div", { class: "help-titles" }, h("code", { class: "help-title", id: "help-pop-title" }, c.title), h("span", { class: "help-kind" }, c.kind, badges)),
      h("button", { type: "button", class: "help-close", "aria-label": "Close help", "data-testid": "help-close", onclick: close }, icon("x", 16)),
    ),
    c.description
      ? h("p", { class: "help-desc", "data-testid": "help-desc" }, richText(c.description))
      : c.missingDescription
        ? h("p", { class: "help-missing", "data-testid": "help-missing" }, icon("info", 14), h("span", null, "The contract has no description for this item yet. Only the documented facts are shown."))
        : null,
    c.facts.length
      ? h("dl", { class: "help-facts" }, c.facts.map((f) => [h("dt", null, f.label), h("dd", null, f.code ? h("code", null, f.value) : f.value)]))
      : null,
    (c.lists ?? []).filter((l) => l.items.length).map((l) => h("div", { class: "help-list" }, h("h5", null, l.label), h("ul", null, l.items.map((i) => h("li", null, l.code ? h("code", null, i) : i))))),
    c.link ? h("a", { class: "help-link", href: c.link.href, onclick: close }, icon("docs", 12), ` ${c.link.label}`) : null,
  ];
}

function ensurePopover(): HTMLElement {
  if (pop) return pop;
  pop = h("div", { class: "help-pop", id: "help-popover", role: "dialog", "aria-modal": "false", "aria-labelledby": "help-pop-title", tabindex: "-1", hidden: true, "data-testid": "help-popover" });
  pop.addEventListener("pointerenter", () => clearTimeout(closeTimer));
  pop.addEventListener("pointerleave", (e) => {
    if (e.pointerType === "mouse" && current && !current.pinned) scheduleClose();
  });
  pop.addEventListener("keydown", (e) => {
    if (e.key === "Tab") {
      e.preventDefault();
      closeHelp(true);
    }
  });
  document.body.appendChild(pop);
  if (!globalsInstalled) {
    globalsInstalled = true;
    document.addEventListener("keydown", (e) => {
      if (e.key === "Escape" && current) {
        const inside = pop?.contains(document.activeElement) || document.activeElement === current.trigger;
        e.stopPropagation();
        closeHelp(inside);
      }
    }, true);
    document.addEventListener("pointerdown", (e) => {
      if (!current) return;
      const t = e.target as Node;
      if (pop?.contains(t) || current.trigger.contains(t)) return;
      closeHelp(false);
    }, true);
    window.addEventListener("resize", () => position());
    document.addEventListener("scroll", () => position(), true);
  }
  return pop;
}

function position(): void {
  if (!pop || !current || pop.hidden) return;
  const t = current.trigger;
  if (!t.isConnected) return void closeHelp(false);
  const vw = document.documentElement.clientWidth;
  const vh = window.innerHeight;
  if (vw < SHEET_BELOW) {
    pop.classList.add("sheet");
    pop.style.cssText = "";
    return;
  }
  pop.classList.remove("sheet");
  const r = t.getBoundingClientRect();
  if (r.bottom < 0 || r.top > vh) return void closeHelp(false);
  const width = Math.min(380, vw - 2 * MARGIN);
  pop.style.width = `${width}px`;
  pop.style.maxHeight = "";
  const below = vh - r.bottom - MARGIN * 2;
  const above = r.top - MARGIN * 2;
  const natural = pop.scrollHeight;
  const placeBelow = natural <= below || below >= above;
  const maxH = Math.max(120, placeBelow ? below : above);
  pop.style.maxHeight = `${maxH}px`;
  const height = Math.min(natural, maxH);
  const top = placeBelow ? r.bottom + 6 : r.top - 6 - height;
  const left = Math.min(Math.max(MARGIN, r.left - 12), vw - width - MARGIN);
  pop.style.top = `${Math.max(MARGIN, top)}px`;
  pop.style.left = `${left}px`;
  pop.dataset.side = placeBelow ? "below" : "above";
}

function open(trigger: HTMLButtonElement, content: () => HelpContent, pinned: boolean, focus: boolean): void {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  const p = ensurePopover();
  if (current && current.trigger !== trigger) current.trigger.setAttribute("aria-expanded", "false");
  current = { trigger, pinned };
  replace(p, render(content(), () => closeHelp(true)));
  p.hidden = false;
  p.classList.toggle("pinned", pinned);
  trigger.setAttribute("aria-expanded", "true");
  position();
  observer?.disconnect();
  observer = new MutationObserver(() => {
    if (current && !current.trigger.isConnected) closeHelp(false);
  });
  observer.observe(document.body, { childList: true, subtree: true });
  if (focus) p.focus({ preventScroll: true });
}

function scheduleClose(): void {
  clearTimeout(closeTimer);
  closeTimer = setTimeout(() => closeHelp(false), HOVER_CLOSE_MS);
}

/** Closes the open help, if any; `restoreFocus` returns focus to its button. */
export function closeHelp(restoreFocus = false): void {
  clearTimeout(openTimer);
  clearTimeout(closeTimer);
  if (!current || !pop) return;
  const t = current.trigger;
  current = undefined;
  pop.hidden = true;
  observer?.disconnect();
  t.setAttribute("aria-expanded", "false");
  if (restoreFocus && t.isConnected) t.focus({ preventScroll: true });
}

/**
 * The "?" button for one item. `content` is called when the help opens, so it always reflects the item as it is
 * then (for example after a switch between the release and the preview specification).
 */
export function helpButton(label: string, content: () => HelpContent, testid?: string): HTMLButtonElement {
  const b = h("button", {
    type: "button",
    class: "help-btn",
    "aria-label": `Help: ${label}`,
    "aria-haspopup": "dialog",
    "aria-expanded": "false",
    "aria-controls": "help-popover",
    "data-testid": testid,
  }, icon("help", 14));
  b.addEventListener("pointerenter", (e) => {
    if (e.pointerType !== "mouse" || (current?.trigger === b)) return;
    clearTimeout(openTimer);
    openTimer = setTimeout(() => open(b, content, false, false), HOVER_OPEN_MS);
  });
  b.addEventListener("pointerleave", (e) => {
    if (e.pointerType !== "mouse") return;
    clearTimeout(openTimer);
    if (current?.trigger === b && !current.pinned) scheduleClose();
  });
  b.addEventListener("click", (e) => {
    e.preventDefault();
    e.stopPropagation();
    const keyboard = e.detail === 0;
    if (current?.trigger === b && current.pinned) return closeHelp(keyboard);
    open(b, content, true, keyboard);
  });
  return b;
}
