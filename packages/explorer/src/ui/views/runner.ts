// The Test Runner entry point: planned for milestone API-DEV-M04.

import { h, replace } from "../lib/dom.ts";
import { emptyState } from "../lib/ui.ts";

export function mountRunner(host: HTMLElement): void {
  replace(
    host,
    h(
      "div",
      { class: "page" },
      emptyState(
        "runner",
        "Test Runner: coming in the next milestone",
        "Automated suites for connection, authentication, capabilities, environment isolation and contract validation, with PASS / FAIL / SKIPPED reports, are planned for API-DEV-M04. Until then, explore requests manually in the Explorer.",
        h("a", { class: "btn btn-primary", href: "#/explorer" }, "Open the Explorer"),
      ),
    ),
  );
}
