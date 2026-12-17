import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import ReportPage, {
  ReportEmptyState,
  ReportStatsStrip,
  describeFilterScope,
  displayProgress,
  displayValue,
  exportFilename,
  exportMenuNavigation,
  nextExportMenuOpen,
  reportCountText,
  reportDateLabel,
  rowStateClass,
  runReportExport,
  statusCount,
  triggerBlobDownload,
} from './ReportPage';
import type { ProjectRow, ReportSummary } from '../api/types';

const stats: ReportSummary['stats'] = {
  total: 6,
  status_counts: { 进行中: 2, 后续工作: 1, 暂停中: 1, 已完成: 1, 停止: 1 },
  running: 3,
  lagging: 2,
  due_soon: 1,
};

function rowFlags(
  flags: Partial<Pick<ProjectRow, 'is_lagging' | 'is_overdue' | 'is_due_soon'>>,
): Pick<ProjectRow, 'is_lagging' | 'is_overdue' | 'is_due_soon'> {
  return { is_lagging: false, is_overdue: false, is_due_soon: false, ...flags };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('describeFilterScope', () => {
  it('无筛选时为全部项目', () => {
    expect(describeFilterScope({})).toBe('全部项目');
    expect(describeFilterScope({ filter: null, stage: null, status: null })).toBe('全部项目');
  });

  it('单筛选与组合筛选按顺序拼接', () => {
    expect(describeFilterScope({ filter: 'running' })).toBe('正在跑');
    expect(describeFilterScope({ filter: 'lagging', stage: 'EVT' })).toBe('滞后 · 阶段：EVT');
    expect(describeFilterScope({ filter: 'due_soon', stage: 'DVT', status: '暂停中' })).toBe(
      '临期 · 阶段：DVT · 状态：暂停中',
    );
    expect(describeFilterScope({ status: '已完成' })).toBe('状态：已完成');
  });
});

describe('statusCount', () => {
  it('返回对应状态数，缺失时回退 0', () => {
    expect(statusCount(stats, '进行中')).toBe(2);
    expect(statusCount(stats, '停止')).toBe(1);
    const empty = { ...stats, status_counts: {} as ReportSummary['stats']['status_counts'] };
    expect(statusCount(empty, '进行中')).toBe(0);
  });
});

describe('displayValue', () => {
  it('空值显示破折号，0 与普通值正常显示', () => {
    expect(displayValue(null)).toBe('—');
    expect(displayValue(undefined)).toBe('—');
    expect(displayValue('')).toBe('—');
    expect(displayValue('   ')).toBe('—');
    expect(displayValue(0)).toBe('0');
    expect(displayValue('项目A')).toBe('项目A');
  });
});

describe('displayProgress', () => {
  it('null 显示破折号，否则带百分号', () => {
    expect(displayProgress(null)).toBe('—');
    expect(displayProgress(0)).toBe('0%');
    expect(displayProgress(75)).toBe('75%');
  });
});

describe('rowStateClass', () => {
  it('按异常标记组合 class 名', () => {
    expect(rowStateClass(rowFlags({}))).toBe('');
    expect(rowStateClass(rowFlags({ is_due_soon: true }))).toBe('row-due-soon');
    expect(rowStateClass(rowFlags({ is_lagging: true }))).toBe('row-lagging');
    expect(rowStateClass(rowFlags({ is_overdue: true }))).toBe('row-overdue');
    expect(rowStateClass(rowFlags({ is_lagging: true, is_due_soon: true }))).toBe(
      'row-due-soon row-lagging',
    );
  });
});

describe('exportFilename', () => {
  const fixed = new Date(2026, 11, 17, 10, 30);

  it('优先使用服务端文件名', () => {
    expect(exportFilename('xlsx', '项目跟踪-20261217.xlsx', fixed)).toBe('项目跟踪-20261217.xlsx');
    expect(exportFilename('csv', '  report.csv  ', fixed)).toBe('report.csv');
  });

  it('文件名为空时回退本地日期文件名', () => {
    expect(exportFilename('xlsx', null, fixed)).toBe('项目跟踪-20261217.xlsx');
    expect(exportFilename('csv', null, fixed)).toBe('项目跟踪-20261217.csv');
    expect(exportFilename('xlsx', '   ', fixed)).toBe('项目跟踪-20261217.xlsx');
    expect(exportFilename('csv', null, new Date(2026, 0, 5))).toBe('项目跟踪-20260105.csv');
  });
});

describe('triggerBlobDownload', () => {
  it('创建临时 a 标签触发下载并在随后释放 URL', () => {
    vi.useFakeTimers();
    const blob = new Blob(['demo'], { type: 'text/csv' });
    const createObjectURL = vi.fn(() => 'blob:mock-url');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal('URL', { createObjectURL, revokeObjectURL });
    const anchor = {
      href: '',
      download: '',
      style: {} as Record<string, string>,
      click: vi.fn(),
      remove: vi.fn(),
    };
    const appendChild = vi.fn();
    vi.stubGlobal('document', {
      createElement: vi.fn(() => anchor),
      body: { appendChild },
    });

    triggerBlobDownload(blob, '项目跟踪-20261217.csv');

    expect(createObjectURL).toHaveBeenCalledWith(blob);
    expect(anchor.href).toBe('blob:mock-url');
    expect(anchor.download).toBe('项目跟踪-20261217.csv');
    expect(anchor.style.display).toBe('none');
    expect(appendChild).toHaveBeenCalledWith(anchor);
    expect(anchor.click).toHaveBeenCalledTimes(1);
    expect(anchor.remove).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).not.toHaveBeenCalled();

    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock-url');
  });
});

