// Hash routing: #/overview, #/explorer[/operationId], #/history[/id], #/docs[/slug[/anchor]], #/settings, #/runner, #/webhooks.

export interface Route {
  readonly view: "overview" | "explorer" | "history" | "docs" | "settings" | "runner" | "webhooks";
  readonly params: readonly string[];
}

const VIEWS = new Set(["overview", "explorer", "history", "docs", "settings", "runner", "webhooks"]);

export function parseRoute(hash: string): Route {
  const parts = hash.replace(/^#\/?/, "").split("/").filter((p) => p !== "").map((p) => {
    try {
      return decodeURIComponent(p);
    } catch {
      return p;
    }
  });
  const view = parts[0] && VIEWS.has(parts[0]) ? (parts[0] as Route["view"]) : "overview";
  return { view, params: parts.slice(1) };
}
