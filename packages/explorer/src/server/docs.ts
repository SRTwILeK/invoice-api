// The Documentation view: the repository's published developer documentation, read from its files at request
// time (no second copy) and rendered safely. Links between catalogued pages stay inside the Explorer; other
// repository files open on the public repository; external links open in a new tab.

import { readFileSync } from "node:fs";
import path from "node:path";
import { renderMarkdown } from "./markdown.ts";
import type { DocEntry, DocPage, DocsCatalog } from "./types.ts";

interface CatalogItem {
  readonly slug: string;
  readonly file: string;
  readonly group: string;
  readonly title?: string;
}

/** The developer documentation, in reading order. Project documents (architecture, roadmap…) are not listed. */
const CATALOG: readonly CatalogItem[] = [
  { slug: "overview", file: "docs/README.md", group: "Start here", title: "Documentation home" },
  { slug: "getting-started", file: "docs/getting-started.md", group: "Start here" },
  { slug: "authentication", file: "docs/authentication.md", group: "Start here" },
  { slug: "api-keys", file: "docs/api-keys.md", group: "Start here" },
  { slug: "environments", file: "docs/environments.md", group: "Start here" },
  { slug: "permissions", file: "docs/permissions.md", group: "Concepts" },
  { slug: "capabilities", file: "docs/capabilities.md", group: "Concepts" },
  { slug: "errors", file: "docs/errors.md", group: "Concepts" },
  { slug: "rate-limits", file: "docs/rate-limits.md", group: "Concepts" },
  { slug: "pagination", file: "docs/pagination.md", group: "Concepts" },
  { slug: "idempotency", file: "docs/idempotency.md", group: "Concepts" },
  { slug: "external-references", file: "docs/external-references.md", group: "Concepts" },
  { slug: "operations", file: "docs/operations.md", group: "Concepts" },
  { slug: "versioning", file: "docs/versioning.md", group: "Concepts" },
  { slug: "invoice-workflows", file: "docs/workflows/invoices.md", group: "Workflows" },
  { slug: "fiscalization", file: "docs/workflows/fiscalization-and-eracun.md", group: "Workflows" },
  { slug: "reference", file: "docs/reference.md", group: "Reference", title: "Endpoint reference" },
  { slug: "examples", file: "examples/README.md", group: "Reference", title: "Integration examples" },
  { slug: "examples-curl", file: "examples/curl/README.md", group: "Reference" },
  { slug: "api-changelog", file: "docs/api-changelog.md", group: "Reference" },
  { slug: "api-status", file: "docs/api-status.md", group: "Reference" },
];

export class Docs {
  readonly #root: string;
  readonly #repositoryUrl: string;
  readonly #contractRevision: string | undefined;
  readonly #titles = new Map<string, string>();

  constructor(repositoryRoot: string, repositoryUrl: string, contractRevision: string | undefined) {
    this.#root = repositoryRoot;
    this.#repositoryUrl = repositoryUrl.replace(/\/+$/, "");
    this.#contractRevision = contractRevision;
  }

  #read(item: CatalogItem): string {
    return readFileSync(path.join(this.#root, ...item.file.split("/")), "utf8");
  }

  #title(item: CatalogItem): string {
    if (item.title) return item.title;
    let t = this.#titles.get(item.slug);
    if (t === undefined) {
      try {
        const m = /^#\s+(.+)$/m.exec(this.#read(item));
        t = (m?.[1] ?? item.slug).replace(/[`*]/g, "").replace(/^API-DEV[^:]*:\s*/, "");
      } catch {
        t = item.slug;
      }
      this.#titles.set(item.slug, t);
    }
    return t;
  }

  #entry(item: CatalogItem): DocEntry {
    return { slug: item.slug, title: this.#title(item), group: item.group, source: item.file };
  }

  catalog(): DocsCatalog {
    const groups: Array<{ name: string; entries: DocEntry[] }> = [];
    for (const item of CATALOG) {
      let g = groups.find((x) => x.name === item.group);
      if (!g) groups.push((g = { name: item.group, entries: [] }));
      g.entries.push(this.#entry(item));
    }
    return { contractRevision: this.#contractRevision, groups };
  }

  page(slug: string): DocPage | undefined {
    const item = CATALOG.find((c) => c.slug === slug);
    if (!item) return undefined;
    const source = this.#read(item);
    const dir = path.posix.dirname(item.file);
    const { html } = renderMarkdown(source, { link: (target) => this.#link(dir, target) });
    return { ...this.#entry(item), html };
  }

  /** Rewrites a link of a page in `dir` (repository-relative, POSIX). */
  #link(dir: string, target: string): { href: string; external: boolean } | undefined {
    if (/^https:\/\//i.test(target)) return { href: target, external: true };
    if (/^http:\/\//i.test(target) || /^[a-z][a-z0-9+.-]*:/i.test(target)) return undefined;
    // In-page anchors: "~" stands for the current page, resolved by the UI.
    if (target.startsWith("#")) return { href: `#/docs/~/${target.slice(1)}`, external: false };
    const [file = "", anchor] = target.split("#", 2);
    const resolved = path.posix.normalize(path.posix.join(dir, file));
    if (resolved.startsWith("..")) return undefined;
    const doc = CATALOG.find((c) => c.file === resolved);
    if (doc) return { href: `#/docs/${doc.slug}${anchor ? `/${anchor}` : ""}`, external: false };
    return { href: `${this.#repositoryUrl}/blob/main/${resolved}${anchor ? `#${anchor}` : ""}`, external: true };
  }
}