describe('ReportPage 首屏结构', () => {
  it('渲染筛选工具栏、当前筛选范围与加载态', () => {
    const html = renderToStaticMarkup(createElement(ReportPage));
    expect(html).toContain('当前筛选范围：全部项目');
    expect(html).toContain('加载中…');
    expect(html).toContain('正在跑');
    expect(html).toContain('滞后');
    expect(html).toContain('临期');
    expect(html).toContain('按阶段');
    expect(html).toContain('按状态');
    expect(html).toContain('清空');
    expect(html).toContain('导出 Excel');
    expect(html).toContain('导出 CSV');
  });

  it('renders with an optional refreshKey while keeping filters intact', () => {
    const html = renderToStaticMarkup(createElement(ReportPage, { refreshKey: 2 }));
    expect(html).toContain('当前筛选范围：全部项目');
    expect(html).toContain('按阶段');
    expect(html).toContain('按状态');
  });
});


type El = { type?: unknown; props?: Record<string, any> };

function collectReport(node: unknown, out: El[] = []): El[] {
  if (Array.isArray(node)) {
    node.forEach((child) => collectReport(child, out));
    return out;
  }
  if (node && typeof node === 'object' && 'props' in (node as El)) {
    const el = node as El;
    out.push(el);
    collectReport(el.props?.children, out);
  }
  return out;
}

describe('report labels and menu helpers', () => {
  it('formats date and count text', () => {
    expect(reportDateLabel(new Date(2026, 11, 17))).toBe('截至 2026-12-17');
    expect(reportDateLabel(new Date(2026, 0, 5))).toBe('截至 2026-01-05');
    expect(reportCountText(12, false)).toBe('全部项目 · 12 行');
    expect(reportCountText(3, true)).toBe('当前筛选 · 3 行');
  });

  it('navigates export menu items and computes open state', () => {
    expect(exportMenuNavigation('ArrowDown', 0, 2)).toBe(1);
    expect(exportMenuNavigation('ArrowDown', 1, 2)).toBe(0);
    expect(exportMenuNavigation('ArrowUp', 0, 2)).toBe(1);
    expect(exportMenuNavigation('Home', 1, 2)).toBe(0);
    expect(exportMenuNavigation('End', 0, 2)).toBe(1);
    expect(exportMenuNavigation('Tab', 0, 2)).toBeNull();
    expect(exportMenuNavigation('ArrowDown', -1, 2)).toBe(0);
    expect(exportMenuNavigation('ArrowDown', 0, 0)).toBeNull();

    expect(nextExportMenuOpen(false, 'ArrowDown')).toBe(true);
    expect(nextExportMenuOpen(false, 'ArrowUp')).toBe(true);
    expect(nextExportMenuOpen(true, 'Escape')).toBe(false);
    expect(nextExportMenuOpen(true, 'ArrowDown')).toBe(true);
    expect(nextExportMenuOpen(false, 'x')).toBe(false);
  });
});

