// A small Markdown renderer for the repository's own documentation: headings, paragraphs, lists, block quotes,
// fenced code, GitHub tables, rules, and inline code, emphasis and links. Every piece of text is HTML-escaped; raw
// HTML in the source is shown as text, never interpreted. Links are rewritten by a caller-supplied function.

export interface RenderOptions {
  /** Maps a link target to `{ href, external }`, or undefined to render the text without a link. */
  readonly link: (target: string) => { href: string; external: boolean } | undefined;
}

export interface Heading {
  readonly level: number;
  readonly text: string;
  readonly id: string;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** GitHub-style heading anchor. */
export function slugify(text: string): string {
  return text
    .toLowerCase()
    .replace(/[`*_[\]()]/g, "")
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s/g, "-");
}

function inline(text: string, opts: RenderOptions): string {
  // Code spans first: their content is literal.
  const out: string[] = [];
  let rest = text;
  const pattern = /(`+)([\s\S]*?[^`])\1(?!`)|\[([^\]]*(?:\[[^\]]*\][^\]]*)*)\]\(([^)\s]+)(?:\s+"[^"]*")?\)|<(https?:\/\/[^>\s]+)>|\*\*([^*]+)\*\*|(?<![\w*])\*([^*\s][^*]*?)\*(?![\w*])|(?<![\w_])_([^_\s][^_]*?)_(?![\w_])/;
  for (;;) {
    const m = pattern.exec(rest);
    if (!m) {
      out.push(escapeHtml(rest));
      break;
    }
    out.push(escapeHtml(rest.slice(0, m.index)));
    if (m[1] !== undefined) out.push(`<code>${escapeHtml((m[2] ?? "").replace(/^ (.*) $/, "$1"))}</code>`);
    else if (m[4] !== undefined) out.push(renderLink(m[3] ?? "", m[4], opts));
    else if (m[5] !== undefined) out.push(renderLink(escapeHtml(m[5]), m[5], opts, true));
    else if (m[6] !== undefined) out.push(`<strong>${inline(m[6], opts)}</strong>`);
    else if (m[7] !== undefined) out.push(`<em>${inline(m[7], opts)}</em>`);
    else if (m[8] !== undefined) out.push(`<em>${inline(m[8], opts)}</em>`);
    rest = rest.slice(m.index + m[0].length);
  }
  return out.join("");
}

function renderLink(label: string, target: string, opts: RenderOptions, labelIsHtml = false): string {
  const text = labelIsHtml ? label : inline(label, opts);
  const resolved = opts.link(target);
  if (!resolved) return text;
  const ext = resolved.external ? ' target="_blank" rel="noopener noreferrer" class="external"' : "";
  return `<a href="${escapeHtml(resolved.href)}"${ext}>${text}</a>`;
}

function splitRow(line: string): string[] {
  let s = line.trim();
  if (s.startsWith("|")) s = s.slice(1);
  if (s.endsWith("|") && !s.endsWith("\\|")) s = s.slice(0, -1);
  const cells: string[] = [];
  let cur = "";
  let inCode = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === "`") inCode = !inCode;
    if (c === "\\" && s[i + 1] === "|") {
      cur += "|";
      i++;
    } else if (c === "|" && !inCode) {
      cells.push(cur.trim());
      cur = "";
    } else cur += c;
  }
  cells.push(cur.trim());
  return cells;
}

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;

