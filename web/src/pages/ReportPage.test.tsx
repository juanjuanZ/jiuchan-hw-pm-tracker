import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ReportPage, {
  describeFilterScope,
  displayProgress,
  displayValue,
  exportFilename,
  rowStateClass,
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
});