describe('runReportExport', () => {
  it('calls exportReport with current filters and downloads with format fallback name', async () => {
    const blob = new Blob(['demo'], { type: 'text/csv' });
    const exportFn = vi.fn(async () => ({ blob, filename: null }));
    const download = vi.fn();
    const filters = { filter: 'lagging' as const, stage: 'EVT' as const };
    const result = await runReportExport(
      'csv',
      filters,
      exportFn as unknown as typeof import('../api/client').exportReport,
      download,
      new Date(2026, 11, 17),
    );
    expect(exportFn).toHaveBeenCalledWith('csv', filters);
    expect(download).toHaveBeenCalledWith(blob, '项目跟踪-20261217.csv');
    expect(result).toEqual({ kind: 'success', text: '已导出' });
  });

  it('maps export failures to readable notices', async () => {
    const download = vi.fn();
    const unauthorized = vi.fn(async () => {
      throw new ApiError(401, { detail: 'Not authenticated' });
    });
    const unauthorizedResult = await runReportExport(
      'xlsx',
      {},
      unauthorized as unknown as typeof import('../api/client').exportReport,
      download,
    );
    expect(unauthorizedResult).toEqual({ kind: 'error', text: '登录已失效，请重新登录' });
    expect(download).not.toHaveBeenCalled();

    const failed = vi.fn(async () => {
      throw new Error('network');
    });
    const failedResult = await runReportExport(
      'xlsx',
      {},
      failed as unknown as typeof import('../api/client').exportReport,
      download,
    );
    expect(failedResult).toEqual({ kind: 'error', text: '导出失败，请重试' });
  });
});

describe('ReportStatsStrip', () => {
  it('renders nine stats with danger/warn emphasis only when non-zero', () => {
    const html = renderToStaticMarkup(createElement(ReportStatsStrip, { stats }));
    expect(html).toContain('aria-label="概况统计"');
    expect(html).toContain('<span class="stat-k">项目总数</span><span class="stat-v">6</span>');
    expect(html).toContain('<span class="stat-k">进行中</span><span class="stat-v">2</span>');
    expect(html).toContain('<span class="stat-k">后续工作</span><span class="stat-v">1</span>');
    expect(html).toContain('<span class="stat-k">暂停中</span><span class="stat-v">1</span>');
    expect(html).toContain('<span class="stat-k">已完成</span><span class="stat-v">1</span>');
    expect(html).toContain('<span class="stat-k">停止</span><span class="stat-v">1</span>');
    expect(html).toContain('<span class="stat-k">在跑</span><span class="stat-v">3</span>');
    expect(html).toContain('<span class="stat-k">滞后</span><span class="stat-v is-danger">2</span>');
    expect(html).toContain(
      '<span class="stat-k">7 天内到期</span><span class="stat-v is-warn">1</span>',
    );
    expect((html.match(/class="stat"/g) ?? []).length).toBe(9);

    const zero = {
      ...stats,
      status_counts: { 进行中: 0, 后续工作: 0, 暂停中: 0, 已完成: 0, 停止: 0 },
      lagging: 0,
      due_soon: 0,
    };
    const zeroHtml = renderToStaticMarkup(createElement(ReportStatsStrip, { stats: zero }));
    expect(zeroHtml).toContain('<span class="stat-k">滞后</span><span class="stat-v">0</span>');
    expect(zeroHtml).toContain(
      '<span class="stat-k">7 天内到期</span><span class="stat-v">0</span>',
    );
    expect(zeroHtml).not.toContain('is-danger');
    expect(zeroHtml).not.toContain('is-warn');
  });
});

describe('ReportEmptyState', () => {
  it('renders design copy and clears filters on click', () => {
    const onClear = vi.fn();
    const html = renderToStaticMarkup(createElement(ReportEmptyState, { onClear }));
    expect(html).toContain('当前筛选下没有项目');
    expect(html).toContain('清空筛选');
    const tree = ReportEmptyState({ onClear });
    const button = collectReport(tree).find(
      (el) => el.type === 'button' && el.props?.className === 'linkbtn',
    )!;
    button.props!.onClick();
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});

describe('ReportPage 导出菜单与外壳', () => {
  it('renders export dropdown, filter group and dated heading', () => {
    const html = renderToStaticMarkup(createElement(ReportPage));
    expect(html).toContain('id="v-report"');
    expect(html).toContain('汇报视图');
    expect(html).toContain('class="page-sub">截至 ');
    expect(html).toContain('id="btn-export"');
    expect(html).toContain('aria-haspopup="menu"');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-controls="export-menu"');
    expect(html).toContain('id="export-menu"');
    expect(html).toContain('role="menu"');
    expect(html).toContain('hidden');
    expect(html).toContain('class="dd-fmt">.xlsx<');
    expect(html).toContain('class="dd-fmt">UTF-8 BOM<');
    expect(html).toContain('aria-label="汇报清单筛选"');
    expect(html).toContain('项目清单');
  });
});