export function renderMarkdown(source: string, opts: RenderOptions): { html: string; headings: Heading[]; title: string | undefined } {
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  const html: string[] = [];
  const headings: Heading[] = [];
  const usedIds = new Map<string, number>();
  let title: string | undefined;
  let i = 0;

  const isBlockStart = (line: string): boolean =>
    /^\s*$/.test(line) || /^#{1,6}\s/.test(line) || /^\s*```/.test(line) || /^>/.test(line) || LIST_ITEM.test(line) || /^\s*(---|\*\*\*)\s*$/.test(line) || /^\|/.test(line);

  function list(indent: number): string {
    const first = LIST_ITEM.exec(lines[i] ?? "");
    const ordered = first ? /\d/.test(first[2] ?? "") : false;
    const start = ordered && first ? Number.parseInt(first[2] ?? "1", 10) : 1;
    const items: string[] = [];
    while (i < lines.length) {
      const m = LIST_ITEM.exec(lines[i] ?? "");
      if (!m || (m[1] ?? "").length !== indent || /\d/.test(m[2] ?? "") !== ordered) break;
      let text = m[3] ?? "";
      i++;
      const children: string[] = [];
      while (i < lines.length) {
        const line = lines[i] ?? "";
        const nested = LIST_ITEM.exec(line);
        if (nested && (nested[1] ?? "").length > indent) {
          children.push(list((nested[1] ?? "").length));
          continue;
        }
        if (line.trim() !== "" && !nested && /^\s+/.test(line) && !isBlockStart(line.trimStart())) {
          text += ` ${line.trim()}`;
          i++;
          continue;
        }
        if (line.trim() !== "" && !nested && /^\s{2,}/.test(line)) {
          text += ` ${line.trim()}`;
          i++;
          continue;
        }
        break;
      }
      items.push(`<li>${inline(text, opts)}${children.join("")}</li>`);
      // A blank line between items of the same list keeps the list going.
      if ((lines[i] ?? "").trim() === "") {
        const next = LIST_ITEM.exec(lines[i + 1] ?? "");
        if (next && (next[1] ?? "").length === indent && /\d/.test(next[2] ?? "") === ordered) i++;
      }
    }
    const tag = ordered ? "ol" : "ul";
    return `<${tag}${ordered && start !== 1 ? ` start="${start}"` : ""}>${items.join("")}</${tag}>`;
  }

  while (i < lines.length) {
    const line = lines[i] ?? "";
    if (line.trim() === "") {
      i++;
      continue;
    }
    const fence = /^\s*(```+|~~~+)\s*([\w+-]*)/.exec(line);
    if (fence) {
      const marker = fence[1] ?? "```";
      const lang = fence[2] ?? "";
      const body: string[] = [];
      i++;
      while (i < lines.length && !(lines[i] ?? "").trim().startsWith(marker)) body.push(lines[i++] ?? "");
      i++;
      html.push(`<pre class="code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}><code>${escapeHtml(body.join("\n"))}</code></pre>`);
      continue;
    }
    const h = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
    if (h) {
      const level = (h[1] ?? "#").length;
      const text = h[2] ?? "";
      let id = slugify(text);
      const n = usedIds.get(id) ?? 0;
      usedIds.set(id, n + 1);
      if (n > 0) id = `${id}-${n}`;
      if (level === 1 && title === undefined) title = text.replace(/[`*]/g, "");
      headings.push({ level, text: text.replace(/[`*]/g, ""), id });
      html.push(`<h${level} id="${escapeHtml(id)}">${inline(text, opts)}</h${level}>`);
      i++;
      continue;
    }
    if (/^\s*(---|\*\*\*|___)\s*$/.test(line)) {
      html.push("<hr>");
      i++;
      continue;
    }
    if (line.startsWith(">")) {
      const quote: string[] = [];
      while (i < lines.length && (lines[i] ?? "").startsWith(">")) quote.push((lines[i++] ?? "").replace(/^>\s?/, ""));
      html.push(`<blockquote>${renderMarkdown(quote.join("\n"), opts).html}</blockquote>`);
      continue;
    }
    if (line.trimStart().startsWith("|") && /^\s*\|?\s*:?-{2,}/.test(lines[i + 1] ?? "")) {
      const head = splitRow(line);
      const align = splitRow(lines[i + 1] ?? "").map((c) => (/^:-+:$/.test(c) ? "center" : /-:$/.test(c) ? "right" : ""));
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && (lines[i] ?? "").trimStart().startsWith("|")) rows.push(splitRow(lines[i++] ?? ""));
      const cell = (tag: string, c: string, k: number) => `<${tag}${align[k] ? ` style="text-align:${align[k]}"` : ""}>${inline(c, opts)}</${tag}>`;
      html.push(
        `<div class="table-wrap"><table><thead><tr>${head.map((c, k) => cell("th", c, k)).join("")}</tr></thead><tbody>${rows
          .map((r) => `<tr>${head.map((_, k) => cell("td", r[k] ?? "", k)).join("")}</tr>`)
          .join("")}</tbody></table></div>`,
      );
      continue;
    }
    const li = LIST_ITEM.exec(line);
    if (li) {
      html.push(list((li[1] ?? "").length));
      continue;
    }
    const para: string[] = [];
    while (i < lines.length && (para.length === 0 || !isBlockStart(lines[i] ?? ""))) para.push((lines[i++] ?? "").trim());
    html.push(`<p>${inline(para.join(" "), opts)}</p>`);
  }
  return { html: html.join("\n"), headings, title };
}
