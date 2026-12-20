import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '../api/client';
import {
  ReportEmptyState,
  exportFilename,
  exportMenuNavigation,
  friendlyError,
  nextExportMenuOpen,
  reportCountText,
  reportDateLabel,
  runReportExport,
  triggerBlobDownload,
} from './ReportPage';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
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

  it('maps errors to friendly messages', () => {
    expect(friendlyError(new ApiError(401, { detail: 'nope' }), '加载失败，请重试')).toBe(
      '登录已失效，请重新登录',
    );
    expect(friendlyError(new Error('network'), '加载失败，请重试')).toBe('加载失败，请重试');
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
    expect(result).toEqual({ kind: 'success', text: '已导出，请在下载目录查看' });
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
