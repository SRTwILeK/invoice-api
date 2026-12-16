// Theme: both palettes pass a basic WCAG contrast check for text, muted text, accents and status colours.

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const css = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "ui", "styles.css"), "utf8");

function block(selector: string): Record<string, string> {
  const start = css.indexOf(`${selector} {`);
  assert.ok(start >= 0, selector);
  const body = css.slice(start, css.indexOf("}", start));
  const vars: Record<string, string> = {};
  for (const m of body.matchAll(/--([\w-]+):\s*([^;]+);/g)) vars[m[1] as string] = (m[2] as string).trim();
  return vars;
}

function luminance(hex: string): number {
  const m = /^#([0-9a-f]{6})$/i.exec(hex);
  assert.ok(m, `not a hex colour: ${hex}`);
  const [r, g, b] = [0, 2, 4].map((i) => Number.parseInt((m[1] as string).slice(i, i + 2), 16) / 255).map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * (r as number) + 0.7152 * (g as number) + 0.0722 * (b as number);
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return ((x as number) + 0.05) / ((y as number) + 0.05);
}

const themes = { light: block('[data-theme="light"]'), dark: block('[data-theme="dark"]') };

describe("theme contrast (WCAG AA)", () => {
  for (const [name, v] of Object.entries(themes)) {
    it(`${name}: body text, muted text, links and status colours are readable`, () => {
      const pairs: Array<[string, string, number]> = [
        ["text", "bg", 4.5], ["text", "surface", 4.5], ["text-strong", "surface", 4.5],
        ["text-muted", "surface", 4.5], ["text-muted", "bg", 4.5], ["text-muted", "surface-2", 4.5],
        ["accent-text", "surface", 4.5], ["accent-text", "bg", 4.5],
        ["on-accent", "accent", 4.5],
        ["success", "surface", 3], ["warn", "surface", 3], ["danger", "surface", 3], ["demo", "surface", 3], ["prod", "surface", 3],
        ["m-get", "surface", 3], ["m-post", "surface", 3], ["m-delete", "surface", 3],
      ];
      for (const [fg, bg, min] of pairs) {
        const ratio = contrast(v[fg] as string, v[bg] as string);
        assert.ok(ratio >= min, `${name}: --${fg} on --${bg} is ${ratio.toFixed(2)}, needs ${min}`);
      }
    });
  }

  it("follows the system preference by default; the choice is stored without any data", () => {
    const boot = readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "src", "ui", "theme-boot.ts"), "utf8");
    assert.match(boot, /prefers-color-scheme: dark/);
    assert.match(boot, /"system"/);
  });
});
