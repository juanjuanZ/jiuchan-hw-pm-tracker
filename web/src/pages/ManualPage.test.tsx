import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import manualMd from 'virtual:manual.md';
import ManualPage from './ManualPage';
import { parseManual } from './manualLogic';

const html = renderToStaticMarkup(<ManualPage version="0.22.0" />);

describe('ManualPage 静态渲染', () => {
  it('页头含标题、版本号、搜索框与「新窗口打开」链接', () => {
    expect(html).toContain('<h1 class="page-title">使用说明书</h1>');
    expect(html).toContain('v0.22.0');
    expect(html).toContain('type="search"');
    expect(html).toContain('aria-label="搜索使用说明书"');
    expect(html).toContain('placeholder="搜索关键字或章节名"');
    expect(html).toMatch(
      /<a class="manual-open" href="\/tracker\/manual" target="_blank" rel="noopener">新窗口打开<\/a>/,
    );
    expect(html).toContain('aria-label="目录"');
  });

  it('目录包含 20 章与全部子节，正文完整渲染各章与表格', () => {
    const chapters = parseManual(manualMd);
    const tocButtons = html.match(/class="manual-toc-link/g) ?? [];
    expect(tocButtons).toHaveLength(20 + 107);
    for (const chapter of chapters) {
      expect(html).toContain(chapter.title);
      for (const child of chapter.children) expect(html).toContain(child.title);
    }
    expect(html).toContain('17. 叮一下（v0.24.0）');
    expect(html).toContain('18. 补录实际完成日提醒（v0.25.0）');
    expect(html).toContain('19. 项目节点完成时间线（v0.25.0）');
    expect(html).toContain('20. 版本更新说明');
    expect(html).toContain('1. 这个工具能做什么');
    expect(html).toContain('class="manual-article"');
    expect(html).toContain('<div class="manual-table-wrap"><table>');
    expect(html).toContain('<h2 id="manual-s2-1">');
    expect(html).toContain('<h3 id="manual-s3-1">');
    expect(html).toContain('<h4 id="manual-s4-1">');
  });

  it('目录与正文不出现原始 Markdown 符号', () => {
    expect(html).not.toContain('## ');
    expect(html).not.toContain('**');
    expect(html).not.toContain('### ');
  });

  it('窄屏目录抽屉默认关闭，不渲染遮罩', () => {
    expect(html).not.toContain('manual-toc is-open');
    expect(html).not.toContain('manual-toc-mask');
    expect(html).toContain('aria-expanded="false"');
  });
});
