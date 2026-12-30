import { describe, expect, it } from 'vitest';
import manualMd from 'virtual:manual.md';
import {
  clearHighlights,
  extractSections,
  highlightHtml,
  normalizeQuery,
  parseManual,
  plainText,
  renderManual,
  searchManual,
} from './manualLogic';

describe('parseManual 目录树', () => {
  const chapters = parseManual(manualMd);

  it('20 章 / 107 子节，首章与第 20 章标题正确', () => {
    expect(chapters).toHaveLength(20);
    const childCount = chapters.reduce((sum, chapter) => sum + chapter.children.length, 0);
    expect(childCount).toBe(107);
    expect(chapters[0].title).toBe('1. 这个工具能做什么');
    expect(chapters[16].title).toBe('17. 叮一下（v0.24.0）');
    expect(chapters[17].title).toBe('18. 补录实际完成日提醒（v0.25.0）');
    expect(chapters[18].title).toBe('19. 项目节点完成时间线（v0.25.0）');
    expect(chapters[19].title).toBe('20. 版本更新说明');
    expect(chapters.some((chapter) => chapter.title.includes('目录'))).toBe(false);
  });

  it('所有 id 唯一且与 renderManual 标题 id 一一对应', () => {
    const tocIds = chapters.flatMap((chapter) => [
      chapter.id,
      ...chapter.children.map((child) => child.id),
    ]);
    expect(new Set(tocIds).size).toBe(tocIds.length);
    const html = renderManual(manualMd);
    const headingIds = Array.from(html.matchAll(/<h[2-4] id="([^"]+)">/g), (match) => match[1]);
    expect(new Set(headingIds).size).toBe(headingIds.length);
    for (const id of tocIds) expect(headingIds).toContain(id);
    expect(headingIds.filter((id) => id.startsWith('manual-s2-'))).toHaveLength(20);
    expect(headingIds.filter((id) => id.startsWith('manual-s3-'))).toHaveLength(107);
    expect(headingIds.filter((id) => id.startsWith('manual-s4-'))).toHaveLength(4);
  });
});

