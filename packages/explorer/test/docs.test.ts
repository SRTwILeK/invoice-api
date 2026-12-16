// Documentation view: the repository's own files, rendered safely, with working navigation.

import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { Docs } from "../src/server/docs.ts";
import { renderMarkdown } from "../src/server/markdown.ts";
import { REPOSITORY_ROOT } from "./mock-api.ts";

const docs = new Docs(REPOSITORY_ROOT, "https://github.com/SRTwILeK/invoice-api", "2026-12-16");

describe("markdown rendering", () => {
  const link = (t: string) => ({ href: t, external: false });
  it("escapes raw HTML and dangerous links", () => {
    const { html } = renderMarkdown('<script>alert(1)</script> and <img src=x onerror=alert(1)>\n\n[x](javascript:alert(1)) `<b>`', {
      link: (t) => (t.startsWith("javascript:") ? undefined : link(t)),
    });
    assert.ok(!html.includes("<script>") && !html.includes("<img"));
    assert.ok(html.includes("&lt;script&gt;"));
    assert.ok(!html.includes("javascript:"));
    assert.ok(html.includes("<code>&lt;b&gt;</code>"));
  });

  it("renders headings with anchors, lists, tables, code and quotes", () => {
    const { html, headings } = renderMarkdown("# Title\n\n## A `code` heading\n\n- one\n- two\n  - nested\n\n1. first\n2. second\n\n| a | b |\n| --- | ---: |\n| `x\\|y` | 2 |\n\n```bash\necho \"hi\" <x>\n```\n\n> **Note.** quoted\n", { link });
    assert.deepEqual(headings.map((h) => h.id), ["title", "a-code-heading"]);
    assert.match(html, /<ul><li>one<\/li><li>two<ul><li>nested<\/li><\/ul><\/li><\/ul>/);
    assert.match(html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
    assert.match(html, /<th style="text-align:right">b<\/th>/);
    assert.match(html, /<td><code>x\|y<\/code><\/td>/);
    assert.match(html, /<pre class="code" data-lang="bash"><code>echo &quot;hi&quot; &lt;x&gt;<\/code><\/pre>/);
    assert.match(html, /<blockquote><p><strong>Note\.<\/strong> quoted<\/p><\/blockquote>/);
  });
});

describe("documentation catalog", () => {
  it("covers the developer topics and shows the contract revision", () => {
    const cat = docs.catalog();
    assert.equal(cat.contractRevision, "2026-12-16");
    const slugs = cat.groups.flatMap((g) => g.entries.map((e) => e.slug));
    for (const s of ["getting-started", "authentication", "permissions", "environments", "capabilities", "errors", "reference", "examples"]) assert.ok(slugs.includes(s), s);
    assert.ok(!slugs.some((s) => ["architecture", "roadmap", "decisions", "publication"].includes(s)), "project documents are not listed");
  });

  it("renders every page from its repository file; links stay inside the Explorer or open the public repository", () => {
    const slugs = new Set(docs.catalog().groups.flatMap((g) => g.entries.map((e) => e.slug)));
    for (const slug of slugs) {
      const page = docs.page(slug);
      assert.ok(page && page.html.length > 100, slug);
      for (const m of page.html.matchAll(/href="([^"]+)"/g)) {
        const href = (m[1] ?? "").replace(/&amp;/g, "&");
        if (href.startsWith("#/docs/~/")) continue;
        if (href.startsWith("#/docs/")) assert.ok(slugs.has(href.slice(7).split("/")[0] ?? ""), `${slug}: ${href}`);
        else assert.match(href, /^https:\/\//, `${slug}: ${href}`);
      }
    }
    assert.equal(docs.page("../../package"), undefined);
    assert.equal(docs.page("architecture"), undefined);
  });
});
