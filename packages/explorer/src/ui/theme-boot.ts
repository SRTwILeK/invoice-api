// Applies the theme before the first paint (a classic script, no imports). Preference: "system" (default),
// "light" or "dark", kept in localStorage under "easyinvoice-explorer-theme". Nothing else is ever stored there.
(function applyTheme(): void {
  let pref = "system";
  try {
    pref = localStorage.getItem("easyinvoice-explorer-theme") ?? "system";
  } catch {
    // storage unavailable: follow the system
  }
  const dark = pref === "dark" || (pref !== "light" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.documentElement.dataset.themePref = pref;
})();