describe('renderManual 渲染', () => {
  const html = renderManual(manualMd);

  it('渲染表格并包裹横向滚动容器', () => {
    expect(html).toContain('<div class="manual-table-wrap"><table>');
    expect(html).toContain('</table></div>');
    expect(html).toContain('<th>');
  });

  it('外链新标签 + rel=noopener，站内相对链接不加', () => {
    expect(html).toMatch(/<a href="https:\/\/juanai\.com\.cn\/tracker\/" target="_blank" rel="noopener">/);
    expect(html).toContain('<a href="../CHANGELOG.md">CHANGELOG.md</a>');
  });

  it('不残留未渲染的 Markdown 源码符号', () => {
    expect(html).not.toMatch(/^## /m);
    expect(html).not.toMatch(/\*\*/);
    expect(html).not.toMatch(/^\|/m);
    expect(html).not.toMatch(/^### /m);
  });

  it('完整包含 18 章标题与 H1', () => {
    expect(html).toContain('<h1>使用说明书</h1>');
    for (const chapter of parseManual(manualMd)) {
      expect(html).toContain(chapter.title);
    }
  });
});

describe('searchManual 搜索', () => {
  const sections = extractSections(manualMd);

  it('空 query 与无命中返回 []', () => {
    expect(searchManual(sections, '')).toEqual([]);
    expect(searchManual(sections, '   ')).toEqual([]);
    expect(searchManual(sections, '绝不存在的关键词xyz')).toEqual([]);
  });

  it('关键字命中正文并带片段与高亮分段', () => {
    const hits = searchManual(sections, '甘特');
    expect(hits.length).toBeGreaterThan(0);
    const hit = hits[0];
    expect(hit.snippet).toContain('甘特');
    const hitParts = hit.snippetHighlighted.filter((part) => part.hit);
    expect(hitParts.some((part) => part.text.includes('甘特'))).toBe(true);
    expect(hit.snippetHighlighted.map((part) => part.text).join('')).toBe(hit.snippet);
    expect(hit.snippet.length).toBeLessThanOrEqual(60);
  });

  it('章节名命中优先且即使正文不含也算', () => {
    const hits = searchManual(sections, '版本更新说明');
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chapterTitle).toBe('20. 版本更新说明');
    expect(hits[0].sectionId).toBe('manual-s2-20');
  });

  it('多词 AND、大小写与多空格容错', () => {
    const lower = normalizeQuery('  evt    dvt ');
    expect(lower).toEqual(['evt', 'dvt']);
    const hits = searchManual(sections, '  EVT   DVT ');
    expect(hits.length).toBeGreaterThan(0);
    for (const hit of hits) {
      const section = sections.find((item) => item.id === hit.sectionId);
      expect(section).toBeTruthy();
      const hay = `${section?.title} ${section?.chapterTitle} ${section?.body}`.toLowerCase();
      expect(hay).toContain('evt');
      expect(hay).toContain('dvt');
    }
    // 大小写不敏感：标题大小写不同也能找到同一批结果
    const upper = searchManual(sections, 'EVT');
    const lowerHits = searchManual(sections, 'evt');
    expect(upper.map((hit) => hit.sectionId)).toEqual(lowerHits.map((hit) => hit.sectionId));
  });
});

describe('highlightHtml 与 clearHighlights', () => {
  const sample = '<h2 id="manual-s2-1">1. 标题 A+B (v0.1)</h2><p class="x">正文 a+b 大小写 ABC 与 aaa</p>';

  it('只包文本节点，不碰标签名与属性', () => {
    const out = highlightHtml(sample, ['a+b']);
    expect(out).toContain('<mark class="manual-hit">A+B</mark>');
    expect(out).toContain('<h2 id="manual-s2-1">');
    expect(out).toContain('<p class="x">');
    expect(out).not.toContain('class="<mark');
    expect(out).not.toContain('<ma<mark');
  });

  it('正则特殊字符按字面、大小写不敏感、不重复嵌套', () => {
    const out = highlightHtml(sample, ['abc', 'a+b', 'a+b']);
    expect(out).not.toContain('<mark class="manual-hit"><mark');
    expect((out.match(/<mark class="manual-hit">/g) ?? []).length).toBe(3);
    const twice = highlightHtml(out, ['a+b']);
    expect((twice.match(/<mark class="manual-hit">/g) ?? []).length).toBe(2);
  });

  it('clearHighlights 后与原文逐字节一致', () => {
    const out = highlightHtml(sample, ['abc', '正文']);
    expect(out).not.toBe(sample);
    expect(clearHighlights(out)).toBe(sample);
    expect(highlightHtml(sample, [])).toBe(sample);
  });
});

describe('plainText', () => {
  it('去掉 Markdown 标记与表格竖线', () => {
    expect(plainText('## 标题\n\n- **加粗** 与 `代码` 和 [链接](https://a.b)\n\n| 列一 | 列二 |\n| --- | --- |\n| 甲 | 乙 |')).toBe(
      '标题 加粗 与 代码 和 链接 列一 列二 甲 乙',
    );
  });
});

describe('highlightHtml 实体保护与围栏标题', () => {
  const html = '<p>&lt;div&gt; &amp; &#39;x&#39; 普通文本 gt 与 g 和 amp</p>';

  it('shift 类词（g/gt/lt/t/&/amp/39）不拆 HTML 实体，正常文本仍高亮且清空还原', () => {
    const entityPattern = /&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+|#x[0-9a-fA-F]+);/g;
    const entities = html.match(entityPattern);
    for (const term of ['g', 'gt', 'lt', 't', '&', 'amp', '39']) {
      const out = highlightHtml(html, [term]);
      expect(out.match(entityPattern)).toEqual(entities);
      expect(out).not.toMatch(/&(?:[a-zA-Z][a-zA-Z0-9]*|#\d+)?<mark/);
      expect(clearHighlights(out)).toBe(html);
    }
    const normal = highlightHtml(html, ['gt']);
    expect(normal).toContain('<mark class="manual-hit">gt</mark>');
    expect(normal).toContain('&lt;div&gt;');
    const marked = html.replace('普通', '<mark class="manual-hit">普通</mark>');
    expect(clearHighlights(highlightHtml(marked, ['gt']))).toBe(clearHighlights(marked));
  });

  it('围栏代码块里的 # 标题不进入目录与编号', () => {
    const md = '## 章一\n\n```\n## 不是章节\n### 不是子节\n```\n\n### 1.1 子节\n';
    const chapters = parseManual(md);
    expect(chapters).toHaveLength(1);
    expect(chapters[0].title).toBe('章一');
    expect(chapters[0].children).toEqual([{ id: 'manual-s3-1', title: '1.1 子节' }]);
  });
});
