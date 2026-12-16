// Theme selection: follows the system by default; the developer may force light or dark.

export type ThemePreference = "system" | "light" | "dark";
const KEY = "easyinvoice-explorer-theme";
const media = window.matchMedia("(prefers-color-scheme: dark)");

export function themePreference(): ThemePreference {
  const v = document.documentElement.dataset.themePref;
  return v === "light" || v === "dark" ? v : "system";
}

function apply(pref: ThemePreference): void {
  const dark = pref === "dark" || (pref === "system" && media.matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.themePref = pref;
}

export function setThemePreference(pref: ThemePreference): void {
  try {
    if (pref === "system") localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, pref);
  } catch {
    // not persisted: still applied for this page
  }
  apply(pref);
  window.dispatchEvent(new CustomEvent("themechange"));
}

media.addEventListener("change", () => {
  if (themePreference() === "system") {
    apply("system");
    window.dispatchEvent(new CustomEvent("themechange"));
  }
});
