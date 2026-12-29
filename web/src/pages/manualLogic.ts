import { Marked } from 'marked';

export interface ManualHeading {
  id: string;
  title: string;
}

export interface ManualChapter extends ManualHeading {
  children: ManualHeading[];
}

export interface ManualSearchSection {
  id: string;
  chapterTitle: string;
  title: string;
  body: string;
}

export interface HighlightPart {
  text: string;
  hit: boolean;
}

export interface ManualSearchHit {
  sectionId: string;
  chapterTitle: string;
  sectionTitle: string;
  snippet: string;
  snippetHighlighted: HighlightPart[];
}

interface HeadingLine {
  depth: number;
  id: string;
  title: string;
  line: number;
}

const HIGHLIGHT_MARK_OPEN = '<mark class="manual-hit">';
const HIGHLIGHT_MARK_CLOSE = '</mark>';

function headingId(depth: number, count: number): string {
  return `manual-s${depth}-${count}`;
}

function stripInlineMarkdown(text: string): string {
  return text
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/<([^>]+)>/g, '$1');
}

function scanHeadings(md: string): HeadingLine[] {
  const counts: Record<number, number> = { 2: 0, 3: 0, 4: 0 };
  const lines = md.split('\n');
  const headings: HeadingLine[] = [];
  let inFence = false;
  lines.forEach((line, idx) => {
    // 围栏代码块里的 # 不算标题，与 marked 渲染保持一致
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;
    const match = /^(#{2,4})\s+(.+?)\s*$/.exec(line);
    if (!match) return;
    const depth = match[1].length;
    counts[depth] += 1;
    headings.push({
      depth,
      id: headingId(depth, counts[depth]),
      title: stripInlineMarkdown(match[2]),
      line: idx,
    });
  });
  return headings;
}

export function parseManual(md: string): ManualChapter[] {
  const chapters: ManualChapter[] = [];
  for (const heading of scanHeadings(md)) {
    if (heading.depth === 2) {
      chapters.push({ id: heading.id, title: heading.title, children: [] });
    } else if (heading.depth === 3 && chapters.length > 0) {
      chapters[chapters.length - 1].children.push({ id: heading.id, title: heading.title });
    }
  }
  return chapters;
}

function escapeAttr(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function renderManual(md: string): string {
  // 内容来自仓库构建期可信文档 docs/使用说明书.md，不做 DOM 净化
  const counts: Record<number, number> = { 2: 0, 3: 0, 4: 0 };
  const marked = new Marked({ gfm: true, async: false });
  marked.use({
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        if (depth >= 2 && depth <= 4) {
          counts[depth] += 1;
          return `<h${depth} id="${headingId(depth, counts[depth])}">${text}</h${depth}>\n`;
        }
        return `<h${depth}>${text}</h${depth}>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        const titleAttr = title ? ` title="${escapeAttr(title)}"` : '';
        const external = /^(https?:)?\/\//i.test(href);
        const externalAttrs = external ? ' target="_blank" rel="noopener"' : '';
        return `<a href="${escapeAttr(href)}"${titleAttr}${externalAttrs}>${text}</a>`;
      },
    },
  });
  const html = marked.parse(md) as string;
  return html
    .replace(/<table>/g, '<div class="manual-table-wrap"><table>')
    .replace(/<\/table>/g, '</table></div>');
}

export function plainText(md: string): string {
  return md
    .split('\n')
    .filter((line) => !/^[\s|:-]*-{3,}[\s|:-]*$/.test(line))
    .map((line) =>
      line
        .replace(/^\s*#{1,6}\s+/, '')
        .replace(/^\s*>\s?/, '')
        .replace(/^\s*[-*+]\s+/, '')
        .replace(/^\s*\d+\.\s+/, '')
        .replace(/\|/g, ' '),
    )
    .map(stripInlineMarkdown)
    .join(' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractSections(md: string): ManualSearchSection[] {
  const headings = scanHeadings(md).filter((heading) => heading.depth <= 3);
  const lines = md.split('\n');
  const sections: ManualSearchSection[] = [];
  let chapterTitle = '';
  headings.forEach((heading, index) => {
    if (heading.depth === 2) chapterTitle = heading.title;
    const end = index + 1 < headings.length ? headings[index + 1].line : lines.length;
    const body = plainText(lines.slice(heading.line + 1, end).join('\n'));
    sections.push({
      id: heading.id,
      chapterTitle,
      title: heading.depth === 2 ? '' : heading.title,
      body,
    });
  });
  return sections;
}

export function normalizeQuery(query: string): string[] {
  return query.trim().toLowerCase().split(/\s+/).filter(Boolean);
}

function splitHighlight(text: string, terms: string[]): HighlightPart[] {
  if (!text) return [];
  const unique = Array.from(new Set(terms.filter(Boolean)));
  if (unique.length === 0) return [{ text, hit: false }];
  const pattern = new RegExp(
    unique
      .slice()
      .sort((a, b) => b.length - a.length)
      .map((term) => escapeRegExp(term))
      .join('|'),
    'gi',
  );
  const parts: HighlightPart[] = [];
  let last = 0;
  for (const match of text.matchAll(pattern)) {
    const start = match.index ?? 0;
    if (start > last) parts.push({ text: text.slice(last, start), hit: false });
    parts.push({ text: match[0], hit: true });
    last = start + match[0].length;
  }
  if (last < text.length) parts.push({ text: text.slice(last), hit: false });
  return parts;
}

function makeSnippet(source: string, terms: string[]): { snippet: string; snippetHighlighted: HighlightPart[] } {
  const lower = source.toLowerCase();
  let first = -1;
  for (const term of terms) {
    const index = lower.indexOf(term);
    if (index >= 0 && (first < 0 || index < first)) first = index;
  }
  const windowSize = 50;
  const start = first < 0 ? 0 : Math.max(0, first - 15);
  const end = Math.min(source.length, start + windowSize);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < source.length ? '…' : '';
  const snippet = `${prefix}${source.slice(start, end)}${suffix}`;
  return { snippet, snippetHighlighted: splitHighlight(snippet, terms) };
}

export function searchManual(sections: ManualSearchSection[], query: string): ManualSearchHit[] {
  const terms = normalizeQuery(query);
  if (terms.length === 0) return [];
  const titleHits: ManualSearchHit[] = [];
  const bodyHits: ManualSearchHit[] = [];
  for (const section of sections) {
    const ownTitle = section.title || section.chapterTitle;
    const titleLower = ownTitle.toLowerCase();
    const bodyLower = section.body.toLowerCase();
    if (!terms.every((term) => titleLower.includes(term) || bodyLower.includes(term))) continue;
    const titleMatch = terms.every((term) => titleLower.includes(term));
    const bodyHasHit = terms.some((term) => bodyLower.includes(term));
    const source = bodyHasHit ? section.body : ownTitle;
    const hit: ManualSearchHit = {
      sectionId: section.id,
      chapterTitle: section.chapterTitle,
      sectionTitle: section.title,
      ...makeSnippet(source, terms),
    };
    if (titleMatch) titleHits.push(hit);
    else bodyHits.push(hit);
  }
  return [...titleHits, ...bodyHits];
}

export function clearHighlights(html: string): string {
  return html.split(HIGHLIGHT_MARK_OPEN).join('').split(HIGHLIGHT_MARK_CLOSE).join('');
}

export function highlightHtml(html: string, terms: string[]): string {
  const unique = Array.from(new Set(terms.map((term) => term.trim().toLowerCase()).filter(Boolean)));
  if (unique.length === 0) return clearHighlights(html);
  const pattern = new RegExp(
    unique
      .slice()
      .sort((a, b) => b.length - a.length)
      .map((term) => escapeRegExp(term))
      .join('|'),
    'gi',
  );
  const cleared = clearHighlights(html);
  const entityToken = /(&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);)/;
  return cleared
    .split(/(<[^>]+>)/g)
    .map((chunk) => {
      if (chunk.startsWith('<')) return chunk;
      return chunk
        .split(entityToken)
        .map((part, index) =>
          index % 2 === 1
            ? part
            : part.replace(pattern, (match) => `${HIGHLIGHT_MARK_OPEN}${match}${HIGHLIGHT_MARK_CLOSE}`),
        )
        .join('');
    })
    .join('');
}
