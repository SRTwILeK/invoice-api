// Navigation (needs the browser): sets the hash, or re-routes when it is already current.

import type { Route } from "./router.ts";

export function go(view: Route["view"], ...params: string[]): void {
  const hash = `#/${[view, ...params.map(encodeURIComponent)].join("/")}`;
  if (location.hash === hash) window.dispatchEvent(new HashChangeEvent("hashchange"));
  else location.hash = hash;
}
