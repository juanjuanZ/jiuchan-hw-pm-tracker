import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ApiError, importProjects } from '../api/client';
import type { ImportResult } from '../api/types';
import ImportPage, {
  errorRowLabel,
  errorsFromApiError,
  isXlsxFile,
  runImportFile,
  summarizeImport,
} from './ImportPage';

vi.mock('../api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../api/client')>();
  return { ...actual, importProjects: vi.fn() };
});

const baseResult: ImportResult = {
  inserted: 2,
  updated: 3,
  skipped: 1,
  error_rows: 0,
  errors: [],
};

describe('isXlsxFile', () => {
  it('accepts .xlsx names case-insensitively and ignores surrounding spaces', () => {
    expect(isXlsxFile('项目总览.xlsx')).toBe(true);
    expect(isXlsxFile('REPORT.XLSX')).toBe(true);
    expect(isXlsxFile('  data.xlsx  ')).toBe(true);
  });

  it('rejects other extensions and empty or extension-only names', () => {
    expect(isXlsxFile('data.xls')).toBe(false);
    expect(isXlsxFile('data.csv')).toBe(false);
    expect(isXlsxFile('xlsx')).toBe(false);
    expect(isXlsxFile('.xlsx')).toBe(false);
    expect(isXlsxFile('')).toBe(false);
  });
});

describe('errorRowLabel', () => {
  it('labels a numeric Excel row in Chinese', () => {
    expect(errorRowLabel(9)).toBe('第 9 行');
    expect(errorRowLabel(100)).toBe('第 100 行');
  });

  it('labels a null row as a file-level error', () => {
    expect(errorRowLabel(null)).toBe('文件');
  });
});

describe('summarizeImport', () => {
  it('returns four counts and a clean success headline when there are no errors', () => {
    expect(summarizeImport(baseResult)).toEqual({
      inserted: 2,
      updated: 3,
      skipped: 1,
      errorRows: 0,
      message: '导入完成',
    });
  });

  it('mentions the error row count when errors exist', () => {
    expect(
      summarizeImport({
        ...baseResult,
        error_rows: 2,
        errors: [
          { row: 9, column: 'C', field: '项目编号', message: '缺少必填项「项目编号」' },
          { row: 10, column: 'G', field: '节点#1', message: '节点日期无法解析' },
        ],
      }),
    ).toMatchObject({ errorRows: 2, message: '导入完成，有 2 行错误' });
  });

  it('keeps zero counts friendly', () => {
    expect(
      summarizeImport({ inserted: 0, updated: 0, skipped: 0, error_rows: 0, errors: [] }),
    ).toMatchObject({ inserted: 0, updated: 0, skipped: 0, errorRows: 0, message: '导入完成' });
  });
});

describe('errorsFromApiError', () => {
  it('parses errors from a 422 body into an ImportResult with a rejection message', () => {
    const body = {
      inserted: 0,
      updated: 0,
      skipped: 0,
      error_rows: 0,
      errors: [{ row: null, column: null, field: 'file', message: '表里没有项目数据行（第 10 行起为空）' }],
    };
    const parsed = errorsFromApiError(new ApiError(422, body));

    expect(parsed.message).toBe('导入失败，未写入任何数据');
    expect(parsed.result).toEqual(body);
  });

  it('parses multiple row-level 422 errors and normalizes missing fields', () => {
    const parsed = errorsFromApiError(
      new ApiError(422, {
        inserted: 0,
        updated: 0,
        skipped: 0,
        error_rows: 2,
        errors: [
          { row: 9, column: 'C', field: '项目编号', message: '缺少必填项「项目编号」' },
          { row: 12, column: null, field: null, message: '节点状态无法识别' },
        ],
      }),
    );

    expect(parsed.result?.errors).toEqual([
      { row: 9, column: 'C', field: '项目编号', message: '缺少必填项「项目编号」' },
      { row: 12, column: null, field: null, message: '节点状态无法识别' },
    ]);
    expect(parsed.result?.error_rows).toBe(2);
  });

  it('returns a null result for a 422 body without an errors array', () => {
    expect(errorsFromApiError(new ApiError(422, { detail: 'bad' }))).toEqual({
      result: null,
      message: '导入失败，未写入任何数据',
    });
  });

  it('maps 401 to a re-login message without exposing detail codes', () => {
    const parsed = errorsFromApiError(new ApiError(401, { detail: 'not_authenticated' }));
    expect(parsed).toEqual({ result: null, message: '登录已失效，请重新登录' });
    expect(parsed.message).not.toContain('not_authenticated');
  });

  it('maps other HTTP and network errors to a generic Chinese retry message', () => {
    expect(errorsFromApiError(new ApiError(500, { detail: 'internal_error' }))).toEqual({
      result: null,
      message: '导入失败，请重试',
    });
    expect(errorsFromApiError(new Error('Failed to fetch'))).toEqual({
      result: null,
      message: '导入失败，请重试',
    });
    expect(errorsFromApiError('boom')).toEqual({ result: null, message: '导入失败，请重试' });
  });

  it('keeps the parsed result so the 422 view can show all four stats (BUG-02)', () => {
    const parsed = errorsFromApiError(
      new ApiError(422, {
        inserted: 0,
        updated: 0,
        skipped: 0,
        error_rows: 1,
        errors: [{ row: 9, column: 'C', field: '项目编号', message: '缺少必填项' }],
      }),
    );
    expect(parsed.result).not.toBeNull();
    expect(summarizeImport(parsed.result as ImportResult)).toMatchObject({
      inserted: 0,
      updated: 0,
      skipped: 0,
      errorRows: 1,
    });
  });
});

describe('ImportPage rendering', () => {
  it('renders the dialog shell with upload input and close button', () => {
    const html = renderToStaticMarkup(<ImportPage onClose={() => undefined} />);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="imp-title"');
    expect(html).toContain('导入项目总览');
    expect(html).toContain('accept=".xlsx"');
    expect(html).toContain('选择 .xlsx 文件');
    expect(html).toContain('未选择文件');
    expect(html).toContain('关闭导入弹窗');
    expect(html).toContain('关闭');
    expect(html).not.toContain('校验并导入中');
  });
});

describe('runImportFile onImported callback', () => {
  it('calls onImported only after a successful import', async () => {
    vi.mocked(importProjects).mockResolvedValueOnce(baseResult);
    const onImported = vi.fn();
    const views: string[] = [];
    await runImportFile(new File(['x'], 'ok.xlsx'), {
      isMounted: () => true,
      setView: (view) => views.push(view.kind),
      onImported,
    });
    expect(views).toEqual(['submitting', 'success']);
    expect(onImported).toHaveBeenCalledTimes(1);
  });

  it('skips onImported on failure or when unmounted', async () => {
    vi.mocked(importProjects).mockRejectedValueOnce(new ApiError(500, { detail: 'boom' }));
    const onFailure = vi.fn();
    await runImportFile(new File(['x'], 'fail.xlsx'), {
      isMounted: () => true,
      setView: () => {},
      onImported: onFailure,
    });
    expect(onFailure).not.toHaveBeenCalled();

    vi.mocked(importProjects).mockResolvedValueOnce(baseResult);
    const onUnmounted = vi.fn();
    await runImportFile(new File(['x'], 'gone.xlsx'), {
      isMounted: () => false,
      setView: () => {},
      onImported: onUnmounted,
    });
    expect(onUnmounted).not.toHaveBeenCalled();
  });
});
