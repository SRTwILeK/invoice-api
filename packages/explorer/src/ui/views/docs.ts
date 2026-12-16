// Documentation: the repository's published developer documentation, rendered by the local server from the
// repository's own files (one source, no copy).

import type { DocPage, DocsCatalog } from "../../server/types.ts";
import { api } from "../lib/api.ts";
import { h, replace } from "../lib/dom.ts";
import { icon } from "../lib/icons.ts";
import type { Route } from "../lib/router.ts";

let catalog: DocsCatalog | undefined;

export function mountDocs(host: HTMLElement, route: Route): void {
  const slug = route.params[0] && route.params[0] !== "~" ? route.params[0] : "getting-started";
  const anchor = route.params[1];
  const nav = h("nav", { class: "docs-nav", "aria-label": "Documentation" });
  const content = h("article", { class: "docs-content prose", "data-testid": "doc-content" });
  replace(host, h("div", { class: "docs-layout" }, nav, h("div", { class: "docs-main" }, content)));

  const renderNav = () => {
    if (!catalog) return;
    replace(
      nav,
      h("div", { class: "docs-contract" }, icon("layers", 14), h("span", null, "Contract revision "), h("strong", { "data-testid": "doc-revision" }, catalog.contractRevision ?? "–")),
      catalog.groups.map((g) => h("div", { class: "docs-group" }, h("h4", null, g.name), g.entries.map((e) => h("a", { href: `#/docs/${e.slug}`, class: e.slug === slug ? "active" : "", "data-testid": `doc-${e.slug}` }, e.title)))),
    );
  };

  void (async () => {
    try {
      catalog ??= await api.get<DocsCatalog>("/docs");
      renderNav();
      const page = await api.get<DocPage>(`/docs/${encodeURIComponent(slug)}`);
      const body = h("div");
      // Server-rendered from the repository's Markdown with every source character escaped.
      body.innerHTML = page.html;
      for (const a of body.querySelectorAll<HTMLAnchorElement>('a[href^="#/docs/~/"]')) a.setAttribute("href", a.getAttribute("href")?.replace("#/docs/~/", `#/docs/${slug}/`) ?? "#");
      replace(content, h("div", { class: "docs-source muted" }, icon("docs", 12), h("code", null, page.source)), body);
      if (anchor) document.getElementById(anchor)?.scrollIntoView({ block: "start" });
      else window.scrollTo({ top: 0 });
    } catch (e) {
      replace(content, h("p", { class: "callout tone-danger" }, (e as Error).message));
    }
  })();
}
